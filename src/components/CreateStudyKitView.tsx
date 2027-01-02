import React, { useState, useRef, useEffect } from 'react';
import { useTheme } from '../services/themeService';
import type { StudyKit, DocumentAsset } from '../types';
import {
  ArrowRight,
  FileText,
  Upload,
  Globe,
  Tag,
  Loader2,
  CheckCircle2,
  BookOpen,
  Brain,
  Layers,
  Headphones,
  AlertCircle,
  X,
  MessageSquareText,
  FileCheck2,
  Info,
  Compass,
  Search,
  Image as ImageIcon,
  RotateCcw,
  Settings,
  Lock,
  Key,
  ScanText,
} from 'lucide-react';

const YoutubeIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg className={className} viewBox="0 0 24 24" fill="currentColor">
    <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"/>
  </svg>
);
import {
  processContentAsync,
  extractFromYouTube,
  extractFromURL,
  extractFromFile,
  sanitizeExtractedText,
} from '../engine/contentProcessor';
import type { ProcessedContent, FileExtractionProgress } from '../engine/contentProcessor';
import { getAISettings, researchTopicAndGenerateKit, isAIWorking } from '../services/aiService';
import { googleDriveService } from '../services/googleDriveService';
import { isLocalHostUrl } from '../utils/urlSafety';

export type InputTab = 'topic' | 'text' | 'file' | 'link' | 'youtube';
type CreationPhase = 'input' | 'processing' | 'success' | 'error';

interface CreateStudyKitViewProps {
  onKitCreated: (kit: StudyKit) => void;
  initialTab?: InputTab;
  onOpenAISettings?: () => void;
  userId?: string | null;
  onImportCrkitFile?: (file: File) => void;
}

const SUGGESTED_TOPICS = [
  'Resistencia bacteriana a antibióticos',
  'Contratos mercantiles y responsabilidad civil',
  'Mecánica cuántica y superposición',
  'Ciclo de Krebs y fosforilación oxidativa',
  'Estructura del proceso penal acusatorio',
  'Algoritmos de búsqueda y complejidad Big-O',
  'Neurotransmisores y sinapsis neuronal',
];

import { getStoredCustomMaterias } from '../services/materiaService';
import { useLibrarySnapshot } from './useLibrarySnapshot';
import { saveAssetsToIndexedDB } from '../services/storageService';

const MAX_UPLOADED_FILES = 15;

const DEFAULT_FOCUS_AREAS = [
  'General',
];

const TABS: { id: InputTab; label: string; icon: React.ReactNode; description: string }[] = [
  { id: 'topic', label: 'Crear por Tema', icon: <Compass className="w-5 h-5 text-amber-400" />, description: 'Síntesis con IA y consulta de Wikipedia' },
  { id: 'text', label: 'Texto / Notas', icon: <FileText className="w-5 h-5" />, description: 'Pega tus apuntes, notas o cualquier texto' },
  { id: 'file', label: `Archivos (Hasta ${MAX_UPLOADED_FILES})`, icon: <Upload className="w-5 h-5" />, description: 'Word, PowerPoint, Excel, OpenDocument, EPUB, PDF, HTML, Imágenes, TXT o CSV' },
  { id: 'link', label: 'Enlace Web', icon: <Globe className="w-5 h-5" />, description: 'Lector web inteligente sin anuncios ni restricciones CORS' },
  { id: 'youtube', label: 'YouTube', icon: <YoutubeIcon className="w-5 h-5 text-red-500" />, description: 'Extrae contenido de un video de YouTube' },
];

const materiaEvents = ['thea_materias_updated'];

