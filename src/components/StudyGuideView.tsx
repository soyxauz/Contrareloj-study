import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import type { StudyKit, DocumentAsset, StudyGuideDepth } from '../types';
import {
    Wand2,
  Volume2,
  VolumeX,
  Copy,
  Check,
  FileText,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Image as ImageIcon,
  Download,
  Layers,
  ZoomIn,
  X,
  BookOpen,
  RotateCcw,
  AlertCircle,
} from 'lucide-react';
import { safeExternalHref, safeImageSrc } from '../utils/urlSafety';
import { exportStudyGuideToPdf } from '../utils/studyGuidePdfExporter';
import { SegmentedControl } from './ui/SegmentedControl';

export const DEPTH_OPTIONS: Array<{
  id: StudyGuideDepth;
  name: string;
  multiplier: string;
  badge: string;
  desc: string;
  features: string[];
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    id: 'essential',
    name: 'Esencial',
    multiplier: '1x Extensión',
    badge: 'Concisa y Rápida',
    desc: 'Núcleos conceptuales basales, definiciones clave y cuadros rápidos para consolidación veloz antes de un examen.',
    features: [
      'Síntesis conceptual directa de alto impacto',
      'Definiciones y axiomas nucleares',
      'Cuadro comparativo sintetizado',
      'Mnemotecnias basales de retención'
    ],
    icon: BookOpen,
  },
  {
    id: 'complete',
    name: 'Completa',
    multiplier: '2x Extensión',
    badge: 'Doble de Profundidad',
    desc: 'Desarrollo sistemático sección por sección con tablas comparativas completas y relaciones causales.',
    features: [
      'Recorrido exhaustivo sección por sección',
      'Desglose causal y fisiopatológico',
      'Tablas comparativas extensas',
      'Perlas analíticas de examen'
    ],
    icon: Layers,
  },
  {
    id: 'ultra',
    name: 'Ultra-Exhaustiva',
    multiplier: '3x Extensión',
    badge: 'Tratado Académico Máximo',
    desc: 'Tratado exhaustivo sin límites que cubre estrictamente todo el documento, casos de examen, tablas matriciales y mnemotecnias avanzadas.',
    features: [
      'Cobertura estricta de cada tema y página del documento',
      'Glosario técnico y marco conceptual profundo',
      'Grandes cuadros matriciales y diferenciales',
      'Casos clínicos/prácticos y preguntas trampa'
    ],
    icon: BookOpen,
  },
];
import { generateAIStudyGuide, editAIStudyGuideWithSmartEdit, stripExecutiveSummaryPreamble } from '../services/aiService';
import { FormattedText } from './FormattedText';
import { synthesizeAzureEdgeSpeech, prefetchAzureEdgeSpeech, protectAzureAudioUrl, releaseAzureAudioUrl, setActiveAzureAudioUrl } from '../services/azureEdgeTtsService';
import { getAssetById } from '../services/storageService';
import { StudyGuideScanner } from './StudyGuideScanner';
import { useTheme } from '../services/themeService';
import { ConceptPopover } from './ConceptPopover';
import { extractGlossaryConcepts, type GlossaryConcept } from '../utils/glossaryExtractor';
import { syncBrowserHierarchicalUrl } from '../utils/hierarchicalLink';

interface StudyGuideViewProps {
  kit: StudyKit;
  onUpdateKit?: (updatedKit: StudyKit) => void;
}

