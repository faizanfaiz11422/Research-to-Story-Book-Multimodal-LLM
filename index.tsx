import React, { useState, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { GoogleGenAI, Type } from '@google/genai';
import { jsPDF } from 'jspdf';
import html2canvas from 'html2canvas';
import { 
  Sparkles, 
  ChevronRight, 
  ChevronLeft, 
  Loader2, 
  Trophy,
  Stars,
  Upload,
  X,
  Search,
  AlertTriangle,
  Quote,
  Library,
  Sun,
  Moon,
  Download,
  RotateCcw,
  Settings,
  ExternalLink,
  HelpCircle,
  Key
} from 'lucide-react';

// --- Types ---
interface Chapter {
  id: number;
  title: string;
  narrative: string;
  visualPrompts: string[]; 
  keyFindingSimple: string;
  didYouKnow: string;
}

interface StoryState {
  chapters: Chapter[];
  currentChapterIndex: number;
  loading: boolean;
  error: string | null;
  isOpen: boolean;
  isFinished: boolean;
}

interface UploadedFile {
  name: string;
  content: string; // Base64
  type: string;
}

declare global {
  interface AIStudio {
    hasSelectedApiKey: () => Promise<boolean>;
    openSelectKey: () => Promise<void>;
  }
  interface Window {
    aistudio?: AIStudio;
  }
}

// Helper for exponential backoff
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

const App = () => {
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [inputText, setInputText] = useState('');
  const [uploadedFiles, setUploadedFiles] = useState<UploadedFile[]>([]);
  const [story, setStory] = useState<StoryState>({
    chapters: [],
    currentChapterIndex: 0,
    loading: false,
    error: null,
    isOpen: false,
    isFinished: false
  });
  const [generatedImages, setGeneratedImages] = useState<Record<number, string[]>>({});
  const [isGeneratingImages, setIsGeneratingImages] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);
  const [typingText, setTypingText] = useState('');
  const [zoomImage, setZoomImage] = useState<string | null>(null);
  const [exportProgress, setExportProgress] = useState<number | null>(null);
  const [showKeyHelp, setShowKeyHelp] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const narrativeContainerRef = useRef<HTMLDivElement>(null);
  const hiddenExportRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    document.body.className = theme;
  }, [theme]);

  // Typewriter effect
  useEffect(() => {
    if (story.chapters.length > 0 && !story.loading && story.isOpen && !story.isFinished) {
      const fullText = story.chapters[story.currentChapterIndex].narrative;
      setTypingText('');
      let i = 0;
      const interval = setInterval(() => {
        setTypingText(fullText.slice(0, i + 1));
        i++;
        if (i >= fullText.length) clearInterval(interval);
        if (narrativeContainerRef.current) {
          narrativeContainerRef.current.scrollTop = narrativeContainerRef.current.scrollHeight;
        }
      }, 6);
      return () => clearInterval(interval);
    }
  }, [story.currentChapterIndex, story.chapters, story.loading, story.isOpen, story.isFinished]);

  const toggleTheme = () => setTheme(prev => prev === 'light' ? 'dark' : 'light');

  const openSettings = async () => {
    try {
      await window.aistudio?.openSelectKey();
    } catch (e) {
      console.error("Failed to open key selector", e);
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []) as File[];
    files.forEach(file => {
      const reader = new FileReader();
      reader.onload = (event) => {
        const result = event.target?.result as string;
        const base64 = result.split(',')[1];
        setUploadedFiles(prev => [...prev, { name: file.name, content: base64, type: file.type }]);
      };
      reader.readAsDataURL(file);
    });
  };

  const generateStory = async () => {
    if (uploadedFiles.length === 0 && !inputText.trim()) return;
    setStory(prev => ({ ...prev, loading: true, error: null }));
    
    try {
      const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
      const pdfs = uploadedFiles.filter(f => f.type === 'application/pdf');
      const images = uploadedFiles.filter(f => f.type.startsWith('image/'));
      
      const prompt = `Act as a whimsical children's science storyteller. Create a 5-chapter fable (8-12yo level) based on the attached research. For each chapter, provide exactly TWO descriptive visual prompts. Respond in JSON format only.`;
      
      const contents: any = { parts: [{ text: prompt + (inputText ? ` Context: ${inputText}` : '') }] };
      pdfs.forEach(pdf => contents.parts.push({ inlineData: { data: pdf.content, mimeType: 'application/pdf' } }));
      images.forEach(img => contents.parts.push({ inlineData: { data: img.content, mimeType: img.type } }));

      const response = await ai.models.generateContent({
        model: 'gemini-3-flash-preview',
        contents,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              chapters: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.INTEGER },
                    title: { type: Type.STRING },
                    narrative: { type: Type.STRING },
                    visualPrompts: { type: Type.ARRAY, items: { type: Type.STRING } },
                    keyFindingSimple: { type: Type.STRING },
                    didYouKnow: { type: Type.STRING }
                  },
                  required: ['id', 'title', 'narrative', 'visualPrompts', 'keyFindingSimple', 'didYouKnow']
                }
              }
            },
            required: ['chapters']
          }
        }
      });

      const data = JSON.parse(response.text || '{}');
      if (data.chapters) {
        setStory(prev => ({ ...prev, chapters: data.chapters, loading: false, isOpen: true, currentChapterIndex: 0 }));
        generateChapterImages(0, data.chapters[0].visualPrompts);
      }
    } catch (err: any) {
      console.error(err);
      setStory(prev => ({ ...prev, loading: false, error: "Synthesis failed. Please check your key or connection." }));
    }
  };

  const generateChapterImages = async (index: number, prompts: string[], retries = 3) => {
    if (generatedImages[index] || isGeneratingImages) return;
    setIsGeneratingImages(true);
    setImageError(null);
    
    const runGeneration = async (attempt: number): Promise<void> => {
      try {
        const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
        const imagePromises = prompts.slice(0, 1).map(prompt => 
          ai.models.generateContent({
            model: 'gemini-2.5-flash-image',
            contents: { parts: [{ text: `Watercolor storybook art: ${prompt}` }] },
            config: { imageConfig: { aspectRatio: "1:1" } }
          })
        );
        const results = await Promise.all(imagePromises);
        const base64s = results.map(res => {
          const part = res.candidates[0].content.parts.find(p => p.inlineData);
          return part ? `data:image/png;base64,${part.inlineData.data}` : null;
        }).filter(Boolean) as string[];
        setGeneratedImages(prev => ({ ...prev, [index]: base64s }));
      } catch (err: any) {
        if (err.message?.includes('429') || err.message?.includes('RESOURCE_EXHAUSTED')) {
          if (attempt < retries) {
            await delay(Math.pow(2, attempt) * 2000);
            return runGeneration(attempt + 1);
          } else {
            setImageError("Quota limit reached. Please wait a minute or use a paid API key.");
          }
        } else {
          console.error("Visual generation failed", err);
          setImageError("Failed to generate image.");
        }
      }
    };

    await runGeneration(0);
    setIsGeneratingImages(false);
  };

  const exportFullPDF = async () => {
    if (!hiddenExportRef.current || story.chapters.length === 0) return;
    setExportProgress(0);
    
    // Using a standard landscape aspect ratio
    const pdfWidth = 1200;
    const pdfHeight = 840;
    const pdf = new jsPDF({ 
        orientation: 'landscape', 
        unit: 'px', 
        format: [pdfWidth, pdfHeight] 
    });
    const container = hiddenExportRef.current;

    try {
      for (let i = 0; i < story.chapters.length; i++) {
        setExportProgress(i + 1);
        
        const chapter = story.chapters[i];
        const img = generatedImages[i]?.[0] || '';
        
        // Dynamic font sizing based on narrative length
        const len = chapter.narrative.length;
        let narrativeFontSize = '22px';
        if (len > 1200) narrativeFontSize = '15px';
        else if (len > 800) narrativeFontSize = '17px';
        else if (len > 500) narrativeFontSize = '20px';

        // Heading size adjustment
        const titleLen = chapter.title.length;
        let headingFontSize = '40px';
        if (titleLen > 60) headingFontSize = '32px';
        else if (titleLen > 40) headingFontSize = '36px';

        container.innerHTML = `
          <div style="width: ${pdfWidth}px; height: ${pdfHeight}px; display: flex; box-sizing: border-box; padding: 60px; gap: 60px; background: ${theme === 'dark' ? '#0f172a' : '#fef9f5'}; font-family: 'Crimson Pro', serif; color: ${theme === 'dark' ? '#f1f5f9' : '#1e293b'}; overflow: hidden; position: relative;">
            <!-- Left Side: Illustration -->
            <div style="flex: 0 0 45%; height: 100%; border: 15px solid white; border-radius: 40px; overflow: hidden; box-shadow: 0 25px 60px rgba(0,0,0,0.15); box-sizing: border-box;">
              ${img ? `<img src="${img}" style="width: 100%; height: 100%; object-fit: cover;" />` : `<div style="width:100%; height:100%; background: #e2e8f0; display:flex; align-items:center; justify-content:center;">Rendering Illustration...</div>`}
            </div>
            
            <!-- Right Side: Narrative -->
            <div style="flex: 1; height: 100%; display: flex; flex-direction: column; justify-content: space-between; box-sizing: border-box; overflow: hidden; padding: 10px 0;">
              <div>
                <div style="color: #d97706; font-weight: 900; font-size: 20px; margin-bottom: 8px; font-style: italic; opacity: 0.8;">Chapter ${i + 1}</div>
                <h1 style="font-size: ${headingFontSize}; line-height: 1.2; margin: 0 0 20px 0; color: #d97706; font-weight: 900; font-style: italic; overflow: visible;">${chapter.title}</h1>
              </div>
              
              <div style="flex-grow: 1; overflow: hidden; display: flex; align-items: center;">
                <p style="font-size: ${narrativeFontSize}; line-height: 1.5; font-style: italic; opacity: 0.95; margin: 0; color: ${theme === 'dark' ? '#cbd5e1' : '#334155'};">${chapter.narrative}</p>
              </div>
              
              <div style="padding: 20px; background: rgba(217, 119, 6, 0.07); border-radius: 25px; border: 2px solid rgba(217, 119, 6, 0.12); box-sizing: border-box; margin-top: 20px;">
                <div style="font-weight: 900; color: #d97706; font-size: 11px; text-transform: uppercase; letter-spacing: 2px; margin-bottom: 6px;">The Librarian's Core Insight</div>
                <div style="font-style: italic; font-size: 15px; line-height: 1.4; color: ${theme === 'dark' ? '#e2e8f0' : '#475569'};">${chapter.keyFindingSimple}</div>
              </div>
            </div>
          </div>
        `;

        const canvas = await html2canvas(container, { 
          scale: 2, // Higher scale for better precision
          useCORS: true,
          width: pdfWidth,
          height: pdfHeight,
          backgroundColor: theme === 'dark' ? '#0f172a' : '#fef9f5',
          logging: false
        });
        const imgData = canvas.toDataURL('image/png');
        
        if (i > 0) pdf.addPage([pdfWidth, pdfHeight], 'landscape');
        pdf.addImage(imgData, 'PNG', 0, 0, pdfWidth, pdfHeight);
      }
      
      pdf.save(`the-science-quest-storybook.pdf`);
    } catch (err) {
      console.error("PDF Export failed", err);
    } finally {
      setExportProgress(null);
    }
  };

  return (
    <div className={`h-[100dvh] w-screen flex flex-col transition-all duration-500 overflow-hidden ${theme === 'dark' ? 'bg-slate-900 text-slate-100' : 'bg-amber-50 text-slate-900'}`}>
      
      <header className="h-20 w-full shrink-0 px-6 flex items-center justify-between backdrop-blur-md border-b border-slate-200 dark:border-slate-800 z-50 bg-white/50 dark:bg-slate-900/50">
        <div className="flex items-center gap-3 font-bold text-xl md:text-2xl tracking-tighter text-amber-600">
          <Library className="w-6 h-6 md:w-8 md:h-8" />
          <span>ScienceQuest</span>
        </div>
        <div className="flex items-center gap-2 md:gap-4">
          <button onClick={() => setShowKeyHelp(!showKeyHelp)} className={`p-2 md:p-3 rounded-full transition-all ${showKeyHelp ? 'bg-amber-100 dark:bg-amber-900/40 text-amber-600' : 'hover:bg-slate-100 dark:hover:bg-slate-800'}`}>
            <HelpCircle size={20} />
          </button>
          <button onClick={openSettings} className="p-2 md:p-3 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 transition-all">
            <Settings size={20} />
          </button>
          <button onClick={toggleTheme} className="p-2 md:p-3 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 transition-all">
            {theme === 'light' ? <Moon size={20} /> : <Sun size={20} />}
          </button>
        </div>
      </header>

      <main className="flex-1 overflow-hidden relative flex flex-col items-center justify-center">
        {!story.isOpen ? (
          <div className="w-full h-full overflow-y-auto custom-scrollbar px-4 py-8">
            <div className="max-w-4xl mx-auto space-y-8 pb-12">
              <div className="text-center space-y-4 pt-4">
                <div className="relative inline-block">
                  <Sparkles className="absolute -top-6 -right-6 w-10 h-10 text-amber-500 animate-pulse" />
                  <h1 className="text-4xl md:text-7xl font-black tracking-tighter italic text-amber-700 dark:text-amber-400">Research Storybook</h1>
                </div>
                <p className="text-lg md:text-xl text-slate-500 dark:text-slate-400 font-serif italic">"Making science accessible through wonder and tales."</p>
              </div>

              <div className="bg-white dark:bg-slate-800 p-6 md:p-12 rounded-[2.5rem] md:rounded-[4rem] shadow-2xl border border-slate-200 dark:border-slate-700 space-y-8">
                <div onClick={() => fileInputRef.current?.click()} className="border-4 border-dashed border-slate-200 dark:border-slate-700 rounded-3xl p-8 text-center cursor-pointer hover:border-amber-400 transition-all group">
                  <Upload className="w-12 h-12 mx-auto text-slate-300 group-hover:text-amber-500 transition-colors" />
                  <p className="mt-4 font-bold text-lg">Upload Research Documents</p>
                  <p className="text-xs text-slate-400 mt-1">PDFs or screenshots of data work best</p>
                  <input type="file" ref={fileInputRef} className="hidden" multiple onChange={handleFileUpload} accept="application/pdf,image/*" />
                </div>

                {uploadedFiles.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {uploadedFiles.map((f, i) => (
                      <div key={i} className="bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-200 px-4 py-2 rounded-2xl flex items-center gap-2 text-xs font-bold">
                        <span className="truncate max-w-[200px]">{f.name}</span>
                        <X size={14} className="cursor-pointer" onClick={() => setUploadedFiles(prev => prev.filter((_, idx) => idx !== i))} />
                      </div>
                    ))}
                  </div>
                )}

                <textarea 
                  className="w-full h-40 bg-slate-50 dark:bg-slate-900/50 p-6 rounded-3xl outline-none border border-slate-100 dark:border-slate-700 font-serif italic text-lg dark:text-white"
                  placeholder="Tell us what this research is about, or just hit generate..."
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                />

                <button 
                  onClick={generateStory}
                  disabled={story.loading || (uploadedFiles.length === 0 && !inputText.trim())}
                  className="w-full py-6 bg-slate-900 dark:bg-amber-600 text-white rounded-3xl font-black text-2xl hover:scale-[1.01] transition-all disabled:opacity-30 shadow-2xl flex items-center justify-center gap-4"
                >
                  {story.loading ? <Loader2 className="animate-spin w-8 h-8" /> : <Sparkles />}
                  {story.loading ? "Creating your story..." : "Generate Magic"}
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="w-full h-full flex flex-col p-4 md:p-10 overflow-hidden">
            <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-2 gap-6 md:gap-12 items-stretch overflow-hidden">
              
              <div className="flex flex-col gap-6 overflow-hidden">
                <div className="flex-1 min-h-[300px] lg:min-h-0 bg-white dark:bg-slate-800 rounded-[2.5rem] md:rounded-[3.5rem] shadow-xl border-8 border-white dark:border-slate-700 overflow-hidden relative">
                  {(isGeneratingImages || imageError) && (
                    <div className="absolute inset-0 z-10 bg-white/60 dark:bg-slate-900/60 flex flex-col items-center justify-center backdrop-blur-md p-6 text-center">
                      {isGeneratingImages ? (
                        <>
                          <Loader2 className="w-12 h-12 animate-spin text-amber-600 mb-4" />
                          <p className="font-serif italic text-xl">Illustrating...</p>
                        </>
                      ) : (
                        <>
                          <AlertTriangle className="w-12 h-12 text-amber-600 mb-4" />
                          <p className="font-serif italic text-lg text-amber-800 dark:text-amber-200">{imageError}</p>
                          <button 
                            onClick={() => generateChapterImages(story.currentChapterIndex, story.chapters[story.currentChapterIndex].visualPrompts)}
                            className="mt-4 px-4 py-2 bg-amber-600 text-white rounded-xl font-bold text-sm"
                          >
                            Retry
                          </button>
                        </>
                      )}
                    </div>
                  )}
                  {generatedImages[story.currentChapterIndex] ? (
                    <img 
                      src={generatedImages[story.currentChapterIndex][0]} 
                      className="w-full h-full object-cover transition-transform duration-1000 cursor-zoom-in" 
                      onClick={() => setZoomImage(generatedImages[story.currentChapterIndex][0])}
                      alt="Story Scene"
                    />
                  ) : (
                    <div className="flex flex-col items-center justify-center h-full text-slate-300 opacity-20">
                      <Sparkles className="w-32 h-32" />
                    </div>
                  )}
                </div>

                <div className="shrink-0 flex items-center justify-between gap-4 px-2">
                  <button 
                    onClick={() => {
                      const idx = story.currentChapterIndex - 1;
                      if (idx >= 0) {
                        setStory(prev => ({ ...prev, currentChapterIndex: idx }));
                        generateChapterImages(idx, story.chapters[idx].visualPrompts);
                      }
                    }}
                    disabled={story.currentChapterIndex === 0}
                    className="p-5 md:p-6 rounded-full bg-white dark:bg-slate-800 shadow-xl hover:scale-110 disabled:opacity-10 transition-all border border-slate-100 dark:border-slate-700"
                  >
                    <ChevronLeft size={32} />
                  </button>
                  <div className="flex gap-2">
                    {story.chapters.map((_, i) => (
                      <div key={i} className={`h-3 rounded-full transition-all duration-300 ${i === story.currentChapterIndex ? 'w-10 bg-amber-600' : 'w-3 bg-slate-300 dark:bg-slate-700'}`} />
                    ))}
                  </div>
                  <button 
                    onClick={() => {
                      const idx = story.currentChapterIndex + 1;
                      if (idx < story.chapters.length) {
                        setStory(prev => ({ ...prev, currentChapterIndex: idx }));
                        generateChapterImages(idx, story.chapters[idx].visualPrompts);
                      } else {
                        setStory(prev => ({ ...prev, isFinished: true }));
                      }
                    }}
                    className="p-5 md:p-6 rounded-full bg-amber-600 text-white shadow-xl hover:scale-110 transition-all"
                  >
                    <ChevronRight size={32} />
                  </button>
                </div>
              </div>

              <div className="flex flex-col bg-white dark:bg-slate-800 rounded-[2.5rem] md:rounded-[3.5rem] shadow-2xl border border-slate-100 dark:border-slate-700 p-8 md:p-14 overflow-hidden relative">
                <div className="shrink-0 mb-8 flex items-center justify-between">
                  <span className="text-xs font-black tracking-[0.2em] bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-400 px-6 py-2 rounded-full uppercase">
                    Page {story.currentChapterIndex + 1}
                  </span>
                  <button onClick={() => setStory(s => ({...s, isOpen: false, chapters: []}))} className="text-slate-300 hover:text-red-500 transition-colors">
                    <X size={28} />
                  </button>
                </div>

                <div ref={narrativeContainerRef} className="flex-1 overflow-y-auto custom-scrollbar pr-4 space-y-8">
                  <h2 className="text-3xl md:text-5xl font-black leading-[1.1] italic font-serif text-amber-700 dark:text-amber-300">
                    {story.chapters[story.currentChapterIndex]?.title}
                  </h2>
                  <div className="text-lg md:text-2xl leading-[1.6] text-slate-700 dark:text-slate-200 font-serif italic whitespace-pre-line opacity-90">
                    {typingText}
                    <span className="inline-block w-3 h-8 bg-amber-400/30 ml-2 animate-pulse" />
                  </div>
                  
                  {typingText.length === story.chapters[story.currentChapterIndex]?.narrative.length && (
                    <div className="bg-amber-50 dark:bg-amber-900/20 p-8 rounded-[2rem] border-2 border-amber-100 dark:border-amber-800 animate-in slide-in-from-bottom-4 duration-1000">
                      <p className="text-xs font-black text-amber-600 mb-3 uppercase tracking-widest flex items-center gap-2"><Stars size={16}/> The Librarian's Secret</p>
                      <p className="italic text-slate-600 dark:text-slate-300 text-lg md:text-xl font-serif">"{story.chapters[story.currentChapterIndex]?.didYouKnow}"</p>
                    </div>
                  )}
                </div>

                <div className="shrink-0 mt-8 pt-8 border-t border-slate-100 dark:border-slate-700 flex justify-between items-center">
                  <button onClick={exportFullPDF} disabled={exportProgress !== null} className="flex items-center gap-3 font-black px-8 py-4 bg-slate-900 dark:bg-amber-600 text-white rounded-2xl text-sm hover:scale-105 transition-all shadow-xl">
                    {exportProgress !== null ? <Loader2 size={18} className="animate-spin" /> : <Download size={18} />} 
                    {exportProgress !== null ? `Exporting ${exportProgress}/${story.chapters.length}...` : "Download Full Story"}
                  </button>
                  <span className="text-xs text-slate-400 italic font-serif hidden sm:inline">The Great Research Quest</span>
                </div>
              </div>

            </div>
          </div>
        )}
      </main>

      {/* Hidden Export Helper */}
      <div ref={hiddenExportRef} style={{ position: 'fixed', top: '-10000px', left: '-10000px', pointerEvents: 'none' }} />

      {/* Overlays */}
      {story.isFinished && (
        <div className="fixed inset-0 z-[100] bg-white dark:bg-slate-900 flex items-center justify-center p-6 animate-in fade-in duration-500">
          <div className="text-center space-y-10 max-w-lg">
            <Trophy size={100} className="mx-auto text-amber-600 animate-bounce" />
            <h2 className="text-6xl font-black italic text-amber-700 dark:text-amber-400">Knowledge Unlocked!</h2>
            <p className="font-serif italic text-2xl text-slate-500">You've successfully distilled research into a masterpiece.</p>
            <div className="flex flex-col sm:flex-row gap-4 justify-center">
              <button onClick={exportFullPDF} className="bg-amber-600 text-white px-10 py-5 rounded-3xl font-black text-xl shadow-2xl hover:scale-105 transition-all">Download PDF</button>
              <button onClick={() => window.location.reload()} className="bg-slate-100 dark:bg-slate-800 px-10 py-5 rounded-3xl font-black text-xl hover:scale-105 transition-all">Write New Tale</button>
            </div>
          </div>
        </div>
      )}

      {zoomImage && (
        <div className="fixed inset-0 z-[150] bg-black/98 flex items-center justify-center p-4 cursor-zoom-out" onClick={() => setZoomImage(null)}>
          <img src={zoomImage} className="max-w-full max-h-full rounded-2xl shadow-2xl" alt="Zoomed Scene" />
        </div>
      )}
    </div>
  );
};

const root = createRoot(document.getElementById('root')!);
root.render(<App />);