import React, { useState, useEffect, useMemo, useRef, useCallback, startTransition } from 'react';
import { createPortal } from 'react-dom';
import type { StudyKit, Question, QuestionType, StudyMode, DocumentAsset, DocumentChunk, ShortAnswerEvaluation, SmartStudyTypeFilters, RagEvidenceItem } from '../types';
import { authService } from '../services/authService';
import { googleDriveService } from '../services/googleDriveService';
import { getAssetById, safeLocalStorageSetItem } from '../services/storageService';
import {
  CheckCircle2,
  XCircle,
  ArrowRight,
  Play,
  TrendingUp,
  Volume2,
  Lightbulb,
  ShieldCheck,
  Trophy,
  Target,
  Award,
  AlertTriangle,
  History,
  Filter,
  Check,
  X,
  Shuffle,
  Loader2,
  FileSearch,
  Image as ImageIcon,
  FileText,
  Bookmark,
  Settings,
  ThumbsUp,
  ThumbsDown,
  ArrowLeft,
  EyeOff,
  RotateCcw,
  BookOpen,
  FileCheck2,
  Home,
  ChevronDown,
  ZoomIn,
  CheckCheck,
  Brain,
  SkipForward,
  Share2,
  RefreshCw,
  Eye,
  Sparkles,
  Clock,
  Layers,
} from 'lucide-react';
import { resolveRealPageNumber, resolveQuestionRagEvidences } from '../engine/ragExcerptExtractor';
import { chunkDocument } from '../engine/chunker';
import { attachQuestionRagMetadata } from '../engine/contentProcessor';
import { ImageZoomModal } from './ImageZoomModal';
import { TheaExplanationView } from './TheaExplanationView';
import { triggerThemeAwareConfetti as confetti } from '../utils/kittyConfetti';
import { useTheme } from '../services/themeService';
import {
  buildPerQuestionChunkPlan,
  generateAIPedagogicalQuestions,
  generateSectionTitlesWithAI,
  generateSocraticReformulatedQuestion,
  generateTargetedPedagogicalQuestions,
  getGroqQuotaGateStatus,
  isNonAcademicBoilerplateChunk,
  mergeRecalibratedLevelQuestions,
  evaluateShortAnswer,
  parseCorrectIndex,
  parseCorrectIndices,
  parseGroqCooldownDurationMs,
  partitionDocumentIntoSections,
  selectDiverseChunksForProgressiveBlock,
  selectUncoveredSectionAndChunks,
} from '../services/aiService';
import {
  createInitialSocraticProfile,
  updateSocraticProfileOnAnswer,
  resolveNextSocraticTarget,
  normalizeTopicKey,
  isSameOrRelatedTopic,
  type SocraticSessionProfile
} from '../engine/socraticEngine';
import {
  deriveGranularSubtopic,
  extractQuestionStemTokens,
  extractQuestionSemanticTokens,
  calculateInterleavingPenalty,
  isQuestionThematicallyRecent,
  interleaveQuestionsBySectionAndChunk,
  type QuestionSignature,
} from '../engine/topicInterleaving';
import { FormattedText } from './FormattedText';
import { QuestionPrompt, stripEmbeddedOptionsFromStem } from './QuestionPrompt';
import {
  detectMathDomain,
  hasBlankPlaceholderOutsideMath,
  evaluateMathEquivalence,
  splitTemplateByBlanksOutsideMath,
  fillTemplateBlanksOutsideMath,
} from '../utils/mathDomainDetector';
import {
  MultipleChoiceRenderer,
  MultiSelectRenderer,
  MatchingRenderer,
  DragDropRenderer,
  TrueFalseRenderer,
  ShortAnswerRenderer,
  OrderingRenderer,
  LearnMoreAccordion,
} from './smart-study';
import {
  DEFAULT_SMART_STUDY_TYPE_FILTERS,
  canExitLoadingPlaceholderWithQuestion,
  canServeFailedReviewNow,
  cleanSectionTitleLabel,
  computeConceptMasterySoftPenalty,
  computeDynamicChunkCap,
  computePrefetchRetryDelayMs,
  countEligibleUnseenQuestions,
  filterQuestionsByTypeFilters,
  hasDuplicateOrGenericSectionTitles,
  hydrateAntiRepeatStateFromHistory,
  isNoisyOrGenericSectionTitle,
  isQuestionAllowedByFilters,
  mergeFreshGeneratedQuestions,
  rotateReinforcementQueueOnMiss,
  scoreMatchingAttempt,
  scoreMultiSelectAttempt,
  scoreOrderingAttempt,
  classifyShortAnswerStatus,
  createDeterministicDerangedOrder,
  computeLevelProgressSummary,
  createCalibrationDraft,
  hasCalibrationDraftChanges,
  toggleTypeFilterInDraft,
  resolveAdaptiveDifficultyForMode,
  pickLeastRecentlySeenQuestion,
  shouldDeferToPrefetchInsteadOfRepeating,
  type AnswerGradeStatus,
} from '../engine/smartStudyPlanner';
import { synthesizeAzureEdgeSpeech, setActiveAzureAudioUrl } from '../services/azureEdgeTtsService';
import { sanitizeMathForSpeech } from '../utils/podcastTextSanitizer';
import {
  explainQuestionNonCompliance,
  explainStrictGeneratedQuestionLogicalDefect,
  filterCompliantQuestions,
  isPlaceholderMatchingValue,
  isQuestionCompliantWithStandard,
  repairQuestionStructure,
} from '../utils/questionValidator';
import { syncBrowserHierarchicalUrl } from '../utils/hierarchicalLink';

// ── Indicador Minimalista de Nivel de Dominio (Apple / Linear Studio) ──
const LevelIndicator: React.FC<{ currentLevel: number; onResetClick?: () => void }> = ({
  currentLevel,
  onResetClick,
}) => {
  const { theme } = useTheme();
  const isMasteryPlus = currentLevel >= 4;
  return (
    <button
      type="button"
      onClick={onResetClick}
      title={`Nivel ${currentLevel}: ${
        currentLevel === 1
          ? 'Fundamentos'
          : currentLevel === 2
          ? 'Aplicación'
          : currentLevel === 3
          ? 'Dominio'
          : 'Maestría Continua'
      } (clic para reiniciar progreso)`}
      className={`active-press flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-full transition-[background-color,border-color,color,transform] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] cursor-pointer select-none text-xs tabular-nums shrink-0 ${
        isMasteryPlus
          ? theme === 'dark'
            ? 'bg-amber-500/15 border border-amber-400/50 hover:bg-amber-500/25 text-amber-200'
            : 'bg-amber-100 border border-amber-300 hover:bg-amber-200/80 text-amber-900'
          : theme === 'light'
          ? 'bg-[#f3ece8] border border-[#eae3df] hover:bg-[#ebe1dc] text-[#64595e]'
          : theme === 'kitty'
          ? 'bg-pink-100/85 border border-pink-200 hover:bg-pink-200/80 text-pink-700'
          : 'bg-white/[0.06] border border-white/[0.10] hover:border-white/[0.18] hover:bg-white/[0.10] text-[#a89ca4]'
      }`}
    >
      <span
        className={`text-[10.5px] sm:text-[11px] font-medium tracking-wide ${
          isMasteryPlus
            ? theme === 'dark'
              ? 'text-amber-300'
              : 'text-amber-900'
            : theme === 'light'
            ? 'text-[#64595e]'
            : theme === 'kitty'
            ? 'text-pink-700'
            : 'text-[#a89ca4]'
        }`}
      >
        {isMasteryPlus ? `★ Nivel ${currentLevel}` : `Nivel ${currentLevel}`}
      </span>
      <div className="flex items-center gap-0.5 sm:gap-1">
        {[1, 2, 3].map(lvl => (
          <span
            key={lvl}
            className={`w-2.5 sm:w-3 h-1 rounded-full transition-colors duration-150 ${
              isMasteryPlus
                ? 'bg-amber-400'
                : currentLevel >= lvl
                ? theme === 'kitty'
                  ? 'bg-pink-500'
                  : theme === 'light'
                  ? 'bg-[#be123c]'
                  : 'bg-[#e11d48]'
                : theme === 'light'
                ? 'bg-[#dfd4ce]'
                : theme === 'kitty'
                ? 'bg-pink-200'
                : 'bg-white/[0.12]'
            }`}
          />
        ))}
      </div>
    </button>
  );
};

export interface StudyHistoryItem {
  id: string;
  questionId: string;
  questionText: string;
  topic: string;
  difficulty: 'easy' | 'medium' | 'hard';
  type: string;
  userAnswer: string;
  correctAnswer: string;
  isCorrect: boolean;
  score?: number;
  status?: AnswerGradeStatus;
  actionType?: 'answer' | 'give-up' | 'skip';
  explanation: string;
  timestamp: string;
  timestampEpoch?: number;
  attemptNumber?: number;
  level: number;
  questionSnapshot?: Question;
}

/**
 * Recupera o reconstruye con fidelidad una pregunta del historial (incluyendo su formato real:
 * matching, multi-select, drag-drop, true-false) para evitar perder tarjetas multi-fragmento tras recalibrar el kit.
 */
function resolveHistoryQuestionForModal(item: StudyHistoryItem, kitQuestions: Question[]): Question {
  const cleanQId = (item.questionId || '').replace(/^(tf-|sa-|mc-|dd-|drag-drop-)/, '');
  const liveMatch = kitQuestions.find(q => q.id === item.questionId || q.id === cleanQId);
  if (liveMatch) return sanitizeQuestionStructure(liveMatch, kitQuestions);
  if (item.questionSnapshot) return sanitizeQuestionStructure(item.questionSnapshot, kitQuestions);

  const inferredType = ((item.type as QuestionType) || 'multiple-choice');
  const baseQ: Question = {
    id: item.questionId,
    type: inferredType,
    question: item.questionText || 'Concepto evaluado',
    difficulty: item.difficulty || 'easy',
    topic: item.topic || 'General',
    explanation: item.explanation || 'Respuesta fundamentada en el material de estudio analizado.',
  };

  if (inferredType === 'true-false') {
    const isFalse = /\bfalso\b/i.test(item.correctAnswer || '');
    return {
      ...baseQ,
      options: ['Verdadero', 'Falso'],
      correctIndex: isFalse ? 1 : 0,
    };
  }

  if (inferredType === 'matching' && item.explanation) {
    const extractedPairs: Array<{ term: string; definition: string }> = [];
    const lines = item.explanation
      .split(/\n+/)
      .map(l => l.replace(/^(?:>\s*[•\-*]?|\s*[•\-*])\s*/, '').trim())
      .filter(l => l.length >= 15 && !/^###\s*b[uú]squeda/i.test(l) && !/^correspondencias/i.test(l));

    for (const line of lines) {
      const cleanLine = line.replace(/\*\*/g, '').trim();
      const colonM = cleanLine.match(/^([^:]{2,45}):\s+(.{8,})$/);
      if (colonM) {
        const termCand = colonM[1].trim();
        if (!/^(?:fundamento|mecanismo|diferenciaci[oó]n|referencia|respuesta)/i.test(termCand)) {
          extractedPairs.push({ term: termCand, definition: colonM[2].trim() });
          continue;
        }
      }
      const verbM = cleanLine.match(
        /^(?:El|La|Los|Las)?\s*([A-ZÁÉÍÓÚÑ][a-záéíóúñ0-9\s\-]{2,42}?)\s+(?:se caracteriza por|se debe a|corresponde a|presenta|act[uú]a|inhibe|estimula|reduce|es un[a]?)\s+(.{8,})$/
      );
      if (verbM) {
        extractedPairs.push({ term: verbM[1].trim(), definition: verbM[2].trim() });
      }
    }

    if (extractedPairs.length >= 2) {
      return {
        ...baseQ,
        matchingPairs: extractedPairs.slice(0, 4),
      };
    }
  }

  if (inferredType === 'drag-drop') {
    const cleanedCorrect = (item.correctAnswer || '').replace(/\[\d+\]\s*/g, '').trim();
    return {
      ...baseQ,
      templateSentence: cleanedCorrect || item.questionText,
      blanksCorrect: cleanedCorrect ? cleanedCorrect.split(/[,;]/).map(s => s.trim()).filter(Boolean) : [],
    };
  }

  if (inferredType === 'ordering') {
    const steps = (item.correctAnswer || '')
      .split(/\s*→\s*|\s*\n+\s*/)
      .map(s => s.replace(/^\d+[\.\)\-:]\s*/, '').trim())
      .filter(Boolean);
    if (steps.length >= 3) {
      return {
        ...baseQ,
        orderingItems: steps,
      };
    }
  }

  return {
    ...baseQ,
    options: [item.correctAnswer || 'Respuesta verificada'],
    correctIndex: 0,
  };
}

interface SmartStudyViewProps {
  kit: StudyKit;
  userId?: string | null;
  isHydratingQuestions?: boolean;
  onUpdateKit?: (updatedKit: StudyKit) => void;
  onNavigate?: (mode: StudyMode) => void;
  onShareKit?: (kit: StudyKit) => void;
}

// Réplica exacta de Thea para la justificación (3 viñetas + ilustración médica con enlace a fuente)
export const GoogleSearchOverviewCard = TheaExplanationView;

/**
 * Limpia y estructura el texto de retroalimentación eliminando artefactos de prompts y formateando referencias
 */
const parseExplanationDetails = (rawText: string) => {
  if (!rawText) return { main: '', reference: null };

  // 1. Quitar artefactos de descarte no aplicable o búsqueda en google
  let clean = rawText
    .replace(/\*\*Descarte:\*\*[\s\S]*?(?=\*\*|$)/gi, '')
    .replace(/### Búsqueda en Google:[\s\S]*?(?=\*\*|$)/gi, '')
    .trim();

  // 2. Extraer referencia entre comillas si existe
  const refMatch = clean.match(/\*\*Referencia(?:\s+en\s+el\s+texto)?:\*\*\s*["“']?([^"”'\n]+)["”']?/i);
  let main = clean;
  let reference: string | null = null;

  if (refMatch) {
    reference = refMatch[1].trim();
    main = clean.slice(0, refMatch.index).trim();
  }

  // Quitar prefijos redundantes
  main = main.replace(/^La respuesta esperada era:\s*/i, '').trim();

  return { main, reference };
};

/**
 * Normaliza y sanea la estructura de una pregunta para garantizar integridad pedagógica:
 * 1. Si la pregunta tiene un prefijo mutado ('tf-', 'mc-', 'sa-'), recupera la pregunta original del kit si existe.
 * 2. Si la pregunta está marcada como 'true-false' o tiene opciones ['Verdadero', 'Falso'], pero su enunciado
 *    contiene fórmulas de selección múltiple (ej. 'cuál de los siguientes', 'selecciona', 'indica la opción'):
 *    - Si aún conserva 3 o más opciones reales, la restaura como 'multiple-choice'.
 *    - Si solo tiene ['Verdadero', 'Falso'], reestructura el enunciado a una afirmación conceptual declarativa
 *      para que la evaluación de Verdadero/Falso tenga coherencia gramatical y didáctica.
 */
export function sanitizeQuestionStructure(q: Question, allKitQuestions?: Question[]): Question {
  if (!q) return q;

  // 1. Recuperar del kit original si tenía un id mutado artificialmente (ej. tf-*, mc-*, sa-*)
  if (allKitQuestions && allKitQuestions.length > 0 && /^(tf-|sa-|mc-)/.test(q.id)) {
    const rawId = q.id.replace(/^(tf-|sa-|mc-)/, '');
    const original = allKitQuestions.find(item => item.id === rawId);
    if (original && Array.isArray(original.options) && original.options.length >= 3) {
      return repairQuestionStructure({ ...original });
    }
  }

  // 2. Si la pregunta es de tipo 'image-labeling' o contiene residuos de diagramas/etiquetas, convertirla
  const isDiagramOrLabeling =
    q.type === 'image-labeling' ||
    Boolean((q as any).imageHotspots) ||
    Boolean((q as any).etiquetas_diagrama) ||
    Boolean((q as any).imageWordBank) ||
    Boolean((q as any).diagramTitle) ||
    /cuadro de texto del banco|punto correspondiente del esquema|ubica las etapas del algoritmo terap[eé]utico para la diabetes tipo 2|esquema de terapia escalonada dm2/i.test(q.question || '');

  let baseQ: Question = { ...q };

  if (isDiagramOrLabeling) {
    const { imageHotspots, diagramTitle, imageWordBank, sourceAsset, etiquetas_diagrama, ...restQ } = baseQ as any;
    const hotspots = imageHotspots || etiquetas_diagrama;
    let cleanQuestionText = (restQ.question || '')
      .replace(/Arrastra o selecciona un cuadro de texto del banco inferior y col[oó]calo en el punto correspondiente del esquema:?/gi, '')
      .replace(/Ubica las etapas del algoritmo terap[eé]utico para la diabetes tipo 2 seg[uú]n la ADA\/EASD:?/gi, '¿Cuáles son las etapas escalonadas del algoritmo terapéutico para la diabetes tipo 2 según la ADA/EASD?')
      .replace(/Esquema de Terapia Escalonada DM2:?/gi, '')
      .trim();

    if (Array.isArray(hotspots) && hotspots.length >= 2) {
      const validHotspotPairs = hotspots
        .map((h: any) => ({
          term: String(h?.label ?? h?.termino ?? '').trim(),
          definition: String(h?.hint ?? h?.pista ?? h?.definicion ?? '').trim(),
        }))
        .filter((pair: { term: string; definition: string }) => !isPlaceholderMatchingValue(pair.term, 'term') && !isPlaceholderMatchingValue(pair.definition, 'definition'));

      if (validHotspotPairs.length >= 2) {
        baseQ = {
          ...restQ,
          type: 'matching',
          question: cleanQuestionText || (diagramTitle ? `Empareja las etapas o componentes del esquema (${diagramTitle}):` : 'Empareja los conceptos correspondientes:'),
          matchingPairs: validHotspotPairs,
          sourceAsset: undefined,
        };
      } else {
        baseQ = {
          ...restQ,
          type: 'multiple-choice',
          question: cleanQuestionText || restQ.question || 'Selecciona la opción correcta:',
          options: Array.isArray(restQ.options) ? restQ.options : [],
          correctIndex: typeof restQ.correctIndex === 'number' ? restQ.correctIndex : 0,
          sourceAsset: undefined,
        };
      }
    } else {
      baseQ = {
        ...restQ,
        type: 'multiple-choice',
        question: cleanQuestionText || restQ.question || 'Selecciona la opción correcta:',
        options: Array.isArray(restQ.options) ? restQ.options : [],
        correctIndex: typeof restQ.correctIndex === 'number' ? restQ.correctIndex : 0,
        sourceAsset: undefined,
      };
    }
  }

  // 3. Desprender activos escaneados de páginas que no son diagramas interactivos
  if (baseQ.sourceAsset) {
    const caption = (baseQ.sourceAsset.caption || '').toLowerCase();
    const isBookPageScan =
      caption.includes('capítulo') ||
      caption.includes('capitulo') ||
      caption.includes('página') ||
      caption.includes('pagina') ||
      caption.includes('texto') ||
      caption.includes('documento') ||
      caption.includes('sección') ||
      caption.includes('seccion') ||
      caption.includes('metabolismo') ||
      caption.includes('fármaco') ||
      caption.includes('farmaco') ||
      (baseQ.sourceAsset as any).type === 'page';
    if (isBookPageScan) {
      baseQ = {
        ...baseQ,
        sourceAsset: undefined,
      };
    }
  }

  // 4. Delegar la reparación semántica, gramatical y estructural al validador central riguroso
  return repairQuestionStructure(baseQ);
}

const normalizeQId = (id: string): string => (!id ? '' : id.replace(/^(?:tf-|sa-|mc-|dd-|drag-drop-)/, ''));

function formatQuotaCountdown(remainingMs: number): string {
  const totalSeconds = Math.max(0, Math.ceil(remainingMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${pad(minutes)}:${pad(seconds)}`;
  }
  return `${pad(minutes)}:${pad(seconds)}`;
}

export const SmartStudyView: React.FC<SmartStudyViewProps> = ({ kit, userId, isHydratingQuestions = false, onUpdateKit, onNavigate, onShareKit }) => {
  // Conversion automatica de preguntas obsoletas de tipo 'image-labeling' a formato conceptual
  useEffect(() => {
    const needsConversion = kit?.questions?.some(q =>
      q.type === 'image-labeling' ||
      Boolean((q as any).imageHotspots) ||
      Boolean((q as any).etiquetas_diagrama) ||
      Boolean((q as any).imageWordBank) ||
      Boolean((q as any).diagramTitle)
    );
    if (needsConversion) {
      const converted = filterCompliantQuestions(
        kit.questions.map(q => sanitizeQuestionStructure(q, kit.questions))
      );
      const changed =
        converted.length !== kit.questions.length ||
        converted.some((q, idx) => {
          const orig = kit.questions[idx];
          return !orig || q.type !== orig.type || q.question !== orig.question;
        });
      if (changed && onUpdateKit) {
        onUpdateKit({
          ...kit,
          questions: converted,
        });
      }
    }
  }, [kit?.id]);

  // ── Session Restoration (Memoria Total en Tiempo Real) ────────────────────
  const savedSession = useMemo(() => {
    return authService.getSmartStudySession(userId || null, kit.id);
  }, [userId, kit.id]);

  // ── Socratic Engine & Active Recall State ─────────────────────────────────
  const [socraticProfile, setSocraticProfile] = useState<SocraticSessionProfile>(() => {
    if ((savedSession as any)?.socraticProfile) {
      return (savedSession as any).socraticProfile;
    }
    return createInitialSocraticProfile(kit.id, kit.questions);
  });

  // ── Mode Switcher & Historial State ──────────────────────────────────────
  const [activeTab, setActiveTab] = useState<'practice' | 'history'>(savedSession?.activeTab || 'practice');
  const [history, setHistory] = useState<StudyHistoryItem[]>(() => {
    const raw = (savedSession?.history || []).slice(0, 50);
    const getEpoch = (item: any): number => {
      if (typeof item?.timestampEpoch === 'number' && !isNaN(item.timestampEpoch)) return item.timestampEpoch;
      const match = (item?.id || '').match(/^hist-(\d+)/);
      if (match && match[1]) {
        const val = parseInt(match[1], 10);
        if (!isNaN(val)) return val;
      }
      return 0;
    };

    const hydrated = raw.map(item => {
      const cleanQId = (item.questionId || '').replace(/^(tf-|sa-|mc-|dd-|drag-drop-)/, '');
      const matchedQ = kit.questions.find(q => q.id === item.questionId || q.id === cleanQId);
      const matchedCorrect = matchedQ?.options && matchedQ.correctIndex !== undefined
        ? matchedQ.options[matchedQ.correctIndex]
        : matchedQ?.idealAnswer || item.correctAnswer || 'Respuesta verificada';
      const epoch = getEpoch(item);

      return {
        ...item,
        timestampEpoch: item.timestampEpoch || (epoch > 0 ? epoch : undefined),
        questionText: item.questionText || matchedQ?.question || 'Pregunta de evaluación',
        explanation: item.explanation || matchedQ?.explanation || 'Respuesta fundamentada en el material de estudio analizado.',
        correctAnswer: item.correctAnswer || matchedCorrect,
        userAnswer: item.userAnswer || (item.isCorrect ? matchedCorrect : 'Respuesta errónea previa'),
      };
    });

    // Ordenar estrictamente de forma descendente (pregunta más reciente al principio)
    hydrated.sort((a, b) => {
      const epA = getEpoch(a);
      const epB = getEpoch(b);
      if (epA !== epB) return epB - epA;
      if (typeof b.attemptNumber === 'number' && typeof a.attemptNumber === 'number') {
        return b.attemptNumber - a.attemptNumber;
      }
      return 0;
    });

    // Asignar attemptNumber cronológico (1 para la más antigua, N para la más reciente) a registros que no lo tengan
    const totalCount = Math.max(savedSession?.questionsAnsweredTotal || 0, hydrated.length);
    return hydrated.map((item, idx) => ({
      ...item,
      attemptNumber: item.attemptNumber || Math.max(1, totalCount - idx),
    }));
  });
  const [historyFilter, setHistoryFilter] = useState<'all' | 'correct' | 'incorrect' | 'skipped'>(savedSession?.historyFilter || 'all');
  const [historyLevelFilter, setHistoryLevelFilter] = useState<number | 'all'>(savedSession?.historyLevelFilter || 'all');
  const historyRef = useRef<StudyHistoryItem[]>(history);
  useEffect(() => {
    historyRef.current = history;
  }, [history]);
  const [shuffleSeed, setShuffleSeed] = useState<number>(savedSession?.lastUpdated ? (savedSession as any).shuffleSeed || 1 : 1);

  // ── Progression State (Uncapped Level 4+ Support) ────────────────────────
  const [level, setLevel] = useState<number>(Math.max(1, savedSession?.level || 1));
  const [levelCorrectCounts, setLevelCorrectCounts] = useState<Record<number, number>>(() => {
    const currentLvl = Math.max(1, savedSession?.level || 1);
    if (savedSession?.levelCorrectCounts && typeof savedSession.levelCorrectCounts === 'object') {
      return { ...savedSession.levelCorrectCounts };
    }
    const currentCnt = savedSession?.levelCorrectCount || 0;
    const map: Record<number, number> = { 1: 0, 2: 0, 3: 0 };
    for (let lv = 1; lv <= currentLvl; lv++) {
      map[lv] = lv < currentLvl ? 25 : currentCnt;
    }
    return map;
  });
  const [levelCorrectCount, setLevelCorrectCount] = useState(savedSession?.levelCorrectCount || 0);
  // Meta pedagógica unificada de 25 aciertos (100%) por nivel, sincronizada exactamente con statsService y HomeView
  const levelTarget = 25;
  const currentLevelCorrect = levelCorrectCounts[level] ?? levelCorrectCount ?? 0;
  const [levelUpBanner, setLevelUpBanner] = useState<string>('');

  // Queue of questions answered incorrectly in this level
  const [errorQueue, setErrorQueue] = useState<Question[]>(() => filterCompliantQuestions(savedSession?.errorQueue || []));
  const [isReinforcementMode, setIsReinforcementMode] = useState(savedSession?.isReinforcementMode || false);
  const [showLevelCompleteModal, setShowLevelCompleteModal] = useState(false);
  const [allCompleted, setAllCompleted] = useState(false);
  const [showResetConfirmModal, setShowResetConfirmModal] = useState(false);

  // Auto-desvanecer banner de nivel completado
  useEffect(() => {
    if (!levelUpBanner) return;
    const timer = setTimeout(() => {
      setLevelUpBanner('');
    }, 4500);
    return () => clearTimeout(timer);
  }, [levelUpBanner]);

  // Bloqueo de scroll y cierre con Escape para el modal de confirmación de reinicio
  useEffect(() => {
    if (!showResetConfirmModal) return;
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowResetConfirmModal(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      document.body.style.overflow = originalOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [showResetConfirmModal]);

  // Global question tracking (unlimited banner)
  const [questionsAnsweredTotal, setQuestionsAnsweredTotal] = useState(savedSession?.questionsAnsweredTotal || 0);
  const [totalErrorsReinforced, setTotalErrorsReinforced] = useState(savedSession?.totalErrorsReinforced || 0);

  // Question iteration
  const wasPreviouslyAnswered = Boolean(savedSession?.isAnswered);
  const [currentIndex, setCurrentIndex] = useState(() => {
    return (savedSession?.currentIndex || 0) + (wasPreviouslyAnswered ? 1 : 0);
  });
  const [isAnswered, setIsAnswered] = useState(false);
  const [isCurrentCorrect, setIsCurrentCorrect] = useState<boolean | null>(null);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isReadAloudLoading, setIsReadAloudLoading] = useState(false);
  const [readAloudError, setReadAloudError] = useState<string | null>(null);

  // ── Preguntas Reveladas Previamente en Banco ────────────────────────────
  const [revealedQuestionIds, setRevealedQuestionIds] = useState<string[]>(() => {
    return authService.getRevealedQuestionIds(userId || null, kit.id);
  });

  useEffect(() => {
    setRevealedQuestionIds(authService.getRevealedQuestionIds(userId || null, kit.id));
  }, [userId, kit.id]);

  // ── Interactive Question Type States ────────────────────────────────────
  const [selectedOption, setSelectedOption] = useState<number | null>(wasPreviouslyAnswered ? null : (savedSession?.selectedOption ?? null));
  const [selectedMultiIndices, setSelectedMultiIndices] = useState<number[]>(() => {
    if (wasPreviouslyAnswered || !Array.isArray(savedSession?.selectedMultiIndices)) return [];
    return savedSession.selectedMultiIndices.filter(
      (idx): idx is number => typeof idx === 'number' && Number.isInteger(idx) && idx >= 0
    );
  });
  const [activeMatchingTerm, setActiveMatchingTerm] = useState<string | null>(null);
  const [matchingPairsMap, setMatchingPairsMap] = useState<Record<string, string>>(wasPreviouslyAnswered ? {} : (savedSession?.matchingPairsMap || {}));
  const [matchingChecked, setMatchingChecked] = useState(wasPreviouslyAnswered ? false : (savedSession?.matchingChecked || false));
  const [placedChips, setPlacedChips] = useState<(string | null)[]>(wasPreviouslyAnswered ? [] : (savedSession?.placedChips || []));
  const [draggedChip, setDraggedChip] = useState<string | null>(null);
  const [dragDropChecked, setDragDropChecked] = useState(wasPreviouslyAnswered ? false : (savedSession?.dragDropChecked || false));
  const [orderingOrder, setOrderingOrder] = useState<number[]>(wasPreviouslyAnswered ? [] : (savedSession?.orderingOrder || []));
  const [orderingChecked, setOrderingChecked] = useState<boolean>(wasPreviouslyAnswered ? false : Boolean(savedSession?.orderingChecked));
  const [currentAnswerStatus, setCurrentAnswerStatus] = useState<AnswerGradeStatus | null>(null);
  const [currentAnswerScore, setCurrentAnswerScore] = useState<number | null>(null);
  const consecutiveCorrectStreakRef = useRef<number>(0);
  const skippedQuestionIdsRef = useRef<Set<string>>(new Set(Array.isArray(savedSession?.skippedQuestionIds) ? savedSession.skippedQuestionIds : []));
  const questionStartTimeRef = useRef<number>(Date.now());
  const { theme } = useTheme();

  // ── RAG Evidence Modal State ───────────────────────────────────────────
  const [showSourceModal, setShowSourceModal] = useState(false);
  const [modalChunk, setModalChunk] = useState<{
    id?: string;
    text?: string;
    excerpt?: string;
    highlightedExcerpt?: string;
    questionText?: string;
    correctAnswerText?: string;
    topic?: string;
    pageOrSlide?: number;
    asset?: any;
    matchQuality?: 'high' | 'medium' | 'low';
    questionType?: QuestionType;
    evidences?: RagEvidenceItem[];
  } | null>(null);
  const [zoomAsset, setZoomAsset] = useState<DocumentAsset | null>(null);
  const [generateMoreError, setGenerateMoreError] = useState<string>('');

  const ragModalRequestIdRef = useRef(0);

  const handleOpenRAGModal = (targetQ: Question, preferredAnswerText?: string) => {
    const cleanTargetQ = sanitizeQuestionStructure(targetQ, kit.questions);
    const resolvedType: QuestionType = cleanTargetQ.type || 'multiple-choice';
    const requestId = ++ragModalRequestIdRef.current;

    const buildModalPayload = (sourceKit: StudyKit) => {
      // Priorizar el texto original real del documento (sourceMaterials y sourceText con párrafos y páginas intactas)
      // EXCLUYENDO studyGuideMarkdown para evitar pérdida o desfase de páginas reales en kits guardados.
      const chunkPool: DocumentChunk[] = [];
      const seenTexts = new Set<string>();

      const addChunkSafely = (chunk: DocumentChunk) => {
        if (!chunk || !chunk.text || chunk.text.trim().length < 20) return;
        const normalizedPrefix = chunk.text.replace(/\s+/g, ' ').trim().slice(0, 110);
        if (seenTexts.has(normalizedPrefix)) return;
        seenTexts.add(normalizedPrefix);
        chunkPool.push(chunk);
      };

      if (sourceKit.sourceMaterials && Array.isArray(sourceKit.sourceMaterials)) {
        for (const sm of sourceKit.sourceMaterials) {
          if (sm && sm.rawText && sm.rawText.length > 50) {
            try {
              chunkDocument(sm.rawText, sourceKit.assets || []).forEach(addChunkSafely);
            } catch {}
          }
        }
      }
      if (sourceKit.sourceText && sourceKit.sourceText.length > 50) {
        try {
          chunkDocument(sourceKit.sourceText, sourceKit.assets || []).forEach(addChunkSafely);
        } catch {}
      }
      if (sourceKit.chunks && sourceKit.chunks.length > 0) {
        sourceKit.chunks.forEach(addChunkSafely);
      }
      if (cleanTargetQ.sourceChunkText) {
        addChunkSafely({
          id: cleanTargetQ.sourceChunkId || 'target-q-chunk',
          chunkIndex: 0,
          pageOrSlide: cleanTargetQ.sourcePageOrSlide,
          text: cleanTargetQ.sourceChunkText,
          tokenCount: Math.ceil(cleanTargetQ.sourceChunkText.length / 4),
        });
      }
      if (sourceKit.questions && sourceKit.questions.length > 0) {
        sourceKit.questions.forEach((q, idx) => {
          if (q.sourceChunkText) {
            addChunkSafely({
              id: q.sourceChunkId || `q-chunk-${idx}`,
              chunkIndex: idx,
              pageOrSlide: q.sourcePageOrSlide,
              text: q.sourceChunkText,
              tokenCount: Math.ceil(q.sourceChunkText.length / 4),
            });
          }
        });
      }
      // Solo usar la guía generada como recurso extremo si no existe ningún fragmento del material fuente original
      if (chunkPool.length === 0 && sourceKit.studyGuideMarkdown && sourceKit.studyGuideMarkdown.length > 100) {
        try {
          chunkDocument(sourceKit.studyGuideMarkdown).forEach(addChunkSafely);
        } catch {}
      }

      // Respetar el tipo completo de la pregunta para no limitar multi-select / matching / drag-drop a una sola cadena
      let overrideAnswers: string[] | undefined = undefined;
      if (resolvedType === 'multiple-choice' && preferredAnswerText && preferredAnswerText.trim().length > 0) {
        overrideAnswers = [preferredAnswerText.trim()];
      } else if (
        resolvedType === 'multi-select' &&
        (!Array.isArray(cleanTargetQ.correctIndices) || cleanTargetQ.correctIndices.length <= 1) &&
        preferredAnswerText &&
        preferredAnswerText.trim().length > 0
      ) {
        overrideAnswers = preferredAnswerText.split(',').map(s => s.trim()).filter(Boolean);
      }

      const evidences = resolveQuestionRagEvidences({
        question: cleanTargetQ,
        chunks: chunkPool,
        assets: sourceKit.assets || [],
        overrideAnswers,
      });

      const primary = evidences[0];
      const resolvedPrimaryPage =
        primary?.pageOrSlide ||
        resolveRealPageNumber(
          primary?.text || cleanTargetQ.sourceChunkText,
          primary?.excerpt || cleanTargetQ.sourceExcerpt,
          cleanTargetQ.sourcePageOrSlide,
          chunkPool
        ) ||
        1;

      return {
        id: primary?.chunkId || cleanTargetQ.sourceChunkId,
        text: primary?.text || cleanTargetQ.sourceChunkText || cleanTargetQ.explanation || '',
        excerpt: primary?.excerpt || cleanTargetQ.sourceExcerpt || '',
        highlightedExcerpt: primary?.highlightedExcerpt || primary?.text || '',
        questionText: cleanTargetQ.question,
        correctAnswerText: preferredAnswerText || '',
        topic: cleanTargetQ.topic,
        pageOrSlide: resolvedPrimaryPage,
        asset: primary?.asset || cleanTargetQ.sourceAsset,
        matchQuality: primary?.matchQuality || 'low',
        questionType: resolvedType,
        evidences,
      };
    };

    setModalChunk(buildModalPayload(kit));
    setShowSourceModal(true);

    // Si en memoria aún no está el documento fuente completo (ej. fallback de localStorage), recuperarlo desde IndexedDB y recalcular
    const maxMatLen = Math.max(0, ...(kit.sourceMaterials || []).map(m => m?.rawText?.length || 0));
    const hasFullSourceInRam =
      (kit.sourceText && kit.sourceText.length > 400) ||
      maxMatLen > 400 ||
      (kit.chunks && kit.chunks.length > 3);

    if (!hasFullSourceInRam) {
      authService
        .restoreUserKitsAsync(userId || null)
        .then(recovered => {
          if (ragModalRequestIdRef.current !== requestId) return;
          const fullKit = recovered.find(k => k.id === kit.id);
          if (!fullKit) return;
          const fullMatLen = Math.max(0, ...(fullKit.sourceMaterials || []).map(m => m?.rawText?.length || 0));
          const hasBetterSource =
            (fullKit.sourceText?.length || 0) > (kit.sourceText?.length || 0) ||
            fullMatLen > maxMatLen ||
            (fullKit.chunks?.length || 0) > (kit.chunks?.length || 0);
          if (hasBetterSource) {
            setModalChunk(buildModalPayload(fullKit));
          }
        })
        .catch(() => {});
    }
  };

  // ── Calibración Pedagógica & Preguntas Dirigidas (Steerable Smart Study) ─
  const [showConfigDrawer, setShowConfigDrawer] = useState(false);
  const [difficultyMode, setDifficultyMode] = useState<'auto' | 'easy' | 'medium' | 'hard'>(() => {
    const mode = savedSession?.difficultyMode;
    return mode === 'easy' || mode === 'medium' || mode === 'hard' || mode === 'auto' ? mode : 'auto';
  });
  const [selectedSectionIndices, setSelectedSectionIndices] = useState<number[]>(() => {
    return Array.isArray(savedSession?.selectedSectionIndices)
      ? savedSession.selectedSectionIndices.filter((n): n is number => typeof n === 'number' && n > 0)
      : [];
  });
  const [customDirections, setCustomDirections] = useState<string>(() => {
    return typeof savedSession?.customDirections === 'string' ? savedSession.customDirections.slice(0, 400) : '';
  });
  const kitMathProfile = useMemo(() => {
    const sample =
      kit.chunks && kit.chunks.length > 0
        ? kit.chunks
            .slice(0, 6)
            .map(c => c.text || '')
            .join('\n')
            .slice(0, 4500)
        : (kit.sourceText || '').slice(0, 4500);
    return detectMathDomain({
      title: kit.title,
      category: kit.category,
      targetTopic: kit.targetTopic,
      customDirections,
      sampleText: sample,
    });
  }, [kit.title, kit.category, kit.targetTopic, kit.chunks, kit.sourceText, customDirections]);
  const [activePracticeLevel, setActivePracticeLevel] = useState<1 | 2 | 3>(() => {
    const raw = (savedSession as any)?.activePracticeLevel || savedSession?.level || 1;
    return Math.min(3, Math.max(1, Number(raw) || 1)) as 1 | 2 | 3;
  });
  const [targetLevel, setTargetLevel] = useState<1 | 2 | 3>(() => activePracticeLevel);
  const [isGeneratingTargeted, setIsGeneratingTargeted] = useState(false);
  const [isPrefetching, setIsPrefetching] = useState(false);
  const [loadingReason, setLoadingReason] = useState<'initial' | 'settings' | 'fast-advance'>('initial');
  const [loaderProgress, setLoaderProgress] = useState(0);
  const [prefetchError, setPrefetchError] = useState<string | null>(null);
  const [quotaCooldownUntilMs, setQuotaCooldownUntilMs] = useState<number>(0);
  const [quotaRemainingMs, setQuotaRemainingMs] = useState<number>(0);
  const [isDailyQuotaExhausted, setIsDailyQuotaExhausted] = useState<boolean>(false);
  const [targetSuccessNotice, setTargetSuccessNotice] = useState('');
  const [targetErrorNotice, setTargetErrorNotice] = useState('');
  const socraticAiCountRef = useRef<number>(0);
  const lastSocraticAiAtRef = useRef<number>(0);

  // ── Filtros de Tipos de Pregunta (Tuerca) ──────────────────────────────
  const [typeFilters, setTypeFilters] = useState<SmartStudyTypeFilters>(() => {
    try {
      const saved = localStorage.getItem(`thea_study_type_filters_${kit.id}`);
      if (saved) {
        const parsed = JSON.parse(saved);
        const restored: SmartStudyTypeFilters = {
          multipleChoice: parsed.multipleChoice !== false,
          trueFalse: parsed.trueFalse !== false,
          practical: parsed.practical !== false,
          shortAnswer: parsed.shortAnswer === true,
        };
        if (restored.multipleChoice || restored.trueFalse || restored.practical || restored.shortAnswer) {
          return restored;
        }
      }
    } catch {}
    return { ...DEFAULT_SMART_STUDY_TYPE_FILTERS };
  });

  // ── Estado Borrador Estricto para el Panel «Calibración Pedagógica» ──
  // Nada cambia ni se guarda ni se genera hasta que el usuario pulse «Generar y Evaluar Ahora».
  const [draftDifficultyMode, setDraftDifficultyMode] = useState<'auto' | 'easy' | 'medium' | 'hard'>(difficultyMode);
  const [draftTargetLevel, setDraftTargetLevel] = useState<1 | 2 | 3>(targetLevel);
  const [draftSelectedSectionIndices, setDraftSelectedSectionIndices] = useState<number[]>(selectedSectionIndices);
  const [draftCustomDirections, setDraftCustomDirections] = useState<string>(customDirections);
  const [draftTypeFilters, setDraftTypeFilters] = useState<SmartStudyTypeFilters>(typeFilters);

  const hasDraftChanges = useMemo(
    () =>
      hasCalibrationDraftChanges(
        {
          difficultyMode,
          targetLevel,
          selectedSectionIndices,
          customDirections,
          typeFilters,
        },
        {
          difficultyMode: draftDifficultyMode,
          targetLevel: draftTargetLevel,
          selectedSectionIndices: draftSelectedSectionIndices,
          customDirections: draftCustomDirections,
          typeFilters: draftTypeFilters,
        }
      ),
    [
      difficultyMode,
      targetLevel,
      selectedSectionIndices,
      customDirections,
      typeFilters,
      draftDifficultyMode,
      draftTargetLevel,
      draftSelectedSectionIndices,
      draftCustomDirections,
      draftTypeFilters,
    ]
  );

  const draftMathProfile = useMemo(() => {
    const sample =
      kit.chunks && kit.chunks.length > 0
        ? kit.chunks
            .slice(0, 6)
            .map(c => c.text || '')
            .join('\n')
            .slice(0, 4500)
        : (kit.sourceText || '').slice(0, 4500);
    return detectMathDomain({
      title: kit.title,
      category: kit.category,
      targetTopic: kit.targetTopic,
      customDirections: draftCustomDirections,
      sampleText: sample,
    });
  }, [kit.title, kit.category, kit.targetTopic, kit.chunks, kit.sourceText, draftCustomDirections]);

  const openConfigDrawer = () => {
    const snapshot = createCalibrationDraft({
      difficultyMode,
      targetLevel,
      selectedSectionIndices,
      customDirections,
      typeFilters,
    });
    setDraftDifficultyMode(snapshot.difficultyMode);
    setDraftTargetLevel(snapshot.targetLevel);
    setDraftSelectedSectionIndices(snapshot.selectedSectionIndices);
    setDraftCustomDirections(snapshot.customDirections);
    setDraftTypeFilters(snapshot.typeFilters);
    setTargetErrorNotice('');
    setTargetSuccessNotice('');
    setShowConfigDrawer(true);
  };

  const closeConfigDrawer = () => {
    // Descarta silenciosamente el borrador: cero mutaciones, cero escrituras y cero llamadas IA
    setShowConfigDrawer(false);
  };

  const isCategoryAllowed = useCallback(
    (q: Question) => isQuestionAllowedByFilters(q, typeFilters),
    [typeFilters]
  );

  const toggleDraftTypeFilter = (key: keyof SmartStudyTypeFilters) => {
    setDraftTypeFilters(prev => toggleTypeFilterInDraft(prev, key));
  };

  // Referencia para barajado inteligente de categorías (evita rachas monótonas consecutivas)
  const recentCategoriesRef = useRef<(keyof SmartStudyTypeFilters)[]>([]);

  // Referencia para rotación activa de temas (evita preguntas repetidas del mismo tema en ráfagas - A2)
  const recentTopicsRef = useRef<string[]>([]);
  // Ventana deslizante de firmas conceptuales (subtema + tokens nucleares) para intercalado de alta fidelidad
  const recentSignaturesRef = useRef<QuestionSignature[]>([]);
  // Cola de reintroducción espaciada de preguntas falladas (Curva Ebbinghaus / Thea original: 4-5 de separación)
  const scheduledErrorReviewsRef = useRef<Array<{ question: Question; targetIndex: number }>>(
    Array.isArray(savedSession?.scheduledErrorReviews) ? savedSession.scheduledErrorReviews : []
  );
  // Referencia para amortiguador entre intervenciones socráticas (mínimo 3 preguntas normales entre intervenciones - A3)
  const lastSocraticTriggerIndexRef = useRef<number>(-999);
  // Referencia para amortiguador entre reapariciones de preguntas erróneas (mínimo 2-3 preguntas normales entre cada error que reaparece)
  const lastErrorReviewTriggerIndexRef = useRef<number>(
    typeof savedSession?.lastErrorReviewTriggerIndex === 'number' ? savedSession.lastErrorReviewTriggerIndex : -999
  );

  // ── Respuestas Abiertas Cortas (Short Answer) ──────────────────────────
  const [shortAnswerInput, setShortAnswerInput] = useState<string>(wasPreviouslyAnswered ? '' : (savedSession?.shortAnswerInput || ''));
  const [isEvaluatingShortAnswer, setIsEvaluatingShortAnswer] = useState<boolean>(false);
  const [shortAnswerEvalResult, setShortAnswerEvalResult] = useState<ShortAnswerEvaluation | null>(null);
  const [isManuallyOverridden, setIsManuallyOverridden] = useState<boolean>(false);

  // ── Feedback y Navegación de Explicación ─────────────────────────────────
  const [feedbackGiven, setFeedbackGiven] = useState<'up' | 'down' | null>(null);
  const explanationRef = useRef<HTMLDivElement>(null);

  // Candados de seguridad anti-doble clic y proteccion al avanzar preguntas
  const lastQuestionLoadTimeRef = useRef<number>(Date.now());
  const isAdvancingRef = useRef<boolean>(false);
  const [isAdvancing, setIsAdvancing] = useState<boolean>(false);

  // ── Acordeón de justificación única bajo demanda (Historial) para ahorrar recursos ───
  const [expandedHistoryItemId, setExpandedHistoryItemId] = useState<string | null>(null);

  const toggleHistoryJustification = (entryKey: string) => {
    setExpandedHistoryItemId(prev => (prev === entryKey ? null : entryKey));
  };

  useEffect(() => {
    if (activeTab !== 'history') {
      setExpandedHistoryItemId(null);
    }
  }, [activeTab]);

  // ── Tracking de Preguntas Respondidas y Vistas (para rotación dinámica y generación) ──
  const answeredQuestionIdsRef = useRef<Set<string>>((() => {
    const ids = new Set<string>();
    const sessionAnswered = (savedSession as any)?.answeredQuestionIds;
    if (Array.isArray(sessionAnswered)) {
      sessionAnswered.forEach((id: string) => {
        if (id) {
          ids.add(id);
          ids.add(normalizeQId(id));
        }
      });
    }
    const sessionResetAt = (savedSession as any)?.resetAt || 0;
    if (Array.isArray(savedSession?.history)) {
      savedSession.history.forEach((h: any) => {
        if (h?.questionId) {
          const hEpoch = typeof h.timestampEpoch === 'number' ? h.timestampEpoch : 0;
          if (sessionResetAt > 0 && hEpoch > 0 && hEpoch < sessionResetAt) return;
          if (sessionResetAt > 0 && hEpoch === 0 && Array.isArray(sessionAnswered) && sessionAnswered.length === 0) return;
          ids.add(h.questionId);
          ids.add(normalizeQId(h.questionId));
        }
      });
    }
    if (savedSession?.isAnswered) {
      const lastId = savedSession.currentQuestion?.id || savedSession.currentQuestionId;
      if (lastId) {
        ids.add(lastId);
        ids.add(normalizeQId(lastId));
      }
    }
    return ids;
  })());

  const isQuestionAnswered = useCallback((qId: string): boolean => {
    if (!qId) return false;
    return answeredQuestionIdsRef.current.has(qId) || answeredQuestionIdsRef.current.has(normalizeQId(qId));
  }, []);

  const markQuestionAsAnswered = useCallback((qId: string) => {
    if (!qId) return;
    answeredQuestionIdsRef.current.add(qId);
    answeredQuestionIdsRef.current.add(normalizeQId(qId));
  }, []);

  // Memoria de preguntas dominadas/acertadas: una pregunta respondida correctamente no debe repetirse en este nivel
  const correctlyAnsweredIdsRef = useRef<Set<string>>((() => {
    const ids = new Set<string>();
    const sessionResetAt = (savedSession as any)?.resetAt || 0;
    const sessionAnswered = (savedSession as any)?.answeredQuestionIds;
    if (savedSession?.history && Array.isArray(savedSession.history)) {
      for (const h of savedSession.history) {
        if (h && (h.isCorrect || h.correct) && h.questionId) {
          const hEpoch = typeof h.timestampEpoch === 'number' ? h.timestampEpoch : 0;
          if (sessionResetAt > 0 && hEpoch > 0 && hEpoch < sessionResetAt) continue;
          if (sessionResetAt > 0 && hEpoch === 0 && Array.isArray(sessionAnswered) && sessionAnswered.length === 0) continue;
          ids.add(h.questionId);
          ids.add(normalizeQId(h.questionId));
        }
      }
    }
    if (savedSession?.isAnswered && (savedSession as any)?.isCurrentCorrect) {
      const lastId = savedSession.currentQuestion?.id || savedSession.currentQuestionId;
      if (lastId) {
        ids.add(lastId);
        ids.add(normalizeQId(lastId));
      }
    }
    return ids;
  })());

  const markQuestionAsCorrect = useCallback((qId: string) => {
    if (!qId) return;
    correctlyAnsweredIdsRef.current.add(qId);
    correctlyAnsweredIdsRef.current.add(normalizeQId(qId));
  }, []);

  const isQuestionCorrectlyAnswered = useCallback((qId: string): boolean => {
    if (!qId) return false;
    return correctlyAnsweredIdsRef.current.has(qId) || correctlyAnsweredIdsRef.current.has(normalizeQId(qId));
  }, []);

  const completedSocraticIdsRef = useRef<Set<string>>(new Set());
  const seenQuestionIdsRef = useRef<Set<string>>(
    new Set([
      ...((savedSession as any)?.seenQuestionIds || []),
      ...(savedSession?.currentQuestionId ? [savedSession.currentQuestionId] : [])
    ])
  );
  const initialAntiRepeat = hydrateAntiRepeatStateFromHistory(
    savedSession?.history,
    (savedSession?.currentIndex || 0) + (wasPreviouslyAnswered ? 1 : 0),
    !wasPreviouslyAnswered ? (savedSession?.currentQuestion?.id || savedSession?.currentQuestionId) : undefined
  );
  // Anillo anti-bucle: guarda las últimas 8 preguntas realmente mostradas (ignora el loader)
  const recentShownRingRef = useRef<string[]>(initialAntiRepeat.lastShownIds);
  const recordQuestionShown = useCallback((qId?: string | null) => {
    if (!qId || qId === 'thea-placeholder-loading') return;
    const prev = recentShownRingRef.current.filter(id => id !== qId);
    prev.push(qId);
    recentShownRingRef.current = prev.slice(-8);
  }, []);
  // Mapa de último turno respondido/saltado por ID para garantizar enfriamiento >= 5 turnos en falladas
  const lastAnsweredTurnByIdRef = useRef<Map<string, number>>(initialAntiRepeat.lastAnsweredTurnById);
  // Refs declaradas aquí para evitar TDZ (ReferenceError) cuando `useState<Question>` llama a `resolveNextQuestion` en kits nuevos
  const isFirstMount = useRef(true);
  const lastQId = useRef<string>('');
  const currentQuestionRef = useRef<Question | null>(null);
  const prevKitIdForResetRef = useRef<string>(kit.id);

  // Referencias y helpers de persistencia inmediata e hidratación segura
  const latestSessionRef = useRef<any>(null);
  const autoSaveTimerRef = useRef<any>(null);
  const resetAtRef = useRef<number>((savedSession as any)?.resetAt || 0);
  const sessionTimestampRef = useRef<number>(savedSession?.lastUpdated || 0);
  const hasMountedSaveCycleRef = useRef(false);
  const hasPendingLocalChangeRef = useRef(false);
  const hasUnflushedDriveSyncRef = useRef(false);
  const lastSavedSignatureRef = useRef<string>('');
  const hasUserInteractedRef = useRef(false);
  const pendingIdbHydrationRef = useRef(!savedSession);
  const persistedActiveQIdRef = useRef<string | null | undefined>(undefined);
  const skipNextQuestionResetRef = useRef(false);

  const buildSessionSignature = useCallback((snap: {
    kitId: string;
    currentIndex: number;
    level: number;
    activePracticeLevel: number;
    currentQuestionId?: string;
    isAnswered: boolean;
    isCurrentCorrect: boolean | null;
    levelCorrectCount: number;
    questionsAnsweredTotal: number;
    errorQueueLength: number;
    isReinforcementMode: boolean;
    answeredCount: number;
    revealedCount: number;
    selectedOption: number | null;
    selectedMultiIndices: number[];
    matchingPairsMap: Record<string, string>;
    matchingChecked: boolean;
    placedChips: (string | null)[];
    dragDropChecked: boolean;
    shortAnswerInput: string;
    orderingOrder: number[];
    orderingChecked: boolean;
    difficultyMode: 'auto' | 'easy' | 'medium' | 'hard';
    selectedSectionIndices: number[];
    customDirections: string;
    activeTab: 'practice' | 'history';
    historyFilter: 'all' | 'correct' | 'incorrect' | 'skipped';
    historyLevelFilter: number | 'all';
    shuffleSeed: number;
  }) => {
    const multiSig = [...(snap.selectedMultiIndices || [])].sort((a, b) => a - b).join(',');
    const matchSig = snap.matchingPairsMap
      ? Object.keys(snap.matchingPairsMap).sort().map(k => `${k}:${snap.matchingPairsMap[k]}`).join(';')
      : '';
    const chipsSig = Array.isArray(snap.placedChips) ? snap.placedChips.map(c => c ?? '').join(',') : '';
    const orderSig = Array.isArray(snap.orderingOrder) ? snap.orderingOrder.join(',') : '';
    const secSig = Array.isArray(snap.selectedSectionIndices) ? [...snap.selectedSectionIndices].sort((a, b) => a - b).join(',') : '';
    return [
      snap.kitId,
      snap.currentIndex,
      snap.level,
      snap.activePracticeLevel,
      snap.currentQuestionId || '',
      snap.isAnswered ? '1' : '0',
      snap.isCurrentCorrect === null ? 'n' : String(snap.isCurrentCorrect),
      snap.levelCorrectCount,
      snap.questionsAnsweredTotal,
      snap.errorQueueLength,
      snap.isReinforcementMode ? '1' : '0',
      snap.answeredCount,
      snap.revealedCount,
      snap.selectedOption ?? 'n',
      multiSig,
      matchSig,
      snap.matchingChecked ? '1' : '0',
      chipsSig,
      snap.dragDropChecked ? '1' : '0',
      orderSig,
      snap.orderingChecked ? '1' : '0',
      snap.shortAnswerInput || '',
      snap.difficultyMode || 'auto',
      secSig,
      snap.customDirections || '',
      snap.activeTab,
      snap.historyFilter,
      String(snap.historyLevelFilter),
      snap.shuffleSeed,
    ].join('|');
  }, []);

  const persistSessionSnapshot = useCallback((
    overrides?: Record<string, any>,
    options?: { source?: 'local' | 'initial_pin' }
  ) => {
    if (!kit?.id || !latestSessionRef.current) return;
    const merged = overrides ? { ...latestSessionRef.current, ...overrides } : { ...latestSessionRef.current };
    const isPlaceholderQ = !merged.currentQuestionId || merged.currentQuestionId === 'thea-placeholder-loading';
    const hasCriticalStateOverride = Boolean(
      overrides && (
        'resetAt' in overrides ||
        'level' in overrides ||
        'levelCorrectCount' in overrides ||
        'levelCorrectCounts' in overrides ||
        'skippedQuestionIds' in overrides ||
        'errorQueue' in overrides ||
        'isReinforcementMode' in overrides ||
        'difficultyMode' in overrides
      )
    );
    if (isPlaceholderQ) {
      if (!hasCriticalStateOverride) return;
      const prevNonPlaceholder =
        latestSessionRef.current?.currentQuestionId &&
        latestSessionRef.current.currentQuestionId !== 'thea-placeholder-loading'
          ? latestSessionRef.current.currentQuestionId
          : undefined;
      merged.currentQuestionId = 'resetAt' in (overrides || {}) ? undefined : prevNonPlaceholder;
      if (merged.currentQuestion?.id === 'thea-placeholder-loading') {
        merged.currentQuestion = undefined;
      }
    }

    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }

    const source = options?.source || 'local';
    const savedAt = typeof overrides?.lastUpdated === 'number' ? overrides.lastUpdated : Date.now();
    merged.lastUpdated = savedAt;
    sessionTimestampRef.current = savedAt;
    latestSessionRef.current = merged;
    hasPendingLocalChangeRef.current = false;
    if (source !== 'initial_pin') {
      hasUnflushedDriveSyncRef.current = true;
    }
    persistedActiveQIdRef.current = merged.currentQuestionId;

    lastSavedSignatureRef.current = buildSessionSignature({
      kitId: kit.id,
      currentIndex: merged.currentIndex ?? 0,
      level: merged.level ?? 1,
      activePracticeLevel: merged.activePracticeLevel ?? merged.level ?? 1,
      currentQuestionId: merged.currentQuestionId,
      isAnswered: Boolean(merged.isAnswered),
      isCurrentCorrect: merged.isCurrentCorrect ?? null,
      levelCorrectCount: merged.levelCorrectCount ?? 0,
      questionsAnsweredTotal: merged.questionsAnsweredTotal ?? 0,
      errorQueueLength: Array.isArray(merged.errorQueue) ? merged.errorQueue.length : 0,
      isReinforcementMode: Boolean(merged.isReinforcementMode),
      answeredCount: answeredQuestionIdsRef.current.size,
      revealedCount: Array.isArray(merged.revealedQuestionIds) ? merged.revealedQuestionIds.length : revealedQuestionIds.length,
      selectedOption: merged.selectedOption ?? null,
      selectedMultiIndices: merged.selectedMultiIndices || [],
      matchingPairsMap: merged.matchingPairsMap || {},
      matchingChecked: Boolean(merged.matchingChecked),
      placedChips: merged.placedChips || [],
      dragDropChecked: Boolean(merged.dragDropChecked),
      orderingOrder: merged.orderingOrder || [],
      orderingChecked: Boolean(merged.orderingChecked),
      shortAnswerInput: merged.shortAnswerInput || '',
      difficultyMode: merged.difficultyMode || 'auto',
      selectedSectionIndices: merged.selectedSectionIndices || [],
      customDirections: merged.customDirections || '',
      activeTab: merged.activeTab || 'practice',
      historyFilter: merged.historyFilter || 'all',
      historyLevelFilter: merged.historyLevelFilter ?? 'all',
      shuffleSeed: merged.shuffleSeed || 1,
    });

    authService.saveSmartStudySession(userId || null, kit.id, merged, { source });
  }, [kit?.id, userId, buildSessionSignature, revealedQuestionIds.length]);

  const handleSelectDraftDifficulty = (selectedLvl: 1 | 2 | 3) => {
    // Solo edita el borrador del panel; no toca la sesión activa hasta pulsar "Generar y Evaluar Ahora".
    setDraftTargetLevel(selectedLvl);
    setDraftDifficultyMode(selectedLvl === 1 ? 'easy' : selectedLvl === 2 ? 'medium' : 'hard');
    setTargetErrorNotice('');
    setTargetSuccessNotice('');
  };

  const handleSelectDraftDifficultyMode = (mode: 'auto' | 'easy' | 'medium' | 'hard') => {
    setDraftDifficultyMode(mode);
    if (mode === 'easy') setDraftTargetLevel(1);
    else if (mode === 'medium') setDraftTargetLevel(2);
    else if (mode === 'hard') setDraftTargetLevel(3);
    else setDraftTargetLevel(Math.min(3, Math.max(1, level)) as 1 | 2 | 3);
    setTargetErrorNotice('');
    setTargetSuccessNotice('');
  };

  const toggleDraftSectionFocus = (sectionIdx: number) => {
    setDraftSelectedSectionIndices(prev =>
      prev.includes(sectionIdx)
        ? prev.filter(idx => idx !== sectionIdx)
        : [...prev, sectionIdx].sort((a, b) => a - b)
    );
  };

  const toggleSectionFocus = (sectionIdx: number) => {
    setSelectedSectionIndices(prev =>
      prev.includes(sectionIdx)
        ? prev.filter(idx => idx !== sectionIdx)
        : [...prev, sectionIdx].sort((a, b) => a - b)
    );
  };

  const handleGenerateTargetedQuestions = async () => {
    if (isGeneratingTargeted) return;
    setTargetErrorNotice('');
    setTargetSuccessNotice('');

    // Confirmar atómicamente el borrador del panel al pulsar "Generar y Evaluar Ahora"
    const nextDifficultyMode = draftDifficultyMode;
    const nextTargetLevel = draftTargetLevel;
    const nextSelectedSectionIndices = [...draftSelectedSectionIndices];
    const nextCustomDirections = draftCustomDirections;
    const nextTypeFilters: SmartStudyTypeFilters = { ...draftTypeFilters };

    setDifficultyMode(nextDifficultyMode);
    setTargetLevel(nextTargetLevel);
    setSelectedSectionIndices(nextSelectedSectionIndices);
    setCustomDirections(nextCustomDirections);
    setTypeFilters(nextTypeFilters);
    typeFiltersRef.current = nextTypeFilters;
    try {
      safeLocalStorageSetItem(`thea_study_type_filters_${kit.id}`, JSON.stringify(nextTypeFilters));
    } catch {}

    // Cierre inmediato del panel lateral conforme a la solicitud del usuario
    setShowConfigDrawer(false);

    const effectiveModeDiff = resolveAdaptiveDifficultyForMode(
      nextDifficultyMode,
      nextDifficultyMode === 'auto' ? level : nextTargetLevel,
      socraticProfile.activeComplexityLevel
    );
    const effectiveCalibratedLevel: 1 | 2 | 3 =
      effectiveModeDiff === 'easy' ? 1 : effectiveModeDiff === 'medium' ? 2 : 3;
    const targetDiff: 'easy' | 'medium' | 'hard' = effectiveModeDiff;
    const hasCustomDirections = Boolean(nextCustomDirections.trim());

    // Cambio instantáneo (0ms) cuando ya existen preguntas frescas del nivel y secciones elegidas
    const existingCompliant = compliantKitQuestionsRef.current;
    const matchingFreshPool = existingCompliant.filter(q => {
      if ((q.difficulty || 'easy') !== targetDiff) return false;
      if (!isQuestionAllowedByFilters(q, nextTypeFilters)) return false;
      if (isQuestionAnswered(q.id) || isQuestionCorrectlyAnswered(q.id) || skippedQuestionIdsRef.current.has(q.id)) {
        return false;
      }
      if (nextSelectedSectionIndices.length > 0 && !nextSelectedSectionIndices.includes(getQuestionSectionIndex(q))) {
        return false;
      }
      return true;
    });

    if (!hasCustomDirections && matchingFreshPool.length >= 2) {
      const scoredFresh = [...matchingFreshPool].sort((a, b) => {
        const penA = calculateInterleavingPenalty(
          a,
          extractQuestionStemTokens(a, kit.title),
          extractQuestionSemanticTokens(a, kit.title),
          deriveGranularSubtopic(a, kit.title),
          recentSignaturesRef.current,
          5,
          {
            sourceChunkId: a.sourceChunkId,
            sectionIndex: getQuestionSectionIndex(a),
            pageOrSlide: a.sourcePageOrSlide,
          }
        );
        const penB = calculateInterleavingPenalty(
          b,
          extractQuestionStemTokens(b, kit.title),
          extractQuestionSemanticTokens(b, kit.title),
          deriveGranularSubtopic(b, kit.title),
          recentSignaturesRef.current,
          5,
          {
            sourceChunkId: b.sourceChunkId,
            sectionIndex: getQuestionSectionIndex(b),
            pageOrSlide: b.sourcePageOrSlide,
          }
        );
        return penA - penB;
      });
      const instantQ = sanitizeQuestionStructure(
        scoredFresh.find(q => q.id !== currentQuestion?.id && !seenQuestionIdsRef.current.has(q.id)) ||
          scoredFresh.find(q => q.id !== currentQuestion?.id) ||
          scoredFresh[0],
        kit.questions
      );

      setActivePracticeLevel(effectiveCalibratedLevel);
      setCurrentIndex(0);
      setIsReinforcementMode(false);
      resetQuestionAnswerState(instantQ);
      if (instantQ.type === 'ordering' && instantQ.orderingItems && instantQ.orderingItems.length >= 3) {
        setOrderingOrder(createDeterministicDerangedOrder(instantQ.orderingItems, instantQ.id));
      }
      questionStartTimeRef.current = Date.now();
      hasUserInteractedRef.current = true;
      setCurrentQuestion(instantQ);
      lastQId.current = instantQ.id;
      seenQuestionIdsRef.current.add(instantQ.id);
      recordQuestionShown(instantQ.id);
      recentSignaturesRef.current = [
        ...recentSignaturesRef.current.slice(-12),
        {
          id: instantQ.id,
          topic: instantQ.topic || 'General',
          subtopic: deriveGranularSubtopic(instantQ, kit.title),
          stemTokens: extractQuestionStemTokens(instantQ, kit.title),
          allTokens: extractQuestionSemanticTokens(instantQ, kit.title),
          sourceChunkId: instantQ.sourceChunkId,
          sectionIndex: getQuestionSectionIndex(instantQ),
          pageOrSlide: instantQ.sourcePageOrSlide,
        },
      ];

      persistSessionSnapshot({
        currentIndex: 0,
        level,
        activePracticeLevel: effectiveCalibratedLevel,
        targetTopic: undefined,
        difficultyMode: nextDifficultyMode,
        selectedSectionIndices: nextSelectedSectionIndices,
        customDirections: undefined,
        currentQuestionId: instantQ.id,
        currentQuestion: instantQ,
        levelCorrectCount: currentLevelCorrect,
        levelCorrectCounts,
        errorQueue: [],
        isReinforcementMode: false,
        selectedOption: null,
        selectedMultiIndices: [],
        matchingPairsMap: {},
        matchingChecked: false,
        placedChips: [],
        dragDropChecked: false,
        orderingOrder:
          instantQ.type === 'ordering' && instantQ.orderingItems && instantQ.orderingItems.length >= 3
            ? createDeterministicDerangedOrder(instantQ.orderingItems, instantQ.id)
            : [],
        orderingChecked: false,
        isAnswered: false,
        isCurrentCorrect: null,
        shortAnswerInput: '',
        activeTab,
        history: history.slice(0, 50),
        historyFilter,
        historyLevelFilter,
        questionsAnsweredTotal,
        totalErrorsReinforced,
        socraticProfile,
        revealedQuestionIds,
        answeredQuestionIds: Array.from(answeredQuestionIdsRef.current),
        seenQuestionIds: Array.from(seenQuestionIdsRef.current),
        skippedQuestionIds: Array.from(skippedQuestionIdsRef.current),
        shuffleSeed,
      });

      // Aun en cambio instantáneo (0ms), seguir generando un nuevo bloque en segundo plano
      prefetchRequestGenRef.current += 1;
      prefetchAbortRef.current?.abort();
      prefetchAbortRef.current = null;
      inFlightPrefetchPromiseRef.current = null;
      isAutoGeneratingRef.current = false;
      if (prefetchRetryTimerRef.current !== null) {
        clearTimeout(prefetchRetryTimerRef.current);
        prefetchRetryTimerRef.current = null;
      }
      void checkAndPrefetchQuestions(effectiveCalibratedLevel, 0, {
        isManualAction: false,
        bypassSpacing: true,
        bypassBuffer: true,
        overrides: {
          difficultyMode: nextDifficultyMode,
          selectedSectionIndices: nextSelectedSectionIndices,
          typeFilters: nextTypeFilters,
          customDirections: nextCustomDirections,
        },
      });
      return;
    }

    // Invalidar cualquier prefetch o temporizador de fondo en vuelo para que no compita con la calibración manual
    prefetchRequestGenRef.current += 1;
    prefetchAbortRef.current?.abort();
    prefetchAbortRef.current = null;
    if (prefetchRetryTimerRef.current !== null) {
      clearTimeout(prefetchRetryTimerRef.current);
      prefetchRetryTimerRef.current = null;
    }
    targetedAbortRef.current?.abort();
    const targetedController = new AbortController();
    targetedAbortRef.current = targetedController;
    setLoadingReason('settings');
    setPrefetchError(null);
    setIsGeneratingTargeted(true);

    try {
      const requestKitId = kit.id;
      const existingTopics = Array.from(
        new Set(
          existingCompliant
            .map(q => q.topic || deriveGranularSubtopic(q, kit.title))
            .filter(Boolean)
        )
      );
      const existingStems = existingCompliant
        .slice(-24)
        .map(q => q.question)
        .filter(Boolean);
      const coveredChunkIds = Array.from(
        new Set(
          existingCompliant
            .filter(q => (q.difficulty || 'easy') === targetDiff)
            .map(q => q.sourceChunkId)
            .filter((id): id is string => Boolean(id))
        )
      );

      const focusedChunks =
        nextSelectedSectionIndices.length > 0
          ? documentSections
              .filter(s => nextSelectedSectionIndices.includes(s.index))
              .flatMap(s => s.chunks)
          : kit.chunks;
      const targetChunksPool = focusedChunks && focusedChunks.length > 0 ? focusedChunks : kit.chunks;
      const eligibleAcademicChunkIds = (targetChunksPool || [])
        .filter(c => c?.id && !isNonAcademicBoilerplateChunk(c))
        .map(c => c.id);
      const focusedSourceText =
        nextSelectedSectionIndices.length > 0
          ? documentSections
              .filter(s => nextSelectedSectionIndices.includes(s.index))
              .map(s => s.text)
              .join('\n\n')
          : '';

      // Primera oleada rápida (8 preguntas en ~3-4s bajo techo de 8,000 TPM de Groq) + precarga silenciosa continua detrás
      const switchBatchSize = 8;
      let rawTargeted = await generateTargetedPedagogicalQuestions(
        focusedSourceText || kit.sourceText || kit.description,
        '',
        effectiveCalibratedLevel,
        switchBatchSize,
        targetChunksPool,
        existingTopics,
        {
          kitTitle: kit.title,
          kitCategory: kit.category,
          allowShortAnswer: nextTypeFilters.shortAnswer,
          allowMultipleChoice: nextTypeFilters.multipleChoice,
          allowTrueFalse: nextTypeFilters.trueFalse,
          allowPractical: nextTypeFilters.practical,
          customDirections: nextCustomDirections.trim() || undefined,
          existingStems,
          existingQuestions: existingCompliant,
          variationSeed: prefetchVariationSeedRef.current,
          coveredChunkIds,
          enableSemanticAudit: true,
          signal: targetedController.signal,
        }
      );

      if (kitRef.current.id !== requestKitId || targetedController.signal.aborted) return;

      let generated = filterQuestionsByTypeFilters(rawTargeted, nextTypeFilters);
      if (
        generated.length === 0 &&
        !targetedController.signal.aborted &&
        !getGroqQuotaGateStatus(false).allInCooldown
      ) {
        rawTargeted = await generateTargetedPedagogicalQuestions(
          focusedSourceText || kit.sourceText || kit.description,
          '',
          effectiveCalibratedLevel,
          4,
          targetChunksPool,
          existingTopics.slice(-8),
          {
            kitTitle: kit.title,
            kitCategory: kit.category,
            allowShortAnswer: nextTypeFilters.shortAnswer,
            allowMultipleChoice: nextTypeFilters.multipleChoice,
            allowTrueFalse: nextTypeFilters.trueFalse,
            allowPractical: nextTypeFilters.practical,
            customDirections: nextCustomDirections.trim() || undefined,
            existingStems: existingStems.slice(-8),
            existingQuestions: existingCompliant,
            variationSeed: prefetchVariationSeedRef.current + 1,
            coveredChunkIds,
            enableSemanticAudit: false,
            signal: targetedController.signal,
          }
        ).catch(() => []);
        if (kitRef.current.id !== requestKitId || targetedController.signal.aborted) return;
        generated = filterQuestionsByTypeFilters(rawTargeted, nextTypeFilters);
      }
      const latestKit = kitRef.current;
      const latestCompliant = compliantKitQuestionsRef.current;
      if (generated.length > 0 && (latestKit.chunks?.length || latestKit.assets?.length)) {
        for (const q of generated) {
          attachQuestionRagMetadata(q, latestKit.chunks || [], latestKit.assets || []);
        }
      }

      if (generated && generated.length > 0) {
        // Fusión NO destructiva al cambiar dificultad/secciones; solo reemplaza pendientes cuando hay instrucciones personalizadas
        let updatedQuestions: Question[];
        let newCandidatesToShow: Question[];
        if (hasCustomDirections) {
          updatedQuestions = mergeRecalibratedLevelQuestions(
            latestCompliant,
            generated,
            targetDiff,
            isQuestionCorrectlyAnswered
          );
          const preservedIds = new Set(latestCompliant.map(q => q.id));
          newCandidatesToShow = updatedQuestions.filter(q => !preservedIds.has(q.id));
          if (newCandidatesToShow.length === 0) {
            newCandidatesToShow = generated;
          }
        } else {
          // Deduplicación semántica global + tope intra-lote por dificultad activa (jamás descartar preguntas de Nivel 2/3 por chunks usados en Nivel 1)
          const freshUnique = mergeFreshGeneratedQuestions(generated, latestCompliant, {
            kitTitle: latestKit.title,
            targetDifficulty: targetDiff,
            eligibleAcademicChunkIds,
            desiredBatchSize: switchBatchSize,
          });
          if (freshUnique.length === 0) {
            setTargetErrorNotice('No llegaron preguntas nuevas distintas para esta configuración. Puedes reintentar o continuar con tu sesión actual.');
            return;
          }
          const interleavedFresh = interleaveQuestionsBySectionAndChunk(
            freshUnique,
            (q) => q.sourceChunkId || q.sourcePageOrSlide || q.topic || 'general',
            { randomizeBucketOrder: true }
          );
          newCandidatesToShow = interleavedFresh;
          updatedQuestions = [...latestCompliant, ...interleavedFresh];
        }

        // Se adopta la dificultad seleccionada para la práctica sin borrar historial visto ni respondido
        setActivePracticeLevel(effectiveCalibratedLevel);
        setCurrentIndex(0);
        setIsReinforcementMode(false);
        setSelectedOption(null);
        setSelectedMultiIndices([]);
        setActiveMatchingTerm(null);
        setMatchingPairsMap({});
        setMatchingChecked(false);
        setPlacedChips([]);
        setDragDropChecked(false);
        setOrderingOrder([]);
        setOrderingChecked(false);
        setCurrentAnswerStatus(null);
        setCurrentAnswerScore(null);
        setShortAnswerInput('');
        setShortAnswerEvalResult(null);
        setIsManuallyOverridden(false);
        setIsAnswered(false);
        setIsCurrentCorrect(null);
        setFeedbackGiven(null);

        const firstTargetedQ = sanitizeQuestionStructure(newCandidatesToShow[0], latestKit.questions);
        if (firstTargetedQ.type === 'ordering' && firstTargetedQ.orderingItems && firstTargetedQ.orderingItems.length >= 3) {
          setOrderingOrder(createDeterministicDerangedOrder(firstTargetedQ.orderingItems, firstTargetedQ.id));
        }
        questionStartTimeRef.current = Date.now();
        hasUserInteractedRef.current = true;
        setCurrentQuestion(firstTargetedQ);
        lastQId.current = firstTargetedQ.id;

        seenQuestionIdsRef.current.add(firstTargetedQ.id);
        recordQuestionShown(firstTargetedQ.id);
        recentSignaturesRef.current = [
          ...recentSignaturesRef.current.slice(-12),
          {
            id: firstTargetedQ.id,
            topic: firstTargetedQ.topic || 'General',
            subtopic: deriveGranularSubtopic(firstTargetedQ, latestKit.title),
            stemTokens: extractQuestionStemTokens(firstTargetedQ, latestKit.title),
            allTokens: extractQuestionSemanticTokens(firstTargetedQ, latestKit.title),
            sourceChunkId: firstTargetedQ.sourceChunkId,
            sectionIndex: getQuestionSectionIndex(firstTargetedQ),
            pageOrSlide: firstTargetedQ.sourcePageOrSlide,
          },
        ];

        try {
          localStorage.removeItem(`thea_study_target_topic_${latestKit.id}`);
        } catch {}

        if (onUpdateKit) {
          startTransition(() => {
            onUpdateKit({
              ...latestKit,
              targetTopic: undefined,
              questions: updatedQuestions,
            });
          });
        }

        persistSessionSnapshot({
          currentIndex: 0,
          level,
          activePracticeLevel: effectiveCalibratedLevel,
          targetTopic: undefined,
          difficultyMode: nextDifficultyMode,
          selectedSectionIndices: nextSelectedSectionIndices,
          customDirections: nextCustomDirections.trim() || undefined,
          currentQuestionId: firstTargetedQ.id,
          currentQuestion: firstTargetedQ,
          levelCorrectCount: currentLevelCorrect,
          levelCorrectCounts,
          errorQueue: [],
          isReinforcementMode: false,
          selectedOption: null,
          selectedMultiIndices: [],
          matchingPairsMap: {},
          matchingChecked: false,
          placedChips: [],
          dragDropChecked: false,
          orderingOrder:
            firstTargetedQ.type === 'ordering' && firstTargetedQ.orderingItems && firstTargetedQ.orderingItems.length >= 3
              ? createDeterministicDerangedOrder(firstTargetedQ.orderingItems, firstTargetedQ.id)
              : [],
          orderingChecked: false,
          isAnswered: false,
          isCurrentCorrect: null,
          shortAnswerInput: '',
          activeTab,
          history: history.slice(0, 50),
          historyFilter,
          historyLevelFilter,
          questionsAnsweredTotal,
          totalErrorsReinforced,
          socraticProfile,
          revealedQuestionIds,
          answeredQuestionIds: Array.from(answeredQuestionIdsRef.current),
          seenQuestionIds: Array.from(seenQuestionIdsRef.current),
          skippedQuestionIds: Array.from(skippedQuestionIdsRef.current),
          shuffleSeed,
        });

        lastPrefetchAttemptAtRef.current = Date.now();
        lastAttemptFailedWith429Ref.current = false;
        setQuotaCooldownUntilMs(0);
        setIsDailyQuotaExhausted(false);
        setTargetSuccessNotice(
          `Se generaron ${newCandidatesToShow.length} preguntas de Nivel ${effectiveCalibratedLevel} listas para responder.`
        );

        // Si el lote llegó con <= 5 preguntas en la configuración activa, precalentar de inmediato el siguiente bloque en segundo plano
        const unseenAfterTargeted = countEligibleUnseenQuestions({
          questions: updatedQuestions,
          targetDifficulty: targetDiff,
          typeFilters: nextTypeFilters,
          selectedSectionIndices: nextSelectedSectionIndices,
          getQuestionSectionIndex,
          isAnswered: isQuestionAnswered,
          isCorrectlyAnswered: isQuestionCorrectlyAnswered,
          isSkipped: (id) => skippedQuestionIdsRef.current.has(id),
        });
        if (unseenAfterTargeted <= 7 && !getGroqQuotaGateStatus(false).allInCooldown) {
          if (prefetchRetryTimerRef.current !== null) {
            clearTimeout(prefetchRetryTimerRef.current);
          }
          const capturedOverrides = {
            difficultyMode: nextDifficultyMode,
            selectedSectionIndices: [...nextSelectedSectionIndices],
            typeFilters: { ...nextTypeFilters },
            customDirections: nextCustomDirections,
          };
          prefetchRetryTimerRef.current = setTimeout(() => {
            prefetchRetryTimerRef.current = null;
            void checkAndPrefetchQuestionsRef.current(effectiveCalibratedLevel, 0, {
              isManualAction: false,
              bypassSpacing: true,
              overrides: capturedOverrides,
            });
          }, 1500);
        }

        setTimeout(() => {
          setTargetSuccessNotice('');
        }, 3000);
      } else {
        const postGate = getGroqQuotaGateStatus(false);
        if (postGate.allInCooldown && postGate.cooldownUntilMs > Date.now()) {
          lastAttemptFailedWith429Ref.current = true;
          setQuotaCooldownUntilMs(postGate.cooldownUntilMs);
          setIsDailyQuotaExhausted(postGate.isDailyQuotaExhausted);
          setTargetErrorNotice('La API de IA está en pausa temporal por cuota.');
        } else {
          setTargetErrorNotice('No se pudieron generar preguntas para este tema. Intenta con otro término.');
        }
      }
    } catch (e: unknown) {
      if ((e as { name?: string })?.name === 'AbortError' || targetedController.signal.aborted) {
        return;
      }
      const msg = e instanceof Error ? e.message : 'Error al generar preguntas calibradas.';
      const is429 = /429|tasa|cuota|rate\s*limit|tokens?\s*per|TPD|TPM|RPD|RPM|quota/i.test(msg);
      if (is429) {
        lastAttemptFailedWith429Ref.current = true;
        const gate = getGroqQuotaGateStatus(false);
        const waitUntil = gate.cooldownUntilMs > Date.now()
          ? gate.cooldownUntilMs
          : Date.now() + parseGroqCooldownDurationMs(msg, 429);
        setQuotaCooldownUntilMs(waitUntil);
        setIsDailyQuotaExhausted(
          gate.isDailyQuotaExhausted || /TPD|tokens per day|requests per day|RPD|daily/i.test(msg)
        );
      }
      setTargetErrorNotice(msg);
    } finally {
      setIsGeneratingTargeted(false);
    }
  };

  // ── Generación Continua de Preguntas IA (Prefetching predictivo estilo Thea con semáforo single-flight) ──
  const isAutoGeneratingRef = useRef(false);
  const inFlightPrefetchPromiseRef = useRef<Promise<any> | null>(null);
  const questionTransitionAbortRef = useRef<AbortController | null>(null);
  const pendingAdvanceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPrefetchAttemptAtRef = useRef<number>(0);
  const prefetchStartedAtRef = useRef<number>(0);
  const prefetchVariationSeedRef = useRef<number>(0);
  const lastAttemptFailedWith429Ref = useRef<boolean>(false);
  const autoBlocksGeneratedThisSessionRef = useRef<number>(0);
  const prefetchRequestGenRef = useRef<number>(0);
  const recentPrefetchedSectionsRef = useRef<number[]>([]);
  const typeFiltersRef = useRef<SmartStudyTypeFilters>(typeFilters);
  typeFiltersRef.current = typeFilters;
  const checkAndPrefetchQuestionsRef = useRef<
    (
      activeLevel: 1 | 2 | 3,
      activeIndex: number,
      optionsOrForceLookahead?:
        | boolean
        | {
            forceLookahead?: boolean;
            isManualAction?: boolean;
            bypassSpacing?: boolean;
            bypassBuffer?: boolean;
            overrides?: {
              difficultyMode?: 'auto' | 'easy' | 'medium' | 'hard';
              selectedSectionIndices?: number[];
              typeFilters?: SmartStudyTypeFilters;
              customDirections?: string;
            };
          }
    ) => Promise<void>
  >(async () => {});

  const prefetchAbortRef = useRef<AbortController | null>(null);
  const targetedAbortRef = useRef<AbortController | null>(null);
  const prefetchRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const readAloudReqIdRef = useRef<number>(0);

  // Reiniciar contadores de sesión al cambiar de kit (sincronizando enfriamiento global de Groq si aplica)
  useEffect(() => {
    prefetchAbortRef.current?.abort();
    prefetchAbortRef.current = null;
    targetedAbortRef.current?.abort();
    targetedAbortRef.current = null;
    if (prefetchRetryTimerRef.current !== null) {
      clearTimeout(prefetchRetryTimerRef.current);
      prefetchRetryTimerRef.current = null;
    }
    autoBlocksGeneratedThisSessionRef.current = 0;
    lastPrefetchAttemptAtRef.current = 0;
    prefetchStartedAtRef.current = 0;
    prefetchVariationSeedRef.current = 0;
    lastAttemptFailedWith429Ref.current = false;
    if (prevKitIdForResetRef.current !== kit.id) {
      prevKitIdForResetRef.current = kit.id;
      recentShownRingRef.current = [];
      lastAnsweredTurnByIdRef.current.clear();
    }
    socraticAiCountRef.current = 0;
    lastSocraticAiAtRef.current = 0;
    prefetchRequestGenRef.current += 1;
    setPrefetchError(null);
    setLoadingReason('initial');
    const gate = getGroqQuotaGateStatus(false);
    if (gate.allInCooldown && gate.cooldownUntilMs > Date.now()) {
      setQuotaCooldownUntilMs(gate.cooldownUntilMs);
      setIsDailyQuotaExhausted(gate.isDailyQuotaExhausted);
    } else {
      setQuotaCooldownUntilMs(0);
      setIsDailyQuotaExhausted(false);
    }
    return () => {
      prefetchAbortRef.current?.abort();
      prefetchAbortRef.current = null;
      targetedAbortRef.current?.abort();
      targetedAbortRef.current = null;
      if (prefetchRetryTimerRef.current !== null) {
        clearTimeout(prefetchRetryTimerRef.current);
        prefetchRetryTimerRef.current = null;
      }
    };
  }, [kit.id]);

  // AbortController para cancelar audio/micro-tareas obsoletas al cambiar pregunta o dificultad
  useEffect(() => {
    const controller = new AbortController();
    questionTransitionAbortRef.current?.abort();
    questionTransitionAbortRef.current = controller;
    return () => {
      controller.abort();
      if (pendingAdvanceTimerRef.current !== null) {
        clearTimeout(pendingAdvanceTimerRef.current);
        pendingAdvanceTimerRef.current = null;
      }
    };
  }, [currentIndex, activePracticeLevel]);

  const rawDocumentSections = React.useMemo(
    () => partitionDocumentIntoSections(kit.chunks, kit.sourceText || kit.description),
    [kit.id, kit.chunks, kit.sourceText, kit.description]
  );

  const documentSections = React.useMemo(
    () =>
      rawDocumentSections.map(sec => {
        const rawAiTitle = kit.sectionTitles?.[sec.index];
        const cleanAiTitle = cleanSectionTitleLabel(rawAiTitle);
        if (cleanAiTitle.length >= 3 && !isNoisyOrGenericSectionTitle(cleanAiTitle)) {
          return { ...sec, title: cleanAiTitle };
        }
        const cleanFallback = cleanSectionTitleLabel(sec.title);
        return cleanFallback.length >= 3 ? { ...sec, title: cleanFallback } : sec;
      }),
    [rawDocumentSections, kit.sectionTitles]
  );

  const sectionTitleAttemptsRef = useRef<Map<string, { lastAt: number; count: number }>>(new Map());
  useEffect(() => {
    if (!kit?.id || !onUpdateKit || rawDocumentSections.length <= 1) return;
    const allTitlesExist = rawDocumentSections.every(
      sec => typeof kit.sectionTitles?.[sec.index] === 'string' && kit.sectionTitles[sec.index].trim().length > 0
    );
    if (allTitlesExist || !hasDuplicateOrGenericSectionTitles(rawDocumentSections, kit.sectionTitles)) return;
    if (getGroqQuotaGateStatus(false).allInCooldown) return;
    const now = Date.now();
    const record = sectionTitleAttemptsRef.current.get(kit.id) || { lastAt: 0, count: 0 };
    if (record.count >= 2 || now - record.lastAt < 25000) return;
    let cancelled = false;
    const runTitles = () => {
      if (cancelled) return;
      if (getGroqQuotaGateStatus(false).allInCooldown) return;
      sectionTitleAttemptsRef.current.set(kit.id, { lastAt: Date.now(), count: record.count + 1 });
      void generateSectionTitlesWithAI(rawDocumentSections, kit.title)
        .then(titles => {
          if (cancelled || !titles || Object.keys(titles).length === 0) return;
          onUpdateKit({
            ...kit,
            sectionTitles: {
              ...(kit.sectionTitles || {}),
              ...titles,
            },
          });
        })
        .catch(() => {});
    };
    const kitAgeMs = kit.createdAt ? Math.max(0, now - kit.createdAt) : Infinity;
    if (kitAgeMs < 12000) {
      const delayMs = 12000 - kitAgeMs;
      const timer = setTimeout(runTitles, delayMs);
      return () => {
        cancelled = true;
        clearTimeout(timer);
      };
    }
    runTitles();
    return () => {
      cancelled = true;
    };
  }, [kit?.id, kit?.title, kit?.sectionTitles, kit?.createdAt, rawDocumentSections, onUpdateKit]);

  const getQuestionSectionIndex = useCallback((q: Question): number => {
    for (const s of documentSections) {
      if (q.sourceChunkId && s.chunks.some(c => c.id === q.sourceChunkId)) return s.index;
      if (typeof q.sourcePageOrSlide === 'number' && typeof s.startPage === 'number' && typeof s.endPage === 'number') {
        if (q.sourcePageOrSlide >= s.startPage && q.sourcePageOrSlide <= s.endPage) return s.index;
      }
      if (q.topic && s.title && isSameOrRelatedTopic(q.topic, s.title)) return s.index;
    }
    return 0;
  }, [documentSections]);

  // Helper para identificar preguntas de detección de concepto falso, afirmación falsa o impostor
  const isFalseConceptQuestion = useCallback((q?: Question | null): boolean => {
    if (!q?.question) return false;
    return /\b(falsa|falso|falsas|incorrecta|incorrecto|incorrectas|equivocado|equivocada|equivocados|excepto|no corresponde|no pertenecen|no pertenece)\b/i.test(q.question);
  }, []);

  // Memoizar la lista conforme una sola vez por referencia de kit.questions para evitar revalidaciones redundantes
  const compliantKitQuestions = useMemo(
    () => filterCompliantQuestions(kit.questions || []),
    [kit.questions]
  );

  // Refs siempre actualizadas para mezclar bloques progresivos en segundo plano sin pisar progreso concurrente
  const kitRef = useRef(kit);
  kitRef.current = kit;
  const compliantKitQuestionsRef = useRef(compliantKitQuestions);
  compliantKitQuestionsRef.current = compliantKitQuestions;

  const checkAndPrefetchQuestions = useCallback(async (
    activeLevel: 1 | 2 | 3,
    _activeIndex: number,
    optionsOrForceLookahead?:
      | boolean
      | {
          forceLookahead?: boolean;
          isManualAction?: boolean;
          bypassSpacing?: boolean;
          bypassBuffer?: boolean;
          overrides?: {
            difficultyMode?: 'auto' | 'easy' | 'medium' | 'hard';
            selectedSectionIndices?: number[];
            typeFilters?: SmartStudyTypeFilters;
            customDirections?: string;
          };
        }
  ): Promise<void> => {
    const optsObj =
      typeof optionsOrForceLookahead === 'object' && optionsOrForceLookahead !== null
        ? optionsOrForceLookahead
        : null;
    const isManualAction = Boolean(optsObj?.isManualAction);
    const forceImmediateSpacing = optionsOrForceLookahead === true;
    const bypassSpacing = Boolean(optsObj?.bypassSpacing) || forceImmediateSpacing;
    const bypassBuffer = Boolean(optsObj?.bypassBuffer);

    // Semáforo single-flight seguro para 8,000 TPM:
    // jamás abortar un vuelo joven sano (< 18s); solo abortar vuelos colgados (>= 18s) en reintento manual.
    if (inFlightPrefetchPromiseRef.current) {
      const flightAgeMs = prefetchStartedAtRef.current > 0 ? Math.max(0, Date.now() - prefetchStartedAtRef.current) : 0;
      if (!isManualAction || flightAgeMs < 18000) {
        return inFlightPrefetchPromiseRef.current;
      }
      prefetchAbortRef.current?.abort();
      prefetchAbortRef.current = null;
      inFlightPrefetchPromiseRef.current = null;
      isAutoGeneratingRef.current = false;
      prefetchRequestGenRef.current += 1;
      prefetchVariationSeedRef.current += 1;
    } else if (isManualAction) {
      prefetchVariationSeedRef.current += 1;
    }
    if (isHydratingQuestions || isGeneratingTargeted) return;
    const effectiveDifficultyMode = optsObj?.overrides?.difficultyMode ?? difficultyMode;
    const effectiveSelectedSections = optsObj?.overrides?.selectedSectionIndices ?? selectedSectionIndices;
    const effectiveTypeFilters = optsObj?.overrides?.typeFilters ?? typeFilters;
    const effectiveCustomDirections = optsObj?.overrides?.customDirections ?? customDirections;

    const compliantQuestions = compliantKitQuestionsRef.current;
    const adaptiveDiff = effectiveDifficultyMode === 'auto'
      ? resolveAdaptiveDifficultyForMode('auto', Math.max(level, activeLevel), socraticProfile.activeComplexityLevel)
      : effectiveDifficultyMode;
    const targetDiff: 'easy' | 'medium' | 'hard' =
      activeLevel === level && effectiveDifficultyMode !== 'auto'
        ? adaptiveDiff
        : (activeLevel === 1 ? 'easy' : activeLevel === 2 ? 'medium' : 'hard');
    const eligibleSections =
      effectiveSelectedSections.length > 0
        ? documentSections.filter(s => effectiveSelectedSections.includes(s.index))
        : documentSections;
    const activeSections = eligibleSections.length > 0 ? eligibleSections : documentSections;
    const rawEligibleChunks = activeSections.flatMap(s => s.chunks).filter(c => Boolean(c?.id));
    const academicEligibleChunks = rawEligibleChunks.filter(c => !isNonAcademicBoilerplateChunk(c));
    const eligibleAcademicChunkIds = (academicEligibleChunks.length > 0 ? academicEligibleChunks : rawEligibleChunks)
      .map(c => c.id);

    const unseenInPoolCount = countEligibleUnseenQuestions({
      questions: compliantQuestions,
      targetDifficulty: targetDiff,
      typeFilters: effectiveTypeFilters,
      selectedSectionIndices: effectiveSelectedSections,
      getQuestionSectionIndex,
      isAnswered: isQuestionAnswered,
      isCorrectlyAnswered: isQuestionCorrectlyAnswered,
      isSkipped: (id) => skippedQuestionIdsRef.current.has(id),
    });
    const isPoolCompletelyExhausted = unseenInPoolCount === 0;
    // Pedir siempre bloques completos de 8 preguntas (~2800 output tokens) para evitar volver a la pantalla de carga tras 1-2 ítems
    const blockSize = 8;
    const sameDiffQuestions = compliantQuestions.filter(q => (q.difficulty || 'easy') === targetDiff);
    const dynamicCap = computeDynamicChunkCap(
      sameDiffQuestions,
      eligibleAcademicChunkIds.length > 0
        ? eligibleAcademicChunkIds
        : (kit.chunks?.filter(c => !isNonAcademicBoilerplateChunk(c)).map(c => c.id) || []),
      false,
      blockSize
    );
    const now = Date.now();
    const msSinceLastPrefetchAttempt =
      lastPrefetchAttemptAtRef.current > 0
        ? Math.max(0, now - lastPrefetchAttemptAtRef.current)
        : Infinity;

    const quotaGate = getGroqQuotaGateStatus(false);
    if (quotaGate.allInCooldown && quotaGate.cooldownUntilMs > now) {
      setQuotaCooldownUntilMs(prev => Math.max(prev, quotaGate.cooldownUntilMs));
      setIsDailyQuotaExhausted(quotaGate.isDailyQuotaExhausted);
    }

    const retryDelayMs = computePrefetchRetryDelayMs({
      unseenInPoolCount,
      isPoolCompletelyExhausted,
      msSinceLastPrefetchAttempt,
      allRoutesInCooldown: quotaGate.allInCooldown,
      isManualAction,
      bypassSpacing,
      bypassBuffer,
      minUnseenBuffer: 7,
      autoBlocksGeneratedThisSession: autoBlocksGeneratedThisSessionRef.current,
      isAlreadyInFlight: Boolean(inFlightPrefetchPromiseRef.current),
      lastAttemptFailedWith429: lastAttemptFailedWith429Ref.current,
    });

    if (retryDelayMs === null) return;
    if (retryDelayMs > 0) {
      // Programar un único reintento diferido al vencer el espaciado (jamás abandonar la cola en pantalla de carga)
      if (prefetchRetryTimerRef.current === null) {
        const capturedOverrides = optsObj?.overrides;
        prefetchRetryTimerRef.current = setTimeout(() => {
          prefetchRetryTimerRef.current = null;
          void checkAndPrefetchQuestionsRef.current(activeLevel, _activeIndex, {
            isManualAction: false,
            overrides: capturedOverrides,
          });
        }, retryDelayMs);
      }
      return;
    }

    if (prefetchRetryTimerRef.current !== null) {
      clearTimeout(prefetchRetryTimerRef.current);
      prefetchRetryTimerRef.current = null;
    }

    const requestKitId = kit.id;
    const requestGen = prefetchRequestGenRef.current;
    prefetchAbortRef.current?.abort();
    const prefetchController = new AbortController();
    prefetchAbortRef.current = prefetchController;
    isAutoGeneratingRef.current = true;
    lastPrefetchAttemptAtRef.current = now;
    prefetchStartedAtRef.current = now;
    setIsPrefetching(true);
    setPrefetchError(null);

    let runPromise: Promise<void> | null = null;
    runPromise = (async () => {
      try {
        // Priorizar 100% el nivel activo cuando el colchón es <= 6 o en dificultad fija;
        // en modo Auto con colchón > 6, generar 80% nivel activo + 20% precalentamiento del siguiente nivel.
        const activeRatio =
          effectiveDifficultyMode !== 'auto' || unseenInPoolCount <= 6 || targetDiff === 'hard'
            ? 1
            : 0.8;

        const multiSelection = activeSections.length > 0
          ? selectDiverseChunksForProgressiveBlock(
              activeSections,
              sameDiffQuestions,
              targetDiff,
              effectiveDifficultyMode,
              blockSize,
              recentPrefetchedSectionsRef.current,
              { activeRatio }
            )
          : null;

        const targetSectionFallback = multiSelection ? null : selectUncoveredSectionAndChunks(
          activeSections,
          sameDiffQuestions,
          targetDiff,
          recentPrefetchedSectionsRef.current
        );

        const touchedIndices = multiSelection && multiSelection.touchedSectionIndices.length > 0
          ? multiSelection.touchedSectionIndices
          : targetSectionFallback
          ? [targetSectionFallback.section.index]
          : [];
        if (touchedIndices.length > 0) {
          recentPrefetchedSectionsRef.current = [
            ...recentPrefetchedSectionsRef.current.slice(-3),
            ...touchedIndices.slice(-2),
          ];
        }

        // Prohibir subtemas y enunciados ya evaluados para evitar repeticiones
        const existingSubtopics = Array.from(new Set(
          compliantQuestions
            .map(q => q.topic || deriveGranularSubtopic(q, kit.title))
            .filter(Boolean)
        ));
        const existingStems = compliantQuestions
          .slice(-24)
          .map(q => q.question)
          .filter(Boolean);

        // En bloques multi-sección dejamos que `prefetchSlotPlan` (1-a-1) mande sin restringir el prompt a 1 sola sección
        const sectionMeta = multiSelection
          ? undefined
          : {
              sectionIndex: targetSectionFallback!.section.index,
              totalSections: targetSectionFallback!.section.total,
              sectionTitle: targetSectionFallback!.section.title,
              keyConcepts: targetSectionFallback!.section.keywords,
              pageRange: targetSectionFallback!.section.startPage && targetSectionFallback!.section.endPage
                ? `${targetSectionFallback!.section.startPage} - ${targetSectionFallback!.section.endPage}`
                : undefined,
            };

        const candidateChunks = multiSelection && multiSelection.selectedChunks.length > 0
          ? multiSelection.selectedChunks
          : targetSectionFallback && targetSectionFallback.prioritizedChunks.length > 0
          ? targetSectionFallback.prioritizedChunks
          : (kit.chunks || []);

        const schedule = multiSelection
          ? multiSelection.difficultySchedule
          : Array<'easy' | 'medium' | 'hard'>(blockSize).fill(targetDiff);

        const levelCoveredChunkIds = new Set(
          sameDiffQuestions.map(q => q.sourceChunkId).filter((id): id is string => Boolean(id))
        );
        const slotCharBudget = isPoolCompletelyExhausted ? 4200 : 4800;
        const prefetchSlotPlan = candidateChunks.length > 0
          ? buildPerQuestionChunkPlan(
              candidateChunks,
              blockSize,
              levelCoveredChunkIds,
              schedule,
              slotCharBudget,
              {
                existingQuestions: compliantQuestions,
                revisitRound: dynamicCap,
                variationSeed: prefetchVariationSeedRef.current,
              }
            )
          : undefined;

        const batchDiffArg: 'easy' | 'medium' | 'hard' | 'mixed' =
          activeRatio >= 0.99 ? targetDiff : 'mixed';

        const levelPrecisionHint =
          targetDiff === 'hard'
            ? 'NIVEL 3 (MÁXIMA EXIGENCIA — OPCIONES SIMILARES): Formula casos de diagnóstico diferencial, excepciones finas o mecanismos complejos con 4 opciones de estructura y vocabulario casi idénticos.'
            : undefined;

        const groundingSectionChunks =
          academicEligibleChunks.length > 0
            ? academicEligibleChunks
            : candidateChunks.length > 0
            ? candidateChunks
            : (kit.chunks || []);

        const prefetchMaxTokens = isPoolCompletelyExhausted
          ? (kitMathProfile.isMathSuggested ? 2800 : 2500)
          : (kitMathProfile.isMathSuggested ? 3200 : 3000);

        const rawGenerated = await generateAIPedagogicalQuestions(
          prefetchSlotPlan && prefetchSlotPlan.compactSourceText
            ? prefetchSlotPlan.compactSourceText
            : (targetSectionFallback?.prioritizedText || targetSectionFallback?.section.text || kit.sourceText || ''),
          prefetchSlotPlan && prefetchSlotPlan.slots.length > 0 ? prefetchSlotPlan.slots.length : blockSize,
          batchDiffArg,
          groundingSectionChunks,
          sectionMeta,
          existingSubtopics,
          existingStems,
          { title: kit.title, category: kit.category },
          prefetchSlotPlan,
          {
            customDirections: effectiveCustomDirections.trim() || undefined,
            revisitRound: dynamicCap,
            allowedTypes: effectiveTypeFilters,
            enableSemanticAudit: true,
            maxTokens: prefetchMaxTokens,
            signal: prefetchController.signal,
            levelPrecisionDirective: levelPrecisionHint,
          }
        );

        // Ceder el frame al navegador antes de procesar RAG, deduplicación y commit (cero lag)
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (kitRef.current.id !== requestKitId || prefetchRequestGenRef.current !== requestGen) return;

        const prepareFreshCandidates = (
          rawBatch: Question[],
          desiredCount: number,
          extraExistingQuestions: Question[] = []
        ): Question[] => {
          const typeOk = filterQuestionsByTypeFilters(rawBatch, effectiveTypeFilters);
          if (typeOk.length === 0) return [];
          const latestKitSnap = kitRef.current;
          const latestChunksSnap = latestKitSnap.chunks || [];
          const latestAssetsSnap = latestKitSnap.assets || [];
          if (latestChunksSnap.length > 0 || latestAssetsSnap.length > 0) {
            for (const q of typeOk) {
              attachQuestionRagMetadata(q, latestChunksSnap, latestAssetsSnap);
            }
          }
          const combinedExisting = extraExistingQuestions.length > 0
            ? [...compliantKitQuestionsRef.current, ...extraExistingQuestions]
            : compliantKitQuestionsRef.current;
          return mergeFreshGeneratedQuestions(typeOk, combinedExisting, {
            kitTitle: latestKitSnap.title,
            targetDifficulty: targetDiff,
            eligibleAcademicChunkIds,
            desiredBatchSize: desiredCount,
          });
        };

        const commitFreshQuestionsNow = (
          freshBatch: Question[],
          countAsAutoBlock: boolean
        ): { nextQuestionsAll: Question[]; remainingAfterCommit: number } => {
          const latestKit = kitRef.current;
          const latestCompliant = compliantKitQuestionsRef.current;
          lastAttemptFailedWith429Ref.current = false;
          setQuotaCooldownUntilMs(0);
          setIsDailyQuotaExhausted(false);
          if (countAsAutoBlock && !isManualAction) {
            autoBlocksGeneratedThisSessionRef.current += 1;
          }
          setPrefetchError(null);
          const interleavedFresh = interleaveQuestionsBySectionAndChunk(
            freshBatch,
            (q) => q.sourceChunkId || q.sourcePageOrSlide || q.topic || 'general',
            { randomizeBucketOrder: true }
          );
          const nextQuestionsAll = [...latestCompliant, ...interleavedFresh];
          if (
            prefetchController.signal.aborted ||
            kitRef.current.id !== requestKitId ||
            prefetchRequestGenRef.current !== requestGen
          ) {
            return { nextQuestionsAll: latestCompliant, remainingAfterCommit: unseenInPoolCount };
          }
          // Actualizar refs sincrónicamente ANTES de startTransition para que rescueRaw/siguientes commits no sobrescriban ni dupliquen fresh
          compliantKitQuestionsRef.current = nextQuestionsAll;
          kitRef.current = {
            ...latestKit,
            targetTopic: undefined,
            questions: nextQuestionsAll,
          };
          startTransition(() => {
            onUpdateKit?.({
              ...latestKit,
              targetTopic: undefined,
              questions: nextQuestionsAll,
            });
          });

          // Hidratación directa 0ms si el usuario estaba esperando en `thea-placeholder-loading`
          if (currentQuestionRef.current?.id === 'thea-placeholder-loading') {
            const liveFilters = optsObj?.overrides?.typeFilters ?? typeFiltersRef.current;
            const eligibleDirectPool = interleavedFresh.filter(
              q =>
                q.id !== lastQId.current &&
                canExitLoadingPlaceholderWithQuestion(q, {
                  isAnswered: isQuestionAnswered,
                  isCorrectlyAnswered: isQuestionCorrectlyAnswered,
                  isSkipped: (id) => skippedQuestionIdsRef.current.has(id),
                }) &&
                isQuestionAllowedByFilters(q, liveFilters) &&
                (effectiveSelectedSections.length === 0 ||
                  effectiveSelectedSections.includes(getQuestionSectionIndex(q)))
            );
            const directCandidate =
              eligibleDirectPool.find(q => (q.difficulty || 'easy') === targetDiff) ||
              (effectiveDifficultyMode === 'auto' ? eligibleDirectPool[0] : undefined);
            if (directCandidate) {
              const sanitizedDirect = sanitizeQuestionStructure(directCandidate, nextQuestionsAll);
              skipNextQuestionResetRef.current = true;
              questionStartTimeRef.current = Date.now();
              setCurrentQuestion(sanitizedDirect);
              lastQId.current = sanitizedDirect.id;
              seenQuestionIdsRef.current.add(sanitizedDirect.id);
              recordQuestionShown(sanitizedDirect.id);
              recentSignaturesRef.current = [
                ...recentSignaturesRef.current.slice(-12),
                {
                  id: sanitizedDirect.id,
                  topic: sanitizedDirect.topic || 'General',
                  subtopic: deriveGranularSubtopic(sanitizedDirect, latestKit.title),
                  stemTokens: extractQuestionStemTokens(sanitizedDirect, latestKit.title),
                  allTokens: extractQuestionSemanticTokens(sanitizedDirect, latestKit.title),
                  sourceChunkId: sanitizedDirect.sourceChunkId,
                  sectionIndex: getQuestionSectionIndex(sanitizedDirect),
                  pageOrSlide: sanitizedDirect.sourcePageOrSlide,
                },
              ];
              resetQuestionAnswerState(sanitizedDirect);
            }
          }

          const remainingAfterCommit = countEligibleUnseenQuestions({
            questions: nextQuestionsAll,
            targetDifficulty: targetDiff,
            typeFilters: optsObj?.overrides?.typeFilters ?? typeFiltersRef.current,
            selectedSectionIndices: effectiveSelectedSections,
            getQuestionSectionIndex,
            isAnswered: isQuestionAnswered,
            isCorrectlyAnswered: isQuestionCorrectlyAnswered,
            isSkipped: (id) => skippedQuestionIdsRef.current.has(id),
          });
          return { nextQuestionsAll, remainingAfterCommit };
        };

        let fresh = prepareFreshCandidates(rawGenerated, blockSize);
        let committedAny = false;
        let lastRemaining = unseenInPoolCount;

        // Si llegaron 1-3 preguntas y el estudiante está mirando la pantalla de carga, hidratar la 1ª de inmediato (0ms)
        if (fresh.length > 0 && fresh.length < 4 && currentQuestionRef.current?.id === 'thea-placeholder-loading' && onUpdateKit) {
          const earlyRes = commitFreshQuestionsNow(fresh, true);
          committedAny = true;
          lastRemaining = earlyRes.remainingAfterCommit;
        }

        // Completar lote automáticamente cuando llegaron < 4 preguntas (0, 1, 2 o 3) para no volver al loader tras 1-2 ítems
        if (
          fresh.length < 4 &&
          !prefetchController.signal.aborted &&
          kitRef.current.id === requestKitId &&
          prefetchRequestGenRef.current === requestGen &&
          !getGroqQuotaGateStatus(false).allInCooldown
        ) {
          const rescuePool = groundingSectionChunks;
          const rescueCount = Math.max(4, 6 - fresh.length);
          const rescueCoveredIds = new Set<string>(levelCoveredChunkIds);
          for (const q of fresh) {
            if (q.sourceChunkId) rescueCoveredIds.add(q.sourceChunkId);
          }
          const rescueSubtopics = [
            ...existingSubtopics,
            ...fresh.map(q => q.topic || deriveGranularSubtopic(q, kit.title)).filter(Boolean),
          ].slice(-12);
          const rescueStems = [
            ...existingStems,
            ...fresh.map(q => q.question).filter(Boolean),
          ].slice(-10);
          const rescuePlan = rescuePool.length > 0
            ? buildPerQuestionChunkPlan(
                rescuePool,
                rescueCount,
                rescueCoveredIds,
                Array<'easy' | 'medium' | 'hard'>(rescueCount).fill(targetDiff),
                3800,
                {
                  existingQuestions: [...compliantQuestions, ...fresh],
                  revisitRound: dynamicCap + 1,
                  variationSeed: prefetchVariationSeedRef.current + 1,
                }
              )
            : undefined;
          const rescueRaw = await generateAIPedagogicalQuestions(
            rescuePlan && rescuePlan.compactSourceText
              ? rescuePlan.compactSourceText
              : (targetSectionFallback?.prioritizedText || targetSectionFallback?.section.text || kit.sourceText || ''),
            rescuePlan && rescuePlan.slots.length > 0 ? rescuePlan.slots.length : rescueCount,
            targetDiff,
            rescuePool,
            sectionMeta,
            rescueSubtopics,
            rescueStems,
            { title: kit.title, category: kit.category },
            rescuePlan,
            {
              customDirections: effectiveCustomDirections.trim() || undefined,
              revisitRound: dynamicCap + 1,
              allowedTypes: effectiveTypeFilters,
              enableSemanticAudit: false,
              maxTokens: kitMathProfile.isMathSuggested ? 2600 : 2300,
              signal: prefetchController.signal,
              levelPrecisionDirective: levelPrecisionHint,
            }
          ).catch(() => []);
          if (kitRef.current.id !== requestKitId || prefetchRequestGenRef.current !== requestGen) return;
          const rescueFresh = prepareFreshCandidates(rescueRaw, rescueCount, committedAny ? [] : fresh);
          if (rescueFresh.length > 0) {
            if (committedAny && onUpdateKit) {
              const res2 = commitFreshQuestionsNow(rescueFresh, false);
              lastRemaining = res2.remainingAfterCommit;
              fresh = [...fresh, ...rescueFresh];
            } else {
              fresh = [...fresh, ...rescueFresh];
            }
          }
        }

        if (fresh.length > 0 && onUpdateKit) {
          if (!committedAny) {
            const res = commitFreshQuestionsNow(fresh, true);
            lastRemaining = res.remainingAfterCommit;
          }

          // Encadenar el siguiente bloque suave de inmediato si el colchón sigue <= 7
          if (
            lastRemaining <= 7 &&
            !getGroqQuotaGateStatus(false).allInCooldown &&
            prefetchRetryTimerRef.current === null
          ) {
            const capturedOverrides = optsObj?.overrides;
            const chainDelayMs = lastRemaining <= 3 ? 450 : 1800;
            const chainBypassSpacing = lastRemaining <= 3;
            prefetchRetryTimerRef.current = setTimeout(() => {
              prefetchRetryTimerRef.current = null;
              void checkAndPrefetchQuestionsRef.current(activeLevel, _activeIndex, {
                isManualAction: false,
                bypassSpacing: chainBypassSpacing,
                overrides: capturedOverrides,
              });
            }, chainDelayMs);
          }
        } else {
          const postGate = getGroqQuotaGateStatus(false);
          if (postGate.allInCooldown && postGate.cooldownUntilMs > Date.now()) {
            lastAttemptFailedWith429Ref.current = true;
            setQuotaCooldownUntilMs(postGate.cooldownUntilMs);
            setIsDailyQuotaExhausted(postGate.isDailyQuotaExhausted);
            setPrefetchError('La API de IA está en pausa temporal por cuota. Puedes continuar con tus preguntas actuales o esperar el reinicio.');
          } else {
            lastAttemptFailedWith429Ref.current = false;
            setPrefetchError('No llegaron preguntas nuevas en este intento. Pulsa reintentar para continuar.');
          }
        }
      } catch (err) {
        if (
          (err as { name?: string })?.name === 'AbortError' ||
          prefetchController.signal.aborted ||
          kitRef.current.id !== requestKitId ||
          prefetchRequestGenRef.current !== requestGen
        ) {
          return;
        }
        console.warn('[SmartStudy Continuous Stream] Error en generación en segundo plano:', err);
        const msg = err instanceof Error ? err.message : String(err);
        const is429 = /429|tasa|cuota|rate\s*limit|tokens?\s*per|TPD|TPM|RPD|RPM|quota/i.test(msg);
        lastAttemptFailedWith429Ref.current = is429;
        if (is429) {
          const gate = getGroqQuotaGateStatus(false);
          const waitUntil = gate.cooldownUntilMs > Date.now()
            ? gate.cooldownUntilMs
            : Date.now() + parseGroqCooldownDurationMs(msg, 429);
          setQuotaCooldownUntilMs(waitUntil);
          setIsDailyQuotaExhausted(
            gate.isDailyQuotaExhausted || /TPD|tokens per day|requests per day|RPD|daily/i.test(msg)
          );
        }
        const friendly = is429
          ? 'La API de IA está en pausa temporal por cuota. Espera unos segundos y pulsa reintentar.'
          : 'No se pudieron generar preguntas nuevas ahora mismo. Pulsa reintentar.';
        setPrefetchError(friendly);
      } finally {
        if (runPromise && inFlightPrefetchPromiseRef.current === runPromise) {
          inFlightPrefetchPromiseRef.current = null;
          isAutoGeneratingRef.current = false;
          setIsPrefetching(false);
        }
      }
    })();

    inFlightPrefetchPromiseRef.current = runPromise;
    return runPromise;
  }, [kit.id, kit.chunks, kit.sourceText, kit.title, kit.category, isHydratingQuestions, isGeneratingTargeted, documentSections, selectedSectionIndices, difficultyMode, level, socraticProfile.activeComplexityLevel, customDirections, typeFilters, kitMathProfile.isMathSuggested, onUpdateKit, getQuestionSectionIndex, isQuestionAnswered, isQuestionCorrectlyAnswered]);

  checkAndPrefetchQuestionsRef.current = checkAndPrefetchQuestions;

  // Disparar verificación y precarga continua cuando cambia el kit, nivel o avance de pregunta.
  // No incluye `showConfigDrawer` en deps para que abrir y pulsar Cancelar/X jamás dispare llamadas.
  useEffect(() => {
    if (showConfigDrawer || isGeneratingTargeted) return;
    const activeDiff: 'easy' | 'medium' | 'hard' =
      activePracticeLevel === 1 ? 'easy' : activePracticeLevel === 2 ? 'medium' : 'hard';
    if (currentIndex === 0) {
      const eligibleUnseenAtZero = countEligibleUnseenQuestions({
        questions: compliantKitQuestionsRef.current,
        targetDifficulty: activeDiff,
        typeFilters: typeFiltersRef.current,
        selectedSectionIndices,
        getQuestionSectionIndex,
        isAnswered: isQuestionAnswered,
        isCorrectlyAnswered: isQuestionCorrectlyAnswered,
        isSkipped: (id) => skippedQuestionIdsRef.current.has(id),
      });
      if (eligibleUnseenAtZero > 7) return;
    }
    void checkAndPrefetchQuestionsRef.current(activePracticeLevel, currentIndex, {
      isManualAction: false,
    });
  }, [kit.id, activePracticeLevel, currentIndex, isGeneratingTargeted]);

  // Pre-calentar en segundo plano el SIGUIENTE nivel solo con presupuesto/espaciado estricto
  useEffect(() => {
    if (activePracticeLevel !== level || level >= 3) return;
    const hitsRemaining = levelTarget - currentLevelCorrect;
    if (hitsRemaining > 3 || hitsRemaining < 0) return;

    const quotaStatus = getGroqQuotaGateStatus(false);
    if (quotaStatus.allInCooldown) return;

    const msSinceLast =
      lastPrefetchAttemptAtRef.current > 0
        ? Date.now() - lastPrefetchAttemptAtRef.current
        : Infinity;
    if (msSinceLast < 8000) return;

    const nextLevel = (level + 1) as 1 | 2 | 3;
    const nextDiff = nextLevel === 2 ? 'medium' : 'hard';
    const nextLevelCount = compliantKitQuestionsRef.current.filter(
      q => (q.difficulty || 'easy') === nextDiff
    ).length;

    if (nextLevelCount < 3 && !isAutoGeneratingRef.current && !inFlightPrefetchPromiseRef.current) {
      void checkAndPrefetchQuestionsRef.current(nextLevel, 0, { isManualAction: false });
    }
  }, [level, activePracticeLevel, currentLevelCorrect, levelTarget]);

  // ── Socratic Active Recall & Question Selection Logic ─────────────────────

  // Categorización y adaptación de preguntas para distribución proporcional
  const getCategoryForQuestion = useCallback((q: Question): keyof SmartStudyTypeFilters => {
    const t = q.type || 'multiple-choice';
    if (t === 'short-answer') return 'shortAnswer';
    if (t === 'true-false') return 'trueFalse';
    if (t === 'matching' || t === 'ordering' || t === 'drag-drop' || t === 'multi-select' || t === 'image-labeling') return 'practical';
    return 'multipleChoice';
  }, []);

  const adaptQuestionToCategory = useCallback((baseQ: Question, _targetCat: keyof SmartStudyTypeFilters): Question => {
    if (!baseQ) return baseQ;
    return sanitizeQuestionStructure(baseQ, kit.questions);
  }, [kit.questions]);

  // Helper determinista para resolver la siguiente pregunta al avanzar sin repeticiones inmediatas
  const resolveNextQuestion = useCallback((
    targetLevel: 1 | 2 | 3,
    targetIndex: number,
    inReinforcement: boolean,
    queue: Question[],
    excludeQuestionId?: string
  ): Question => {
    const effectiveExcludeId =
      excludeQuestionId ||
      (lastQId.current && lastQId.current !== 'thea-placeholder-loading' ? lastQId.current : undefined);

    if (inReinforcement && queue.length > 0) {
      const allowedErrQueue = queue.filter(
        q => q.id !== effectiveExcludeId && isCategoryAllowed(sanitizeQuestionStructure(q, kit.questions))
      );
      if (allowedErrQueue.length > 0) {
        return allowedErrQueue[0];
      }
    }

    // Helper interno para sellar y registrar la firma de la pregunta elegida (Intercalado Thea Engine)
    const finalizeQuestionSelection = (q: Question): Question => {
      const sanitized = sanitizeQuestionStructure(q, kit.questions);
      seenQuestionIdsRef.current.add(sanitized.id);
      recordQuestionShown(sanitized.id);
      const subtopic = deriveGranularSubtopic(sanitized, kit.title);
      const stemTokens = extractQuestionStemTokens(sanitized, kit.title);
      const allTokens = extractQuestionSemanticTokens(sanitized, kit.title);

      recentSignaturesRef.current = [
        ...recentSignaturesRef.current.slice(-12),
        {
          id: sanitized.id,
          topic: sanitized.topic || 'General',
          subtopic,
          stemTokens,
          allTokens,
          sourceChunkId: sanitized.sourceChunkId,
          sectionIndex: getQuestionSectionIndex(sanitized),
          pageOrSlide: sanitized.sourcePageOrSlide,
        }
      ];

      if (sanitized.topic) {
        recentTopicsRef.current = [...recentTopicsRef.current.slice(-6), normalizeTopicKey(sanitized.topic)];
      }
      return sanitized;
    };

    // A0: Reintroducción espaciada de preguntas falladas (Curva Ebbinghaus / Thea original: 4 a 5 preguntas de separación)
    // REGLA PEDAGÓGICA (Espaciado Obligatorio de Preguntas Erróneas):
    // Si hay muchas preguntas erróneas, NUNCA deben aparecer secuencialmente.
    // Debe respetarse un amortiguador de al menos 2 a 3 preguntas normales desde la última vez que reapareció una pregunta errónea.
    const canTriggerErrorReview = (targetIndex - lastErrorReviewTriggerIndexRef.current) >= 3;

    // Purgar primero revisiones programadas ya acertadas o saltadas para evitar repeticiones
    scheduledErrorReviewsRef.current = scheduledErrorReviewsRef.current.filter(
      r =>
        r?.question?.id &&
        !isQuestionCorrectlyAnswered(r.question.id) &&
        !skippedQuestionIdsRef.current.has(r.question.id)
    );

    const readyReviewIndex = canTriggerErrorReview
      ? scheduledErrorReviewsRef.current.findIndex(
          r =>
            r.targetIndex <= targetIndex &&
            r.question.id !== effectiveExcludeId &&
            !isQuestionCorrectlyAnswered(r.question.id) &&
            !skippedQuestionIdsRef.current.has(r.question.id) &&
            canServeFailedReviewNow(r.question.id, {
              currentTurn: targetIndex,
              lastShownIds: recentShownRingRef.current.slice(-6),
              lastAnsweredTurnById: lastAnsweredTurnByIdRef.current,
              minTurnGap: 5,
            }) &&
            isCategoryAllowed(sanitizeQuestionStructure(r.question, kit.questions))
        )
      : -1;

    if (readyReviewIndex !== -1) {
      const reviewItem = scheduledErrorReviewsRef.current[readyReviewIndex];
      const rCandidate = sanitizeQuestionStructure(reviewItem.question, kit.questions);
      if (explainStrictGeneratedQuestionLogicalDefect(rCandidate) !== null) {
        scheduledErrorReviewsRef.current.splice(readyReviewIndex, 1);
      } else {
        const rSubtopic = deriveGranularSubtopic(rCandidate, kit.title);
        const rStemTokens = extractQuestionStemTokens(rCandidate, kit.title);
        const rAllTokens = extractQuestionSemanticTokens(rCandidate, kit.title);

        // Comprobar que no coincida con el tema inmediato anterior (mínimo 1-2 preguntas de amortiguación)
        const isTooRecent = isQuestionThematicallyRecent(
          rCandidate,
          rStemTokens,
          rAllTokens,
          rSubtopic,
          recentSignaturesRef.current,
          2,
          {
            sourceChunkId: rCandidate.sourceChunkId,
            sectionIndex: getQuestionSectionIndex(rCandidate),
            pageOrSlide: rCandidate.sourcePageOrSlide,
          }
        );
        if (!isTooRecent && rCandidate.id !== effectiveExcludeId) {
          scheduledErrorReviewsRef.current.splice(readyReviewIndex, 1);
          lastErrorReviewTriggerIndexRef.current = targetIndex;

          // Reescalonar todas las demás preguntas erróneas pendientes en la cola
          // para garantizar que la siguiente no aparezca antes de 2 a 3 preguntas adicionales (offset de al menos +3)
          scheduledErrorReviewsRef.current.forEach((item, idx) => {
            item.targetIndex = Math.max(item.targetIndex, targetIndex + 3 + idx * 3);
          });

          return finalizeQuestionSelection(rCandidate);
        } else {
          // Postergar 2 turnos para permitir que otro tema intervenga
          reviewItem.targetIndex = targetIndex + 2;
        }
      }
    }

    // A3: Comprobar si hay una intervención socrática lista, respetando:
    // 1. Amortiguador mínimo de 3 preguntas normales entre intervenciones consecutivas
    // 2. Que el tema de la intervención no sea idéntico al subtema recién respondido
    const canTriggerSocratic = (targetIndex - lastSocraticTriggerIndexRef.current) >= 3;
    const lastAnsweredSubtopic = recentSignaturesRef.current.length > 0
      ? recentSignaturesRef.current[recentSignaturesRef.current.length - 1].subtopic
      : undefined;

    const socraticTarget = canTriggerSocratic
      ? resolveNextSocraticTarget(socraticProfile, targetIndex, lastAnsweredSubtopic)
      : null;

    if (socraticTarget) {
      const sanitizedSocratic = socraticTarget.reformulatedQuestion
        ? sanitizeQuestionStructure(socraticTarget.reformulatedQuestion, kit.questions)
        : null;
      const isValidSocratic = Boolean(
        sanitizedSocratic &&
        sanitizedSocratic.id !== effectiveExcludeId &&
        !completedSocraticIdsRef.current.has(sanitizedSocratic.id) &&
        isCategoryAllowed(sanitizedSocratic) &&
        explainStrictGeneratedQuestionLogicalDefect(sanitizedSocratic) === null
      );
      if (isValidSocratic && sanitizedSocratic) {
        lastSocraticTriggerIndexRef.current = targetIndex;
        return finalizeQuestionSelection(sanitizedSocratic);
      }
      // Si la intervención socrática estaba 'ready' pero quedó inválida o bloqueada, marcarla completada para no atascar la cola
      if (socraticTarget.status === 'ready') {
        const blockedId = socraticTarget.id;
        setSocraticProfile(prev => ({
          ...prev,
          interventions: prev.interventions.map(it =>
            it.id === blockedId ? { ...it, status: 'completed' as const } : it
          ),
        }));
        const nextValidReady = socraticProfile.interventions.find(it => {
          if (it.id === blockedId || it.status !== 'ready' || !it.reformulatedQuestion) return false;
          const nextSan = sanitizeQuestionStructure(it.reformulatedQuestion, kit.questions);
          return (
            nextSan.id !== effectiveExcludeId &&
            !completedSocraticIdsRef.current.has(nextSan.id) &&
            isCategoryAllowed(nextSan) &&
            explainStrictGeneratedQuestionLogicalDefect(nextSan) === null
          );
        });
        if (nextValidReady?.reformulatedQuestion) {
          lastSocraticTriggerIndexRef.current = targetIndex;
          return finalizeQuestionSelection(sanitizeQuestionStructure(nextValidReady.reformulatedQuestion, kit.questions));
        }
      }
    }

    // Distribución aleatoria inteligente (shuffle no repetitivo) entre los formatos activos (tuerca)
    const activeCategories: (keyof SmartStudyTypeFilters)[] = (
      ['multipleChoice', 'shortAnswer', 'trueFalse', 'practical'] as (keyof SmartStudyTypeFilters)[]
    ).filter(cat => typeFilters[cat]);
    const safeActiveCategories = activeCategories.length > 0 ? activeCategories : (['multipleChoice'] as (keyof SmartStudyTypeFilters)[]);

    // Barajado inteligente ponderado (~45% Opción Múltiple / ~55% Estilos Variados con máx 2 consecutivas)
    let targetCat: keyof SmartStudyTypeFilters;
    if (safeActiveCategories.length === 1) {
      targetCat = safeActiveCategories[0];
    } else {
      const recent = recentCategoriesRef.current;
      const otherActiveCategories = safeActiveCategories.filter(c => c !== 'multipleChoice');

      // Control estricto de rachas: máximo 2 seguidas de opción múltiple antes de rotar obligatoriamente
      const lastTwo = recent.slice(-2);
      const isConsecutiveTwoMC = lastTwo.length >= 2 && lastTwo.every(c => c === 'multipleChoice');

      if (isConsecutiveTwoMC && otherActiveCategories.length > 0) {
        const lastCat = recent[recent.length - 1];
        const nonConsecutiveOthers = otherActiveCategories.filter(c => c !== lastCat);
        const candidates = nonConsecutiveOthers.length > 0 ? nonConsecutiveOthers : otherActiveCategories;
        targetCat = candidates[Math.floor(Math.random() * candidates.length)];
      } else if (safeActiveCategories.includes('multipleChoice') && otherActiveCategories.length > 0) {
        const roll = Math.random();
        if (roll < 0.45) {
          targetCat = 'multipleChoice';
        } else {
          const lastCat = recent[recent.length - 1];
          const nonConsecutiveOthers = otherActiveCategories.filter(c => c !== lastCat);
          const candidates = nonConsecutiveOthers.length > 0 ? nonConsecutiveOthers : otherActiveCategories;
          targetCat = candidates[Math.floor(Math.random() * candidates.length)];
        }
      } else {
        const lastCat = recent[recent.length - 1];
        const nonConsecutive = safeActiveCategories.filter(c => c !== lastCat);
        const candidatesToPick = nonConsecutive.length > 0 ? nonConsecutive : safeActiveCategories;
        targetCat = candidatesToPick[Math.floor(Math.random() * candidatesToPick.length)];
      }
    }
    recentCategoriesRef.current = [...recentCategoriesRef.current.slice(-5), targetCat];

    const compliantKit = filterCompliantQuestions(kit.questions);
    if (compliantKit.length === 0) {
      void checkAndPrefetchQuestions(targetLevel, targetIndex, false);
      return {
        id: 'thea-placeholder-loading',
        question: 'Cargando preguntas limpias y verificadas...',
        options: ['Cargando material...', 'Sintetizando conceptos...', 'Generando alternativas...', 'Preparando opciones...'],
        correctIndex: 0,
        explanation: 'Preparando el kit de estudio.',
        difficulty: 'easy',
        topic: 'General',
        type: 'multiple-choice',
      };
    }
    const targetDiff = targetLevel === 1 ? 'easy' : targetLevel === 2 ? 'medium' : 'hard';
    const isFixedDifficulty = difficultyMode !== 'auto';
    const levelQuestions = compliantKit.filter(q => (q.difficulty || 'easy') === targetDiff);
    const focusedLevelPool =
      selectedSectionIndices.length > 0
        ? levelQuestions.filter(q => selectedSectionIndices.includes(getQuestionSectionIndex(q)))
        : levelQuestions;
    const focusedHasFresh = focusedLevelPool.some(
      q => !skippedQuestionIdsRef.current.has(q.id) && !isQuestionAnswered(q.id) && !isQuestionCorrectlyAnswered(q.id)
    );
    const baseLevelPool = focusedLevelPool.length > 0 && focusedHasFresh ? focusedLevelPool : levelQuestions;
    const pool = isFixedDifficulty ? baseLevelPool : (baseLevelPool.length > 0 ? baseLevelPool : compliantKit);

    // Frecuencia moderada y aleatoria de afirmaciones falsas (~15% - 20%): solo ocasionalmente y de forma impredecible
    const shouldPreferFalseConcept = (targetCat === 'multipleChoice') && (Math.random() < 0.18);

    // Contar cuántas preguntas ya respondidas pertenecen a cada sección para equilibrar cobertura del documento
    const sectionLoadMap = new Map<number, number>();
    for (const q of pool) {
      if (isQuestionAnswered(q.id)) {
        const secIdx = getQuestionSectionIndex(q);
        if (secIdx > 0) {
          sectionLoadMap.set(secIdx, (sectionLoadMap.get(secIdx) || 0) + 1);
        }
      }
    }

    // Pre-calcular metadatos conceptuales y de sección para el pool de preguntas
    const poolSignatures = pool.map(candidate => ({
      candidate,
      subtopic: deriveGranularSubtopic(candidate, kit.title),
      stemTokens: extractQuestionStemTokens(candidate, kit.title),
      allTokens: extractQuestionSemanticTokens(candidate, kit.title),
      sectionIdx: getQuestionSectionIndex(candidate),
    }));

    // Shuffle inicial de índices para variabilidad
    const shuffledIndices = Array.from({ length: pool.length }, (_, i) => i).sort(() => Math.random() - 0.5);

    // Intercalado estricto por huella conceptual + equilibrio por secciones (Anti-Monotonía Thea Engine)
    shuffledIndices.sort((a, b) => {
      const sigA = poolSignatures[a];
      const sigB = poolSignatures[b];
      const penaltyA = calculateInterleavingPenalty(
        sigA.candidate,
        sigA.stemTokens,
        sigA.allTokens,
        sigA.subtopic,
        recentSignaturesRef.current,
        5,
        {
          sourceChunkId: sigA.candidate.sourceChunkId,
          sectionIndex: sigA.sectionIdx,
          pageOrSlide: sigA.candidate.sourcePageOrSlide,
        }
      ) + (sigA.sectionIdx > 0 ? (sectionLoadMap.get(sigA.sectionIdx) || 0) * 4.0 : 0)
        + computeConceptMasterySoftPenalty(sigA.candidate.topic, socraticProfile?.conceptMastery, isSameOrRelatedTopic);
      const penaltyB = calculateInterleavingPenalty(
        sigB.candidate,
        sigB.stemTokens,
        sigB.allTokens,
        sigB.subtopic,
        recentSignaturesRef.current,
        5,
        {
          sourceChunkId: sigB.candidate.sourceChunkId,
          sectionIndex: sigB.sectionIdx,
          pageOrSlide: sigB.candidate.sourcePageOrSlide,
        }
      ) + (sigB.sectionIdx > 0 ? (sectionLoadMap.get(sigB.sectionIdx) || 0) * 4.0 : 0)
        + computeConceptMasterySoftPenalty(sigB.candidate.topic, socraticProfile?.conceptMastery, isSameOrRelatedTopic);
      if (Math.abs(penaltyA - penaltyB) > 0.5) {
        return penaltyA - penaltyB;
      }
      return (Math.random() - 0.5);
    });

    // Elegibilidad unificada con `countEligibleUnseenQuestions`:
    // `conceptMastery >= 0.75` solo aplica penalización suave de ordenamiento arriba (+18),
    // jamás oculta una pregunta inédita ni la vuelve "nacida muerta".
    const recent4 = recentShownRingRef.current.slice(-4);
    const recent6 = recentShownRingRef.current.slice(-6);

    if (shouldPreferFalseConcept) {
      for (const i of shuffledIndices) {
        const candidate = pool[i];
        if (
          candidate.id !== effectiveExcludeId &&
          !recent4.includes(candidate.id) &&
          !skippedQuestionIdsRef.current.has(candidate.id) &&
          !isQuestionAnswered(candidate.id) &&
          !isQuestionCorrectlyAnswered(candidate.id) &&
          getCategoryForQuestion(candidate) === targetCat &&
          isFalseConceptQuestion(candidate)
        ) {
          return finalizeQuestionSelection(candidate);
        }
      }
    }

    // Prioridad 1: Buscar una pregunta NO vista, no respondida ni acertada de este nivel que coincida con el tipo deseado
    for (const passUnseenOnly of [true, false]) {
      for (const i of shuffledIndices) {
        const candidate = pool[i];
        if (
          candidate.id !== effectiveExcludeId &&
          (passUnseenOnly ? !recent4.includes(candidate.id) : true) &&
          !skippedQuestionIdsRef.current.has(candidate.id) &&
          (!passUnseenOnly || !seenQuestionIdsRef.current.has(candidate.id)) &&
          !isQuestionAnswered(candidate.id) &&
          !isQuestionCorrectlyAnswered(candidate.id) &&
          getCategoryForQuestion(candidate) === targetCat &&
          (!shouldPreferFalseConcept ? !isFalseConceptQuestion(candidate) : true)
        ) {
          return finalizeQuestionSelection(candidate);
        }
      }
    }

    // Prioridad 1b: Si no había afirmativa de ese tipo, aceptar cualquier pregunta no respondida ni acertada del tipo deseado
    for (const passUnseenOnly of [true, false]) {
      for (const i of shuffledIndices) {
        const candidate = pool[i];
        if (
          candidate.id !== effectiveExcludeId &&
          (passUnseenOnly ? !recent4.includes(candidate.id) : true) &&
          !skippedQuestionIdsRef.current.has(candidate.id) &&
          (!passUnseenOnly || !seenQuestionIdsRef.current.has(candidate.id)) &&
          !isQuestionAnswered(candidate.id) &&
          !isQuestionCorrectlyAnswered(candidate.id) &&
          getCategoryForQuestion(candidate) === targetCat
        ) {
          return finalizeQuestionSelection(candidate);
        }
      }
    }

    // Si targetCat era 'trueFalse' y el nivel carece de preguntas nativas de Verdadero/Falso:
    // Disparar en segundo plano la generación predictiva para incorporar preguntas legítimas de V/F al kit
    if (targetCat === 'trueFalse' && !pool.some(q => getCategoryForQuestion(q) === 'trueFalse')) {
      checkAndPrefetchQuestions(targetLevel, targetIndex);
    }

    // Prioridad 2: Buscar cualquier no respondida ni acertada del nivel que coincida con ALGUNA de las categorías activas
    for (const passUnseenOnly of [true, false]) {
      for (const i of shuffledIndices) {
        const candidate = pool[i];
        if (
          candidate.id !== effectiveExcludeId &&
          (passUnseenOnly ? !recent4.includes(candidate.id) : true) &&
          !skippedQuestionIdsRef.current.has(candidate.id) &&
          (!passUnseenOnly || !seenQuestionIdsRef.current.has(candidate.id)) &&
          !isQuestionAnswered(candidate.id) &&
          !isQuestionCorrectlyAnswered(candidate.id) &&
          safeActiveCategories.includes(getCategoryForQuestion(candidate))
        ) {
          return finalizeQuestionSelection(candidate);
        }
      }
    }

    // Prioridad 2b: Buscar cualquier no respondida ni acertada del nivel que cumpla el filtro activo
    for (const i of shuffledIndices) {
      const candidate = pool[i];
      if (
        candidate.id !== effectiveExcludeId &&
        !skippedQuestionIdsRef.current.has(candidate.id) &&
        !isQuestionAnswered(candidate.id) &&
        !isQuestionCorrectlyAnswered(candidate.id) &&
        isCategoryAllowed(candidate)
      ) {
        return finalizeQuestionSelection(candidate);
      }
    }

    // Prioridad 3: Si se agotaron las preguntas sin responder del nivel activo, disparar recarga en
    // segundo plano y servir de puente otra pregunta sin responder (nunca repetida) del mismo kit,
    // priorizando la dificultad más cercana al nivel activo para evitar la pantalla de carga.
    checkAndPrefetchQuestions(targetLevel, targetIndex, true);
    {
      const diffRank = (d?: string): number => (d === 'hard' ? 3 : d === 'medium' ? 2 : 1);
      const unmasteredAnywhere = compliantKit.filter(
        q =>
          q.id !== effectiveExcludeId &&
          (!isFixedDifficulty || (q.difficulty || 'easy') === targetDiff) &&
          (selectedSectionIndices.length === 0 || selectedSectionIndices.includes(getQuestionSectionIndex(q))) &&
          !skippedQuestionIdsRef.current.has(q.id) &&
          !isQuestionAnswered(q.id) &&
          !isQuestionCorrectlyAnswered(q.id) &&
          isCategoryAllowed(q)
      );
      if (unmasteredAnywhere.length > 0) {
        unmasteredAnywhere.sort((a, b) => {
          const distA = Math.abs(diffRank(a.difficulty) - targetLevel);
          const distB = Math.abs(diffRank(b.difficulty) - targetLevel);
          if (distA !== distB) return distA - distB;
          const penA = calculateInterleavingPenalty(
            a,
            extractQuestionStemTokens(a, kit.title),
            extractQuestionSemanticTokens(a, kit.title),
            deriveGranularSubtopic(a, kit.title),
            recentSignaturesRef.current,
            5,
            {
              sourceChunkId: a.sourceChunkId,
              sectionIndex: getQuestionSectionIndex(a),
              pageOrSlide: a.sourcePageOrSlide,
            }
          ) + computeConceptMasterySoftPenalty(a.topic, socraticProfile?.conceptMastery, isSameOrRelatedTopic);
          const penB = calculateInterleavingPenalty(
            b,
            extractQuestionStemTokens(b, kit.title),
            extractQuestionSemanticTokens(b, kit.title),
            deriveGranularSubtopic(b, kit.title),
            recentSignaturesRef.current,
            5,
            {
              sourceChunkId: b.sourceChunkId,
              sectionIndex: getQuestionSectionIndex(b),
              pageOrSlide: b.sourcePageOrSlide,
            }
          ) + computeConceptMasterySoftPenalty(b.topic, socraticProfile?.conceptMastery, isSameOrRelatedTopic);
          return penA - penB;
        });
        return finalizeQuestionSelection(unmasteredAnywhere[0]);
      }
    }

    // Prioridad 4: Todas las preguntas del nivel activo han sido respondidas/dominadas.
    // REGLA DURA DEL USUARIO: Cero repetición automática / cero ping-pong con preguntas falladas recientes.
    const allowedInPool = pool.filter(isCategoryAllowed);
    const allowedInKit = compliantKit.filter(isCategoryAllowed);
    const fallbackPool = allowedInPool.length > 0 ? allowedInPool : (pool.length === 0 ? allowedInKit : []);

    // 4.1. Repaso espaciado de preguntas falladas SOLO si cumplen enfriamiento >= 5 turnos y fuera del anillo reciente
    const canRepeatFailedNow =
      canTriggerErrorReview &&
      fallbackPool.length > 0 &&
      !shouldDeferToPrefetchInsteadOfRepeating(
        fallbackPool,
        effectiveExcludeId,
        answeredQuestionIdsRef.current,
        skippedQuestionIdsRef.current
      );

    const allowedScheduledIdx = scheduledErrorReviewsRef.current.findIndex(
      r =>
        r.question.id !== effectiveExcludeId &&
        canServeFailedReviewNow(r.question.id, {
          currentTurn: targetIndex,
          lastShownIds: recent6,
          lastAnsweredTurnById: lastAnsweredTurnByIdRef.current,
          minTurnGap: 5,
        }) &&
        isCategoryAllowed(sanitizeQuestionStructure(r.question, kit.questions))
    );
    if (allowedScheduledIdx !== -1 && canRepeatFailedNow) {
      const [pendingReview] = scheduledErrorReviewsRef.current.splice(allowedScheduledIdx, 1);
      lastErrorReviewTriggerIndexRef.current = targetIndex;
      scheduledErrorReviewsRef.current.forEach((item, idx) => {
        item.targetIndex = Math.max(item.targetIndex, targetIndex + 3 + idx * 3);
      });
      return finalizeQuestionSelection(pendingReview.question);
    }

    const failedUnmastered = canRepeatFailedNow
      ? pool.filter(
          q =>
            q.id !== effectiveExcludeId &&
            !isQuestionCorrectlyAnswered(q.id) &&
            canServeFailedReviewNow(q.id, {
              currentTurn: targetIndex,
              lastShownIds: recent6,
              lastAnsweredTurnById: lastAnsweredTurnByIdRef.current,
              minTurnGap: 5,
            }) &&
            isCategoryAllowed(q)
        )
      : [];
    if (failedUnmastered.length > 0) {
      failedUnmastered.sort((a, b) => {
        const penA = calculateInterleavingPenalty(
          a,
          extractQuestionStemTokens(a, kit.title),
          extractQuestionSemanticTokens(a, kit.title),
          deriveGranularSubtopic(a, kit.title),
          recentSignaturesRef.current,
          4,
          {
            sourceChunkId: a.sourceChunkId,
            sectionIndex: getQuestionSectionIndex(a),
            pageOrSlide: a.sourcePageOrSlide,
          }
        );
        const penB = calculateInterleavingPenalty(
          b,
          extractQuestionStemTokens(b, kit.title),
          extractQuestionSemanticTokens(b, kit.title),
          deriveGranularSubtopic(b, kit.title),
          recentSignaturesRef.current,
          4,
          {
            sourceChunkId: b.sourceChunkId,
            sectionIndex: getQuestionSectionIndex(b),
            pageOrSlide: b.sourcePageOrSlide,
          }
        );
        return penA - penB;
      });
      return finalizeQuestionSelection(failedUnmastered[0]);
    }

    // 4.2. Cuando ya no quedan preguntas inéditas ni falladas elegibles tras >= 5 turnos:
    // esperar limpiamente al nuevo lote rápido de IA (nunca hacer ping-pong Q1<->Q2).
    if (fallbackPool.length === 0) {
      checkAndPrefetchQuestions(targetLevel, targetIndex, true);
      return {
        id: 'thea-placeholder-loading',
        question: allowedInKit.length === 0
          ? 'Generando preguntas del tipo seleccionado...'
          : `Preparando nuevas preguntas de Nivel ${targetLevel}...`,
        options: ['Cargando material...', 'Sintetizando conceptos...', 'Generando alternativas...', 'Preparando opciones...'],
        correctIndex: 0,
        explanation: 'Preparando preguntas filtradas.',
        difficulty: targetDiff,
        topic: 'General',
        type: 'multiple-choice',
      };
    }

    // Disparar recarga en segundo plano sin abrir el modal de "Nivel Superado" hasta cumplir el objetivo real del nivel
    checkAndPrefetchQuestions(targetLevel, targetIndex, true);

    // En modo fijo, si se agotaron las preguntas de esta dificultad mientras carga el nuevo lote, esperar al lote fresco en vez de repetir
    if (isFixedDifficulty && allowedInPool.length === 0) {
      return {
        id: 'thea-placeholder-loading',
        question: `Preparando nuevas preguntas de Nivel ${targetLevel}...`,
        options: ['Cargando material...', 'Sintetizando conceptos...', 'Generando alternativas...', 'Preparando opciones...'],
        correctIndex: 0,
        explanation: 'Preparando preguntas del nivel seleccionado.',
        difficulty: targetDiff,
        topic: 'General',
        type: 'multiple-choice',
      };
    }

    // Retorno seguro únicamente si existen preguntas aún no consumidas; si todas fueron respondidas/saltadas, esperar al nuevo lote
    const nonSameFallback = effectiveExcludeId
      ? fallbackPool.filter(q => q.id !== effectiveExcludeId)
      : fallbackPool;

    if (
      nonSameFallback.length === 0 ||
      shouldDeferToPrefetchInsteadOfRepeating(
        fallbackPool,
        effectiveExcludeId,
        answeredQuestionIdsRef.current,
        skippedQuestionIdsRef.current
      )
    ) {
      checkAndPrefetchQuestions(targetLevel, targetIndex, true);
      return {
        id: 'thea-placeholder-loading',
        question: 'Sintetizando nuevas preguntas variadas del documento...',
        options: ['Cargando material...', 'Sintetizando conceptos...', 'Generando alternativas...', 'Preparando opciones...'],
        correctIndex: 0,
        explanation: 'Preparando preguntas nuevas del documento.',
        difficulty: targetDiff,
        topic: 'General',
        type: 'multiple-choice',
      };
    }

    const newestFirstHistoryQIds = (historyRef.current || [])
      .map((h: any) => h?.questionId)
      .filter(Boolean);

    const bestCandidate =
      pickLeastRecentlySeenQuestion(
        nonSameFallback,
        newestFirstHistoryQIds,
        effectiveExcludeId,
        seenQuestionIdsRef.current,
        recent6
      ) || nonSameFallback[0];

    return finalizeQuestionSelection(bestCandidate);
  }, [kit.questions, kit.title, difficultyMode, socraticProfile, typeFilters, selectedSectionIndices, isCategoryAllowed, getCategoryForQuestion, getQuestionSectionIndex, adaptQuestionToCategory, isFalseConceptQuestion, checkAndPrefetchQuestions, isQuestionAnswered, isQuestionCorrectlyAnswered, recordQuestionShown]);

  // Pregunta activa fijada en estado: NUNCA cambia por efectos secundarios en segundo plano
  const [currentQuestion, setCurrentQuestion] = useState<Question>(() => {
    if (savedSession?.errorQueue && savedSession.errorQueue.length > 0 && savedSession.isReinforcementMode) {
      const sanitizedErrQ = sanitizeQuestionStructure(savedSession.errorQueue[0], kit.questions);
      if (isQuestionCompliantWithStandard(sanitizedErrQ) && isQuestionAllowedByFilters(sanitizedErrQ, typeFilters)) {
        return sanitizedErrQ;
      }
    }

    const wasAnswered = Boolean(savedSession?.isAnswered);
    const prevQId = savedSession?.currentQuestion?.id || savedSession?.currentQuestionId;

    // Caso 1: La pregunta NO estaba respondida previamente.
    // Preservar exactamente la misma pregunta válida para que el usuario pueda continuar justo donde se quedó.
    if (
      !wasAnswered &&
      prevQId &&
      prevQId !== 'thea-placeholder-loading' &&
      !isQuestionAnswered(prevQId) &&
      !isQuestionCorrectlyAnswered(prevQId) &&
      !skippedQuestionIdsRef.current.has(prevQId)
    ) {
      if (savedSession?.currentQuestion && savedSession.currentQuestion.id) {
        const currQ = savedSession.currentQuestion;
        const rawId = normalizeQId(currQ.id);
        const found = kit.questions?.find(q => q.id === currQ.id) || kit.questions?.find(q => q.id === rawId);
        const sanitizedFound = sanitizeQuestionStructure(found || currQ, kit.questions);
        if (isQuestionCompliantWithStandard(sanitizedFound) && isQuestionAllowedByFilters(sanitizedFound, typeFilters)) {
          return sanitizedFound;
        }
      }
      if (savedSession?.currentQuestionId && kit.questions && kit.questions.length > 0) {
        const rawId = normalizeQId(savedSession.currentQuestionId);
        const found = kit.questions.find(q => q.id === savedSession.currentQuestionId) || kit.questions.find(q => q.id === rawId);
        if (found) {
          const sanitizedFound = sanitizeQuestionStructure(found, kit.questions);
          if (isQuestionCompliantWithStandard(sanitizedFound) && isQuestionAllowedByFilters(sanitizedFound, typeFilters)) {
            return sanitizedFound;
          }
        }
      }
    }

    if (!kit.questions || kit.questions.length === 0) {
      return {
        id: 'thea-placeholder-loading',
        question: 'Cargando preguntas de estudio...',
        options: ['Cargando material...', 'Sintetizando conceptos...', 'Generando alternativas...', 'Preparando opciones...'],
        correctIndex: 0,
        explanation: 'Preparando el kit de estudio.',
        difficulty: 'easy',
        topic: 'General',
        type: 'multiple-choice',
      };
    }

    const practiceLevel = (savedSession as any)?.activePracticeLevel || (savedSession?.level as 1 | 2 | 3) || 1;

    // Caso 2: Si ya estaba respondida o la pregunta en caché no cumple el estándar de calidad, avanzar a una pregunta válida
    const nextQ = resolveNextQuestion(
      practiceLevel,
      (savedSession?.currentIndex || 0) + (wasAnswered ? 1 : 0),
      false,
      [],
      prevQId
    );
    if (nextQ && nextQ.id !== 'thea-placeholder-loading' && isQuestionCompliantWithStandard(nextQ) && isQuestionAllowedByFilters(nextQ, typeFilters)) {
      return sanitizeQuestionStructure(nextQ, kit.questions);
    }

    const compliantAll = filterQuestionsByTypeFilters(filterCompliantQuestions(kit.questions), typeFilters);
    if (compliantAll.length === 0) {
      return {
        id: 'thea-placeholder-loading',
        question: kit.questions?.length ? 'Generando preguntas del tipo seleccionado...' : 'Cargando preguntas limpias y verificadas...',
        options: ['Cargando material...', 'Sintetizando conceptos...', 'Generando alternativas...', 'Preparando opciones...'],
        correctIndex: 0,
        explanation: 'Preparando el kit de estudio.',
        difficulty: 'easy',
        topic: 'General',
        type: 'multiple-choice',
      };
    }
    const baseSource = compliantAll;
    const targetDiff = practiceLevel === 1 ? 'easy' : practiceLevel === 2 ? 'medium' : 'hard';
    const isFixedInitDiff = difficultyMode !== 'auto';
    const sectionFilteredBase =
      selectedSectionIndices.length > 0
        ? baseSource.filter(q => selectedSectionIndices.includes(getQuestionSectionIndex(q)))
        : baseSource;
    const pool = sectionFilteredBase.filter(q => (q.difficulty || 'easy') === targetDiff);
    const finalPool = pool.length > 0 ? pool : (isFixedInitDiff ? [] : sectionFilteredBase);
    const activeCategories: (keyof SmartStudyTypeFilters)[] = (
      ['multipleChoice', 'shortAnswer', 'trueFalse', 'practical'] as (keyof SmartStudyTypeFilters)[]
    ).filter(cat => typeFilters[cat]);
    const safeActiveCategories = activeCategories.length > 0 ? activeCategories : (['multipleChoice'] as (keyof SmartStudyTypeFilters)[]);

    // Aleatorio puro no respondido desde el primer segundo; si todo está respondido, esperar nuevo bloque
    const unansPool = finalPool.filter(
      q => !isQuestionAnswered(q.id) && !skippedQuestionIdsRef.current.has(q.id)
    );
    if (unansPool.length === 0) {
      return {
        id: 'thea-placeholder-loading',
        question: 'Sintetizando nuevas preguntas variadas del documento...',
        options: ['Cargando material...', 'Sintetizando conceptos...', 'Generando alternativas...', 'Preparando opciones...'],
        correctIndex: 0,
        explanation: 'Preparando preguntas nuevas del documento.',
        difficulty: targetDiff,
        topic: 'General',
        type: 'multiple-choice',
      };
    }
    const randomCat = safeActiveCategories[Math.floor(Math.random() * safeActiveCategories.length)];
    const matchingCatQ = unansPool.find(q => getCategoryForQuestion(q) === randomCat);
    const raw = matchingCatQ || unansPool[Math.floor(Math.random() * unansPool.length)];
    return sanitizeQuestionStructure(raw, kit.questions);
  });

  const purgedKitReplenishRef = useRef<string>('');
  const purgedKitCheckedRef = useRef<string>('');

  // Purgar del kit cualquier pregunta heredada no conforme o sintética (una sola vez por kit)
  // y si el kit queda sin preguntas válidas, disparar generación exclusivamente con IA real (nunca plantillas mecánicas).
  useEffect(() => {
    if (isHydratingQuestions) return;
    const rawQuestions = Array.isArray(kit.questions) ? kit.questions : [];
    const hasBaseContent = Boolean(
      (kit?.sourceText && kit.sourceText.trim().length > 30) ||
      (kit?.chunks && kit.chunks.length > 0) ||
      (kit?.sourceMaterials && kit.sourceMaterials.length > 0)
    );

    if (rawQuestions.length > 0) {
      if (purgedKitCheckedRef.current === kit.id) return;
      purgedKitCheckedRef.current = kit.id;
      const compliant = compliantKitQuestions;
      if (compliant.length < rawQuestions.length && onUpdateKit) {
        onUpdateKit({
          ...kit,
          questions: compliant,
        });
      }
      if (compliant.length === 0 && hasBaseContent && purgedKitReplenishRef.current !== kit.id && !getGroqQuotaGateStatus(false).allInCooldown) {
        purgedKitReplenishRef.current = kit.id;
        void checkAndPrefetchQuestions(activePracticeLevel, 0, { isManualAction: false });
      }
      return;
    }

    if (hasBaseContent && purgedKitReplenishRef.current !== kit.id && !getGroqQuotaGateStatus(false).allInCooldown) {
      purgedKitReplenishRef.current = kit.id;
      void checkAndPrefetchQuestions(activePracticeLevel, 0, { isManualAction: false });
    }
  }, [kit.id, isHydratingQuestions, kit.questions, kit.sourceText, kit.chunks, kit.sourceMaterials, compliantKitQuestions, onUpdateKit, activePracticeLevel, checkAndPrefetchQuestions]);

  // Auto-reemplazar cualquier pregunta activa inválida heredada de caché antigua
  useEffect(() => {
    if (!currentQuestion || currentQuestion.id === 'thea-placeholder-loading') return;
    if (explainStrictGeneratedQuestionLogicalDefect(currentQuestion) === null) return;

    const compliantCount = compliantKitQuestions.length;
    if (compliantCount > 0) {
      const replacement = resolveNextQuestion(activePracticeLevel, currentIndex, false, [], currentQuestion.id);
      if (replacement && replacement.id !== currentQuestion.id) {
        skipNextQuestionResetRef.current = true;
        setCurrentQuestion(replacement);
      }
    } else {
      skipNextQuestionResetRef.current = true;
      setCurrentQuestion({
        id: 'thea-placeholder-loading',
        question: 'Cargando preguntas limpias y verificadas...',
        options: ['Cargando material...', 'Sintetizando conceptos...', 'Generando alternativas...', 'Preparando opciones...'],
        correctIndex: 0,
        explanation: 'Preparando el kit de estudio.',
        difficulty: 'easy',
        topic: 'General',
        type: 'multiple-choice',
      });
      void checkAndPrefetchQuestions(activePracticeLevel, 0, false);
    }
  }, [currentQuestion, kit.questions, activePracticeLevel, currentIndex, resolveNextQuestion, checkAndPrefetchQuestions]);

  // Hidratar pregunta activa si el kit llega asíncronamente con preguntas completas
  useEffect(() => {
    if (kit.questions && kit.questions.length > 0) {
      if (!currentQuestion || currentQuestion.id === 'thea-placeholder-loading') {
        const wasAnswered = Boolean(savedSession?.isAnswered);
        const prevQId = savedSession?.currentQuestion?.id || savedSession?.currentQuestionId;

        if (
          !hasUserInteractedRef.current &&
          !wasAnswered &&
          prevQId &&
          prevQId !== 'thea-placeholder-loading' &&
          !isQuestionAnswered(prevQId) &&
          !isQuestionCorrectlyAnswered(prevQId) &&
          !skippedQuestionIdsRef.current.has(prevQId)
        ) {
          if (savedSession?.currentQuestion && savedSession.currentQuestion.id) {
            const currQ = savedSession.currentQuestion;
            const rawId = normalizeQId(currQ.id);
            const matched = kit.questions.find(q => q.id === currQ.id) || kit.questions.find(q => q.id === rawId) || currQ;
            const sanitizedMatched = sanitizeQuestionStructure(matched, kit.questions);
            if (
              !isQuestionAnswered(sanitizedMatched.id) &&
              !isQuestionCorrectlyAnswered(sanitizedMatched.id) &&
              !skippedQuestionIdsRef.current.has(sanitizedMatched.id) &&
              isQuestionCompliantWithStandard(sanitizedMatched) &&
              isQuestionAllowedByFilters(sanitizedMatched, typeFilters)
            ) {
              skipNextQuestionResetRef.current = true;
              setCurrentQuestion(sanitizedMatched);
              return;
            }
          }
          if (savedSession?.currentQuestionId) {
            const rawId = normalizeQId(savedSession.currentQuestionId);
            const found = kit.questions.find(q => q.id === savedSession.currentQuestionId) || kit.questions.find(q => q.id === rawId);
            if (found) {
              const sanitizedFound = sanitizeQuestionStructure(found, kit.questions);
              if (
                !isQuestionAnswered(sanitizedFound.id) &&
                !isQuestionCorrectlyAnswered(sanitizedFound.id) &&
                !skippedQuestionIdsRef.current.has(sanitizedFound.id) &&
                isQuestionCompliantWithStandard(sanitizedFound) &&
                isQuestionAllowedByFilters(sanitizedFound, typeFilters)
              ) {
                skipNextQuestionResetRef.current = true;
                setCurrentQuestion(sanitizedFound);
                return;
              }
            }
          }
        }

        const practiceLevel = activePracticeLevel || level || 1;
        const excludeHydrateId =
          prevQId && prevQId !== 'thea-placeholder-loading'
            ? prevQId
            : lastQId.current && lastQId.current !== 'thea-placeholder-loading'
            ? lastQId.current
            : undefined;
        const nextQ = resolveNextQuestion(practiceLevel, currentIndex, false, [], excludeHydrateId);
        if (
          nextQ &&
          canExitLoadingPlaceholderWithQuestion(nextQ, {
            isAnswered: isQuestionAnswered,
            isCorrectlyAnswered: isQuestionCorrectlyAnswered,
            isSkipped: (id) => skippedQuestionIdsRef.current.has(id),
          }) &&
          isQuestionAllowedByFilters(nextQ, typeFilters)
        ) {
          const sanitizedNext = sanitizeQuestionStructure(nextQ, kit.questions);
          skipNextQuestionResetRef.current = true;
          setCurrentQuestion(sanitizedNext);
          lastQId.current = sanitizedNext.id;
          recordQuestionShown(sanitizedNext.id);
          return;
        }

        const compliantHydratedPool = filterQuestionsByTypeFilters(filterCompliantQuestions(kit.questions), typeFilters);
        if (compliantHydratedPool.length === 0) return;

        const targetDiff = practiceLevel === 1 ? 'easy' : practiceLevel === 2 ? 'medium' : 'hard';
        const sectionHydratedPool =
          selectedSectionIndices.length > 0
            ? compliantHydratedPool.filter(q => selectedSectionIndices.includes(getQuestionSectionIndex(q)))
            : compliantHydratedPool;
        const pool = sectionHydratedPool.filter(q => (q.difficulty || 'easy') === targetDiff);
        const finalPool = pool.length > 0 ? pool : (difficultyMode === 'auto' ? sectionHydratedPool : []);
        const excludePrevId = lastQId.current && lastQId.current !== 'thea-placeholder-loading' ? lastQId.current : undefined;
        const nonSamePool = excludePrevId ? finalPool.filter(q => q.id !== excludePrevId) : finalPool;
        const unans = nonSamePool.find(q =>
          canExitLoadingPlaceholderWithQuestion(q, {
            isAnswered: isQuestionAnswered,
            isCorrectlyAnswered: isQuestionCorrectlyAnswered,
            isSkipped: (id) => skippedQuestionIdsRef.current.has(id),
          })
        );
        if (unans) {
          const sanitized = sanitizeQuestionStructure(unans, kit.questions);
          skipNextQuestionResetRef.current = true;
          setCurrentQuestion(sanitized);
          lastQId.current = sanitized.id;
          recordQuestionShown(sanitized.id);
          resetQuestionAnswerState(sanitized);
        }
      }
    }
  }, [kit.questions, currentQuestion?.id, activePracticeLevel, level, typeFilters]);

  // Si la pregunta actual restaurada o cargada era de tipo image-labeling o esquema con etiquetas, sanitizar de inmediato
  useEffect(() => {
    if (currentQuestion) {
      const isBad =
        currentQuestion.type === 'image-labeling' ||
        Boolean((currentQuestion as any).imageHotspots) ||
        Boolean((currentQuestion as any).etiquetas_diagrama) ||
        Boolean((currentQuestion as any).imageWordBank) ||
        Boolean((currentQuestion as any).diagramTitle) ||
        /cuadro de texto del banco|punto correspondiente del esquema|ubica las etapas del algoritmo terap[eé]utico para la diabetes tipo 2|esquema de terapia escalonada dm2/i.test(currentQuestion.question || '') ||
        Boolean(currentQuestion.sourceAsset && (
          (currentQuestion.sourceAsset.caption || '').toLowerCase().includes('capítulo') ||
          (currentQuestion.sourceAsset.caption || '').toLowerCase().includes('capitulo') ||
          (currentQuestion.sourceAsset.caption || '').toLowerCase().includes('sección') ||
          (currentQuestion.sourceAsset.caption || '').toLowerCase().includes('seccion') ||
          (currentQuestion.sourceAsset.caption || '').toLowerCase().includes('metabolismo') ||
          (currentQuestion.sourceAsset.caption || '').toLowerCase().includes('fármaco') ||
          (currentQuestion.sourceAsset.caption || '').toLowerCase().includes('farmaco') ||
          (currentQuestion.sourceAsset.caption || '').toLowerCase().includes('página') ||
          (currentQuestion.sourceAsset.caption || '').toLowerCase().includes('pagina') ||
          (currentQuestion.sourceAsset as any).type === 'page'
        ));
      if (isBad) {
        setCurrentQuestion(sanitizeQuestionStructure(currentQuestion, kit.questions));
      }
    }
  }, [currentQuestion?.id, currentQuestion?.type, kit.questions]);

  currentQuestionRef.current = currentQuestion;

  const currentQ: Question = useMemo(() => {
    return sanitizeQuestionStructure(currentQuestion, kit.questions);
  }, [currentQuestion]);
  if (!lastQId.current && currentQ?.id) {
    lastQId.current = currentQ.id;
  }

  const isLoaderVisible = isGeneratingTargeted || currentQ.id === 'thea-placeholder-loading';
  const isQuotaPaused = quotaCooldownUntilMs > Date.now() && quotaRemainingMs > 0;

  // Sincronizar enfriamiento global de Groq al entrar en la pantalla de carga o espera
  useEffect(() => {
    if (!isLoaderVisible) return;
    const gate = getGroqQuotaGateStatus(false);
    if (gate.allInCooldown && gate.cooldownUntilMs > Date.now()) {
      setQuotaCooldownUntilMs(prev => Math.max(prev, gate.cooldownUntilMs));
      setIsDailyQuotaExhausted(gate.isDailyQuotaExhausted);
    }
  }, [isLoaderVisible, kit.id]);

  // Watchdog anti-bloqueo cuando estamos en 'thea-placeholder-loading':
  // sincroniza pausa por cuota (A3), respeta el tope automático de sesión o reintenta tras enfriamiento de 8s.
  useEffect(() => {
    if (
      currentQ.id !== 'thea-placeholder-loading' ||
      isPrefetching ||
      isGeneratingTargeted ||
      Boolean(prefetchError) ||
      isQuotaPaused
    ) {
      return;
    }

    const gate = getGroqQuotaGateStatus(false);
    if (gate.allInCooldown && gate.cooldownUntilMs > Date.now()) {
      setQuotaCooldownUntilMs(prev => Math.max(prev, gate.cooldownUntilMs));
      setIsDailyQuotaExhausted(gate.isDailyQuotaExhausted);
      return;
    }

    const targetWaitMs = lastAttemptFailedWith429Ref.current ? 8100 : 1800;
    const elapsedSinceLast =
      lastPrefetchAttemptAtRef.current > 0
        ? Math.max(0, Date.now() - lastPrefetchAttemptAtRef.current)
        : targetWaitMs;
    const remainingWaitMs = Math.max(200, targetWaitMs - elapsedSinceLast);

    const timer = setTimeout(() => {
      void checkAndPrefetchQuestionsRef.current(activePracticeLevel, currentIndex, {
        isManualAction: false,
      });
    }, remainingWaitMs);

    return () => clearTimeout(timer);
  }, [
    currentQ.id,
    isPrefetching,
    isGeneratingTargeted,
    prefetchError,
    isQuotaPaused,
    kit.id,
    activePracticeLevel,
    currentIndex,
  ]);

  // Cuenta regresiva en vivo estilo OutOfQuestionsView (setTimeout + requestAnimationFrame, 0 jank)
  useEffect(() => {
    if (quotaCooldownUntilMs <= Date.now()) {
      setQuotaRemainingMs(0);
      return;
    }
    let rafId: number | null = null;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;

    const tick = () => {
      if (cancelled) return;
      const remaining = Math.max(0, quotaCooldownUntilMs - Date.now());
      setQuotaRemainingMs(remaining);
      if (remaining <= 0) {
        setQuotaCooldownUntilMs(0);
        setIsDailyQuotaExhausted(false);
        return;
      }
      const msToNextSecond = remaining % 1000 || 1000;
      timeoutId = setTimeout(() => {
        rafId = requestAnimationFrame(tick);
      }, Math.min(1000, msToNextSecond));
    };

    tick();
    return () => {
      cancelled = true;
      if (timeoutId !== null) clearTimeout(timeoutId);
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [quotaCooldownUntilMs]);

  // Progreso orbital suave 0% -> 94% (máximo 99% hasta resolver) acelerado por GPU
  useEffect(() => {
    if (!isLoaderVisible || isQuotaPaused || (prefetchError && !isGeneratingTargeted && !isPrefetching)) {
      if (!isLoaderVisible) {
        setLoaderProgress(0);
      }
      return;
    }
    let rafId = 0;
    const startedAt = performance.now();

    const step = (now: number) => {
      const elapsedSec = Math.max(0, (now - startedAt) / 1000);
      let pct: number;
      if (elapsedSec <= 2.2) {
        const t = elapsedSec / 2.2;
        pct = 65 * (1 - Math.pow(1 - t, 3));
      } else if (elapsedSec <= 10.5) {
        const t = (elapsedSec - 2.2) / 8.3;
        pct = 65 + 29 * (1 - Math.pow(1 - t, 2));
      } else {
        const tail = 1 - Math.exp(-(elapsedSec - 10.5) / 14);
        pct = 94 + 5 * tail;
      }
      setLoaderProgress(Math.min(99, pct));
      rafId = requestAnimationFrame(step);
    };

    setLoaderProgress(2);
    rafId = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(rafId);
    };
  }, [isLoaderVisible, isQuotaPaused, isGeneratingTargeted, isPrefetching, prefetchError]);

  // Cuando se aplican nuevos filtros de formato (al confirmar "Generar"), reemplazar si la pregunta activa ya no coincide.
  // No incluye `showConfigDrawer` en deps para que cerrar con Cancelar/X jamás sustituya preguntas ni llame a la IA.
  useEffect(() => {
    if (!currentQ || showConfigDrawer || isGeneratingTargeted) return;
    const compliantAllowed = filterQuestionsByTypeFilters(compliantKitQuestions, typeFilters);

    if (currentQ.id === 'thea-placeholder-loading') {
      if (compliantAllowed.length > 0) {
        const excludeLoaderId =
          lastQId.current && lastQId.current !== 'thea-placeholder-loading' ? lastQId.current : undefined;
        const nextQ = resolveNextQuestion(activePracticeLevel, currentIndex, false, [], excludeLoaderId);
        if (
          nextQ &&
          canExitLoadingPlaceholderWithQuestion(nextQ, {
            isAnswered: isQuestionAnswered,
            isCorrectlyAnswered: isQuestionCorrectlyAnswered,
            isSkipped: (id) => skippedQuestionIdsRef.current.has(id),
          }) &&
          isQuestionAllowedByFilters(nextQ, typeFilters)
        ) {
          skipNextQuestionResetRef.current = true;
          setCurrentQuestion(nextQ);
          lastQId.current = nextQ.id;
          recordQuestionShown(nextQ.id);
          resetQuestionAnswerState(nextQ);
        }
      } else if (kit.questions && kit.questions.length > 0) {
        void checkAndPrefetchQuestions(activePracticeLevel, currentIndex, true);
      }
      return;
    }

    if (isAnswered || isQuestionAllowedByFilters(currentQ, typeFilters)) return;

    const alt = resolveNextQuestion(activePracticeLevel, currentIndex, false, [], currentQ.id);
    if (alt && alt.id !== 'thea-placeholder-loading' && alt.id !== currentQ.id && isQuestionAllowedByFilters(alt, typeFilters)) {
      skipNextQuestionResetRef.current = true;
      setCurrentQuestion(alt);
      resetQuestionAnswerState(alt);
    } else if (compliantAllowed.length > 0) {
      const targetDiffForFilter = activePracticeLevel === 1 ? 'easy' : activePracticeLevel === 2 ? 'medium' : 'hard';
      const isFixedFilterDiff = difficultyMode !== 'auto';
      const candidate = compliantAllowed.find(
        q =>
          q.id !== currentQ.id &&
          (!isFixedFilterDiff || (q.difficulty || 'easy') === targetDiffForFilter) &&
          (selectedSectionIndices.length === 0 || selectedSectionIndices.includes(getQuestionSectionIndex(q))) &&
          !isQuestionAnswered(q.id) &&
          !skippedQuestionIdsRef.current.has(q.id)
      );
      if (candidate) {
        const sanitized = sanitizeQuestionStructure(candidate, kit.questions);
        skipNextQuestionResetRef.current = true;
        setCurrentQuestion(sanitized);
        resetQuestionAnswerState(sanitized);
      } else {
        skipNextQuestionResetRef.current = true;
        setCurrentQuestion({
          id: 'thea-placeholder-loading',
          question: 'Generando preguntas del tipo seleccionado...',
          options: ['Cargando material...', 'Sintetizando conceptos...', 'Generando alternativas...', 'Preparando opciones...'],
          correctIndex: 0,
          explanation: 'Preparando preguntas filtradas.',
          difficulty: activePracticeLevel === 1 ? 'easy' : activePracticeLevel === 2 ? 'medium' : 'hard',
          topic: 'General',
          type: 'multiple-choice',
        });
        void checkAndPrefetchQuestions(activePracticeLevel, currentIndex, true);
      }
    } else {
      skipNextQuestionResetRef.current = true;
      setCurrentQuestion({
        id: 'thea-placeholder-loading',
        question: 'Generando preguntas del tipo seleccionado...',
        options: ['Cargando material...', 'Sintetizando conceptos...', 'Generando alternativas...', 'Preparando opciones...'],
        correctIndex: 0,
        explanation: 'Preparando preguntas filtradas.',
        difficulty: 'easy',
        topic: 'General',
        type: 'multiple-choice',
      });
      void checkAndPrefetchQuestions(activePracticeLevel, currentIndex, true);
    }
  }, [typeFilters, isGeneratingTargeted, currentQ, isAnswered, kit.questions, activePracticeLevel, currentIndex, resolveNextQuestion, checkAndPrefetchQuestions, isQuestionAnswered]);

  // Carga bajo demanda ultra-ligera de imagen especifica si la pregunta actual la requiere (cero consumo de RAM en kits)
  const [activeAssetDataUrl, setActiveAssetDataUrl] = useState<string | null>(null);

  useEffect(() => {
    let isCancelled = false;
    if (currentQ?.sourceAsset?.id && !currentQ.sourceAsset.dataUrl) {
      getAssetById(currentQ.sourceAsset.id).then(a => {
        if (!isCancelled && a?.dataUrl) {
          setActiveAssetDataUrl(a.dataUrl);
        }
      }).catch(() => {});
    } else {
      setActiveAssetDataUrl(currentQ?.sourceAsset?.dataUrl || null);
    }
    return () => { isCancelled = true; };
  }, [currentQ?.id, currentQ?.sourceAsset?.id, currentQ?.sourceAsset?.dataUrl]);

  // Regla estricta para adjuntar imágenes a las preguntas individuales
  const isImageStrictlyNecessary = (q: Question): boolean => {
    if (!q || !q.sourceAsset) return false;
    const hasData = Boolean(activeAssetDataUrl || q.sourceAsset.dataUrl || q.sourceAsset.id);
    if (!hasData) return false;

    // Descartar fotos de páginas escaneadas o capturas de texto de libros (no son diagramas conceptuales nítidos)
    const caption = (q.sourceAsset.caption || '').toLowerCase();
    const isBookPageScan =
      caption.includes('capítulo') ||
      caption.includes('capitulo') ||
      caption.includes('página') ||
      caption.includes('pagina') ||
      caption.includes('texto') ||
      caption.includes('documento') ||
      caption.includes('sección') ||
      caption.includes('seccion') ||
      caption.includes('metabolismo') ||
      caption.includes('fármaco') ||
      caption.includes('farmaco') ||
      (q.sourceAsset as any).type === 'page' ||
      /p[aá]g|secci[oó]n|cap[ií]tulo|doc/i.test(caption);
    if (isBookPageScan) return false;

    // Si la pregunta es sobre algoritmo o esquema de texto de libro, nunca adjuntar imagen de página
    if (/cuadro de texto del banco|punto correspondiente del esquema|etapas del algoritmo|diabetes tipo 2|esquema de terapia/i.test(q.question || '')) {
      return false;
    }

    const combined = ((q.question || '') + ' ' + (q.explanation || '')).toLowerCase();
    return /\b(según el esquema|en la figura|observa la imagen|en el gráfico|diagrama adjunto|tabla adjunta|en la tabla|en la imagen|como se muestra en la figura|ilustrado en el esquema)\b/i.test(combined);
  };

  const isCurrentQRevealed = useMemo(() => {
    if (!currentQ?.id) return false;
    return revealedQuestionIds.includes(currentQ.id);
  }, [currentQ?.id, revealedQuestionIds]);

  // ── Drag & Drop Resiliency & Normalized State ─────────────────────────────
  const effectiveTemplateSentence = useMemo(() => {
    if (currentQ?.templateSentence && hasBlankPlaceholderOutsideMath(currentQ.templateSentence)) {
      return currentQ.templateSentence;
    }
    if (currentQ?.question && hasBlankPlaceholderOutsideMath(currentQ.question)) {
      return currentQ.question;
    }
    return currentQ?.templateSentence || undefined;
  }, [currentQ?.templateSentence, currentQ?.question]);

  const effectiveBlanksCorrect = useMemo(() => {
    const numSlots = effectiveTemplateSentence
      ? splitTemplateByBlanksOutsideMath(effectiveTemplateSentence).filter(p => p.type === 'blank').length
      : 0;

    let blanks: string[] = [];
    if (Array.isArray(currentQ?.blanksCorrect) && currentQ.blanksCorrect.length > 0) {
      blanks = currentQ.blanksCorrect.map(b => String(b).trim());
    }

    if (numSlots > 0) {
      if (blanks.length === 0) {
        if (currentQ?.wordBank && currentQ.wordBank.length >= numSlots) {
          blanks = currentQ.wordBank.slice(0, numSlots);
        }
      } else if (blanks.length === 1 && numSlots > 1) {
        // Si hay una sola respuesta para múltiples huecos (ej: "10" para {0}, {1}, {2} en regla de los 10)
        blanks = Array(numSlots).fill(blanks[0]);
      } else if (blanks.length < numSlots) {
        // Expandir rellenando con el último elemento si faltan posiciones
        while (blanks.length < numSlots) {
          blanks.push(blanks[blanks.length - 1]);
        }
      }
    }

    return blanks;
  }, [currentQ?.blanksCorrect, effectiveTemplateSentence, currentQ?.wordBank]);

  const effectiveWordBank = useMemo(() => {
    const bank = Array.isArray(currentQ?.wordBank) ? [...currentQ.wordBank] : [];
    const numSlots = effectiveTemplateSentence
      ? splitTemplateByBlanksOutsideMath(effectiveTemplateSentence).filter(p => p.type === 'blank').length
      : effectiveBlanksCorrect.length;

    // Contar cuántas veces se necesita cada token en las respuestas correctas
    const neededCounts = new Map<string, number>();
    effectiveBlanksCorrect.forEach(b => {
      if (b) {
        const key = b.trim().toLowerCase();
        neededCounts.set(key, (neededCounts.get(key) || 0) + 1);
      }
    });

    // Contar cuántas veces está ya presente cada token en el banco
    const currentBankCounts = new Map<string, number>();
    bank.forEach(item => {
      if (item) {
        const key = item.trim().toLowerCase();
        currentBankCounts.set(key, (currentBankCounts.get(key) || 0) + 1);
      }
    });

    // Suplir las fichas faltantes para respetar la multiplicidad requerida
    neededCounts.forEach((needed, key) => {
      const current = currentBankCounts.get(key) || 0;
      if (current < needed) {
        const originalVal = effectiveBlanksCorrect.find(b => b && b.trim().toLowerCase() === key) || key;
        for (let i = 0; i < (needed - current); i++) {
          bank.push(originalVal);
        }
      }
    });

    // Añadir distractores adicionales para garantizar desafío pedagógico
    const defaultDistractors = ['primario', 'secundario', 'crónico', 'agudo', 'sistémico', 'local', 'benigno', 'patológico'];
    for (const dist of defaultDistractors) {
      if (bank.length >= Math.max(numSlots, effectiveBlanksCorrect.length) + 2) break;
      if (!bank.some(item => item.trim().toLowerCase() === dist.toLowerCase())) {
        bank.push(dist);
      }
    }
    return bank;
  }, [currentQ?.wordBank, effectiveBlanksCorrect, effectiveTemplateSentence]);

  const qType = useMemo(() => {
    const baseType = currentQ?.type || 'multiple-choice';
    if (baseType === 'drag-drop') {
      if (effectiveTemplateSentence && hasBlankPlaceholderOutsideMath(effectiveTemplateSentence) && effectiveBlanksCorrect.length > 0) {
        return 'drag-drop';
      }
      return 'multiple-choice';
    }
    if (baseType === 'matching') {
      if (Array.isArray(currentQ?.matchingPairs) && currentQ.matchingPairs.length >= 2) {
        return 'matching';
      }
      return 'multiple-choice';
    }
    if (baseType === 'ordering') {
      if (Array.isArray(currentQ?.orderingItems) && currentQ.orderingItems.length >= 3) {
        return 'ordering';
      }
      return 'multiple-choice';
    }
    if (baseType === 'true-false' && Array.isArray(currentQ?.options) && currentQ.options.length >= 3) {
      return 'multiple-choice';
    }
    return baseType;
  }, [currentQ?.type, currentQ?.options, currentQ?.matchingPairs, currentQ?.orderingItems, effectiveTemplateSentence, effectiveBlanksCorrect]);

  // ── Distribución Equitativa y Aleatoria de Opciones (Misma probabilidad del 25% para cada opción) ──
  const { safeOptions, safeCorrectIndex, safeCorrectIndices } = useMemo(() => {
    if (!currentQ) {
      return {
        safeOptions: [],
        safeCorrectIndex: 0,
        safeCorrectIndices: [0],
      };
    }

    if (qType === 'true-false') {
      const opts = ['Verdadero', 'Falso'];
      const parsedTfIdx = parseCorrectIndex(currentQ.correctIndex, opts, 'true-false');
      const cIdx = parsedTfIdx >= 0 ? parsedTfIdx : 0;
      return {
        safeOptions: opts,
        safeCorrectIndex: cIdx,
        safeCorrectIndices: [cIdx],
      };
    }

    // 1. Obtener opciones base de la pregunta
    let baseOptions: string[] = [];
    if (currentQ.options && Array.isArray(currentQ.options) && currentQ.options.length >= 2) {
      baseOptions = [...currentQ.options];
    } else {
      baseOptions = [
        'Postulado conforme con el marco teórico analizado',
        'Interpretación inconsistente con los hechos descritos',
        'Principio secundario aplicable solo en supuestos atípicos',
        'Concepto no contemplado en el material de estudio'
      ];
    }

    // 2. Determinar índice original de respuesta correcta
    const parsedRawIdx = parseCorrectIndex(currentQ.correctIndex, baseOptions, qType);
    const rawCorrectIdx = parsedRawIdx >= 0 ? parsedRawIdx : 0;
    const rawCorrectIndices = parseCorrectIndices(currentQ.correctIndices, baseOptions);

    if (qType === 'multi-select') {
      const items = baseOptions.map((opt, origIdx) => ({
        text: opt,
        isCorrect: rawCorrectIndices.includes(origIdx),
      }));

      const seedStr = currentQ.id || 'default_seed';
      const shuffled = [...items].sort((a, b) => {
        const hashA = (seedStr + a.text).split('').reduce((acc, c) => acc + c.charCodeAt(0), 0);
        const hashB = (seedStr + b.text).split('').reduce((acc, c) => acc + c.charCodeAt(0), 0);
        return (hashA % 100) - (hashB % 100);
      });

      const newOpts = shuffled.map(s => s.text);
      const newIndices = shuffled
        .map((s, idx) => (s.isCorrect ? idx : -1))
        .filter(idx => idx !== -1);

      return {
        safeOptions: newOpts,
        safeCorrectIndex: newIndices[0] ?? 0,
        safeCorrectIndices: newIndices.length > 0 ? newIndices : [0],
      };
    }

    // 3. Para OPCIÓN MÚLTIPLE:
    // Asignar aleatoriamente la respuesta correcta a CUALQUIERA de las 4 opciones con EXACTAMENTE 25% de probabilidad
    const correctOptionText = baseOptions[rawCorrectIdx] || baseOptions[0];
    const distractorTexts = baseOptions.filter((_, idx) => idx !== rawCorrectIdx);

    // Hash determinista uniforme por pregunta para que sea estable en cada render de esa pregunta
    // pero con distribución matemática equitativa del 25% entre los 4 slots (0, 1, 2, 3)
    let targetSlot = 0;
    if (currentQ.id) {
      let hash = 0;
      const key = `thea_slot_dist_${currentQ.id}_${kit?.id || 'default'}`;
      for (let i = 0; i < key.length; i++) {
        hash = (hash << 5) - hash + key.charCodeAt(i);
        hash |= 0;
      }
      targetSlot = Math.abs(hash) % 4; // 0, 1, 2, 3 con idéntica probabilidad del 25%
    } else {
      targetSlot = Math.floor(Math.random() * 4);
    }

    const finalOptions: string[] = new Array(4);
    finalOptions[targetSlot] = correctOptionText;

    let distractorIdx = 0;
    for (let slot = 0; slot < 4; slot++) {
      if (slot !== targetSlot) {
        finalOptions[slot] = distractorTexts[distractorIdx] || `Alternativa ${slot + 1}`;
        distractorIdx++;
      }
    }

    return {
      safeOptions: finalOptions,
      safeCorrectIndex: targetSlot,
      safeCorrectIndices: [targetSlot],
    };
  }, [currentQ?.id, currentQ?.options, currentQ?.correctIndex, currentQ?.correctIndices, qType, kit?.id]);

  // Guard against initial mount or placeholder/IDB hydration wiping restored question state (refs hoisted above to prevent TDZ)

  useEffect(() => {
    if (!currentQ) return;

    if (isFirstMount.current) {
      isFirstMount.current = false;
      lastQId.current = currentQ?.id || '';
      lastQuestionLoadTimeRef.current = Date.now();
      return;
    }

    if (skipNextQuestionResetRef.current) {
      skipNextQuestionResetRef.current = false;
      lastQId.current = currentQ?.id || '';
      lastQuestionLoadTimeRef.current = Date.now();
      if (currentQ?.id && currentQ.id !== 'thea-placeholder-loading') {
        seenQuestionIdsRef.current.add(currentQ.id);
      }
      return;
    }

    if (
      lastQId.current === 'thea-placeholder-loading' &&
      currentQ?.id &&
      currentQ.id !== 'thea-placeholder-loading'
    ) {
      lastQId.current = currentQ.id;
      lastQuestionLoadTimeRef.current = Date.now();
      seenQuestionIdsRef.current.add(currentQ.id);
      return;
    }

    // Si el ID de la pregunta no cambio, no resetear para preservar respuestas en curso
    if (lastQId.current === currentQ?.id) {
      return;
    }

    lastQId.current = currentQ?.id || '';
    lastQuestionLoadTimeRef.current = Date.now();

    if (currentQ?.id) {
      seenQuestionIdsRef.current.add(currentQ.id);
    }
    questionStartTimeRef.current = Date.now();
    setSelectedOption(null);
    setSelectedMultiIndices([]);
    setActiveMatchingTerm(null);
    setMatchingPairsMap({});
    setMatchingChecked(false);
    setDragDropChecked(false);
    setOrderingChecked(false);
    setCurrentAnswerStatus(null);
    setCurrentAnswerScore(null);
    setShortAnswerInput('');
    setShortAnswerEvalResult(null);
    setIsManuallyOverridden(false);

    if (effectiveBlanksCorrect.length > 0) {
      setPlacedChips(new Array(effectiveBlanksCorrect.length).fill(null));
    } else {
      setPlacedChips([]);
    }

    if (currentQ?.type === 'ordering' && Array.isArray(currentQ.orderingItems) && currentQ.orderingItems.length >= 3) {
      setOrderingOrder(createDeterministicDerangedOrder(currentQ.orderingItems, currentQ.id));
    } else {
      setOrderingOrder([]);
    }

    setIsAnswered(false);
    setIsCurrentCorrect(null);
  }, [currentQ?.id, currentQ?.type, currentQ?.orderingItems, effectiveBlanksCorrect.length]);

  useEffect(() => {
    if (
      qType === 'ordering' &&
      Array.isArray(currentQ?.orderingItems) &&
      currentQ.orderingItems.length >= 3 &&
      orderingOrder.length !== currentQ.orderingItems.length
    ) {
      setOrderingOrder(createDeterministicDerangedOrder(currentQ.orderingItems, `${currentQ.id}_${shuffleSeed}`));
    }
  }, [qType, currentQ?.id, currentQ?.orderingItems, orderingOrder.length, shuffleSeed]);

  const initialSavedQId = savedSession?.currentQuestion?.id || savedSession?.currentQuestionId || '';
  const didResumeSavedUnanswered = Boolean(
    savedSession &&
    !savedSession.isAnswered &&
    initialSavedQId &&
    initialSavedQId !== 'thea-placeholder-loading' &&
    currentQ?.id &&
    (currentQ.id === initialSavedQId || normalizeQId(currentQ.id) === normalizeQId(initialSavedQId))
  );
  if (persistedActiveQIdRef.current === undefined) {
    persistedActiveQIdRef.current = didResumeSavedUnanswered ? currentQ.id : null;
  }

  const currentSessionSignature = buildSessionSignature({
    kitId: kit.id,
    currentIndex,
    level,
    activePracticeLevel,
    currentQuestionId: currentQ?.id,
    isAnswered,
    isCurrentCorrect,
    levelCorrectCount: currentLevelCorrect,
    questionsAnsweredTotal,
    errorQueueLength: errorQueue.length,
    isReinforcementMode,
    answeredCount: answeredQuestionIdsRef.current.size,
    revealedCount: revealedQuestionIds.length,
    selectedOption,
    selectedMultiIndices,
    matchingPairsMap,
    matchingChecked,
    placedChips,
    dragDropChecked,
    orderingOrder,
    orderingChecked,
    shortAnswerInput,
    difficultyMode,
    selectedSectionIndices,
    customDirections,
    activeTab,
    historyFilter,
    historyLevelFilter,
    shuffleSeed,
  });

  latestSessionRef.current = {
    currentIndex,
    level,
    activePracticeLevel,
    currentQuestionId: currentQ?.id,
    currentQuestion: currentQ,
    shortAnswerInput,
    levelCorrectCount: currentLevelCorrect,
    levelCorrectCounts,
    errorQueue,
    scheduledErrorReviews: scheduledErrorReviewsRef.current,
    lastErrorReviewTriggerIndex: lastErrorReviewTriggerIndexRef.current,
    isReinforcementMode,
    selectedOption,
    selectedMultiIndices,
    matchingPairsMap,
    matchingChecked,
    placedChips,
    dragDropChecked,
    orderingOrder,
    orderingChecked,
    difficultyMode,
    selectedSectionIndices,
    customDirections,
    skippedQuestionIds: Array.from(skippedQuestionIdsRef.current).slice(-120),
    isAnswered,
    isCurrentCorrect,
    activeTab,
    history: history.slice(0, 50),
    historyFilter,
    historyLevelFilter,
    questionsAnsweredTotal,
    totalErrorsReinforced,
    socraticProfile,
    revealedQuestionIds,
    seenQuestionIds: Array.from(seenQuestionIdsRef.current).slice(-100),
    answeredQuestionIds: Array.from(answeredQuestionIdsRef.current),
    lastUpdated: sessionTimestampRef.current || Date.now(),
    ...(resetAtRef.current > 0 ? { resetAt: resetAtRef.current } : {}),
    shuffleSeed,
  };

  // Hidratar sesión desde IndexedDB si localStorage aún no la tenía o estaba desactualizado
  useEffect(() => {
    let isCancelled = false;
    pendingIdbHydrationRef.current = !savedSession;

    authService.restoreSmartStudySessionAsync(userId || null, kit.id).then((idbSession) => {
      pendingIdbHydrationRef.current = false;
      if (isCancelled || hasUserInteractedRef.current) return;

      const currentSavedAt = sessionTimestampRef.current || 0;
      const shouldHydrate = Boolean(
        idbSession &&
        (!savedSession || (idbSession.lastUpdated || 0) > currentSavedAt)
      );

      if (shouldHydrate && idbSession) {
        const restoredResetAt = (idbSession as any).resetAt || 0;
        if (restoredResetAt > 0) {
          resetAtRef.current = restoredResetAt;
        }
        const restoredAnswered = new Set<string>();
        const idbAns = (idbSession as any).answeredQuestionIds;
        if (Array.isArray(idbAns)) {
          idbAns.forEach((id: string) => {
            if (id) {
              restoredAnswered.add(id);
              restoredAnswered.add(normalizeQId(id));
            }
          });
        }
        if (Array.isArray(idbSession.history)) {
          idbSession.history.forEach((h: any) => {
            if (h?.questionId) {
              const hEpoch = typeof h.timestampEpoch === 'number' ? h.timestampEpoch : 0;
              if (restoredResetAt > 0 && hEpoch > 0 && hEpoch < restoredResetAt) return;
              if (restoredResetAt > 0 && hEpoch === 0 && Array.isArray(idbAns) && idbAns.length === 0) return;
              restoredAnswered.add(h.questionId);
              restoredAnswered.add(normalizeQId(h.questionId));
            }
          });
        }
        if (idbSession.isAnswered) {
          const lastAnsQId = idbSession.currentQuestion?.id || idbSession.currentQuestionId;
          if (lastAnsQId) {
            restoredAnswered.add(lastAnsQId);
            restoredAnswered.add(normalizeQId(lastAnsQId));
          }
        }
        answeredQuestionIdsRef.current = restoredAnswered;
        const restoredCorrect = new Set<string>();
        if (Array.isArray(idbSession.history)) {
          idbSession.history.forEach((h: any) => {
            if (h && (h.isCorrect || h.correct) && h.questionId) {
              const hEpoch = typeof h.timestampEpoch === 'number' ? h.timestampEpoch : 0;
              if (restoredResetAt > 0 && hEpoch > 0 && hEpoch < restoredResetAt) return;
              if (restoredResetAt > 0 && hEpoch === 0 && Array.isArray(idbAns) && idbAns.length === 0) return;
              restoredCorrect.add(h.questionId);
              restoredCorrect.add(normalizeQId(h.questionId));
            }
          });
        }
        if (idbSession.isAnswered && (idbSession as any)?.isCurrentCorrect) {
          const lastCorrectQId = idbSession.currentQuestion?.id || idbSession.currentQuestionId;
          if (lastCorrectQId) {
            restoredCorrect.add(lastCorrectQId);
            restoredCorrect.add(normalizeQId(lastCorrectQId));
          }
        }
        correctlyAnsweredIdsRef.current = restoredCorrect;

        if (Array.isArray((idbSession as any).seenQuestionIds) || idbSession.currentQuestionId) {
          seenQuestionIdsRef.current = new Set([
            ...((idbSession as any).seenQuestionIds || []),
            ...(idbSession.currentQuestionId ? [idbSession.currentQuestionId] : []),
          ]);
        }
        const idbAntiRepeat = hydrateAntiRepeatStateFromHistory(
          idbSession.history,
          (idbSession.currentIndex || 0) + (idbSession.isAnswered ? 1 : 0),
          !idbSession.isAnswered ? (idbSession.currentQuestion?.id || idbSession.currentQuestionId) : undefined
        );
        recentShownRingRef.current = idbAntiRepeat.lastShownIds;
        lastAnsweredTurnByIdRef.current = idbAntiRepeat.lastAnsweredTurnById;

        const rLevel = Math.max(1, idbSession.level || 1);
        const rActiveLevel = Math.min(3, Math.max(1, (idbSession as any).activePracticeLevel || rLevel)) as 1 | 2 | 3;
        const rCounts: Record<number, number> = (() => {
          if ((idbSession as any).levelCorrectCounts && typeof (idbSession as any).levelCorrectCounts === 'object') {
            return { ...(idbSession as any).levelCorrectCounts };
          }
          const map: Record<number, number> = { 1: 0, 2: 0, 3: 0 };
          for (let lv = 1; lv <= rLevel; lv++) {
            map[lv] = lv < rLevel ? 25 : (idbSession.levelCorrectCount || 0);
          }
          return map;
        })();
        const rSeed = (idbSession as any).shuffleSeed || 1;
        const rErrorQ = filterCompliantQuestions(idbSession.errorQueue || []);
        const rReinforce = Boolean(idbSession.isReinforcementMode);

        setActiveTab(idbSession.activeTab || 'practice');
        setHistory((idbSession.history || []).slice(0, 50));
        setHistoryFilter((idbSession.historyFilter as 'all' | 'correct' | 'incorrect' | 'skipped') || 'all');
        setHistoryLevelFilter(idbSession.historyLevelFilter ?? 'all');
        setShuffleSeed(rSeed);
        setLevel(rLevel);
        setLevelCorrectCounts(rCounts);
        setLevelCorrectCount(idbSession.levelCorrectCount || 0);
        setActivePracticeLevel(rActiveLevel);
        setTargetLevel(rActiveLevel);
        if (idbSession.difficultyMode) {
          setDifficultyMode(idbSession.difficultyMode);
        }
        if (Array.isArray(idbSession.selectedSectionIndices)) {
          setSelectedSectionIndices(idbSession.selectedSectionIndices);
        }
        if (typeof idbSession.customDirections === 'string') {
          setCustomDirections(idbSession.customDirections.slice(0, 400));
        }
        if (Array.isArray(idbSession.skippedQuestionIds)) {
          idbSession.skippedQuestionIds.forEach((id: string) => {
            if (id) skippedQuestionIdsRef.current.add(id);
          });
        }
        setErrorQueue(rErrorQ);
        if (Array.isArray(idbSession.scheduledErrorReviews) && scheduledErrorReviewsRef.current.length === 0) {
          scheduledErrorReviewsRef.current = idbSession.scheduledErrorReviews.filter(
            item => item?.question && isQuestionCompliantWithStandard(sanitizeQuestionStructure(item.question, kit.questions))
          );
        }
        if (typeof idbSession.lastErrorReviewTriggerIndex === 'number' && lastErrorReviewTriggerIndexRef.current === -999) {
          lastErrorReviewTriggerIndexRef.current = idbSession.lastErrorReviewTriggerIndex;
        }
        setIsReinforcementMode(rReinforce);
        setQuestionsAnsweredTotal(idbSession.questionsAnsweredTotal || 0);
        setTotalErrorsReinforced(idbSession.totalErrorsReinforced || 0);
        if ((idbSession as any).socraticProfile) {
          setSocraticProfile((idbSession as any).socraticProfile);
        }

        const wasIdbAnswered = Boolean(idbSession.isAnswered);
        const idbQId = idbSession.currentQuestion?.id || idbSession.currentQuestionId;
        let resolvedQ: Question | null = null;
        let wasIdbQRejected = false;
        if (!wasIdbAnswered && idbQId && idbQId !== 'thea-placeholder-loading') {
          if (idbSession.currentQuestion && idbSession.currentQuestion.id) {
            const rawId = normalizeQId(idbSession.currentQuestion.id);
            const matched = kit.questions?.find(q => q.id === idbSession.currentQuestion?.id) || kit.questions?.find(q => q.id === rawId);
            resolvedQ = sanitizeQuestionStructure(matched || idbSession.currentQuestion, kit.questions);
          } else if (kit.questions && kit.questions.length > 0) {
            const rawId = normalizeQId(idbQId);
            const found = kit.questions.find(q => q.id === idbQId) || kit.questions.find(q => q.id === rawId);
            if (found) resolvedQ = sanitizeQuestionStructure(found, kit.questions);
          }
          if (resolvedQ && (explainQuestionNonCompliance(resolvedQ) !== null || !isQuestionAllowedByFilters(resolvedQ, typeFilters))) {
            resolvedQ = null;
            wasIdbQRejected = true;
          }
        }

        if (resolvedQ && !wasIdbAnswered) {
          const restoredMulti = Array.isArray(idbSession.selectedMultiIndices)
            ? idbSession.selectedMultiIndices.filter((n): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0)
            : [];
          const restoredIdx = idbSession.currentIndex || 0;
          skipNextQuestionResetRef.current = true;
          setCurrentQuestion(resolvedQ);
          lastQId.current = resolvedQ.id;
          setCurrentIndex(restoredIdx);
          setSelectedOption(idbSession.selectedOption ?? null);
          setSelectedMultiIndices(restoredMulti);
          setMatchingPairsMap(idbSession.matchingPairsMap || {});
          setMatchingChecked(Boolean(idbSession.matchingChecked));
          setPlacedChips(idbSession.placedChips || []);
          setDragDropChecked(Boolean(idbSession.dragDropChecked));
          setOrderingOrder(Array.isArray(idbSession.orderingOrder) ? idbSession.orderingOrder : []);
          setOrderingChecked(Boolean(idbSession.orderingChecked));
          setShortAnswerInput(idbSession.shortAnswerInput || '');
          setIsAnswered(false);
          setIsCurrentCorrect(null);

          sessionTimestampRef.current = idbSession.lastUpdated || Date.now();
          persistedActiveQIdRef.current = resolvedQ.id;
          hasPendingLocalChangeRef.current = false;
          lastSavedSignatureRef.current = buildSessionSignature({
            kitId: kit.id,
            currentIndex: restoredIdx,
            level: rLevel,
            activePracticeLevel: rActiveLevel,
            currentQuestionId: resolvedQ.id,
            isAnswered: false,
            isCurrentCorrect: null,
            levelCorrectCount: rCounts[rLevel] ?? idbSession.levelCorrectCount ?? 0,
            questionsAnsweredTotal: idbSession.questionsAnsweredTotal || 0,
            errorQueueLength: rErrorQ.length,
            isReinforcementMode: rReinforce,
            answeredCount: restoredAnswered.size,
            revealedCount: revealedQuestionIds.length,
            selectedOption: idbSession.selectedOption ?? null,
            selectedMultiIndices: restoredMulti,
            matchingPairsMap: idbSession.matchingPairsMap || {},
            matchingChecked: Boolean(idbSession.matchingChecked),
            placedChips: idbSession.placedChips || [],
            dragDropChecked: Boolean(idbSession.dragDropChecked),
            orderingOrder: Array.isArray(idbSession.orderingOrder) ? idbSession.orderingOrder : [],
            orderingChecked: Boolean(idbSession.orderingChecked),
            shortAnswerInput: idbSession.shortAnswerInput || '',
            difficultyMode: idbSession.difficultyMode || 'auto',
            selectedSectionIndices: Array.isArray(idbSession.selectedSectionIndices) ? idbSession.selectedSectionIndices : [],
            customDirections: idbSession.customDirections || '',
            activeTab: idbSession.activeTab || 'practice',
            historyFilter: (idbSession.historyFilter as 'all' | 'correct' | 'incorrect' | 'skipped') || 'all',
            historyLevelFilter: idbSession.historyLevelFilter ?? 'all',
            shuffleSeed: rSeed,
          });
        } else if ((wasIdbAnswered || wasIdbQRejected) && kit.questions && kit.questions.length > 0) {
          const nextIdx = (idbSession.currentIndex || 0) + (wasIdbAnswered ? 1 : 0);
          const nextUnans = sanitizeQuestionStructure(
            resolveNextQuestion(rActiveLevel, nextIdx, rReinforce, rErrorQ, idbQId),
            kit.questions
          );
          if (nextUnans && nextUnans.id !== 'thea-placeholder-loading' && isQuestionAllowedByFilters(nextUnans, typeFilters)) {
            skipNextQuestionResetRef.current = true;
            setCurrentQuestion(nextUnans);
            lastQId.current = nextUnans.id;
            setCurrentIndex(nextIdx);
            setSelectedOption(null);
            setSelectedMultiIndices([]);
            setMatchingPairsMap({});
            setMatchingChecked(false);
            setPlacedChips([]);
            setDragDropChecked(false);
            setShortAnswerInput('');
            setIsAnswered(false);
            setIsCurrentCorrect(null);
            persistSessionSnapshot({
              currentIndex: nextIdx,
              level: rLevel,
              activePracticeLevel: rActiveLevel,
              currentQuestionId: nextUnans.id,
              currentQuestion: nextUnans,
              selectedOption: null,
              selectedMultiIndices: [],
              matchingPairsMap: {},
              matchingChecked: false,
              placedChips: [],
              dragDropChecked: false,
              isAnswered: false,
              isCurrentCorrect: null,
              shortAnswerInput: '',
              levelCorrectCount: rCounts[rLevel] ?? idbSession.levelCorrectCount ?? 0,
              levelCorrectCounts: rCounts,
              errorQueue: rErrorQ,
              isReinforcementMode: rReinforce,
              history: (idbSession.history || []).slice(0, 50),
              questionsAnsweredTotal: idbSession.questionsAnsweredTotal || 0,
              totalErrorsReinforced: idbSession.totalErrorsReinforced || 0,
              answeredQuestionIds: Array.from(restoredAnswered),
              shuffleSeed: rSeed,
            }, { source: 'initial_pin' });
          }
        }
        return;
      }

      // Si no había sesión previa en LocalStorage ni IndexedDB, persistir la pregunta inicial para que no cambie al salir o recargar
      const curSnap = latestSessionRef.current;
      if (
        !savedSession &&
        curSnap?.currentQuestionId &&
        curSnap.currentQuestionId !== 'thea-placeholder-loading' &&
        persistedActiveQIdRef.current !== curSnap.currentQuestionId
      ) {
        persistSessionSnapshot(undefined, { source: 'initial_pin' });
      }
    }).catch(() => {
      pendingIdbHydrationRef.current = false;
    });

    return () => {
      isCancelled = true;
    };
  }, [userId, kit.id]);

  // Sincronización reactiva en tiempo real ante eventos remotos de Google Drive
  useEffect(() => {
    const handleProgressSynced = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (detail && detail.kitId && detail.kitId !== kit.id) return;
      if (detail?.source === 'local' || detail?.source === 'initial_pin') return;
      if (hasUserInteractedRef.current || isAnswered) return;

      const remoteSession = authService.getSmartStudySession(userId || null, kit.id);
      if (!remoteSession || (remoteSession.lastUpdated || 0) <= (sessionTimestampRef.current || 0)) return;

      if (Array.isArray(remoteSession.scheduledErrorReviews)) {
        scheduledErrorReviewsRef.current = remoteSession.scheduledErrorReviews;
      }
      if (typeof remoteSession.lastErrorReviewTriggerIndex === 'number') {
        lastErrorReviewTriggerIndexRef.current = remoteSession.lastErrorReviewTriggerIndex;
      }
      if (Array.isArray(remoteSession.history)) {
        setHistory(remoteSession.history.slice(0, 50));
      }
      if (typeof remoteSession.questionsAnsweredTotal === 'number') {
        setQuestionsAnsweredTotal(remoteSession.questionsAnsweredTotal);
      }
      if (typeof remoteSession.level === 'number') {
        setLevel(remoteSession.level as 1 | 2 | 3);
      }
      if (typeof remoteSession.levelCorrectCount === 'number') {
        setLevelCorrectCount(remoteSession.levelCorrectCount);
      }
      if (remoteSession.levelCorrectCounts) {
        setLevelCorrectCounts(remoteSession.levelCorrectCounts);
      }
      sessionTimestampRef.current = remoteSession.lastUpdated;
    };

    window.addEventListener('thea_progress_synced', handleProgressSynced);
    return () => {
      window.removeEventListener('thea_progress_synced', handleProgressSynced);
    };
  }, [kit.id, userId, isAnswered]);

  // Guardado garantizado al salir, ocultar pestaña o cerrar el navegador/página
  useEffect(() => {
    const flushSessionBeforeExit = () => {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
      const snapshot = latestSessionRef.current;
      const hasValidQuestion = Boolean(
        snapshot?.currentQuestionId && snapshot.currentQuestionId !== 'thea-placeholder-loading'
      );
      if (
        snapshot &&
        kit?.id &&
        hasValidQuestion &&
        (hasPendingLocalChangeRef.current || (!pendingIdbHydrationRef.current && persistedActiveQIdRef.current !== snapshot.currentQuestionId))
      ) {
        const hadPendingUserChange = hasPendingLocalChangeRef.current;
        hasPendingLocalChangeRef.current = false;
        const savedAt = Date.now();
        snapshot.lastUpdated = savedAt;
        sessionTimestampRef.current = savedAt;
        persistedActiveQIdRef.current = snapshot.currentQuestionId;
        authService.saveSmartStudySession(userId || null, kit.id, snapshot, {
          source: hadPendingUserChange ? 'local' : 'initial_pin',
        });
      }
      if (hasUnflushedDriveSyncRef.current && userId && (googleDriveService.isLinked() || googleDriveService.getValidAccessToken())) {
        hasUnflushedDriveSyncRef.current = false;
        googleDriveService.flushProgressSync(userId);
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushSessionBeforeExit();
      }
    };

    window.addEventListener('pagehide', flushSessionBeforeExit);
    window.addEventListener('beforeunload', flushSessionBeforeExit);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.removeEventListener('pagehide', flushSessionBeforeExit);
      window.removeEventListener('beforeunload', flushSessionBeforeExit);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      flushSessionBeforeExit();
    };
  }, [userId, kit?.id]);

  // ── Auto-Save Session Memory (debounce corto de 250ms + fijado inmediato de pregunta activa sin guardar) ──
  useEffect(() => {
    if (!kit?.questions || kit.questions.length === 0 || !currentQ || currentQ.id === 'thea-placeholder-loading') {
      return;
    }
    if (!hasMountedSaveCycleRef.current) {
      hasMountedSaveCycleRef.current = true;
      lastSavedSignatureRef.current = currentSessionSignature;
      if (!pendingIdbHydrationRef.current && persistedActiveQIdRef.current !== currentQ.id) {
        persistSessionSnapshot(undefined, { source: 'initial_pin' });
      }
      return;
    }
    if (currentSessionSignature === lastSavedSignatureRef.current) {
      if (!pendingIdbHydrationRef.current && persistedActiveQIdRef.current !== currentQ.id) {
        persistSessionSnapshot(undefined, { source: 'initial_pin' });
      }
      return;
    }
    lastSavedSignatureRef.current = currentSessionSignature;
    sessionTimestampRef.current = Date.now();
    hasPendingLocalChangeRef.current = true;
    hasUnflushedDriveSyncRef.current = true;
    if (latestSessionRef.current) {
      latestSessionRef.current.lastUpdated = sessionTimestampRef.current;
    }
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
    }
    autoSaveTimerRef.current = setTimeout(() => {
      if (kit?.id && latestSessionRef.current && latestSessionRef.current.currentQuestionId !== 'thea-placeholder-loading') {
        hasPendingLocalChangeRef.current = false;
        persistedActiveQIdRef.current = latestSessionRef.current.currentQuestionId;
        authService.saveSmartStudySession(userId || null, kit.id, latestSessionRef.current);
      }
    }, 250);

    return () => {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
      }
    };
  }, [
    userId,
    kit.id,
    kit.questions?.length,
    currentIndex,
    level,
    activePracticeLevel,
    currentQ?.id,
    currentLevelCorrect,
    isAnswered,
    isCurrentCorrect,
    questionsAnsweredTotal,
    totalErrorsReinforced,
    revealedQuestionIds,
    selectedOption,
    selectedMultiIndices,
    matchingPairsMap,
    matchingChecked,
    placedChips,
    dragDropChecked,
    orderingOrder,
    orderingChecked,
    shortAnswerInput,
    difficultyMode,
    selectedSectionIndices,
    customDirections,
    activeTab,
    historyFilter,
    historyLevelFilter,
    shuffleSeed,
    currentSessionSignature,
    persistSessionSnapshot,
  ]);

  // Shuffled matching definitions with guaranteed derangement (never side-by-side with original term)
  const shuffledDefinitions = useMemo(() => {
    if (!currentQ?.matchingPairs || currentQ.matchingPairs.length === 0) return [];
    const pairs = currentQ.matchingPairs;
    if (pairs.length === 1) return [pairs[0].definition];

    const originalDefs = pairs.map(p => p.definition);
    const n = originalDefs.length;

    // PRNG determinista basado en el ID de la pregunta, kit y shuffleSeed
    let hash = 0;
    const seedKey = `thea_derange_${currentQ?.id || 'default'}_${kit?.id || 'default'}_${shuffleSeed}`;
    for (let i = 0; i < seedKey.length; i++) {
      hash = (hash << 5) - hash + seedKey.charCodeAt(i);
      hash |= 0;
    }

    const nextRand = () => {
      hash = (hash * 9301 + 49297) % 233280;
      return (Math.abs(hash) % 10000) / 10000;
    };

    // Intentos de Fisher-Yates buscando desordenamiento completo (derangement)
    let candidates = [...originalDefs];
    for (let attempt = 0; attempt < 40; attempt++) {
      for (let i = candidates.length - 1; i > 0; i--) {
        const j = Math.floor(nextRand() * (i + 1));
        [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
      }
      // Verificar que NINGUNA definición quede en su misma fila horizontal que el concepto original
      const isFullDerangement = candidates.every((def, idx) => def !== originalDefs[idx]);
      if (isFullDerangement) {
        return candidates;
      }
    }

    // Salvaguarda matemática absoluta: rotación cíclica garantizada (desplazamiento >= 1)
    // Para cualquier n >= 2, un desplazamiento de 1 a n-1 nunca deja un elemento en su índice original
    const shift = 1 + (Math.abs(hash) % (n - 1));
    return originalDefs.map((_, i) => originalDefs[(i + shift) % n]);
  }, [currentQ?.id, currentQ?.matchingPairs, kit?.id, shuffleSeed]);

  // Fórmula compacta de emparejamientos correctos (ej: "1:3, 2:1, 3:2")
  const correctMatchingFormula = useMemo(() => {
    if (!currentQ?.matchingPairs || currentQ.matchingPairs.length === 0) return '';
    return currentQ.matchingPairs.map((p, leftIdx) => {
      const rightIdx = shuffledDefinitions.findIndex(d => d === p.definition);
      return `${leftIdx + 1}:${rightIdx >= 0 ? rightIdx + 1 : '?'}`;
    }).join(', ');
  }, [currentQ?.matchingPairs, shuffledDefinitions]);

  // Subtema granular representativo de la pregunta activa (deducido con Thea Topic Interleaving Engine)
  const currentSubtopic = useMemo(() => {
    if (!currentQ) return '';
    return deriveGranularSubtopic(currentQ, kit?.title);
  }, [currentQ, kit?.title]);

  // Sincronizar URL jerárquica con el navegador (/smartStudy/:kitId?st=:subtopicToken)
  useEffect(() => {
    if (kit?.id) {
      syncBrowserHierarchicalUrl('smartStudy', kit.id, currentSubtopic);
    }
  }, [kit?.id, currentSubtopic]);

  // Historial filtrado para visualización, estrictamente ordenado de forma descendente (última pregunta respondida arriba)
  const filteredHistory = useMemo(() => {
    const getEpoch = (item: StudyHistoryItem): number => {
      if (typeof item.timestampEpoch === 'number' && !isNaN(item.timestampEpoch)) return item.timestampEpoch;
      const match = (item.id || '').match(/^hist-(\d+)/);
      if (match && match[1]) {
        const val = parseInt(match[1], 10);
        if (!isNaN(val)) return val;
      }
      return 0;
    };

    const list = history.filter(item => {
      const isSkipped = item.actionType === 'skip';
      const matchesStatus =
        historyFilter === 'all'
          ? true
          : historyFilter === 'skipped'
          ? isSkipped
          : historyFilter === 'correct'
          ? item.isCorrect && !isSkipped
          : !item.isCorrect && !isSkipped;

      const matchesLevel =
        historyLevelFilter === 'all' ? true : item.level === historyLevelFilter;

      return matchesStatus && matchesLevel;
    });

    // Orden descendente estricto: la última pregunta respondida arriba de todo
    return [...list].sort((a, b) => {
      const epA = getEpoch(a);
      const epB = getEpoch(b);
      if (epA !== epB) return epB - epA;
      if (typeof b.attemptNumber === 'number' && typeof a.attemptNumber === 'number') {
        return b.attemptNumber - a.attemptNumber;
      }
      return 0;
    });
  }, [history, historyFilter, historyLevelFilter]);

  // ── Evaluation Helpers ───────────────────────────────────────────────────

  const markQuestionResult = (
    correct: boolean,
    userAnswerText: string,
    correctAnswerText: string,
    overrideSelectedOption?: number | null,
    meta?: { score?: number; status?: AnswerGradeStatus; actionType?: 'answer' | 'give-up' }
  ) => {
    if (isGeneratingTargeted || currentQ.id === 'thea-placeholder-loading') return;
    const resolvedStatus: AnswerGradeStatus = meta?.status ?? (correct ? 'correct' : 'incorrect');
    const resolvedScore = typeof meta?.score === 'number' ? meta.score : correct ? 1 : 0;
    const actionType = meta?.actionType || 'answer';
    const timeSpentSeconds = Math.max(1, Math.round((Date.now() - questionStartTimeRef.current) / 1000));

    setIsAnswered(true);
    setIsCurrentCorrect(correct);
    setCurrentAnswerStatus(resolvedStatus);
    setCurrentAnswerScore(resolvedScore);
    const nextQuestionsAnsweredTotal = questionsAnsweredTotal + 1;
    setQuestionsAnsweredTotal(nextQuestionsAnsweredTotal);

    if (correct) {
      consecutiveCorrectStreakRef.current += 1;
      if (consecutiveCorrectStreakRef.current > 0 && consecutiveCorrectStreakRef.current % 5 === 0) {
        confetti({ particleCount: 45, spread: 55, origin: { y: 0.65 } });
      }
    } else {
      consecutiveCorrectStreakRef.current = 0;
    }

    const nowEpoch = Date.now();
    // Guardar en el Historial de Preguntas
    const historyItem: StudyHistoryItem = {
      id: `hist-${nowEpoch}-${Math.random().toString(36).slice(2, 6)}`,
      questionId: currentQ.id,
      questionText: stripEmbeddedOptionsFromStem(currentQ.question),
      topic: currentQ.topic || 'Conceptos Clave',
      difficulty: currentQ.difficulty || 'easy',
      type: qType,
      userAnswer: userAnswerText,
      correctAnswer: correctAnswerText,
      isCorrect: correct,
      score: resolvedScore,
      status: resolvedStatus,
      actionType,
      explanation: currentQ.explanation || 'Respuesta fundamentada en el material de estudio analizado.',
      timestamp: new Date(nowEpoch).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      timestampEpoch: nowEpoch,
      attemptNumber: nextQuestionsAnsweredTotal,
      level,
      questionSnapshot: { ...currentQ, type: qType },
    };
    const nextHistory = [historyItem, ...history].slice(0, 50);
    setHistory(nextHistory);
    if (currentQ?.id) {
      lastAnsweredTurnByIdRef.current.set(currentQ.id, currentIndex);
    }

    // Actualizar motor socrático adaptativo y Active Recall
    const { updatedProfile, interventionScheduled } = updateSocraticProfileOnAnswer(
      socraticProfile,
      currentQ,
      correct,
      userAnswerText,
      currentIndex,
      kit.questions.length,
      { score: resolvedScore, timeSpentSeconds, actionType }
    );
    setSocraticProfile(updatedProfile);

    if (interventionScheduled) {
      const nowMs = Date.now();
      const canCallSocraticAi =
        socraticAiCountRef.current < 2 &&
        nowMs - lastSocraticAiAtRef.current >= 45000 &&
        !getGroqQuotaGateStatus(false).allInCooldown;

      if (canCallSocraticAi) {
        socraticAiCountRef.current += 1;
        lastSocraticAiAtRef.current = nowMs;
        // Disparar generación socrática en segundo plano con IA para preparar la pregunta reformulada
        const reqKitId = kit.id;
        const failedQ = currentQ;
        generateSocraticReformulatedQuestion(
          interventionScheduled.concept,
          failedQ,
          userAnswerText,
          kit.chunks?.find(c => c.id === failedQ.sourceChunkId)?.text
        ).then(reformulated => {
          if (kitRef.current.id !== reqKitId) return;
          const sanitizedReform = sanitizeQuestionStructure(reformulated, kitRef.current.questions);
          const defect = explainStrictGeneratedQuestionLogicalDefect(sanitizedReform);
          setSocraticProfile(prev => {
            const nextInts = prev.interventions.map(item => {
              if (item.id === interventionScheduled.id) {
                if (defect !== null) {
                  return { ...item, status: 'completed' as const };
                }
                return { ...item, reformulatedQuestion: sanitizedReform, status: 'ready' as const };
              }
              return item;
            });
            return { ...prev, interventions: nextInts };
          });
        }).catch(err => {
          if (kitRef.current.id !== reqKitId) return;
          setSocraticProfile(prev => ({
            ...prev,
            interventions: prev.interventions.map(item =>
              item.id === interventionScheduled.id ? { ...item, status: 'completed' as const } : item
            ),
          }));
          console.warn('[SmartStudy Socratic Recall] Error generando reformulación con IA:', err);
        });
      }
      // Si se alcanza el límite de presupuesto o enfriamiento, el repaso espaciado local
      // (errorQueue + scheduledErrorReviewsRef) cubre la retención con 0 tokens.
    }

    let nextLevelCorrectCount = currentLevelCorrect;
    let nextLevelCorrectCounts = { ...levelCorrectCounts };
    let nextTotalErrorsReinforced = totalErrorsReinforced;
    let nextErrorQueue = errorQueue;

    if (isReinforcementMode) {
      // En modo refuerzo: registrar estadística de refuerzo sin modificar errorQueue aquí.
      // errorQueue solo avanza en handleNext cuando el estudiante pulsa 'Siguiente pregunta'.
      if (correct) {
        nextTotalErrorsReinforced = totalErrorsReinforced + 1;
        setTotalErrorsReinforced(nextTotalErrorsReinforced);
      }
    } else {
      // En modo normal:
      if (correct) {
        // Los errores nunca disminuyen la barra de progreso; sólo las respuestas correctas suman +1
        // Si la pregunta fue revelada previamente en el Banco de Preguntas, NO suma porcentaje de avance
        if (!isCurrentQRevealed) {
          const prevCount = levelCorrectCounts[level] ?? levelCorrectCount ?? 0;
          nextLevelCorrectCount = Math.min(levelTarget, prevCount + 1);
          nextLevelCorrectCounts = {
            ...levelCorrectCounts,
            [level]: nextLevelCorrectCount,
          };
          setLevelCorrectCounts(nextLevelCorrectCounts);
          setLevelCorrectCount(nextLevelCorrectCount);
        }
      } else {
        // Encolar pregunta fallada para la ronda de refuerzo obligatoria
        if (!errorQueue.some(q => q.id === currentQ.id)) {
          nextErrorQueue = [...errorQueue, currentQ];
          setErrorQueue(nextErrorQueue);
        }
      }
    }

    // Registrar permanentemente la pregunta respondida para evitar repeticiones futuras
    if (currentQ?.id) {
      markQuestionAsAnswered(currentQ.id);
      if (correct) {
        markQuestionAsCorrect(currentQ.id);
        // Si la respondió correctamente, eliminarla de revisiones programadas
        scheduledErrorReviewsRef.current = scheduledErrorReviewsRef.current.filter(r => r.question.id !== currentQ.id);
      } else {
        // Programar reaparición tras 8 a 10 preguntas intermedias de otros temas (Curva Ebbinghaus / Thea original).
        // REGLA PEDAGÓGICA (Espaciado de Errores):
        // Si hay muchas preguntas erróneas acumuladas, NUNCA deben reaparecer de forma consecutiva.
        // Se escalonan garantizando al menos 2 a 3 preguntas normales de separación entre cada una.
        const hasExisting = scheduledErrorReviewsRef.current.length > 0;
        const highestScheduledTarget = hasExisting
          ? scheduledErrorReviewsRef.current.reduce((max, r) => Math.max(max, r.targetIndex), 0)
          : 0;
        const errorSpacing = 8 + Math.floor(Math.random() * 3); // 8, 9 u 10 preguntas de separación
        const reviewTargetIndex = hasExisting
          ? Math.max(currentIndex + errorSpacing, highestScheduledTarget + 3)
          : Math.max(currentIndex + errorSpacing, lastErrorReviewTriggerIndexRef.current + 3);

        if (!scheduledErrorReviewsRef.current.some(r => r.question.id === currentQ.id)) {
          scheduledErrorReviewsRef.current.push({
            question: currentQ,
            targetIndex: reviewTargetIndex,
          });
        }
      }

      // Registrar la firma conceptual de la pregunta respondida para el cálculo de intercalado
      const ansSubtopic = deriveGranularSubtopic(currentQ, kit.title);
      const ansStemTokens = extractQuestionStemTokens(currentQ, kit.title);
      const ansAllTokens = extractQuestionSemanticTokens(currentQ, kit.title);
      recentSignaturesRef.current = [
        ...recentSignaturesRef.current.slice(-12),
        {
          id: currentQ.id,
          topic: currentQ.topic || 'General',
          subtopic: ansSubtopic,
          stemTokens: ansStemTokens,
          allTokens: ansAllTokens,
          sourceChunkId: currentQ.sourceChunkId,
          sectionIndex: getQuestionSectionIndex(currentQ),
          pageOrSlide: currentQ.sourcePageOrSlide,
        }
      ];
    }

    hasUserInteractedRef.current = true;
    // PERSISTENCIA SÍNCRONA INMEDIATA:
    // Guarda el progreso en este milisegundo exacto en LocalStorage e IndexedDB,
    // y despacha el evento 'thea_session_saved' para que si el estudiante sale inmediatamente
    // a la pantalla principal (HomeView), la barra y porcentaje del libro reflejen el acierto al 100%.
    persistSessionSnapshot({
      currentIndex,
      level,
      activePracticeLevel,
      currentQuestionId: currentQ?.id,
      currentQuestion: currentQ,
      shortAnswerInput,
      levelCorrectCount: nextLevelCorrectCount,
      levelCorrectCounts: nextLevelCorrectCounts,
      errorQueue: nextErrorQueue,
      isReinforcementMode,
      selectedOption: overrideSelectedOption !== undefined ? overrideSelectedOption : selectedOption,
      selectedMultiIndices,
      matchingPairsMap,
      matchingChecked,
      placedChips,
      dragDropChecked,
      orderingOrder,
      orderingChecked,
      difficultyMode,
      selectedSectionIndices,
      customDirections,
      isAnswered: true,
      isCurrentCorrect: correct,
      activeTab,
      history: nextHistory,
      historyFilter,
      historyLevelFilter,
      questionsAnsweredTotal: nextQuestionsAnsweredTotal,
      totalErrorsReinforced: nextTotalErrorsReinforced,
      socraticProfile: updatedProfile,
      revealedQuestionIds,
      seenQuestionIds: Array.from(seenQuestionIdsRef.current).slice(-100),
      answeredQuestionIds: Array.from(answeredQuestionIdsRef.current),
      shuffleSeed,
    });
  };

  // ── Manejadores de Preguntas Abiertas Cortas (Short Answer) ───────────────
  const handleSubmitShortAnswer = async () => {
    if (isAnswered || !shortAnswerInput.trim() || isEvaluatingShortAnswer) return;
    const reqKitId = kitRef.current.id;
    const reqQId = currentQ.id;
    const submittedText = shortAnswerInput.trim();
    setIsEvaluatingShortAnswer(true);

    try {
      const ideal =
        currentQ.idealAnswer ||
        (currentQ.options ? currentQ.options[currentQ.correctIndex ?? 0] : currentQ.explanation) ||
        'Respuesta modelo del profesor';

      const evalResult = await evaluateShortAnswer(
        submittedText,
        ideal,
        currentQ.question,
        currentQ.rubric,
        currentQ.acceptableAnswers
      );
      if (kitRef.current.id !== reqKitId || currentQuestionRef.current?.id !== reqQId) return;
      setShortAnswerEvalResult(evalResult);

      const saStatus = classifyShortAnswerStatus(evalResult);
      const saScore = typeof evalResult.score === 'number' ? evalResult.score : evalResult.similarity / 100;

      if (saStatus === 'correct') {
        confetti({ particleCount: 75, spread: 60, origin: { y: 0.6 } });
      }

      markQuestionResult(saStatus === 'correct', submittedText, ideal, null, {
        score: saScore,
        status: saStatus,
        actionType: 'answer',
      });
    } catch (err) {
      if (kitRef.current.id !== reqKitId || currentQuestionRef.current?.id !== reqQId) return;
      console.warn('[handleSubmitShortAnswer] Error evaluando respuesta con IA:', err);
      setShortAnswerEvalResult({
        similarity: 0,
        isCorrect: false,
        score: 0,
        feedback: 'No se pudo conectar con la IA para evaluar tu respuesta. Intenta enviarla de nuevo en unos segundos.',
        keyPointsCovered: [],
        keyPointsMissed: ['Evaluación pendiente por error de conexión'],
      });
    } finally {
      setIsEvaluatingShortAnswer(false);
    }
  };

  // ── "¡Tenía razón!" (Thea iWasRight Override) ────────────────────────────
  const handleIWasRight = () => {
    if (!isAnswered || isCurrentCorrect) return;

    setIsCurrentCorrect(true);
    setCurrentAnswerStatus('correct');
    setCurrentAnswerScore(1);
    setIsManuallyOverridden(true);

    // Actualizar el historial para que quede registrada como correcta
    const nextHistory = history.map(item =>
      item.questionId === currentQ.id && item.actionType !== 'skip'
        ? { ...item, isCorrect: true, score: 1, status: 'correct' as const }
        : item
    );
    setHistory(nextHistory);

    // Remover de la cola de fallos de refuerzo y revisiones programadas (evita reaparición futura)
    const nextErrorQueue = errorQueue.filter(q => q.id !== currentQ.id);
    setErrorQueue(nextErrorQueue);
    markQuestionAsCorrect(currentQ.id);
    scheduledErrorReviewsRef.current = scheduledErrorReviewsRef.current.filter(
      r => r.question.id !== currentQ.id
    );

    let nextCount = currentLevelCorrect;
    let nextCounts = { ...levelCorrectCounts };
    let nextTotalErrorsReinforced = totalErrorsReinforced;

    // Si no está en refuerzo y no estaba revelada, sumar avance
    if (!isReinforcementMode && !isCurrentQRevealed) {
      const prevCount = levelCorrectCounts[level] ?? levelCorrectCount ?? 0;
      nextCount = Math.min(levelTarget, prevCount + 1);
      nextCounts = {
        ...levelCorrectCounts,
        [level]: nextCount,
      };
      setLevelCorrectCounts(nextCounts);
      setLevelCorrectCount(nextCount);
    } else if (isReinforcementMode) {
      nextTotalErrorsReinforced = totalErrorsReinforced + 1;
      setTotalErrorsReinforced(nextTotalErrorsReinforced);
    }

    hasUserInteractedRef.current = true;
    persistSessionSnapshot({
      currentIndex,
      level,
      activePracticeLevel,
      currentQuestionId: currentQ?.id,
      currentQuestion: currentQ,
      isAnswered: true,
      isCurrentCorrect: true,
      levelCorrectCount: nextCount,
      levelCorrectCounts: nextCounts,
      errorQueue: nextErrorQueue,
      totalErrorsReinforced: nextTotalErrorsReinforced,
      history: nextHistory,
    });
  };

  const handleHistoryIWasRight = (entryId: string) => {
    const targetItem = history.find(item => item.id === entryId);
    if (!targetItem || targetItem.isCorrect || targetItem.actionType === 'skip') return;

    const nextHistory = history.map(item =>
      item.id === entryId
        ? { ...item, isCorrect: true, score: 1, status: 'correct' as const }
        : item
    );
    setHistory(nextHistory);

    const nextErrorQueue = errorQueue.filter(q => q.id !== targetItem.questionId);
    setErrorQueue(nextErrorQueue);

    markQuestionAsCorrect(targetItem.questionId);
    scheduledErrorReviewsRef.current = scheduledErrorReviewsRef.current.filter(
      r => r.question.id !== targetItem.questionId
    );

    const targetLvl = Math.max(1, targetItem.level || level);
    const prevLvlCount = levelCorrectCounts[targetLvl] ?? 0;
    const nextLvlCount = Math.min(levelTarget, prevLvlCount + 1);
    const nextCounts = { ...levelCorrectCounts, [targetLvl]: nextLvlCount };
    setLevelCorrectCounts(nextCounts);
    if (targetLvl === level) {
      setLevelCorrectCount(nextLvlCount);
    }
    if (currentQ?.id === targetItem.questionId && isAnswered && !isCurrentCorrect) {
      setIsCurrentCorrect(true);
      setCurrentAnswerStatus('correct');
      setCurrentAnswerScore(1);
      setIsManuallyOverridden(true);
    }

    hasUserInteractedRef.current = true;
    persistSessionSnapshot({
      levelCorrectCount: targetLvl === level ? nextLvlCount : currentLevelCorrect,
      levelCorrectCounts: nextCounts,
      errorQueue: nextErrorQueue,
      history: nextHistory,
    });
  };

  // 1. Multiple Choice & True/False Selection
  const handleSelectSingleOption = (index: number) => {
    if (isAnswered) return;
    hasUserInteractedRef.current = true;
    setSelectedOption(index);
    const correct = index === safeCorrectIndex;

    const userAns = safeOptions[index] || `Opción ${index + 1}`;
    const correctAns = safeOptions[safeCorrectIndex] || 'Opción correcta';

    markQuestionResult(correct, userAns, correctAns, index);
  };

  // 2. Multi-Select Toggle & Submit
  const handleToggleMultiIndex = (index: number) => {
    if (isAnswered) return;
    hasUserInteractedRef.current = true;
    const baseIndices: number[] = Array.isArray(latestSessionRef.current?.selectedMultiIndices)
      ? latestSessionRef.current.selectedMultiIndices
      : selectedMultiIndices;
    const nextIndices = baseIndices.includes(index)
      ? baseIndices.filter(i => i !== index)
      : [...baseIndices, index];
    setSelectedMultiIndices(nextIndices);
    persistSessionSnapshot({ selectedMultiIndices: nextIndices });
  };

  const handleCheckMultiSelect = () => {
    if (isAnswered || selectedMultiIndices.length === 0) return;
    hasUserInteractedRef.current = true;
    const target = safeCorrectIndices;
    const partial = scoreMultiSelectAttempt(target, selectedMultiIndices);

    const userAns = selectedMultiIndices
      .slice()
      .sort((a, b) => a - b)
      .map(i => safeOptions[i] || `Opción ${i + 1}`)
      .join(', ');

    const correctAns = target
      .slice()
      .sort((a, b) => a - b)
      .map(i => safeOptions[i] || `Opción ${i + 1}`)
      .join(', ');

    markQuestionResult(partial.status === 'correct', userAns, correctAns, null, {
      score: partial.score,
      status: partial.status,
      actionType: 'answer',
    });
  };

  // 3. Matching Pair Click
  const handleTermClick = (term: string) => {
    if (isAnswered) return;
    hasUserInteractedRef.current = true;
    const currentMap: Record<string, string> = latestSessionRef.current?.matchingPairsMap || matchingPairsMap;
    if (currentMap[term]) {
      // Already paired: unpair
      const newMap = { ...currentMap };
      delete newMap[term];
      setMatchingPairsMap(newMap);
      setActiveMatchingTerm(null);
      persistSessionSnapshot({ matchingPairsMap: newMap });
      return;
    }
    setActiveMatchingTerm(term);
  };

  const handleDefClick = (def: string) => {
    if (isAnswered || !activeMatchingTerm) return;
    hasUserInteractedRef.current = true;
    // Check if definition is already paired to another term
    const currentMap: Record<string, string> = latestSessionRef.current?.matchingPairsMap || matchingPairsMap;
    const newMap = { ...currentMap };
    for (const [t, d] of Object.entries(newMap)) {
      if (d === def) delete newMap[t];
    }
    newMap[activeMatchingTerm] = def;
    setMatchingPairsMap(newMap);
    setActiveMatchingTerm(null);
    persistSessionSnapshot({ matchingPairsMap: newMap });
  };

  const handleCheckMatching = () => {
    if (isAnswered || !currentQ.matchingPairs) return;
    hasUserInteractedRef.current = true;
    setMatchingChecked(true);
    const pairs = currentQ.matchingPairs;
    const partial = scoreMatchingAttempt(pairs, matchingPairsMap);

    const userPairingsFormula = pairs.map((p, leftIdx) => {
      const pairedDef = matchingPairsMap[p.term];
      const rightIdx = shuffledDefinitions.findIndex(d => d === pairedDef);
      return rightIdx >= 0 ? `${leftIdx + 1}:${rightIdx + 1}` : `${leftIdx + 1}:-`;
    }).join(', ');

    const userAns = `Tus uniones: ${userPairingsFormula}`;
    const correctAns = `Emparejamientos: ${correctMatchingFormula}`;

    markQuestionResult(partial.status === 'correct', userAns, correctAns, null, {
      score: partial.score,
      status: partial.status,
      actionType: 'answer',
    });
  };

  // 3b. Ordering Check
  const handleCheckOrdering = () => {
    if (isAnswered || !currentQ.orderingItems || currentQ.orderingItems.length < 3) return;
    hasUserInteractedRef.current = true;
    setOrderingChecked(true);
    const items = currentQ.orderingItems;
    const currentOrder = orderingOrder.length === items.length ? orderingOrder : items.map((_, i) => i);
    const result = scoreOrderingAttempt(items, currentOrder);

    const userAns = currentOrder.map((idx, pos) => `${pos + 1}) ${items[idx] || ''}`).join(' → ');
    const correctAns = items.map((it, idx) => `${idx + 1}) ${it}`).join(' → ');

    markQuestionResult(result.status === 'correct', userAns, correctAns, null, {
      score: result.score,
      status: result.status,
      actionType: 'answer',
    });
  };

  // 4. Drag & Drop / Word bank
  const handlePlaceChip = (chip: string, targetSlot?: number) => {
    if (isAnswered) return;
    hasUserInteractedRef.current = true;
    const currentPlaced: (string | null)[] = Array.isArray(latestSessionRef.current?.placedChips)
      ? latestSessionRef.current.placedChips
      : placedChips;
    const totalSlots = effectiveTemplateSentence
      ? splitTemplateByBlanksOutsideMath(effectiveTemplateSentence).filter(p => p.type === 'blank').length
      : effectiveBlanksCorrect.length;
    const newPlaced = [...currentPlaced];
    while (newPlaced.length < totalSlots) {
      newPlaced.push(null);
    }
    if (targetSlot !== undefined) {
      newPlaced[targetSlot] = chip;
    } else {
      // Place in first empty slot
      const firstEmpty = newPlaced.findIndex(c => c === null);
      if (firstEmpty !== -1) {
        newPlaced[firstEmpty] = chip;
      }
    }
    setPlacedChips(newPlaced);
    persistSessionSnapshot({ placedChips: newPlaced });
  };

  const handleRemovePlacedChip = (slotIdx: number) => {
    if (isAnswered) return;
    hasUserInteractedRef.current = true;
    const currentPlaced: (string | null)[] = Array.isArray(latestSessionRef.current?.placedChips)
      ? latestSessionRef.current.placedChips
      : placedChips;
    const newPlaced = [...currentPlaced];
    newPlaced[slotIdx] = null;
    setPlacedChips(newPlaced);
    persistSessionSnapshot({ placedChips: newPlaced });
  };

  const handleCheckDragDrop = () => {
    if (isAnswered || effectiveBlanksCorrect.length === 0) return;
    hasUserInteractedRef.current = true;
    setDragDropChecked(true);
    const correctBlanks = effectiveBlanksCorrect;
    const normalizeDragChip = (s: string) =>
      s
        .trim()
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, ' ');
    const allCorrect = placedChips.length >= correctBlanks.length && correctBlanks.every((blank, idx) => {
      const chip = placedChips[idx];
      if (!chip) return false;
      const expected = blank || '';
      return (
        normalizeDragChip(chip) === normalizeDragChip(expected) ||
        evaluateMathEquivalence(chip, expected).isEquivalent
      );
    });

    const userAns = placedChips
      .map((chip, idx) => `[${idx + 1}] ${chip || '___'}`)
      .join(' , ');

    // Reconstruir la oración completa con las palabras correctas (protegiendo bloques matemáticos LaTeX y $)
    const completedSentence = fillTemplateBlanksOutsideMath(effectiveTemplateSentence || '', correctBlanks);

    const correctAns = completedSentence || correctBlanks
      .map((blank, idx) => `[${idx + 1}] ${blank}`)
      .join(' , ');

    markQuestionResult(allCorrect, userAns, correctAns);
  };

  // ── Progression Check & Next Question ────────────────────────────────────

  const resolveCanonicalAnswerText = (): string => {
    if (qType === 'short-answer') {
      return currentQ.idealAnswer || currentQ.explanation;
    }
    if (qType === 'true-false') {
      return safeCorrectIndex === 0 ? 'Verdadero' : 'Falso';
    }
    if (qType === 'multi-select') {
      return safeCorrectIndices.map(i => safeOptions[i] || `Opción ${i + 1}`).join(', ');
    }
    if (qType === 'matching' && currentQ.matchingPairs) {
      return `Emparejamientos: ${correctMatchingFormula}`;
    }
    if (qType === 'ordering' && currentQ.orderingItems && currentQ.orderingItems.length >= 3) {
      return currentQ.orderingItems.map((it, idx) => `${idx + 1}) ${it}`).join(' → ');
    }
    if (qType === 'drag-drop' && effectiveBlanksCorrect.length > 0) {
      const completedSentence = fillTemplateBlanksOutsideMath(effectiveTemplateSentence || '', effectiveBlanksCorrect);
      return completedSentence || effectiveBlanksCorrect.map((b, idx) => `[${idx + 1}] ${b}`).join(' , ');
    }
    return safeOptions[safeCorrectIndex] || 'Opción señalada en verde';
  };

  /**
   * "Mostrar respuesta" (GiveUp): revela la solución, explica por qué y agenda refuerzo socrático.
   */
  const handleGiveUp = () => {
    if (isAnswered || isGeneratingTargeted || currentQ.id === 'thea-placeholder-loading') return;
    if (Date.now() - lastQuestionLoadTimeRef.current < 650 || isAdvancingRef.current) {
      return;
    }

    const correctAns = resolveCanonicalAnswerText();
    if (qType === 'multi-select') {
      setSelectedMultiIndices(safeCorrectIndices);
    } else if (qType === 'matching' && currentQ.matchingPairs) {
      const solution: Record<string, string> = {};
      currentQ.matchingPairs.forEach(p => { solution[p.term] = p.definition; });
      setMatchingPairsMap(solution);
      setMatchingChecked(true);
    } else if (qType === 'ordering' && currentQ.orderingItems && currentQ.orderingItems.length >= 3) {
      setOrderingOrder(currentQ.orderingItems.map((_, idx) => idx));
      setOrderingChecked(true);
    } else if (qType === 'drag-drop' && effectiveBlanksCorrect.length > 0) {
      setPlacedChips([...effectiveBlanksCorrect]);
      setDragDropChecked(true);
    }

    markQuestionResult(false, 'Respuesta revelada', correctAns, null, {
      score: 0,
      status: 'incorrect',
      actionType: 'give-up',
    });
  };

  /**
   * "Saltar" (Skip real estilo Thea): avanza de inmediato sin penalizar precisión,
   * sin contaminar errorQueue ni motor socrático, registrándolo como saltada.
   */
  const handleSkipQuestion = () => {
    if (isAnswered || isGeneratingTargeted || currentQ.id === 'thea-placeholder-loading') return;
    if (Date.now() - lastQuestionLoadTimeRef.current < 650 || isAdvancingRef.current) {
      return;
    }

    isAdvancingRef.current = true;
    setIsAdvancing(true);
    lastQuestionLoadTimeRef.current = Date.now();
    setTimeout(() => {
      isAdvancingRef.current = false;
      setIsAdvancing(false);
    }, 600);

    const correctAns = resolveCanonicalAnswerText();
    if (currentQ?.id) {
      skippedQuestionIdsRef.current.add(currentQ.id);
      lastAnsweredTurnByIdRef.current.set(currentQ.id, currentIndex);
    }

    const nowEpoch = Date.now();
    const skipEntry: StudyHistoryItem = {
      id: `hist-${nowEpoch}-${Math.random().toString(36).slice(2, 6)}`,
      questionId: currentQ.id,
      questionText: stripEmbeddedOptionsFromStem(currentQ.question),
      topic: currentQ.topic || 'Conceptos Clave',
      difficulty: currentQ.difficulty || 'easy',
      type: qType,
      userAnswer: 'Pregunta saltada (sin penalización)',
      correctAnswer: correctAns,
      isCorrect: false,
      score: 0,
      status: 'incorrect',
      actionType: 'skip',
      explanation: currentQ.explanation || 'Pregunta saltada para repasar más adelante.',
      timestamp: new Date(nowEpoch).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      timestampEpoch: nowEpoch,
      attemptNumber: questionsAnsweredTotal + 1,
      level,
      questionSnapshot: { ...currentQ, type: qType },
    };
    const nextHistory = [skipEntry, ...history].slice(0, 50);
    setHistory(nextHistory);

    const nextIdx = currentIndex + 1;
    setCurrentIndex(nextIdx);
    let nextQ = resolveNextQuestion(activePracticeLevel, nextIdx, isReinforcementMode, errorQueue, currentQ.id);
    if (nextQ && nextQ.id === currentQ.id) {
      const targetDiffForSkip = activePracticeLevel === 1 ? 'easy' : activePracticeLevel === 2 ? 'medium' : 'hard';
      const skipCandidates = kit.questions.filter(q =>
        q.id !== currentQ.id &&
        isCategoryAllowed(q) &&
        !isQuestionAnswered(q.id) &&
        !skippedQuestionIdsRef.current.has(q.id) &&
        (selectedSectionIndices.length === 0 || selectedSectionIndices.includes(getQuestionSectionIndex(q))) &&
        (q.difficulty || 'easy') === targetDiffForSkip
      );
      const alt = skipCandidates.find(q => !seenQuestionIdsRef.current.has(q.id)) || skipCandidates[0];
      if (alt) {
        nextQ = alt;
      } else {
        setLoadingReason('fast-advance');
        void checkAndPrefetchQuestions(activePracticeLevel, nextIdx, { isManualAction: false });
        nextQ = {
          id: 'thea-placeholder-loading',
          question: 'Sintetizando nuevas preguntas variadas del documento...',
          options: ['Cargando material...', 'Sintetizando conceptos...', 'Generando alternativas...', 'Preparando opciones...'],
          correctIndex: 0,
          explanation: 'Preparando preguntas nuevas del documento.',
          difficulty: targetDiffForSkip,
          topic: 'General',
          type: 'multiple-choice',
        };
      }
    }

    if (nextQ?.id === 'thea-placeholder-loading') {
      setLoadingReason('fast-advance');
    }

    void checkAndPrefetchQuestions(activePracticeLevel, nextIdx, { isManualAction: false });

    if (nextQ) {
      hasUserInteractedRef.current = true;
      setCurrentQuestion(nextQ);
      if (nextQ.id !== 'thea-placeholder-loading') {
        lastQId.current = nextQ.id;
      }
      resetQuestionAnswerState(nextQ);
      persistSessionSnapshot({
        currentIndex: nextIdx,
        level,
        activePracticeLevel,
        currentQuestionId: nextQ.id,
        currentQuestion: nextQ,
        selectedOption: null,
        selectedMultiIndices: [],
        matchingPairsMap: {},
        matchingChecked: false,
        placedChips: [],
        dragDropChecked: false,
        orderingOrder:
          nextQ.type === 'ordering' && nextQ.orderingItems && nextQ.orderingItems.length >= 3
            ? createDeterministicDerangedOrder(nextQ.orderingItems, `${nextQ.id}_${shuffleSeed}`)
            : [],
        orderingChecked: false,
        isAnswered: false,
        isCurrentCorrect: null,
        shortAnswerInput: '',
        levelCorrectCount: currentLevelCorrect,
        levelCorrectCounts,
        errorQueue,
        isReinforcementMode,
        history: nextHistory,
        skippedQuestionIds: Array.from(skippedQuestionIdsRef.current).slice(-120),
        questionsAnsweredTotal,
        totalErrorsReinforced,
        answeredQuestionIds: Array.from(answeredQuestionIdsRef.current),
      });
    }
  };

  /** Reinicia únicamente los estados locales de respuesta al cambiar o avanzar de pregunta. */
  const resetQuestionAnswerState = (targetQ?: Question | null) => {
    questionStartTimeRef.current = Date.now();
    setSelectedOption(null);
    setSelectedMultiIndices([]);
    setActiveMatchingTerm(null);
    setMatchingPairsMap({});
    setMatchingChecked(false);
    setDragDropChecked(false);
    setOrderingChecked(false);
    setCurrentAnswerStatus(null);
    setCurrentAnswerScore(null);
    const nextBlanksCount = (targetQ?.blanksCorrect && targetQ.blanksCorrect.length > 0)
      ? targetQ.blanksCorrect.length
      : (targetQ?.templateSentence?.match(/\{\d+\}/g)?.length || targetQ?.question?.match(/\{\d+\}/g)?.length || 0);
    setPlacedChips(nextBlanksCount > 0 ? new Array(nextBlanksCount).fill(null) : []);
    if (targetQ?.type === 'ordering' && Array.isArray(targetQ.orderingItems) && targetQ.orderingItems.length >= 3) {
      setOrderingOrder(createDeterministicDerangedOrder(targetQ.orderingItems, `${targetQ.id}_${shuffleSeed}`));
    } else {
      setOrderingOrder([]);
    }
    setShortAnswerInput('');
    setShortAnswerEvalResult(null);
    setIsManuallyOverridden(false);
    setIsAnswered(false);
    setIsCurrentCorrect(null);
    setFeedbackGiven(null);

    if (activeReadAloudAudioRef.current) {
      activeReadAloudAudioRef.current.pause();
      activeReadAloudAudioRef.current = null;
    }
    setIsReadAloudLoading(false);
    setIsSpeaking(false);
    setReadAloudError(null);
  };

  /** Persiste de forma atómica y síncrona la transición a la siguiente pregunta o nivel. */
  const commitTransitionSession = (
    nextQ: Question,
    overrides: {
      currentIndex: number;
      level: number;
      activePracticeLevel: 1 | 2 | 3;
      levelCorrectCount: number;
      levelCorrectCounts?: Record<number, number>;
      errorQueue: Question[];
      isReinforcementMode: boolean;
      answeredQuestionIds: string[];
    }
  ) => {
    hasUserInteractedRef.current = true;
    setCurrentQuestion(nextQ);
    if (nextQ.id !== 'thea-placeholder-loading') {
      lastQId.current = nextQ.id;
    }

    const initialOrdering =
      nextQ.type === 'ordering' && nextQ.orderingItems && nextQ.orderingItems.length >= 3
        ? createDeterministicDerangedOrder(nextQ.orderingItems, `${nextQ.id}_${shuffleSeed}`)
        : [];

    persistSessionSnapshot({
      currentIndex: overrides.currentIndex,
      level: overrides.level,
      activePracticeLevel: overrides.activePracticeLevel,
      currentQuestionId: nextQ.id,
      currentQuestion: nextQ,
      selectedOption: null,
      selectedMultiIndices: [],
      matchingPairsMap: {},
      matchingChecked: false,
      placedChips: [],
      dragDropChecked: false,
      orderingOrder: initialOrdering,
      orderingChecked: false,
      isAnswered: false,
      isCurrentCorrect: null,
      shortAnswerInput: '',
      levelCorrectCount: overrides.levelCorrectCount,
      levelCorrectCounts: overrides.levelCorrectCounts ?? levelCorrectCounts,
      errorQueue: overrides.errorQueue,
      isReinforcementMode: overrides.isReinforcementMode,
      history: history.slice(0, 50),
      questionsAnsweredTotal,
      totalErrorsReinforced,
      answeredQuestionIds: overrides.answeredQuestionIds,
    });
  };

  const handleNext = () => {
    if (isAdvancingRef.current || isGeneratingTargeted || currentQ.id === 'thea-placeholder-loading') return;

    // Si la pregunta aún no está respondida y se pulsa el botón "Saltar pregunta", responderla automáticamente
    if (!isAnswered) {
      // Evitar salto accidental por doble clic rápido residual al avanzar
      if (Date.now() - lastQuestionLoadTimeRef.current < 650) {
        return;
      }
      handleSkipQuestion();
      return;
    }

    // Activar candado de avance para prevenir dobles ejecuciones
    isAdvancingRef.current = true;
    setIsAdvancing(true);
    lastQuestionLoadTimeRef.current = Date.now();
    setTimeout(() => {
      isAdvancingRef.current = false;
      setIsAdvancing(false);
    }, 600);

    let nextQ: Question = currentQ;
    let nextSavedLevel = level;
    let nextSavedActiveLevel = activePracticeLevel;
    let nextSavedCount = currentLevelCorrect;
    let nextSavedIndex = currentIndex;
    let nextSavedErrorQueue = errorQueue;
    let nextSavedReinforcement = isReinforcementMode;

    // Registrar ID en el conjunto de preguntas respondidas
    markQuestionAsAnswered(currentQ.id);

      // 1. Si la pregunta que acaba de responderse era una intervención socrática, marcarla completada
      if (currentQ?.isSocraticReformulation) {
        completedSocraticIdsRef.current.add(currentQ.id);
        setSocraticProfile(prev => ({
          ...prev,
          interventions: prev.interventions.map(i => {
            if (
              (i.reformulatedQuestion && i.reformulatedQuestion.id === currentQ.id) ||
              i.originalQuestionId === currentQ.originalFailedQuestionId ||
              i.concept === currentQ.topic
            ) {
              return { ...i, status: 'completed' as const };
            }
            return i;
          }),
        }));
      }

      // 2. Manejo de avance: Si se completó el objetivo del nivel actual (25 aciertos / 100%) mostrar resumen estilo Thea
      if (currentLevelCorrect >= levelTarget) {
        setShowLevelCompleteModal(true);
        return;
      } else if (isReinforcementMode && errorQueue.length > 0) {
        if (isCurrentCorrect) {
          // Remueve la pregunta superada de la cola de refuerzo
          const remainingQueue = errorQueue.slice(1);
          const allowedRemaining = remainingQueue.filter(q =>
            isCategoryAllowed(sanitizeQuestionStructure(q, kit.questions))
          );
          nextSavedErrorQueue = remainingQueue;
          setErrorQueue(remainingQueue);
          if (remainingQueue.length === 0 || allowedRemaining.length === 0) {
            nextSavedReinforcement = false;
            setIsReinforcementMode(false);
            const nextIdx = currentIndex + 1;
            nextSavedIndex = nextIdx;
            setCurrentIndex(nextIdx);
            nextQ = resolveNextQuestion(activePracticeLevel, nextIdx, false, [], currentQ.id);
            checkAndPrefetchQuestions(activePracticeLevel, nextIdx);
          } else {
            nextQ = allowedRemaining[0];
          }
        } else {
          // Si falló en refuerzo: nunca repetir una cola de 1 elemento espalda con espalda
          const missResult = rotateReinforcementQueueOnMiss(errorQueue);
          nextSavedErrorQueue = missResult.nextQueue;
          setErrorQueue(missResult.nextQueue);
          if (!missResult.stayInReinforcement) {
            nextSavedReinforcement = false;
            setIsReinforcementMode(false);
            if (missResult.deferredQuestion && !scheduledErrorReviewsRef.current.some(r => r.question.id === missResult.deferredQuestion!.id)) {
              scheduledErrorReviewsRef.current.push({
                question: missResult.deferredQuestion,
                targetIndex: currentIndex + 6,
              });
            }
            const nextIdx = currentIndex + 1;
            nextSavedIndex = nextIdx;
            setCurrentIndex(nextIdx);
            nextQ = resolveNextQuestion(activePracticeLevel, nextIdx, false, [], currentQ.id);
            checkAndPrefetchQuestions(activePracticeLevel, nextIdx);
          } else {
            const allowedRotated = missResult.nextQueue.filter(q =>
              q.id !== currentQ.id && isCategoryAllowed(sanitizeQuestionStructure(q, kit.questions))
            );
            nextQ = allowedRotated.length > 0
              ? allowedRotated[0]
              : resolveNextQuestion(activePracticeLevel, currentIndex + 1, false, [], currentQ.id);
          }
        }
      } else {
        // Avance normal a la siguiente pregunta del nivel actual
        const nextIdx = currentIndex + 1;
        nextSavedIndex = nextIdx;
        setCurrentIndex(nextIdx);
        nextQ = resolveNextQuestion(activePracticeLevel, nextIdx, false, [], currentQ.id);
        checkAndPrefetchQuestions(activePracticeLevel, nextIdx);
      }

    // Salvaguarda final: NUNCA permitir que nextQ sea la misma pregunta actual ni una ya respondida/saltada en bucle
    if (nextQ && nextQ.id === currentQ.id) {
      const targetDiffForNext = activePracticeLevel === 1 ? 'easy' : activePracticeLevel === 2 ? 'medium' : 'hard';
      const altPool = kit.questions.filter(
        q =>
          q.id !== currentQ.id &&
          isCategoryAllowed(q) &&
          !isQuestionAnswered(q.id) &&
          !skippedQuestionIdsRef.current.has(q.id) &&
          (selectedSectionIndices.length === 0 || selectedSectionIndices.includes(getQuestionSectionIndex(q))) &&
          (q.difficulty || 'easy') === targetDiffForNext
      );
      const alt = altPool[0];
      if (alt) {
        nextQ = alt;
      } else {
        setLoadingReason('fast-advance');
        void checkAndPrefetchQuestions(activePracticeLevel, nextSavedIndex, { isManualAction: false });
        nextQ = {
          id: 'thea-placeholder-loading',
          question: 'Sintetizando nuevas preguntas variadas del documento...',
          options: ['Cargando material...', 'Sintetizando conceptos...', 'Generando alternativas...', 'Preparando opciones...'],
          correctIndex: 0,
          explanation: 'Preparando preguntas nuevas del documento.',
          difficulty: targetDiffForNext,
          topic: 'General',
          type: 'multiple-choice',
        };
      }
    }

    if (nextQ?.id === 'thea-placeholder-loading') {
      setLoadingReason('fast-advance');
    }

    // Actualizar de forma explícita y controlada la pregunta mostrada
    if (nextQ) {
      commitTransitionSession(nextQ, {
        currentIndex: nextSavedIndex,
        level: nextSavedLevel,
        activePracticeLevel: nextSavedActiveLevel,
        levelCorrectCount: nextSavedCount,
        errorQueue: nextSavedErrorQueue,
        isReinforcementMode: nextSavedReinforcement,
        answeredQuestionIds: Array.from(answeredQuestionIdsRef.current),
      });
    }

    // 3. Limpieza DIRECTA e INCONDICIONAL de todos los estados para que NUNCA quede bloqueada
    resetQuestionAnswerState(nextQ);
  };

  const handleResetProgress = () => {
    setLevel(1);
    setActivePracticeLevel(1);
    setTargetLevel(1);
    setLevelCorrectCount(0);
    setLevelCorrectCounts({ 1: 0, 2: 0, 3: 0 });
    setErrorQueue([]);
    setIsReinforcementMode(false);
    setCurrentIndex(0);
    setAllCompleted(false);
    setShowLevelCompleteModal(false);
    setShowResetConfirmModal(false);
    setLevelUpBanner('');

    answeredQuestionIdsRef.current.clear();
    correctlyAnsweredIdsRef.current.clear();
    seenQuestionIdsRef.current.clear();
    skippedQuestionIdsRef.current.clear();
    completedSocraticIdsRef.current.clear();
    lastAnsweredTurnByIdRef.current.clear();
    recentShownRingRef.current = [];
    scheduledErrorReviewsRef.current = [];
    lastErrorReviewTriggerIndexRef.current = -999;
    lastSocraticTriggerIndexRef.current = -999;

    const firstQ = resolveNextQuestion(1, 0, false, []);
    setCurrentQuestion(firstQ);
    if (firstQ.id !== 'thea-placeholder-loading') {
      lastQId.current = firstQ.id;
      seenQuestionIdsRef.current.add(firstQ.id);
    }

    // Limpieza incondicional de respuestas activas
    setSelectedOption(null);
    setSelectedMultiIndices([]);
    setActiveMatchingTerm(null);
    setMatchingPairsMap({});
    setMatchingChecked(false);
    setPlacedChips([]);
    setDragDropChecked(false);
    setOrderingOrder([]);
    setOrderingChecked(false);
    setCurrentAnswerStatus(null);
    setCurrentAnswerScore(null);
    consecutiveCorrectStreakRef.current = 0;
    setShortAnswerInput('');
    setShortAnswerEvalResult(null);
    setIsManuallyOverridden(false);
    setIsAnswered(false);
    setIsCurrentCorrect(null);
    setFeedbackGiven(null);

    if (activeReadAloudAudioRef.current) {
      activeReadAloudAudioRef.current.pause();
      activeReadAloudAudioRef.current = null;
    }
    setIsReadAloudLoading(false);
    setIsSpeaking(false);
    setReadAloudError(null);

    // Actualizar almacenamiento manteniendo las respuestas previas en Historial y marcando resetAt explícito para sync multi-dispositivo
    hasUserInteractedRef.current = true;
    const now = Date.now();
    resetAtRef.current = now;
    const currentSession = authService.getSmartStudySession(userId || null, kit.id) || latestSessionRef.current;
    if (currentSession) {
      persistSessionSnapshot({
        ...currentSession,
        level: 1 as const,
        activePracticeLevel: 1 as const,
        currentQuestionId: firstQ?.id,
        currentQuestion: firstQ,
        selectedOption: null,
        selectedMultiIndices: [],
        matchingPairsMap: {},
        matchingChecked: false,
        placedChips: [],
        dragDropChecked: false,
        shortAnswerInput: '',
        levelCorrectCount: 0,
        levelCorrectCounts: { 1: 0, 2: 0, 3: 0 },
        currentIndex: 0,
        errorQueue: [],
        answeredQuestionIds: [],
        completedSocraticIds: [],
        isReinforcementMode: false,
        isAnswered: false,
        isCurrentCorrect: null,
        lastUpdated: now,
        resetAt: now,
      });
      if (userId && (googleDriveService.isLinked() || googleDriveService.getValidAccessToken())) {
        googleDriveService.scheduleProgressSync(userId, 0);
      }
    }
  };

  const handleAdvanceToNextLevel = () => {
    setShowLevelCompleteModal(false);
    const nextLevel = level + 1;
    const nextPracticeLvl = Math.min(3, Math.max(1, nextLevel)) as 1 | 2 | 3;
    const nextCount = levelCorrectCounts[nextLevel] ?? 0;
    const nextCounts = { ...levelCorrectCounts, [nextLevel]: nextCount };

    setLevel(nextLevel);
    setLevelCorrectCounts(nextCounts);
    setActivePracticeLevel(nextPracticeLvl);
    setTargetLevel(nextPracticeLvl);
    setLevelCorrectCount(nextCount);
    setErrorQueue([]);
    setIsReinforcementMode(false);
    setCurrentIndex(0);

    answeredQuestionIdsRef.current.clear();
    correctlyAnsweredIdsRef.current.clear();
    seenQuestionIdsRef.current.clear();
    skippedQuestionIdsRef.current.clear();
    completedSocraticIdsRef.current.clear();
    lastAnsweredTurnByIdRef.current.clear();
    recentShownRingRef.current = [];
    scheduledErrorReviewsRef.current = [];
    lastErrorReviewTriggerIndexRef.current = -999;
    lastSocraticTriggerIndexRef.current = -999;
    setLevelUpBanner(`¡Nivel ${level} Completado con Éxito! Iniciando ${getLevelMeta(nextLevel).title}`);

    const nextQ = resolveNextQuestion(nextPracticeLvl, 0, false, []);
    resetQuestionAnswerState(nextQ);
    if (nextQ) {
      commitTransitionSession(nextQ, {
        currentIndex: 0,
        level: nextLevel,
        activePracticeLevel: nextPracticeLvl,
        levelCorrectCount: nextCount,
        levelCorrectCounts: nextCounts,
        errorQueue: [],
        isReinforcementMode: false,
        answeredQuestionIds: [],
      });
    }
    if (pendingAdvanceTimerRef.current !== null) {
      clearTimeout(pendingAdvanceTimerRef.current);
    }
    const signal = questionTransitionAbortRef.current?.signal;
    pendingAdvanceTimerRef.current = setTimeout(() => {
      pendingAdvanceTimerRef.current = null;
      if (signal?.aborted) return;
      void checkAndPrefetchQuestionsRef.current(nextPracticeLvl, 0, { isManualAction: false });
    }, 260);
  };

  // Repasar sin gasto de tokens las preguntas válidas existentes mientras la IA está en pausa
  const handleReviewCurrentQuestions = useCallback(() => {
    const allCompliant = compliantKitQuestionsRef.current;
    if (allCompliant.length < 2) return;

    const allowedCompliant = filterQuestionsByTypeFilters(allCompliant, typeFiltersRef.current);
    const reviewPool = allowedCompliant.length >= 2 ? allowedCompliant : allCompliant;

    if (allowedCompliant.length < 2) {
      const nextFilters: SmartStudyTypeFilters = {
        multipleChoice: reviewPool.some(q => getCategoryForQuestion(q) === 'multipleChoice'),
        trueFalse: reviewPool.some(q => getCategoryForQuestion(q) === 'trueFalse'),
        practical: reviewPool.some(q => getCategoryForQuestion(q) === 'practical'),
        shortAnswer: reviewPool.some(q => getCategoryForQuestion(q) === 'shortAnswer'),
      };
      if (nextFilters.multipleChoice || nextFilters.trueFalse || nextFilters.practical || nextFilters.shortAnswer) {
        setTypeFilters(nextFilters);
        try {
          safeLocalStorageSetItem(`thea_study_type_filters_${kitRef.current.id}`, JSON.stringify(nextFilters));
        } catch {}
      }
    }

    const newestFirstHistoryQIds = (historyRef.current || [])
      .map(h => h?.questionId)
      .filter(Boolean);
    const excludeId =
      lastQId.current && lastQId.current !== 'thea-placeholder-loading' ? lastQId.current : undefined;
    const picked =
      pickLeastRecentlySeenQuestion(
        reviewPool,
        newestFirstHistoryQIds,
        excludeId,
        undefined,
        recentShownRingRef.current.slice(-6)
      ) || reviewPool[0];
    const sanitized = sanitizeQuestionStructure(picked, kitRef.current.questions);

    setPrefetchError(null);
    setTargetErrorNotice('');
    setIsReinforcementMode(false);
    hasUserInteractedRef.current = true;
    skipNextQuestionResetRef.current = true;
    setCurrentQuestion(sanitized);
    lastQId.current = sanitized.id;
    recordQuestionShown(sanitized.id);
    resetQuestionAnswerState(sanitized);

    const nextDifficultyLevel: 1 | 2 | 3 =
      sanitized.difficulty === 'hard' ? 3 : sanitized.difficulty === 'medium' ? 2 : 1;
    if (difficultyMode !== 'auto' && nextDifficultyLevel !== activePracticeLevel) {
      setActivePracticeLevel(nextDifficultyLevel);
      setTargetLevel(nextDifficultyLevel);
    }
  }, [activePracticeLevel, difficultyMode, getCategoryForQuestion]);

  const activeReadAloudAudioRef = useRef<HTMLAudioElement | null>(null);
  const memoizedKitAssets = useMemo(() => kit.assets || [], [kit.assets]);

  const stopReadAloud = useCallback(() => {
    readAloudReqIdRef.current += 1;
    if (activeReadAloudAudioRef.current) {
      activeReadAloudAudioRef.current.pause();
      activeReadAloudAudioRef.current = null;
    }
    setActiveAzureAudioUrl(null);
    setIsReadAloudLoading(false);
    setIsSpeaking(false);
  }, []);

  useEffect(() => {
    return () => {
      stopReadAloud();
    };
  }, [kit.id, stopReadAloud]);

  // Text-to-speech helper exclusivamente con voz Microsoft Azure Neural
  const handleReadAloud = async (text: string) => {
    setReadAloudError(null);
    if (isSpeaking || isReadAloudLoading) {
      stopReadAloud();
      return;
    }

    const reqId = ++readAloudReqIdRef.current;
    const signal = questionTransitionAbortRef.current?.signal;
    const speechText = sanitizeMathForSpeech(text);
    setIsReadAloudLoading(true);
    setIsSpeaking(true);
    try {
      const url = await synthesizeAzureEdgeSpeech(speechText || text, 'es-ES-ElviraNeural');
      if (signal?.aborted || reqId !== readAloudReqIdRef.current) {
        setIsReadAloudLoading(false);
        setIsSpeaking(false);
        return;
      }
      setActiveAzureAudioUrl(url);
      const audio = new Audio(url);
      activeReadAloudAudioRef.current = audio;
      setIsReadAloudLoading(false);
      audio.onended = () => {
        if (reqId !== readAloudReqIdRef.current) return;
        setActiveAzureAudioUrl(null);
        setIsSpeaking(false);
        activeReadAloudAudioRef.current = null;
      };
      audio.onerror = () => {
        if (reqId !== readAloudReqIdRef.current) return;
        setActiveAzureAudioUrl(null);
        setIsSpeaking(false);
        setIsReadAloudLoading(false);
        activeReadAloudAudioRef.current = null;
        setReadAloudError('No se pudo reproducir el audio con Azure Neural. Verifica tu conexión e inténtalo de nuevo.');
      };
      await audio.play();
    } catch (e) {
      if (signal?.aborted || reqId !== readAloudReqIdRef.current) return;
      console.warn('[SmartStudy] Fallo en síntesis Azure Neural:', e);
      setActiveAzureAudioUrl(null);
      activeReadAloudAudioRef.current = null;
      setIsReadAloudLoading(false);
      setIsSpeaking(false);
      setReadAloudError('No se pudo conectar con la voz Azure Neural. Verifica tu conexión e inténtalo de nuevo.');
    }
  };

  const levelLabels: Record<number, { title: string; badge: string; color: string; icon: React.ReactNode }> = {
    1: { title: 'Nivel 1: Fundamentos', badge: 'Principiante', color: 'from-emerald-500 to-teal-600', icon: <ShieldCheck className="w-5 h-5 text-emerald-400" /> },
    2: { title: 'Nivel 2: Aplicación y Relaciones', badge: 'Intermedio', color: 'from-blue-500 to-indigo-600', icon: <Target className="w-5 h-5 text-blue-400" /> },
    3: { title: 'Nivel 3: Dominio Crítico', badge: 'Experto', color: 'from-purple-500 to-amber-600', icon: <Award className="w-5 h-5 text-amber-400" /> },
  };

  const getLevelMeta = (lvl: number) =>
    levelLabels[lvl] || {
      title: `Nivel ${lvl}: Maestría Continua`,
      badge: 'Maestría+',
      color: 'from-amber-400 to-yellow-500',
      icon: <Trophy className="w-5 h-5 text-amber-300" />,
    };

  // ── Render Level Complete Celebration & Summary Modal ────────────────────
  if (showLevelCompleteModal) {
    const levelSummary = computeLevelProgressSummary({
      history,
      completedLevel: level,
      socraticMastery: socraticProfile.conceptMastery,
    });
    const isLightOrKitty = theme === 'light' || theme === 'kitty';
    return (
      <div className="max-w-3xl mx-auto px-4 py-8 sm:py-12 text-center animate-level-up">
        <div
          className={`rounded-3xl border p-6 sm:p-10 shadow-xl relative overflow-hidden ${
            theme === 'kitty'
              ? 'bg-white/95 border-pink-300 text-pink-950'
              : theme === 'light'
              ? 'bg-white border-amber-300 text-slate-900'
              : 'bg-thea-surface border-amber-500/40 text-white glass-specular'
          }`}
        >
          <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-3xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center mx-auto mb-5 text-amber-400">
            <Trophy className="w-8 h-8 sm:w-10 sm:h-10" />
          </div>

          <span
            className={`text-xs font-bold uppercase tracking-widest px-3 py-1 rounded-full border ${
              isLightOrKitty
                ? 'bg-amber-100 border-amber-300 text-amber-900'
                : 'text-amber-400 bg-amber-950/60 border-amber-500/30'
            }`}
          >
            ¡Nivel {level} Superado!
          </span>

          <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight mt-4 mb-2">
            {level === 3
              ? '¡Has Completado los 3 Niveles Base!'
              : `¡Completaste ${getLevelMeta(level).title}!`}
          </h2>

          <p
            className={`text-xs sm:text-sm max-w-xl mx-auto mb-6 leading-relaxed ${
              theme === 'kitty'
                ? 'text-pink-800'
                : theme === 'light'
                ? 'text-slate-600'
                : 'text-slate-300'
            }`}
          >
            {level >= 3
              ? 'Puedes seguir subiendo al Nivel ' + (level + 1) + ' sin límite con retos continuos o consolidar tu dominio en Flashcards y Exámenes.'
              : 'Resumen real de tu desempeño en este nivel antes de continuar al siguiente reto adaptativo.'}
          </p>

          <div className="grid grid-cols-3 gap-3 sm:gap-4 max-w-lg mx-auto mb-6 text-left">
            <div
              className={`p-3.5 sm:p-4 rounded-2xl border ${
                isLightOrKitty
                  ? 'bg-slate-50 border-slate-200'
                  : 'bg-thea-surfaceLight border-thea-border'
              }`}
            >
              <span className="text-[11px] text-slate-400 block mb-1">Respondidas</span>
              <span className="text-lg sm:text-xl font-bold tabular-nums">
                {levelSummary.questionsAnswered || currentLevelCorrect}
              </span>
            </div>
            <div
              className={`p-3.5 sm:p-4 rounded-2xl border ${
                isLightOrKitty
                  ? 'bg-slate-50 border-slate-200'
                  : 'bg-thea-surfaceLight border-thea-border'
              }`}
            >
              <span className="text-[11px] text-slate-400 block mb-1">Precisión Real</span>
              <span className="text-lg sm:text-xl font-bold text-amber-500 tabular-nums">
                {levelSummary.averageAccuracyPercent}%
              </span>
            </div>
            <div
              className={`p-3.5 sm:p-4 rounded-2xl border ${
                isLightOrKitty
                  ? 'bg-slate-50 border-slate-200'
                  : 'bg-thea-surfaceLight border-thea-border'
              }`}
            >
              <span className="text-[11px] text-slate-400 block mb-1">Reforzadas</span>
              <span className="text-lg sm:text-xl font-bold text-emerald-500 tabular-nums">
                +{totalErrorsReinforced}
              </span>
            </div>
          </div>

          {(levelSummary.strengths.length > 0 || levelSummary.developingSkills.length > 0) && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-2xl mx-auto mb-6 text-left">
              {levelSummary.strengths.length > 0 && (
                <div
                  className={`p-4 rounded-2xl border space-y-2 ${
                    isLightOrKitty
                      ? 'bg-emerald-50/80 border-emerald-200'
                      : 'bg-emerald-950/20 border-emerald-500/30'
                  }`}
                >
                  <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-500 block">
                    Fortalezas
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {levelSummary.strengths.map((s, idx) => (
                      <span
                        key={idx}
                        className={`text-[11px] font-semibold px-2.5 py-1 rounded-full border ${
                          isLightOrKitty
                            ? 'bg-white border-emerald-300 text-emerald-900'
                            : 'bg-emerald-500/15 border-emerald-500/35 text-emerald-200'
                        }`}
                      >
                        {s}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {levelSummary.developingSkills.length > 0 && (
                <div
                  className={`p-4 rounded-2xl border space-y-2 ${
                    isLightOrKitty
                      ? 'bg-amber-50/80 border-amber-200'
                      : 'bg-amber-950/20 border-amber-500/30'
                  }`}
                >
                  <span className="text-[11px] font-bold uppercase tracking-wider text-amber-500 block">
                    Habilidades en Desarrollo
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {levelSummary.developingSkills.map((s, idx) => (
                      <span
                        key={idx}
                        className={`text-[11px] font-semibold px-2.5 py-1 rounded-full border ${
                          isLightOrKitty
                            ? 'bg-white border-amber-300 text-amber-900'
                            : 'bg-amber-500/15 border-amber-500/35 text-amber-200'
                        }`}
                      >
                        {s}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {documentSections.length > 1 && (
            <div
              className={`max-w-2xl mx-auto mb-6 p-4 rounded-2xl border text-left space-y-2.5 ${
                isLightOrKitty
                  ? 'bg-slate-50/80 border-slate-200'
                  : 'bg-white/[0.025] border-white/[0.08]'
              }`}
            >
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 block">
                Enfoque de temas para el Nivel {level + 1}:
              </span>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedSectionIndices([])}
                  className={`px-3 py-1 rounded-full text-xs font-semibold border transition-[transform,background-color,border-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] cursor-pointer ${
                    selectedSectionIndices.length === 0
                      ? 'bg-rose-600 border-rose-500 text-white'
                      : isLightOrKitty
                      ? 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                      : 'bg-white/[0.04] border-white/10 text-slate-300 hover:bg-white/[0.08]'
                  }`}
                >
                  Todo el documento
                </button>
                {documentSections.slice(0, 8).map(sec => {
                  const active = selectedSectionIndices.includes(sec.index);
                  return (
                    <button
                      key={sec.index}
                      type="button"
                      onClick={() => toggleSectionFocus(sec.index)}
                      className={`px-3 py-1 rounded-full text-xs font-semibold border transition-[transform,background-color,border-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] cursor-pointer truncate max-w-[200px] ${
                        active
                          ? 'bg-rose-600 border-rose-500 text-white'
                          : isLightOrKitty
                          ? 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                          : 'bg-white/[0.04] border-white/10 text-slate-300 hover:bg-white/[0.08]'
                      }`}
                      title={sec.title}
                    >
                      {sec.index}. {sec.title}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-center gap-3 mb-4">
            <button
              type="button"
              onClick={handleAdvanceToNextLevel}
              className="inline-flex items-center gap-2 px-8 py-3.5 rounded-2xl bg-gradient-to-r from-rose-600 to-rose-700 hover:from-rose-500 hover:to-rose-600 text-white font-extrabold text-sm sm:text-base shadow-md transition-[transform,background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:-translate-y-0.5 cursor-pointer active:scale-[0.97]"
            >
              <Sparkles className="w-4 h-4" />
              <span>Continuar al Nivel {level + 1}</span>
              <ArrowRight className="w-5 h-5" />
            </button>
          </div>

          {level >= 3 && (
            <div className="space-y-4 pt-4 border-t border-thea-border/50">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 max-w-xl mx-auto">
                <button
                  type="button"
                  onClick={() => onNavigate && onNavigate('flashcards')}
                  className="p-3.5 rounded-2xl bg-thea-surfaceLight hover:bg-violet-900/30 border border-thea-border hover:border-violet-500/50 text-left transition-[background-color,border-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.98] cursor-pointer group shadow-sm"
                >
                  <div className="w-9 h-9 rounded-xl bg-violet-600/20 border border-violet-500/30 flex items-center justify-center text-violet-400 mb-2">
                    <BookOpen className="w-4 h-4" />
                  </div>
                  <span className="text-xs font-bold text-white block">Ir a Flashcards</span>
                  <span className="text-[11px] text-slate-400 block">Repaso espaciado</span>
                </button>

                <button
                  type="button"
                  onClick={() => onNavigate && onNavigate('tests')}
                  className="p-3.5 rounded-2xl bg-thea-surfaceLight hover:bg-amber-900/30 border border-thea-border hover:border-amber-500/50 text-left transition-[background-color,border-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.98] cursor-pointer group shadow-sm"
                >
                  <div className="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-500/30 flex items-center justify-center text-amber-400 mb-2">
                    <FileCheck2 className="w-4 h-4" />
                  </div>
                  <span className="text-xs font-bold text-white block">Dar un Examen</span>
                  <span className="text-[11px] text-slate-400 block">Simulacro cronometrado</span>
                </button>

                <button
                  type="button"
                  onClick={() => onNavigate && onNavigate('home')}
                  className="p-3.5 rounded-2xl bg-thea-surfaceLight hover:bg-emerald-900/30 border border-thea-border hover:border-emerald-500/50 text-left transition-[background-color,border-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.98] cursor-pointer group shadow-sm"
                >
                  <div className="w-9 h-9 rounded-xl bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center text-emerald-400 mb-2">
                    <Home className="w-4 h-4" />
                  </div>
                  <span className="text-xs font-bold text-white block">Volver al Inicio</span>
                  <span className="text-[11px] text-slate-400 block">Todos tus kits</span>
                </button>
              </div>

              <div className="pt-1">
                <button
                  type="button"
                  onClick={handleResetProgress}
                  className="text-xs text-slate-400 hover:text-white underline underline-offset-4 transition-colors duration-150 cursor-pointer"
                >
                  O reiniciar SmartStudy desde el Nivel 1 (0%)
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // ── Render All Levels Mastered ───────────────────────────────────────────
  if (allCompleted) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-12 text-center animate-level-up">
        <div className="bg-thea-surface rounded-3xl border border-emerald-500/40 p-8 sm:p-12 shadow-lg">
          <div className="w-20 h-20 rounded-3xl bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center mx-auto mb-6 text-emerald-400">
            <Award className="w-10 h-10" />
          </div>
          <h2 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-white mb-4">
            ¡Maestría Total del Material!
          </h2>
          <p className="text-slate-300 text-base max-w-lg mx-auto mb-8">
            Has completado los 3 niveles de aprendizaje activo (75 preguntas acertadas) sin dejar dudas pendientes.
          </p>

          <div className="space-y-4">
            <span className="text-xs uppercase tracking-wider font-extrabold text-emerald-400 block mb-2">
              ¿Qué deseas hacer a continuación?
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 max-w-xl mx-auto mb-6">
              <button
                type="button"
                onClick={() => onNavigate && onNavigate('flashcards')}
                className="p-4 rounded-2xl bg-thea-surfaceLight hover:bg-violet-900/30 border border-thea-border hover:border-violet-500/50 text-left transition-[background-color,border-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.98] cursor-pointer group shadow-sm"
              >
                <div className="w-10 h-10 rounded-xl bg-violet-600/20 border border-violet-500/30 flex items-center justify-center text-violet-400 mb-3 group-hover:scale-[1.03] transition-transform duration-150 ease-[var(--ease-out)]">
                  <BookOpen className="w-5 h-5" />
                </div>
                <span className="text-sm font-bold text-white block mb-1">Ir a Flashcards</span>
                <span className="text-xs text-slate-400 block leading-tight">Repasar tarjetas de memoria</span>
              </button>

              <button
                type="button"
                onClick={() => onNavigate && onNavigate('tests')}
                className="p-4 rounded-2xl bg-thea-surfaceLight hover:bg-amber-900/30 border border-thea-border hover:border-amber-500/50 text-left transition-[background-color,border-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.98] cursor-pointer group shadow-sm"
              >
                <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-500/30 flex items-center justify-center text-amber-400 mb-3 group-hover:scale-[1.03] transition-transform duration-150 ease-[var(--ease-out)]">
                  <FileCheck2 className="w-5 h-5" />
                </div>
                <span className="text-sm font-bold text-white block mb-1">Dar un Examen Final</span>
                <span className="text-xs text-slate-400 block leading-tight">Evaluación simulada cronometrada</span>
              </button>

              <button
                type="button"
                onClick={() => onNavigate && onNavigate('home')}
                className="p-4 rounded-2xl bg-thea-surfaceLight hover:bg-emerald-900/30 border border-thea-border hover:border-emerald-500/50 text-left transition-[background-color,border-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.98] cursor-pointer group shadow-sm"
              >
                <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center text-emerald-400 mb-3 group-hover:scale-[1.03] transition-transform duration-150 ease-[var(--ease-out)]">
                  <Home className="w-5 h-5" />
                </div>
                <span className="text-sm font-bold text-white block mb-1">Cerrar el Kit</span>
                <span className="text-xs text-slate-400 block leading-tight">Volver al inicio con todos mis kits</span>
              </button>
            </div>

            <button
              onClick={handleResetProgress}
              className="px-8 py-3 rounded-xl bg-gradient-to-r from-rose-600 to-rose-700 hover:from-rose-500 hover:to-rose-600 text-white font-bold transition-transform duration-150 ease-[var(--ease-out)] cursor-pointer shadow-sm active:scale-[0.97]"
            >
              Reiniciar Progreso de SmartStudy a 0%
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Salvaguarda: si el kit aún no tiene preguntas disponibles (evitar cortocircuitar el loader orbital o aviso de cuota)
  if ((!kit.questions || kit.questions.length === 0 || !currentQ) && !isPrefetching && !isGeneratingTargeted && !isQuotaPaused) {
    const handleManualGenerate = () => {
      void checkAndPrefetchQuestions(activePracticeLevel, 0, { isManualAction: true });
    };

    const isActivelyGenerating = isPrefetching || isGeneratingTargeted;
    return (
      <div className="max-w-md mx-auto px-6 py-24 text-center animate-fadeIn select-none">
        <div className={`w-16 h-16 mx-auto mb-4 rounded-2xl flex items-center justify-center ${
          theme === 'kitty'
            ? 'bg-pink-100 text-pink-600 border border-pink-300'
            : theme === 'light'
            ? 'bg-sky-100 text-sky-700 border border-sky-300'
            : 'bg-violet-600/20 text-violet-400 border border-violet-500/30'
        }`}>
          {isActivelyGenerating ? (
            <RefreshCw className="w-8 h-8 animate-spin" />
          ) : (
            <BookOpen className="w-8 h-8" />
          )}
        </div>
        <h3 className={`text-xl font-extrabold mb-2 tracking-tight ${
          theme === 'kitty' ? 'text-pink-900' : theme === 'light' ? 'text-zinc-900' : 'text-white'
        }`}>
          {isActivelyGenerating ? 'Generando preguntas con IA...' : 'Preparando preguntas de estudio'}
        </h3>
        <p className={`text-sm mb-6 max-w-sm mx-auto leading-relaxed ${
          theme === 'kitty' ? 'text-pink-700/80 font-medium' : theme === 'light' ? 'text-zinc-600 font-medium' : 'text-slate-400'
        }`}>
          {isActivelyGenerating
            ? 'Analizando el material base del kit con IA para crear preguntas verificadas a 0%...'
            : 'Este kit no tiene preguntas válidas generadas con IA aún. Puedes iniciarlas a partir de tu documento base.'}
        </p>
        <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
          <button
            type="button"
            onClick={handleManualGenerate}
            disabled={isActivelyGenerating}
            className={`w-full sm:w-auto px-6 py-3 rounded-xl font-bold text-sm shadow-md transition-[transform,background-color,opacity] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] cursor-pointer flex items-center justify-center gap-2 active:scale-[0.97] disabled:opacity-50 ${
              theme === 'kitty'
                ? 'bg-pink-600 hover:bg-pink-700 text-white shadow-pink-900/20'
                : theme === 'light'
                ? 'bg-sky-600 hover:bg-sky-700 text-white shadow-sky-900/20'
                : 'bg-violet-600 hover:bg-violet-500 text-white shadow-violet-900/30'
            }`}
          >
            <RefreshCw className={`w-4 h-4 ${isActivelyGenerating ? 'animate-spin' : ''}`} />
            <span>{isActivelyGenerating ? 'Generando...' : 'Iniciar Preguntas de Estudio'}</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate && onNavigate('home')}
            className={`w-full sm:w-auto px-5 py-3 rounded-xl text-sm font-semibold transition-[transform,background-color,border-color,color] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] cursor-pointer border active:scale-[0.97] ${
              theme === 'kitty'
                ? 'bg-white hover:bg-pink-50 border-pink-200 text-pink-700'
                : theme === 'light'
                ? 'bg-white hover:bg-slate-50 border-slate-300 text-slate-700'
                : 'bg-thea-surface border-thea-border text-slate-300 hover:text-white'
            }`}
          >
            Volver al Inicio
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full max-w-4xl mx-auto px-2.5 sm:px-6 py-2 sm:py-3.5 min-w-0 overflow-x-hidden">
      <h1 className="sr-only">{kit.title} — Smart Study</h1>
      {activeTab === 'history' ? (
        <div className="space-y-6 animate-fadeIn">
          {/* Header de Historial con botón de retorno a la práctica */}
          <div className="flex items-center justify-between pb-4 border-b border-white/[0.08] flex-wrap gap-3">
            <button
              onClick={() => setActiveTab('practice')}
              className="active-press px-4 sm:px-5 py-2 rounded-xl bg-white text-zinc-950 font-bold text-xs sm:text-sm flex items-center gap-2 transition-colors duration-150 cursor-pointer shadow-md hover:bg-zinc-200"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Volver a la Pregunta</span>
            </button>
            <h3 className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
              <History className="w-4 h-4 text-slate-400" />
              <span>Historial de Preguntas</span>
            </h3>
          </div>
          {/* Métricas del Historial */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 sm:gap-4">
            <div className="p-4 rounded-2xl bg-white/[0.025] border border-white/[0.08]">
              <span className="text-xs text-slate-400 block mb-1 font-medium">Aciertos</span>
              <span className="text-2xl font-bold text-white tabular-nums">
                {history.filter(h => h.isCorrect).length}
              </span>
            </div>
            <div className="p-4 rounded-2xl bg-white/[0.025] border border-white/[0.08]">
              <span className="text-xs text-slate-400 block mb-1 font-medium">Fallos / A Reforzar</span>
              <span className="text-2xl font-bold text-white tabular-nums">
                {history.filter(h => !h.isCorrect).length}
              </span>
            </div>
            <div className="p-4 rounded-2xl bg-white/[0.025] border border-white/[0.08]">
              <span className="text-xs text-slate-400 block mb-1 font-medium">Tasa de Acierto</span>
              <span className="text-2xl font-bold text-white tabular-nums">
                {history.length > 0
                  ? Math.round((history.filter(h => h.isCorrect).length / history.length) * 100)
                  : 0}%
              </span>
            </div>
          </div>

          {/* Filtros de Historial */}
          <div className="p-4 rounded-2xl bg-white/[0.025] border border-white/[0.08] flex items-center justify-between flex-wrap gap-3">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-semibold text-slate-400 flex items-center gap-1.5 mr-1">
                <Filter className="w-3.5 h-3.5" />
                Filtrar:
              </span>
              <button
                onClick={() => setHistoryFilter('all')}
                className={`active-press px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-colors duration-150 border tabular-nums ${
                  historyFilter === 'all'
                    ? 'bg-white/[0.12] text-white border-white/25 shadow-sm'
                    : 'bg-white/[0.03] text-slate-400 border-white/[0.08] hover:text-white hover:bg-white/[0.06]'
                }`}
              >
                Todas
              </button>
              <button
                onClick={() => setHistoryFilter('correct')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-colors duration-150 ${
                  historyFilter === 'correct'
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'bg-thea-surfaceLight text-slate-400 hover:text-white'
                }`}
              >
                Aciertos
              </button>
              <button
                onClick={() => setHistoryFilter('incorrect')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-colors duration-150 cursor-pointer ${
                  historyFilter === 'incorrect'
                    ? 'bg-rose-600 text-white shadow-sm'
                    : 'bg-thea-surfaceLight text-slate-400 hover:text-white'
                }`}
              >
                Fallos
              </button>
              <button
                onClick={() => setHistoryFilter('skipped')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-colors duration-150 cursor-pointer ${
                  historyFilter === 'skipped'
                    ? 'bg-slate-600 text-white shadow-sm'
                    : 'bg-thea-surfaceLight text-slate-400 hover:text-white'
                }`}
              >
                Saltadas
              </button>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-400">Nivel:</span>
              <select
                value={historyLevelFilter}
                onChange={e =>
                  setHistoryLevelFilter(e.target.value === 'all' ? 'all' : Number(e.target.value))
                }
                className="bg-thea-surfaceLight border border-thea-border text-slate-200 text-xs rounded-xl px-2.5 py-1.5 outline-none focus:border-amber-500 cursor-pointer"
              >
                <option value="all">Todos los Niveles</option>
                <option value="1">Nivel 1 (Fácil)</option>
                <option value="2">Nivel 2 (Intermedio)</option>
                <option value="3">Nivel 3 (Difícil)</option>
                {Array.from(new Set([level, ...history.map(h => h.level)])).filter(lv => lv >= 4).sort((a, b) => a - b).map(lv => (
                  <option key={lv} value={lv}>Nivel {lv} (Maestría+)</option>
                ))}
              </select>
            </div>
          </div>

          {/* Listado de Preguntas Respondidas */}
          {filteredHistory.length === 0 ? (
            <div className="text-center py-12 px-4 rounded-3xl bg-thea-surface border border-thea-border">
              <History className="w-12 h-12 text-slate-600 mx-auto mb-3" />
              <h3 className="text-lg font-bold text-white mb-1">
                {history.length === 0
                  ? 'Aún no has respondido preguntas en esta sesión'
                  : 'No hay preguntas con los filtros seleccionados'}
              </h3>
              <p className="text-sm text-slate-400 max-w-md mx-auto mb-6">
                {history.length === 0
                  ? 'Entra en el Modo Práctica para resolver preguntas. Cada respuesta, su corrección y la explicación pedagógica quedarán guardadas aquí.'
                  : 'Prueba cambiando los filtros seleccionados arriba para revisar otras respuestas.'}
              </p>
              <button
                onClick={() => setActiveTab('practice')}
                className="px-6 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-bold text-sm inline-flex items-center gap-2 transition-[transform,background-color] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] shadow-md"
              >
                <Target className="w-4 h-4" />
                <span>Volver al Modo Práctica</span>
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {filteredHistory.map((item, idx) => (
                <div
                  key={item.id}
                  className={`p-6 rounded-3xl border transition-[border-color,background-color] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] ${
                    item.actionType === 'skip'
                      ? 'bg-thea-surface border-slate-600/35 hover:border-slate-500/50'
                      : item.isCorrect
                        ? 'bg-thea-surface border-emerald-500/30 hover:border-emerald-500/50'
                        : 'bg-thea-surface border-rose-500/30 hover:border-rose-500/50'
                  }`}
                >
                  {/* Fila superior de metadatos */}
                  <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className={`w-7 h-7 rounded-lg flex items-center justify-center text-xs font-extrabold ${
                          item.actionType === 'skip'
                            ? 'bg-slate-700/40 text-slate-300 border border-slate-500/40'
                            : item.isCorrect
                              ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/40'
                              : 'bg-rose-500/20 text-rose-400 border border-rose-500/40'
                        }`}
                      >
                        {item.actionType === 'skip'
                          ? <SkipForward className="w-3.5 h-3.5" />
                          : item.isCorrect
                            ? <Check className="w-4 h-4" />
                            : <X className="w-4 h-4" />}
                      </span>
                      <span className="text-xs font-bold text-white tabular-nums">
                        Pregunta #{item.attemptNumber ?? Math.max(1, (questionsAnsweredTotal || filteredHistory.length) - idx)}
                      </span>
                      <span className="text-xs text-slate-500 tabular-nums">({item.timestamp})</span>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      {item.actionType === 'skip' && (
                        <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-slate-800/80 border border-slate-600/50 text-slate-300 font-semibold">
                          Saltada
                        </span>
                      )}
                      {item.status === 'partial' && item.actionType !== 'skip' && (
                        <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/40 text-amber-300 font-semibold tabular-nums">
                          Parcial {typeof item.score === 'number' ? `${Math.round(item.score * 100)}%` : ''}
                        </span>
                      )}
                      <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-thea-surfaceLight border border-thea-border text-slate-300 font-medium">
                        {item.topic}
                      </span>
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-violet-950/60 border border-violet-500/30 text-violet-300 font-semibold">
                        Nivel {item.level} ({item.difficulty === 'easy' ? 'Fácil' : item.difficulty === 'medium' ? 'Intermedio' : 'Difícil'})
                      </span>
                    </div>
                  </div>

                  {/* Enunciado de la Pregunta */}
                  <div className="text-[15px] sm:text-[17px] mb-4 leading-relaxed">
                    <QuestionPrompt text={item.questionText} topic={item.topic} />
                  </div>

                  {/* Comparativa: Tu Respuesta vs Respuesta Correcta */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-4">
                    <div
                      className={`p-4 rounded-2xl border ${
                        item.isCorrect
                          ? theme === 'dark'
                            ? 'bg-emerald-950/30 border-emerald-500/40 text-emerald-200'
                            : 'bg-emerald-50 border-emerald-300 text-emerald-950 shadow-xs'
                          : theme === 'dark'
                          ? 'bg-rose-950/30 border-rose-500/40 text-rose-200'
                          : 'bg-rose-50 border-rose-300 text-rose-950 shadow-xs'
                      }`}
                    >
                      <span className={`text-xs uppercase tracking-wider font-extrabold block mb-1 opacity-80 flex items-center gap-1.5 ${
                        item.isCorrect
                          ? theme === 'dark' ? 'text-emerald-400' : 'text-emerald-800'
                          : theme === 'dark' ? 'text-rose-400' : 'text-rose-800'
                      }`}>
                        {item.isCorrect ? (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        ) : (
                          <XCircle className="w-3.5 h-3.5" />
                        )}
                        Tu Respuesta:
                      </span>
                      <div className="text-sm font-semibold">
                        <FormattedText text={item.userAnswer} inlineOnly={true} />
                      </div>
                    </div>

                    <div className={`p-4 rounded-2xl border ${
                      theme === 'dark'
                        ? 'bg-emerald-950/20 border-emerald-500/30 text-emerald-300'
                        : 'bg-emerald-50 border-emerald-300 text-emerald-950 shadow-xs'
                    }`}>
                      <span className={`text-xs uppercase tracking-wider font-extrabold block mb-1 opacity-80 flex items-center gap-1.5 ${
                        theme === 'dark' ? 'text-emerald-400' : 'text-emerald-800'
                      }`}>
                        <Check className="w-3.5 h-3.5" />
                        Respuesta Correcta:
                      </span>
                      <div className={`text-sm font-semibold ${
                        theme === 'dark' ? 'text-emerald-100' : 'text-emerald-900'
                      }`}>
                        <FormattedText text={item.correctAnswer} inlineOnly={true} />
                      </div>
                    </div>
                  </div>

                  {/* Botón para desplegar / ocultar Justificación (acordeón único) */}
                  {(() => {
                    const historyEntryKey = item.id || `${item.questionId}-${idx}`;
                    const isJustificationOpen = expandedHistoryItemId === historyEntryKey;
                    return (
                      <>
                        <div className="pt-1 flex items-center justify-between flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => toggleHistoryJustification(historyEntryKey)}
                            className={`px-3.5 py-1.5 rounded-xl font-bold text-xs flex items-center gap-1.5 transition-[transform,background-color,border-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] shadow-sm cursor-pointer ${
                              isJustificationOpen
                                ? 'bg-violet-600 text-white hover:bg-violet-500 ring-1 ring-violet-400/50 shadow-violet-900/30'
                                : 'bg-thea-surfaceLight hover:bg-thea-surfaceLight/80 text-violet-300 border border-violet-500/30'
                            }`}
                          >
                            <FileText className="w-3.5 h-3.5 text-amber-400" />
                            <span>{isJustificationOpen ? 'Ocultar Justificación' : 'Justificación'}</span>
                            <ChevronDown
                              className={`w-3.5 h-3.5 transition-transform duration-200 ${
                                isJustificationOpen ? 'rotate-180' : ''
                              }`}
                            />
                          </button>

                          {!item.isCorrect && item.actionType !== 'skip' && (
                            <button
                              type="button"
                              onClick={() => handleHistoryIWasRight(item.id)}
                              className="px-3 py-1.5 rounded-xl font-bold text-xs flex items-center gap-1.5 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-300 transition-[transform,background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] cursor-pointer"
                            >
                              <CheckCheck className="w-3.5 h-3.5" />
                              <span>¡Tenía razón!</span>
                            </button>
                          )}
                        </div>

                        {/* Explicación Pedagógica (solo una activa a la vez) */}
                        {isJustificationOpen && (() => {
                    const matchedQ: Question = resolveHistoryQuestionForModal(item, kit.questions);

                    const effectiveExplanation = item.explanation || matchedQ.explanation || 'Respuesta fundamentada en el material de estudio analizado.';
                    const explanationQuestion: Question = matchedQ.explanation
                      ? matchedQ
                      : { ...matchedQ, explanation: effectiveExplanation };

                    return (
                      <div className="p-4 rounded-2xl bg-thea-surfaceLight/60 border border-thea-border/80 text-xs sm:text-sm text-slate-300 animate-fadeIn space-y-2 mt-2">
                        <div className="flex items-center justify-between mb-1.5 flex-wrap gap-2">
                          <span className="font-bold text-amber-400 flex items-center gap-1.5 text-xs">
                            <Lightbulb className="w-3.5 h-3.5" />
                            Explicación Conceptual:
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => handleOpenRAGModal(matchedQ, item.correctAnswer)}
                              className="px-2.5 py-1 rounded-lg bg-violet-950/60 border border-violet-500/40 text-violet-300 hover:text-white hover:bg-violet-600/40 transition-colors text-xs flex items-center gap-1 cursor-pointer active:scale-[0.98]"
                              title="Ver fragmento original del documento (RAG)"
                            >
                              <FileSearch className="w-3.5 h-3.5 text-violet-400" />
                              <span>Fragmento RAG</span>
                            </button>
                            <button
                              onClick={() => handleReadAloud(effectiveExplanation)}
                              className={`p-1 rounded-lg transition-colors cursor-pointer ${
                                isSpeaking || isReadAloudLoading
                                  ? 'text-white bg-violet-600/80'
                                  : 'text-slate-400 hover:text-white hover:bg-thea-surfaceLight'
                              }`}
                              title={isReadAloudLoading ? 'Cargando audio Azure...' : 'Escuchar explicación con Azure Neural'}
                            >
                              {isReadAloudLoading ? (
                                <Loader2 className="w-4 h-4 animate-spin" />
                              ) : (
                                <Volume2 className="w-4 h-4" />
                              )}
                            </button>
                          </div>
                        </div>

                        {readAloudError && (
                          <div className="px-2.5 py-1.5 rounded-xl bg-rose-950/50 border border-rose-500/35 text-rose-200 text-[11px] flex items-center justify-between gap-2">
                            <span className="truncate">{readAloudError}</span>
                            <button
                              type="button"
                              onClick={() => handleReadAloud(effectiveExplanation)}
                              className="px-2 py-0.5 rounded-md bg-white text-zinc-950 font-bold text-[10px] shrink-0 cursor-pointer active:scale-95"
                            >
                              Reintentar
                            </button>
                          </div>
                        )}

                        <div className="my-2">
                          <TheaExplanationView
                            question={explanationQuestion}
                            kitAssets={memoizedKitAssets}
                            kitCategory={kit.category}
                            onZoomImage={(asset) => setZoomAsset(asset)}
                          />
                        </div>
                      </div>
                    );
                  })()}
                      </>
                    );
                  })()}
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        /* ── MODO PRÁCTICA ACTIVA (DISTRIBUCIÓN PREMIUM SEGÚN CAPTURA) ───────── */
        <div className="w-full max-w-full min-w-0 animate-fadeIn">
          {/* ── TOP BAR: PROGRESS PILL + LEVEL INDICATOR + SETTINGS (APPLE / LINEAR STUDIO) ─── */}
          <div className="flex items-center justify-between gap-1.5 sm:gap-4 w-full max-w-full min-w-0">
            {/* Left: Progress Badge + Sleek Bar */}
            <div className="flex-1 min-w-0 flex items-center gap-1.5 sm:gap-3">
              {/* Pill sincronizada con HomeView: Nivel X: N/25 (Y%) */}
              <div
                className={`flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-full text-[11px] sm:text-xs font-semibold shrink-0 tabular-nums select-none ${
                  theme === 'light'
                    ? 'bg-[#f3ece8] border border-[#eae3df] text-[#181215]'
                    : theme === 'kitty'
                    ? 'bg-pink-100/90 border border-pink-200 text-pink-950'
                    : 'bg-white/[0.06] border border-white/[0.10] text-[#f6f2f4]'
                }`}
              >
                <Brain
                  strokeWidth={1.5}
                  className={`w-3.5 h-3.5 shrink-0 ${
                    theme === 'light'
                      ? 'text-[#be123c]'
                      : theme === 'kitty'
                      ? 'text-pink-600'
                      : 'text-[#e11d48]'
                  }`}
                />
                <span className="font-semibold whitespace-nowrap">Niv. {level}:</span>
                <span
                  className={`font-semibold tabular-nums ${
                    theme === 'light'
                      ? 'text-[#181215]'
                      : theme === 'kitty'
                      ? 'text-pink-950'
                      : 'text-[#f6f2f4]'
                  }`}
                >
                  {Math.min(100, Math.round((currentLevelCorrect / levelTarget) * 100))}%
                </span>
              </div>

              {/* Pista de Barra de Progreso GPU-nativa sólida (cero degradado) */}
              <div
                className={`flex-1 min-w-[24px] sm:min-w-[60px] h-1.5 rounded-full relative overflow-hidden ${
                  theme === 'light'
                    ? 'bg-[#181215]/[0.08]'
                    : theme === 'kitty'
                    ? 'bg-pink-200/70'
                    : 'bg-white/[0.10]'
                }`}
              >
                <div
                  className={`w-full h-full rounded-full origin-left transition-transform duration-[200ms] ease-[cubic-bezier(0.23,1,0.32,1)] ${
                    level >= 4
                      ? 'bg-amber-400'
                      : theme === 'kitty'
                      ? 'bg-pink-500'
                      : theme === 'light'
                      ? 'bg-[#be123c]'
                      : 'bg-[#e11d48]'
                  }`}
                  style={{
                    transform: `scaleX(${Math.min(100, Math.round((currentLevelCorrect / levelTarget) * 100)) / 100})`
                  }}
                />
              </div>
            </div>

            {/* Right: Hydrating Badge + Share + LevelIndicator + Settings Gear */}
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">

              {isHydratingQuestions && (
                <span
                  title="Completando preguntas de las demás secciones en segundo plano"
                  className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border tabular-nums ${
                    theme === 'light'
                      ? 'bg-[#f3ece8] border-[#eae3df] text-[#64595e]'
                      : theme === 'kitty'
                      ? 'bg-pink-100/90 border-pink-200 text-pink-700'
                      : 'bg-white/[0.06] border-white/[0.10] text-[#a89ca4]'
                  }`}
                >
                  <Loader2 className="w-3 h-3 animate-spin" strokeWidth={1.5} />
                  <span>Completando...</span>
                </span>
              )}

              {onShareKit && (
                <button
                  type="button"
                  onClick={() => onShareKit(kit)}
                  title="Compartir contenido base de este kit con enlace público de Google Drive"
                  className={`px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-full border text-xs font-medium flex items-center gap-1.5 transition-[background-color,border-color,color,transform] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] cursor-pointer active:scale-[0.97] ${
                    theme === 'light'
                      ? 'bg-white hover:bg-[#f3ece8] border-[#eae3df] text-[#181215]'
                      : theme === 'kitty'
                      ? 'bg-white hover:bg-pink-50 border-pink-200 text-pink-700'
                      : 'bg-white/[0.06] hover:bg-white/[0.11] border-white/[0.10] text-[#f6f2f4]'
                  }`}
                >
                  <Share2
                    strokeWidth={1.5}
                    className={`w-3.5 h-3.5 ${
                      theme === 'light'
                        ? 'text-[#64595e]'
                        : theme === 'kitty'
                        ? 'text-pink-600'
                        : 'text-[#a89ca4]'
                    }`}
                  />
                  <span className="hidden sm:inline">Compartir</span>
                </button>
              )}

              <LevelIndicator currentLevel={level} onResetClick={() => setShowResetConfirmModal(true)} />

              <button
                type="button"
                onClick={openConfigDrawer}
                title="Calibrar Dificultad y Enfoque Temático"
                className={`w-8 h-8 rounded-full border flex items-center justify-center transition-[background-color,border-color,color,transform] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] cursor-pointer active:scale-[0.96] ${
                  theme === 'light'
                    ? 'bg-white hover:bg-[#f3ece8] border-[#eae3df] text-[#64595e] hover:text-[#181215]'
                    : theme === 'kitty'
                    ? 'bg-white hover:bg-pink-50 border-pink-200 text-pink-600 hover:text-pink-900'
                    : 'bg-white/[0.06] hover:bg-white/[0.11] border-white/[0.10] text-[#a89ca4] hover:text-[#f6f2f4]'
                }`}
              >
                <Settings strokeWidth={1.5} className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Divider Line */}
          <div
            className={`w-full h-px my-2.5 sm:my-3.5 ${
              theme === 'light' ? 'bg-slate-200' : theme === 'kitty' ? 'bg-pink-200' : 'bg-white/[0.06]'
            }`}
          />

          {/* Notificación ligera de Nivel Completado / Subida de Nivel (120 FPS compositor-only) */}
          {levelUpBanner && (
            <div
              className={`mb-4 px-3.5 py-2.5 rounded-2xl border text-xs sm:text-sm flex items-center justify-between animate-level-up ${
                theme === 'light'
                  ? 'bg-white border-[#eae3df] text-[#181215] shadow-sm'
                  : theme === 'kitty'
                  ? 'bg-pink-50 border-pink-200 text-pink-950 shadow-sm'
                  : 'apple-glass-inner text-[#f6f2f4]'
              }`}
            >
              <div className="flex items-center gap-2.5">
                <TrendingUp
                  strokeWidth={1.5}
                  className={`w-4 h-4 shrink-0 ${
                    theme === 'kitty' ? 'text-pink-600' : theme === 'light' ? 'text-[#be123c]' : 'text-[#e11d48]'
                  }`}
                />
                <span className="font-semibold">{levelUpBanner}</span>
              </div>
              <button
                type="button"
                onClick={() => setLevelUpBanner('')}
                className={`p-1 rounded-full cursor-pointer transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.95] ${
                  theme === 'dark'
                    ? 'text-[#a89ca4] hover:text-[#f6f2f4] hover:bg-white/[0.08]'
                    : theme === 'kitty'
                    ? 'text-pink-600 hover:bg-pink-200/60'
                    : 'text-[#64595e] hover:bg-[#f3ece8]'
                }`}
              >
                <X className="w-4 h-4" strokeWidth={1.5} />
              </button>
            </div>
          )}

          {generateMoreError && (
            <div className="mb-4 p-2.5 rounded-xl bg-red-950/40 border border-red-500/30 text-xs text-red-200 flex items-center justify-between animate-fadeIn">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
                <span>{generateMoreError}</span>
              </div>
              <button onClick={() => setGenerateMoreError('')} className="text-slate-400 hover:text-white">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Notificación de Error en Generación Calibrada */}
          {targetErrorNotice && (
            <div className="mb-4 p-3 rounded-2xl bg-rose-950/40 border border-rose-500/30 text-xs sm:text-sm text-rose-200 flex items-center justify-between shadow-lg animate-fadeIn">
              <div className="flex items-center gap-2.5">
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                <span>{targetErrorNotice}</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    openConfigDrawer();
                  }}
                  className="px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 hover:text-white text-xs font-semibold cursor-pointer transition-colors"
                >
                  Reintentar en panel
                </button>
                <button
                  type="button"
                  onClick={() => setTargetErrorNotice('')}
                  className="text-rose-400 hover:text-white p-1 rounded-lg hover:bg-rose-800/40 cursor-pointer"
                  title="Descartar"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* ── PANTALLA DE CARGA ORBITAL ESTILO THEA / PAUSA POR CUOTA (120 FPS GPU / CERO BLUR) ── */}
          {isLoaderVisible ? (
            isQuotaPaused ? (
              <div
                className={`w-full min-h-[380px] sm:min-h-[440px] flex flex-col items-center justify-center p-7 sm:p-10 rounded-3xl border select-none my-4 animate-thea-loader-enter ${
                  theme === 'light'
                    ? 'bg-white/95 border-slate-200/90'
                    : theme === 'kitty'
                    ? 'bg-pink-50/95 border-pink-200/90'
                    : 'bg-[#1a0a12]/95 border-white/[0.08]'
                }`}
                style={{
                  boxShadow:
                    theme === 'light'
                      ? 'inset 0 1px 0 rgba(255,255,255,0.95), 0 1px 2px rgba(15,23,42,0.06), 0 18px 36px -8px rgba(15,23,42,0.1)'
                      : theme === 'kitty'
                      ? 'inset 0 1px 0 rgba(255,255,255,0.95), 0 1px 2px rgba(236,72,153,0.1), 0 18px 36px -8px rgba(236,72,153,0.16)'
                      : 'inset 0 1px 0 rgba(255,255,255,0.12), 0 1px 2px rgba(0,0,0,0.5), 0 8px 24px -4px rgba(0,0,0,0.4)',
                }}
              >
                <div
                  className={`w-14 h-14 rounded-2xl border flex items-center justify-center mb-5 ${
                    theme === 'light'
                      ? 'bg-amber-50 border-amber-200 text-amber-600'
                      : theme === 'kitty'
                      ? 'bg-pink-100 border-pink-300 text-pink-600'
                      : 'bg-amber-500/12 border-amber-400/30 text-amber-300'
                  }`}
                >
                  <Clock className="w-7 h-7" />
                </div>

                <h3
                  className={`text-lg sm:text-xl font-bold tracking-tight text-center ${
                    theme === 'light' ? 'text-slate-900' : theme === 'kitty' ? 'text-pink-950' : 'text-white'
                  }`}
                >
                  {isDailyQuotaExhausted
                    ? 'Límite diario de IA alcanzado'
                    : 'Pausa temporal por cuota de IA'}
                </h3>

                <p
                  className={`text-xs sm:text-sm text-center mt-2 max-w-md leading-relaxed ${
                    theme === 'light' ? 'text-slate-600' : theme === 'kitty' ? 'text-pink-900/75' : 'text-slate-400'
                  }`}
                >
                  {isDailyQuotaExhausted
                    ? 'Se alcanzó el cupo diario de generación. Puedes repasar tus preguntas actuales o estudiar Flashcards mientras se restablece el límite.'
                    : 'Las rutas de IA están en enfriamiento breve para proteger tu cuota. Puedes continuar repasando sin esperar o reintentar cuando termine el temporizador.'}
                </p>

                <div
                  className={`mt-5 px-6 py-3 rounded-2xl border flex items-center gap-3 ${
                    theme === 'light'
                      ? 'bg-slate-50 border-slate-200 text-slate-900'
                      : theme === 'kitty'
                      ? 'bg-white border-pink-200 text-pink-950'
                      : 'bg-white/[0.04] border-white/[0.1] text-white'
                  }`}
                  style={{
                    boxShadow:
                      theme === 'dark'
                        ? 'inset 0 1px 0 rgba(255,255,255,0.08)'
                        : 'inset 0 1px 0 rgba(255,255,255,0.9)',
                  }}
                >
                  <span
                    className={`text-[11px] font-semibold uppercase tracking-wider ${
                      theme === 'light' ? 'text-slate-500' : theme === 'kitty' ? 'text-pink-700/70' : 'text-slate-400'
                    }`}
                  >
                    Disponible en
                  </span>
                  <span className="font-mono text-2xl sm:text-3xl font-extrabold tracking-tight tabular-nums">
                    {formatQuotaCountdown(quotaRemainingMs)}
                  </span>
                </div>

                <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5 w-full max-w-lg">
                  <button
                    type="button"
                    onClick={() => {
                      setPrefetchError(null);
                      void checkAndPrefetchQuestions(activePracticeLevel, currentIndex, { isManualAction: true });
                    }}
                    className={`px-5 py-2.5 rounded-xl text-xs sm:text-sm font-semibold cursor-pointer flex items-center justify-center gap-2 transition-[transform,background-color,box-shadow,opacity] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] ${
                      theme === 'light'
                        ? 'bg-sky-600 hover:bg-sky-500 text-white'
                        : theme === 'kitty'
                        ? 'bg-pink-600 hover:bg-pink-500 text-white'
                        : 'bg-rose-600 hover:bg-rose-500 text-white'
                    }`}
                    style={{
                      boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.18), 0 4px 12px -2px rgba(0,0,0,0.28)',
                    }}
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Reintentar generación</span>
                  </button>

                  {compliantKitQuestions.length >= 2 && (
                    <button
                      type="button"
                      onClick={handleReviewCurrentQuestions}
                      className={`px-5 py-2.5 rounded-xl text-xs sm:text-sm font-semibold cursor-pointer flex items-center justify-center gap-2 border transition-[transform,background-color,box-shadow,opacity] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] ${
                        theme === 'light'
                          ? 'bg-white hover:bg-slate-50 border-slate-300 text-slate-900'
                          : theme === 'kitty'
                          ? 'bg-white hover:bg-pink-100/70 border-pink-300 text-pink-900'
                          : 'bg-white/[0.06] hover:bg-white/[0.11] border-white/[0.14] text-white'
                      }`}
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Practicar repaso con preguntas actuales</span>
                    </button>
                  )}

                  {onNavigate && (
                    <button
                      type="button"
                      onClick={() => onNavigate('flashcards')}
                      className={`px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold cursor-pointer flex items-center justify-center gap-2 border transition-[transform,background-color,box-shadow,opacity] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] ${
                        theme === 'light'
                          ? 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-700'
                          : theme === 'kitty'
                          ? 'bg-pink-50 hover:bg-pink-100 border-pink-200 text-pink-800'
                          : 'bg-white/[0.03] hover:bg-white/[0.08] border-white/[0.1] text-slate-300 hover:text-white'
                      }`}
                    >
                      <Layers className="w-3.5 h-3.5" />
                      <span>Ir a Flashcards</span>
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div
                className={`w-full min-h-[380px] sm:min-h-[440px] flex flex-col items-center justify-center p-8 rounded-3xl border select-none my-4 animate-thea-loader-enter ${
                  theme === 'light'
                    ? 'bg-white/95 border-slate-200/90'
                    : theme === 'kitty'
                    ? 'bg-pink-50/95 border-pink-200/90'
                    : 'bg-[#1a0a12]/95 border-white/[0.08]'
                }`}
                style={{
                  boxShadow:
                    theme === 'light'
                      ? 'inset 0 1px 0 rgba(255,255,255,0.95), 0 1px 2px rgba(15,23,42,0.06), 0 18px 36px -8px rgba(15,23,42,0.1)'
                      : theme === 'kitty'
                      ? 'inset 0 1px 0 rgba(255,255,255,0.95), 0 1px 2px rgba(236,72,153,0.1), 0 18px 36px -8px rgba(236,72,153,0.16)'
                      : 'inset 0 1px 0 rgba(255,255,255,0.12), 0 1px 2px rgba(0,0,0,0.5), 0 8px 24px -4px rgba(0,0,0,0.4)',
                }}
              >
                {/* Anillo orbital concéntrico GPU (transform-only, cero blur-2xl) */}
                <div className="relative w-24 h-24 mb-6 flex items-center justify-center">
                  {/* Pista exterior estática */}
                  <svg
                    className={`w-24 h-24 ${
                      theme === 'light'
                        ? 'text-sky-100'
                        : theme === 'kitty'
                        ? 'text-pink-200'
                        : 'text-white/[0.08]'
                    }`}
                    viewBox="0 0 96 96"
                    fill="none"
                    aria-hidden="true"
                  >
                    <circle cx="48" cy="48" r="42" stroke="currentColor" strokeWidth="3" />
                    <circle cx="48" cy="48" r="32" stroke="currentColor" strokeWidth="2" />
                  </svg>

                  {/* Órbita exterior activa (solo transform: rotate) */}
                  <div className="absolute inset-0 w-24 h-24 animate-thea-orbit pointer-events-none">
                    <svg
                      className={`w-24 h-24 ${
                        theme === 'light'
                          ? 'text-sky-600'
                          : theme === 'kitty'
                          ? 'text-pink-600'
                          : 'text-rose-400'
                      }`}
                      viewBox="0 0 96 96"
                      fill="none"
                      aria-hidden="true"
                    >
                      <circle
                        cx="48"
                        cy="48"
                        r="42"
                        stroke="currentColor"
                        strokeWidth="3.2"
                        strokeLinecap="round"
                        strokeDasharray="68 200"
                      />
                    </svg>
                  </div>

                  {/* Órbita interior contra-rotativa (solo transform: rotate) */}
                  <div className="absolute inset-0 w-24 h-24 animate-thea-orbit-reverse pointer-events-none opacity-75">
                    <svg
                      className={`w-24 h-24 ${
                        theme === 'light'
                          ? 'text-sky-400'
                          : theme === 'kitty'
                          ? 'text-pink-400'
                          : 'text-amber-300'
                      }`}
                      viewBox="0 0 96 96"
                      fill="none"
                      aria-hidden="true"
                    >
                      <circle
                        cx="48"
                        cy="48"
                        r="32"
                        stroke="currentColor"
                        strokeWidth="2.2"
                        strokeLinecap="round"
                        strokeDasharray="36 168"
                      />
                    </svg>
                  </div>

                  {/* Porcentaje progresivo centrado (tabular-nums, cero jitter) */}
                  <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                    <span
                      className={`text-lg font-extrabold tracking-tight tabular-nums leading-none ${
                        theme === 'light'
                          ? 'text-slate-900'
                          : theme === 'kitty'
                          ? 'text-pink-950'
                          : 'text-white'
                      }`}
                    >
                      {prefetchError && !isGeneratingTargeted && !isPrefetching
                        ? '!'
                        : `${Math.round(loaderProgress)}%`}
                    </span>
                  </div>
                </div>

                <h3
                  className={`text-base sm:text-lg font-bold tracking-tight text-center ${
                    theme === 'light' ? 'text-slate-900' : theme === 'kitty' ? 'text-pink-950' : 'text-white'
                  }`}
                >
                  {prefetchError && !isGeneratingTargeted && !isPrefetching
                    ? 'Esperando nuevas preguntas de IA'
                    : loadingReason === 'settings'
                    ? 'Aplicando configuración y generando preguntas...'
                    : loadingReason === 'fast-advance'
                    ? 'Preparando tus siguientes preguntas...'
                    : 'Generando preguntas...'}
                </h3>

                <p
                  className={`text-xs text-center mt-1.5 max-w-sm leading-relaxed ${
                    theme === 'light' ? 'text-slate-500' : theme === 'kitty' ? 'text-pink-800/75' : 'text-slate-400'
                  }`}
                >
                  {prefetchError && !isGeneratingTargeted && !isPrefetching
                    ? prefetchError
                    : `Sintetizando lote pedagógico adaptado a Nivel ${targetLevel}`}
                </p>

                {/* Barra de progreso GPU scaleX (cero width transition, cero transition: all) */}
                {!(prefetchError && !isGeneratingTargeted && !isPrefetching) && (
                  <div className="w-full max-w-xs mt-5">
                    <div
                      className={`w-full h-1.5 rounded-full overflow-hidden ${
                        theme === 'light'
                          ? 'bg-slate-200/80'
                          : theme === 'kitty'
                          ? 'bg-pink-200/80'
                          : 'bg-white/[0.08]'
                      }`}
                    >
                      <div
                        className={`h-full w-full rounded-full ${
                          theme === 'light'
                            ? 'bg-sky-600'
                            : theme === 'kitty'
                            ? 'bg-pink-600'
                            : 'bg-rose-500'
                        }`}
                        style={{
                          transformOrigin: 'left center',
                          transform: `scaleX(${Math.max(0.02, Math.min(0.99, loaderProgress / 100))})`,
                          transition: 'transform 180ms cubic-bezier(0.23, 1, 0.32, 1)',
                        }}
                      />
                    </div>
                  </div>
                )}

                {prefetchError && !isGeneratingTargeted && !isPrefetching && (
                  <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        setPrefetchError(null);
                        void checkAndPrefetchQuestions(activePracticeLevel, currentIndex, { isManualAction: true });
                      }}
                      className={`px-5 py-2.5 rounded-xl text-xs font-semibold cursor-pointer transition-[transform,background-color,box-shadow,opacity] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] flex items-center gap-2 ${
                        theme === 'light'
                          ? 'bg-sky-600 hover:bg-sky-500 text-white'
                          : theme === 'kitty'
                          ? 'bg-pink-600 hover:bg-pink-500 text-white'
                          : 'bg-rose-600 hover:bg-rose-500 text-white'
                      }`}
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Reintentar generación</span>
                    </button>

                    {compliantKitQuestions.length >= 2 && (
                      <button
                        type="button"
                        onClick={handleReviewCurrentQuestions}
                        className={`px-4 py-2.5 rounded-xl text-xs font-semibold cursor-pointer border transition-[transform,background-color,box-shadow,opacity] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] flex items-center gap-2 ${
                          theme === 'light'
                            ? 'bg-white hover:bg-slate-50 border-slate-300 text-slate-900'
                            : theme === 'kitty'
                            ? 'bg-white hover:bg-pink-100/70 border-pink-300 text-pink-900'
                            : 'bg-white/[0.06] hover:bg-white/[0.11] border-white/[0.14] text-white'
                        }`}
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Practicar repaso con preguntas actuales</span>
                      </button>
                    )}

                    {onNavigate && (
                      <button
                        type="button"
                        onClick={() => onNavigate('flashcards')}
                        className={`px-4 py-2.5 rounded-xl text-xs font-semibold cursor-pointer border transition-[transform,background-color,box-shadow,opacity] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] flex items-center gap-2 ${
                          theme === 'light'
                            ? 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-700'
                            : theme === 'kitty'
                            ? 'bg-pink-50 hover:bg-pink-100 border-pink-200 text-pink-800'
                            : 'bg-white/[0.03] hover:bg-white/[0.08] border-white/[0.1] text-slate-300 hover:text-white'
                        }`}
                      >
                        <Layers className="w-3.5 h-3.5" />
                        <span>Ir a Flashcards</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )
          ) : (
            <>
          {/* Visual Diagram/Asset if strictly necessary */}
          {isImageStrictlyNecessary(currentQ) && currentQ.sourceAsset && (
            <div className="mb-6 p-4 rounded-2xl bg-[#200814]/80 border border-violet-500/30 overflow-hidden">
              <div className="flex items-center justify-between mb-2 flex-wrap gap-2">
                <span className="text-xs font-bold text-violet-300 flex items-center gap-1.5 uppercase tracking-wider">
                  <ImageIcon className="w-3.5 h-3.5 text-violet-400" />
                  {currentQ.sourceAsset.type === 'image' ? 'Figura / Diagrama de Referencia' : 'Tabla de Datos'}
                </span>
                <div className="flex items-center gap-2">
                  {currentQ.sourcePageOrSlide && (
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-thea-bg border border-thea-border text-slate-300 tabular-nums">
                      Diapositiva / Pág. {resolveRealPageNumber(currentQ.sourceChunkText, currentQ.sourceExcerpt, currentQ.sourcePageOrSlide, kit.chunks) || currentQ.sourcePageOrSlide}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => handleOpenRAGModal(currentQ, safeOptions[safeCorrectIndex])}
                    className="text-[11px] px-2.5 py-0.5 rounded-lg bg-violet-950/60 border border-violet-500/40 text-violet-300 hover:text-white hover:bg-violet-600/40 transition-colors flex items-center gap-1 cursor-pointer active:scale-[0.98]"
                    title="Ver fragmento original del documento (RAG)"
                  >
                    <FileSearch className="w-3 h-3 text-violet-400" />
                    <span>Ver cita RAG</span>
                  </button>
                </div>
              </div>
              {(activeAssetDataUrl || currentQ.sourceAsset.dataUrl) && (
                <div
                  onClick={() => setZoomAsset(currentQ.sourceAsset ? { ...currentQ.sourceAsset, dataUrl: activeAssetDataUrl || currentQ.sourceAsset.dataUrl } : null)}
                  className="rounded-xl overflow-hidden bg-white border border-slate-200 flex items-center justify-center p-2 mb-2 max-h-72 cursor-pointer hover:border-violet-500/60 transition-colors group relative"
                  title="Clic para ampliar y hacer zoom interactivo"
                >
                  <img
                    src={activeAssetDataUrl || currentQ.sourceAsset.dataUrl}
                    alt={currentQ.sourceAsset.caption || 'Activo del documento'}
                    className="max-h-64 object-contain rounded-lg group-hover:scale-[1.02] transition-transform duration-200"
                  />
                  <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center pointer-events-none">
                    <div className="w-9 h-9 rounded-full bg-violet-600/90 text-white flex items-center justify-center shadow-lg transform translate-y-1 group-hover:translate-y-0 transition-transform">
                      <ZoomIn className="w-4 h-4" />
                    </div>
                  </div>
                </div>
              )}
              {currentQ.sourceAsset.caption && (
                <p className="text-xs text-slate-400 italic text-center">
                  {currentQ.sourceAsset.caption}
                </p>
              )}
            </div>
          )}

          {/* Badge de advertencia si la pregunta fue revelada previamente en el Banco de Preguntas */}
          {isCurrentQRevealed && (
            <div
              className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl text-xs font-semibold mb-4 animate-fadeIn ${
                theme === 'light'
                  ? 'bg-amber-50/95 border border-amber-300/90 text-amber-900 shadow-xs'
                  : theme === 'kitty'
                  ? 'bg-amber-100/90 border border-amber-300/90 text-amber-950 shadow-xs'
                  : 'bg-amber-500/15 border border-amber-500/40 text-amber-300'
              }`}
            >
              <EyeOff
                className={`w-4 h-4 shrink-0 ${
                  theme === 'dark' ? 'text-amber-400' : 'text-amber-700'
                }`}
              />
              <span>Pregunta revelada previamente (no suma avance al progreso)</span>
            </div>
          )}

          {/* Badge de advertencia para preguntas de detección de concepto falso / impostor */}
          {(qType === 'multiple-choice' || qType === 'multi-select') && isFalseConceptQuestion(currentQ) && (
            <div
              className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl text-xs font-bold mb-4 animate-fadeIn ${
                theme === 'light'
                  ? 'bg-rose-50/95 border border-rose-300/90 text-rose-950 shadow-xs'
                  : theme === 'kitty'
                  ? 'bg-pink-100/90 border border-pink-300 text-pink-950 shadow-xs'
                  : 'bg-rose-500/15 border border-rose-500/40 text-rose-300'
              }`}
            >
              <AlertTriangle
                className={`w-3.5 h-3.5 shrink-0 ${
                  theme === 'dark' ? 'text-rose-400' : theme === 'kitty' ? 'text-pink-700' : 'text-rose-700'
                }`}
              />
              <span>Atención: Selecciona el concepto EQUIVOCADO o la afirmación FALSA</span>
            </div>
          )}

          {/* Línea editorial de Subtema (Apple Editorial Glass — sin caja ni mayúsculas pesadas) */}
          {currentSubtopic && (
            <div
              className={`flex items-center gap-2 text-[12.5px] font-medium mb-2.5 select-none animate-fadeIn max-w-full min-w-0 ${
                theme === 'light'
                  ? 'text-[#64595e]'
                  : theme === 'kitty'
                  ? 'text-pink-700/85'
                  : 'text-[#a89ca4]'
              }`}
            >
              <span
                aria-hidden="true"
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  theme === 'light' ? 'bg-[#be123c]' : theme === 'kitty' ? 'bg-pink-500' : 'bg-[#e11d48]'
                }`}
              />
              <span className="truncate sm:whitespace-normal">
                <FormattedText text={currentSubtopic.replace(/[•●▪]/g, '').trim()} inlineOnly={true} />
              </span>
            </div>
          )}

          {/* Question Title en contenedor interior Apple Glass */}
          <div className="apple-glass-inner rounded-2xl border px-4 sm:px-5 py-3.5 sm:py-4 mb-4 sm:mb-5">
            <QuestionPrompt
              as="h2"
              text={
                qType === 'drag-drop' && (hasBlankPlaceholderOutsideMath(currentQ.question) || !currentQ.question || currentQ.question === effectiveTemplateSentence)
                  ? (currentQ.topic
                      ? `Completa los espacios en blanco sobre **${currentQ.topic}**:`
                      : 'Completa los espacios en blanco del siguiente enunciado:')
                  : (currentQ.question || '')
              }
              topic={currentQ.topic}
              className="w-full max-w-full min-w-0 break-words"
            />
          </div>

          {/* ── QUESTION TYPE RENDERERS ────────────────────────────────────── */}

          {/* 1. MULTIPLE CHOICE RENDERER */}
          {qType === 'multiple-choice' && (
            <MultipleChoiceRenderer
              safeOptions={safeOptions}
              safeCorrectIndex={safeCorrectIndex}
              selectedOption={selectedOption}
              isAnswered={isAnswered}
              onSelectOption={handleSelectSingleOption}
            />
          )}

          {/* 2. MULTI-SELECT RENDERER */}
          {qType === 'multi-select' && (
            <MultiSelectRenderer
              safeOptions={safeOptions}
              safeCorrectIndices={safeCorrectIndices}
              selectedMultiIndices={selectedMultiIndices}
              isAnswered={isAnswered}
              onToggleIndex={handleToggleMultiIndex}
              onCheckSelection={handleCheckMultiSelect}
            />
          )}

        {/* 3. MATCHING (CONCEPT PAIRING) RENDERER */}
        {qType === 'matching' && currentQ.matchingPairs && (
          <MatchingRenderer
            matchingPairs={currentQ.matchingPairs}
            shuffledDefinitions={shuffledDefinitions}
            matchingPairsMap={matchingPairsMap}
            matchingChecked={matchingChecked}
            activeMatchingTerm={activeMatchingTerm}
            correctMatchingFormula={correctMatchingFormula}
            isAnswered={isAnswered}
            onTermClick={handleTermClick}
            onDefClick={handleDefClick}
            onCheckMatching={handleCheckMatching}
          />
        )}

        {/* 4. DRAG & DROP / WORD BANK RENDERER */}
        {qType === 'drag-drop' && effectiveTemplateSentence && effectiveBlanksCorrect.length > 0 && (
          <DragDropRenderer
            effectiveTemplateSentence={effectiveTemplateSentence}
            effectiveBlanksCorrect={effectiveBlanksCorrect}
            effectiveWordBank={effectiveWordBank}
            placedChips={placedChips}
            dragDropChecked={dragDropChecked}
            isAnswered={isAnswered}
            draggedChip={draggedChip}
            onSetDraggedChip={setDraggedChip}
            onPlaceChip={handlePlaceChip}
            onRemovePlacedChip={handleRemovePlacedChip}
            onCheckDragDrop={handleCheckDragDrop}
          />
        )}


        {/* 4b. ORDERING RENDERER */}
        {qType === 'ordering' && Array.isArray(currentQ.orderingItems) && currentQ.orderingItems.length >= 3 && (
          <OrderingRenderer
            orderingItems={currentQ.orderingItems}
            orderingOrder={orderingOrder}
            orderingHint={currentQ.orderingHint}
            isAnswered={isAnswered}
            onReorder={nextOrder => {
              hasUserInteractedRef.current = true;
              setOrderingOrder(nextOrder);
              persistSessionSnapshot({ orderingOrder: nextOrder });
            }}
            onCheckOrdering={handleCheckOrdering}
          />
        )}

        {/* 5. TRUE / FALSE RENDERER */}
        {qType === 'true-false' && (
          <TrueFalseRenderer
            selectedOption={selectedOption}
            safeCorrectIndex={safeCorrectIndex}
            isAnswered={isAnswered}
            onSelectOption={handleSelectSingleOption}
          />
        )}

        {/* 7. SHORT ANSWER RENDERER */}
        {qType === 'short-answer' && (
          <ShortAnswerRenderer
            shortAnswerInput={shortAnswerInput}
            isAnswered={isAnswered}
            isEvaluatingShortAnswer={isEvaluatingShortAnswer}
            shortAnswerEvalResult={shortAnswerEvalResult}
            answerStatus={currentAnswerStatus || undefined}
            idealAnswerOrExplanation={currentQ.idealAnswer || currentQ.explanation}
            isMathQuestion={
              kitMathProfile.isMathSuggested ||
              /\$|\\\(|\\\[|\\frac|\\sqrt|=/.test(currentQ.question || '')
            }
            onInputChange={(val: string) => {
              hasUserInteractedRef.current = true;
              hasPendingLocalChangeRef.current = true;
              if (latestSessionRef.current) {
                latestSessionRef.current = {
                  ...latestSessionRef.current,
                  shortAnswerInput: val,
                };
              }
              setShortAnswerInput(val);
            }}
            onSubmit={handleSubmitShortAnswer}
          />
        )}

        {/* ── ESTADO INMEDIATO DE LA RESPUESTA PARA PREGUNTAS ABIERTAS, EMPAREJAMIENTO, ORDEN Y MULTI ─── */}
        {isAnswered && (qType === 'short-answer' || qType === 'matching' || qType === 'ordering' || (qType === 'multi-select' && currentAnswerStatus === 'partial')) && (() => {
          const rawFeedback = currentQ.idealAnswer || currentQ.explanation || '';
          const parsedFeedback = parseExplanationDetails(rawFeedback);
          const isPartial = !isCurrentCorrect && currentAnswerStatus === 'partial';

          return (
            <div className={`p-4 sm:p-5 rounded-2xl mb-6 flex items-start justify-between gap-4 border shadow-lg animate-feedbackPop ${
              isCurrentCorrect
                ? theme === 'kitty'
                  ? 'bg-emerald-50/95 border-emerald-300 text-emerald-950 ring-1 ring-emerald-300/60 shadow-sm'
                  : theme === 'light'
                  ? 'bg-emerald-50/95 border-emerald-300 text-emerald-950 ring-1 ring-emerald-300/60 shadow-sm'
                  : 'bg-emerald-950/70 border-emerald-500/60 text-emerald-200 ring-1 ring-emerald-500/40'
                : isPartial
                ? theme === 'kitty' || theme === 'light'
                  ? 'bg-amber-50/95 border-amber-300 text-amber-950 ring-1 ring-amber-200 shadow-sm'
                  : 'bg-amber-950/60 border-amber-500/50 text-amber-200 ring-1 ring-amber-500/35'
                : theme === 'kitty'
                ? 'bg-rose-50/95 border-rose-300 text-rose-950 ring-1 ring-rose-200 shadow-sm'
                : theme === 'light'
                ? 'bg-rose-50 border-rose-300 text-rose-950 ring-1 ring-rose-200 shadow-sm'
                : 'bg-rose-950/70 border-rose-500/60 text-rose-200 ring-1 ring-rose-500/40'
            }`}>
              <div className="flex items-start gap-3.5 flex-1 min-w-0">
                <div className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 font-bold mt-0.5 shadow-xs ${
                  isCurrentCorrect
                    ? theme === 'dark'
                      ? 'bg-emerald-500 text-slate-950'
                      : 'bg-emerald-600 text-white'
                    : isPartial
                    ? 'bg-amber-500 text-zinc-950'
                    : 'bg-rose-500 text-white'
                }`}>
                  {isCurrentCorrect ? <Check className="w-5 h-5 stroke-[3]" /> : isPartial ? <CheckCheck className="w-4 h-4 stroke-[2.5]" /> : <X className="w-5 h-5 stroke-[3]" />}
                </div>

                <div className="flex-1 min-w-0">
                  <p className={`font-extrabold text-[15px] sm:text-[17px] tabular-nums ${
                    theme === 'dark'
                      ? 'text-white'
                      : isCurrentCorrect
                      ? 'text-emerald-950'
                      : isPartial
                      ? 'text-amber-950'
                      : 'text-rose-950'
                  }`}>
                    {isManuallyOverridden
                      ? '¡Respuesta Reclasificada! (¡Tenía razón!)'
                      : isCurrentCorrect
                      ? '¡Respuesta Correcta!'
                      : isPartial
                      ? `Parcialmente Correcto (${Math.round((currentAnswerScore ?? 0.5) * 100)}%)`
                      : 'Respuesta Incorrecta'}
                  </p>

                  {isCurrentCorrect ? (
                    <p className={`text-[13px] sm:text-[15px] mt-1 ${
                      theme === 'dark' ? 'text-emerald-200/90' : 'text-emerald-800 font-medium'
                    }`}>
                      {qType === 'matching' && correctMatchingFormula
                        ? `Has emparejado todos los conceptos con exactitud: ${correctMatchingFormula}.`
                        : qType === 'ordering'
                        ? 'Has ordenado la secuencia completa con exactitud.'
                        : 'Tu respuesta coincide conceptualmente con la solución esperada.'}
                    </p>
                  ) : (
                    <div className={`text-[13px] sm:text-[15px] mt-1.5 space-y-2 ${
                      theme === 'dark' ? 'text-slate-200' : 'text-slate-700'
                    }`}>
                      {qType === 'matching' && correctMatchingFormula && (
                        <div className={`text-[13px] ${
                          theme === 'dark' ? 'text-rose-300' : 'text-rose-800'
                        }`}>
                          <span className="font-bold opacity-90">Emparejamientos correctos: </span>
                          <span className={`font-black ${
                            theme === 'dark' ? 'text-white' : 'text-rose-950'
                          }`}>
                            {correctMatchingFormula}
                          </span>
                        </div>
                      )}

                      {parsedFeedback.main && qType !== 'ordering' && (
                        <div className={`leading-relaxed ${
                          theme === 'dark' ? 'text-slate-200' : 'text-slate-800 font-medium'
                        }`}>
                          <span className={`font-bold mr-1.5 ${
                            theme === 'dark' ? (isPartial ? 'text-amber-300' : 'text-rose-300') : (isPartial ? 'text-amber-800' : 'text-rose-700')
                          }`}>
                            {qType === 'matching' ? 'Fundamento esperado:' : 'La respuesta esperada era:'}
                          </span>
                          <FormattedText text={parsedFeedback.main} inlineOnly={true} />
                        </div>
                      )}

                      {parsedFeedback.reference && (
                        <div className={`text-xs rounded-xl px-3 py-2 border-l-2 flex items-start gap-2 ${
                          theme === 'dark'
                            ? 'text-rose-200/95 bg-black/30 border-rose-400'
                            : 'text-rose-900 bg-rose-100/70 border-rose-500'
                        }`}>
                          <BookOpen className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                            theme === 'dark' ? 'text-rose-300' : 'text-rose-700'
                          }`} />
                          <div className="leading-normal">
                            <span className={`font-semibold mr-1.5 ${
                              theme === 'dark' ? 'text-rose-300' : 'text-rose-800'
                            }`}>
                              Referencia en el texto:
                            </span>
                            <span className="italic opacity-90">
                              &quot;<FormattedText text={parsedFeedback.reference} inlineOnly={true} />&quot;
                            </span>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {!isCurrentCorrect && (
                <button
                  type="button"
                  onClick={handleIWasRight}
                  className={`px-4 py-2 rounded-full font-bold text-xs flex items-center gap-1.5 transition-[background-color,border-color,transform] duration-150 ease-[var(--ease-out)] shadow-sm cursor-pointer shrink-0 active:scale-[0.97] whitespace-nowrap mt-0.5 ${
                    theme === 'dark'
                      ? 'bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/50 text-amber-300'
                      : 'bg-amber-100 hover:bg-amber-200 border border-amber-400/80 text-amber-900 shadow-xs'
                  }`}
                  title="Si consideras que tu respuesta era válida o la IA fue demasiado estricta, haz clic para marcarla como correcta"
                >
                  <CheckCheck className={`w-3.5 h-3.5 ${
                    theme === 'dark' ? 'text-amber-300' : 'text-amber-700'
                  }`} />
                  <span>¡Tenía razón!</span>
                </button>
              )}
            </div>
          );
        })()}

        {/* ── BOTONES PRINCIPALES: MOSTRAR RESPUESTA vs SALTAR / SIGUIENTE PREGUNTA ── */}
        <div className="flex flex-wrap items-center justify-center gap-2.5 sm:gap-3 mb-3 sm:mb-4 w-full max-w-full min-w-0">
          {!isAnswered ? (
            <>
              <button
                type="button"
                onClick={handleGiveUp}
                disabled={isAdvancing || isLoaderVisible}
                title="Revela la respuesta correcta y agenda repaso de este concepto"
                className={`active-press flex-1 sm:flex-none justify-center px-5 sm:px-6 py-2.5 rounded-full font-semibold text-xs sm:text-[13px] transition-[background-color,border-color,transform,opacity] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] flex items-center gap-2 cursor-pointer ${
                  isAdvancing || isLoaderVisible ? 'opacity-70 pointer-events-none cursor-not-allowed' : ''
                } ${
                  theme === 'dark'
                    ? 'bg-[#f6f2f4] hover:bg-white text-[#150f15] shadow-[inset_0_1px_0_rgba(255,255,255,0.65),0_4px_14px_rgba(0,0,0,0.35)]'
                    : theme === 'kitty'
                    ? 'bg-pink-500 hover:bg-pink-600 text-white shadow-[0_4px_14px_rgba(236,72,153,0.25)]'
                    : 'bg-[#181215] hover:bg-[#2b2026] text-white shadow-sm'
                }`}
              >
                <Eye className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                <span>Mostrar respuesta</span>
              </button>
              <button
                type="button"
                onClick={handleSkipQuestion}
                disabled={isAdvancing || isLoaderVisible}
                title="Saltar pregunta ahora sin afectar tu precisión ni estadísticas"
                className={`active-press justify-center px-5 sm:px-6 py-2.5 rounded-full font-medium text-xs sm:text-[13px] transition-[background-color,border-color,transform,opacity] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] flex items-center gap-2 cursor-pointer border ${
                  isAdvancing || isLoaderVisible ? 'opacity-70 pointer-events-none cursor-not-allowed' : ''
                } ${
                  theme === 'dark'
                    ? 'bg-white/[0.07] hover:bg-white/[0.12] border-white/[0.10] text-[#f6f2f4]'
                    : theme === 'kitty'
                    ? 'bg-white hover:bg-pink-50 border-pink-200 text-pink-800'
                    : 'bg-white hover:bg-[#f3ece8] border-[#eae3df] text-[#181215]'
                }`}
              >
                <span>Saltar</span>
                <SkipForward className="w-4 h-4 shrink-0" strokeWidth={1.5} />
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={handleNext}
              disabled={isAdvancing || isLoaderVisible}
              title="Avanzar a la siguiente pregunta"
              className={`active-press w-full sm:w-auto justify-center px-8 sm:px-10 py-2.5 sm:py-3 rounded-full font-semibold text-sm sm:text-[15px] transition-[background-color,border-color,transform,opacity] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] flex items-center gap-2.5 cursor-pointer max-w-full min-w-0 ${
                isAdvancing || isLoaderVisible ? 'opacity-70 pointer-events-none cursor-not-allowed' : ''
              } ${
                currentLevelCorrect >= levelTarget
                  ? 'bg-amber-400 hover:bg-amber-300 text-zinc-950 font-bold shadow-sm'
                  : theme === 'dark'
                  ? 'bg-[#f6f2f4] hover:bg-white text-[#150f15] shadow-[inset_0_1px_0_rgba(255,255,255,0.65),0_4px_14px_rgba(0,0,0,0.35)]'
                  : theme === 'kitty'
                  ? 'bg-pink-500 hover:bg-pink-600 text-white shadow-[0_4px_14px_rgba(236,72,153,0.25)]'
                  : 'bg-[#181215] hover:bg-[#2b2026] text-white shadow-sm'
              }`}
            >
              <span>
                {currentLevelCorrect >= levelTarget
                  ? `Ver resumen del Nivel ${level}`
                  : 'Siguiente pregunta'}
              </span>
              <ArrowRight className="w-4 h-4" strokeWidth={2} />
            </button>
          )}
        </div>

        {/* ── ACTION ROW: HISTORIAL + FEEDBACK ────── */}
        <div
          className={`flex items-center justify-between gap-2.5 pt-3 mt-1 border-t mb-3 sm:mb-4 w-full max-w-full min-w-0 ${
            theme === 'light'
              ? 'border-[#eae3df]'
              : theme === 'kitty'
              ? 'border-pink-200/80'
              : 'border-white/[0.08]'
          }`}
        >
          <button
            type="button"
            onClick={() => setActiveTab('history')}
            className={`active-press px-3.5 py-1.5 rounded-full border text-xs font-medium transition-[background-color,border-color,color,transform] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] flex items-center gap-1.5 cursor-pointer ${
              theme === 'light'
                ? 'bg-transparent hover:bg-[#f3ece8] border-transparent text-[#64595e] hover:text-[#181215]'
                : theme === 'kitty'
                ? 'bg-transparent hover:bg-pink-100/70 border-transparent text-pink-700 hover:text-pink-950'
                : 'bg-transparent hover:bg-white/[0.07] border-transparent text-[#a89ca4] hover:text-[#f6f2f4]'
            }`}
          >
            <History strokeWidth={1.5} className="w-3.5 h-3.5" />
            <span>Historial</span>
          </button>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setFeedbackGiven(feedbackGiven === 'up' ? null : 'up')}
              title="Pregunta clara y de alta calidad"
              className={`active-press w-7 h-7 sm:w-8 sm:h-8 rounded-full flex items-center justify-center transition-[background-color,border-color,color,transform] duration-[150ms] ease-[cubic-bezier(0.23,1,0.32,1)] cursor-pointer border ${
                feedbackGiven === 'up'
                  ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/35'
                  : theme === 'light'
                  ? 'bg-transparent hover:bg-[#f3ece8] border-transparent text-[#64595e] hover:text-[#181215]'
                  : theme === 'kitty'
                  ? 'bg-transparent hover:bg-pink-100/70 border-transparent text-pink-600 hover:text-pink-950'
                  : 'bg-transparent hover:bg-white/[0.08] border-transparent text-[#a89ca4] hover:text-[#f6f2f4]'
              }`}
            >
              <ThumbsUp className="w-3.5 h-3.5" strokeWidth={1.5} />
            </button>
            <button
              type="button"
              onClick={() => setFeedbackGiven(feedbackGiven === 'down' ? null : 'down')}
              title="Reportar pregunta o redacción confusa"
              className={`active-press w-7 h-7 sm:w-8 sm:h-8 rounded-full flex items-center justify-center transition-[background-color,border-color,color,transform] duration-[150ms] ease-[cubic-bezier(0.23,1,0.32,1)] cursor-pointer border ${
                feedbackGiven === 'down'
                  ? 'bg-rose-500/15 text-rose-400 border-rose-500/35'
                  : theme === 'light'
                  ? 'bg-transparent hover:bg-[#f3ece8] border-transparent text-[#64595e] hover:text-[#181215]'
                  : theme === 'kitty'
                  ? 'bg-transparent hover:bg-pink-100/70 border-transparent text-pink-600 hover:text-pink-950'
                  : 'bg-transparent hover:bg-white/[0.08] border-transparent text-[#a89ca4] hover:text-[#f6f2f4]'
              }`}
            >
              <ThumbsDown className="w-3.5 h-3.5" strokeWidth={1.5} />
            </button>
          </div>
        </div>

        {/* ── JUSTIFICACIÓN EXACTA DE THEA (VISIBLE AUTOMÁTICAMENTE AL RESPONDER) ─ */}
        {isAnswered && (
          <div
            ref={explanationRef}
            className="mt-6 pt-5 border-t border-white/[0.08] animate-fadeIn w-full max-w-full min-w-0 overflow-hidden"
          >
            {/* Barra de utilidades secundaria sutil (escuchar audio / ver fuente RAG) */}
            <div className="flex items-center justify-between sm:justify-end gap-2 mb-3 w-full max-w-full min-w-0">
              <button
                onClick={() => handleOpenRAGModal(currentQ, safeOptions[safeCorrectIndex])}
                className={`px-3 py-1 rounded-full border text-xs flex items-center gap-1.5 transition-[background-color,border-color,color,transform] duration-[150ms] ease-[cubic-bezier(0.23,1,0.32,1)] cursor-pointer active:scale-[0.98] ${
                  theme === 'light'
                    ? 'bg-white hover:bg-[#f3ece8] border-[#eae3df] text-[#64595e] hover:text-[#181215]'
                    : theme === 'kitty'
                    ? 'bg-white hover:bg-pink-50 border-pink-200 text-pink-700 hover:text-pink-950'
                    : 'bg-white/[0.05] hover:bg-white/[0.10] border-white/[0.10] text-[#a89ca4] hover:text-[#f6f2f4]'
                }`}
                title="Ver fragmento original del documento (RAG)"
              >
                <FileSearch className="w-3.5 h-3.5" strokeWidth={1.5} />
                <span>Fragmento RAG</span>
              </button>
              <button
                onClick={() => handleReadAloud(currentQ.explanation)}
                className={`w-7 h-7 rounded-full border text-xs flex items-center justify-center transition-[background-color,border-color,color,transform] duration-[150ms] ease-[cubic-bezier(0.23,1,0.32,1)] cursor-pointer active:scale-[0.96] ${
                  isSpeaking || isReadAloudLoading
                    ? theme === 'kitty'
                      ? 'bg-pink-500 border-pink-500 text-white'
                      : theme === 'light'
                      ? 'bg-[#be123c] border-[#be123c] text-white'
                      : 'bg-[#e11d48] border-[#e11d48] text-white'
                    : theme === 'light'
                    ? 'bg-white hover:bg-[#f3ece8] border-[#eae3df] text-[#64595e] hover:text-[#181215]'
                    : theme === 'kitty'
                    ? 'bg-white hover:bg-pink-50 border-pink-200 text-pink-700 hover:text-pink-950'
                    : 'bg-white/[0.05] hover:bg-white/[0.10] border-white/[0.10] text-[#a89ca4] hover:text-[#f6f2f4]'
                }`}
                title={isReadAloudLoading ? 'Cargando audio Azure...' : 'Escuchar explicación con Azure Neural'}
              >
                {isReadAloudLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} />
                ) : (
                  <Volume2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                )}
              </button>
            </div>

            {readAloudError && (
              <div className={`mb-3 px-3 py-1.5 rounded-xl border text-xs flex items-center justify-between gap-2 ${
                theme === 'dark'
                  ? 'bg-rose-950/50 border-rose-500/35 text-rose-200'
                  : 'bg-rose-100 border-rose-300 text-rose-900 shadow-xs'
              }`}>
                <span className="truncate">{readAloudError}</span>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleReadAloud(currentQ.explanation)}
                    className="px-2 py-0.5 rounded-md bg-white text-zinc-950 font-bold text-[11px] cursor-pointer active:scale-95"
                  >
                    Reintentar
                  </button>
                  <button
                    type="button"
                    onClick={() => setReadAloudError(null)}
                    className="p-0.5 rounded opacity-70 hover:opacity-100 cursor-pointer"
                    aria-label="Cerrar aviso"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* Componente réplica exacta Thea: 3 viñetas limpias + imagen con Crédito: Enlace a la fuente */}
            <TheaExplanationView
              question={currentQ}
              kitAssets={memoizedKitAssets}
              kitCategory={kit.category}
              onZoomImage={(asset) => setZoomAsset(asset)}
            />

            {/* Acordeón bajo demanda "Profundizar más" (estilo LearnMore de Thea sin costo extra de cuota) */}
            <div className="mt-3">
              <LearnMoreAccordion
                question={currentQ}
                sourceContext={currentQ.sourceChunkText || currentQ.sourceExcerpt}
                kitTitle={kit.title}
                kitCategory={kit.category}
              />
            </div>
          </div>
        )}
            </>
          )}
        </div>
      )}

  {/* ── RAG EVIDENCE MODAL (CONTEXTO CERRADO) ────────────────────────── */}
  {showSourceModal && modalChunk && typeof document !== 'undefined' &&
    createPortal(
      <div
        className="fixed inset-0 z-[9998] flex items-center justify-center p-4 bg-black/70 animate-fadeIn"
        onClick={(e) => {
          if (e.target === e.currentTarget) setShowSourceModal(false);
        }}
      >
        <div className={`rounded-2xl sm:rounded-3xl max-w-2xl w-full p-4 sm:p-8 shadow-2xl relative overflow-hidden max-h-[88vh] flex flex-col border ${
          theme === 'dark'
            ? 'bg-thea-surface border-violet-500/40 text-white'
            : theme === 'kitty'
            ? 'bg-white border-pink-200 text-zinc-950 shadow-pink-200/50'
            : 'bg-white border-slate-200 text-zinc-950 shadow-slate-200/60'
        }`}>
          {/* Modal Header */}
          <div className={`flex items-center justify-between pb-4 border-b ${
            theme === 'dark' ? 'border-thea-border/80' : theme === 'kitty' ? 'border-pink-100' : 'border-slate-100'
          }`}>
            <div className="flex items-center gap-3">
              <div className={`w-10 h-10 rounded-2xl flex items-center justify-center border ${
                theme === 'dark'
                  ? 'bg-violet-600/20 border-violet-500/40 text-violet-400'
                  : theme === 'kitty'
                  ? 'bg-pink-100 border-pink-200 text-pink-600'
                  : 'bg-rose-50 border-rose-200 text-rose-600'
              }`}>
                <FileSearch className="w-5 h-5" />
              </div>
              <div>
                <h3 className={`text-base sm:text-lg font-bold flex items-center gap-2 ${
                  theme === 'dark' ? 'text-white' : 'text-zinc-950'
                }`}>
                  Fragmento de Origen (RAG)
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border uppercase tracking-wider ${
                    theme === 'dark'
                      ? 'bg-emerald-950/70 border-emerald-500/40 text-emerald-300'
                      : 'bg-emerald-50 border-emerald-300 text-emerald-800'
                  }`}>
                    Contexto Cerrado
                  </span>
                </h3>
                <p className={`text-xs ${theme === 'dark' ? 'text-slate-400' : 'text-slate-500'}`}>
                  Evidencia documental para garantizar fidelidad académica y evitar alucinaciones
                </p>
              </div>
            </div>
            <button
              onClick={() => setShowSourceModal(false)}
              className={`w-8 h-8 rounded-xl border flex items-center justify-center transition-colors cursor-pointer ${
                theme === 'dark'
                  ? 'bg-thea-surfaceLight border-thea-border text-slate-400 hover:text-white'
                  : 'bg-slate-100 border-slate-200 text-slate-600 hover:text-zinc-950 hover:bg-slate-200'
              }`}
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Modal Body */}
          {(() => {
            const fallbackSingle: RagEvidenceItem = {
              id: modalChunk.id,
              chunkId: modalChunk.id,
              text: modalChunk.text || '',
              excerpt: modalChunk.excerpt || modalChunk.text || '',
              highlightedExcerpt: modalChunk.highlightedExcerpt || modalChunk.excerpt || modalChunk.text || '',
              pageOrSlide: modalChunk.pageOrSlide || 1,
              matchQuality: modalChunk.matchQuality || 'low',
              asset: modalChunk.asset,
            };
            const evidenceItems: RagEvidenceItem[] =
              modalChunk.evidences && modalChunk.evidences.length > 0
                ? modalChunk.evidences
                : [fallbackSingle];
            const uniquePages = Array.from(
              new Set(evidenceItems.map(ev => ev.pageOrSlide).filter((p): p is number => typeof p === 'number' && p > 0))
            ).sort((a, b) => a - b);
            const isMultiFragment = evidenceItems.length > 1;
            const displayAsset = evidenceItems.find(ev => ev.asset)?.asset || modalChunk.asset;

            return (
              <div className="py-4 space-y-4 overflow-y-auto flex-1 pr-1">
                {/* Metadata badges */}
                <div className="flex items-center gap-2 flex-wrap text-xs">
                  <span className={`px-3 py-1 rounded-lg border font-medium tabular-nums ${
                    theme === 'dark'
                      ? 'bg-thea-surfaceLight border-thea-border text-slate-300'
                      : theme === 'kitty'
                      ? 'bg-pink-50 border-pink-200 text-pink-800'
                      : 'bg-slate-100 border-slate-200 text-slate-700'
                  }`}>
                    {isMultiFragment ? (
                      <>Evidencias: <strong>{evidenceItems.length} fragmentos</strong></>
                    ) : (
                      <>Fragmento: <strong>#{evidenceItems[0].chunkId || modalChunk.id || '1'}</strong></>
                    )}
                  </span>
                  <span className={`px-3 py-1 rounded-lg border font-medium tabular-nums ${
                    theme === 'dark'
                      ? 'bg-violet-950/60 border-violet-500/40 text-violet-300'
                      : theme === 'kitty'
                      ? 'bg-pink-100 border-pink-200 text-pink-800'
                      : 'bg-rose-50 border-rose-200 text-rose-800'
                  }`}>
                    {uniquePages.length > 1 ? (
                      <>Ubicaciones: <strong>Págs. / Diaps. {uniquePages.join(', ')}</strong></>
                    ) : (
                      <>Ubicación: <strong>Página o Diapositiva {uniquePages[0] || modalChunk.pageOrSlide || 1}</strong></>
                    )}
                  </span>
                  {modalChunk.topic && (
                    <span className={`px-3 py-1 rounded-lg border font-medium truncate max-w-xs ${
                      theme === 'dark'
                        ? 'bg-thea-surfaceLight border-thea-border text-amber-300'
                        : theme === 'kitty'
                        ? 'bg-pink-50 border-pink-200 text-pink-700'
                        : 'bg-slate-100 border-slate-200 text-slate-700'
                    }`}>
                      Tema: <strong>{modalChunk.topic}</strong>
                    </span>
                  )}
                </div>

                {/* Tarjetas apiladas de Cita Textual Específica (1 tarjeta en preguntas simples; 1 por cada par/fuente en Emparejar y Multi-select) */}
                <div className="space-y-3.5">
                  {evidenceItems.map((ev, idx) => {
                    const raw = ev.highlightedExcerpt || ev.excerpt || ev.text || '';
                    let clean = raw
                      .replace(/\[(?:Página|P[aá]g\.?|Diapositiva|Diap\.?|Slide)\s+\d+\]\s*/gi, '')
                      .replace(/(?<!\[)\b\d{1,3}\](?=\s|$)/g, '')
                      .replace(/(\*{1,2}|_{1,2})#{1,6}\s*/g, (_m, p1) => p1)
                      .replace(/(?:^|\n|\r)\s*#{1,6}\s*/g, (m) => (m.includes('\n') ? '\n\n' : ''))
                      .replace(/#{1,6}\s*/g, '')
                      .trim();

                    let header: string | null = ev.heading ? ev.heading.replace(/^#{1,6}\s+/, '').trim() : null;
                    let body = clean;

                    if (header) {
                      const cleanHeaderEscaped = header.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                      const headerLineRegex = new RegExp(`^\\*{0,2}${cleanHeaderEscaped}\\*{0,2}\\s*\\n+([\\s\\S]+)$`, 'i');
                      const hm = clean.match(headerLineRegex);
                      if (hm) {
                        body = hm[1].trim();
                      }
                    } else {
                      const explicitHeaderMatch = clean.match(
                        /^(\*{0,2}(?:Secci[oó]n|Cap[ií]tulo|Tema|Diapositiva)\s+[^:\n]+:?[^\n]*\*{0,2})\n+([\s\S]+)$/i
                      );
                      if (explicitHeaderMatch) {
                        header = explicitHeaderMatch[1].replace(/\*\*/g, '').trim();
                        body = explicitHeaderMatch[2].trim();
                      }
                    }

                    const isPairCard = Boolean(ev.term && ev.definition);

                    return (
                      <div
                        key={`rag-ev-${idx}-${ev.chunkId || ev.id || 'item'}`}
                        className={`rounded-2xl p-4 sm:p-5 border relative shadow-lg animate-fadeIn ${
                          theme === 'dark'
                            ? 'bg-thea-bg/90 border-violet-500/50 text-slate-100 ring-1 ring-violet-500/20'
                            : theme === 'kitty'
                            ? 'bg-pink-50/70 border-pink-300 text-zinc-950 shadow-pink-200/50'
                            : 'bg-rose-50/60 border-rose-300 text-zinc-950 shadow-slate-200/60'
                        }`}
                        style={{
                          animationDelay: `${idx * 40}ms`,
                          boxShadow:
                            theme === 'dark'
                              ? 'inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 8px 24px -4px rgba(0, 0, 0, 0.4)'
                              : undefined,
                        }}
                      >
                        <div className="flex items-start justify-between mb-3 gap-2 flex-wrap">
                          <div className="flex-1 min-w-0">
                            {isPairCard ? (
                              <div className="flex flex-col gap-1">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className={`px-2 py-0.5 rounded-md text-[11px] font-extrabold uppercase tracking-wider tabular-nums ${
                                    theme === 'dark'
                                      ? 'bg-violet-500/25 text-violet-200 border border-violet-400/30'
                                      : theme === 'kitty'
                                      ? 'bg-pink-200/80 text-pink-900 border border-pink-300'
                                      : 'bg-rose-100 text-rose-800 border border-rose-200'
                                  }`}>
                                    Par {idx + 1}
                                  </span>
                                  <span className={`text-xs sm:text-[13px] font-bold ${
                                    theme === 'dark' ? 'text-white' : 'text-zinc-900'
                                  }`}>
                                    {ev.term}
                                  </span>
                                </div>
                                <p className={`text-xs leading-snug ${
                                  theme === 'dark' ? 'text-slate-300' : 'text-slate-600'
                                }`}>
                                  ➔ {ev.definition}
                                </p>
                              </div>
                            ) : (
                              <div className={`text-xs uppercase font-extrabold tracking-wider flex items-center gap-1.5 ${
                                theme === 'dark' ? 'text-violet-300' : theme === 'kitty' ? 'text-pink-600' : 'text-rose-600'
                              }`}>
                                <Target className="w-4 h-4 shrink-0" />
                                <span>{ev.label || 'Cita Textual Específica que fundamenta la pregunta:'}</span>
                              </div>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {ev.matchQuality === 'low' && (
                              <span className={`px-2 py-1 rounded-lg border text-[10px] font-semibold ${
                                theme === 'dark'
                                  ? 'bg-amber-950/60 border-amber-500/40 text-amber-300'
                                  : theme === 'kitty'
                                  ? 'bg-amber-50 border-amber-300 text-amber-800'
                                  : 'bg-amber-50 border-amber-300 text-amber-900'
                              }`}>
                                Contexto cercano
                              </span>
                            )}
                            <span className={`px-2.5 py-1 rounded-lg border text-[11px] font-bold tabular-nums ${
                              theme === 'dark'
                                ? 'bg-violet-950/70 border-violet-400/40 text-violet-200'
                                : theme === 'kitty'
                                ? 'bg-white border-pink-300 text-pink-800 shadow-xs'
                                : 'bg-white border-rose-200 text-rose-800 shadow-xs'
                            }`}>
                              Pág. / Diap. {ev.pageOrSlide || 1}
                            </span>
                          </div>
                        </div>

                        {header && (
                          <div className={`mb-3 pb-2 flex items-center gap-2 border-b ${
                            theme === 'dark'
                              ? 'border-violet-500/30 text-amber-300'
                              : theme === 'kitty'
                              ? 'border-pink-200 text-pink-700'
                              : 'border-slate-200 text-slate-800'
                          }`}>
                            <Bookmark className="w-3.5 h-3.5 shrink-0 opacity-80" />
                            <span className="text-xs sm:text-[13px] font-black uppercase tracking-wider">
                              {header}
                            </span>
                          </div>
                        )}

                        <div className={`text-[15px] sm:text-[16px] leading-relaxed pl-4 py-2.5 rounded-r-xl border-l-4 font-normal ${
                          theme === 'dark'
                            ? 'border-violet-500 text-slate-100 bg-violet-950/20 [&_strong]:text-white [&_strong]:font-extrabold [&_strong]:bg-violet-500/30 [&_strong]:ring-1 [&_strong]:ring-violet-400/40 [&_strong]:px-1.5 [&_strong]:py-0.5 [&_strong]:rounded [&_b]:text-white [&_b]:font-extrabold'
                            : theme === 'kitty'
                            ? 'border-pink-500 text-zinc-950 bg-pink-100/60 [&_strong]:text-[#9d174d] [&_strong]:font-extrabold [&_strong]:bg-pink-200/90 [&_strong]:px-1.5 [&_strong]:py-0.5 [&_strong]:rounded'
                            : 'border-rose-500 text-zinc-950 bg-white/80 [&_strong]:text-rose-950 [&_strong]:font-extrabold [&_strong]:bg-rose-100 [&_strong]:ring-1 [&_strong]:ring-rose-300/60 [&_strong]:px-1.5 [&_strong]:py-0.5 [&_strong]:rounded'
                        }`}>
                          <FormattedText text={body || raw || 'Contenido del fragmento analizado en el material original.'} />
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Multimodal Asset if available */}
                {displayAsset && (
                  <div className={`p-4 rounded-2xl border ${
                    theme === 'dark'
                      ? 'bg-thea-surfaceLight border-thea-border/80'
                      : theme === 'kitty'
                      ? 'bg-pink-50/40 border-pink-200'
                      : 'bg-slate-50 border-slate-200'
                  }`}>
                    <span className={`text-xs font-bold block mb-2 flex items-center gap-1.5 ${
                      theme === 'dark' ? 'text-slate-300' : 'text-zinc-900'
                    }`}>
                      <ImageIcon className={`w-3.5 h-3.5 ${theme === 'kitty' ? 'text-pink-500' : theme === 'light' ? 'text-rose-600' : 'text-violet-400'}`} />
                      Activo multimodal vinculado: {displayAsset.caption || 'Figura del documento'}
                    </span>
                    {displayAsset.dataUrl && (
                      <div
                        onClick={() => setZoomAsset(displayAsset)}
                        className="rounded-xl overflow-hidden bg-white border border-slate-200 flex items-center justify-center p-2 max-h-60 cursor-pointer hover:border-rose-500/80 transition-colors group relative"
                        title="Clic para ampliar con zoom interactivo"
                      >
                        <img
                          src={displayAsset.dataUrl}
                          alt={displayAsset.caption || 'Gráfico'}
                          className="max-h-56 object-contain rounded-lg group-hover:scale-[1.02] transition-transform duration-200 bg-white"
                        />
                        <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center pointer-events-none">
                          <div className="w-8 h-8 rounded-full bg-rose-600 text-white flex items-center justify-center shadow-lg transform translate-y-1 group-hover:translate-y-0 transition-transform">
                            <ZoomIn className="w-4 h-4" />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <div className={`border rounded-2xl p-4 text-xs leading-relaxed flex items-start gap-2.5 ${
                  theme === 'dark'
                    ? 'bg-emerald-950/20 border-emerald-500/30 text-emerald-200'
                    : 'bg-emerald-50 border-emerald-300 text-emerald-900'
                }`}>
                  <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  <p>
                    <strong>Garantía de Fidelidad RAG:</strong> {isMultiFragment
                      ? 'Cada componente de la pregunta fue contrastado individualmente contra su párrafo de origen y ubicación exacta dentro del material original.'
                      : 'La pregunta, la respuesta correcta y las retroalimentaciones de descarte fueron contrastadas rigurosamente contra este párrafo específico del documento, resaltando únicamente la parte resolutiva.'}
                  </p>
                </div>
              </div>
            );
          })()}

          {/* Modal Footer */}
          <div className={`pt-4 border-t flex justify-end ${
            theme === 'dark' ? 'border-thea-border/80' : 'border-slate-200'
          }`}>
            <button
              onClick={() => setShowSourceModal(false)}
              className={`px-5 py-2 rounded-xl font-bold text-xs shadow-md transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] cursor-pointer ${
                theme === 'kitty'
                  ? 'bg-pink-500 hover:bg-pink-600 text-white shadow-pink-500/30'
                  : theme === 'light'
                  ? 'bg-rose-600 hover:bg-rose-700 text-white shadow-rose-600/25'
                  : 'bg-violet-600 hover:bg-violet-500 text-white'
              }`}
            >
              Cerrar Fragmento
            </button>
          </div>
        </div>
      </div>,
      document.body
    )
  }

  {/* ── MODAL DE ZOOM CENTRADO PARA IMÁGENES ─────────────────────────── */}
  {zoomAsset && zoomAsset.dataUrl && (
    <ImageZoomModal
      isOpen={Boolean(zoomAsset)}
      onClose={() => setZoomAsset(null)}
      imageUrl={zoomAsset.dataUrl}
      title={zoomAsset.type === 'image' ? 'Figura del Documento' : 'Tabla de Datos'}
      subtitle={zoomAsset.pageOrSlide ? `Página o Diapositiva ${zoomAsset.pageOrSlide}` : undefined}
      caption={zoomAsset.caption}
    />
  )}

  {/* ── LATERAL SLIDE-OVER DRAWER: CALIBRACIÓN PEDAGÓGICA Y DIFICULTAD ──────── */}
  {showConfigDrawer && typeof document !== 'undefined' && createPortal(
    <div className="fixed inset-0 z-50 overflow-hidden animate-fadeIn">
      {/* Backdrop */}
      <div
        onClick={() => !isGeneratingTargeted && closeConfigDrawer()}
        className="fixed inset-0 bg-black/80 transition-opacity"
      />

      <div className="fixed inset-y-0 right-0 max-w-full flex pl-6 sm:pl-10">
        <div className="w-screen max-w-md bg-thea-surface border-l border-thea-border shadow-2xl flex flex-col justify-between">
          {/* Drawer Header */}
          <div className="p-6 border-b border-thea-border/80 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400">
                <Settings className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  Calibración Pedagógica
                </h3>
                <p className="text-xs text-slate-400">
                  {hasDraftChanges
                    ? 'Cambios en borrador · se aplican al generar'
                    : 'Ajuste de nivel de exigencia y enfoque temático'}
                </p>
              </div>
            </div>
            <button
              onClick={closeConfigDrawer}
              disabled={isGeneratingTargeted}
              className="w-8 h-8 rounded-xl bg-thea-surfaceLight border border-thea-border flex items-center justify-center text-slate-400 hover:text-white transition-colors cursor-pointer disabled:opacity-50"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Drawer Content (Steerable Smart Study — Modo Borrador Estricto) */}
          <div className="p-6 space-y-5 overflow-y-auto flex-1">
            {/* 1. Selector de Modo / Nivel de Dificultad (Auto + 1/2/3) */}
            <div>
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-2">
                Nivel de Dificultad Académica
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => handleSelectDraftDifficultyMode('auto')}
                  disabled={isGeneratingTargeted}
                  className={`p-3 rounded-2xl border text-left transition-[transform,background-color,border-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] cursor-pointer disabled:opacity-50 ${
                    draftDifficultyMode === 'auto'
                      ? 'bg-rose-950/60 border-rose-400 text-white shadow-md ring-1 ring-rose-400/40'
                      : 'bg-thea-surfaceLight border-thea-border text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <span className="text-[10px] uppercase font-bold text-rose-400 block mb-0.5">Adaptativo</span>
                  <span className="text-xs font-bold block">Auto (Motor Socrático)</span>
                  <span className="text-[10px] text-slate-400 block mt-0.5">Sube según tu fluidez</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleSelectDraftDifficulty(1)}
                  disabled={isGeneratingTargeted}
                  className={`p-3 rounded-2xl border text-left transition-[transform,background-color,border-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] cursor-pointer disabled:opacity-50 ${
                    draftDifficultyMode === 'easy'
                      ? 'bg-emerald-950/50 border-emerald-500 text-white shadow-md ring-1 ring-emerald-500/40'
                      : 'bg-thea-surfaceLight border-thea-border text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <span className="text-[10px] uppercase font-bold text-emerald-400 block mb-0.5">Nivel 1</span>
                  <span className="text-xs font-bold block">Fundamentos</span>
                  <span className="text-[10px] text-slate-400 block mt-0.5">Retención directa</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleSelectDraftDifficulty(2)}
                  disabled={isGeneratingTargeted}
                  className={`p-3 rounded-2xl border text-left transition-[transform,background-color,border-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] cursor-pointer disabled:opacity-50 ${
                    draftDifficultyMode === 'medium'
                      ? 'bg-blue-950/50 border-blue-500 text-white shadow-md ring-1 ring-blue-500/40'
                      : 'bg-thea-surfaceLight border-thea-border text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <span className="text-[10px] uppercase font-bold text-blue-400 block mb-0.5">Nivel 2</span>
                  <span className="text-xs font-bold block">Aplicación</span>
                  <span className="text-[10px] text-slate-400 block mt-0.5">Casos y causas</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleSelectDraftDifficulty(3)}
                  disabled={isGeneratingTargeted}
                  className={`p-3 rounded-2xl border text-left transition-[transform,background-color,border-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] cursor-pointer relative disabled:opacity-50 ${
                    draftDifficultyMode === 'hard'
                      ? 'bg-purple-950/60 border-amber-400 text-white shadow-md ring-1 ring-amber-400/50'
                      : 'bg-thea-surfaceLight border-thea-border text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <span className="text-[10px] uppercase font-bold text-amber-400 block mb-0.5">Nivel 3+</span>
                  <span className="text-xs font-bold block">Máximo</span>
                  <span className="text-[10px] text-amber-300/80 block mt-0.5">Opciones Similares</span>
                </button>
              </div>
            </div>

            {/* 2. Selector de Secciones del Documento */}
            {documentSections.length > 1 && (
              <div>
                <div className="flex items-center justify-between gap-2 mb-2.5">
                  <label className="text-xs font-bold text-slate-300 uppercase tracking-wider">
                    Secciones del Documento
                  </label>
                  <button
                    type="button"
                    onClick={() => setDraftSelectedSectionIndices([])}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-[transform,background-color,border-color,color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] cursor-pointer tabular-nums ${
                      draftSelectedSectionIndices.length === 0
                        ? 'bg-rose-600 border-rose-500 text-white shadow-sm'
                        : 'bg-thea-surfaceLight border-thea-border text-slate-300 hover:text-white hover:border-slate-500'
                    }`}
                  >
                    {draftSelectedSectionIndices.length === 0
                      ? 'Todas'
                      : `${draftSelectedSectionIndices.length} selec. · Ver todas`}
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2 max-h-60 overflow-y-auto p-0.5 pr-1">
                  {documentSections.map(sec => {
                    const active = draftSelectedSectionIndices.includes(sec.index);
                    return (
                      <button
                        key={sec.index}
                        type="button"
                        onClick={() => toggleDraftSectionFocus(sec.index)}
                        title={sec.title}
                        className={`w-full flex items-start gap-2 px-2.5 py-2 rounded-xl border text-left transition-[transform,background-color,border-color,box-shadow] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] cursor-pointer ${
                          active
                            ? 'bg-rose-950/60 border-rose-400 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.12)] ring-1 ring-rose-400/35'
                            : 'bg-thea-surfaceLight border-thea-border text-slate-300 hover:text-white hover:border-white/20 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
                        }`}
                      >
                        <span
                          className={`w-5 h-5 mt-0.5 rounded-md text-[10px] font-bold shrink-0 flex items-center justify-center tabular-nums ${
                            active
                              ? 'bg-rose-500 text-white'
                              : 'bg-white/[0.06] text-slate-400 border border-white/10'
                          }`}
                        >
                          {sec.index}
                        </span>
                        <span className="text-[11px] font-semibold leading-snug line-clamp-2 break-words">
                          {sec.title}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 4. Indicaciones Personalizadas (Steerable Directions) */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-bold text-slate-300 uppercase tracking-wider">
                  Indicaciones para la IA
                </label>
                <span className="text-[11px] text-slate-500 tabular-nums">
                  {draftCustomDirections.length}/400
                </span>
              </div>
              <textarea
                rows={2}
                maxLength={400}
                value={draftCustomDirections}
                onChange={e => setDraftCustomDirections(e.target.value)}
                placeholder={
                  draftMathProfile.isMathSuggested
                    ? 'Ej: Ejercicios de cálculo paso a paso, despejes y trampas de signo...'
                    : 'Ej: Enfócate en dosis, excepciones y diferencias entre tratamientos...'
                }
                className="w-full px-3.5 py-2.5 rounded-2xl bg-thea-surfaceLight border border-thea-border text-xs sm:text-sm text-white placeholder-slate-500 focus:outline-hidden focus:border-amber-500/80 transition-colors resize-none"
              />
              <div className="flex flex-wrap gap-1.5 mt-2">
                {(draftMathProfile.isMathSuggested
                  ? [
                      'Ejercicios prácticos con cálculos',
                      'Problemas paso a paso con fórmulas',
                      'Trampas algebraicas y signos',
                      'Aplicación numérica de teoremas',
                    ]
                  : [
                      'Casos clínicos aplicados',
                      'Cifras y criterios exactos',
                      'Diagnóstico diferencial',
                      'Ejercicios con cálculos',
                    ]
                ).map(chip => (
                  <button
                    key={chip}
                    type="button"
                    onClick={() =>
                      setDraftCustomDirections(prev => {
                        const clean = prev.trim();
                        if (clean.toLowerCase().includes(chip.toLowerCase())) return prev;
                        return (clean ? `${clean}. ${chip}` : chip).slice(0, 400);
                      })
                    }
                    className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-white/[0.04] hover:bg-white/[0.09] border border-white/10 text-slate-300 hover:text-white transition-[transform,background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] cursor-pointer"
                  >
                    + {chip}
                  </button>
                ))}
              </div>
            </div>

            {/* 5. Formatos de Pregunta (Combinación libre, mín. 1 activo) */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="text-xs font-bold text-slate-300 uppercase tracking-wider">
                  Formatos de Pregunta
                </label>
                <span className="text-[11px] text-slate-500">Combinación libre</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    { key: 'multipleChoice', label: 'Opción Múltiple', sub: '4 alternativas A-D' },
                    { key: 'trueFalse', label: 'Verdadero / Falso', sub: 'Juicio declarativo' },
                    { key: 'practical', label: 'Interactivas', sub: 'Ordenar, pares, huecos' },
                    { key: 'shortAnswer', label: 'Respuesta Corta', sub: 'Abierta + voz IA' },
                  ] as Array<{ key: keyof SmartStudyTypeFilters; label: string; sub: string }>
                ).map(fmt => {
                  const active = draftTypeFilters[fmt.key];
                  return (
                    <button
                      key={fmt.key}
                      type="button"
                      onClick={() => toggleDraftTypeFilter(fmt.key)}
                      aria-pressed={active}
                      className={`p-3 rounded-2xl border text-left transition-[transform,background-color,border-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] cursor-pointer ${
                        active
                          ? 'bg-violet-600/20 border-violet-400/70 text-white'
                          : 'bg-thea-surfaceLight/50 border-thea-border text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-bold block">{fmt.label}</span>
                        <span
                          className={`w-2 h-2 rounded-full ${
                            active ? 'bg-emerald-400' : 'bg-slate-600'
                          }`}
                        />
                      </div>
                      <span className="text-[10px] text-slate-400 block mt-0.5">{fmt.sub}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Acciones Rápidas de Sesión */}
            <div>
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-2">
                Acciones Rápidas de Sesión
              </label>
              <div>
                <button
                  type="button"
                  onClick={() => {
                    hasUserInteractedRef.current = true;
                    const nextSeed = shuffleSeed + 1;
                    setShuffleSeed(nextSeed);
                    setCurrentIndex(0);
                    const q = resolveNextQuestion(activePracticeLevel, 0, false, [], currentQ.id);
                    setCurrentQuestion(q);
                    lastQId.current = q.id;
                    resetQuestionAnswerState(q);
                    persistSessionSnapshot({
                      currentIndex: 0,
                      currentQuestionId: q.id,
                      currentQuestion: q,
                      selectedOption: null,
                      selectedMultiIndices: [],
                      matchingPairsMap: {},
                      matchingChecked: false,
                      placedChips: [],
                      dragDropChecked: false,
                      orderingOrder:
                        q.type === 'ordering' && q.orderingItems && q.orderingItems.length >= 3
                          ? createDeterministicDerangedOrder(q.orderingItems, `${q.id}_${nextSeed}`)
                          : [],
                      orderingChecked: false,
                      isAnswered: false,
                      isCurrentCorrect: null,
                      shortAnswerInput: '',
                      levelCorrectCount: currentLevelCorrect,
                      levelCorrectCounts,
                      errorQueue,
                      isReinforcementMode,
                      history: history.slice(0, 50),
                      questionsAnsweredTotal,
                      totalErrorsReinforced,
                      shuffleSeed: nextSeed,
                    });
                    setShowConfigDrawer(false);
                  }}
                  className="w-full p-3.5 rounded-2xl border border-thea-border bg-thea-surfaceLight text-slate-300 hover:text-white hover:border-violet-500/50 flex items-center justify-center gap-2 text-xs font-bold cursor-pointer transition-[transform,border-color,color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97]"
                >
                  <Shuffle className="w-4 h-4 text-violet-400" />
                  <span>Barajar Preguntas</span>
                </button>
              </div>
            </div>

            {/* Notificaciones y Errores */}
            {targetErrorNotice && (
              <div className="p-3.5 rounded-2xl bg-rose-950/40 border border-rose-500/40 text-xs text-rose-200 flex items-start gap-2 animate-fadeIn">
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <p className="leading-relaxed">{targetErrorNotice}</p>
              </div>
            )}

            {targetSuccessNotice && (
              <div className="p-3.5 rounded-2xl bg-emerald-950/40 border border-emerald-500/40 text-xs text-emerald-200 flex items-start gap-2 animate-fadeIn">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <p className="leading-relaxed font-semibold">{targetSuccessNotice}</p>
              </div>
            )}
          </div>

          {/* Drawer Footer / CTA */}
          <div className="p-6 border-t border-thea-border/80 bg-thea-surfaceLight/30 flex items-center gap-3">
            <button
              type="button"
              onClick={closeConfigDrawer}
              disabled={isGeneratingTargeted}
              className="px-4 py-2.5 rounded-xl border border-thea-border text-xs font-bold text-slate-400 hover:text-white hover:bg-thea-surfaceLight transition-colors cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={handleGenerateTargetedQuestions}
              disabled={isGeneratingTargeted}
              className="flex-1 flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-slate-800 hover:bg-slate-700/90 border border-slate-700 hover:border-slate-600 text-white font-bold text-xs sm:text-sm shadow-md transition-[transform,background-color,border-color,opacity] duration-150 ease-out cursor-pointer disabled:opacity-60 active:scale-[0.985]"
            >
              {isGeneratingTargeted ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin text-slate-300" />
                  <span>Generando Preguntas con IA...</span>
                </>
              ) : (
                <>
                  <Play className="w-4 h-4 fill-current" />
                  <span>Generar y Evaluar Ahora</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  )}

  {/* ── MODAL DE CONFIRMACIÓN PARA REINICIAR PROGRESO DESDE LOS ROMBOS ── */}
  {showResetConfirmModal &&
    typeof document !== 'undefined' &&
    createPortal(
      <div
        className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/80 animate-fadeIn select-none"
        onClick={(e) => {
          if (e.target === e.currentTarget) setShowResetConfirmModal(false);
        }}
      >
        <div className="relative w-full max-w-md bg-[#14040c] border border-rose-500/25 rounded-[28px] p-6 sm:p-7 shadow-[0_24px_64px_-12px_rgba(0,0,0,0.9),0_0_0_1px_rgba(255,255,255,0.05),inset_0_1px_0_rgba(255,255,255,0.12)] text-center overflow-hidden will-change-transform">
          {/* Resplandor ambiental de autor en el borde superior */}
          <div className="absolute top-0 left-1/2 -translate-x-1/2 w-48 h-20 bg-rose-500/10 blur-2xl pointer-events-none rounded-full" />

          {/* Botón de cierre minimalista */}
          <button
            type="button"
            onClick={() => setShowResetConfirmModal(false)}
            className="absolute top-4 right-4 p-2 text-slate-400 hover:text-white rounded-full bg-white/[0.03] hover:bg-white/[0.08] border border-white/[0.08] transition-colors cursor-pointer active:scale-95 z-10"
            title="Cerrar"
          >
            <X className="w-4 h-4" />
          </button>

          {/* Emblema refinado de reinicio con anillo de micro-luz */}
          <div className="relative mx-auto mb-3.5 w-12 h-12 flex items-center justify-center">
            <div className="absolute inset-0 rounded-2xl bg-gradient-to-b from-rose-500/20 to-amber-500/10 border border-rose-500/30 shadow-[0_0_20px_-2px_rgba(244,63,94,0.3)]" />
            <div className="relative w-9 h-9 rounded-xl bg-[#200512] border border-white/10 flex items-center justify-center text-rose-300 shadow-inner">
              <RotateCcw className="w-4.5 h-4.5" />
            </div>
          </div>

          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-rose-950/60 border border-rose-500/30 text-[10px] font-bold uppercase tracking-wider text-rose-300 mb-2">
            Restablecer Avance
          </span>

          <h3 className="text-lg sm:text-xl font-bold text-white tracking-tight leading-snug mb-3">
            ¿Deseas reiniciar tu progreso en este kit?
          </h3>

          {/* Tarjeta estructurada de impacto y telemetría */}
          <div className="rounded-2xl bg-white/[0.025] border border-white/[0.07] p-3.5 sm:p-4 mb-6 text-left space-y-2.5 shadow-inner">
            <div className="flex items-start gap-2.5 text-xs text-slate-300">
              <div className="w-1.5 h-1.5 rounded-full bg-rose-500 mt-1.5 shrink-0 shadow-[0_0_6px_rgba(244,63,94,0.9)]" />
              <p className="leading-relaxed">
                El avance activo volverá a <span className="font-semibold text-white tabular-nums">Nivel 1 (0%)</span> y se reactivarán las preguntas del kit.
              </p>
            </div>
            <div className="flex items-start gap-2.5 text-xs text-slate-300 pt-2 border-t border-white/[0.04]">
              <div className="w-1.5 h-1.5 rounded-full bg-emerald-400 mt-1.5 shrink-0 shadow-[0_0_6px_rgba(52,211,153,0.9)]" />
              <p className="leading-relaxed">
                <span className="font-semibold text-emerald-300">Historial protegido:</span> Tus respuestas contestadas se conservarán intactas para tu revisión.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setShowResetConfirmModal(false)}
              className="flex-1 py-2.5 px-4 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] active:bg-white/[0.02] border border-white/10 text-slate-300 hover:text-white font-medium text-xs sm:text-sm transition-transform duration-140 active:scale-[0.98] cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={handleResetProgress}
              className="flex-1 py-2.5 px-4 rounded-xl bg-gradient-to-r from-rose-600 via-rose-600 to-rose-700 hover:from-rose-500 hover:to-rose-600 text-white font-semibold text-xs sm:text-sm shadow-[0_4px_16px_rgba(225,29,72,0.35),inset_0_1px_0_rgba(255,255,255,0.22)] transition-transform duration-140 active:scale-[0.98] cursor-pointer flex items-center justify-center gap-1.5"
            >
              <RotateCcw className="w-3.5 h-3.5 shrink-0" />
              <span>Sí, reiniciar de 0</span>
            </button>
          </div>
        </div>
      </div>,
      document.body
    )}
</div>
  );
};