export const StudyGuideView: React.FC<StudyGuideViewProps> = ({ kit, onUpdateKit }) => {
  const { theme } = useTheme();
  const [currentKitState, setCurrentKitState] = useState<StudyKit>(kit);
  const latestKit = useRef<StudyKit | null>(kit);
  useEffect(() => {
    latestKit.current = kit;
    return () => { latestKit.current = null; };
  }, [kit]);
  const guideContentRef = useRef<HTMLDivElement>(null);
  const exportMenuRef = useRef<HTMLDivElement>(null);
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [exportMenuAlign, setExportMenuAlign] = useState<'left' | 'right'>('left');
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'guide' | 'gallery'>('guide');
  const [selectedAsset, setSelectedAsset] = useState<DocumentAsset | null>(null);
  const [markdown, setMarkdown] = useState(() =>
    kit.studyGuideMarkdown ? stripExecutiveSummaryPreamble(kit.studyGuideMarkdown) : ''
  );
  const [selectedDepth, setSelectedDepth] = useState<StudyGuideDepth>(kit.studyGuideDepth || 'ultra');
  const [showSmartEditModal, setShowSmartEditModal] = useState(false);
  const [showDepthModal, setShowDepthModal] = useState(false);
  const [modalDepthChoice, setModalDepthChoice] = useState<StudyGuideDepth>(kit.studyGuideDepth || 'ultra');
  const [customPrompt, setCustomPrompt] = useState('');
  const [isApplying, setIsApplying] = useState(false);
  const [isCopied, setIsCopied] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isAudioLoading, setIsAudioLoading] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [guideError, setGuideError] = useState<string | null>(null);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [generationProgress, setGenerationProgress] = useState<{ message: string; percent: number }>({
    message: '',
    percent: 0,
  });

  const cleanedMarkdown = useMemo(() => stripExecutiveSummaryPreamble(markdown), [markdown]);

  useEffect(() => {
    if (!showExportMenu) return;
    const onPointerDown = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setShowExportMenu(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowExportMenu(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [showExportMenu]);

  const handleExportPdf = useCallback(async (includeFigures: boolean) => {
    setShowExportMenu(false);
    if (!guideContentRef.current) {
      setExportError('Genera primero la guía de estudio antes de exportar a PDF.');
      return;
    }
    setExportError(null);
    setIsExportingPdf(true);
    try {
      const depthLabel =
        currentKitState.studyGuideDepth === 'ultra'
          ? 'Guía Ultra-Exhaustiva (3x)'
          : currentKitState.studyGuideDepth === 'complete'
          ? 'Guía Completa (2x)'
          : currentKitState.studyGuideDepth === 'essential'
          ? 'Guía Esencial (1x)'
          : 'Guía Adaptativa';
      await exportStudyGuideToPdf({
        title: currentKitState.title,
        category: currentKitState.category,
        depthLabel,
        contentElement: guideContentRef.current,
        includeFigures,
        assets: includeFigures ? (currentKitState.assets || []) : [],
      });
    } catch (err: any) {
      console.warn('[StudyGuideView] Error exportando PDF:', err);
      setExportError(err?.message || 'No se pudo exportar la guía a PDF.');
    } finally {
      setIsExportingPdf(false);
    }
  }, [currentKitState]);

  // Conceptos glosario interactivo para subrayado punteado y popover de definición
  const glossaryConcepts = useMemo(() => {
    return extractGlossaryConcepts(currentKitState, cleanedMarkdown);
  }, [currentKitState.flashcards, cleanedMarkdown]);

  // Sincronizar URL jerárquica con el navegador (/study/:kitId)
  useEffect(() => {
    if (kit?.id) {
      syncBrowserHierarchicalUrl('study', kit.id);
    }
  }, [kit?.id]);

  const [activeConceptData, setActiveConceptData] = useState<{
    concept: GlossaryConcept;
    rect: DOMRect;
  } | null>(null);

  const handleConceptClick = useCallback((concept: GlossaryConcept, rect: DOMRect) => {
    setActiveConceptData(prev => {
      if (prev && prev.concept.term.toLowerCase() === concept.term.toLowerCase()) {
        return null;
      }
      return { concept, rect };
    });
  }, []);

  useEffect(() => {
    setCurrentKitState(kit);
    setGuideError(null);
    setAudioError(null);
    setMarkdown(kit.studyGuideMarkdown ? stripExecutiveSummaryPreamble(kit.studyGuideMarkdown) : '');
    if (kit.studyGuideDepth) {
      setSelectedDepth(kit.studyGuideDepth);
      setModalDepthChoice(kit.studyGuideDepth);
    }
  }, [kit]);

  // Paginación bajo demanda de 6 figuras por página para no saturar memoria RAM
  const FIGURES_PER_PAGE = 6;
  const [figurePage, setFigurePage] = useState(1);
  const totalFigures = currentKitState.assets?.length || 0;
  const totalFigurePages = Math.max(1, Math.ceil(totalFigures / FIGURES_PER_PAGE));
  const currentFigureSlice = useMemo(() => {
    return (currentKitState.assets || []).slice((figurePage - 1) * FIGURES_PER_PAGE, figurePage * FIGURES_PER_PAGE);
  }, [currentKitState.assets, figurePage]);

  // Mapa local de activos hidratados para las 6 figuras visibles en la página actual
  const [hydratedFiguresMap, setHydratedFiguresMap] = useState<Map<string, string>>(new Map());

  // Resetear página de figuras al cambiar de kit
  useEffect(() => {
    setFigurePage(1);
    setHydratedFiguresMap(new Map());
  }, [kit.id]);

  // Hidratar bajo demanda exclusivamente las 6 figuras visibles desde IndexedDB y podar las fuera de página
  useEffect(() => {
    let isCancelled = false;
    const allowedIds = new Set(currentFigureSlice.map(a => a.id).filter(Boolean));
    if (selectedAsset?.id) allowedIds.add(selectedAsset.id);

    setHydratedFiguresMap((prev) => {
      let needsPrune = false;
      for (const k of prev.keys()) {
        if (!allowedIds.has(k)) {
          needsPrune = true;
          break;
        }
      }
      if (!needsPrune) return prev;
      const pruned = new Map<string, string>();
      for (const [k, v] of prev.entries()) {
        if (allowedIds.has(k)) pruned.set(k, v);
      }
      return pruned;
    });

    const missing = currentFigureSlice.filter(a => a.id && !a.dataUrl && !hydratedFiguresMap.has(a.id));
    if (missing.length === 0) return;

    Promise.all(
      missing.map(async (a) => {
        try {
          const stored = await getAssetById(a.id);
          return stored?.dataUrl ? { id: a.id, dataUrl: stored.dataUrl } : null;
        } catch {
          return null;
        }
      })
    ).then((results) => {
      if (isCancelled) return;
      const missingRemoteIds: string[] = [];
      setHydratedFiguresMap((prev) => {
        const next = new Map<string, string>();
        for (const [k, v] of prev.entries()) {
          if (allowedIds.has(k)) next.set(k, v);
        }
        results.forEach((r, idx) => {
          if (r && allowedIds.has(r.id)) {
            next.set(r.id, r.dataUrl);
          } else if (missing[idx]?.id) {
            missingRemoteIds.push(missing[idx].id);
          }
        });
        return next;
      });
      if (missingRemoteIds.length > 0) {
        import('../services/googleDriveService')
          .then(({ googleDriveService }) => {
            googleDriveService.prioritizeAssetsDownload(missingRemoteIds);
          })
          .catch(() => {});
      }
    });

    const handleAssetsSynced = () => {
      if (isCancelled) return;
      Promise.all(
        currentFigureSlice.map(async (a) => {
          if (!a.id || a.dataUrl) return null;
          try {
            const stored = await getAssetById(a.id);
            return stored?.dataUrl ? { id: a.id, dataUrl: stored.dataUrl } : null;
          } catch {
            return null;
          }
        })
      ).then((results) => {
        if (isCancelled) return;
        setHydratedFiguresMap((prev) => {
          const next = new Map(prev);
          results.forEach((r) => {
            if (r && allowedIds.has(r.id)) next.set(r.id, r.dataUrl);
          });
          return next;
        });
      });
    };
    window.addEventListener('thea_assets_synced', handleAssetsSynced);

    return () => {
      isCancelled = true;
      window.removeEventListener('thea_assets_synced', handleAssetsSynced);
    };
  }, [currentFigureSlice, selectedAsset?.id]);

  const handleOpenAssetZoom = async (asset: DocumentAsset) => {
    if (asset.dataUrl) {
      setSelectedAsset(asset);
      return;
    }
    const cachedUrl = hydratedFiguresMap.get(asset.id);
    if (cachedUrl) {
      setSelectedAsset({ ...asset, dataUrl: cachedUrl });
      return;
    }
    setSelectedAsset(asset);
    try {
      const stored = await getAssetById(asset.id);
      if (stored?.dataUrl) {
        setSelectedAsset({ ...asset, dataUrl: stored.dataUrl });
      } else if (asset.id) {
        import('../services/googleDriveService')
          .then(({ googleDriveService }) => {
            googleDriveService.prioritizeAssetsDownload([asset.id]);
          })
          .catch(() => {});
      }
    } catch {}
  };

  const saveGuide = (nextMarkdown: string, depth: StudyGuideDepth, rememberPrevious: boolean) => {
    const latest = latestKit.current;
    if (!latest || latest.id !== kit.id) return;
    if (latest.studyGuideMarkdown !== kit.studyGuideMarkdown) {
      setGuideError('La guía cambió mientras se procesaba tu solicitud. Revisa la nueva versión antes de volver a editarla.');
      return;
    }
    const next = {
      ...latest,
      studyGuideMarkdown: nextMarkdown,
      studyGuideDepth: depth,
      previousStudyGuide: rememberPrevious ? latest.studyGuideMarkdown : undefined,
      updatedAt: Date.now(),
    };
    latestKit.current = next;
    setCurrentKitState(next);
    setMarkdown(nextMarkdown);
    setSelectedDepth(depth);
    setModalDepthChoice(depth);
    setGuideError(null);
    onUpdateKit?.(next);
  };

  const handleGenerateStudyGuide = async (depthToUse: StudyGuideDepth = selectedDepth) => {
    setShowDepthModal(false);
    setSelectedDepth(depthToUse);
    setIsGenerating(true);
    setGuideError(null);
    setGenerationProgress({ message: 'Iniciando escáner e indexación multi-fase con IA...', percent: 5 });
    try {
      const fullText =
        (kit.sourceText && kit.sourceText.length > 100)
          ? kit.sourceText
          : (kit.chunks && kit.chunks.length > 0)
          ? kit.chunks.map(c => `## ${c.heading || `Sección ${c.pageOrSlide || c.chunkIndex + 1}`}\n${c.text}`).join('\n\n')
          : (kit.sourceMaterials && kit.sourceMaterials.length > 0)
          ? kit.sourceMaterials.map(m => m.rawText || '').filter(Boolean).join('\n\n')
          : kit.description;

      if (!fullText.trim()) throw new Error('El material original aún no está disponible. Vuelve a abrir el kit cuando se haya sincronizado.');
      const generated = await generateAIStudyGuide(
        fullText,
        kit.title,
        kit.category,
        depthToUse,
        (msg, pct) => {
          setGenerationProgress({ message: msg, percent: pct });
        }
      );
      if (generated) {
        const cleaned = stripExecutiveSummaryPreamble(generated);
        setActiveConceptData(null);
      saveGuide(cleaned, depthToUse, false);
      }
    } catch (e: unknown) {
      console.error(e);
      const errMsg = e instanceof Error ? e.message : 'No fue posible completar la Guía de Estudio con el proveedor actual.';
      setGuideError(errMsg);
    } finally {
      setIsGenerating(false);
      setGenerationProgress({ message: '', percent: 0 });
      setShowDepthModal(false);
    }
  };

  const runSmartEditInstruction = async (instruction: string) => {
    const cleanInstruction = instruction.trim();
    if (!cleanInstruction || isApplying) return;
    setIsApplying(true);
    try {
      const updatedMd = await editAIStudyGuideWithSmartEdit(kit.studyGuideMarkdown, cleanInstruction, kit);
      setActiveConceptData(null);
      saveGuide(updatedMd, selectedDepth, true);
      setCustomPrompt('');
      setShowSmartEditModal(false);
    } catch (err: any) {
      setGuideError(err?.message || 'No se pudo aplicar Smart Edit en este momento.');
      setShowSmartEditModal(false);
    } finally {
      setIsApplying(false);
    }
  };

  const smartEditPresets = [
    {
      title: 'Simplificar lenguaje',
      desc: 'Reescribe conceptos densos en prosa clara y directa usando ejemplos reales del tema.',
      action: () => {
        void runSmartEditInstruction(
          'Reescribe los párrafos más densos en un lenguaje claro, didáctico y accesible, conservando el rigor académico y añadiendo una analogía fiel al tema real del documento.'
        );
      }
    },
    {
      title: 'Agregar Cuadro Resumen Clave',
      desc: 'Añade un cuadro comparativo de síntesis rápida al inicio para repasar antes del examen.',
      action: () => {
        void runSmartEditInstruction(
          'Agrega al inicio de la guía una tabla comparativa Markdown concisa de repaso rápido que resuma los conceptos, principios, fórmulas o distinciones esenciales del tema actual, manteniendo intacto el resto de la guía.'
        );
      }
    },
    {
      title: 'Profundizar con Casos Prácticos',
      desc: 'Agrega ejemplos de aplicación y preguntas de examen analítico fieles al documento.',
      action: () => {
        void runSmartEditInstruction(
          'Añade al final una sección de casos prácticos o ejemplos aplicados y errores frecuentes basados estrictamente en el tema y material fuente de esta guía, manteniendo el formato de prosa variada.'
        );
      }
    }
  ];

  const handleApplyCustomPrompt = () => {
    void runSmartEditInstruction(customPrompt);
  };

  const handleCopy = () => {
    navigator.clipboard.writeText(stripExecutiveSummaryPreamble(markdown));
    setIsCopied(true);
    setTimeout(() => setIsCopied(false), 2000);
  };

  const activeAudioRef = useRef<HTMLAudioElement | null>(null);
  const audioStopRequestedRef = useRef<boolean>(false);

  const splitSentences = (text: string): string[] => {
    const clean = text
      .replace(/[#*`>$\-_~[\]()]/g, ' ')
      .replace(/https?:\/\/\S+/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!clean) return [];

    const rawMatches = clean.match(/[^.!?;\n]+[.!?;\n]+|[^.!?;\n]+$/g) || [clean];
    const sentences: string[] = [];
    for (const raw of rawMatches) {
      const s = raw.trim();
      if (!s) continue;
      if (s.length > 150) {
        const subChunks = s.match(/[^,:]+[,:]+|[^,:]+$/g) || [s];
        for (const sc of subChunks) {
          const scTrim = sc.trim();
          if (scTrim) sentences.push(scTrim);
        }
      } else {
        sentences.push(s);
      }
    }
    return sentences;
  };

  const audioRequestGenRef = useRef(0);
  const currentActiveAudioUrlRef = useRef<string | null>(null);

  const stopAudio = () => {
    audioStopRequestedRef.current = true;
    audioRequestGenRef.current += 1;
    if (currentActiveAudioUrlRef.current) {
      releaseAzureAudioUrl(currentActiveAudioUrlRef.current);
      currentActiveAudioUrlRef.current = null;
    }
    if (activeAudioRef.current) {
      activeAudioRef.current.onended = null;
      activeAudioRef.current.onerror = null;
      activeAudioRef.current.pause();
    }
    setIsSpeaking(false);
    setIsAudioLoading(false);
  };

  useEffect(() => {
    return () => {
      stopAudio();
      activeAudioRef.current = null;
    };
  }, []);

  const handleReadAloud = async () => {
    setAudioError(null);
    if (isSpeaking || isAudioLoading) {
      stopAudio();
      return;
    }

    const sentences = splitSentences(stripExecutiveSummaryPreamble(markdown).slice(0, 25000));
    if (sentences.length === 0) return;

    audioStopRequestedRef.current = false;
    const reqGen = ++audioRequestGenRef.current;
    setIsAudioLoading(true);
    setIsSpeaking(true);

    // Reutilizar siempre el mismo HTMLAudioElement desbloqueado por el gesto del usuario (fix autoplay iOS/Safari)
    if (!activeAudioRef.current) {
      activeAudioRef.current = new Audio();
      activeAudioRef.current.preload = 'auto';
    }
    const player = activeAudioRef.current;
    const voice = 'es-CO-SalomeNeural';

    const failAzurePlayback = (message: string) => {
      if (audioStopRequestedRef.current || audioRequestGenRef.current !== reqGen) return;
      if (currentActiveAudioUrlRef.current) {
        releaseAzureAudioUrl(currentActiveAudioUrlRef.current);
        currentActiveAudioUrlRef.current = null;
      }
      setIsAudioLoading(false);
      setIsSpeaking(false);
      setAudioError(message);
    };

    try {
      const firstUrl = await synthesizeAzureEdgeSpeech(sentences[0], voice);
      if (audioStopRequestedRef.current || audioRequestGenRef.current !== reqGen) return;

      if (currentActiveAudioUrlRef.current && currentActiveAudioUrlRef.current !== firstUrl) {
        releaseAzureAudioUrl(currentActiveAudioUrlRef.current);
      }
      currentActiveAudioUrlRef.current = firstUrl;
      protectAzureAudioUrl(firstUrl);
      setActiveAzureAudioUrl(firstUrl);
      setIsAudioLoading(false);

      if (sentences.length > 1) prefetchAzureEdgeSpeech(sentences[1], voice);
      if (sentences.length > 2) prefetchAzureEdgeSpeech(sentences[2], voice);

      let currentSentenceIdx = 0;

      const playNextSentence = async () => {
        if (audioStopRequestedRef.current || audioRequestGenRef.current !== reqGen) return;
        currentSentenceIdx++;
        if (currentSentenceIdx >= sentences.length) {
          if (currentActiveAudioUrlRef.current) {
            releaseAzureAudioUrl(currentActiveAudioUrlRef.current);
            currentActiveAudioUrlRef.current = null;
          }
          setIsSpeaking(false);
          return;
        }

        const lookaheadIdx = currentSentenceIdx + 2;
        if (lookaheadIdx < sentences.length) {
          prefetchAzureEdgeSpeech(sentences[lookaheadIdx], voice);
        }

        try {
          const nextUrl = await synthesizeAzureEdgeSpeech(sentences[currentSentenceIdx], voice);
          if (audioStopRequestedRef.current || audioRequestGenRef.current !== reqGen) return;

          if (currentActiveAudioUrlRef.current && currentActiveAudioUrlRef.current !== nextUrl) {
            releaseAzureAudioUrl(currentActiveAudioUrlRef.current);
          }
          currentActiveAudioUrlRef.current = nextUrl;
          protectAzureAudioUrl(nextUrl);
          setActiveAzureAudioUrl(nextUrl);
          player.src = nextUrl;
          player.onended = playNextSentence;
          player.onerror = () =>
            failAzurePlayback('Se interrumpió el audio con Azure Neural. Verifica tu conexión para reintentar.');
          await player.play();
        } catch {
          failAzurePlayback('Se interrumpió el audio con Azure Neural. Verifica tu conexión para reintentar.');
        }
      };

      player.src = firstUrl;
      player.onended = playNextSentence;
      player.onerror = () =>
        failAzurePlayback('No se pudo reproducir el audio con Azure Neural. Verifica tu conexión para reintentar.');
      await player.play();
    } catch {
      failAzurePlayback('No se pudo cargar el audio con Azure Neural. Verifica tu conexión e inténtalo de nuevo.');
    }
  };

  return (
    <div className="w-full max-w-5xl xl:max-w-6xl mx-auto px-4 sm:px-6 lg:px-10 py-4 sm:py-8 min-w-0 overflow-x-clip">
      {/* Header & Tools — 1 sola fila compacta en desktop (Apple Editorial Glass) */}
      <div
        className={`flex flex-col lg:flex-row lg:items-center justify-between gap-3 mb-5 pb-4 border-b w-full max-w-full min-w-0 ${
          theme === 'light' ? 'border-[#eae3df]' : theme === 'kitty' ? 'border-pink-200' : 'border-white/[0.08]'
        }`}
      >
        <div className="min-w-0">
          <div className="flex items-center gap-2 mb-1 flex-wrap">
            {currentKitState.studyGuideDepth === 'ultra' ? (
              <>
                <span
                  className={`text-[10.5px] uppercase font-semibold px-2 py-0.5 rounded-full border tracking-wide ${
                    theme === 'light'
                      ? 'bg-[#f3ece8] border-[#eae3df] text-[#64595e]'
                      : theme === 'kitty'
                      ? 'bg-pink-100/80 border-pink-200 text-pink-700'
                      : 'bg-white/[0.06] border-white/[0.10] text-[#a89ca4]'
                  }`}
                >
                  GUÍA ULTRA-EXHAUSTIVA (3X)
                </span>
                <span
                  className={`text-[11px] font-medium ${
                    theme === 'light' ? 'text-[#64595e]/80' : theme === 'kitty' ? 'text-pink-700/70' : 'text-[#a89ca4]/80'
                  }`}
                >
                  Sin límite de caracteres • Auto-generada
                </span>
              </>
            ) : currentKitState.studyGuideDepth === 'complete' ? (
              <>
                <span
                  className={`text-[10.5px] uppercase font-semibold ${
                    theme === 'light' ? 'text-[#64595e]' : theme === 'kitty' ? 'text-pink-700' : 'text-[#a89ca4]'
                  }`}
                >
                  GUÍA COMPLETA (2X)
                </span>
                <span
                  className={`text-[11px] font-medium ${
                    theme === 'light' ? 'text-[#64595e]/80' : theme === 'kitty' ? 'text-pink-700/70' : 'text-[#a89ca4]/80'
                  }`}
                >
                  Doble profundidad • Auto-generada
                </span>
              </>
            ) : currentKitState.studyGuideDepth === 'essential' ? (
              <>
                <span
                  className={`text-[10.5px] uppercase font-semibold ${
                    theme === 'light' ? 'text-[#64595e]' : theme === 'kitty' ? 'text-pink-700' : 'text-[#a89ca4]'
                  }`}
                >
                  GUÍA ESENCIAL (1X)
                </span>
                <span
                  className={`text-[11px] font-medium ${
                    theme === 'light' ? 'text-[#64595e]/80' : theme === 'kitty' ? 'text-pink-700/70' : 'text-[#a89ca4]/80'
                  }`}
                >
                  Síntesis rápida • Auto-generada
                </span>
              </>
            ) : (
              <>
                <span
                  className={`text-[10.5px] uppercase font-semibold ${
                    theme === 'light' ? 'text-[#64595e]' : theme === 'kitty' ? 'text-pink-700' : 'text-[#a89ca4]'
                  }`}
                >
                  GUÍA ADAPTATIVA
                </span>
                <span
                  className={`text-[11px] font-medium ${
                    theme === 'light' ? 'text-[#64595e]/80' : theme === 'kitty' ? 'text-pink-700/70' : 'text-[#a89ca4]/80'
                  }`}
                >
                  Auto-generada y editable
                </span>
              </>
            )}
          </div>
          <h1
            className={`text-lg sm:text-xl font-bold flex items-center gap-2 tracking-[-0.02em] ${
              theme === 'light' ? 'text-[#181215]' : theme === 'kitty' ? 'text-pink-950' : 'text-[#f6f2f4]'
            }`}
          >
            <FileText
              strokeWidth={1.5}
              className={`w-5 h-5 shrink-0 ${
                theme === 'light' ? 'text-[#64595e]' : theme === 'kitty' ? 'text-pink-600' : 'text-[#a89ca4]'
              }`}
            />
            <span className="truncate">Guía de Estudio Inteligente</span>
          </h1>
        </div>

        {/* Buttons — una sola fila horizontal en desktop */}
        <div className="flex flex-wrap lg:flex-nowrap items-center gap-1.5 shrink-0 max-w-full min-w-0">
          {activeTab === 'guide' && (
            <>
              {/* Botón Exportar PDF vectorial (con opción de apéndice de figuras si existen) */}
              {cleanedMarkdown.trim().length > 0 && (
                <div className="relative shrink-0" ref={exportMenuRef}>
                  <button
                    type="button"
                    disabled={isExportingPdf || isGenerating}
                    onClick={() => {
                      const count = currentKitState.assets?.length || 0;
                      if (count > 0) {
                        if (!showExportMenu && exportMenuRef.current) {
                          const rect = exportMenuRef.current.getBoundingClientRect();
                          const menuWidth = 240;
                          const roomOnLeft = rect.right - menuWidth >= 12;
                          const roomOnRight = rect.left + menuWidth <= window.innerWidth - 12;
                          setExportMenuAlign(roomOnRight || !roomOnLeft ? 'left' : 'right');
                        }
                        setShowExportMenu((prev) => !prev);
                      } else {
                        void handleExportPdf(false);
                      }
                    }}
                    className={`whitespace-nowrap flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full border text-xs font-medium transition-[transform,background-color,border-color,color] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] cursor-pointer active:scale-[0.97] disabled:opacity-50 ${
                      theme === 'light'
                        ? 'bg-white hover:bg-[#f3ece8] border-[#eae3df] text-[#181215]'
                        : theme === 'kitty'
                        ? 'bg-white hover:bg-pink-50 border-pink-200 text-pink-900'
                        : 'bg-white/[0.05] hover:bg-white/[0.10] border-white/[0.09] text-[#d8ced4] hover:text-[#f6f2f4]'
                    }`}
                    title="Exportar esta guía de estudio en formato PDF vectorial"
                    aria-expanded={showExportMenu}
                    aria-haspopup={(currentKitState.assets?.length || 0) > 0 ? 'menu' : undefined}
                  >
                    {isExportingPdf ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-current" strokeWidth={1.5} />
                    ) : (
                      <Download className="w-3.5 h-3.5 text-current" strokeWidth={1.5} />
                    )}
                    <span>{isExportingPdf ? 'Preparando PDF...' : 'Exportar PDF'}</span>
                  </button>

                  {showExportMenu && (
                    <div
                      role="menu"
                      className={`absolute ${exportMenuAlign === 'left' ? 'left-0' : 'right-0'} mt-2 w-60 max-w-[calc(100vw-1.5rem)] rounded-2xl border p-1.5 z-50 animate-fadeIn ${
                        theme === 'light'
                          ? 'bg-white border-[#e2d8d5] text-[#181215] shadow-[0_12px_32px_-8px_rgba(24,18,21,0.16)]'
                          : theme === 'kitty'
                          ? 'bg-white border-pink-200 text-pink-950 shadow-[0_12px_32px_-8px_rgba(236,72,153,0.18)]'
                          : 'bg-[#171117] border-white/[0.12] text-[#f6f2f4] shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_12px_32px_-8px_rgba(0,0,0,0.65)]'
                      }`}
                    >
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => void handleExportPdf(false)}
                        className={`w-full text-left flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium transition-[background-color,transform] duration-[150ms] ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.985] cursor-pointer ${
                          theme === 'light'
                            ? 'hover:bg-[#f6f1ef]'
                            : theme === 'kitty'
                            ? 'hover:bg-pink-50'
                            : 'hover:bg-white/[0.06]'
                        }`}
                      >
                        <FileText className="w-3.5 h-3.5 opacity-75 shrink-0" strokeWidth={1.5} />
                        <span>Solo Guía de Estudio (PDF)</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => void handleExportPdf(true)}
                        className={`w-full text-left flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs font-medium transition-[background-color,transform] duration-[150ms] ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.985] cursor-pointer ${
                          theme === 'light'
                            ? 'hover:bg-[#f6f1ef]'
                            : theme === 'kitty'
                            ? 'hover:bg-pink-50'
                            : 'hover:bg-white/[0.06]'
                        }`}
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          <ImageIcon className="w-3.5 h-3.5 opacity-75 shrink-0" strokeWidth={1.5} />
                          <span className="truncate">Guía + Figuras (PDF)</span>
                        </span>
                        <span className="text-[11px] opacity-65 tabular-nums shrink-0">
                          {currentKitState.assets?.length || 0}
                        </span>
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Opción de Rehacer la Guía con Diferente Extensión */}
              <button
                onClick={() => {
                  setModalDepthChoice(currentKitState.studyGuideDepth || 'ultra');
                  setShowDepthModal(true);
                }}
                disabled={isGenerating}
                className={`shrink-0 whitespace-nowrap flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full border text-xs font-medium transition-[transform,background-color,border-color,color] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] cursor-pointer active:scale-[0.97] disabled:opacity-50 ${
                  theme === 'light'
                    ? 'bg-white hover:bg-[#f3ece8] border-[#eae3df] text-[#181215]'
                    : theme === 'kitty'
                    ? 'bg-white hover:bg-pink-50 border-pink-200 text-pink-900'
                    : 'bg-white/[0.05] hover:bg-white/[0.10] border-white/[0.09] text-[#d8ced4] hover:text-[#f6f2f4]'
                }`}
                title="Rehacer la guía de estudio con diferente nivel de extensión (1x, 2x o 3x)"
              >
                <RotateCcw className="w-3.5 h-3.5 opacity-80" strokeWidth={1.5} />
                <span className="hidden xl:inline">Rehacer extensión</span>
                <span className="xl:hidden">Extensión</span>
              </button>

              {/* Smart Edit — cápsula Apple glass sobria (cero glow morado) */}
              <button
                onClick={() => setShowSmartEditModal(true)}
                className={`shrink-0 whitespace-nowrap flex items-center gap-1.5 px-3 py-1.5 rounded-full font-semibold text-xs border transition-[transform,background-color,border-color,color] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] cursor-pointer active:scale-[0.97] ${
                  theme === 'light'
                    ? 'bg-[#181215] hover:bg-[#2b2026] border-[#181215] text-white'
                    : theme === 'kitty'
                    ? 'bg-pink-500 hover:bg-pink-600 border-pink-500 text-white'
                    : 'bg-white/[0.10] hover:bg-white/[0.16] border-white/[0.16] text-[#f6f2f4] shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]'
                }`}
              >
                <Wand2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                <span>Smart Edit</span>
              </button>

              {/* Reproductor exclusivo con voz Salomé (Microsoft Azure Neural) */}
              <button
                onClick={handleReadAloud}
                disabled={isAudioLoading}
                className={`shrink-0 whitespace-nowrap flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full text-xs font-medium border transition-[background-color,border-color,color,transform] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] cursor-pointer active:scale-[0.97] disabled:opacity-50 ${
                  isSpeaking
                    ? theme === 'kitty'
                      ? 'bg-pink-100 border-pink-300 text-pink-700'
                      : theme === 'light'
                      ? 'bg-rose-50 border-rose-200 text-[#be123c]'
                      : 'bg-[#e11d48]/15 border-[#e11d48]/40 text-[#f6f2f4]'
                    : theme === 'light'
                    ? 'bg-white hover:bg-[#f3ece8] border-[#eae3df] text-[#181215]'
                    : theme === 'kitty'
                    ? 'bg-white hover:bg-pink-50 border-pink-200 text-pink-900'
                    : 'bg-white/[0.05] hover:bg-white/[0.10] border-white/[0.09] text-[#d8ced4] hover:text-[#f6f2f4]'
                }`}
                title={isSpeaking ? 'Detener lectura en voz alta' : 'Leer guía en voz alta'}
              >
                {isAudioLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-current" strokeWidth={1.5} />
                ) : isSpeaking ? (
                  <VolumeX
                    className={`w-3.5 h-3.5 ${
                      theme === 'kitty' ? 'text-pink-600' : theme === 'light' ? 'text-[#be123c]' : 'text-[#e11d48]'
                    }`}
                    strokeWidth={1.5}
                  />
                ) : (
                  <Volume2 className="w-3.5 h-3.5 opacity-80" strokeWidth={1.5} />
                )}
                <span className="hidden xl:inline">{isAudioLoading ? 'Cargando audio...' : isSpeaking ? 'Detener' : 'Leer en voz alta'}</span>
                <span className="xl:hidden">{isSpeaking ? 'Detener' : 'Escuchar'}</span>
              </button>

              <button
                onClick={handleCopy}
                className={`shrink-0 whitespace-nowrap flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full border text-xs font-medium transition-[background-color,border-color,color,transform] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] cursor-pointer active:scale-[0.97] ${
                  theme === 'light'
                    ? 'bg-white hover:bg-[#f3ece8] border-[#eae3df] text-[#181215]'
                    : theme === 'kitty'
                    ? 'bg-white hover:bg-pink-50 border-pink-200 text-pink-900'
                    : 'bg-white/[0.05] hover:bg-white/[0.10] border-white/[0.09] text-[#d8ced4] hover:text-[#f6f2f4]'
                }`}
              >
                {isCopied ? <Check className="w-3.5 h-3.5 text-emerald-400" strokeWidth={1.5} /> : <Copy className="w-3.5 h-3.5 opacity-80" strokeWidth={1.5} />}
                <span>{isCopied ? 'Copiado' : 'Copiar'}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {exportError && activeTab === 'guide' && (
        <div className={`mb-4 px-3.5 py-2.5 rounded-2xl border text-xs flex items-center justify-between gap-3 animate-fadeIn ${
          theme === 'dark'
            ? 'bg-rose-950/35 border-rose-500/35 text-rose-200'
            : theme === 'kitty'
            ? 'bg-rose-50 border-rose-200 text-rose-900'
            : 'bg-rose-50 border-rose-200 text-rose-800'
        }`}>
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" strokeWidth={1.5} />
            <span className="truncate font-medium">{exportError}</span>
          </div>
          <button
            type="button"
            onClick={() => setExportError(null)}
            className="p-1 rounded-lg opacity-70 hover:opacity-100 cursor-pointer"
            aria-label="Cerrar aviso"
          >
            <X className="w-3.5 h-3.5" strokeWidth={1.5} />
          </button>
        </div>
      )}

      {audioError && activeTab === 'guide' && (
        <div className={`mb-4 px-3.5 py-2.5 rounded-2xl border text-xs flex items-center justify-between gap-3 animate-fadeIn ${
          theme === 'dark'
            ? 'bg-rose-950/35 border-rose-500/35 text-rose-200'
            : theme === 'kitty'
            ? 'bg-rose-50 border-rose-200 text-rose-900'
            : 'bg-rose-50 border-rose-200 text-rose-800'
        }`}>
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            <span className="truncate font-medium">{audioError}</span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleReadAloud}
              className={`px-2.5 py-1 rounded-lg font-bold text-[11px] cursor-pointer transition-transform duration-150 active:scale-[0.97] ${
                theme === 'dark'
                  ? 'bg-white text-zinc-950 hover:bg-zinc-200'
                  : 'bg-zinc-950 text-white hover:bg-zinc-800'
              }`}
            >
              Reintentar
            </button>
            <button
              type="button"
              onClick={() => setAudioError(null)}
              className="p-1 rounded-lg opacity-70 hover:opacity-100 cursor-pointer"
              aria-label="Cerrar aviso"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* ── Subtabs compactos con pulgar deslizante animado (Guía Teórica | Galería Visual) ── */}
      <div className="mb-5 flex items-center justify-start max-w-full overflow-x-auto">
        <SegmentedControl<'guide' | 'gallery'>
          ariaLabel="Secciones de la guía de estudio"
          size="md"
          value={activeTab}
          onChange={(tab) => {
            setActiveConceptData(null);
            setActiveTab(tab);
          }}
          options={[
            {
              value: 'guide',
              label: 'Guía Teórica',
              icon: <BookOpen className="w-3.5 h-3.5 sm:w-4 sm:h-4" strokeWidth={1.5} />,
            },
            {
              value: 'gallery',
              label: 'Galería Visual',
              icon: <ImageIcon className="w-3.5 h-3.5 sm:w-4 sm:h-4" strokeWidth={1.5} />,
              count: currentKitState.assets?.length || 0,
            },
          ]}
        />
      </div>

      {/* ── TAB 1: GUÍA TEÓRICA ────────────────────────────────────────────── */}
      {activeTab === 'guide' && (
        <>
          {!isGenerating && typeof kit.previousStudyGuide === 'string' && kit.previousStudyGuide && (
            <button
              type="button"
              className="flex items-center gap-2 mb-3 text-sm font-medium cursor-pointer hover:underline"
              disabled={isApplying}
              onClick={() => saveGuide(kit.previousStudyGuide!, selectedDepth, false)}
            >
              <RotateCcw className="w-4 h-4" /> Deshacer última edición
            </button>
          )}
          {Array.isArray(kit.researchReferences) && (
            <div className="mb-4 text-sm leading-relaxed">
              {kit.researchReferences.length === 0 && <p>Síntesis de IA sin fuentes externas verificadas.</p>}
              {kit.researchReferences.map(ref => {
                const href = safeExternalHref(ref?.url);
                if (!href || typeof ref?.title !== 'string' || typeof ref.excerpt !== 'string') return null;
                return (
                  <details key={href} className="my-2">
                    <summary className="cursor-pointer font-medium">Fuente consultada · {ref.title}</summary>
                    <p className="my-2 whitespace-pre-wrap">{ref.excerpt}</p>
                    <a href={href} target="_blank" rel="noopener noreferrer" className="underline">Abrir el artículo original</a>
                  </details>
                );
              })}
            </div>
          )}
          {!isGenerating && guideError && (
            <div className={`mb-4 max-w-5xl xl:max-w-6xl mx-auto p-4 rounded-2xl border text-xs sm:text-sm leading-relaxed ${
              theme === 'dark'
                ? 'bg-red-950/35 border-red-500/40 text-red-200'
                : theme === 'kitty'
                ? 'bg-rose-50 border-rose-300 text-rose-900'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}>
              {guideError}
            </div>
          )}
          {isGenerating ? (
            <StudyGuideScanner
              title={kit.title}
              category={kit.category}
              depth={selectedDepth}
              progress={generationProgress}
              sampleText={kit.sourceText || kit.description || ''}
            />
          ) : !markdown || markdown.trim().length === 0 ? (
            <div className={`py-10 px-6 sm:px-10 rounded-3xl max-w-5xl xl:max-w-6xl mx-auto border animate-fadeIn space-y-8 ${
              theme === 'dark'
                ? 'bg-[#0e0b16]/95 border-white/[0.08] shadow-[0_12px_40px_rgba(0,0,0,0.5),inset_0_1px_0_rgba(255,255,255,0.08)]'
                : 'thea-glass-card text-zinc-950'
            }`}>
              <div className="text-center max-w-2xl mx-auto">
                <span className={`text-xs font-bold uppercase tracking-widest block mb-2 ${
                  theme === 'kitty' ? 'text-pink-600' : 'text-zinc-400'
                }`}>
                  EXTENSIÓN DE LA GUÍA
                </span>
                <h2 className={`text-2xl sm:text-3xl font-extrabold mb-2 tracking-tight ${
                  theme === 'dark' ? 'text-white' : 'text-zinc-950'
                }`}>
                  Configurar Nivel de Extensión de la Guía
                </h2>
                <p className={`text-xs sm:text-sm leading-relaxed ${
                  theme === 'dark' ? 'text-zinc-400' : 'text-slate-600'
                }`}>
                  Sin límites de caracteres. Elige la profundidad pedagógica con la que deseas que la IA recorra y desglose todo el documento:
                </p>
              </div>

              {/* ── SELECTOR DE 3 NIVELES DE EXTENSIÓN ── */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {DEPTH_OPTIONS.map((opt) => {
                  const isSelected = selectedDepth === opt.id;
                  const Icon = opt.icon;
                  return (
                    <div
                      key={opt.id}
                      onClick={() => !isGenerating && setSelectedDepth(opt.id)}
                      className={`relative p-5 rounded-2xl border transition-[transform,background-color,border-color,box-shadow] duration-160 ease-[cubic-bezier(0.23,1,0.32,1)] cursor-pointer flex flex-col justify-between group active:scale-[0.985] ${
                        isSelected
                          ? theme === 'dark'
                            ? 'bg-white/[0.06] border-white/40 shadow-sm'
                            : theme === 'kitty'
                            ? 'bg-pink-50/90 border-pink-500 shadow-md ring-1 ring-pink-500'
                            : 'bg-white/95 border-zinc-900 shadow-md ring-1 ring-zinc-900'
                          : theme === 'dark'
                          ? 'bg-white/[0.025] border-white/[0.08] hover:border-white/20 hover:bg-white/[0.05]'
                          : 'thea-glass-card thea-glass-pill-hover'
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-3">
                          <div className={`w-9 h-9 rounded-xl flex items-center justify-center ${
                            isSelected
                              ? (theme === 'dark' ? 'bg-white text-zinc-950 font-bold' : theme === 'kitty' ? 'bg-pink-500 text-white font-bold' : 'bg-zinc-900 text-white font-bold')
                              : (theme === 'dark' ? 'bg-white/[0.04] text-zinc-300 border border-white/[0.08]' : theme === 'kitty' ? 'bg-pink-50 text-pink-600 border border-pink-200' : 'bg-slate-100 text-slate-700 border border-slate-200')
                          }`}>
                            <Icon className="w-5 h-5" />
                          </div>
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full tabular-nums ${
                            isSelected
                              ? (theme === 'dark' ? 'bg-white/10 text-white border border-white/20' : theme === 'kitty' ? 'bg-pink-100 text-pink-700 border border-pink-200' : 'bg-slate-200 text-slate-800 border border-slate-300')
                              : (theme === 'dark' ? 'bg-white/[0.04] text-zinc-400 border border-white/[0.08]' : theme === 'kitty' ? 'bg-pink-50 text-pink-600 border border-pink-100' : 'bg-slate-100 text-slate-600 border border-slate-200')
                          }`}>
                            {opt.multiplier}
                          </span>
                        </div>

                        <h3 className={`font-bold text-base mb-1 flex items-center gap-1.5 flex-wrap ${
                          theme === 'dark' ? 'text-white' : 'text-zinc-950'
                        }`}>
                          <span>{opt.name}</span>
                          {opt.id === 'ultra' && (
                            <span className={`text-[9px] uppercase px-1.5 py-0.5 rounded font-bold border ${
                              theme === 'dark'
                                ? 'bg-white/[0.08] text-zinc-200 border-white/15'
                                : theme === 'kitty'
                                ? 'bg-pink-100 text-pink-700 border-pink-200'
                                : 'bg-slate-100 text-slate-800 border-slate-200'
                            }`}>
                              Recomendado
                            </span>
                          )}
                        </h3>
                        <p className={`text-xs leading-relaxed mb-4 ${
                          theme === 'dark' ? 'text-zinc-400' : 'text-slate-600'
                        }`}>
                          {opt.desc}
                        </p>
                      </div>

                      <div className={`pt-3 border-t space-y-1.5 text-[11px] ${
                        theme === 'dark' ? 'border-white/[0.06]' : theme === 'kitty' ? 'border-pink-100' : 'border-slate-100'
                      }`}>
                        {opt.features.map((f, i) => (
                          <div key={i} className="flex items-center gap-1.5">
                            <Check className={`w-3.5 h-3.5 shrink-0 ${
                              isSelected
                                ? (theme === 'dark' ? 'text-zinc-100' : theme === 'kitty' ? 'text-pink-600' : 'text-zinc-900')
                                : (theme === 'dark' ? 'text-zinc-500' : 'text-slate-400')
                            }`} />
                            <span className={
                              isSelected
                                ? (theme === 'dark' ? 'text-zinc-200' : 'text-zinc-900 font-medium')
                                : (theme === 'dark' ? 'text-zinc-400' : 'text-slate-500')
                            }>{f}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Botón de Generación */}
              <div className="flex justify-center pt-2">
                <button
                  onClick={() => handleGenerateStudyGuide(selectedDepth)}
                  className={`w-full sm:w-auto inline-flex items-center justify-center gap-2.5 px-8 py-3.5 rounded-2xl font-bold text-sm border transition-[transform,background-color,border-color] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] cursor-pointer ${
                    theme === 'dark'
                      ? 'bg-violet-500/25 hover:bg-violet-500/35 border-violet-400/40 text-violet-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.14),0_8px_24px_-4px_rgba(139,92,246,0.35)]'
                      : theme === 'kitty'
                      ? 'bg-pink-500 hover:bg-pink-600 border-pink-500 text-white shadow-sm'
                      : 'bg-zinc-900 hover:bg-zinc-800 border-zinc-900 text-white shadow-sm'
                  }`}
                >
                  <BookOpen className="w-5 h-5" />
                  <span>
                    Generar Guía {DEPTH_OPTIONS.find(o => o.id === selectedDepth)?.name} ({DEPTH_OPTIONS.find(o => o.id === selectedDepth)?.multiplier})
                  </span>
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4 w-full max-w-full min-w-0">
              <div
                ref={guideContentRef}
                className={`w-full max-w-full overflow-hidden break-words rounded-2xl sm:rounded-3xl p-4 sm:p-8 md:p-10 border ${
                  theme === 'dark'
                    ? 'apple-glass-panel text-[#f6f2f4]'
                    : theme === 'kitty'
                    ? 'apple-glass-panel text-pink-950'
                    : 'apple-glass-panel text-[#181215]'
                }`}
              >
                <FormattedText
                  text={cleanedMarkdown}
                  glossary={glossaryConcepts}
                  onConceptClick={handleConceptClick}
                />
              </div>

              {/* Globo emergente / Popover interactivo con la definición del concepto */}
              {activeConceptData && (
                <ConceptPopover
                  key={activeConceptData.concept.term}
                  concept={activeConceptData.concept}
                  targetRect={activeConceptData.rect}
                  category={currentKitState.category}
                  onClose={() => setActiveConceptData(null)}
                />
              )}

              {/* Banner inferior para Rehacer con diferente extensión */}
              <div className={`p-4 sm:p-6 md:p-8 rounded-2xl sm:rounded-3xl border flex flex-col sm:flex-row items-center justify-between gap-4 sm:gap-5 ${
                theme === 'dark'
                  ? 'bg-[#0e0b16]/95 border-white/[0.08] shadow-xl'
                  : 'thea-glass-card text-zinc-950'
              }`}>
                <div className="space-y-1 text-center sm:text-left">
                  <h4 className={`text-sm sm:text-base font-bold flex items-center justify-center sm:justify-start gap-2 ${
                    theme === 'dark' ? 'text-white' : 'text-zinc-950'
                  }`}>
                    <FileText className={`w-4 h-4 ${theme === 'kitty' ? 'text-pink-500' : 'text-zinc-400'}`} />
                    <span>¿Deseas adaptar o cambiar la extensión de esta guía?</span>
                  </h4>
                  <p className={`text-xs leading-relaxed max-w-xl ${
                    theme === 'dark' ? 'text-zinc-400' : 'text-slate-600'
                  }`}>
                    Puedes rehacer esta guía de estudio en cualquier momento con nivel Esencial (1x), Completa (2x) o Tratado Ultra-Exhaustivo (3x) sin límite de caracteres.
                  </p>
                </div>
                <button
                  onClick={() => {
                    setModalDepthChoice(currentKitState.studyGuideDepth || 'ultra');
                    setShowDepthModal(true);
                  }}
                  disabled={isGenerating}
                  className={`w-full sm:w-auto shrink-0 flex items-center justify-center gap-2 px-5 py-3 rounded-2xl font-bold text-xs shadow-lg transition-all cursor-pointer active:scale-[0.985] ${
                    theme === 'dark'
                      ? 'bg-white hover:bg-zinc-200 text-zinc-950'
                      : theme === 'kitty'
                      ? 'bg-pink-500 hover:bg-pink-600 text-white shadow-pink-500/25'
                      : 'bg-zinc-900 hover:bg-zinc-800 text-white'
                  }`}
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>Rehacer con diferente extensión</span>
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {/* ── TAB 2: GALERÍA VISUAL DE FIGURAS Y ESQUEMAS ───────────────────── */}
      {activeTab === 'gallery' && (
        <div className="space-y-6 animate-fadeIn">
          {!currentKitState.assets || currentKitState.assets.length === 0 ? (
            <div className="text-center py-16 px-6 rounded-3xl bg-thea-surface border border-thea-border max-w-lg mx-auto shadow-xl">
              <div className="w-16 h-16 rounded-2xl bg-thea-surfaceLight border border-thea-border flex items-center justify-center mx-auto mb-4 text-slate-400">
                <ImageIcon className="w-8 h-8" />
              </div>
              <h3 className="text-lg font-bold text-white mb-2">Sin Recursos Visuales Extraídos</h3>
              <p className="text-xs text-slate-400 leading-relaxed max-w-sm mx-auto">
                El documento original no contenía figuras o diagramas embebidos. Al subir presentaciones de PowerPoint (.pptx) o archivos Word (.docx) con diagramas, se organizarán aquí automáticamente.
              </p>
            </div>
          ) : (
            <div>
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h3
                    className={`text-base font-semibold flex items-center gap-2 ${
                      theme === 'light' ? 'text-[#181215]' : theme === 'kitty' ? 'text-pink-950' : 'text-[#f6f2f4]'
                    }`}
                  >
                    <Layers
                      strokeWidth={1.5}
                      className={`w-4 h-4 ${
                        theme === 'light' ? 'text-[#64595e]' : theme === 'kitty' ? 'text-pink-600' : 'text-[#a89ca4]'
                      }`}
                    />
                    <span>Diagramas, Esquemas y Figuras del Documento ({currentKitState.assets.length})</span>
                  </h3>
                  <p
                    className={`text-xs ${
                      theme === 'light' ? 'text-[#64595e]' : theme === 'kitty' ? 'text-pink-700/80' : 'text-[#a89ca4]'
                    }`}
                  >
                    Recursos visuales extraídos del archivo original listos para inspección o descarga.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {currentFigureSlice.map((asset, idx) => {
                  const displayUrl = safeImageSrc(asset.dataUrl || hydratedFiguresMap.get(asset.id));
                  const figureIndex = (figurePage - 1) * FIGURES_PER_PAGE + idx + 1;
                  const canDirectDownload = Boolean(displayUrl && (displayUrl.startsWith('data:') || displayUrl.startsWith('blob:')));
                  return (
                    <div
                      key={asset.id || idx}
                      className={`apple-glass-panel border rounded-2xl overflow-hidden transition-[border-color,box-shadow] duration-[180ms] ease-[cubic-bezier(0.23,1,0.32,1)] group flex flex-col justify-between ${
                        theme === 'light'
                          ? 'hover:border-[#d5c8c2]'
                          : theme === 'kitty'
                          ? 'hover:border-pink-300'
                          : 'hover:border-white/[0.20]'
                      }`}
                    >
                      <div>
                        {/* Image Preview Container */}
                        <div
                          onClick={() => handleOpenAssetZoom(asset)}
                          className="relative aspect-video bg-white flex items-center justify-center cursor-pointer overflow-hidden p-2 border-b border-black/5"
                        >
                          {displayUrl ? (
                            <img
                              src={displayUrl}
                              alt={asset.caption || 'Figura extraída'}
                              width={480}
                              height={270}
                              loading="lazy"
                              decoding="async"
                              className="max-h-full max-w-full object-contain rounded-lg"
                            />
                          ) : (
                            <div className="text-[#64595e] text-xs flex items-center gap-1.5 animate-pulse">
                              <ImageIcon className="w-5 h-5 opacity-60" strokeWidth={1.5} />
                              <span>Cargando figura...</span>
                            </div>
                          )}
                          <div className="absolute inset-0 bg-black/35 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-2">
                            <span className="px-3 py-1.5 rounded-full bg-white text-[#181215] font-semibold text-xs flex items-center gap-1.5 shadow-lg active:scale-[0.97] transition-transform duration-160">
                              <ZoomIn className="w-3.5 h-3.5" strokeWidth={1.5} />
                              Ampliar
                            </span>
                          </div>
                        </div>

                        {/* Card Body */}
                        <div className="p-4 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`text-[10.5px] font-medium px-2 py-0.5 rounded-full border ${
                                theme === 'light'
                                  ? 'bg-[#f3ece8] border-[#eae3df] text-[#64595e]'
                                  : theme === 'kitty'
                                  ? 'bg-pink-100/80 border-pink-200 text-pink-700'
                                  : 'bg-white/[0.06] border-white/[0.10] text-[#a89ca4]'
                              }`}
                            >
                              {asset.type === 'table' ? 'Tabla de Datos' : 'Esquema / Figura'}
                            </span>
                            {asset.pageOrSlide && (
                              <span
                                className={`text-[11px] font-mono tabular-nums ${
                                  theme === 'light' ? 'text-[#64595e]' : theme === 'kitty' ? 'text-pink-700/75' : 'text-[#a89ca4]'
                                }`}
                              >
                                Pág / Diap. {asset.pageOrSlide}
                              </span>
                            )}
                          </div>

                          <h4
                            className={`text-sm font-semibold line-clamp-2 ${
                              theme === 'light' ? 'text-[#181215]' : theme === 'kitty' ? 'text-pink-950' : 'text-[#f6f2f4]'
                            }`}
                          >
                            {asset.caption || `Figura ${figureIndex}`}
                          </h4>

                          {asset.contextNearby && (
                            <p
                              className={`text-xs line-clamp-3 leading-relaxed ${
                                theme === 'light' ? 'text-[#64595e]' : theme === 'kitty' ? 'text-pink-800/80' : 'text-[#a89ca4]'
                              }`}
                            >
                              {asset.contextNearby}
                            </p>
                          )}
                        </div>
                      </div>

                      {/* Card Actions */}
                      <div
                        className={`p-3 border-t flex items-center justify-between gap-2 ${
                          theme === 'light'
                            ? 'bg-[#fbf8f6] border-[#eae3df]'
                            : theme === 'kitty'
                            ? 'bg-pink-50/50 border-pink-100'
                            : 'bg-white/[0.02] border-white/[0.07]'
                        }`}
                      >
                        <button
                          onClick={() => handleOpenAssetZoom(asset)}
                          className={`text-xs font-medium flex items-center gap-1 active:scale-[0.97] transition-[color,transform] duration-160 cursor-pointer ${
                            theme === 'light'
                              ? 'text-[#181215] hover:text-[#be123c]'
                              : theme === 'kitty'
                              ? 'text-pink-700 hover:text-pink-950'
                              : 'text-[#d8ced4] hover:text-[#f6f2f4]'
                          }`}
                        >
                          <ZoomIn className="w-3.5 h-3.5" strokeWidth={1.5} />
                          Ver detalle
                        </button>

                        {displayUrl && (
                          <a
                            href={displayUrl}
                            {...(canDirectDownload
                              ? { download: `figura-${asset.pageOrSlide || figureIndex}.png` }
                              : { target: '_blank', rel: 'noopener noreferrer' })}
                            className={`p-1.5 rounded-full border transition-[background-color,color,transform] duration-160 active:scale-[0.97] ${
                              theme === 'light'
                                ? 'border-[#eae3df] text-[#64595e] hover:text-[#181215] hover:bg-[#f3ece8]'
                                : theme === 'kitty'
                                ? 'border-pink-200 text-pink-600 hover:text-pink-950 hover:bg-pink-100'
                                : 'border-white/[0.10] text-[#a89ca4] hover:text-[#f6f2f4] hover:bg-white/[0.08]'
                            }`}
                            title={canDirectDownload ? 'Descargar imagen' : 'Abrir imagen en nueva pestaña'}
                            aria-label={canDirectDownload ? 'Descargar imagen' : 'Abrir imagen en nueva pestaña'}
                          >
                            <Download className="w-3.5 h-3.5" strokeWidth={1.5} />
                          </a>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Controles de Paginación de Figuras (120 FPS / Emil Kowalski / Zero Jitter) */}
              {totalFigurePages > 1 && (
                <div className="mt-6 flex items-center justify-between px-4 py-3 rounded-2xl bg-thea-surface border border-thea-border/80">
                  <span className="text-xs text-slate-400 font-medium font-mono tabular-nums">
                    Página <span className="text-white font-bold">{figurePage}</span> de <span className="text-white font-bold">{totalFigurePages}</span> ({totalFigures} figuras en total)
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={figurePage <= 1}
                      onClick={() => setFigurePage(p => Math.max(1, p - 1))}
                      className="px-3 py-1.5 rounded-xl border border-thea-border bg-thea-surfaceLight hover:bg-thea-border/50 text-slate-300 hover:text-white text-xs font-medium disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1 cursor-pointer active:scale-[0.97] transition-transform duration-160"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      Anterior
                    </button>
                    <button
                      type="button"
                      disabled={figurePage >= totalFigurePages}
                      onClick={() => setFigurePage(p => Math.min(totalFigurePages, p + 1))}
                      className="px-3 py-1.5 rounded-xl border border-thea-border bg-thea-surfaceLight hover:bg-thea-border/50 text-slate-300 hover:text-white text-xs font-medium disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1 cursor-pointer active:scale-[0.97] transition-transform duration-160"
                    >
                      Siguiente
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ── ZOOM MODAL FOR SELECTED ASSET ─────────────────────────────────── */}
      {selectedAsset && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 animate-fadeIn">
          <div className="bg-thea-surface border border-thea-border rounded-3xl max-w-4xl w-full max-h-[90vh] overflow-hidden flex flex-col shadow-2xl relative">
            {/* Modal Header */}
            <div className="p-4 sm:p-5 border-b border-thea-border flex items-center justify-between gap-3 bg-thea-surfaceLight/80">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-violet-500/20 border border-violet-500/30 flex items-center justify-center text-violet-400">
                  <ImageIcon className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-sm sm:text-base text-white">
                    {selectedAsset.caption || 'Figura del Documento'}
                  </h3>
                  {selectedAsset.pageOrSlide && (
                    <span className="text-xs text-slate-400">
                      Ubicación original: Sección / Página {selectedAsset.pageOrSlide}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2">
                {selectedAsset.dataUrl && safeImageSrc(selectedAsset.dataUrl) && (
                  <a
                    href={safeImageSrc(selectedAsset.dataUrl) || '#'}
                    download={`figura-${selectedAsset.pageOrSlide || 'detalle'}.png`}
                    className={`p-2 rounded-xl border transition-colors flex items-center gap-1.5 text-xs font-semibold ${
                      theme === 'dark'
                        ? 'border-thea-border text-slate-300 hover:text-white hover:bg-thea-surface'
                        : theme === 'kitty'
                        ? 'border-pink-200 text-pink-800 hover:bg-pink-50'
                        : 'border-slate-200 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <Download className="w-4 h-4" />
                    <span className="hidden sm:inline">Descargar</span>
                  </a>
                )}
                <button
                  onClick={() => setSelectedAsset(null)}
                  className={`p-2 rounded-xl transition-colors cursor-pointer ${
                    theme === 'dark'
                      ? 'text-slate-400 hover:text-white hover:bg-thea-surface'
                      : theme === 'kitty'
                      ? 'text-pink-700 hover:bg-pink-50'
                      : 'text-slate-500 hover:text-zinc-950 hover:bg-slate-100'
                  }`}
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Modal Image Area */}
            <div className={`flex-1 overflow-auto p-4 sm:p-6 flex items-center justify-center min-h-[300px] max-h-[55vh] ${
              theme === 'dark' ? 'bg-slate-950' : theme === 'kitty' ? 'bg-pink-50/40' : 'bg-slate-100'
            }`}>
              {selectedAsset.dataUrl && safeImageSrc(selectedAsset.dataUrl) ? (
                <img
                  src={safeImageSrc(selectedAsset.dataUrl) || ''}
                  alt={selectedAsset.caption || 'Detalle de la figura'}
                  className="max-h-full max-w-full object-contain rounded-xl shadow-2xl"
                />
              ) : (
                <div className="flex flex-col items-center gap-2 text-xs text-slate-500">
                  <Loader2 className="w-6 h-6 animate-spin" />
                  <span>Cargando imagen desde tu biblioteca...</span>
                </div>
              )}
            </div>

            {/* Modal Footer (Context) */}
            {selectedAsset.contextNearby && (
              <div className="p-4 sm:p-5 bg-thea-surface border-t border-thea-border">
                <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider block mb-1">
                  Contexto en el documento:
                </span>
                <p className="text-xs sm:text-sm text-slate-300 leading-relaxed font-sans">
                  {selectedAsset.contextNearby}
                </p>
              </div>
            )}
          </div>
        </div>,
        document.body
      )}

      {/* Smart Edit Modal */}
      {showSmartEditModal && typeof document !== 'undefined' && createPortal(
        <div className={`fixed inset-0 z-50 flex items-center justify-center p-4 animate-fadeIn ${
          theme === 'dark' ? 'bg-black/85' : 'bg-black/55 backdrop-blur-sm'
        }`}>
          <div className={`border rounded-3xl p-6 sm:p-8 max-w-lg w-full shadow-2xl relative ${
            theme === 'dark'
              ? 'bg-[#0e0b16] border-white/10 text-white'
              : theme === 'kitty'
              ? 'bg-[#fffafe] border-pink-200 text-pink-950'
              : 'bg-white border-slate-200 text-slate-900'
          }`}>
            <div className="flex items-center gap-3 mb-4">
              <div className={`w-10 h-10 rounded-2xl border flex items-center justify-center font-bold ${
                theme === 'dark'
                  ? 'bg-white/[0.04] border-white/10 text-zinc-100'
                  : theme === 'kitty'
                  ? 'bg-pink-100 border-pink-200 text-pink-700'
                  : 'bg-violet-50 border-violet-200 text-violet-700'
              }`}>
                <Wand2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className={`font-bold text-lg tracking-tight ${
                  theme === 'dark' ? 'text-white' : 'text-slate-950'
                }`}>Smart Edit con IA</h3>
                <p className={`text-xs ${theme === 'dark' ? 'text-zinc-400' : 'text-slate-600'}`}>
                  Reescribe, resume o personaliza tu guía de estudio en segundos.
                </p>
              </div>
            </div>

            <div className="space-y-2 mb-6">
              <span className={`text-xs font-semibold uppercase tracking-widest ${
                theme === 'dark' ? 'text-zinc-400' : 'text-slate-500'
              }`}>Plantillas Rápidas:</span>
              {smartEditPresets.map((preset, i) => (
                <button
                  key={i}
                  disabled={isApplying}
                  onClick={preset.action}
                  className={`w-full text-left p-3.5 rounded-2xl border transition-[background-color,border-color,transform] duration-150 flex items-center justify-between group active:scale-[0.99] cursor-pointer ${
                    theme === 'dark'
                      ? 'bg-white/[0.025] border-white/[0.08] hover:border-white/20 hover:bg-white/[0.05]'
                      : theme === 'kitty'
                      ? 'bg-pink-50/60 border-pink-200 hover:border-pink-400 hover:bg-pink-50'
                      : 'bg-slate-50 border-slate-200 hover:border-violet-300 hover:bg-violet-50/50'
                  }`}
                >
                  <div>
                    <h5 className={`font-bold text-sm transition-colors ${
                      theme === 'dark' ? 'text-white group-hover:text-zinc-200' : 'text-slate-900'
                    }`}>{preset.title}</h5>
                    <p className={`text-xs ${theme === 'dark' ? 'text-zinc-400' : 'text-slate-600'}`}>{preset.desc}</p>
                  </div>
                  <ChevronRight className={`w-4 h-4 shrink-0 ${
                    theme === 'dark' ? 'text-zinc-500 group-hover:text-white' : 'text-slate-400 group-hover:text-slate-800'
                  }`} />
                </button>
              ))}
            </div>

            {/* Custom prompt */}
            <div className="mb-6">
              <label className={`block text-xs font-semibold uppercase tracking-widest mb-2 ${
                theme === 'dark' ? 'text-zinc-400' : 'text-slate-500'
              }`}>
                O escribe tu propia instrucción:
              </label>
              <textarea
                value={customPrompt}
                onChange={(e) => setCustomPrompt(e.target.value)}
                placeholder="Ej. 'Agrega una sección comparativa con la fotosíntesis'..."
                className={`w-full border rounded-2xl p-3 text-sm focus:outline-none transition-colors ${
                  theme === 'dark'
                    ? 'bg-[#090314]/90 border-white/[0.08] text-white placeholder-zinc-500 focus:border-white/30'
                    : theme === 'kitty'
                    ? 'bg-white border-pink-200 text-pink-950 placeholder-pink-300 focus:border-pink-400'
                    : 'bg-white border-slate-300 text-slate-900 placeholder-slate-400 focus:border-violet-500'
                }`}
                rows={3}
              />
            </div>

            <div className="flex items-center justify-end gap-3">
              <button
                disabled={isApplying}
                onClick={() => setShowSmartEditModal(false)}
                className={`px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer active:scale-95 ${
                  theme === 'dark' ? 'text-zinc-400 hover:text-white' : 'text-slate-600 hover:text-slate-950'
                }`}
              >
                Cancelar
              </button>
              <button
                disabled={isApplying || !customPrompt.trim()}
                onClick={handleApplyCustomPrompt}
                className={`px-5 py-2.5 rounded-xl text-white keep-white font-bold text-xs flex items-center gap-2 shadow-lg disabled:opacity-40 cursor-pointer active:scale-95 transition-[transform,background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] ${
                  theme === 'kitty'
                    ? 'bg-pink-500 hover:bg-pink-600'
                    : 'bg-violet-600 hover:bg-violet-500'
                }`}
              >
                {isApplying ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wand2 className="w-4 h-4" />}
                <span>{isApplying ? 'Aplicando cambios...' : 'Aplicar Instrucción'}</span>
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* ── MODAL: CAMBIAR EXTENSIÓN / REGENERAR GUÍA ── */}
      {showDepthModal && typeof document !== 'undefined' && createPortal(
        <div className={`fixed inset-0 z-50 flex items-center justify-center p-4 animate-fadeIn ${
          theme === 'dark' ? 'bg-black/85' : 'bg-black/55 backdrop-blur-sm'
        }`}>
          <div className={`border rounded-3xl p-6 sm:p-8 max-w-2xl w-full shadow-2xl relative ${
            theme === 'dark'
              ? 'bg-[#0e0b16] border-white/10 text-white'
              : theme === 'kitty'
              ? 'bg-[#fffafe] border-pink-200 text-pink-950'
              : 'bg-white border-slate-200 text-slate-900'
          }`}>
            <div className="flex items-center justify-between gap-3 mb-4">
              <div className="flex items-center gap-3">
                <div className={`w-10 h-10 rounded-2xl border flex items-center justify-center font-bold ${
                  theme === 'dark'
                    ? 'bg-white/[0.04] border-white/10 text-zinc-100'
                    : theme === 'kitty'
                    ? 'bg-pink-100 border-pink-200 text-pink-700'
                    : 'bg-violet-50 border-violet-200 text-violet-700'
                }`}>
                  <Wand2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className={`font-bold text-lg tracking-tight ${
                    theme === 'dark' ? 'text-white' : 'text-slate-950'
                  }`}>Rehacer Guía con Diferente Extensión</h3>
                  <p className={`text-xs ${theme === 'dark' ? 'text-zinc-400' : 'text-slate-600'}`}>
                    Selecciona el nivel de profundidad deseado para regenerar la guía completa:
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowDepthModal(false)}
                className={`p-1.5 rounded-xl cursor-pointer active:scale-95 ${
                  theme === 'dark' ? 'text-zinc-400 hover:text-white hover:bg-white/[0.05]' : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100'
                }`}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 my-6">
              {DEPTH_OPTIONS.map((opt) => {
                const isSelected = modalDepthChoice === opt.id;
                const Icon = opt.icon;
                return (
                  <div
                    key={opt.id}
                    onClick={() => setModalDepthChoice(opt.id)}
                    className={`p-4 rounded-2xl border transition-[background-color,border-color,transform] duration-150 cursor-pointer flex flex-col justify-between active:scale-[0.985] ${
                      isSelected
                        ? theme === 'dark'
                          ? 'bg-white/[0.08] border-white/40 shadow-sm'
                          : theme === 'kitty'
                          ? 'bg-pink-100 border-pink-500 shadow-sm ring-1 ring-pink-300'
                          : 'bg-violet-50 border-violet-500 shadow-sm ring-1 ring-violet-300'
                        : theme === 'dark'
                        ? 'bg-white/[0.025] border-white/[0.08] hover:border-white/20 hover:bg-white/[0.05]'
                        : theme === 'kitty'
                        ? 'bg-pink-50/50 border-pink-200 hover:border-pink-300'
                        : 'bg-slate-50 border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-1 mb-2">
                        <Icon className={`w-4 h-4 ${
                          isSelected
                            ? theme === 'dark' ? 'text-white' : theme === 'kitty' ? 'text-pink-700' : 'text-violet-700'
                            : theme === 'dark' ? 'text-zinc-400' : 'text-slate-500'
                        }`} />
                        <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full tabular-nums ${
                          isSelected
                            ? theme === 'dark'
                              ? 'bg-white text-zinc-950'
                              : theme === 'kitty'
                              ? 'bg-pink-500 text-white keep-white'
                              : 'bg-violet-600 text-white keep-white'
                            : theme === 'dark'
                            ? 'bg-white/10 text-zinc-300'
                            : 'bg-slate-200 text-slate-700'
                        }`}>
                          {opt.multiplier}
                        </span>
                      </div>
                      <h4 className={`font-bold text-sm mb-1 ${
                        theme === 'dark' ? 'text-white' : 'text-slate-950'
                      }`}>{opt.name}</h4>
                      <p className={`text-[11px] leading-relaxed ${
                        theme === 'dark' ? 'text-zinc-400' : 'text-slate-600'
                      }`}>{opt.desc}</p>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className={`flex items-center justify-end gap-3 pt-2 border-t ${
              theme === 'dark' ? 'border-white/[0.06]' : theme === 'kitty' ? 'border-pink-200' : 'border-slate-200'
            }`}>
              <button
                disabled={isGenerating}
                onClick={() => setShowDepthModal(false)}
                className={`px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer active:scale-95 ${
                  theme === 'dark' ? 'text-zinc-400 hover:text-white' : 'text-slate-600 hover:text-slate-950'
                }`}
              >
                Cancelar
              </button>
              <button
                disabled={isGenerating}
                onClick={() => handleGenerateStudyGuide(modalDepthChoice)}
                className={`px-5 py-2.5 rounded-2xl text-white keep-white font-bold text-xs flex items-center gap-2 shadow-lg cursor-pointer active:scale-95 transition-[transform,background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] ${
                  theme === 'kitty'
                    ? 'bg-pink-500 hover:bg-pink-600'
                    : 'bg-violet-600 hover:bg-violet-500'
                }`}
              >
                <RotateCcw className="w-4 h-4" />
                <span>Rehacer Guía ({DEPTH_OPTIONS.find(o => o.id === modalDepthChoice)?.name})</span>
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};