export const CreateStudyKitView: React.FC<CreateStudyKitViewProps> = ({
  onKitCreated,
  initialTab = 'topic',
  onOpenAISettings,
  userId = null,
  onImportCrkitFile,
}) => {
  const [activeTab, setActiveTab] = useState<InputTab>(initialTab);

  React.useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);

  React.useEffect(() => {
    return () => {
      extractionAbortRef.current?.abort();
    };
  }, []);

  const [phase, setPhase] = useState<CreationPhase>('input');
  const [title, setTitle] = useState('');
  const [isTitleManuallyEdited, setIsTitleManuallyEdited] = useState(false);
  const [description, setDescription] = useState('');

  const readFocusAreas = React.useCallback(() => {
    const custom = getStoredCustomMaterias(userId).map(m => m.name);
    return Array.from(new Set([...DEFAULT_FOCUS_AREAS, ...custom]));
  }, [userId]);
  const [focusAreas] = useLibrarySnapshot(readFocusAreas, materiaEvents);

  const [isAIActive, setIsAIActive] = useState<boolean>(isAIWorking);
  const [settings, setSettings] = useState(getAISettings);
  const [driveLinked, setDriveLinked] = useState(() => googleDriveService.isLinked());
  useEffect(() => googleDriveService.subscribe(() => setDriveLinked(googleDriveService.isLinked())), []);
  const localAI = isLocalHostUrl(settings.baseUrl);
  let provider = 'el proveedor configurado';
  try {
    provider = new URL(settings.baseUrl).hostname || provider;
  } catch {
    // Un endpoint en edición puede estar incompleto.
  }
  const groqBackup = provider === 'ollama.com' && settings.groqApiKey?.startsWith('gsk_');

  React.useEffect(() => {
    const handleSettingsChange = () => {
      setIsAIActive(isAIWorking());
      setSettings(getAISettings());
      setDriveLinked(googleDriveService.isLinked());
    };
    window.addEventListener('thea_ai_settings_changed', handleSettingsChange);
    window.addEventListener('storage', handleSettingsChange);
    return () => {
      window.removeEventListener('thea_ai_settings_changed', handleSettingsChange);
      window.removeEventListener('storage', handleSettingsChange);
    };
  }, []);

  // Tab-specific inputs
  const [topicQuery, setTopicQuery] = useState('');
  const [topicFocus, setTopicFocus] = useState('General');
  const [textInput, setTextInput] = useState('');
  const [youtubeURL, setYoutubeURL] = useState('');
  const [linkURL, setLinkURL] = useState('');
  const [uploadedMaterials, setUploadedMaterials] = useState<{
    id: string;
    file: File;
    text: string;
    assets: DocumentAsset[];
    title: string;
    size: number;
    ocrUsed?: boolean;
    ocrPagesCount?: number;
    ocrWarning?: string;
    ocrNote?: string;
  }[]>([]);
  const [isExtractingFile, setIsExtractingFile] = useState(false);
  const [extractionProgress, setExtractionProgress] = useState<FileExtractionProgress | null>(null);
  const [fileExtractError, setFileExtractError] = useState('');
  const fileOcrWarning = React.useMemo(
    () => uploadedMaterials.map(m => m.ocrWarning).filter((w): w is string => Boolean(w)).join('\n'),
    [uploadedMaterials]
  );
  const fileOcrNote = uploadedMaterials.map(m => m.ocrNote).filter(Boolean).join('\n');
  const extractionAbortRef = useRef<AbortController | null>(null);
  const createAbortRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return () => {
      createAbortRef.current?.abort();
      extractionAbortRef.current?.abort();
    };
  }, []);

  // Results
  const [result, setResult] = useState<ProcessedContent | null>(null);
  const [errorMessage, setErrorMessage] = useState('');
  const { theme } = useTheme();

  // Processing animation
  const [processStep, setProcessStep] = useState('');

  const currentTab = React.useMemo(() => TABS.find(t => t.id === activeTab), [activeTab]);

  const corpusStats = React.useMemo(() => {
    let totalChars = 0;
    let totalAssets = 0;
    for (let i = 0; i < uploadedMaterials.length; i++) {
      totalChars += uploadedMaterials[i].text.length;
      totalAssets += uploadedMaterials[i].assets.length;
    }
    const estimatedQuestions = Math.max(1, Math.floor(totalChars / 400));
    return { totalChars, totalAssets, estimatedQuestions };
  }, [uploadedMaterials]);

  const handleCreate = async () => {
    if (!isAIActive) {
      if (onOpenAISettings) {
        onOpenAISettings();
      }
      setErrorMessage('Debes configurar una clave de API personal (Ollama Cloud, Groq, Gemini, DeepSeek o local) y verificar la conexión para generar nuevos kits de estudio.');
      setPhase('error');
      return;
    }

    createAbortRef.current?.abort();
    const controller = new AbortController();
    createAbortRef.current = controller;
    setPhase('processing');
    setErrorMessage('');

    try {
      let rawText = '';
      let autoTitle = title;
      let kitDescription = description;
      let researchReferences: StudyKit['researchReferences'];
      let assetsToUse: DocumentAsset[] = [];

      // Step 1: Extract / Research content based on tab
      if (activeTab === 'topic') {
        if (!topicQuery.trim()) throw new Error('Ingresa el tema que deseas investigar para generar el Study Kit.');
        setProcessStep('Buscando referencias en Wikipedia...');
        const researched = await researchTopicAndGenerateKit(topicQuery, topicFocus, controller.signal);
        rawText = researched.text;
        if (!autoTitle) autoTitle = researched.title;
        researchReferences = researched.references;
        if (!researchReferences.length) {
          kitDescription = ['Síntesis de IA sin fuentes externas verificadas.', description].filter(Boolean).join(' ');
        } else if (!description) {
          kitDescription = 'Síntesis de IA con referencias de Wikipedia sobre «' + autoTitle + '».';
        }
      } else if (activeTab === 'text') {
        setProcessStep('Procesando apuntes y notas...');
        if (!textInput.trim()) throw new Error('Escribe o pega tu material de estudio en el campo de texto.');
        rawText = textInput;
        if (!autoTitle) autoTitle = textInput.split('\n')[0].slice(0, 60) || 'Mi Material de Estudio';
      } else if (activeTab === 'youtube') {
        setProcessStep('Extrayendo transcripción del video...');
        if (!youtubeURL.trim()) throw new Error('Pega la URL del video de YouTube.');
        const yt = await extractFromYouTube(youtubeURL, controller.signal);
        rawText = yt.text;
        if (!autoTitle) autoTitle = yt.title;
      } else if (activeTab === 'file') {
        setProcessStep('Extrayendo y unificando contenido de los materiales subidos...');
        if (uploadedMaterials.length === 0) throw new Error('Selecciona al menos un archivo para subir a este kit.');
        
        rawText = uploadedMaterials
          .map((m, idx) => `=== MATERIAL DE ESTUDIO ${idx + 1}: ${m.title} (${m.file.name}) ===\n\n${m.text}`)
          .join('\n\n\n');
        // Unificar y etiquetar exhaustivamente los activos de cada material importado
        const allAssets = uploadedMaterials.flatMap((m, materialOffset) =>
          m.assets.map(a => {
            const isTagged = a.caption && a.caption.includes(m.file.name);
            const newCaption = isTagged
              ? a.caption
              : `[${m.file.name}] ${a.caption || `Figura #${a.pageOrSlide || 1}`}`;
            return {
              ...a,
              materialIndex: materialOffset + 1,
              caption: newCaption,
              contextNearby: a.contextNearby || `Material: ${m.file.name}`,
            };
          })
        );

        // Deduplicar imágenes solo si coinciden exactamente en longitud y muestras de contenido
        const seenSignatures = new Set<string>();
        assetsToUse = allAssets.filter(a => {
          if (!a.dataUrl) return true;
          const len = a.dataUrl.length;
          const sig = `${a.materialIndex}:${a.pageOrSlide}:${len}:${a.dataUrl.slice(Math.floor(len / 2), Math.floor(len / 2) + 40)}:${a.dataUrl.slice(-40)}`;
          if (seenSignatures.has(sig)) return false;
          seenSignatures.add(sig);
          return true;
        });

        if (!autoTitle && uploadedMaterials[0]) {
          autoTitle = uploadedMaterials.length === 1
            ? uploadedMaterials[0].title
            : `${uploadedMaterials[0].title} y ${uploadedMaterials.length - 1} más`;
        }
      } else if (activeTab === 'link') {
        setProcessStep('Rastreando y leyendo página web con Jina AI...');
        if (!linkURL.trim()) throw new Error('Pega la URL de la página web.');
        const urlData = await extractFromURL(linkURL, controller.signal);
        rawText = urlData.text;
        if (!autoTitle) autoTitle = urlData.title;
      }

      // Step 2: Generate questions
      setProcessStep('Analizando núcleos pedagógicos y formulando el bloque inicial...');

      // Process questions with AI Pedagogical Engine, Multimodal RAG and AI Classification
      const processed = await processContentAsync(
        rawText,
        autoTitle,
        kitDescription || undefined,
        assetsToUse,
        (step) => setProcessStep(step),
        isTitleManuallyEdited,
        {
          signal: controller.signal,
          preclassified:
            activeTab === 'topic' && autoTitle
              ? { title: autoTitle, category: topicFocus || 'General' }
              : undefined,
        }
      );

      if (controller.signal.aborted || createAbortRef.current !== controller) return;
      if (researchReferences) processed.kit.researchReferences = researchReferences;
      if (activeTab === 'file' && uploadedMaterials.length > 0) {
        if (fileOcrWarning) processed.kit.extractionWarning = fileOcrWarning;
        if (fileOcrNote) processed.kit.extractionNote = fileOcrNote;
        processed.kit.sourceMaterials = uploadedMaterials.map(m => ({
          id: m.id,
          name: m.file.name,
          size: m.size,
          type: m.file.type,
          rawText: sanitizeExtractedText(m.text),
        }));
      }

      if (activeTab === 'topic' && topicFocus) {
        processed.kit.category = topicFocus;
      }
      processed.kit.studyGuideDepth = 'ultra';

      // Persistir inmediatamente los activos en IndexedDB sin esperar a que el usuario cambie de pantalla
      if (processed.kit.assets && processed.kit.assets.length > 0) {
        await saveAssetsToIndexedDB(processed.kit.assets);
      }

      if (controller.signal.aborted || createAbortRef.current !== controller) return;
      setResult(processed);
      // Navegación directa e inmediata a Smart Study sin mostrar pantalla intermedia de éxito
      onKitCreated(processed.kit);
    } catch (err: unknown) {
      if (createAbortRef.current !== controller) return;
      if ((err as Error)?.name === 'AbortError' || controller.signal.aborted) {
        setPhase('input');
        setProcessStep('');
        return;
      }
      const msg = err instanceof Error ? err.message : 'Ocurrió un error inesperado al procesar el contenido.';
      setErrorMessage(msg);
      setPhase('error');
    } finally {
      if (createAbortRef.current === controller) {
        createAbortRef.current = null;
      }
    }
  };

  const handleProcessFileSelection = async (files: FileList | File[] | File) => {
    const filesArray: File[] = files instanceof File ? [files] : Array.from(files);
    if (filesArray.length === 0 || extractionAbortRef.current) return;

    // Detectar paquetes offline .crkit de ContraReloj y enrutarlos al importador directo
    const crkitFile = filesArray.find((f) => f.name.toLowerCase().endsWith('.crkit'));
    if (crkitFile && onImportCrkitFile) {
      onImportCrkitFile(crkitFile);
      return;
    }

    const currentCount = uploadedMaterials.length;
    if (currentCount >= MAX_UPLOADED_FILES) {
      setFileExtractError(`Ya has alcanzado el límite máximo de ${MAX_UPLOADED_FILES} archivos para este Study Kit. Elimina alguno si deseas reemplazarlo.`);
      return;
    }

    const availableSlots = MAX_UPLOADED_FILES - currentCount;
    const filesToProcess = filesArray.slice(0, availableSlots);
    if (filesArray.length > availableSlots) {
      setFileExtractError(`Solo se procesaron los primeros ${availableSlots} archivo(s) para no exceder el límite máximo de ${MAX_UPLOADED_FILES} archivos por kit.`);
    } else {
      setFileExtractError('');
    }

    const controller = new AbortController();
    extractionAbortRef.current = controller;
    setIsExtractingFile(true);
    setExtractionProgress({
      fileName: filesToProcess[0]?.name || '',
      stage: 'reading',
      percent: 0,
      message: `Preparando análisis de ${filesToProcess.length} archivo${filesToProcess.length !== 1 ? 's' : ''}...`,
    });

    try {
      for (let idx = 0; idx < filesToProcess.length; idx++) {
        const file = filesToProcess[idx];
        const prefix = filesToProcess.length > 1 ? `[${idx + 1}/${filesToProcess.length}] ` : '';
        const data = await extractFromFile(file, {
          enableOcr: true,
          signal: controller.signal,
          onProgress: (prog) => {
            setExtractionProgress({
              ...prog,
              message: `${prefix}${prog.message}`,
            });
          },
        });
        controller.signal.throwIfAborted();
        const newItem = {
          id: `mat-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
          file,
          text: data.text,
          assets: data.assets || [],
          title: data.title || file.name.replace(/\.[^/.]+$/, ''),
          size: file.size,
          ocrUsed: data.ocrUsed,
          ocrPagesCount: data.ocrPagesCount,
          ocrWarning: data.ocrWarning,
          ocrNote: data.ocrNote,
        };
        // Confirmar cada archivo de forma incremental para no perder archivos 1..N-1 si el N falla o se cancela
        setUploadedMaterials(prev => {
          const next = [...prev, newItem].slice(0, MAX_UPLOADED_FILES);
          if (!isTitleManuallyEdited && next.length === 1) {
            setTitle(next[0].title);
          }
          return next;
        });
      }
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setFileExtractError('Lectura de archivos cancelada.');
      } else {
        const msg = err instanceof Error ? err.message : 'Error al procesar el archivo.';
        setFileExtractError(msg);
      }
    } finally {
      extractionAbortRef.current = null;
      setIsExtractingFile(false);
      setExtractionProgress(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleCancelFileExtraction = (e: React.MouseEvent) => {
    e.stopPropagation();
    extractionAbortRef.current?.abort();
  };

  const handleRemoveMaterial = (id: string) => {
    setUploadedMaterials(prev => prev.filter(m => m.id !== id));
  };

  const handleClearAllMaterials = () => {
    setUploadedMaterials([]);
    setFileExtractError('');
  };

  const handleUseKit = () => {
    if (result) {
      onKitCreated(result.kit);
    }
  };

  const handleReset = () => {
    setPhase('input');
    setResult(null);
    setErrorMessage('');
    setProcessStep('');
    setTitle('');
    setIsTitleManuallyEdited(false);
    setDescription('');
    setTopicQuery('');
    setTopicFocus('General');
    setTextInput('');
    setYoutubeURL('');
    setLinkURL('');
    setUploadedMaterials([]);
    setFileExtractError('');
  };

  const handleFileDrop = (e: React.DragEvent) => {
    e.preventDefault();
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      setActiveTab('file');
      handleProcessFileSelection(e.dataTransfer.files);
    }
  };

  const canCreate =
    (activeTab === 'topic' && topicQuery.trim().length >= 3) ||
    (activeTab === 'text' && textInput.trim().length > 20) ||
    (activeTab === 'youtube' && youtubeURL.trim().length > 10) ||
    (activeTab === 'file' && uploadedMaterials.length > 0 && !isExtractingFile) ||
    (activeTab === 'link' && linkURL.trim().length > 10);

  // ── PROCESSING VIEW ──────────────────────────────────
  if (phase === 'processing') {
    return (
      <div className="max-w-2xl mx-auto px-6 py-20 flex flex-col items-center justify-center gap-6 animate-fadeIn">
        <div className="relative">
          <div className="w-24 h-24 rounded-3xl bg-gradient-to-tr from-violet-600 via-indigo-600 to-amber-400 p-[3px] shadow-2xl shadow-violet-900/40">
            <div className="w-full h-full bg-thea-bg rounded-[21px] flex items-center justify-center">
              <Loader2 className="w-10 h-10 text-violet-400 animate-spin" />
            </div>
          </div>
          <div className="absolute -bottom-1 -right-1 w-8 h-8 rounded-full bg-amber-500 flex items-center justify-center shadow-lg animate-pulse">
            <BookOpen className="w-4 h-4 text-slate-950" />
          </div>
        </div>

        <div className="text-center space-y-2">
          <h2 className="text-xl font-bold text-white">Creando tu Study Kit...</h2>
          <p className="text-violet-300 font-medium">{processStep}</p>
          <div className="w-64 h-1.5 rounded-full bg-thea-surface mt-4 overflow-hidden">
            <div className="h-full bg-gradient-to-r from-violet-500 to-amber-400 rounded-full animate-pulse" style={{ width: '60%' }} />
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            createAbortRef.current?.abort();
            setPhase('input');
            setProcessStep('');
          }}
          className="active-press mt-2 px-4 py-2 rounded-xl border border-white/[0.12] bg-white/[0.04] hover:bg-white/[0.08] text-slate-300 text-xs font-semibold transition-colors cursor-pointer"
        >
          Cancelar
        </button>

        <p className="text-slate-500 text-xs mt-4">
          ContraReloj Study prepara preguntas a partir del material procesado.
        </p>
      </div>
    );
  }

  // ── SUCCESS VIEW ──────────────────────────────────
  if (phase === 'success' && result) {
    return (
      <div className="max-w-2xl mx-auto px-6 py-12 animate-fadeIn">
        {/* Success Header */}
        <div className="text-center space-y-4 mb-10">
          <div className="w-20 h-20 mx-auto rounded-2xl bg-gradient-to-tr from-emerald-500 to-teal-400 flex items-center justify-center shadow-xl shadow-emerald-900/30">
            <CheckCircle2 className="w-10 h-10 text-white" />
          </div>
          <h2 className="text-2xl font-bold text-white">¡Study Kit Creado!</h2>
          <p className="text-slate-400">
            &quot;{result.kit.title}&quot; está listo para estudiar
          </p>
        </div>

        {/* Stats Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-8">
          <StatCard icon={<Brain className="w-5 h-5 text-violet-400" />} value={result.stats.questionsGenerated} label="Preguntas" />
          <StatCard icon={<Layers className="w-5 h-5 text-amber-400" />} value={result.stats.flashcardsGenerated > 0 ? result.stats.flashcardsGenerated : 'Bajo demanda'} label="Flashcards" />
          <StatCard icon={<BookOpen className="w-5 h-5 text-emerald-400" />} value={result.stats.keyTermsExtracted} label="Términos Clave" />
          <StatCard icon={<Headphones className="w-5 h-5 text-rose-400" />} value={result.kit.podcast ? result.kit.podcast.dialogue.length : 'Bajo demanda'} label="Diálogos Podcast" />
        </div>

        {/* Kit Details */}
        <div className="bg-thea-surface border border-thea-border rounded-2xl p-6 mb-8 space-y-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <span className={`text-[11px] font-bold px-3 py-1 rounded-full uppercase tracking-wider flex items-center gap-1.5 border ${
              theme === 'kitty'
                ? 'bg-pink-100 border-pink-300 text-pink-800'
                : theme === 'light'
                ? 'bg-indigo-50 border-indigo-200 text-indigo-900'
                : 'bg-violet-950/70 border-violet-500/40 text-violet-300'
            }`}>
              <Tag className="w-3.5 h-3.5 text-slate-400" />
              Materia Clasificada por IA: {result.kit.category}
            </span>
            <span className="text-xs text-slate-400">
              {result.stats.inputCharacters.toLocaleString()} caracteres procesados
            </span>
          </div>

          <div className="flex items-center gap-3">
            <div className={`w-12 h-12 rounded-xl bg-gradient-to-r ${result.kit.color} flex items-center justify-center text-white shadow-md shrink-0`}>
              <BookOpen className="w-6 h-6" />
            </div>
            <div>
              <h3 className="font-bold text-white text-base sm:text-lg">{result.kit.title}</h3>
              <p className="text-xs text-slate-400">Tema central decidido automáticamente en base al contenido</p>
            </div>
          </div>
        </div>

        {/* Included Features */}
        <div className="bg-thea-surface/50 border border-thea-border/50 rounded-2xl p-5 mb-8">
          <h4 className="text-sm font-semibold text-slate-300 mb-3">Contenido generado incluido:</h4>
          <div className="grid grid-cols-2 gap-2 text-sm">
            <FeatureItem icon={<Brain className="w-4 h-4 text-violet-400" />} text="Smart Study con preguntas adaptativas" />
            <FeatureItem icon={<BookOpen className="w-4 h-4 text-emerald-400" />} text="Guía de estudio completa en Markdown" />
            <FeatureItem icon={<Headphones className="w-4 h-4 text-rose-400" />} text="Podcast de repaso con 2 hosts" />
            <FeatureItem icon={<MessageSquareText className="w-4 h-4 text-amber-400" />} text="Tutor IA para resolución de dudas" />
            <FeatureItem icon={<FileCheck2 className="w-4 h-4 text-sky-400" />} text="Exámenes de práctica configurables" />
            <FeatureItem icon={<Layers className="w-4 h-4 text-fuchsia-400" />} text="Flashcards con tracking de dominio" />
          </div>
        </div>

        {/* Actions */}
        <div className="flex flex-col sm:flex-row gap-3">
          <button
            onClick={handleUseKit}
            className="flex-1 py-3.5 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white font-bold text-base transition-all shadow-lg shadow-violet-900/30 flex items-center justify-center gap-2"
          >
            <ArrowRight className="w-5 h-5" />
            Empezar a Estudiar
          </button>
          <button
            onClick={handleReset}
            className="px-6 py-3.5 rounded-xl bg-thea-surface border border-thea-border text-slate-300 hover:text-white hover:bg-thea-surfaceLight transition-all font-medium"
          >
            Crear Otro
          </button>
        </div>
      </div>
    );
  }

  // ── ERROR VIEW ──────────────────────────────────
  if (phase === 'error') {
    return (
      <div className="max-w-2xl mx-auto px-6 py-16 flex flex-col items-center justify-center gap-6 animate-fadeIn">
        <div className="w-20 h-20 rounded-2xl bg-gradient-to-tr from-red-600 to-rose-500 flex items-center justify-center shadow-xl shadow-red-900/30">
          <AlertCircle className="w-10 h-10 text-white" />
        </div>
        <div className="text-center space-y-3">
          <h2 className="text-xl font-bold text-white">Error de Conexión con el Motor de IA</h2>
          <div className="text-left bg-red-950/40 border border-red-500/30 rounded-2xl p-4 text-xs font-mono text-red-200 max-w-lg mx-auto whitespace-pre-line leading-relaxed">
            {errorMessage}
          </div>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            Las evaluaciones de Contrareloj Study son generadas de forma exclusivamente coherente por IA, sin utilizar preguntas mecánicas ni distractores sintéticos al azar.
          </p>
          <div className="p-3 bg-violet-950/30 border border-violet-500/30 rounded-xl text-xs text-violet-200 max-w-md mx-auto">
            Puedes reintentar con el motor del servidor o pulsar en <strong>&quot;Configurar IA&quot;</strong> si deseas utilizar tu propia clave de API personal (Google Gemini, Groq, OpenAI, DeepSeek u Ollama local).
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-3 w-full max-w-md mt-2">
          {onOpenAISettings && (
            <button
              onClick={onOpenAISettings}
              className="flex-1 py-3 px-5 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white font-bold text-sm transition-all shadow-lg shadow-violet-900/30 flex items-center justify-center gap-2"
            >
              <Settings className="w-4 h-4 text-amber-400" />
              Configurar IA
            </button>
          )}
          <button
            onClick={() => handleCreate()}
            className="flex-1 py-3 px-5 rounded-xl bg-thea-surface border border-violet-500/40 text-violet-300 hover:text-white hover:bg-violet-950/40 transition-all font-semibold text-sm flex items-center justify-center gap-2"
          >
            <RotateCcw className="w-4 h-4" />
            Reintentar con IA
          </button>
        </div>

        <button
          onClick={() => setPhase('input')}
          className="text-xs text-slate-400 hover:text-white underline underline-offset-4 transition-colors"
        >
          Volver a editar material
        </button>
      </div>
    );
  }

  // ── INPUT VIEW (main) ──────────────────────────────────
  return (
    <div
      className="max-w-3xl mx-auto px-4 sm:px-6 py-8 animate-fadeIn"
      onDragOver={(e) => e.preventDefault()}
      onDrop={handleFileDrop}
    >
      {/* Header */}
      <div className="text-center mb-8">
        <span className="text-xs font-bold text-zinc-400 uppercase tracking-widest block mb-2">
          INVESTIGACIÓN CIENTÍFICA ACTIVA
        </span>
        <h1 className="text-2xl sm:text-3xl font-bold text-white mb-2 tracking-tight">
          Crear Study Kit
        </h1>
        <p className="text-zinc-400 text-sm max-w-lg mx-auto">
          Escribe un tema, sube archivos o agrega notas y enlaces para crear tu kit.
        </p>
      </div>

      {/* Aviso de bloqueo si no hay API verificada */}
      {!isAIActive && (
        <div className="mb-6 p-6 rounded-3xl bg-thea-surface/90 border border-thea-border text-center shadow-xl animate-fadeIn">
          <div className="w-12 h-12 rounded-2xl bg-thea-surfaceLight border border-thea-border mx-auto flex items-center justify-center mb-3 text-amber-400">
            <Lock className="w-6 h-6" />
          </div>
          <h2 className="text-base sm:text-lg font-bold text-slate-200 mb-1">
            Generador en Pausa (Opciones en Gris)
          </h2>
          <p className="text-xs text-slate-400 max-w-md mx-auto mb-4 leading-relaxed">
            Todas las opciones están deshabilitadas hasta que ingreses tu API Key personal y se verifique automáticamente con éxito (200 OK). Una vez verificada, ¡volverá todo el color!
          </p>
          {onOpenAISettings && (
            <button
              type="button"
              onClick={onOpenAISettings}
              className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white font-bold text-xs sm:text-sm shadow-lg shadow-violet-900/30 inline-flex items-center gap-2 cursor-pointer transition-all active:scale-95"
            >
              <Key className="w-4 h-4 text-amber-400" />
              <span>Configurar y Probar API Key</span>
            </button>
          )}
        </div>
      )}

      <div className={!isAIActive ? 'grayscale opacity-40 pointer-events-none select-none transition-all duration-300' : 'transition-all duration-300'}>
        {/* Tab Selector */}
      <div className="w-full max-w-full min-w-0 flex sm:grid sm:grid-cols-5 gap-2 mb-6 overflow-x-auto pb-1 scrollbar-none touch-pan-x">
        {TABS.map(tab => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`flex flex-col items-center justify-center gap-2 p-3 sm:p-3.5 rounded-xl border transition-[transform,background-color,border-color,color] duration-150 shrink-0 min-w-[105px] sm:min-w-0 cursor-pointer active:scale-[0.985] ${
              activeTab === tab.id
                ? theme === 'dark'
                  ? 'bg-white/10 border-white/20 text-white shadow-sm font-semibold'
                  : theme === 'kitty'
                  ? 'bg-pink-100 border-pink-400 text-pink-950 shadow-sm font-semibold'
                  : 'bg-zinc-900 border-zinc-900 text-white shadow-sm font-semibold'
                : theme === 'dark'
                ? 'bg-white/[0.025] border-white/[0.08] text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.05]'
                : 'bg-white border-slate-200 text-slate-700 hover:text-zinc-950 hover:bg-slate-50'
            }`}
          >
            {tab.icon}
            <span className="text-xs font-semibold text-center leading-tight">{tab.label}</span>
          </button>
        ))}
      </div>

      {/* Tab Content */}
      <div className="bg-[#0e0b16]/95 border border-white/[0.08] rounded-2xl p-6 mb-6 shadow-[0_12px_40px_rgba(0,0,0,0.5),inset_0_1px_0_rgba(255,255,255,0.08)]">
        <p className="text-xs text-slate-500 mb-4 flex items-center gap-1.5">
          {currentTab?.icon}
          {currentTab?.description}
        </p>

        {/* TOPIC TAB */}
        {activeTab === 'topic' && (
          <div className="space-y-5">
            <div className="relative">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-5 h-5 text-amber-400" />
              <input
                type="text"
                value={topicQuery}
                onChange={(e) => setTopicQuery(e.target.value)}
                placeholder="Escribe el tema a investigar (ej. Resistencia bacteriana a antibióticos, Contratos civiles...)"
                className="w-full bg-thea-bg border border-thea-border rounded-xl py-3.5 pl-12 pr-4 text-base md:text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-amber-500"
              />
              {topicQuery && (
                <button
                  onClick={() => setTopicQuery('')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* Focus Area Selection */}
            <div>
              <label className={`text-xs font-semibold block mb-2 ${
                theme === 'dark' ? 'text-slate-400' : theme === 'kitty' ? 'text-pink-800' : 'text-slate-600'
              }`}>
                Área de Enfoque Académico:
              </label>
              <div className="flex flex-wrap gap-2">
                {(topicFocus && !focusAreas.includes(topicFocus) ? [...focusAreas, topicFocus] : focusAreas).map(area => (
                  <button
                    key={area}
                    type="button"
                    onClick={() => setTopicFocus(area)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                      topicFocus === area
                        ? theme === 'dark'
                          ? 'bg-amber-500/20 border-amber-500 text-amber-300'
                          : theme === 'kitty'
                          ? 'bg-pink-500 border-pink-500 text-white keep-white shadow-sm'
                          : 'bg-amber-100 border-amber-500 text-amber-950 font-semibold'
                        : theme === 'dark'
                        ? 'bg-thea-bg border-thea-border text-slate-400 hover:text-slate-200 hover:bg-thea-surfaceLight'
                        : theme === 'kitty'
                        ? 'bg-white border-pink-200 text-pink-800 hover:bg-pink-50'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {area}
                  </button>
                ))}
              </div>
            </div>

            {/* Suggested topics pills */}
            <div>
              <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider block mb-2">
                Temas sugeridos
              </span>
              <div className="flex flex-wrap gap-1.5">
                {SUGGESTED_TOPICS.map((sug, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => {
                      setTopicQuery(sug);
                      const sugLow = sug.toLowerCase();
                      if (sugLow.includes('antibióticos') || sugLow.includes('krebs') || sugLow.includes('neuronal')) {
                        setTopicFocus('Ciencias Médicas');
                      } else if (sugLow.includes('contratos') || sugLow.includes('penal')) {
                        setTopicFocus('Derecho');
                      } else if (sugLow.includes('cuántica')) {
                        setTopicFocus('Ciencias Básicas');
                      } else if (sugLow.includes('algoritmos')) {
                        setTopicFocus('Ingeniería / Tecnología');
                      }
                    }}
                    className="px-2.5 py-1 rounded-md bg-thea-bg border border-thea-border/80 text-[11px] text-slate-400 hover:text-white hover:border-violet-500 transition-colors text-left"
                  >
                    {sug}
                  </button>
                ))}
              </div>
            </div>

            {/* Evidence Callout */}
            <div className={`border rounded-xl p-3.5 flex items-start gap-2.5 ${
              theme === 'dark'
                ? 'bg-amber-950/20 border-amber-500/30'
                : theme === 'kitty'
                ? 'bg-pink-50 border-pink-200'
                : 'bg-amber-50 border-amber-200'
            }`}>
              <Compass className={`w-4 h-4 shrink-0 mt-0.5 ${
                theme === 'dark' ? 'text-amber-400' : theme === 'kitty' ? 'text-pink-600' : 'text-amber-600'
              }`} />
              <p className={`text-xs leading-relaxed ${
                theme === 'dark' ? 'text-amber-200/90' : theme === 'kitty' ? 'text-pink-950' : 'text-amber-950'
              }`}>
                Se consulta Wikipedia en español o inglés. Puedes revisar los extractos en la guía.
                Si la búsqueda falla, el kit quedará identificado como síntesis de IA sin fuentes verificadas.
              </p>
            </div>
          </div>
        )}

        {/* TEXT TAB */}
        {activeTab === 'text' && (
          <textarea
            value={textInput}
            onChange={(e) => setTextInput(e.target.value)}
            placeholder="Pega aquí tus apuntes, notas de clase, texto del libro, resumen, o cualquier contenido de estudio...&#10;&#10;Tip: Cuanto más contenido proporciones, más preguntas y flashcards se generarán. Mínimo recomendado: 200 caracteres."
            className="w-full h-64 bg-thea-bg border border-thea-border rounded-xl p-4 text-base md:text-sm text-slate-200 placeholder-slate-600 focus:outline-none focus:ring-2 focus:ring-violet-500 resize-y font-mono"
          />
        )}

        {/* YOUTUBE TAB */}
        {activeTab === 'youtube' && (
          <div className="space-y-4">
            <div className="relative">
              <YoutubeIcon className="absolute left-3.5 top-1/2 -translate-y-1/2 w-5 h-5 text-red-500" />
              <input
                type="url"
                value={youtubeURL}
                onChange={(e) => setYoutubeURL(e.target.value)}
                placeholder="https://www.youtube.com/watch?v=..."
                className="w-full bg-thea-bg border border-thea-border rounded-xl py-3.5 pl-12 pr-4 text-base md:text-sm text-slate-200 placeholder-slate-600 focus:outline-none focus:ring-2 focus:ring-violet-500"
              />
            </div>
            <div className="bg-thea-bg/50 rounded-xl p-4 border border-thea-border/50 flex items-start gap-2.5">
              <Info className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
              <p className="text-xs text-slate-500">
                <strong className="text-slate-400">Consejo:</strong> Si la transcripción automática no está disponible,
                copia las notas o subtítulos del video y pégalos en la pestaña &quot;Texto / Notas&quot;.
              </p>
            </div>
          </div>
        )}

        {/* FILE TAB */}
        {activeTab === 'file' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <span className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5 tabular-nums">
                <Upload className="w-4 h-4 text-violet-400" />
                Materiales de estudio ({uploadedMaterials.length} de {MAX_UPLOADED_FILES} máx.)
              </span>
              <div className="flex items-center gap-3">
                {uploadedMaterials.length >= 2 && (
                  <button
                    type="button"
                    onClick={handleClearAllMaterials}
                    className="px-2.5 py-1 rounded-lg border border-red-500/30 bg-red-950/20 text-red-300 hover:bg-red-950/50 hover:text-red-200 text-[11px] font-bold transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] cursor-pointer"
                  >
                    Vaciar todo
                  </button>
                )}
                <span className="text-[11px] text-slate-400">
                  Combina hasta {MAX_UPLOADED_FILES} archivos (PDF, Imágenes OCR, Word, PPTX, TXT)
                </span>
              </div>
            </div>

            {/* Lista de materiales cargados (scroll compacto cuando supera 3 archivos) */}
            {uploadedMaterials.length > 0 && (
              <div
                className={
                  uploadedMaterials.length > 3
                    ? 'max-h-[340px] overflow-y-auto pr-1.5 space-y-2.5 rounded-2xl border border-white/[0.06] bg-white/[0.015] p-2'
                    : 'space-y-2.5'
                }
              >
                {uploadedMaterials.map((mat, idx) => (
                  <div
                    key={mat.id}
                    className="p-3.5 rounded-2xl bg-thea-bg/90 border border-thea-border/80 flex items-center justify-between gap-4 shadow-sm"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-violet-600/20 border border-violet-500/30 flex items-center justify-center shrink-0 text-violet-300 font-bold text-xs tabular-nums">
                        {idx + 1}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-white truncate">{mat.file.name}</p>
                        <div className="flex items-center gap-2 text-xs text-slate-400 mt-0.5 flex-wrap">
                          <span className="tabular-nums">{(mat.size / 1024).toFixed(1)} KB</span>
                          <span>•</span>
                          <span className="text-emerald-400 font-medium tabular-nums">{mat.text.length.toLocaleString()} caracteres</span>
                          {mat.ocrUsed && (
                            <>
                              <span>•</span>
                              <span
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-violet-500/15 border border-violet-400/30 text-violet-300 font-semibold text-[11px] tabular-nums"
                                title="Texto extraído mediante lector OCR local en navegador"
                              >
                                <ScanText className="w-3 h-3 text-violet-300" />
                                {mat.ocrPagesCount && mat.ocrPagesCount > 1
                                  ? `OCR · ${mat.ocrPagesCount} págs.`
                                  : mat.file.type.startsWith('image/')
                                  ? 'OCR · Imagen leída'
                                  : 'OCR · 1 pág.'}
                              </span>
                            </>
                          )}
                          {mat.assets.length > 0 && (
                            <>
                              <span>•</span>
                              <span className="text-violet-300 flex items-center gap-1 tabular-nums">
                                <ImageIcon className="w-3 h-3 text-violet-400" />
                                {mat.assets.length} visual{mat.assets.length !== 1 ? 'es' : ''}
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleRemoveMaterial(mat.id)}
                      className="px-3 py-1.5 rounded-lg border border-red-500/30 text-red-400 hover:bg-red-950/40 hover:text-red-300 text-xs font-bold transition-colors cursor-pointer shrink-0"
                    >
                      Quitar
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* Zona para agregar archivos */}
            {uploadedMaterials.length >= MAX_UPLOADED_FILES ? (
              <div className="border border-violet-500/40 bg-violet-950/20 rounded-xl p-6 text-center space-y-2">
                <div className="w-9 h-9 rounded-xl bg-violet-600/20 border border-violet-500/30 flex items-center justify-center mx-auto text-violet-300">
                  <CheckCircle2 className="w-5 h-5 text-emerald-400" />
                </div>
                <p className="text-sm font-semibold text-white tabular-nums">
                  Límite de {MAX_UPLOADED_FILES} archivos alcanzado ({MAX_UPLOADED_FILES} de {MAX_UPLOADED_FILES})
                </p>
                <p className="text-xs text-slate-400 max-w-md mx-auto">
                  Cada archivo ha sido analizado separando texto e imágenes. Para añadir o reemplazar un archivo, elimina alguno de la lista superior o usa &quot;Vaciar todo&quot;.
                </p>
              </div>
            ) : (
              <div
                onClick={() => !isExtractingFile && fileInputRef.current?.click()}
                className={`border-2 border-dashed border-thea-border rounded-xl p-8 flex flex-col items-center justify-center transition-[border-color,background-color] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] group ${
                  isExtractingFile
                    ? 'cursor-default border-violet-500/50 bg-violet-950/15'
                    : 'cursor-pointer hover:border-violet-500 hover:bg-violet-950/10'
                }`}
              >
                {isExtractingFile ? (
                  <div className="w-full max-w-md text-center space-y-3">
                    <div className="w-10 h-10 rounded-xl bg-violet-500/15 border border-violet-400/30 flex items-center justify-center mx-auto">
                      {extractionProgress?.stage === 'ocr_init' || extractionProgress?.stage === 'ocr_page' ? (
                        <ScanText className="w-5 h-5 text-violet-300 animate-pulse" />
                      ) : (
                        <Loader2 className="w-5 h-5 text-violet-400 animate-spin" />
                      )}
                    </div>
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-violet-200 truncate">
                          {extractionProgress?.message || 'Extrayendo texto e imágenes de los archivos...'}
                        </span>
                        <span className="font-bold text-violet-300 tabular-nums shrink-0">
                          {extractionProgress ? `${extractionProgress.percent}%` : '...'}
                        </span>
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                        <div
                          className="h-full w-full rounded-full bg-gradient-to-r from-violet-500 to-indigo-400 origin-left transition-transform duration-200 ease-[cubic-bezier(0.23,1,0.32,1)]"
                          style={{
                            transform: `scaleX(${Math.max(0.05, Math.min(1, (extractionProgress?.percent ?? 12) / 100))})`,
                          }}
                        />
                      </div>
                      {extractionProgress?.stage === 'ocr_init' && (
                        <p className="text-[11px] text-slate-400">
                          La primera lectura descarga los diccionarios ES + EN y los guarda en caché local del navegador.
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={handleCancelFileExtraction}
                      className="px-3 py-1 rounded-lg border border-white/10 bg-white/[0.04] hover:bg-white/[0.08] text-[11px] font-semibold text-slate-300 hover:text-white transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] cursor-pointer"
                    >
                      Cancelar lectura
                    </button>
                  </div>
                ) : (
                  <div className="text-center space-y-2">
                    <Upload className="w-10 h-10 text-slate-500 mx-auto group-hover:text-violet-400 transition-colors" />
                    <div>
                      <p className="text-sm font-semibold text-slate-300 group-hover:text-white transition-colors tabular-nums">
                        {uploadedMaterials.length === 0
                          ? `Haz clic o arrastra tus archivos aquí (1 a ${MAX_UPLOADED_FILES} archivos)`
                          : `+ Añadir otro archivo (${uploadedMaterials.length} de ${MAX_UPLOADED_FILES} cargados)`}
                      </p>
                      <p className="text-xs text-slate-500 mt-1">
                        PDF (digital o escaneado con OCR), Word, PowerPoint, Excel, OpenDocument, EPUB, HTML, Imágenes (OCR ES+EN), TXT, Markdown, CSV
                      </p>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Error display if file extraction fails */}
            {fileExtractError && (
              <div className="bg-red-950/30 border border-red-500/40 rounded-xl p-4 text-xs text-red-200 whitespace-pre-line space-y-2">
                <div className="flex items-center gap-2 font-bold text-red-400">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>Atención con este archivo</span>
                </div>
                <p>{fileExtractError}</p>
              </div>
            )}

            {/* Non-blocking OCR warning display */}
            {fileOcrWarning && (
              <div className="bg-amber-950/30 border border-amber-500/40 rounded-xl p-4 text-xs text-amber-200 whitespace-pre-line space-y-2">
                <div className="flex items-center gap-2 font-bold text-amber-400">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>Aviso del lector OCR</span>
                </div>
                <p>{fileOcrWarning}</p>
              </div>
            )}

            {fileOcrNote && <p className="text-xs text-slate-400 whitespace-pre-line">{fileOcrNote}</p>}
            {/* Resumen del corpus combinado */}
            {uploadedMaterials.length > 0 && (
              <div className="bg-thea-bg/80 border border-emerald-500/30 rounded-xl p-4 space-y-2">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <span className="text-xs font-semibold text-emerald-400 flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4" />
                    Corpus integrado listo ({corpusStats.totalChars.toLocaleString()} caracteres totales)
                  </span>
                  <div className="flex items-center gap-2 text-[11px] text-slate-400">
                    <span>
                      {corpusStats.totalAssets} activos visuales combinados
                    </span>
                    <span>•</span>
                    <span>
                      ~{corpusStats.estimatedQuestions} preguntas estimadas
                    </span>
                  </div>
                </div>
              </div>
            )}

            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".crkit,.pdf,.docx,.doc,.pptx,.ppt,.xlsx,.xlsm,.xls,.odt,.odp,.ods,.epub,.html,.htm,.txt,.xml,.csv,.json,.md,.rtf,.text,.png,.jpg,.jpeg,.webp,.svg,.gif,.bmp,.avif,.tiff,image/*"
              className="hidden"
              disabled={uploadedMaterials.length >= MAX_UPLOADED_FILES}
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) {
                  handleProcessFileSelection(e.target.files);
                }
              }}
            />
          </div>
        )}

        {/* LINK TAB */}
        {activeTab === 'link' && (
          <div className="space-y-4">
            <div className="relative">
              <Globe className="absolute left-3.5 top-1/2 -translate-y-1/2 w-5 h-5 text-blue-400" />
              <input
                type="url"
                value={linkURL}
                onChange={(e) => setLinkURL(e.target.value)}
                placeholder="https://ejemplo.com/articulo-de-estudio o https://es.wikipedia.org/wiki/..."
                className="w-full bg-thea-bg border border-thea-border rounded-xl py-3.5 pl-12 pr-4 text-base md:text-sm text-slate-200 placeholder-slate-600 focus:outline-none focus:ring-2 focus:ring-violet-500"
              />
            </div>
            <div className="bg-thea-bg/50 rounded-xl p-4 border border-thea-border/50 flex items-start gap-2.5">
              <Globe className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
              <p className="text-xs text-slate-500">
                <strong className="text-slate-400">Lector Web Potenciado con Jina AI:</strong> Funciona con Wikipedia, artículos científicos,
                blogs y páginas web públicas. Usa únicamente enlaces públicos: el contenido de la URL se extrae mediante Jina Reader / AllOrigins sin enviar tu sesión ni tus archivos privados.
              </p>
            </div>
          </div>
        )}

        {/* Character count for text tab */}
        {activeTab === 'text' && textInput.length > 0 && (
          <div className="mt-2 flex items-center justify-between text-xs">
            <span className={textInput.length > 200 ? 'text-emerald-400' : 'text-amber-400'}>
              {textInput.length.toLocaleString()} caracteres
              {textInput.length < 200 && ' (mínimo recomendado: 200)'}
            </span>
            <span className="text-slate-500">
              ~{Math.max(1, Math.floor(textInput.length / 500))} preguntas estimadas
            </span>
          </div>
        )}
      </div>

      {/* Title & Description (collapsible advanced) */}
      <div className="bg-[#0e0b16]/95 border border-white/[0.08] rounded-2xl p-6 mb-6 space-y-4 shadow-xl">
        <h3 className="text-sm font-semibold text-zinc-300 flex items-center gap-2">
          <FileText className="w-4 h-4 text-zinc-400" />
          Detalles del Kit <span className="text-xs text-zinc-500 font-normal">(opcional)</span>
        </h3>
        <input
          type="text"
          value={title}
          onChange={(e) => {
            setTitle(e.target.value);
            setIsTitleManuallyEdited(true);
          }}
          placeholder="Título del Study Kit (la IA decidirá el tema automáticamente si se deja vacío)"
          className="w-full bg-[#090314]/90 border border-white/[0.08] rounded-xl py-3 px-4 text-base md:text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-white/30 transition-colors"
        />
        <input
          type="text"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Descripción breve (ej: Capítulo 5 del libro de Biología)"
          className="w-full bg-[#090314]/90 border border-white/[0.08] rounded-xl py-3 px-4 text-base md:text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-white/30 transition-colors"
        />
      </div>

      <p className="mb-3 text-xs leading-relaxed opacity-90" aria-live="polite">
        {activeTab === 'file' && 'El navegador extrae el texto y las imágenes del archivo. '}
        {activeTab === 'link' && 'La URL se envía a servicios externos de lectura web. '}
        {activeTab === 'youtube' && 'El identificador del vídeo se envía a servicios externos de transcripción. '}
        {activeTab === 'topic' && 'El tema se consulta en Wikipedia. '}
        {localAI
          ? 'El modelo local recibe el texto para crear el kit.'
          : 'Para crear el kit se envía texto a ' + provider + (groqBackup ? ' y, en caso de respaldo, a Groq' : '') + '.'}
        {driveLinked
          ? ' El kit y sus recursos se guardan en este dispositivo y se sincronizan con Google Drive.'
          : ' El kit se guarda en este dispositivo. Google Drive está desconectado.'}
      </p>
      {/* Create Button */}
      <button
        onClick={handleCreate}
        disabled={!canCreate || !isAIActive}
        className={`w-full py-4 rounded-xl font-bold text-base transition-all flex items-center justify-center gap-3 active:scale-[0.985] ${
          canCreate && isAIActive
            ? 'bg-white hover:bg-zinc-200 text-zinc-950 shadow-xl cursor-pointer'
            : 'bg-white/[0.04] border border-white/[0.08] text-zinc-600 cursor-not-allowed shadow-none'
        }`}
      >
        <BookOpen className="w-5 h-5 text-zinc-950" />
        {theme === 'kitty' ? 'Crear Study Kit con Kitty Study' : 'Crear Study Kit con Contrareloj Study'}
      </button>

      </div>
    </div>
  );
};

// ── Helper Components ──────────────────────────────────

const StatCard: React.FC<{ icon: React.ReactNode; value: number | string; label: string }> = ({ icon, value, label }) => (
  <div className="bg-thea-surface border border-thea-border rounded-xl p-4 flex flex-col items-center gap-2">
    {icon}
    <span className="text-xl sm:text-2xl font-bold text-white text-center">{value}</span>
    <span className="text-xs text-slate-400">{label}</span>
  </div>
);

const FeatureItem: React.FC<{ icon: React.ReactNode; text: string }> = ({ icon, text }) => (
  <div className="flex items-center gap-2 text-slate-300 text-xs py-1">
    <span className="shrink-0">{icon}</span>
    <span>{text}</span>
  </div>
);
