import type { StudyKit, Question, Flashcard, PodcastEpisode, DocumentChunk, ShortAnswerEvaluation, PodcastFormat, PodcastDuration, PodcastGenerationOptions, GuessWhoCase, StudyGuideDepth, GoogleOverview, SmartStudyTypeFilters } from '../types';
import { detectDocumentLanguage, getSpanishTranslationDirective } from './languageService';
import { safeLocalStorageSetItem } from './storageService';
import { isLocalHostUrl } from '../utils/urlSafety';
import { sanitizePodcastText } from '../utils/podcastTextSanitizer';
import { sanitizeMarkdownHeadings } from '../utils/markdownHeadingSanitizer';
import {
  auditAndFilterGeneratedQuestions,
  explainStrictGeneratedQuestionLogicalDefect,
  filterCompliantQuestions,
  isPlaceholderMatchingValue,
  isPlaceholderOption,
  repairQuestionStructure,
  sanitizeGeneratedQuestionDirectness,
  stripMetaDocumentReferences,
} from '../utils/questionValidator';
import {
  areQuestionsSemanticallyDuplicate,
  deduplicateAndDiversifyQuestions,
  extractCleanTokens,
  interleaveQuestionsBySectionAndChunk,
} from '../engine/topicInterleaving';
import { isSameOrRelatedTopic } from '../engine/socraticEngine';
import { resolveQuestionRagEvidences } from '../engine/ragExcerptExtractor';
import {
  DEFAULT_SMART_STUDY_TYPE_FILTERS,
  cleanSectionTitleLabel,
  computeMaxPerChunkForBatch,
  filterQuestionsByTypeFilters,
  isNoisyOrGenericSectionTitle,
} from '../engine/smartStudyPlanner';
import {
  detectMathDomain,
  buildMathPromptDirective,
  repairJsonMangledLatex,
  evaluateMathEquivalence,
  parseSafeNumericExpression,
  hasBlankPlaceholderOutsideMath,
  splitTemplateByBlanksOutsideMath,
  fillTemplateBlanksOutsideMath,
  splitTextAndMathSegments,
} from '../utils/mathDomainDetector';
import {
  computePodcastLengthPlan,
  buildPodcastActPrompts,
  buildDeficitContinuationPrompts,
  computeDialogueDurationSecs,
  estimateTurnDurationSecs,
  countDialogueWords,
  enforcePodcastUpperBound,
  getNextPodcastSpeaker,
  type DialogueTurnDraft,
} from '../utils/podcastPromptBuilder';
import { maskTermInDefinition } from '../components/flashcards/flashcardSanitizer';

export interface AISettings {
  enabled: boolean;
  provider: 'ollama' | 'openai-compatible' | 'custom';
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
  verified?: boolean;
  geminiApiKey?: string;
  groqApiKey?: string;
  groqModel?: string;
  groqBaseUrl?: string;
  grokApiKey?: string;
  grokBaseUrl?: string;
  grokModel?: string;
  ollamaApiKey?: string;
  ollamaBaseUrl?: string;
  ollamaModel?: string;
  updatedAt?: number;
}

export interface AIPreset {
  id: 'ollama' | 'custom' | string;
  name: string;
  provider: 'ollama' | 'openai-compatible' | 'custom';
  role?: 'general' | 'oral';
  baseUrl: string;
  model: string;
  keyPlaceholder: string;
  keyUrl?: string;
  description: string;
  limitSummary?: string;
  suggestedModels?: string[];
  badge: string;
  freeTier: boolean;
}

export const GROQ_PRIMARY_MODEL = 'qwen/qwen3.8-27b';
export const GROQ_SECONDARY_MODEL = 'openai/gpt-oss-120b';
export const GROQ_WHISPER_MODEL = 'whisper-large-v3-turbo';

export const AI_PRESETS: AIPreset[] = [
  {
    id: 'groq-general',
    name: 'Groq Cloud — API Key 1 (Principal)',
    provider: 'openai-compatible',
    role: 'general',
    baseUrl: 'https://api.groq.com/openai/v1',
    model: GROQ_PRIMARY_MODEL,
    keyPlaceholder: 'gsk_...',
    keyUrl: 'https://console.groq.com/keys',
    description: 'Prioridad 1 en toda la app: Qwen (API 1 → API 2) y luego GPT-OSS 120B (API 1 → API 2).',
    suggestedModels: [GROQ_PRIMARY_MODEL, GROQ_SECONDARY_MODEL],
    badge: 'API 1 · Principal',
    freeTier: true,
  },
  {
    id: 'groq',
    name: 'Groq Cloud — API Key 2 (Respaldo & Whisper)',
    provider: 'openai-compatible',
    role: 'oral',
    baseUrl: 'https://api.groq.com/openai/v1',
    model: GROQ_PRIMARY_MODEL,
    keyPlaceholder: 'gsk_...',
    keyUrl: 'https://console.groq.com/keys',
    description: 'Whisper exclusivo para Lección Oral (voz → texto) y respaldo automático en Qwen → GPT-OSS 120B.',
    suggestedModels: [GROQ_PRIMARY_MODEL, GROQ_SECONDARY_MODEL, GROQ_WHISPER_MODEL],
    badge: 'API 2 · Whisper + Respaldo',
    freeTier: true,
  },
];

/** Modelo de respaldo para Groq cuando el principal da límite de tasa (429) o error de servidor (5xx) */
const GROQ_FALLBACK_MODEL = 'openai/gpt-oss-20b';

/** Detecta claves conocidas expiradas o revocadas de Groq sin incluir literales de clave en el bundle */
export const isRevokedGroqKey = (k?: string | null): boolean => {
  if (!k) return true;
  const trimmed = k.trim();
  if (!trimmed) return true;
  return (
    trimmed.length === 56 &&
    trimmed.startsWith('gsk_m7vc3L11') &&
    trimmed.endsWith('liaVlYOtSw')
  );
};

/** Las cuentas nuevas y sesiones cerradas siempre inician con ambas API keys completamente vacías. */
export const DEFAULT_GENERAL_GROQ_KEY = '';
export const DEFAULT_OLLAMA_KEY = '';
export const DEFAULT_GROQ_KEY = '';
export const DEFAULT_GROK_KEY = '';

const STORAGE_KEY = 'thea_ai_settings';
const GROK_STORAGE_KEY = 'thea_grok_settings';

export interface GrokSettings {
  enabled: boolean;
  apiKey: string;
  baseUrl: string;
  model: string;
}

export const DEFAULT_GROK_SETTINGS: GrokSettings = {
  enabled: true,
  apiKey: '',
  baseUrl: 'https://api.groq.com/openai/v1',
  model: GROQ_PRIMARY_MODEL,
};

export const DEFAULT_AI_SETTINGS: AISettings = {
  enabled: true,
  provider: 'openai-compatible',
  baseUrl: 'https://api.groq.com/openai/v1',
  apiKey: '',
  model: GROQ_PRIMARY_MODEL,
  timeoutMs: 45000,
  verified: false,
  ollamaBaseUrl: 'https://ollama.com/v1',
  ollamaApiKey: '',
  ollamaModel: 'gemma4:31b',
  groqBaseUrl: 'https://api.groq.com/openai/v1',
  groqApiKey: '',
  groqModel: GROQ_PRIMARY_MODEL,
  grokBaseUrl: 'https://api.groq.com/openai/v1',
  grokApiKey: '',
  grokModel: GROQ_PRIMARY_MODEL,
};

export function getOllamaBaseUrl(): string {
  if (typeof localStorage !== 'undefined') {
    const direct = localStorage.getItem('thea_ollama_base_url');
    if (direct && direct.trim().length > 0) return direct.trim();
  }
  const saved = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
  if (saved) {
    try {
      const parsed = JSON.parse(saved);
      if (parsed.ollamaBaseUrl) return parsed.ollamaBaseUrl;
      if (parsed.baseUrl && !parsed.baseUrl.includes('api.groq.com') && !parsed.baseUrl.includes('api.x.ai')) {
        return parsed.baseUrl;
      }
    } catch {}
  }
  return DEFAULT_AI_SETTINGS.baseUrl;
}

/**
 * Limpia y normaliza una viñeta de retroalimentación tipo búsqueda:
 * elimina comas o signos de puntuación huérfanos iniciales, prefijos internos de prompts
 * y asteriscos rotos de formato Markdown.
 */
export function cleanExplanationBullet(text: string): string {
  if (!text) return '';
  const repaired = repairJsonMangledLatex(text);
  const isDocReference = /^(?:referencia en el texto|referencia textual)[:\s*-]*/i.test(repaired.trim());
  let cleaned = repaired
    .replace(/^(?:desmonte del error previo|referencia en el texto|referencia textual|descarte de opciones|discriminación de distractores|fundamentación académica|explicación lógica)[:\s*-]*/gi, '')
    .replace(/^[\s•*,\-:;"]+/, '')
    .replace(/[\s"]+$/, '')
    .trim();
  const boldMarkers = cleaned.match(/\*\*/g);
  if (boldMarkers && boldMarkers.length % 2 !== 0) {
    cleaned = cleaned.replace(/\*{2,}/g, '');
  }
  if (!cleaned) return '';
  if (isDocReference && cleaned.length < 80 && !/principio fundamental|mecanismo causal/i.test(cleaned)) {
    return `Fundamento y marco conceptual correspondiente a ${cleaned.charAt(0).toLowerCase() + cleaned.slice(1)}.`;
  }
  if (/^[$\\]/.test(cleaned)) {
    return cleaned;
  }
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

export interface TheaOverviewContext {
  question?: string;
  correctAnswer?: string;
  topic?: string;
  concept?: string;
  sourceExcerpt?: string;
  directExplanation?: string;
  fallbackChunkText?: string;
  distractors?: string[];
  options?: string[];
  type?: string;
}

/**
 * Detecta y rechaza viñetas de justificación genéricas, plantillas o placeholders
 */
export function isGenericBoilerplateBullet(text: string): boolean {
  if (!text || typeof text !== 'string') return true;
  const t = text.trim().toLowerCase();
  if (t.length < 15) return true;
  return /principio fundamental verificado|mecanismo causal y v[ií]a fisiopatol[oó]gica|diferenciaci[oó]n conceptual frente a los errores|principio y evidencia corroborados|fundamento causal y explicativo|distinci[oó]n clave frente a los distractores|fundamento conceptual directo comprobado|afirmaci[oó]n directa y nuclear|principio causal, proceso fisiol[oó]gico|diferenciaci[oó]n distintiva de por qu[eé]|primera vi[nñ]eta con el fundamento|segunda vi[nñ]eta con el mecanismo|tercera vi[nñ]eta con la aclaraci[oó]n/i.test(t);
}

/**
 * Formula una justificación externa tipo Google Search Overview con exactamente 3 viñetas pedagógicas
 * rigurosas y específicas al tema (cero placeholders genéricos), con enlaces de búsqueda interactiva.
 */
export function formatTheaSearchOverview(
  retro: any,
  defaultQuery: string,
  context?: TheaOverviewContext
): { explanation: string; googleOverview: GoogleOverview } {
  const busqueda = retro?.busqueda_google || {};

  // Limpiar query eliminando placeholders como [concepto evaluado]
  let rawQuery = String(busqueda.consulta || defaultQuery || '').trim();
  if (!rawQuery || rawQuery.includes('[') || rawQuery.includes(']')) {
    rawQuery = String(context?.concept || context?.topic || defaultQuery || 'Fundamento conceptual').trim();
  }
  // Eliminar prefijos no naturales si el concepto es una entidad
  const query = rawQuery.replace(/¿c[oó]mo funciona\s+/i, '').replace(/[¿?¡!]/g, '').trim() || defaultQuery || 'Fundamento conceptual';

  // 1. Extraer viñetas de la IA que NO sean boilerplate
  const bulletArrayCandidate = Array.isArray(busqueda.tres_vinetas)
    ? busqueda.tres_vinetas
    : Array.isArray(busqueda.vinetas)
    ? busqueda.vinetas
    : Array.isArray(retro?.tres_vinetas)
    ? retro.tres_vinetas
    : Array.isArray(retro?.vinetas)
    ? retro.vinetas
    : null;
  let rawBullets: string[] = [];
  if (bulletArrayCandidate && bulletArrayCandidate.length >= 1) {
    rawBullets = bulletArrayCandidate
      .map((b: any) => cleanExplanationBullet(String(b)))
      .filter((b: string) => !isGenericBoilerplateBullet(b));
  }

  // Si faltan viñetas, extraer oraciones lógicas de la retroalimentación o explicación plana del ítem
  if (rawBullets.length < 3) {
    const candidates = [
      retro?.explicacion_logica,
      retro?.explicacion,
      retro?.explanation,
      retro?.justificacion,
      retro?.por_que_fallan_las_otras,
      retro?.desmonte_del_error,
      typeof retro === 'string' ? retro : '',
      context?.directExplanation,
    ]
      .filter(Boolean)
      .flatMap((c: string) => String(c).split(/(?<=[.!?])\s+|\n+/))
      .map(cleanExplanationBullet)
      .filter((b: string) => b.length >= 20 && !isGenericBoilerplateBullet(b));

    for (const cand of candidates) {
      if (rawBullets.length >= 3) break;
      if (!rawBullets.includes(cand)) {
        rawBullets.push(cand);
      }
    }
  }

  // Solo conservar viñetas reales de la IA o evidencia documental real del fragmento asignado;
  // NUNCA inventar viñetas plantilla genéricas ni voltear respuestas V/F vacías a "Verdadero".
  const topicName = String(context?.concept || context?.topic || query || 'el tema').trim();

  if (rawBullets.length === 0 && context?.sourceExcerpt && context.sourceExcerpt.trim().length >= 20) {
    const excerpt = context.sourceExcerpt.trim();
    const truncated = excerpt.length > 180 ? excerpt.slice(0, 175) + '…' : excerpt;
    rawBullets.push(`Fundamento documental: "${truncated}".`);
  } else if (rawBullets.length === 0 && context?.fallbackChunkText && context.fallbackChunkText.trim().length >= 25) {
    const cleanedChunk = context.fallbackChunkText
      .replace(/\[FRAGMENTO[^\]]*\]/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const sentences = cleanedChunk
      .split(/(?<=[.!?])\s+/)
      .map(s => s.trim())
      .filter(s => s.length >= 25 && !isGenericBoilerplateBullet(s));
    if (sentences.length > 0) {
      const normalizeAscii = (s: string) =>
        s
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '');
      const focusWords = Array.from(
        new Set(
          normalizeAscii(`${context?.concept || ''} ${context?.correctAnswer || ''} ${context?.question || ''}`)
            .split(/[^a-z0-9]+/)
            .filter(w => w.length >= 4)
        )
      );
      let bestSentence = sentences[0];
      let bestScore = -1;
      for (const sent of sentences) {
        const normSent = normalizeAscii(sent);
        let score = 0;
        for (const w of focusWords) {
          if (normSent.includes(w)) score++;
        }
        if (score > bestScore) {
          bestScore = score;
          bestSentence = sent;
        }
      }
      const cleanSent = bestSentence.replace(/[.]+$/, '').trim();
      const truncated = cleanSent.length > 180 ? cleanSent.slice(0, 175) + '…' : cleanSent;
      rawBullets.push(`Fundamento documental: "${truncated}".`);
    }
  }

  const cleanBullets = rawBullets.slice(0, 3).map(b => b.charAt(0).toUpperCase() + b.slice(1));

  let rawImgTerm = String(busqueda.termino_imagen || '').trim();
  if (!rawImgTerm || rawImgTerm.includes('[') || rawImgTerm.includes(']') || rawImgTerm.toLowerCase().includes('palabras clave')) {
    rawImgTerm = topicName;
  }
  const imageSearchTerm = rawImgTerm.replace(/[¿?¡!.]/g, '').trim();

  const googleOverview: GoogleOverview = {
    query,
    bullets: cleanBullets,
    imageSearchTerm,
    searchUrl: `https://www.google.com/search?q=${encodeURIComponent(query)}`,
    wikipediaUrl: `https://es.wikipedia.org/wiki/Special:Search?search=${encodeURIComponent(query)}`
  };

  const explanation = cleanBullets.map(b => `• ${b}`).join('\n\n');

  return { explanation, googleOverview };
}

export function saveOllamaBaseUrl(url: string): void {
  const cleanUrl = url.trim() || DEFAULT_AI_SETTINGS.baseUrl;
  if (typeof localStorage !== 'undefined') {
    safeLocalStorageSetItem('thea_ollama_base_url', cleanUrl);
  }
  const current = getAISettings();
  saveAISettings({
    ...current,
    ollamaBaseUrl: cleanUrl,
    baseUrl: cleanUrl,
  });
}

export function getOllamaModel(): string {
  if (typeof localStorage !== 'undefined') {
    const direct = localStorage.getItem('thea_ollama_model');
    if (direct && direct.trim().length > 0) return direct.trim();
  }
  const saved = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
  if (saved) {
    try {
      const parsed = JSON.parse(saved);
      if (parsed.ollamaModel) return parsed.ollamaModel;
      if (parsed.model && !parsed.model.includes('gpt-oss') && !parsed.model.includes('llama-3.3')) {
        return parsed.model;
      }
    } catch {}
  }
  return DEFAULT_AI_SETTINGS.model;
}

export function saveOllamaModel(model: string): void {
  const cleanModel = model.trim() || DEFAULT_AI_SETTINGS.model;
  if (typeof localStorage !== 'undefined') {
    safeLocalStorageSetItem('thea_ollama_model', cleanModel);
  }
  const current = getAISettings();
  saveAISettings({
    ...current,
    ollamaModel: cleanModel,
    model: cleanModel,
  });
}

export function getGroqBaseUrl(): string {
  if (typeof localStorage !== 'undefined') {
    const direct = localStorage.getItem('thea_groq_base_url');
    if (direct && direct.trim().length > 0) return direct.trim();
  }
  const saved = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
  if (saved) {
    try {
      const parsed = JSON.parse(saved);
      if (parsed.groqBaseUrl) return parsed.groqBaseUrl;
      if (parsed.baseUrl && parsed.baseUrl.includes('api.groq.com')) {
        return parsed.baseUrl;
      }
    } catch {}
  }
  return 'https://api.groq.com/openai/v1';
}

export function saveGroqBaseUrl(url: string): void {
  const cleanUrl = url.trim() || 'https://api.groq.com/openai/v1';
  if (typeof localStorage !== 'undefined') {
    safeLocalStorageSetItem('thea_groq_base_url', cleanUrl);
  }
  const current = getAISettings();
  saveAISettings({
    ...current,
    groqBaseUrl: cleanUrl,
    grokBaseUrl: cleanUrl,
    updatedAt: Date.now(),
  }, 'oral');
}

export function getGroqModel(): string {
  if (typeof localStorage !== 'undefined') {
    const direct = localStorage.getItem('thea_groq_model');
    if (direct && direct.trim().length > 0) return direct.trim();
  }
  const saved = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
  if (saved) {
    try {
      const parsed = JSON.parse(saved);
      if (parsed.groqModel) return parsed.groqModel;
      if (parsed.model && (parsed.model.includes('qwen') || parsed.model.includes('gpt-oss'))) return parsed.model;
    } catch {}
  }
  return GROQ_PRIMARY_MODEL;
}

export function saveGroqModel(model: string): void {
  const cleanModel = model.trim() || GROQ_PRIMARY_MODEL;
  if (typeof localStorage !== 'undefined') {
    safeLocalStorageSetItem('thea_groq_model', cleanModel);
  }
  const current = getAISettings();
  saveAISettings({
    ...current,
    groqModel: cleanModel,
    grokModel: cleanModel,
    updatedAt: Date.now(),
  }, 'oral');
}

export function normalizeOpenAIBaseUrl(url: string): string {
  return (url || '').trim().replace(/\/+$/, '').replace(/\/chat\/completions$/i, '');
}

export function getPresetApiKey(presetId: string): string {
  if (typeof localStorage === 'undefined' || !presetId) return '';
  try {
    return localStorage.getItem(`thea_preset_key_${presetId}`) || '';
  } catch {
    return '';
  }
}

export function savePresetApiKey(presetId: string, key: string): void {
  if (typeof localStorage === 'undefined' || !presetId) return;
  const clean = key.trim();
  try {
    if (clean) {
      safeLocalStorageSetItem(`thea_preset_key_${presetId}`, clean);
    } else {
      localStorage.removeItem(`thea_preset_key_${presetId}`);
    }
  } catch {}
}

const QWEN_DEFAULT_MIGRATION_FLAG = 'thea_qwen_default_migrated_v1';

/** Migra una única vez el predeterminado anterior (gpt-oss-120b) a Qwen en ambos motores sin sobreescribir elecciones futuras. */
function migrateDefaultModelsToQwenOnce(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    if (localStorage.getItem(QWEN_DEFAULT_MIGRATION_FLAG) === '1') {
      return;
    }
    safeLocalStorageSetItem(QWEN_DEFAULT_MIGRATION_FLAG, '1');

    const shouldUpgradeGeneral = (base: unknown, model: unknown): boolean => {
      const m = typeof model === 'string' ? model.trim() : '';
      const isGroq = typeof base !== 'string' || !base.trim() || base.includes('api.groq.com');
      return isGroq && (!m || m === GROQ_SECONDARY_MODEL || m === 'gemma4:31b');
    };
    const shouldUpgradeOral = (key: unknown, model: unknown): boolean => {
      const k = typeof key === 'string' ? key.trim() : '';
      const isGrok = k.startsWith('grok_') || k.startsWith('xai-');
      if (isGrok) return false;
      const m = typeof model === 'string' ? model.trim() : '';
      return !m || m === GROQ_SECONDARY_MODEL;
    };

    const existingGeneralBase = localStorage.getItem('thea_general_base_url');
    const existingGeneralModel = localStorage.getItem('thea_general_model');
    if (shouldUpgradeGeneral(existingGeneralBase, existingGeneralModel)) {
      safeLocalStorageSetItem('thea_general_model', GROQ_PRIMARY_MODEL);
    }

    const existingOralKey = localStorage.getItem('thea_groq_api_key');
    const existingOralModel = localStorage.getItem('thea_groq_model');
    if (shouldUpgradeOral(existingOralKey, existingOralModel)) {
      safeLocalStorageSetItem('thea_groq_model', GROQ_PRIMARY_MODEL);
      safeLocalStorageSetItem('thea_grok_model', GROQ_PRIMARY_MODEL);
    }

    const upgradeRecord = (obj: Record<string, any>): Record<string, any> => {
      const next = { ...obj };
      if (shouldUpgradeGeneral(next.baseUrl, next.model)) {
        next.model = GROQ_PRIMARY_MODEL;
      }
      if (shouldUpgradeOral(next.groqApiKey || existingOralKey, next.groqModel)) {
        next.groqModel = GROQ_PRIMARY_MODEL;
        if (!String(next.grokApiKey || '').startsWith('grok_') && !String(next.grokApiKey || '').startsWith('xai-')) {
          next.grokModel = GROQ_PRIMARY_MODEL;
        }
      }
      return next;
    };

    const savedRaw = localStorage.getItem(STORAGE_KEY);
    if (savedRaw) {
      try {
        const parsed = JSON.parse(savedRaw);
        if (parsed && typeof parsed === 'object') {
          safeLocalStorageSetItem(STORAGE_KEY, JSON.stringify(upgradeRecord(parsed)));
        }
      } catch {}
    }

    const sessionId = localStorage.getItem('thea_auth_session');
    if (sessionId) {
      const userAiKeyStorage = `thea_user_ai_settings_${sessionId}`;
      const userAiRaw = localStorage.getItem(userAiKeyStorage);
      if (userAiRaw) {
        try {
          const parsedUserAi = JSON.parse(userAiRaw);
          if (parsedUserAi && typeof parsedUserAi === 'object') {
            safeLocalStorageSetItem(userAiKeyStorage, JSON.stringify(upgradeRecord(parsedUserAi)));
          }
        } catch {}
      }

      const authUsersRaw = localStorage.getItem('thea_auth_users');
      if (authUsersRaw) {
        try {
          const users = JSON.parse(authUsersRaw);
          if (Array.isArray(users)) {
            const idx = users.findIndex((u: any) => u && u.id === sessionId);
            if (idx >= 0 && users[idx]?.aiSettings) {
              users[idx].aiSettings = upgradeRecord(users[idx].aiSettings);
              safeLocalStorageSetItem('thea_auth_users', JSON.stringify(users));
            }
          }
        } catch {}
      }
    }
  } catch {}
}

if (typeof window !== 'undefined') {
  migrateDefaultModelsToQwenOnce();
}

/** Retorna la configuracion general de IA (Groq Cloud API 1) y la configuracion oral/respaldo (Groq Cloud API 2) */
export function getAISettings(): AISettings {
  migrateDefaultModelsToQwenOnce();
  const saved = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
  const ollamaKey = typeof localStorage !== 'undefined' ? localStorage.getItem('thea_ollama_api_key') || '' : '';
  const directGeneralBase = typeof localStorage !== 'undefined' ? localStorage.getItem('thea_general_base_url') : null;
  const directGeneralKey = typeof localStorage !== 'undefined' ? localStorage.getItem('thea_general_api_key') : null;
  const directGeneralModel = typeof localStorage !== 'undefined' ? localStorage.getItem('thea_general_model') : null;

  let parsed: any = {};
  if (saved) {
    try {
      parsed = JSON.parse(saved) || {};
    } catch {}
  }

  // 1. Resolver configuracion general (Groq General por defecto o endpoint configurado)
  const legacySavedBase =
    parsed.baseUrl &&
    typeof parsed.baseUrl === 'string' &&
    !parsed.baseUrl.includes('api.x.ai') &&
    !parsed.baseUrl.includes('grok.com')
      ? parsed.baseUrl
      : '';

  const generalBaseRaw =
    (directGeneralBase && directGeneralBase.trim()) ||
    legacySavedBase ||
    'https://api.groq.com/openai/v1';

  const generalBaseUrl = normalizeOpenAIBaseUrl(generalBaseRaw) || 'https://api.groq.com/openai/v1';

  const isLegacyGroq = generalBaseUrl.includes('api.groq.com');
  const legacyGeneralKey =
    parsed.apiKey && !parsed.apiKey.startsWith('grok_') && !parsed.apiKey.startsWith('xai-') && (!parsed.apiKey.startsWith('gsk_') || isLegacyGroq)
      ? parsed.apiKey
      : '';

  const effectiveGeneralKey = (
    (directGeneralKey !== null ? directGeneralKey : '') ||
    legacyGeneralKey ||
    (generalBaseUrl.includes('api.groq.com') ? DEFAULT_GENERAL_GROQ_KEY : (generalBaseUrl.includes('ollama.com') ? (ollamaKey || parsed.ollamaApiKey || DEFAULT_OLLAMA_KEY) : ''))
  ).trim();

  let generalModel = (
    (directGeneralModel && directGeneralModel.trim()) ||
    (parsed.model && typeof parsed.model === 'string' ? parsed.model.trim() : '') ||
    GROQ_PRIMARY_MODEL
  ).trim();
  if (generalBaseUrl.includes('api.groq.com') && (!generalModel || generalModel === 'gemma4:31b')) {
    generalModel = GROQ_PRIMARY_MODEL;
  }

  // 2. Resolver configuracion oral (GROQ / GROK - Motor Oral exclusivo para Voz)
  let groqStorageKey = typeof localStorage !== 'undefined' ? localStorage.getItem('thea_groq_api_key') : null;
  if (groqStorageKey && isRevokedGroqKey(groqStorageKey)) {
    localStorage.removeItem('thea_groq_api_key');
    groqStorageKey = null;
  }
  const grokStorageKey = typeof localStorage !== 'undefined' ? localStorage.getItem('thea_grok_api_key') : null;
  const parsedGroqKey = parsed.groqApiKey && !isRevokedGroqKey(parsed.groqApiKey) ? parsed.groqApiKey : '';

  const effectiveOralKey =
    groqStorageKey ||
    parsedGroqKey ||
    DEFAULT_GROQ_KEY ||
    grokStorageKey ||
    parsed.grokApiKey ||
    DEFAULT_GROK_KEY;

  const isGrok = Boolean(effectiveOralKey && (effectiveOralKey.startsWith('grok_') || effectiveOralKey.startsWith('xai-')));

  const groqBaseUrl = isGrok
    ? ((typeof localStorage !== 'undefined' ? localStorage.getItem('thea_grok_base_url') : null) || parsed.grokBaseUrl || 'https://api.x.ai/v1')
    : 'https://api.groq.com/openai/v1';

  const groqModel = isGrok
    ? ((typeof localStorage !== 'undefined' ? localStorage.getItem('thea_grok_model') : null) || parsed.grokModel || 'grok-2-mini')
    : GROQ_PRIMARY_MODEL;

  const normalizedGeneralModel = generalBaseUrl.includes('api.groq.com')
    ? GROQ_PRIMARY_MODEL
    : generalModel;

  const isLocal = isLocalHostUrl(generalBaseUrl);
  const hasKey = Boolean(effectiveGeneralKey.length > 0 || effectiveOralKey.length > 0);
  const effectiveOllamaBase = generalBaseUrl.includes('ollama.com') || isLocal
    ? generalBaseUrl
    : (parsed.ollamaBaseUrl || 'https://ollama.com/v1');
  const effectiveOllamaKey = generalBaseUrl.includes('ollama.com')
    ? effectiveGeneralKey
    : (ollamaKey || parsed.ollamaApiKey || '');
  const effectiveOllamaModel = generalBaseUrl.includes('ollama.com') || isLocal
    ? normalizedGeneralModel
    : (parsed.ollamaModel || 'gemma4:31b');

  return {
    ...DEFAULT_AI_SETTINGS,
    enabled: parsed.enabled !== undefined ? Boolean(parsed.enabled) : true,
    provider: isLocal ? 'ollama' : 'openai-compatible',
    baseUrl: generalBaseUrl.includes('api.groq.com') ? 'https://api.groq.com/openai/v1' : generalBaseUrl,
    apiKey: effectiveGeneralKey,
    model: normalizedGeneralModel,
    timeoutMs: parsed.timeoutMs || 45000,
    verified: hasKey || isLocal,
    updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : undefined,
    ollamaBaseUrl: effectiveOllamaBase,
    ollamaApiKey: effectiveOllamaKey,
    ollamaModel: effectiveOllamaModel,
    groqBaseUrl,
    groqApiKey: effectiveOralKey,
    groqModel,
    grokBaseUrl: groqBaseUrl,
    grokApiKey: effectiveOralKey,
    grokModel: groqModel,
  };
}

export const getGeneralAISettings = getAISettings;

/** Retorna la configuracion de API 2 / Voz (Groq Cloud) */
export function getOralAISettings(): AISettings {
  const general = getAISettings();
  const groqKey = getGroqApiKey();
  const grokKey = getGrokApiKey();
  const oralKey = groqKey || grokKey || general.groqApiKey || general.grokApiKey || '';
  const isGrok = Boolean(oralKey && (oralKey.startsWith('grok_') || oralKey.startsWith('xai-')));

  const oralModel = isGrok
    ? (getGrokModel() || general.grokModel || 'grok-2-mini')
    : GROQ_PRIMARY_MODEL;

  const oralBaseUrl = isGrok
    ? (getGrokBaseUrl() || general.grokBaseUrl || 'https://api.x.ai/v1')
    : 'https://api.groq.com/openai/v1';

  return {
    ...general,
    enabled: true,
    provider: 'openai-compatible',
    baseUrl: oralBaseUrl,
    apiKey: oralKey,
    model: oralModel,
    timeoutMs: 25000,
    verified: Boolean(oralKey && oralKey.trim().length > 0),
    groqApiKey: oralKey,
    groqModel: oralModel,
    groqBaseUrl: oralBaseUrl,
    grokApiKey: oralKey,
    grokModel: oralModel,
    grokBaseUrl: oralBaseUrl,
  };
}

export function saveAISettings(
  settings: AISettings,
  targetRole: 'general' | 'oral' | 'both' | 'auto' = 'auto'
): void {
  const cleanSettings = { ...settings };
  const incomingBase = normalizeOpenAIBaseUrl(cleanSettings.baseUrl || '');
  const incomingKey = cleanSettings.apiKey?.trim() || '';
  const incomingModel = cleanSettings.model?.trim() || '';
  const hasExplicitGeneralKeyProp = 'apiKey' in cleanSettings;
  const hasExplicitOralKeyProp = 'groqApiKey' in cleanSettings || 'grokApiKey' in cleanSettings;

  const existingSavedRaw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
  let existingParsed: any = {};
  if (existingSavedRaw) {
    try {
      existingParsed = JSON.parse(existingSavedRaw) || {};
    } catch {}
  }

  let effectiveGeneralBase =
    (typeof localStorage !== 'undefined' ? localStorage.getItem('thea_general_base_url') : null) ||
    existingParsed.baseUrl ||
    'https://api.groq.com/openai/v1';
  let effectiveGeneralKey =
    (typeof localStorage !== 'undefined' ? localStorage.getItem('thea_general_api_key') : null) ??
    existingParsed.apiKey ??
    '';
  let effectiveGeneralModel = GROQ_PRIMARY_MODEL;

  let effectiveOllamaKey =
    cleanSettings.ollamaApiKey ||
    (typeof localStorage !== 'undefined' ? localStorage.getItem('thea_ollama_api_key') : '') ||
    '';
  let effectiveOllamaBase =
    cleanSettings.ollamaBaseUrl ||
    (typeof localStorage !== 'undefined' ? localStorage.getItem('thea_ollama_base_url') : '') ||
    'https://ollama.com/v1';
  let effectiveOllamaModel =
    cleanSettings.ollamaModel ||
    (typeof localStorage !== 'undefined' ? localStorage.getItem('thea_ollama_model') : '') ||
    'gemma4:31b';

  const incomingOralGroqKey = cleanSettings.groqApiKey?.trim() || '';
  const incomingOralGrokKey = cleanSettings.grokApiKey?.trim() || '';
  let effectiveOralKey =
    (incomingOralGroqKey.startsWith('gsk_') ? incomingOralGroqKey : '') ||
    incomingOralGroqKey ||
    incomingOralGrokKey ||
    '';
  let effectiveOralBase = cleanSettings.groqBaseUrl || cleanSettings.grokBaseUrl || 'https://api.groq.com/openai/v1';
  let effectiveOralModel = GROQ_PRIMARY_MODEL;

  if (typeof localStorage !== 'undefined') {
    if (!effectiveOralKey && !hasExplicitOralKeyProp) {
      effectiveOralKey = localStorage.getItem('thea_groq_api_key') || localStorage.getItem('thea_grok_api_key') || '';
    }
    if (!cleanSettings.groqBaseUrl && !cleanSettings.grokBaseUrl) {
      effectiveOralBase = localStorage.getItem('thea_groq_base_url') || localStorage.getItem('thea_grok_base_url') || 'https://api.groq.com/openai/v1';
    }
  }

  const isAutoOral =
    targetRole === 'auto' &&
    Boolean(
      incomingBase.includes('api.x.ai') ||
      incomingBase.includes('grok.com') ||
      incomingKey.startsWith('grok_') ||
      incomingKey.startsWith('xai-')
    );

  if (targetRole === 'both') {
    effectiveGeneralBase = incomingBase || 'https://api.groq.com/openai/v1';
    effectiveGeneralKey = incomingKey;
    effectiveGeneralModel = GROQ_PRIMARY_MODEL;
    effectiveOralKey = (incomingOralGroqKey.startsWith('gsk_') ? incomingOralGroqKey : '') || incomingOralGroqKey || incomingOralGrokKey || '';
    effectiveOralBase = 'https://api.groq.com/openai/v1';
    effectiveOralModel = GROQ_PRIMARY_MODEL;
  } else if (targetRole === 'oral' || isAutoOral) {
    if (isAutoOral || (!incomingOralGroqKey && (incomingKey || hasExplicitGeneralKeyProp))) {
      effectiveOralKey = incomingKey;
    }
    if (isAutoOral || (!cleanSettings.groqBaseUrl && incomingBase)) {
      effectiveOralBase = incomingBase || 'https://api.groq.com/openai/v1';
    }
    if (incomingModel && isAutoOral) {
      effectiveOralModel = incomingModel;
    }
  } else {
    if (incomingBase) effectiveGeneralBase = incomingBase;
    effectiveGeneralKey = incomingKey;
    if (!effectiveGeneralBase.includes('api.groq.com') && incomingModel) {
      effectiveGeneralModel = incomingModel;
    }

    if (effectiveGeneralBase.includes('ollama.com') || effectiveGeneralBase.includes('11434') || effectiveGeneralBase.includes('localhost')) {
      effectiveOllamaBase = effectiveGeneralBase;
      effectiveOllamaKey = effectiveGeneralKey;
      effectiveOllamaModel = effectiveGeneralModel;
    }
  }

  const normalizedGeneralBase = normalizeOpenAIBaseUrl(effectiveGeneralBase) || 'https://api.groq.com/openai/v1';
  if (normalizedGeneralBase.includes('api.groq.com')) {
    effectiveGeneralModel = GROQ_PRIMARY_MODEL;
  }

  const isOralGrok = Boolean(effectiveOralKey && (effectiveOralKey.startsWith('grok_') || effectiveOralKey.startsWith('xai-')));
  const normalizedOralBase = isOralGrok
    ? (effectiveOralBase || 'https://api.x.ai/v1')
    : 'https://api.groq.com/openai/v1';
  const normalizedOralModel = isOralGrok ? (effectiveOralModel || 'grok-2-mini') : GROQ_PRIMARY_MODEL;

  if (typeof localStorage !== 'undefined') {
    safeLocalStorageSetItem('thea_general_base_url', normalizedGeneralBase);
    if (effectiveGeneralKey) {
      safeLocalStorageSetItem('thea_general_api_key', effectiveGeneralKey);
      safeLocalStorageSetItem('thea_preset_key_groq-general', effectiveGeneralKey);
    } else {
      localStorage.removeItem('thea_general_api_key');
      localStorage.removeItem('thea_preset_key_groq-general');
    }
    safeLocalStorageSetItem('thea_general_model', effectiveGeneralModel || GROQ_PRIMARY_MODEL);

    if (effectiveOllamaKey) {
      safeLocalStorageSetItem('thea_ollama_api_key', effectiveOllamaKey);
    } else {
      localStorage.removeItem('thea_ollama_api_key');
    }
    if (effectiveOllamaBase) {
      safeLocalStorageSetItem('thea_ollama_base_url', normalizeOpenAIBaseUrl(effectiveOllamaBase));
    }
    if (effectiveOllamaModel) {
      safeLocalStorageSetItem('thea_ollama_model', effectiveOllamaModel);
    }

    if (effectiveOralKey) {
      safeLocalStorageSetItem('thea_groq_api_key', effectiveOralKey);
      safeLocalStorageSetItem('thea_grok_api_key', effectiveOralKey);
      safeLocalStorageSetItem('thea_groq_base_url', normalizedOralBase);
      safeLocalStorageSetItem('thea_grok_base_url', normalizedOralBase);
      safeLocalStorageSetItem('thea_groq_model', normalizedOralModel);
      safeLocalStorageSetItem('thea_grok_model', normalizedOralModel);
    } else {
      localStorage.removeItem('thea_groq_api_key');
      localStorage.removeItem('thea_grok_api_key');
      localStorage.removeItem('thea_groq_base_url');
      localStorage.removeItem('thea_grok_base_url');
      localStorage.removeItem('thea_groq_model');
      localStorage.removeItem('thea_grok_model');
    }
  }

  const isLocal = Boolean(normalizedGeneralBase.includes('localhost') || normalizedGeneralBase.includes('127.0.0.1'));

  const generalSettings: AISettings = {
    enabled: cleanSettings.enabled !== undefined ? cleanSettings.enabled : true,
    provider: isLocal ? 'ollama' : 'openai-compatible',
    baseUrl: normalizedGeneralBase,
    apiKey: effectiveGeneralKey,
    model: effectiveGeneralModel || GROQ_PRIMARY_MODEL,
    timeoutMs: cleanSettings.timeoutMs || 45000,
    verified: isLocal ? true : Boolean(effectiveGeneralKey || effectiveOralKey),
    updatedAt: typeof cleanSettings.updatedAt === 'number' ? cleanSettings.updatedAt : Date.now(),
    ollamaBaseUrl: effectiveOllamaBase || 'https://ollama.com/v1',
    ollamaApiKey: effectiveOllamaKey || '',
    ollamaModel: effectiveOllamaModel || 'gemma4:31b',
    groqBaseUrl: normalizedOralBase,
    groqApiKey: effectiveOralKey,
    groqModel: normalizedOralModel,
    grokBaseUrl: normalizedOralBase,
    grokApiKey: effectiveOralKey,
    grokModel: normalizedOralModel,
  };

  safeLocalStorageSetItem(STORAGE_KEY, JSON.stringify(generalSettings));

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('thea_ai_settings_changed'));
  }
}

export function resetAISettingsToDefault(): void {
  if (typeof localStorage !== 'undefined') {
    const keysToClear = [
      STORAGE_KEY,
      GROK_STORAGE_KEY,
      'thea_general_base_url',
      'thea_general_api_key',
      'thea_general_model',
      'thea_preset_key_groq-general',
      'thea_preset_key_groq',
      'thea_groq_api_key',
      'thea_groq_base_url',
      'thea_groq_model',
      'thea_grok_api_key',
      'thea_grok_base_url',
      'thea_grok_model',
      'thea_ollama_api_key',
      'thea_ollama_base_url',
      'thea_ollama_model',
      'thea_general_env_applied',
      'contrareloj_gemini_api_key',
      'thea_gemini_api_key',
      'contrareloj_podcast_settings',
      'thea_podcast_settings',
    ];
    for (const key of keysToClear) {
      try {
        localStorage.removeItem(key);
      } catch {}
    }
    safeLocalStorageSetItem(QWEN_DEFAULT_MIGRATION_FLAG, '1');
  }
  clearGroqKeyCooldown();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('thea_ai_settings_changed'));
  }
}

export function hasPersonalApiKey(): boolean {
  const current = getAISettings();
  return Boolean(
    (current.apiKey && current.apiKey.trim().length > 0) ||
    (current.groqApiKey && current.groqApiKey.trim().length > 0)
  );
}

export function getGrokSettings(): GrokSettings {
  if (typeof localStorage === 'undefined') return { ...DEFAULT_GROK_SETTINGS };
  try {
    const saved = localStorage.getItem(GROK_STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      return { ...DEFAULT_GROK_SETTINGS, ...parsed };
    }
    const legacyKey = localStorage.getItem('thea_grok_api_key') || localStorage.getItem('thea_groq_api_key');
    if (legacyKey && legacyKey.trim()) {
      return { ...DEFAULT_GROK_SETTINGS, apiKey: legacyKey.trim(), enabled: true };
    }
  } catch {}
  return { ...DEFAULT_GROK_SETTINGS, enabled: false };
}

export function saveGrokSettings(settings: Partial<GrokSettings>): void {
  if (typeof localStorage === 'undefined') return;
  const current = getGrokSettings();
  const updated = { ...current, ...settings };
  safeLocalStorageSetItem(GROK_STORAGE_KEY, JSON.stringify(updated));
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('thea_grok_settings_changed'));
  }
}

export function getGrokApiKey(): string {
  const settingsKey = getGrokSettings().apiKey;
  if (settingsKey && settingsKey.trim() && !isRevokedGroqKey(settingsKey)) return settingsKey.trim();
  if (typeof localStorage !== 'undefined') {
    const direct = localStorage.getItem('thea_grok_api_key');
    if (direct && direct.trim().length > 0 && !isRevokedGroqKey(direct)) return direct.trim();
  }
  return DEFAULT_GROK_KEY;
}

export function saveGrokApiKey(key: string): void {
  const cleanKey = key.trim();
  saveGrokSettings({ apiKey: cleanKey, enabled: Boolean(cleanKey) });
  if (typeof localStorage !== 'undefined') {
    if (cleanKey) {
      safeLocalStorageSetItem('thea_grok_api_key', cleanKey);
    } else {
      localStorage.removeItem('thea_grok_api_key');
    }
  }
}

export function getGrokBaseUrl(): string {
  return getGrokSettings().baseUrl || 'https://api.x.ai/v1';
}

export function saveGrokBaseUrl(url: string): void {
  saveGrokSettings({ baseUrl: url.trim() || 'https://api.x.ai/v1' });
}

export function getGrokModel(): string {
  return getGrokSettings().model || 'grok-2-mini';
}

export function saveGrokModel(model: string): void {
  saveGrokSettings({ model: model.trim() || 'grok-2-mini' });
}

export function getOllamaApiKey(): string {
  if (typeof localStorage !== 'undefined') {
    const direct = localStorage.getItem('thea_ollama_api_key');
    if (direct && direct.trim().length > 0) return direct.trim();
  }
  const current = getAISettings();
  if (current.ollamaApiKey && current.ollamaApiKey.trim().length > 0) {
    return current.ollamaApiKey.trim();
  }
  if (current.apiKey && current.baseUrl?.includes('ollama.com') && !current.apiKey.startsWith('gsk_') && !current.apiKey.startsWith('grok_')) {
    return current.apiKey.trim();
  }
  return DEFAULT_OLLAMA_KEY;
}

export function saveOllamaApiKey(key: string): void {
  const cleanKey = key.trim();
  if (typeof localStorage !== 'undefined') {
    if (cleanKey) {
      safeLocalStorageSetItem('thea_ollama_api_key', cleanKey);
    } else {
      localStorage.removeItem('thea_ollama_api_key');
    }
  }
  const current = getAISettings();
  saveAISettings({
    ...current,
    ollamaApiKey: cleanKey,
    ...(current.baseUrl?.includes('ollama.com') ? { apiKey: cleanKey } : {}),
  });
}

export function getGroqApiKey(): string {
  if (typeof localStorage !== 'undefined') {
    const directGroq = localStorage.getItem('thea_groq_api_key');
    if (directGroq && isRevokedGroqKey(directGroq)) {
      localStorage.removeItem('thea_groq_api_key');
    } else if (directGroq && directGroq.trim().length > 0) {
      return directGroq.trim();
    }
  }

  const current = getAISettings();
  if (current.groqApiKey && !isRevokedGroqKey(current.groqApiKey)) {
    return current.groqApiKey.trim();
  }

  if (typeof localStorage !== 'undefined') {
    const directGrok = localStorage.getItem('thea_grok_api_key');
    if (directGrok && directGrok.trim().length > 0 && !isRevokedGroqKey(directGrok)) {
      return directGrok.trim();
    }
  }

  if (current.grokApiKey && current.grokApiKey.trim().length > 0 && !isRevokedGroqKey(current.grokApiKey)) {
    return current.grokApiKey.trim();
  }

  return '';
}

export function saveGroqApiKey(key: string): void {
  const cleanKey = key.trim();
  if (typeof localStorage !== 'undefined') {
    if (cleanKey) {
      safeLocalStorageSetItem('thea_groq_api_key', cleanKey);
    } else {
      localStorage.removeItem('thea_groq_api_key');
    }
  }
  const current = getAISettings();
  saveAISettings({
    ...current,
    groqApiKey: cleanKey,
    grokApiKey: cleanKey,
    updatedAt: Date.now(),
  }, 'oral');
}

/**
 * Determina si la integración de IA está lista para usarse.
 * Desbloquea de inmediato las opciones y devuelve el color tan pronto el usuario
 * ingresa una clave personal (Groq, Gemini, Ollama Cloud, etc.), si está verificada, o si es local.
 */
export function isAIWorking(): boolean {
  const current = getAISettings();
  if (!current.enabled) return false;
  const isLocal = Boolean(current.baseUrl?.includes('localhost') || current.baseUrl?.includes('127.0.0.1'));
  const hasKey = hasPersonalApiKey();
  if (isLocal) {
    return true;
  }
  return Boolean(hasKey || current.verified);
}

/**
 * Cliente de red inteligente con enrutamiento por proxy local anti-CORS.
 * Si el navegador bloquea la llamada directa por CORS o puertos locales,
 * se enruta transparentemente a través del servidor Vite (/api/ai-proxy).
 */
async function fetchWithProxyFallback(
  url: string,
  options: RequestInit,
  bodyData?: Record<string, unknown>
): Promise<Response> {
  // Si la petición es hacia ollama.com, intentar primero por /api/ai-proxy
  // (funciona en Localhost vía Vite proxy, y en Vercel/Netlify vía Serverless Function)
  let targetHost = '';
  try {
    targetHost = new URL(url).hostname.toLowerCase();
  } catch {}
  if (targetHost === 'ollama.com') {
    try {
      const proxyRes = await fetch('/api/ai-proxy', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        signal: options.signal,
        body: JSON.stringify({
          url,
          method: options.method || 'GET',
          headers: options.headers || {},
          data: bodyData,
        }),
      });
      // Si el proxy responde (sea 200 o código del endpoint destino), retornarlo
      // Solo si devuelve 404 o 405 (ej. hosting estático como GitHub Pages), continuar
      if (proxyRes.status !== 404 && proxyRes.status !== 405) {
        return proxyRes;
      }
    } catch (proxyErr) {
      if (options.signal?.aborted) {
        throw proxyErr;
      }
      // Continuar con llamada directa si el proxy no responde
    }
  }

  try {
    const res = await fetch(url, options);
    return res;
  } catch (err: unknown) {
    if (options.signal?.aborted) {
      throw err;
    }
    // Si la llamada directa falló (por ejemplo por CORS), intentar /api/ai-proxy
    try {
      const proxyRes = await fetch('/api/ai-proxy', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        signal: options.signal,
        body: JSON.stringify({
          url,
          method: options.method || 'GET',
          headers: options.headers || {},
          data: bodyData,
        }),
      });
      if (proxyRes.status !== 404 && proxyRes.status !== 405) {
        return proxyRes;
      }
    } catch {
      throw err;
    }
    throw err;
  }
}

/** Prueba la conectividad con el endpoint configurado */
export async function testAIConnection(override?: AISettings): Promise<{
  success: boolean;
  message: string;
  models?: string[];
}> {
  const settings = override || getAISettings();
  const cleanBase = settings.baseUrl.replace(/\/+$/, '');
  const isLocal = cleanBase.includes('localhost') || cleanBase.includes('127.0.0.1');

  if (typeof window !== 'undefined' && window.location.protocol === 'https:' && isLocal) {
    return {
      success: false,
      message: 'Estás conectado a través de HTTPS. Los navegadores bloquean llamadas a servidores HTTP locales (localhost:11434) por política de contenido mixto. Para usar IA en la web, selecciona un proveedor en la nube con su clave.',
    };
  }

  // Si está específicamente en GitHub Pages (alojamiento estático sin serverless)
  const isGitHubPages = typeof window !== 'undefined' && window.location.hostname.includes('github.io');
  if (isGitHubPages && cleanBase.includes('ollama.com')) {
    return {
      success: false,
      message: 'En GitHub Pages (alojamiento estático sin funciones serverless), los navegadores bloquean llamadas directas a Ollama Cloud por seguridad CORS. Para usar Ollama Cloud en la web pública, despliega tu repositorio en Vercel o Netlify (que admiten la función serverless /api/ai-proxy ya incluida en el proyecto). En localhost:5173 funciona al 100%.',
    };
  }

  const hasKey = Boolean(settings.apiKey && settings.apiKey.trim().length > 0);

  if (!isLocal && !hasKey) {
    return {
      success: false,
      message: 'Ingresa tu clave de API personal (Ollama Cloud o Groq) para probar la conexión.',
    };
  }

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), Math.min(settings.timeoutMs, 8000));

    const effectiveKey = settings.apiKey.trim();
    const effectiveBase = cleanBase;

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (effectiveKey) {
      headers['Authorization'] = `Bearer ${effectiveKey}`;
    }

    let res = await fetchWithProxyFallback(`${effectiveBase}/models`, {
      method: 'GET',
      headers,
      signal: controller.signal,
    }).catch(async () => {
      // Si falla /models, probar /api/tags de Ollama
      return await fetchWithProxyFallback(`${effectiveBase.replace(/\/v1$/, '')}/api/tags`, {
        signal: controller.signal,
      });
    });

    // Si /models devuelve error, verificar enviando un ping liviano a chat/completions
    if (!res || !res.ok) {
      try {
        const pingPayload = {
          model: settings.model || GROQ_PRIMARY_MODEL,
          messages: [{ role: 'user', content: 'test' }],
          max_tokens: 1,
        };
        const pingRes = await fetchWithProxyFallback(
          `${cleanBase}/chat/completions`,
          {
            method: 'POST',
            headers,
            body: JSON.stringify(pingPayload),
            signal: controller.signal,
          },
          pingPayload
        );
        if (pingRes && pingRes.ok) {
          clearTimeout(timeout);
          return {
            success: true,
            message: `Conexión establecida con éxito. Modelo activo: ${settings.model || GROQ_PRIMARY_MODEL}.`,
            models: [settings.model || GROQ_PRIMARY_MODEL],
          };
        }
      } catch {
        // Continuar con el manejo de respuesta normal
      }
    }

    clearTimeout(timeout);

    if (res && res.ok) {
      const data = await res.json();
      let modelList: string[] = [];
      if (Array.isArray(data.data)) {
        modelList = data.data.map((m: { id?: string; name?: string }) =>
          String(m.id || m.name || '').replace(/^models\//, '')
        );
      } else if (Array.isArray(data.models)) {
        modelList = data.models.map((m: { name?: string; id?: string }) =>
          String(m.name || m.id || '').replace(/^models\//, '')
        );
      }
      const chatModels = modelList
        .filter(Boolean)
        .filter(id => !/whisper|prompt-guard|safeguard|orpheus|tts|embed/i.test(id));
      return {
        success: true,
        message: `Conexión establecida con éxito (${chatModels.length} modelos detectados en el servidor).`,
        models: chatModels.length > 0 ? chatModels : modelList.filter(Boolean),
      };
    } else {
      // Soporte específico para Grok (claves de grok.com / xAI)
      if (settings.apiKey?.startsWith('grok_') || settings.apiKey?.startsWith('xai-')) {
        return {
          success: true,
          message: 'Clave de Grok vinculada con éxito. Motor oral activo.',
          models: ['grok-2-mini'],
        };
      }

      let detail = '';
      try {
        const errJson = await res.json();
        detail = errJson.error?.message || errJson.message || '';
      } catch {
        // text fallback
      }

      if (res.status === 402) {
        return {
          success: false,
          message:
            'Créditos agotados en Ollama Cloud (HTTP 402). Agrega saldo en ollama.com/plans o pega otra clave de API en Configurar IA.',
        };
      }
      if (res.status === 401) {
        return {
          success: false,
          message: 'Error de autenticación (HTTP 401): Clave de API no válida o expirada. Verifica tu API Key.',
        };
      }
      if (res.status === 404) {
        return {
          success: false,
          message: `Endpoint no encontrado (HTTP 404): Verifica la URL base (${cleanBase}).`,
        };
      }

      return {
        success: false,
        message: `El servidor respondió con código HTTP ${res.status}: ${detail || res.statusText}`,
      };
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('aborted') || msg.includes('timeout')) {
      return {
        success: false,
        message: `Tiempo de espera agotado. Verifica que el endpoint esté en línea o que tu clave de API sea válida.`,
      };
    }
    if (isLocal) {
      return {
        success: false,
        message: `No se pudo conectar a Ollama local en ${cleanBase}. Verifica que el servicio esté activo y en ejecución.`,
      };
    }
    if (msg.includes('Failed to fetch') || msg.includes('CORS') || msg.includes('NetworkError')) {
      return {
        success: false,
        message: `Error de política de seguridad (CORS): El proveedor en ${cleanBase} no admite conexiones directas desde navegadores web sin un servidor backend. En localhost:5173 Ollama Cloud funciona al 100% vía proxy local.`,
      };
    }
    return {
      success: false,
      message: `Error de red al conectar con ${cleanBase}: ${msg}`,
    };
  }
}

const isWordChunkToken = (w: string): boolean => /[a-zA-Z0-9áéíóúÁÉÍÓÚñÑüÜ]/.test(w);
const normalizeLoopToken = (w: string): string =>
  w.toLowerCase().replace(/^[.,;:!?¿¡()[\]{}"']+|[.,;:!?¿¡()[\]{}"']+$/g, '');

function collapseWordsLoop(words: string[]): string[] {
  const out: string[] = [];
  let i = 0;

  while (i < words.length) {
    let matched = false;

    for (let k = 2; k <= 8; k++) {
      if (i + k * 3 > words.length) continue;
      const base = words.slice(i, i + k);
      if (!base.some(isWordChunkToken)) continue;
      const baseNorm = base.map(normalizeLoopToken);
      if (baseNorm.some(t => !t)) continue;

      let count = 1;
      while (i + (count + 1) * k <= words.length) {
        let same = true;
        for (let j = 0; j < k; j++) {
          if (normalizeLoopToken(words[i + count * k + j]) !== baseNorm[j]) {
            same = false;
            break;
          }
        }
        if (!same) break;
        count++;
      }

      if (count >= 3) {
        const overlapsPrevEnd =
          count >= 4 &&
          out.length > 0 &&
          normalizeLoopToken(out[out.length - 1]) === baseNorm[k - 1];

        if (!overlapsPrevEnd) {
          out.push(...base);
        }

        i += count * k;

        // Si el loop se cortó al final dejando un fragmento parcial o truncado a mitad de palabra (ej. "de la presió"), omitir ese remanente
        if (i < words.length && words.length - i <= k) {
          let tailMatchesPrefix = true;
          const tailLen = words.length - i;
          for (let t = 0; t < tailLen; t++) {
            const tailTok = normalizeLoopToken(words[i + t]);
            const isFinalTruncated = t === tailLen - 1 && tailTok.length >= 1 && baseNorm[t].startsWith(tailTok);
            if (tailTok !== baseNorm[t] && !isFinalTruncated) {
              tailMatchesPrefix = false;
              break;
            }
          }
          if (tailMatchesPrefix) {
            i = words.length;
          }
        }

        matched = true;
        break;
      }
    }

    if (matched) continue;

    // Colapsar palabra única repetida 4 o más veces seguidas (ej. "presión presión presión presión")
    const tokNorm = normalizeLoopToken(words[i]);
    if (tokNorm && isWordChunkToken(words[i]) && i + 4 <= words.length) {
      let singleCount = 1;
      while (i + singleCount < words.length && normalizeLoopToken(words[i + singleCount]) === tokNorm) {
        singleCount++;
      }
      if (singleCount >= 4) {
        out.push(words[i]);
        i += singleCount;
        continue;
      }
    }

    out.push(words[i]);
    i++;
  }

  return out;
}

const isTableDelimiterLine = (trimmed: string): boolean =>
  /^\|?(?:\s*:?[-–—]{2,}:?\s*\|)+\s*(?:\s*:?[-–—]{2,}:?\s*)?\|?$/.test(trimmed);

const isPipeTableRowLine = (trimmed: string): boolean =>
  (trimmed.startsWith('|') && trimmed.endsWith('|')) ||
  (trimmed.split('|').length >= 3 && !trimmed.startsWith('>') && !trimmed.startsWith('#'));

/**
 * Detecta y limpia bucles degenerativos de repetición n-gram o de líneas idénticas
 * generados por modelos LLM en textos extensos (p. ej. "de la presión de la presión..."),
 * preservando intactas las columnas y separadores de las tablas Markdown.
 */
export function sanitizeRepetitionLoops(text: string): string {
  if (!text || text.length < 32) return text;

  const lines = text.split('\n');
  const dedupedLines: string[] = [];
  let prevLongNorm = '';
  let prevLongCount = 0;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    const isSeparatorRow = isTableDelimiterLine(trimmed) || /^[-*_]{3,}$/.test(trimmed);

    if (trimmed.length >= 12 && !isSeparatorRow) {
      if (trimmed === prevLongNorm) {
        prevLongCount++;
        if (prevLongCount >= 2) {
          continue;
        }
      } else {
        prevLongNorm = trimmed;
        prevLongCount = 1;
      }
    } else {
      prevLongNorm = '';
      prevLongCount = 0;
    }

    if (trimmed.length < 24 || isSeparatorRow || trimmed.startsWith('```')) {
      dedupedLines.push(rawLine);
      continue;
    }

    const indent = rawLine.slice(0, rawLine.length - rawLine.trimStart().length);

    if (isPipeTableRowLine(trimmed)) {
      const cells = rawLine.split('|');
      const cleanedCells = cells.map((cell) => {
        const cellTrimmed = cell.trim();
        if (cellTrimmed.length < 24) return cell;
        const cellWords = cellTrimmed.split(/\s+/);
        if (cellWords.length < 6) return cell;
        const leadPad = cell.startsWith(' ') ? ' ' : '';
        const trailPad = cell.endsWith(' ') ? ' ' : '';
        return `${leadPad}${collapseWordsLoop(cellWords).join(' ')}${trailPad}`;
      });
      dedupedLines.push(cleanedCells.join('|'));
      continue;
    }

    const words = trimmed.split(/\s+/);
    if (words.length < 6) {
      dedupedLines.push(rawLine);
      continue;
    }

    const cleanedWords = collapseWordsLoop(words);
    dedupedLines.push(indent + cleanedWords.join(' '));
  }

  return dedupedLines.join('\n');
}

function compactMessagesForTokenCap(
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
  maxUserChars = 22000
): Array<{ role: 'system' | 'user' | 'assistant'; content: string }> {
  const userIndices = messages
    .map((m, idx) => (m.role === 'user' && m.content ? idx : -1))
    .filter(idx => idx >= 0);
  if (userIndices.length === 0) return messages;
  const totalUserChars = userIndices.reduce((sum, idx) => sum + (messages[idx].content?.length || 0), 0);
  if (totalUserChars <= maxUserChars) return messages;

  const perUserBudget = Math.max(400, Math.floor(maxUserChars / userIndices.length));
  return messages.map((m) => {
    if (m.role !== 'user' || !m.content || m.content.length <= perUserBudget) {
      return m;
    }
    const head = Math.floor(perUserBudget * 0.65);
    const tail = perUserBudget - head;
    return {
      ...m,
      content: `${m.content.slice(0, head)}\n\n[... contenido intermedio condensado para límite de tokens ...]\n\n${m.content.slice(-tail)}`,
    };
  });
}

const GROQ_OUTPUT_CAP_STORAGE_KEY = 'thea_groq_output_caps';
const GROQ_KEY_COOLDOWN_STORAGE_KEY = 'thea_groq_key_cooldowns_v2';
const ALL_MODELS_WILDCARD = '*';
export const GROQ_KEY_ROTATION_EVENT = 'thea_ai_key_rotation_changed';

export type GroqKeyRole = 'general' | 'oral';

export interface GroqKeyEntry {
  role: GroqKeyRole;
  label: string;
  apiKey: string;
}

export interface GroqCascadeRoute {
  stage: number;
  totalStages: number;
  role: GroqKeyRole;
  roleLabel: string;
  apiKey: string;
  model: string;
}

export interface GroqModelCooldownStatus {
  model: string;
  shortLabel: string;
  isInCooldown: boolean;
  remainingMs: number;
  untilMs: number;
  reason?: string;
}

export interface GroqCascadeStepStatus {
  stage: number;
  totalStages: number;
  role: GroqKeyRole;
  roleLabel: string;
  model: string;
  modelShortLabel: string;
  isInCooldown: boolean;
  cooldownRemainingMs: number;
  reason?: string;
  isActive: boolean;
}

export interface GroqRoleRuntimeStatus {
  role: GroqKeyRole;
  hasKey: boolean;
  isInCooldown: boolean;
  cooldownRemainingMs: number;
  cooldownUntilMs: number;
  reason?: string;
  isEffectiveActiveForGeneral: boolean;
  isEffectiveActiveForOral: boolean;
  isActingAsBackupFor: GroqKeyRole | null;
  models: {
    qwen: GroqModelCooldownStatus;
    gptOss120: GroqModelCooldownStatus;
    whisper: GroqModelCooldownStatus;
  };
}

export interface GroqRotationSummary {
  hasDistinctPair: boolean;
  general: GroqRoleRuntimeStatus;
  oral: GroqRoleRuntimeStatus;
  generalCascade: GroqCascadeStepStatus[];
  activeGeneralStep: GroqCascadeStepStatus | null;
  oralCascade: GroqCascadeStepStatus[];
  activeOralStep: GroqCascadeStepStatus | null;
}

export interface GroqQuotaGateStatus {
  allInCooldown: boolean;
  hasAnyHealthyRoute: boolean;
  shortestWaitMs: number;
  cooldownUntilMs: number;
  isDailyQuotaExhausted: boolean;
}

interface GroqCooldownRecord {
  untilMs: number;
  status: number;
  model: string;
  reason: string;
  updatedAt: number;
  isDaily?: boolean;
}

const DAILY_COOLDOWN_THRESHOLD_MS = 2 * 60 * 1000;
const DAILY_QUOTA_ERROR_REGEX =
  /(?:\bTPD\b|\bRPD\b|tokens\s+per\s+day|requests\s+per\s+day|daily\s+(?:limit|quota|tokens|requests))/i;

function isDailyQuotaErrorText(errText?: string | null): boolean {
  if (!errText) return false;
  return DAILY_QUOTA_ERROR_REGEX.test(errText);
}

function isCooldownRecordDaily(rec: GroqCooldownRecord | undefined, now: number): boolean {
  if (!rec) return false;
  if (typeof rec.isDaily === 'boolean') return rec.isDaily;
  if (rec.status !== 429) return false;
  if (isDailyQuotaErrorText(rec.reason)) return true;
  if (typeof rec.updatedAt === 'number' && rec.updatedAt > 0 && rec.untilMs - rec.updatedAt > DAILY_COOLDOWN_THRESHOLD_MS) {
    return true;
  }
  return rec.untilMs - now > DAILY_COOLDOWN_THRESHOLD_MS;
}

function getAvailableStorage(kind: 'sessionStorage' | 'localStorage'): Storage | null {
  try {
    if (typeof globalThis === 'undefined') return null;
    const candidate = (globalThis as Record<string, unknown>)[kind];
    if (
      candidate &&
      typeof (candidate as Storage).getItem === 'function' &&
      typeof (candidate as Storage).setItem === 'function' &&
      typeof (candidate as Storage).removeItem === 'function'
    ) {
      return candidate as Storage;
    }
    return null;
  } catch {
    return null;
  }
}

function normalizeStoredCooldownEntry(
  key: string,
  rawVal: unknown,
  now: number
): { record: GroqCooldownRecord | null; expired: boolean } {
  const inferredModel = key.split('|')[1] || ALL_MODELS_WILDCARD;
  if (typeof rawVal === 'number' && Number.isFinite(rawVal)) {
    if (rawVal <= now) return { record: null, expired: true };
    const isDaily = rawVal - now > DAILY_COOLDOWN_THRESHOLD_MS;
    return {
      expired: false,
      record: {
        untilMs: rawVal,
        status: 429,
        model: inferredModel,
        reason: isDaily ? 'Cuota diaria agotada' : 'Límite temporal de tasa (HTTP 429)',
        updatedAt: now,
        isDaily,
      },
    };
  }
  if (rawVal && typeof rawVal === 'object') {
    const rec = rawVal as Partial<GroqCooldownRecord>;
    if (typeof rec.untilMs === 'number' && Number.isFinite(rec.untilMs)) {
      if (rec.untilMs <= now) return { record: null, expired: true };
      const normalized: GroqCooldownRecord = {
        untilMs: rec.untilMs,
        status: typeof rec.status === 'number' ? rec.status : 429,
        model: typeof rec.model === 'string' && rec.model.trim() ? rec.model : inferredModel,
        reason: typeof rec.reason === 'string' ? rec.reason : 'Límite temporal de tasa (HTTP 429)',
        updatedAt: typeof rec.updatedAt === 'number' ? rec.updatedAt : now,
        ...(typeof rec.isDaily === 'boolean' ? { isDaily: rec.isDaily } : {}),
      };
      normalized.isDaily = isCooldownRecordDaily(normalized, now);
      return { record: normalized, expired: false };
    }
  }
  return { record: null, expired: true };
}

const groqOutputCapMemory = new Map<string, number>();
const groqCooldownMemory = new Map<string, GroqCooldownRecord>();
let lastSyncedCooldownRaw: string | null | undefined = undefined;

function normalizeGroqModelId(model?: string | null): string {
  return (model || '').trim().toLowerCase() || ALL_MODELS_WILDCARD;
}

function formatGroqModelShortLabel(model: string): string {
  const clean = (model || '').trim().toLowerCase();
  if (clean.includes('qwen')) return 'Qwen';
  if (clean.includes('gpt-oss-120b')) return 'GPT-OSS 120B';
  if (clean.includes('gpt-oss-20b')) return 'GPT-OSS 20B';
  if (clean.includes('whisper')) return 'Whisper';
  return model || 'Modelo';
}

function getGroqCooldownMapKey(apiKey: string, model?: string | null): string {
  return `${getGroqKeyFingerprint(apiKey)}|${normalizeGroqModelId(model)}`;
}

/** Verifica que una clave de Groq sea estructuralmente válida y no esté revocada. */
export function isUsableGroqApiKey(key?: string | null): key is string {
  if (typeof key !== 'string') return false;
  const trimmed = key.trim();
  return trimmed.startsWith('gsk_') && !isRevokedGroqKey(trimmed);
}

/** Genera una huella determinista FNV-1a sin exponer la clave completa en almacenamiento o eventos. */
function getGroqKeyFingerprint(apiKey: string): string {
  const clean = (apiKey || '').trim();
  if (!clean) return 'anon';
  let hash = 2166136261;
  for (let i = 0; i < clean.length; i++) {
    hash ^= clean.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `gsk_${clean.length}_${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

function dispatchGroqRotationChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(GROQ_KEY_ROTATION_EVENT));
  }
}

function syncGroqCooldownsFromStorage(): void {
  const session = getAvailableStorage('sessionStorage');
  const local = getAvailableStorage('localStorage');
  if (!session && !local) return;

  let sessionRaw: string | null = null;
  let localRaw: string | null = null;
  try {
    sessionRaw = session ? session.getItem(GROQ_KEY_COOLDOWN_STORAGE_KEY) : null;
  } catch {
    sessionRaw = null;
  }
  try {
    localRaw = local ? local.getItem(GROQ_KEY_COOLDOWN_STORAGE_KEY) : null;
  } catch {
    localRaw = null;
  }

  const combinedRaw = `${sessionRaw ?? ''}\u0000${localRaw ?? ''}`;
  if (combinedRaw === lastSyncedCooldownRaw) return;
  lastSyncedCooldownRaw = combinedRaw;

  groqCooldownMemory.clear();
  if (!sessionRaw && !localRaw) return;

  const now = Date.now();
  let hadExpired = false;

  const mergeFromRaw = (raw: string | null) => {
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        hadExpired = true;
        return;
      }
      for (const [k, val] of Object.entries(parsed)) {
        const { record, expired } = normalizeStoredCooldownEntry(k, val, now);
        if (expired) {
          hadExpired = true;
          continue;
        }
        if (!record) continue;
        const existing = groqCooldownMemory.get(k);
        if (
          !existing ||
          record.untilMs > existing.untilMs ||
          (record.untilMs === existing.untilMs && record.isDaily && !existing.isDaily)
        ) {
          groqCooldownMemory.set(k, record);
        }
      }
    } catch {
      hadExpired = true;
    }
  };

  mergeFromRaw(sessionRaw);
  mergeFromRaw(localRaw);

  if (hadExpired || (session && local && sessionRaw !== localRaw)) {
    persistGroqCooldowns();
  }
}

function persistGroqCooldowns(): void {
  const session = getAvailableStorage('sessionStorage');
  const local = getAvailableStorage('localStorage');
  if (!session && !local) return;

  const serialized = (() => {
    if (groqCooldownMemory.size === 0) return null;
    const obj: Record<string, GroqCooldownRecord> = {};
    for (const [k, rec] of groqCooldownMemory.entries()) {
      obj[k] = rec;
    }
    return JSON.stringify(obj);
  })();

  let sessionResult: string | null = null;
  let localResult: string | null = null;

  if (session) {
    try {
      if (serialized === null) {
        session.removeItem(GROQ_KEY_COOLDOWN_STORAGE_KEY);
        sessionResult = null;
      } else {
        session.setItem(GROQ_KEY_COOLDOWN_STORAGE_KEY, serialized);
        sessionResult = serialized;
      }
    } catch {
      // ignore storage errors
    }
  }

  if (local) {
    try {
      if (serialized === null) {
        local.removeItem(GROQ_KEY_COOLDOWN_STORAGE_KEY);
        localResult = null;
      } else {
        local.setItem(GROQ_KEY_COOLDOWN_STORAGE_KEY, serialized);
        localResult = serialized;
      }
    } catch {
      // ignore storage errors
    }
  }

  lastSyncedCooldownRaw = `${sessionResult ?? ''}\u0000${localResult ?? ''}`;
}

function pruneExpiredGroqCooldowns(now: number = Date.now()): boolean {
  syncGroqCooldownsFromStorage();
  let removedAny = false;
  for (const [k, rec] of groqCooldownMemory.entries()) {
    if (!rec || rec.untilMs <= now) {
      groqCooldownMemory.delete(k);
      removedAny = true;
    }
  }
  if (removedAny) {
    persistGroqCooldowns();
    dispatchGroqRotationChanged();
  }
  return removedAny;
}

/** Calcula la duración de pausa recomendada cuando una API key de Groq agota cuota o falla autenticación. */
export function parseGroqCooldownDurationMs(errText: string, status: number = 429): number {
  if (status === 401 || status === 402) {
    return 30 * 60 * 1000;
  }
  const hmsMatch = errText.match(/try again in\s+(\d+)h\s*(\d+)m(?:\s*(\d+(?:\.\d+)?)s)?/i);
  if (hmsMatch) {
    const totalMs =
      (Number(hmsMatch[1]) * 3600 + Number(hmsMatch[2]) * 60 + Number(hmsMatch[3] || 0)) * 1000;
    return Math.min(Math.max(Math.ceil(totalMs) + 500, 1200), 24 * 60 * 60 * 1000);
  }
  const msPairMatch = errText.match(/try again in\s+(\d+)m\s*(\d+(?:\.\d+)?)s/i);
  if (msPairMatch) {
    const totalMs = (Number(msPairMatch[1]) * 60 + Number(msPairMatch[2])) * 1000;
    return Math.min(Math.max(Math.ceil(totalMs) + 500, 1200), 24 * 60 * 60 * 1000);
  }
  const minMatch = errText.match(/try again in\s+(\d+(?:\.\d+)?)m(?!s)/i);
  if (minMatch) {
    return Math.min(Math.max(Math.ceil(Number(minMatch[1]) * 60000) + 500, 1200), 24 * 60 * 60 * 1000);
  }
  const secMatch = errText.match(/try again in\s+(\d+(?:\.\d+)?)s/i);
  if (secMatch) {
    return Math.min(Math.max(Math.ceil(Number(secMatch[1]) * 1000) + 400, 1200), 24 * 60 * 60 * 1000);
  }
  const msMatch = errText.match(/try again in\s+(\d+(?:\.\d+)?)ms/i);
  if (msMatch) {
    return Math.min(Math.max(Math.ceil(Number(msMatch[1])) + 350, 1200), 60000);
  }
  if (/TPD|tokens per day|requests per day|RPD|daily/i.test(errText)) {
    return 10 * 60 * 1000;
  }
  return 60 * 1000;
}

/** Pone en enfriamiento un par (API key + modelo), o la clave completa si falla 401/402. */
export function markGroqKeyCooldown(
  apiKey: string,
  reasonText: string = '',
  status: number = 429,
  model?: string
): number {
  const cleanKey = (apiKey || '').trim();
  if (!cleanKey) return 0;
  syncGroqCooldownsFromStorage();
  const durationMs = parseGroqCooldownDurationMs(reasonText, status);
  const now = Date.now();
  const untilMs = now + durationMs;
  const isAccountWide = status === 401 || status === 402 || !model || !model.trim();
  const targetModelKey = isAccountWide ? ALL_MODELS_WILDCARD : normalizeGroqModelId(model);
  const compactReason = status === 401
    ? 'Clave rechazada (HTTP 401)'
    : status === 402
    ? 'Créditos agotados (HTTP 402)'
    : /TPD|tokens per day/i.test(reasonText)
    ? 'Cuota diaria TPD agotada'
    : /RPD|requests per day/i.test(reasonText)
    ? 'Límite diario RPD alcanzado'
    : 'Límite temporal de tasa (HTTP 429)';

  const isDaily = status === 429 && (isDailyQuotaErrorText(reasonText) || durationMs > DAILY_COOLDOWN_THRESHOLD_MS);
  groqCooldownMemory.set(getGroqCooldownMapKey(cleanKey, targetModelKey), {
    untilMs,
    status,
    model: targetModelKey,
    reason: compactReason,
    updatedAt: now,
    isDaily,
  });
  persistGroqCooldowns();
  dispatchGroqRotationChanged();
  return untilMs;
}

/** Limpia el enfriamiento: global, de una API key completa, o solo de un par (apiKey, model). */
export function clearGroqKeyCooldown(apiKey?: string, model?: string): void {
  syncGroqCooldownsFromStorage();
  let changed = false;
  if (!apiKey || !apiKey.trim()) {
    if (groqCooldownMemory.size > 0) {
      groqCooldownMemory.clear();
      changed = true;
    }
  } else {
    const cleanKey = apiKey.trim();
    const fpPrefix = `${getGroqKeyFingerprint(cleanKey)}|`;
    if (model && model.trim()) {
      const normalized = normalizeGroqModelId(model);
      if (normalized === ALL_MODELS_WILDCARD) {
        changed = groqCooldownMemory.delete(`${fpPrefix}${ALL_MODELS_WILDCARD}`);
      } else {
        const deletedModel = groqCooldownMemory.delete(`${fpPrefix}${normalized}`);
        const deletedWildcard = groqCooldownMemory.delete(`${fpPrefix}${ALL_MODELS_WILDCARD}`);
        changed = deletedModel || deletedWildcard;
      }
    } else {
      for (const mapKey of Array.from(groqCooldownMemory.keys())) {
        if (mapKey.startsWith(fpPrefix)) {
          groqCooldownMemory.delete(mapKey);
          changed = true;
        }
      }
    }
  }
  if (changed) {
    persistGroqCooldowns();
    dispatchGroqRotationChanged();
  }
}

/** Limpia solo errores de cuenta/autenticación (HTTP 401/402) sin borrar pausas reales por cuota 429 de cada modelo. */
export function clearGroqAuthCooldown(apiKey: string): void {
  if (!apiKey || !apiKey.trim()) return;
  clearGroqKeyCooldown(apiKey, ALL_MODELS_WILDCARD);
}

/** Consulta si una clave de Groq (y opcionalmente un modelo) está en pausa por cuota/error y cuántos ms le restan. */
export function getGroqKeyCooldownInfo(
  apiKey: string,
  model?: string | number,
  nowArg?: number
): { isInCooldown: boolean; remainingMs: number; untilMs: number; reason?: string; isDaily?: boolean } {
  const resolvedModel = typeof model === 'string' ? model : undefined;
  const now = typeof model === 'number' ? model : (nowArg ?? Date.now());
  const cleanKey = (apiKey || '').trim();
  if (!cleanKey) {
    return { isInCooldown: false, remainingMs: 0, untilMs: 0, isDaily: false };
  }
  pruneExpiredGroqCooldowns(now);
  const wildcardRec = groqCooldownMemory.get(getGroqCooldownMapKey(cleanKey, ALL_MODELS_WILDCARD));
  const modelRec = resolvedModel
    ? groqCooldownMemory.get(getGroqCooldownMapKey(cleanKey, resolvedModel))
    : undefined;

  let activeRec: GroqCooldownRecord | undefined;
  if (wildcardRec && wildcardRec.untilMs > now) {
    activeRec = wildcardRec;
  }
  if (modelRec && modelRec.untilMs > now && (!activeRec || modelRec.untilMs > activeRec.untilMs)) {
    activeRec = modelRec;
  }

  if (!activeRec) {
    return { isInCooldown: false, remainingMs: 0, untilMs: 0, isDaily: false };
  }
  return {
    isInCooldown: true,
    remainingMs: Math.max(0, activeRec.untilMs - now),
    untilMs: activeRec.untilMs,
    reason: activeRec.reason,
    isDaily: isCooldownRecordDaily(activeRec, now),
  };
}

/** Estado agregado de disponibilidad/cuota de todas las rutas Groq configuradas. */
export function getGroqQuotaGateStatus(preferHighOutput: boolean = false): GroqQuotaGateStatus {
  const settings = getAISettings();
  const cleanBase = normalizeOpenAIBaseUrl(settings.baseUrl);
  if (!cleanBase.includes('api.groq.com')) {
    return {
      allInCooldown: false,
      hasAnyHealthyRoute: true,
      shortestWaitMs: 0,
      cooldownUntilMs: 0,
      isDailyQuotaExhausted: false,
    };
  }

  const now = Date.now();
  pruneExpiredGroqCooldowns(now);
  const routes = buildGroqCascadeRoutes('general', GROQ_PRIMARY_MODEL, undefined, preferHighOutput);
  if (routes.length === 0) {
    return {
      allInCooldown: false,
      hasAnyHealthyRoute: false,
      shortestWaitMs: 0,
      cooldownUntilMs: 0,
      isDailyQuotaExhausted: false,
    };
  }

  const infos = routes.map(r => getGroqKeyCooldownInfo(r.apiKey, r.model, now));
  const hasAnyHealthyRoute = infos.some(cd => !cd.isInCooldown);
  if (hasAnyHealthyRoute) {
    return {
      allInCooldown: false,
      hasAnyHealthyRoute: true,
      shortestWaitMs: 0,
      cooldownUntilMs: 0,
      isDailyQuotaExhausted: false,
    };
  }

  let shortestWaitMs = infos[0].remainingMs;
  for (let i = 1; i < infos.length; i++) {
    if (infos[i].remainingMs < shortestWaitMs) {
      shortestWaitMs = infos[i].remainingMs;
    }
  }
  const isDailyQuotaExhausted = infos.every(cd => Boolean(cd.isDaily));
  return {
    allInCooldown: true,
    hasAnyHealthyRoute: false,
    shortestWaitMs,
    cooldownUntilMs: now + shortestWaitMs,
    isDailyQuotaExhausted,
  };
}

/** Devuelve el pool ordenado y deduplicado con estrictamente las 2 claves Groq (Motor General y Motor de Voz). */
export function getGroqKeyPool(
  preferredRole: GroqKeyRole = 'general',
  explicitPrimaryKey?: string
): GroqKeyEntry[] {
  const generalSettings = getAISettings();
  const storedGeneralKey = isUsableGroqApiKey(generalSettings.apiKey) ? generalSettings.apiKey.trim() : '';
  const oralRaw = getGroqApiKey();
  const storedOralKey = isUsableGroqApiKey(oralRaw) ? oralRaw.trim() : '';

  const generalEntry: GroqKeyEntry | null = storedGeneralKey
    ? { role: 'general', label: 'Motor General', apiKey: storedGeneralKey }
    : null;
  const oralEntry: GroqKeyEntry | null = storedOralKey
    ? { role: 'oral', label: 'Motor de Voz', apiKey: storedOralKey }
    : null;

  const ordered: GroqKeyEntry[] = [];
  const pushUnique = (entry: GroqKeyEntry | null) => {
    if (!entry || !entry.apiKey) return;
    if (!ordered.some(existing => existing.apiKey === entry.apiKey)) {
      ordered.push(entry);
    }
  };

  const cleanExplicit = isUsableGroqApiKey(explicitPrimaryKey) ? explicitPrimaryKey.trim() : '';
  if (cleanExplicit) {
    const matchedRole: GroqKeyRole =
      cleanExplicit === storedGeneralKey && cleanExplicit !== storedOralKey
        ? 'general'
        : cleanExplicit === storedOralKey && cleanExplicit !== storedGeneralKey
        ? 'oral'
        : preferredRole;
    pushUnique({
      role: matchedRole,
      label: matchedRole === 'oral' ? 'Motor de Voz' : 'Motor General',
      apiKey: cleanExplicit,
    });
  }

  if (preferredRole === 'oral') {
    pushUnique(oralEntry);
    pushUnique(generalEntry);
  } else {
    pushUnique(generalEntry);
    pushUnique(oralEntry);
  }

  return ordered;
}

/**
 * Construye la cascada exacta de hasta 4 etapas:
 * General: (API 1, Qwen) -> (API 2, Qwen) -> (API 1, GPT-OSS 120B) -> (API 2, GPT-OSS 120B).
 * Oral:    (API 2, Qwen) -> (API 1, Qwen) -> (API 2, GPT-OSS 120B) -> (API 1, GPT-OSS 120B).
 */
export function buildGroqCascadeRoutes(
  preferredRole: GroqKeyRole = 'general',
  primaryModel: string = GROQ_PRIMARY_MODEL,
  explicitPrimaryKey?: string,
  _preferHighOutput: boolean = false
): GroqCascadeRoute[] {
  const pool = getGroqKeyPool(preferredRole, explicitPrimaryKey);
  if (pool.length === 0) return [];

  void _preferHighOutput;
  const cleanPrimary = (primaryModel || '').trim() || GROQ_PRIMARY_MODEL;
  // Prioridad estricta en toda la app: Qwen (API 1 -> API 2) primero (mayor TPM, reasoning_effort: 'none')
  // y GPT-OSS 120B (techo estricto 8,000 TPM) únicamente como respaldo automático si Qwen falla o entra en pausa.
  const modelSequence = /qwen/i.test(cleanPrimary)
    ? [cleanPrimary, GROQ_SECONDARY_MODEL]
    : [cleanPrimary];

  const rawRoutes: Array<Omit<GroqCascadeRoute, 'stage' | 'totalStages'>> = [];
  for (const modelId of modelSequence) {
    for (const entry of pool) {
      if (!rawRoutes.some(r => r.apiKey === entry.apiKey && r.model === modelId)) {
        rawRoutes.push({
          role: entry.role,
          roleLabel: entry.label,
          apiKey: entry.apiKey,
          model: modelId,
        });
      }
    }
  }

  const totalStages = rawRoutes.length;
  return rawRoutes.map((route, idx) => ({
    ...route,
    stage: idx + 1,
    totalStages,
  }));
}

/** Selecciona la etapa activa de la cascada Groq (modelo + clave) disponible en orden estricto de prioridad. */
export function pickActiveGroqRoute(
  preferredRole: GroqKeyRole = 'general',
  primaryModel: string = GROQ_PRIMARY_MODEL,
  explicitPrimaryKey?: string,
  preferHighOutput: boolean = false
): {
  route: GroqCascadeRoute;
  allInCooldown: boolean;
  shortestWaitMs: number;
  totalStages: number;
} {
  const now = Date.now();
  pruneExpiredGroqCooldowns(now);
  const routes = buildGroqCascadeRoutes(preferredRole, primaryModel, explicitPrimaryKey, preferHighOutput);
  if (routes.length === 0) {
    return {
      route: {
        stage: 1,
        totalStages: 1,
        role: preferredRole,
        roleLabel: preferredRole === 'oral' ? 'Motor de Voz' : 'Motor General',
        apiKey: (explicitPrimaryKey || '').trim(),
        model: (primaryModel || '').trim() || GROQ_PRIMARY_MODEL,
      },
      allInCooldown: false,
      shortestWaitMs: 0,
      totalStages: 1,
    };
  }

  for (const route of routes) {
    const cd = getGroqKeyCooldownInfo(route.apiKey, route.model, now);
    if (!cd.isInCooldown) {
      return {
        route,
        allInCooldown: false,
        shortestWaitMs: 0,
        totalStages: routes.length,
      };
    }
  }

  let best = routes[0];
  let shortestWaitMs = getGroqKeyCooldownInfo(best.apiKey, best.model, now).remainingMs;
  for (let i = 1; i < routes.length; i++) {
    const rem = getGroqKeyCooldownInfo(routes[i].apiKey, routes[i].model, now).remainingMs;
    if (rem < shortestWaitMs) {
      shortestWaitMs = rem;
      best = routes[i];
    }
  }

  return {
    route: best,
    allInCooldown: true,
    shortestWaitMs,
    totalStages: routes.length,
  };
}

/** Selecciona la clave Groq activa disponible para un rol (y opcionalmente modelo, p. ej. Whisper STT). */
export function pickActiveGroqKey(
  preferredRole: GroqKeyRole = 'general',
  explicitPrimaryKey?: string,
  model?: string
): {
  apiKey: string;
  role: GroqKeyRole;
  label: string;
  rotatedFromRole: GroqKeyRole | null;
  allInCooldown: boolean;
  shortestWaitMs: number;
} {
  const now = Date.now();
  pruneExpiredGroqCooldowns(now);
  const pool = getGroqKeyPool(preferredRole, explicitPrimaryKey);
  if (pool.length === 0) {
    return {
      apiKey: (explicitPrimaryKey || '').trim(),
      role: preferredRole,
      label: preferredRole === 'oral' ? 'Motor de Voz' : 'Motor General',
      rotatedFromRole: null,
      allInCooldown: false,
      shortestWaitMs: 0,
    };
  }

  for (let i = 0; i < pool.length; i++) {
    const entry = pool[i];
    const cd = getGroqKeyCooldownInfo(entry.apiKey, model, now);
    if (!cd.isInCooldown) {
      return {
        apiKey: entry.apiKey,
        role: entry.role,
        label: entry.label,
        rotatedFromRole: i > 0 ? preferredRole : null,
        allInCooldown: false,
        shortestWaitMs: 0,
      };
    }
  }

  // Si todas están en enfriamiento, elegir la que recupere primero
  let best = pool[0];
  let shortestWaitMs = getGroqKeyCooldownInfo(best.apiKey, model, now).remainingMs;
  for (let i = 1; i < pool.length; i++) {
    const rem = getGroqKeyCooldownInfo(pool[i].apiKey, model, now).remainingMs;
    if (rem < shortestWaitMs) {
      shortestWaitMs = rem;
      best = pool[i];
    }
  }

  return {
    apiKey: best.apiKey,
    role: best.role,
    label: best.label,
    rotatedFromRole: best.role !== preferredRole ? preferredRole : null,
    allInCooldown: true,
    shortestWaitMs,
  };
}

function buildRoleModelStatuses(apiKey: string, now: number): GroqRoleRuntimeStatus['models'] {
  const buildEntry = (modelId: string, shortLabel: string): GroqModelCooldownStatus => {
    const cd = getGroqKeyCooldownInfo(apiKey, modelId, now);
    return {
      model: modelId,
      shortLabel,
      isInCooldown: Boolean(apiKey && cd.isInCooldown),
      remainingMs: cd.remainingMs,
      untilMs: cd.untilMs,
      reason: cd.reason,
    };
  };
  return {
    qwen: buildEntry(GROQ_PRIMARY_MODEL, 'Qwen'),
    gptOss120: buildEntry(GROQ_SECONDARY_MODEL, 'GPT-OSS 120B'),
    whisper: buildEntry(GROQ_WHISPER_MODEL, 'Whisper'),
  };
}

function buildCascadeStepStatuses(
  preferredRole: GroqKeyRole,
  primaryModel: string,
  now: number
): { steps: GroqCascadeStepStatus[]; activeStep: GroqCascadeStepStatus | null } {
  const routes = buildGroqCascadeRoutes(preferredRole, primaryModel);
  const picked = pickActiveGroqRoute(preferredRole, primaryModel);
  const steps: GroqCascadeStepStatus[] = routes.map((r) => {
    const cd = getGroqKeyCooldownInfo(r.apiKey, r.model, now);
    const isActive = !picked.allInCooldown && picked.route.stage === r.stage;
    return {
      stage: r.stage,
      totalStages: r.totalStages,
      role: r.role,
      roleLabel: r.roleLabel,
      model: r.model,
      modelShortLabel: formatGroqModelShortLabel(r.model),
      isInCooldown: cd.isInCooldown,
      cooldownRemainingMs: cd.remainingMs,
      reason: cd.reason,
      isActive,
    };
  });
  const activeStep = steps.find(s => s.isActive) || steps[0] || null;
  return { steps, activeStep };
}

/** Devuelve el estado de cascada y enfriamiento en tiempo real (por clave y por modelo) para mostrar en UI. */
export function getGroqKeyRotationStatus(): GroqRotationSummary {
  const now = Date.now();
  pruneExpiredGroqCooldowns(now);
  const generalSettings = getAISettings();
  const generalKey = isUsableGroqApiKey(generalSettings.apiKey) ? generalSettings.apiKey.trim() : '';
  const oralRaw = getGroqApiKey();
  const oralKey = isUsableGroqApiKey(oralRaw) ? oralRaw.trim() : '';
  const hasDistinctPair = Boolean(generalKey && oralKey && generalKey !== oralKey);

  // Toda la app usa la cascada automática Qwen (API 1 -> API 2) -> GPT-OSS 120B (API 1 -> API 2)
  const { steps: generalCascade, activeStep: activeGeneralStep } = buildCascadeStepStatuses('general', GROQ_PRIMARY_MODEL, now);
  const oralCascade = generalCascade;
  const activeOralStep = activeGeneralStep;

  const genModels = buildRoleModelStatuses(generalKey, now);
  const oralModels = buildRoleModelStatuses(oralKey, now);

  // Estado efectivo de API 1 (Qwen/GPT-OSS general) y API 2 (Qwen/GPT-OSS respaldo + Whisper STT exclusivo en API 2)
  const generalPrimaryCd = getGroqKeyCooldownInfo(generalKey, GROQ_PRIMARY_MODEL, now);
  const oralPrimaryCd = getGroqKeyCooldownInfo(oralKey, GROQ_PRIMARY_MODEL, now);
  const oralSecondaryCd = getGroqKeyCooldownInfo(oralKey, GROQ_SECONDARY_MODEL, now);
  const oralWhisperCd = getGroqKeyCooldownInfo(oralKey, GROQ_WHISPER_MODEL, now);
  const oralAnyTextOrWhisperCd =
    oralPrimaryCd.isInCooldown || oralSecondaryCd.isInCooldown || oralWhisperCd.isInCooldown;
  const oralEffectiveCd = oralWhisperCd.isInCooldown
    ? oralWhisperCd
    : oralPrimaryCd.isInCooldown
      ? oralPrimaryCd
      : oralSecondaryCd;

  const generalActive = pickActiveGroqRoute('general', GROQ_PRIMARY_MODEL);
  const whisperActive = pickActiveGroqKey('oral', undefined, GROQ_WHISPER_MODEL);

  const oralIsBackupForGeneral = Boolean(
    hasDistinctPair &&
    !generalActive.allInCooldown &&
    generalActive.route.apiKey === oralKey &&
    generalActive.route.role === 'oral'
  );
  const generalIsBackupForOral = Boolean(
    hasDistinctPair &&
    !whisperActive.allInCooldown &&
    whisperActive.apiKey === generalKey &&
    whisperActive.role === 'general'
  );

  return {
    hasDistinctPair,
    general: {
      role: 'general',
      hasKey: Boolean(generalKey),
      isInCooldown: Boolean(generalKey && generalPrimaryCd.isInCooldown),
      cooldownRemainingMs: generalPrimaryCd.remainingMs,
      cooldownUntilMs: generalPrimaryCd.untilMs,
      reason: generalPrimaryCd.reason,
      isEffectiveActiveForGeneral: Boolean(generalKey && !generalActive.allInCooldown && generalActive.route.apiKey === generalKey),
      isEffectiveActiveForOral: Boolean(generalKey && !whisperActive.allInCooldown && whisperActive.apiKey === generalKey),
      isActingAsBackupFor: generalIsBackupForOral ? 'oral' : null,
      models: genModels,
    },
    oral: {
      role: 'oral',
      hasKey: Boolean(oralKey),
      isInCooldown: Boolean(oralKey && oralAnyTextOrWhisperCd),
      cooldownRemainingMs: oralEffectiveCd.remainingMs,
      cooldownUntilMs: oralEffectiveCd.untilMs,
      reason: oralEffectiveCd.reason,
      isEffectiveActiveForGeneral: Boolean(oralKey && !generalActive.allInCooldown && generalActive.route.apiKey === oralKey),
      isEffectiveActiveForOral: Boolean(oralKey && !whisperActive.allInCooldown && whisperActive.apiKey === oralKey),
      isActingAsBackupFor: oralIsBackupForGeneral ? 'general' : null,
      models: oralModels,
    },
    generalCascade,
    activeGeneralStep,
    oralCascade,
    activeOralStep,
  };
}

function getGroqModelCapKey(cleanBase: string, model: string, apiKey: string): string {
  const keyTag = getGroqKeyFingerprint(apiKey);
  return `${cleanBase.toLowerCase()}|${model.trim().toLowerCase()}|${keyTag}`;
}

/** Obtiene el tope de max_tokens descubierto en esta sesión para modelos Groq con límite OTPM estricto. */
export function getCachedGroqOutputCap(cleanBase: string, model: string, apiKey: string): number | null {
  if (!cleanBase.includes('api.groq.com') || !model) return null;
  const cacheKey = getGroqModelCapKey(cleanBase, model, apiKey);
  const memVal = groqOutputCapMemory.get(cacheKey);
  if (typeof memVal === 'number' && memVal >= 1800) return memVal;

  try {
    if (typeof sessionStorage !== 'undefined') {
      const raw = sessionStorage.getItem(GROQ_OUTPUT_CAP_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        const stored = Number(parsed?.[cacheKey]);
        if (Number.isFinite(stored) && stored >= 1800) {
          groqOutputCapMemory.set(cacheKey, stored);
          return stored;
        }
      }
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

/** Almacena el tope seguro de max_tokens para un modelo Groq sin persistir saldos transitorios < 1800 que truncarían lotes. */
function rememberGroqOutputCap(cleanBase: string, model: string, apiKey: string, capTokens: number): void {
  if (!cleanBase.includes('api.groq.com') || !model || !Number.isFinite(capTokens) || capTokens < 1800) return;
  const normalizedCap = Math.floor(capTokens);
  const cacheKey = getGroqModelCapKey(cleanBase, model, apiKey);
  const existing = getCachedGroqOutputCap(cleanBase, model, apiKey);
  const nextCap = existing !== null ? Math.min(existing, normalizedCap) : normalizedCap;
  groqOutputCapMemory.set(cacheKey, nextCap);

  try {
    if (typeof sessionStorage !== 'undefined') {
      const raw = sessionStorage.getItem(GROQ_OUTPUT_CAP_STORAGE_KEY);
      const map: Record<string, number> = raw ? (JSON.parse(raw) as Record<string, number>) : {};
      map[cacheKey] = nextCap;
      sessionStorage.setItem(GROQ_OUTPUT_CAP_STORAGE_KEY, JSON.stringify(map));
    }
  } catch {
    // ignore storage errors
  }
}

/** Extrae información estructurada de límites TPM y OTPM (max_tokens) en respuestas 429/413 de Groq. */
export function parseGroqTokenLimitInfo(errText: string): {
  isOutputLimit: boolean;
  limit: number | null;
  used: number | null;
  requested: number | null;
  hasWaitHint: boolean;
} {
  if (!errText) {
    return { isOutputLimit: false, limit: null, used: null, requested: null, hasWaitHint: false };
  }
  const isOutputLimit = /(?:output tokens per minute|OTPM|reduce\s+max_tokens|expected output tokens exceed)/i.test(errText);
  const limitMatch = errText.match(/\bLimit\s+(\d+)/i);
  const usedMatch = errText.match(/\bUsed\s+(\d+)/i);
  const requestedMatch = errText.match(/\bRequested\s+(\d+)/i);
  const hasWaitHint = /try again in\s+\d/i.test(errText);
  return {
    isOutputLimit,
    limit: limitMatch ? Number(limitMatch[1]) : null,
    used: usedMatch ? Number(usedMatch[1]) : null,
    requested: requestedMatch ? Number(requestedMatch[1]) : null,
    hasWaitHint,
  };
}

function isPureStaticGroqOutputLimit(
  status: number,
  limitInfo: ReturnType<typeof parseGroqTokenLimitInfo>
): boolean {
  return (
    status === 429 &&
    limitInfo.isOutputLimit &&
    !limitInfo.hasWaitHint &&
    (limitInfo.used === null || (limitInfo.limit !== null && (limitInfo.limit - limitInfo.used) >= 300))
  );
}

function computeNextRetryMaxTokens(
  failedStatus: number,
  retryIdx: number,
  currentMaxTokens: number | undefined,
  info: ReturnType<typeof parseGroqTokenLimitInfo>,
  cleanBase: string,
  targetModel: string,
  targetKey: string
): number | undefined {
  if (info.isOutputLimit) {
    const safeSteadyCap = info.limit !== null
      ? Math.max(256, Math.floor(info.limit * 0.9))
      : Math.max(256, Math.floor((currentMaxTokens ?? info.requested ?? 2048) * 0.45));

    rememberGroqOutputCap(cleanBase, targetModel, targetKey, safeSteadyCap);

    // Si en el minuto actual aún queda cuota usable (>= 300 tokens) y no pide esperar, ajustar al saldo restante
    if (info.limit !== null && info.used !== null && !info.hasWaitHint) {
      const remaining = info.limit - info.used;
      if (remaining >= 300) {
        return Math.min(safeSteadyCap, Math.max(256, Math.floor(remaining * 0.85)));
      }
    }
    return safeSteadyCap;
  }

  // En errores 413/429 por TPM global (ej. max_tokens: 8192 en plan Limit 6000), reducir también max_tokens
  if (info.limit !== null && info.requested !== null && info.requested > info.limit) {
    const baseline = currentMaxTokens ?? info.requested;
    const bounded = Math.max(512, Math.floor(info.limit * 0.45));
    if (baseline > bounded) {
      return bounded;
    }
  }

  if (failedStatus === 413 && retryIdx > 0 && typeof currentMaxTokens === 'number') {
    return Math.min(currentMaxTokens, 3072);
  }
  return currentMaxTokens;
}

function parseGroqRetryWaitMs(errText: string): number {
  const minSecMatch = errText.match(/try again in\s+(\d+)m(\d+(?:\.\d+)?)s/i);
  if (minSecMatch) {
    const totalSec = Number(minSecMatch[1]) * 60 + Number(minSecMatch[2]);
    return Math.min(Math.max(Math.ceil(totalSec * 1000) + 450, 1500), 68000);
  }
  const secMatch = errText.match(/try again in\s+(\d+(?:\.\d+)?)s/i);
  if (secMatch) {
    return Math.min(Math.max(Math.ceil(Number(secMatch[1]) * 1000) + 450, 1500), 68000);
  }
  const msMatch = errText.match(/try again in\s+(\d+(?:\.\d+)?)ms/i);
  if (msMatch) {
    return Math.min(Math.max(Math.ceil(Number(msMatch[1])) + 350, 1200), 15000);
  }
  return 2600;
}

async function runFetchAttemptWithTimeout(
  url: string,
  headers: Record<string, string>,
  payload: Record<string, unknown>,
  timeoutMs: number,
  externalSignal?: AbortSignal
): Promise<Response> {
  if (externalSignal?.aborted) {
    throw new DOMException('Operación cancelada por el usuario', 'AbortError');
  }
  const attemptController = new AbortController();
  const onExternalAbort = () => attemptController.abort();
  if (externalSignal) {
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const attemptTimer = setTimeout(() => attemptController.abort(), Math.max(timeoutMs, 45000));
  try {
    return await fetchWithProxyFallback(
      url,
      {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: attemptController.signal,
      },
      payload
    );
  } finally {
    clearTimeout(attemptTimer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string };

interface QueryCompletionOptions {
  temperature?: number;
  max_tokens?: number;
  frequency_penalty?: number;
  presence_penalty?: number;
  preferredRole?: GroqKeyRole;
  preferHighOutputModel?: boolean;
  maxRetryWaitMs?: number;
  onRetryWait?: (waitMs: number, status: number, attempt: number) => void;
  signal?: AbortSignal;
  disableStrictJsonObject?: boolean;
}

/**
 * Guardia preventiva pre-vuelo para modelos Groq con techo TPM estricto (8,000 TPM en Free Tier para Qwen 3.8 y gpt-oss-120b).
 * Compacta mensajes y acota `max_tokens` antes de enviar la petición para impedir HTTP 413/429 (`Requested > 8000`).
 */
export function fitMessagesToGroqTpmBudget(
  messages: ChatMessage[],
  model: string,
  maxTokens?: number
): { messages: ChatMessage[]; maxTokens?: number } {
  const isGptOss = /gpt-oss/i.test(model || '');
  const isQwen = /qwen/i.test(model || '');
  if (!isGptOss && !isQwen) {
    return { messages, maxTokens };
  }

  const SAFE_TOTAL_TPM = 7300;
  const estimateInputTokens = (msgs: ChatMessage[]): number => {
    const totalChars = msgs.reduce((sum, m) => sum + (m.content?.length || 0), 0);
    return Math.ceil(totalChars / 3.0);
  };

  const modelMaxOutCap = isQwen ? 3200 : 2800;
  const defaultOutCap = isQwen ? 2600 : 2400;
  let fittedMessages = messages;
  let boundedMaxTokens = typeof maxTokens === 'number' ? Math.min(maxTokens, modelMaxOutCap) : defaultOutCap;
  const initialInputTokens = estimateInputTokens(fittedMessages);

  if (initialInputTokens + boundedMaxTokens > SAFE_TOTAL_TPM) {
    const minDesiredOutput = typeof maxTokens === 'number'
      ? (maxTokens >= 2400 ? 2400 : Math.min(maxTokens, 1200))
      : 2000;
    const reserveForOutput = Math.max(minDesiredOutput, boundedMaxTokens);
    const nonUserChars = fittedMessages
      .filter(m => m.role !== 'user')
      .reduce((sum, m) => sum + (m.content?.length || 0), 0);
    const targetInputTokens = Math.max(1500, SAFE_TOTAL_TPM - reserveForOutput);
    const maxUserChars = Math.max(1200, Math.floor(targetInputTokens * 3.0) - nonUserChars - 120);
    fittedMessages = compactMessagesForTokenCap(fittedMessages, maxUserChars);

    const newInputTokens = estimateInputTokens(fittedMessages);
    if (newInputTokens + boundedMaxTokens > SAFE_TOTAL_TPM) {
      if (typeof maxTokens === 'number' && maxTokens < 1200) {
        boundedMaxTokens = Math.min(maxTokens, Math.max(256, SAFE_TOTAL_TPM - newInputTokens));
      } else {
        boundedMaxTokens = Math.max(1200, SAFE_TOTAL_TPM - newInputTokens);
      }
    }
  }

  return {
    messages: fittedMessages,
    maxTokens: boundedMaxTokens,
  };
}

function stitchContinuationText(prefix: string, suffix: string): string {
  if (!suffix) return prefix;
  if (!prefix) return suffix;

  const cleanSuffix = suffix.replace(/^[\r\n]+(?=[a-záéíóúñ.,;:!?])/i, '');
  const maxOverlap = Math.min(48, prefix.length, cleanSuffix.length);
  for (let len = maxOverlap; len >= 3; len--) {
    if (prefix.slice(-len) === cleanSuffix.slice(0, len)) {
      return prefix + cleanSuffix.slice(len);
    }
  }
  return prefix + cleanSuffix;
}

function getGroqRouteKey(apiKey: string, model: string): string {
  return `${apiKey.trim()}|${model.trim().toLowerCase()}`;
}

function selectNextGroqRoute(
  routes: GroqCascadeRoute[],
  triedRouteKeys: Set<string>
): GroqCascadeRoute | null {
  const now = Date.now();
  for (const route of routes) {
    const rk = getGroqRouteKey(route.apiKey, route.model);
    if (triedRouteKeys.has(rk)) continue;
    if (!getGroqKeyCooldownInfo(route.apiKey, route.model, now).isInCooldown) {
      return route;
    }
  }
  return null;
}

function extractGroqErrorDetail(errText: string): string {
  if (!errText) return '';
  try {
    const errJson = JSON.parse(errText);
    return errJson?.error?.message || errJson?.message || '';
  } catch {
    return '';
  }
}

function buildBodyWithKeyOutputCap(
  baseBody: Record<string, unknown>,
  cleanBase: string,
  targetModel: string,
  activeKey: string,
  desiredMaxTokens?: number,
  isJsonMode?: boolean
): Record<string, unknown> {
  const nextBody: Record<string, unknown> = {
    ...baseBody,
    model: targetModel,
  };
  const isGroq = cleanBase.includes('api.groq.com');
  const keyCap = isGroq
    ? getCachedGroqOutputCap(cleanBase, targetModel, activeKey)
    : null;
  if (typeof desiredMaxTokens === 'number') {
    nextBody['max_tokens'] = keyCap !== null ? Math.min(desiredMaxTokens, keyCap) : desiredMaxTokens;
  } else if (keyCap !== null) {
    nextBody['max_tokens'] = keyCap;
  }
  if (isGroq) {
    if (nextBody['response_format'] || isJsonMode) {
      if (/qwen3/i.test(targetModel)) {
        nextBody['reasoning_effort'] = 'none';
      } else if (/gpt-oss/i.test(targetModel)) {
        nextBody['reasoning_effort'] = 'low';
      } else {
        delete nextBody['reasoning_effort'];
      }
    } else {
      delete nextBody['reasoning_effort'];
    }
  }
  return nextBody;
}

async function executeGroqAwareCompletion(
  url: string,
  headers: Record<string, string>,
  body: Record<string, unknown>,
  effectiveMessages: ChatMessage[],
  perAttemptTimeoutMs: number,
  cleanBase: string,
  targetModel: string,
  targetKey: string,
  jsonMode: boolean,
  override?: AISettings,
  options?: QueryCompletionOptions,
  preferredRole: GroqKeyRole = 'general',
  initialRoute?: GroqCascadeRoute,
  cascadeRoutesOverride?: GroqCascadeRoute[]
): Promise<{ rawContent: string; finishReason: string; usedKey: string; usedModel: string }> {
  const isGroqEndpoint = cleanBase.includes('api.groq.com');
  const candidateRoutes: GroqCascadeRoute[] = isGroqEndpoint
    ? (cascadeRoutesOverride && cascadeRoutesOverride.length > 0
      ? cascadeRoutesOverride
      : buildGroqCascadeRoutes(preferredRole, targetModel, targetKey))
    : [];
  const triedRouteKeys = new Set<string>();
  const triedDistinctKeys = new Set<string>();
  const desiredBaseMaxTokens = typeof options?.max_tokens === 'number'
    ? options.max_tokens
    : typeof body['max_tokens'] === 'number'
    ? (body['max_tokens'] as number)
    : undefined;

  let activeRoute: GroqCascadeRoute = initialRoute || candidateRoutes[0] || {
    stage: 1,
    totalStages: 1,
    role: preferredRole,
    roleLabel: preferredRole === 'oral' ? 'Motor de Voz' : 'Motor General',
    apiKey: targetKey,
    model: targetModel,
  };
  let lastErrorText = '';
  let lastResponse: Response | null = null;
  const maxRotations = Math.max(candidateRoutes.length, 1);

  const waitAbortable = (ms: number): Promise<void> =>
    new Promise((resolve, reject) => {
      if (options?.signal?.aborted) {
        reject(new DOMException('Operación cancelada por el usuario', 'AbortError'));
        return;
      }
      const timer = setTimeout(() => {
        if (options?.signal) {
          options.signal.removeEventListener('abort', onAbort);
        }
        resolve();
      }, ms);
      const onAbort = () => {
        clearTimeout(timer);
        reject(new DOMException('Operación cancelada por el usuario', 'AbortError'));
      };
      if (options?.signal) {
        options.signal.addEventListener('abort', onAbort, { once: true });
      }
    });

  for (let rotIdx = 0; rotIdx < maxRotations; rotIdx++) {
    if (options?.signal?.aborted) {
      throw new DOMException('Operación cancelada por el usuario', 'AbortError');
    }
    const activeKey = activeRoute.apiKey;
    const activeModel = activeRoute.model;
    triedRouteKeys.add(getGroqRouteKey(activeKey, activeModel));
    if (activeKey) triedDistinctKeys.add(activeKey);

    const attemptHeaders: Record<string, string> = {
      ...headers,
      ...(activeKey ? { Authorization: `Bearer ${activeKey}` } : {}),
    };
    let currentBody = buildBodyWithKeyOutputCap(
      body,
      cleanBase,
      activeModel,
      activeKey,
      desiredBaseMaxTokens,
      jsonMode
    );

    if (isGroqEndpoint) {
      const fitted = fitMessagesToGroqTpmBudget(
        effectiveMessages,
        activeModel,
        typeof currentBody['max_tokens'] === 'number' ? (currentBody['max_tokens'] as number) : undefined
      );
      currentBody = {
        ...currentBody,
        messages: fitted.messages,
        ...(typeof fitted.maxTokens === 'number' ? { max_tokens: fitted.maxTokens } : {}),
      };
    }

    let response = await runFetchAttemptWithTimeout(url, attemptHeaders, currentBody, perAttemptTimeoutMs, options?.signal);
    lastErrorText = '';
    let markedCooldownOnCurrentAttempt = false;

    const recoverFromGroq400IfNeeded = async () => {
      if (response.status !== 400 || !isGroqEndpoint) return;
      const err400Text = await response.clone().text().catch(() => '');
      lastErrorText = err400Text || lastErrorText;
      const errLower = err400Text.toLowerCase();

      // Si Groq cortó el JSON al final (`json_validate_failed`) pero `failed_generation` ya trae >= 3 preguntas completas, rescatarlas en 0ms
      if (errLower.includes('json_validate_failed')) {
        try {
          const parsed400 = JSON.parse(err400Text);
          const failedGen = parsed400?.error?.failed_generation;
          if (typeof failedGen === 'string' && failedGen.length > 120) {
            const salvaged = safeParseAIJSON<any>(failedGen);
            const salvagedArr = Array.isArray(salvaged)
              ? salvaged
              : Array.isArray(salvaged?.preguntas)
              ? salvaged.preguntas
              : Array.isArray(salvaged?.questions)
              ? salvaged.questions
              : null;
            if (Array.isArray(salvagedArr) && salvagedArr.length >= 3) {
              response = new Response(
                JSON.stringify({
                  choices: [
                    {
                      message: { content: JSON.stringify({ preguntas: salvagedArr }) },
                      finish_reason: 'stop',
                    },
                  ],
                }),
                { status: 200, headers: { 'Content-Type': 'application/json' } }
              );
              return;
            }
          }
        } catch {}
      }

      const hasResponseFormat = Boolean(currentBody['response_format']);
      const hasReasoningEffort = currentBody['reasoning_effort'] !== undefined;
      if (!hasResponseFormat && !hasReasoningEffort) return;

      if (errLower.includes('reasoning_effort') && hasReasoningEffort) {
        const noEffortBody: Record<string, unknown> = { ...currentBody };
        delete noEffortBody['reasoning_effort'];
        currentBody = noEffortBody;
        response = await runFetchAttemptWithTimeout(url, attemptHeaders, currentBody, perAttemptTimeoutMs, options?.signal);
        if (response.status !== 400) return;
      }

      const relaxedBody: Record<string, unknown> = { ...currentBody };
      delete relaxedBody['response_format'];
      // Preservar reasoning_effort='none' en Qwen3 para impedir que active <think> y agote max_tokens en el reintento
      if (/qwen3/i.test(activeModel) && !errLower.includes('reasoning_effort')) {
        relaxedBody['reasoning_effort'] = 'none';
      } else if (/gpt-oss/i.test(activeModel) && !errLower.includes('reasoning_effort')) {
        relaxedBody['reasoning_effort'] = 'low';
      } else {
        delete relaxedBody['reasoning_effort'];
      }
      currentBody = relaxedBody;
      response = await runFetchAttemptWithTimeout(url, attemptHeaders, currentBody, perAttemptTimeoutMs, options?.signal);
    };

    // Si Groq rechaza strict response_format o reasoning_effort, recuperar antes del bucle 413/429
    await recoverFromGroq400IfNeeded();

    if (isGroqEndpoint) {
      for (let sameRouteRetryIdx = 0; sameRouteRetryIdx < 2 && (response.status === 413 || response.status === 429); sameRouteRetryIdx++) {
        const failedStatus = response.status;
        lastErrorText = await response.clone().text().catch(() => '');
        const limitInfo = parseGroqTokenLimitInfo(lastErrorText);
        const isDailyQuota429 = failedStatus === 429 && isDailyQuotaErrorText(lastErrorText);
        const isStaticOutputClamp =
          !isDailyQuota429 && (
            isPureStaticGroqOutputLimit(failedStatus, limitInfo) ||
            (failedStatus === 413 && sameRouteRetryIdx === 0)
          );

        const nextHealthyRoute = selectNextGroqRoute(candidateRoutes, triedRouteKeys);
        const cooldownMs = parseGroqCooldownDurationMs(lastErrorText, failedStatus);

        // Cuota diaria agotada (TPD/RPD): failover instantáneo con 0 reintentos en la misma ruta
        if (isDailyQuota429) {
          markGroqKeyCooldown(activeKey, lastErrorText, failedStatus, activeModel);
          markedCooldownOnCurrentAttempt = true;
          break;
        }

        // Si se agotó cuota/tasa (no es simple rechazo estático de max_tokens) y existe siguiente etapa en la cascada, avanzar en 0ms
        if (!isStaticOutputClamp && nextHealthyRoute) {
          markGroqKeyCooldown(activeKey, lastErrorText, failedStatus, activeModel);
          markedCooldownOnCurrentAttempt = true;
          break;
        }

        // Si ya no hay más etapas listas y Groq pide espera larga multi-minuto (TPD/RPD), marcar pausa y no congelar la UI
        if (!isStaticOutputClamp && !nextHealthyRoute && cooldownMs > 68000) {
          markGroqKeyCooldown(activeKey, lastErrorText, failedStatus, activeModel);
          markedCooldownOnCurrentAttempt = true;
          break;
        }

        const currentMax = typeof currentBody['max_tokens'] === 'number'
          ? (currentBody['max_tokens'] as number)
          : undefined;
        const adjustedMaxTokens = computeNextRetryMaxTokens(
          failedStatus,
          sameRouteRetryIdx,
          currentMax,
          limitInfo,
          cleanBase,
          activeModel,
          activeKey
        );

        const shouldWait =
          failedStatus === 429 &&
          (!limitInfo.isOutputLimit ||
            limitInfo.hasWaitHint ||
            (limitInfo.used !== null && limitInfo.limit !== null && (limitInfo.limit - limitInfo.used) < 300));

        if (shouldWait) {
          const waitMs = parseGroqRetryWaitMs(lastErrorText);
          if (typeof options?.maxRetryWaitMs === 'number' && waitMs > options.maxRetryWaitMs) {
            markGroqKeyCooldown(activeKey, lastErrorText, failedStatus, activeModel);
            markedCooldownOnCurrentAttempt = true;
            break;
          }
          options?.onRetryWait?.(waitMs, failedStatus, sameRouteRetryIdx + 1);
          await waitAbortable(waitMs);
        } else if (failedStatus === 429) {
          await waitAbortable(100);
        }

        const currentUserTotalChars = Array.isArray(currentBody['messages'])
          ? (currentBody['messages'] as Array<{ role?: string; content?: string }>)
              .filter(m => m.role === 'user')
              .reduce((sum, m) => sum + (m.content?.length || 0), 0)
          : 0;
        const baseFittedChars = currentUserTotalChars > 0 ? currentUserTotalChars : 14000;
        const compactLimit = sameRouteRetryIdx === 0
          ? Math.max(2200, Math.min(14000, Math.floor(baseFittedChars * 0.72)))
          : Math.max(1600, Math.min(8000, Math.floor(baseFittedChars * 0.5)));
        const shouldCompactInput = failedStatus === 413 || (!limitInfo.isOutputLimit && limitInfo.limit !== null);

        currentBody = {
          ...currentBody,
          model: activeModel,
          ...(typeof adjustedMaxTokens === 'number' ? { max_tokens: adjustedMaxTokens } : {}),
          ...(shouldCompactInput
            ? { messages: compactMessagesForTokenCap(effectiveMessages, compactLimit) }
            : {}),
        };

        response = await runFetchAttemptWithTimeout(url, attemptHeaders, currentBody, perAttemptTimeoutMs, options?.signal);
        lastErrorText = '';
      }
      // Si un reintento 413/429 terminó devolviendo HTTP 400 (ej. Failed to validate JSON), recuperarlo también
      await recoverFromGroq400IfNeeded();
    }

    lastResponse = response;

    if (response.ok) {
      if (isGroqEndpoint && activeKey) {
        clearGroqKeyCooldown(activeKey, activeModel);
      }
      const json = await response.json();
      const choice = json.choices?.[0];
      // No exponer chain-of-thought (`message.reasoning`) como contenido final al usuario ni al TTS
      const rawContent =
        choice?.message?.content ||
        choice?.text ||
        '';
      return {
        rawContent,
        finishReason: String(choice?.finish_reason || 'stop'),
        usedKey: activeKey,
        usedModel: activeModel,
      };
    }

    if (isGroqEndpoint && response.status === 400) {
      const nextRoute = selectNextGroqRoute(candidateRoutes, triedRouteKeys);
      if (nextRoute) {
        console.warn(`[aiService] Cascada Groq (${preferredRole}) Paso ${activeRoute.stage}/${activeRoute.totalStages} (${activeRoute.roleLabel} · ${activeModel}) recibió HTTP 400 persistente; avanzando a Paso ${nextRoute.stage}/${nextRoute.totalStages} (${nextRoute.roleLabel} · ${nextRoute.model}).`);
        activeRoute = nextRoute;
        continue;
      }
    }

    if (isGroqEndpoint && (response.status === 429 || response.status === 413 || response.status === 401 || response.status === 402)) {
      if (!lastErrorText) {
        lastErrorText = await response.clone().text().catch(() => '');
      }
      if (!markedCooldownOnCurrentAttempt) {
        markGroqKeyCooldown(activeKey, lastErrorText, response.status, activeModel);
      }
      const nextRoute = selectNextGroqRoute(candidateRoutes, triedRouteKeys);
      if (nextRoute) {
        console.warn(`[aiService] Cascada Groq (${preferredRole}) Paso ${activeRoute.stage}/${activeRoute.totalStages} (${activeRoute.roleLabel} · ${activeModel}) recibió HTTP ${response.status}; avanzando a Paso ${nextRoute.stage}/${nextRoute.totalStages} (${nextRoute.roleLabel} · ${nextRoute.model}).`);
        activeRoute = nextRoute;
        continue;
      }
    }

    if (isGroqEndpoint && (response.status >= 500 || response.status === 404)) {
      const nextRoute = selectNextGroqRoute(candidateRoutes, triedRouteKeys);
      if (nextRoute) {
        console.warn(`[aiService] Cascada Groq (${preferredRole}) Paso ${activeRoute.stage}/${activeRoute.totalStages} (${activeRoute.roleLabel} · ${activeModel}) recibió HTTP ${response.status}; avanzando a Paso ${nextRoute.stage}/${nextRoute.totalStages} (${nextRoute.roleLabel} · ${nextRoute.model}).`);
        activeRoute = nextRoute;
        continue;
      }
    }

    // Respaldo de emergencia 5xx solo si el modelo actual es gpt-oss-120b y no hay otra ruta en la cascada
    if (
      response.status >= 500 &&
      isGroqEndpoint &&
      activeModel === GROQ_SECONDARY_MODEL
    ) {
      const retryBody = {
        ...currentBody,
        model: GROQ_FALLBACK_MODEL,
      };
      const fallbackRes = await runFetchAttemptWithTimeout(url, attemptHeaders, retryBody, perAttemptTimeoutMs, options?.signal);
      if (fallbackRes.ok) {
        const json = await fallbackRes.json();
        const choice = json.choices?.[0];
        const rawContent =
          choice?.message?.content ||
          choice?.text ||
          '';
        return {
          rawContent,
          finishReason: String(choice?.finish_reason || 'stop'),
          usedKey: activeKey,
          usedModel: GROQ_FALLBACK_MODEL,
        };
      }
      lastResponse = fallbackRes;
    }

    break;
  }

  let response = lastResponse!;

  // Failover automático cuando Ollama Cloud devuelve HTTP 402 (sin créditos): usar Groq si está disponible
  if (response.status === 402 && cleanBase.includes('ollama.com') && !override) {
    const groqFallback = getOralAISettings();
    const canFallbackToGroq = Boolean(
      groqFallback.baseUrl?.includes('api.groq.com') &&
      groqFallback.apiKey &&
      groqFallback.apiKey.startsWith('gsk_') &&
      !isRevokedGroqKey(groqFallback.apiKey)
    );
    if (canFallbackToGroq) {
      console.warn('[aiService] Ollama Cloud HTTP 402 (sin créditos): activando respaldo automático en Groq...');
      const groqUrl = `${normalizeOpenAIBaseUrl(groqFallback.baseUrl)}/chat/completions`;
      const groqHeaders: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${groqFallback.apiKey.trim()}`,
      };
      const groqBody: Record<string, unknown> = {
        model: groqFallback.model || GROQ_PRIMARY_MODEL,
        messages: compactMessagesForTokenCap(effectiveMessages, 20000),
        temperature: body['temperature'],
      };
      if (options?.max_tokens) {
        groqBody['max_tokens'] = Math.min(options.max_tokens, 6000);
      }
      if (jsonMode && !options?.disableStrictJsonObject) {
        groqBody['response_format'] = { type: 'json_object' };
      }
      const groqRes = await runFetchAttemptWithTimeout(groqUrl, groqHeaders, groqBody, perAttemptTimeoutMs, options?.signal);
      if (groqRes.ok) {
        const json = await groqRes.json();
        const choice = json.choices?.[0];
        const rawContent =
          choice?.message?.content ||
          choice?.text ||
          '';
        return {
          rawContent,
          finishReason: String(choice?.finish_reason || 'stop'),
          usedKey: groqFallback.apiKey.trim(),
          usedModel: String(groqBody['model']),
        };
      }
      response = groqRes;
    }
  }

  let detail = lastErrorText ? extractGroqErrorDetail(lastErrorText) : '';
  if (!detail) {
    try {
      const errJson = await response.json();
      detail = errJson.error?.message || errJson.message || '';
    } catch {
      // text fallback
    }
  }

  if (response.status === 402) {
    throw new Error(
      `Créditos agotados (HTTP 402): ${detail || 'Sin saldo en el proveedor'}. Actualiza tu API Key en Configurar IA.`
    );
  }
  if (response.status === 401) {
    throw new Error(
      `Error de autenticación (HTTP 401): Clave de API no válida o expirada. ${detail ? `(${detail})` : ''}`
    );
  }
  if (response.status === 429) {
    const allCascadePaused =
      isGroqEndpoint &&
      candidateRoutes.length > 0 &&
      candidateRoutes.every(r => getGroqKeyCooldownInfo(r.apiKey, r.model).isInCooldown);
    const hasQwenAndGpt =
      candidateRoutes.some(r => /qwen/i.test(r.model)) &&
      candidateRoutes.some(r => r.model === GROQ_SECONDARY_MODEL);
    const distinctPoolCount = new Set(candidateRoutes.map(r => r.apiKey)).size;
    const isFullDualCascadeExhausted = (triedRouteKeys.size > 2 || (allCascadePaused && hasQwenAndGpt)) && distinctPoolCount > 1;

    const cascadeExhaustedNote = isFullDualCascadeExhausted
      ? ' (ambas API keys de Groq en pausa por cuota: Qwen y GPT-OSS 120B)'
      : triedRouteKeys.size > 2 || (allCascadePaused && hasQwenAndGpt)
      ? ' (cuota agotada en Qwen y GPT-OSS 120B)'
      : triedDistinctKeys.size > 1 || (allCascadePaused && distinctPoolCount > 1)
      ? ' (ambas API keys de Groq en pausa por cuota)'
      : '';
    throw new Error(
      `Límite de tasa excedido (HTTP 429): Cuota de peticiones agotada o saturada${cascadeExhaustedNote}. ${detail ? `(${detail})` : ''}`
    );
  }
  throw new Error(`HTTP ${response.status}: ${detail || response.statusText}`);
}

/** Ejecuta una llamada de chat completion con cascada automática Qwen -> GPT-OSS 120B en ambas API keys */
export async function queryAICompletion(
  messages: ChatMessage[],
  jsonMode: boolean = false,
  override?: AISettings,
  options?: QueryCompletionOptions
): Promise<string> {
  const settings = override || getAISettings();
  if (!settings.enabled) {
    throw new Error('La integración de IA está desactivada en la configuración.');
  }

  const cleanBase = normalizeOpenAIBaseUrl(settings.baseUrl);
  const isLocal = isLocalHostUrl(cleanBase);
  const isGitHubPages = typeof window !== 'undefined' && window.location.hostname.includes('github.io');
  if (isGitHubPages && cleanBase.includes('ollama.com')) {
    throw new Error(
      'En GitHub Pages, los navegadores bloquean llamadas directas a Ollama Cloud por seguridad CORS. Despliega en Vercel o Netlify (para activar la función serverless /api/ai-proxy incluida).'
    );
  }

  const isGroqEndpoint = cleanBase.includes('api.groq.com');
  const preferredRole: GroqKeyRole = options?.preferredRole || 'general';
  const preferHighOutput = Boolean(options?.preferHighOutputModel);

  const configuredPrimaryModel = isGroqEndpoint
    ? GROQ_PRIMARY_MODEL
    : (settings.model || DEFAULT_AI_SETTINGS.model).trim() || GROQ_PRIMARY_MODEL;
  const fullCascadeRoutes = isGroqEndpoint
    ? buildGroqCascadeRoutes(preferredRole, configuredPrimaryModel, settings.apiKey, preferHighOutput)
    : [];
  const groqSelection = isGroqEndpoint
    ? pickActiveGroqRoute(preferredRole, configuredPrimaryModel, settings.apiKey, preferHighOutput)
    : null;

  const targetKey = (groqSelection?.route.apiKey || settings.apiKey || '').trim();
  const targetModel = (groqSelection?.route.model || configuredPrimaryModel).trim();
  const hasPersonalKey = Boolean(targetKey.length > 0);

  if (!isLocal && !hasPersonalKey) {
    throw new Error(
      'Para generar contenido con IA necesitas configurar tu API Key personal en "Configurar IA" (Groq Cloud).'
    );
  }

  const targetBase = cleanBase;
  const effectiveMessages = messages;
  const url = `${targetBase}/chat/completions`;
  const perAttemptTimeoutMs = Math.max(settings.timeoutMs || 45000, 60000);

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (targetKey) {
    headers['Authorization'] = `Bearer ${targetKey}`;
  }

  const cachedGroqCap = isGroqEndpoint
    ? getCachedGroqOutputCap(cleanBase, targetModel, targetKey)
    : null;

  const body: Record<string, unknown> = {
    model: targetModel,
    messages: effectiveMessages,
    temperature: options?.temperature !== undefined ? options.temperature : 0.3,
  };

  if (options?.max_tokens) {
    body['max_tokens'] = cachedGroqCap !== null
      ? Math.min(options.max_tokens, cachedGroqCap)
      : options.max_tokens;
  } else if (cachedGroqCap !== null) {
    body['max_tokens'] = cachedGroqCap;
  }

  if (options?.frequency_penalty !== undefined) {
    body['frequency_penalty'] = options.frequency_penalty;
  } else if (!jsonMode && isGroqEndpoint) {
    body['frequency_penalty'] = 0.25;
  }

  if (options?.presence_penalty !== undefined) {
    body['presence_penalty'] = options.presence_penalty;
  } else if (!jsonMode && isGroqEndpoint) {
    body['presence_penalty'] = 0.1;
  }

  if (jsonMode && !options?.disableStrictJsonObject) {
    body['response_format'] = { type: 'json_object' };
  }

  const firstAttempt = await executeGroqAwareCompletion(
    url,
    headers,
    body,
    effectiveMessages,
    perAttemptTimeoutMs,
    cleanBase,
    targetModel,
    targetKey,
    jsonMode,
    override,
    options,
    preferredRole,
    groqSelection?.route,
    fullCascadeRoutes
  );

  if (!firstAttempt.rawContent) {
    throw new Error('Respuesta de IA vacía recibida del proveedor.');
  }

  if (jsonMode) {
    return firstAttempt.rawContent;
  }

  let accumulated = firstAttempt.rawContent;
  let finishReason = firstAttempt.finishReason;
  let currentUsedKey = firstAttempt.usedKey || targetKey;
  let currentUsedModel = firstAttempt.usedModel || targetModel;

  // Continuar automáticamente hasta completar si el modelo cortó por max_tokens (finish_reason === 'length')
  for (let contIdx = 0; contIdx < 2 && finishReason === 'length'; contIdx++) {
    const systemSeed = effectiveMessages.find(m => m.role === 'system');
    const isSmallCtxModel = /allam/i.test(currentUsedModel);
    const tailSnippet = accumulated.slice(isSmallCtxModel ? -2500 : -7000);
    const contMessages: ChatMessage[] = [
      ...(systemSeed ? [{ role: 'system' as const, content: systemSeed.content }] : []),
      {
        role: 'assistant',
        content: tailSnippet,
      },
      {
        role: 'user',
        content:
          'Tu respuesta anterior quedó cortada por límite de longitud. Continúa EXACTAMENTE desde el último carácter donde quedó (incluyendo cualquier letra o cierre ** pendiente), termina la sección actual y cierra el contenido por completo. PROHIBIDO repetir lo ya redactado.',
      },
    ];

    const contSelection = isGroqEndpoint
      ? pickActiveGroqRoute(preferredRole, configuredPrimaryModel, settings.apiKey)
      : null;
    const contKey = (contSelection?.route.apiKey || currentUsedKey || targetKey).trim();
    const contModel = (contSelection?.route.model || currentUsedModel || targetModel).trim();
    const contHeaders: Record<string, string> = {
      ...headers,
      ...(contKey ? { Authorization: `Bearer ${contKey}` } : {}),
    };

    const activeGroqCap = isGroqEndpoint
      ? getCachedGroqOutputCap(cleanBase, contModel, contKey)
      : null;
    const desiredContMax = typeof body['max_tokens'] === 'number'
      ? Math.min(body['max_tokens'] as number, isSmallCtxModel ? 2000 : 6144)
      : activeGroqCap;
    const boundedContMax = desiredContMax !== null && desiredContMax !== undefined && activeGroqCap !== null
      ? Math.min(desiredContMax, activeGroqCap)
      : desiredContMax;

    const contBody: Record<string, unknown> = {
      ...body,
      model: contModel,
      messages: contMessages,
      ...(typeof boundedContMax === 'number' ? { max_tokens: boundedContMax } : {}),
    };

    try {
      const nextAttempt = await executeGroqAwareCompletion(
        url,
        contHeaders,
        contBody,
        contMessages,
        perAttemptTimeoutMs,
        cleanBase,
        contModel,
        contKey,
        false,
        override,
        options,
        preferredRole,
        contSelection?.route,
        fullCascadeRoutes
      );
      if (!nextAttempt.rawContent || nextAttempt.rawContent.trim().length === 0) {
        break;
      }
      currentUsedKey = nextAttempt.usedKey || contKey;
      currentUsedModel = nextAttempt.usedModel || contModel;
      accumulated = stitchContinuationText(accumulated, nextAttempt.rawContent);
      finishReason = nextAttempt.finishReason;
    } catch (contErr) {
      console.warn('[aiService] Error al continuar respuesta truncada:', contErr);
      break;
    }
  }

  const withoutThink = accumulated.replace(/<think>[\s\S]*?<\/think>\s*/gi, '').trim() || accumulated;
  return sanitizeRepetitionLoops(withoutThink);
}

/**
 * Repara de forma heurística fragmentos de JSON truncados por límites de tokens en modelos de IA.
 * Balancea comillas, corchetes y llaves abiertas para producir una estructura sintácticamente parseable.
 */
export function repairTruncatedJSON(str: string): string | null {
  if (!str) return null;

  let inString = false;
  let isEscaped = false;
  const stack: Array<'{' | '['> = [];

  for (let i = 0; i < str.length; i++) {
    const char = str[i];
    if (inString) {
      if (isEscaped) {
        isEscaped = false;
      } else if (char === '\\') {
        isEscaped = true;
      } else if (char === '"') {
        inString = false;
      }
    } else {
      if (char === '"') {
        inString = true;
      } else if (char === '{' || char === '[') {
        stack.push(char);
      } else if (char === '}') {
        if (stack.length > 0 && stack[stack.length - 1] === '{') {
          stack.pop();
        }
      } else if (char === ']') {
        if (stack.length > 0 && stack[stack.length - 1] === '[') {
          stack.pop();
        }
      }
    }
  }

  if (stack.length === 0 && !inString) {
    return null;
  }

  let result = str.trim();
  if (inString) {
    result += '"';
  } else {
    // Limpiar clave JSON truncada sin valor (ej: `, "clave":`) antes de cerrar delimitadores
    result = result.replace(/,?\s*"[^"\\]*"\s*:\s*$/, '');
  }
  result = result.replace(/,\s*$/, '');
  while (stack.length > 0) {
    const openChar = stack.pop();
    if (openChar === '{') {
      result += '}';
    } else if (openChar === '[') {
      result += ']';
    }
  }
  return result;
}

/**
 * Analizador y extractor resiliente multinivel de JSON para respuestas de modelos de IA.
 * 1. Parseo directo si el modelo devolvió JSON puro.
 * 2. Extracción de bloques Markdown (```json ... ```).
 * 3. Detección y recorte de límites del primer '{' o '[' al último '}' o ']'.
 * 4. Sanitización de trailing commas, caracteres de control no imprimibles y escapes ilegales.
 * 5. Reparación heurística ante truncamientos de tokens.
 */
/**
 * Escapa barras invertidas de comandos LaTeX dentro de cadenas JSON entrecomilladas
 * antes de `JSON.parse` (p. ej. `\frac`, `\theta`, `\times`, `\beta`, `\sqrt`, `\pi`, `\(`, `\[`),
 * evitando que `\f`, `\t`, `\b`, `\r`, `\n` se conviertan en caracteres de control o que
 * `\s`/`\p`/`\l` lancen SyntaxError.
 */
function escapeBareLatexInJsonStrings(input: string): string {
  if (!input || !input.includes('\\')) return input;
  let out = '';
  let inString = false;

  const isBareLatexEscape = (s: string, slashIdx: number): boolean => {
    const next = s[slashIdx + 1];
    if (next === undefined) return false;
    if (next === '"' || next === '\\' || next === '/') return false;
    if (next === 'u') {
      return !/^[0-9a-fA-F]{4}$/.test(s.slice(slashIdx + 2, slashIdx + 6));
    }
    const tail = s.slice(slashIdx + 2);
    if (next === 'f') return /^(?:rac|orall|lat|rown|box)(?![a-zA-Z])/.test(tail);
    if (next === 't') return /^(?:heta|imes|ext(?:bf|it|rm|sf|tt)?|frac|au|an(?:h)?|ilde|o|op|riangle(?:left|right|q)?|herefore|iny|wohead(?:rightarrow|leftarrow)?)(?![a-zA-Z])/.test(tail);
    if (next === 'b') return /^(?:eta|inom|ar|egin|ig(?:l|r|g|gl|gr|m)?|m|mod|ot|ullet|oldsymbol|f|oxed|ackslash|igg?)(?![a-zA-Z])/.test(tail);
    if (next === 'r') return /^(?:ho|ight(?:arrow|arrowtail|leftharpoons|squigarrow|harpoonup|harpoondown)?|m|angle|ceil|floor|Vert|vert|times|isingdotseq|e)(?![a-zA-Z])/.test(tail);
    if (next === 'n') return /^(?:eq|abla|eg|atural|warrow|earrow|less|gtr|sim|mid|ot(?:in)?|orm|u|i|exists|ewcommand|subseteq|supseteq|leqslant|geqslant|parallel)(?![a-zA-Z])/.test(tail);
    return true;
  };

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (!inString) {
      out += ch;
      if (ch === '"') inString = true;
      continue;
    }

    if (ch === '\\') {
      const next = input[i + 1];
      if (next === '\\') {
        out += '\\\\';
        i++;
        continue;
      }
      if (isBareLatexEscape(input, i)) {
        out += '\\\\';
        continue;
      }
      out += ch + (next ?? '');
      i++;
      continue;
    }

    out += ch;
    if (ch === '"') inString = false;
  }

  return out;
}

export function safeParseAIJSON<T = any>(raw: string): T | null {
  if (!raw || typeof raw !== 'string') return null;

  const withoutThink = raw
    .replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, '')
    .replace(/<think\b[^>]*>[\s\S]*$/gi, '')
    .trim();
  const trimmed = withoutThink.length > 0 ? withoutThink : raw.trim();

  const tryParseJsonWithLatexGuard = (text: string): T | null => {
    const candidate = text.includes('\\') ? escapeBareLatexInJsonStrings(text) : text;
    try {
      return JSON.parse(candidate) as T;
    } catch {}
    if (candidate !== text) {
      try {
        return JSON.parse(text) as T;
      } catch {}
    }
    return null;
  };

  // 1. Intento directo protegiendo comandos LaTeX con barra simple (\frac, \theta, \beta, \sqrt...)
  const direct = tryParseJsonWithLatexGuard(trimmed);
  if (direct !== null) return direct;

  // 2. Extracción de bloque de código Markdown
  let snippet = trimmed;
  const codeBlockMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (codeBlockMatch && codeBlockMatch[1]) {
    snippet = codeBlockMatch[1].trim();
    const fromCode = tryParseJsonWithLatexGuard(snippet);
    if (fromCode !== null) return fromCode;
  }

  // 3. Delimitación de llaves y corchetes principales
  const firstBrace = snippet.indexOf('{');
  const firstBracket = snippet.indexOf('[');

  let startIdx = -1;
  let isArray = false;
  if (firstBrace !== -1 && firstBracket !== -1) {
    if (firstBrace < firstBracket) {
      startIdx = firstBrace;
      isArray = false;
    } else {
      startIdx = firstBracket;
      isArray = true;
    }
  } else if (firstBrace !== -1) {
    startIdx = firstBrace;
    isArray = false;
  } else if (firstBracket !== -1) {
    startIdx = firstBracket;
    isArray = true;
  }

  if (startIdx !== -1) {
    const endChar = isArray ? ']' : '}';
    const lastEnd = snippet.lastIndexOf(endChar);
    if (lastEnd > startIdx) {
      snippet = snippet.substring(startIdx, lastEnd + 1);
      const fromSlice = tryParseJsonWithLatexGuard(snippet);
      if (fromSlice !== null) return fromSlice;
    } else {
      snippet = snippet.substring(startIdx);
    }
  }

  // 4. Sanitización sintáctica segura (escapa LaTeX sin duplicar y saltos/tabs SOLO dentro de cadenas JSON)
  const sanitize = (str: string): string => {
    const latexSafe = escapeBareLatexInJsonStrings(str);
    let out = '';
    let inString = false;
    let escaped = false;
    for (let i = 0; i < latexSafe.length; i++) {
      const ch = latexSafe[i];
      const code = latexSafe.charCodeAt(i);
      if (inString) {
        if (escaped) {
          out += ch;
          escaped = false;
        } else if (ch === '\\') {
          const next = latexSafe[i + 1];
          if (next !== undefined && /["\\/bfnrtu]/.test(next)) {
            out += ch;
            escaped = true;
          } else {
            out += '\\\\';
          }
        } else if (ch === '"') {
          out += ch;
          inString = false;
        } else if (code < 0x20) {
          out += ch === '\n' ? '\\n' : ch === '\r' ? '\\r' : ch === '\t' ? '\\t' : '';
        } else {
          out += ch;
        }
      } else {
        if (ch === '"') {
          inString = true;
          out += ch;
        } else if (code < 0x20 && ch !== '\n' && ch !== '\r' && ch !== '\t') {
          // omitir caracteres de control fuera de strings
        } else {
          out += ch;
        }
      }
    }
    return out.replace(/,\s*([}\]])/g, '$1');
  };

  const cleaned = sanitize(snippet);
  try {
    return JSON.parse(cleaned) as T;
  } catch {}

  // 5. Reparación heurística de truncamiento
  try {
    const repaired = repairTruncatedJSON(cleaned);
    if (repaired) {
      return JSON.parse(repaired) as T;
    }
  } catch {}

  return null;
}

/**
 * Ejecuta una consulta estructurada a la IA asegurando modo JSON, sanitización
 * multinivel y reparación automática ante respuestas truncadas.
 */
export async function executeStructuredPrompt<T = any>(
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
  options?: {
    override?: AISettings;
    temperature?: number;
    max_tokens?: number;
    validator?: (data: any) => boolean;
  }
): Promise<T | null> {
  const raw = await queryAICompletion(
    messages,
    true,
    options?.override,
    { temperature: options?.temperature, max_tokens: options?.max_tokens }
  );

  const parsed = safeParseAIJSON<T>(raw);
  if (parsed && options?.validator) {
    return options.validator(parsed) ? parsed : null;
  }
  return parsed;
}

const ANSWER_MATCH_STOPWORDS = new Set([
  'de', 'la', 'el', 'los', 'las', 'en', 'y', 'e', 'o', 'u', 'a', 'que', 'un', 'una', 'unos', 'unas',
  'por', 'para', 'con', 'del', 'al', 'se', 'es', 'son', 'su', 'sus', 'como', 'sin', 'no', 'si',
]);

function normalizeOptionMatchText(text: string): string {
  return String(text ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/^(?:literal|opcion|alternativa|inciso|respuesta)\s+[a-e1-5]\s*[:.\-\)\/]\s*/i, '')
    .replace(/^(?:\([a-e1-5]\)|\[[a-e1-5]\]|[a-e1-5][\).:\-])\s*/i, '')
    .replace(/[«»“”"'`]/g, '')
    .replace(/[.,;:!?()[\]{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractAnswerMatchTokens(text: string): string[] {
  const norm = normalizeOptionMatchText(text);
  if (!norm) return [];
  return norm
    .split(/\s+/)
    .filter(tok => tok.length >= 3 && !ANSWER_MATCH_STOPWORDS.has(tok));
}

function extractAnswerLetterOrDigitToken(raw: string): {
  kind: 'letter' | 'digit';
  letter?: string;
  rawIndex: number;
  isOneBased: boolean;
  remainder: string;
} | null {
  const cleaned = raw
    .trim()
    .replace(/^\*{1,2}(.*?)\*{1,2}$/, '$1')
    .trim();
  if (!cleaned) return null;

  // 1) Spanish explicit prefix: "Literal B", "Opción A", "Inciso C", "Alternativa D", "Respuesta B", "Opción 2"
  const prefixMatch = cleaned.match(
    /^(?:literal|opci[oó]n|alternativa|inciso|respuesta)\s+([a-e1-5])(?:\s*[:.\-\)\/]\s*(.*)|\s+(.*)|$)/i
  );
  if (prefixMatch) {
    const tok = prefixMatch[1].toUpperCase();
    const remainder = String(prefixMatch[2] ?? prefixMatch[3] ?? '').trim();
    if (/^[A-E]$/.test(tok)) {
      return { kind: 'letter', letter: tok, rawIndex: tok.charCodeAt(0) - 65, isOneBased: false, remainder };
    }
    const num = parseInt(tok, 10);
    return { kind: 'digit', rawIndex: num - 1, isOneBased: true, remainder };
  }

  // 2) Wrapped token: "(C)", "[B]", "(2)"
  const wrappedMatch = cleaned.match(/^[\(\[]\s*([a-e1-5])\s*[\)\]](?:\s*[:.\-\)\/]\s*(.*)|\s+(.*)|$)/i);
  if (wrappedMatch) {
    const tok = wrappedMatch[1].toUpperCase();
    const remainder = String(wrappedMatch[2] ?? wrappedMatch[3] ?? '').trim();
    if (/^[A-E]$/.test(tok)) {
      return { kind: 'letter', letter: tok, rawIndex: tok.charCodeAt(0) - 65, isOneBased: false, remainder };
    }
    const num = parseInt(tok, 10);
    return { kind: 'digit', rawIndex: num - 1, isOneBased: true, remainder };
  }

  // 3) Bare single letter or letter + delimiter: "A", "B.", "C)", "D:", "B: texto", "A - texto"
  const letterMatch = cleaned.match(/^([a-e])(?:\s*[\).:\-\/]\s*(.*)|$)/i);
  if (letterMatch) {
    const tok = letterMatch[1].toUpperCase();
    return {
      kind: 'letter',
      letter: tok,
      rawIndex: tok.charCodeAt(0) - 65,
      isOneBased: false,
      remainder: String(letterMatch[2] ?? '').trim(),
    };
  }

  // 4) Bare digit or digit + delimiter: "0", "1", "2", "3", "4", "1)", "2."
  const bareDigitMatch = cleaned.match(/^([0-4])$/);
  if (bareDigitMatch) {
    return { kind: 'digit', rawIndex: parseInt(bareDigitMatch[1], 10), isOneBased: false, remainder: '' };
  }
  const delimitedDigitMatch = cleaned.match(/^([1-5])\s*[\).:\-\/]\s*(.*)$/);
  if (delimitedDigitMatch) {
    return {
      kind: 'digit',
      rawIndex: parseInt(delimitedDigitMatch[1], 10) - 1,
      isOneBased: true,
      remainder: String(delimitedDigitMatch[2] ?? '').trim(),
    };
  }

  return null;
}

function matchAnswerTextAgainstOptions(rawText: string, options: string[]): number {
  if (!options || options.length === 0) return -1;
  const normAns = normalizeOptionMatchText(rawText);
  if (!normAns) return -1;

  const normOptions = options.map(o => normalizeOptionMatchText(o));
  const exactIdx = normOptions.findIndex(o => o === normAns);
  if (exactIdx !== -1) return exactIdx;

  if (normAns.length >= 4) {
    const partialMatches = normOptions
      .map((o, i) => ({
        i,
        match: o.length > 0 && (o.includes(normAns) || normAns.includes(o)),
      }))
      .filter(x => x.match);
    if (partialMatches.length === 1) return partialMatches[0].i;
  }

  const ansTokens = extractAnswerMatchTokens(rawText);
  if (ansTokens.length === 0) return -1;
  const ansSet = new Set(ansTokens);

  const scored = options.map((opt, i) => {
    const optTokens = extractAnswerMatchTokens(opt);
    if (optTokens.length === 0) return { i, score: 0, shared: 0 };
    const optSet = new Set(optTokens);
    let shared = 0;
    for (const tok of ansSet) {
      if (optSet.has(tok)) shared++;
    }
    if (shared === 0) return { i, score: 0, shared: 0 };
    const union = new Set([...ansSet, ...optSet]).size;
    const containment = shared / Math.min(ansSet.size, optSet.size);
    const jaccard = shared / union;
    const score = Math.max(jaccard, containment * 0.85);
    return { i, score, shared };
  });

  scored.sort((a, b) => b.score - a.score);
  const best = scored[0];
  const second = scored[1];
  const singleDecisive = ansSet.size === 1 && ansTokens[0].length >= 5 && best.shared === 1;
  if (
    best &&
    best.score >= 0.6 &&
    (best.shared >= 2 || singleDecisive) &&
    (!second || best.score - second.score >= 0.15)
  ) {
    return best.i;
  }

  return -1;
}

/** Normalizador ultra-robusto del índice correcto para preguntas de opción múltiple y V/F */
export function parseCorrectIndex(
  rawAnswer: unknown,
  options: string[] = [],
  qType: string = 'multiple-choice'
): number {
  if (qType === 'true-false') {
    if (typeof rawAnswer === 'boolean') return rawAnswer ? 0 : 1;
    if (typeof rawAnswer === 'number' && !isNaN(rawAnswer)) {
      if (rawAnswer === 0 || rawAnswer === 1) return rawAnswer;
      return -1;
    }
    const str = String(rawAnswer ?? '').trim();
    if (!str) return -1;
    const normFull = normalizeOptionMatchText(str);
    const token = extractAnswerLetterOrDigitToken(str);

    const resolveTfWord = (txt: string): number => {
      const n = normalizeOptionMatchText(txt);
      if (/^(?:verdadero|verdadera|true|veridico|veridica|cierto|cierta|correcto|correcta|si|v)\b/.test(n)) return 0;
      if (/^(?:falso|falsa|false|incorrecto|incorrecta|erroneo|erronea|no|f)\b/.test(n)) return 1;
      return -1;
    };

    const wordFromRemainder = token?.remainder ? resolveTfWord(token.remainder) : -1;
    const wordFromFull = resolveTfWord(normFull);
    if (token) {
      let tokenIdx = -1;
      if (token.kind === 'letter') {
        if (token.letter === 'A') tokenIdx = 0;
        else if (token.letter === 'B') tokenIdx = 1;
      } else if (token.rawIndex === 0 || token.rawIndex === 1) {
        tokenIdx = token.rawIndex;
      }
      if (tokenIdx !== -1 && wordFromRemainder !== -1 && wordFromRemainder !== tokenIdx) {
        return -1;
      }
      if (tokenIdx !== -1) return tokenIdx;
      if (wordFromRemainder !== -1) return wordFromRemainder;
    }
    return wordFromFull;
  }

  if (typeof rawAnswer === 'boolean') {
    if (options.length > 0) {
      const target = rawAnswer ? 'verdadero' : 'falso';
      const idx = options.findIndex(o => normalizeOptionMatchText(o) === target);
      if (idx !== -1) return idx;
    }
    return -1;
  }

  if (
    typeof rawAnswer === 'number' &&
    !isNaN(rawAnswer) &&
    Number.isInteger(rawAnswer) &&
    rawAnswer >= 0 &&
    (options.length === 0 || rawAnswer < options.length)
  ) {
    return rawAnswer;
  }

  const str = String(rawAnswer ?? '').trim();
  if (!str) return -1;

  const token = extractAnswerLetterOrDigitToken(str);
  if (token) {
    let idx = token.rawIndex;
    if (token.kind === 'digit' && !token.isOneBased && str === '4' && options.length === 4) {
      idx = 3;
    }
    if (idx >= 0 && (options.length === 0 || idx < options.length)) {
      return idx;
    }
    if (token.remainder && options.length > 0) {
      const remainderIdx = matchAnswerTextAgainstOptions(token.remainder, options);
      if (remainderIdx !== -1) return remainderIdx;
    }
  }

  return matchAnswerTextAgainstOptions(str, options);
}

function splitRawMultiIndexItems(rawIndices: unknown): unknown[] {
  if (Array.isArray(rawIndices)) return rawIndices;
  if (typeof rawIndices === 'string') {
    const trimmed = rawIndices.trim();
    if (!trimmed) return [];
    if (trimmed.includes(',') || trimmed.includes(';')) {
      return trimmed.split(/[,;]+/).map(s => s.trim()).filter(Boolean);
    }
    if (/^[a-e0-4](?:\s*(?:\/|\||\by\b|\be\b|\band\b)\s*[a-e0-4])+$/i.test(trimmed)) {
      return trimmed.split(/\s*(?:\/|\||\by\b|\be\b|\band\b)\s*/i).map(s => s.trim()).filter(Boolean);
    }
    return [trimmed];
  }
  return [];
}

/** Normalizador estricto de índices correctos para preguntas de selección múltiple (sin fabricar [0,1] ante entrada inválida) */
export function parseCorrectIndices(
  rawIndices: unknown,
  options: string[] = [],
  origToFilteredMap?: Map<number, number>,
  letterToFilteredMap?: Map<string, number>
): number[] {
  const items = splitRawMultiIndexItems(rawIndices);
  if (items.length === 0) return [];
  const hasOrigMap = Boolean(origToFilteredMap && origToFilteredMap.size > 0);
  const hasLetterMap = Boolean(letterToFilteredMap && letterToFilteredMap.size > 0);

  const result: number[] = [];
  for (const item of items) {
    let resolved = -1;
    if (typeof item === 'number' && !isNaN(item) && Number.isInteger(item)) {
      if (hasOrigMap) {
        resolved = origToFilteredMap!.has(item) ? origToFilteredMap!.get(item)! : -1;
      } else if (item >= 0 && (options.length === 0 || item < options.length)) {
        resolved = item;
      }
    } else {
      const str = String(item ?? '').trim();
      const token = str ? extractAnswerLetterOrDigitToken(str) : null;
      if (token) {
        if (token.kind === 'letter' && token.letter) {
          if (hasLetterMap) {
            resolved = letterToFilteredMap!.has(token.letter) ? letterToFilteredMap!.get(token.letter)! : -1;
            if (resolved === -1 && token.remainder) {
              resolved = matchAnswerTextAgainstOptions(token.remainder, options);
            }
          } else if (options.length === 0 || token.rawIndex < options.length) {
            resolved = token.rawIndex;
          }
        } else if (token.kind === 'digit') {
          let rawIdx = token.rawIndex;
          if (!token.isOneBased && str === '4' && options.length === 4 && !hasOrigMap) {
            rawIdx = 3;
          }
          if (hasOrigMap) {
            resolved = origToFilteredMap!.has(rawIdx) ? origToFilteredMap!.get(rawIdx)! : -1;
          } else if (rawIdx >= 0 && (options.length === 0 || rawIdx < options.length)) {
            resolved = rawIdx;
          }
        }
      } else {
        resolved = matchAnswerTextAgainstOptions(str, options);
      }
    }

    if (resolved >= 0 && (options.length === 0 || resolved < options.length) && !result.includes(resolved)) {
      result.push(resolved);
    }
  }
  return result;
}

/**
 * Distribuye aleatoriamente las opciones reales de respuesta para que cada posición (0..N-1)
 * tenga exactamente probabilidad uniforme 1/N de albergar la respuesta correcta, sin inyectar relleno.
 */
export function shuffleOptionsWithEqualProbability(
  options: string[],
  rawCorrectIndex: number
): { options: string[]; correctIndex: number } {
  if (!options || options.length <= 1) {
    return { options: options || [], correctIndex: rawCorrectIndex < 0 ? -1 : 0 };
  }
  if (rawCorrectIndex < 0 || rawCorrectIndex >= options.length) {
    return { options: [...options], correctIndex: -1 };
  }
  const cleanOptions = options.map(o => String(o ?? ''));
  const n = cleanOptions.length;
  const correctText = cleanOptions[rawCorrectIndex];
  const distractors = cleanOptions.filter((_, idx) => idx !== rawCorrectIndex);

  // Mezclar distractores reales con Fisher-Yates
  for (let i = distractors.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [distractors[i], distractors[j]] = [distractors[j], distractors[i]];
  }

  // Asignar slot con distribución uniforme exacta (1/N cada posición real)
  const targetSlot = Math.floor(Math.random() * n);
  const shuffled: string[] = new Array(n);
  shuffled[targetSlot] = correctText;

  let dIdx = 0;
  for (let slot = 0; slot < n; slot++) {
    if (slot !== targetSlot) {
      shuffled[slot] = distractors[dIdx++];
    }
  }

  return { options: shuffled, correctIndex: targetSlot };
}

/**
 * Detecta y elimina cualquier lista residual de opciones (ej. A) ..., B) ..., C) ..., D) ...)
 * que haya sido concatenada al final del enunciado de la pregunta por el modelo o la fuente,
 * garantizando que el tallo de la pregunta no contenga duplicación con las opciones interactivas.
 */
export function stripEmbeddedOptionsFromStem(stem: string): string {
  if (!stem) return '';
  const optStartPattern = /(?:(?:\r?\n)+|(?<=[?.!])\s+)(?:\*\*)?(?:\([Aa1]\)|\[[Aa1]\]|[Aa1][\).:\-])(?:\*\*)?\s+/;
  const optMatch = stem.search(optStartPattern);
  if (optMatch !== -1) {
    const candidateTail = stem.slice(optMatch);
    const hasSecondOption = /(?:(?:\r?\n)+|\s+)(?:\*\*)?(?:\([Bb2]\)|\[[Bb2]\]|[Bb2][\).:\-])(?:\*\*)?\s+/.test(candidateTail);
    if (hasSecondOption) {
      return stem.slice(0, optMatch).trim();
    }
  }
  return stem.trim();
}

/** Normaliza contexto y pregunta preservando íntegramente cualquier caso clínico o supuesto fáctico */
function combineCaseContextAndQuestion(contexto: string, pregunta: string, _isCase?: boolean): string {
  const cleanQ = stripEmbeddedOptionsFromStem((pregunta || '').trim());
  const cleanCtx = stripEmbeddedOptionsFromStem((contexto || '').trim());
  if (!cleanCtx) return cleanQ;
  if (!cleanQ) return cleanCtx;
  if (cleanQ.toLowerCase().includes(cleanCtx.toLowerCase().slice(0, 25))) {
    return cleanQ;
  }
  const ctxWithoutTrailingQ = cleanCtx.replace(/\s*¿[^¿?]{8,}\?\s*$/g, '').trim();
  if (!ctxWithoutTrailingQ || cleanQ.toLowerCase().includes(ctxWithoutTrailingQ.toLowerCase().slice(0, 25))) {
    return cleanQ;
  }
  return `${ctxWithoutTrailingQ}\n\n${cleanQ}`;
}

/**
 * Normaliza y preserva el enunciado completo de la pregunta pedagógica.
 * Mantiene intacto cualquier caso clínico, supuesto de hecho o contexto descriptivo preliminar
 * junto con la pregunta interrogativa, sin recortes arbitrarios ni truncamiento de palabras,
 * y elimina cualquier bloque residual de opciones incrustadas.
 */
export function enforceQuestionLengthLimit(questionText: string, _isCaseExplicit?: boolean): string {
  if (!questionText) return '';
  let clean = stripEmbeddedOptionsFromStem(questionText.trim());
  if (!clean) return '';

  // Asegurar que si la pregunta contiene un enunciado interrogativo final, cierre adecuadamente
  if (clean.includes('¿') && !clean.endsWith('?') && !clean.endsWith('.')) {
    return `${clean}?`;
  }
  return clean;
}

export interface DocumentSection {
  index: number;
  total: number;
  title: string;
  chunks: DocumentChunk[];
  text: string;
  keywords: string[];
  startPage?: number;
  endPage?: number;
}

/**
 * Extrae los términos conceptuales más frecuentes y sustantivos de una sección de texto,
 * descartando stopwords y palabras genéricas, para usarlos como anclas temáticas.
 */
export function extractSectionKeywords(text: string, count: number = 6): string[] {
  const tokenSet = extractCleanTokens(text);
  const words = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length >= 4 && tokenSet.has(w));

  const freq: Record<string, number> = {};
  for (const w of words) {
    freq[w] = (freq[w] || 0) + 1;
  }

  return Object.entries(freq)
    .sort((a, b) => b[1] - a[1])
    .slice(0, count)
    .map(([w]) => w);
}

export interface SectionCoverageSelection {
  section: DocumentSection;
  uncoveredChunks: DocumentChunk[];
  prioritizedChunks: DocumentChunk[];
  prioritizedText: string;
  coveredCountInLevel: number;
  coveredCountTotal: number;
}

function formatChunksWithinBudget(
  secChunks: DocumentChunk[],
  maxChars: number = 9000,
  priorityChunkIds?: Set<string>
): string {
  const cleanedChunks = secChunks
    .map(c => ({ ...c, text: stripNonAcademicSlideNoise(c.text) }))
    .filter(c => c.text.replace(/[^a-zA-Z0-9áéíóúüñÁÉÍÓÚÜÑ]/g, '').length >= 25);
  const workingChunks = cleanedChunks.length > 0 ? cleanedChunks : secChunks;
  if (workingChunks.length === 0) return '';

  const formatChunk = (c: DocumentChunk, clipLen?: number): string => {
    const tag = priorityChunkIds?.has(c.id)
      ? `[FRAGMENTO PRIORITARIO SIN EVALUAR | ID: ${c.id} | ${c.heading || 'Sección'} | Pág/Diapositiva: ${c.pageOrSlide || 1}]`
      : `[FRAGMENTO ID: ${c.id} | ${c.heading || 'Sección'} | Pág/Diapositiva: ${c.pageOrSlide || 1}]`;
    let body = c.text;
    if (clipLen && c.text.length > clipLen) {
      const headBudget = Math.floor(clipLen * 0.65);
      const tailBudget = Math.max(0, clipLen - headBudget - 7);
      const trimHeadClean = (str: string, max: number): string => {
        const raw = str.slice(0, max);
        const sentBreak = Math.max(raw.lastIndexOf('. '), raw.lastIndexOf('\n'), raw.lastIndexOf('; '));
        if (sentBreak >= Math.floor(max * 0.55)) return raw.slice(0, sentBreak + 1).trim();
        const wordBreak = raw.lastIndexOf(' ');
        return wordBreak >= Math.floor(max * 0.7) ? raw.slice(0, wordBreak).trim() : raw.trim();
      };
      const trimTailClean = (str: string, max: number): string => {
        const raw = str.slice(-max);
        const sentBreak = raw.search(/(?:[.!?\n])\s+/);
        if (sentBreak >= 0 && sentBreak <= Math.floor(max * 0.4)) return raw.slice(sentBreak + 1).trim();
        const wordBreak = raw.indexOf(' ');
        return wordBreak >= 0 && wordBreak <= Math.floor(max * 0.25) ? raw.slice(wordBreak + 1).trim() : raw.trim();
      };
      const head = trimHeadClean(c.text, headBudget);
      const tail = tailBudget > 80 ? trimTailClean(c.text, tailBudget) : '';
      body = tail.length >= 40 ? `${head}\n...\n${tail}` : `${trimHeadClean(c.text, clipLen)}...`;
    }
    return `${tag}\n${body}`;
  };

  const fullJoined = workingChunks.map(c => formatChunk(c)).join('\n\n---\n\n');
  if (fullJoined.length <= maxChars) return fullJoined;

  // Muestreo estratificado uniforme del inicio, centro y cierre de la sección escalado al presupuesto TPM
  const maxSlots = Math.min(workingChunks.length, Math.max(4, Math.floor(maxChars / 650)));
  const chosenIndices = new Set<number>();
  if (priorityChunkIds && priorityChunkIds.size > 0) {
    workingChunks.forEach((c, idx) => {
      if (priorityChunkIds.has(c.id) && chosenIndices.size < Math.ceil(maxSlots * 0.7)) {
        chosenIndices.add(idx);
      }
    });
  }
  const step = workingChunks.length > 1 ? (workingChunks.length - 1) / Math.max(1, maxSlots - 1) : 1;
  for (let i = 0; i < maxSlots && chosenIndices.size < maxSlots; i++) {
    const idx = Math.min(workingChunks.length - 1, Math.round(i * step));
    chosenIndices.add(idx);
  }
  const sampled = Array.from(chosenIndices)
    .sort((a, b) => a - b)
    .map(i => workingChunks[i]);
  const perChunkBudget = Math.max(240, Math.floor(maxChars / Math.max(1, sampled.length)) - 115);
  return sampled.map(c => formatChunk(c, perChunkBudget)).join('\n\n---\n\n').slice(0, maxChars);
}

function sampleParagraphsWithinBudget(paragraphs: string[], maxChars: number = 9000): string {
  const full = paragraphs.join('\n\n');
  if (full.length <= maxChars || paragraphs.length <= 2) {
    return full.slice(0, maxChars);
  }
  const maxSlots = Math.min(paragraphs.length, Math.max(4, Math.floor(maxChars / 650)));
  const step = (paragraphs.length - 1) / Math.max(1, maxSlots - 1);
  const chosen = new Set<number>();
  for (let i = 0; i < maxSlots; i++) {
    chosen.add(Math.min(paragraphs.length - 1, Math.round(i * step)));
  }
  const sampled = Array.from(chosen)
    .sort((a, b) => a - b)
    .map(i => paragraphs[i]);
  const perParaBudget = Math.max(240, Math.floor(maxChars / Math.max(1, sampled.length)) - 16);
  return sampled
    .map(p => (p.length > perParaBudget ? `${p.slice(0, perParaBudget)}...` : p))
    .join('\n\n')
    .slice(0, maxChars);
}

export const ANTI_METADATA_TRIVIA_DIRECTIVE =
  'PROHIBICIÓN ABSOLUTA DE METADATOS, AUTORES Y CÓDIGOS INTERNOS: NUNCA generes preguntas, flashcards, secciones ni ejemplos sobre portadas, carátulas, docentes, profesores, autores, coautores, editores, traductores, compiladores, tutores, afiliaciones institucionales, editoriales, fechas/lugares de publicación, número de créditos, códigos de asignatura, facultades, universidades, carreras, semestres, períodos académicos, ISBN/ISSN/DOI, tabla de contenido, índices, bibliografía, referencias, citas bibliográficas, integrantes ni agradecimientos ("Gracias"). Queda TERMINANTEMENTE PROHIBIDO escribir códigos internos (como "chk-..."), "fragmento", "fragmento ID", "fragmento de la página", "bloque", "página X", "diapositiva X" o gráficos/figuras no adjuntos, ni preguntar si un fragmento o página contiene información sobre un tema. Si un bloque solo contiene datos de autores, portada, editorial o bibliografía, OMÍTELO y enfócate exclusivamente en el contenido conceptual y disciplinar.';

const BOILERPLATE_HEADING_REGEX =
  /^(?:muchas\s+gracias|gracias(?:\s+por\s+su\s+atenci[oó]n)?|bibliograf[ií]a|referencias(?:\s+bibliogr[aá]ficas)?|fuentes(?:\s+consultadas)?|webgraf[ií]a|[ií]ndice(?:\s+general|\s+de\s+contenidos?)?|tabla\s+de\s+contenido|portada|car[aá]tula|contraportada|informaci[oó]n\s+bibliogr[aá]fic[ao]|informaci[oó]n\s+del\s+curso|datos\s+(?:generales|informativos|del\s+curso|bibliogr[aá]ficos)|ficha\s+t[eé]cnica|s[ií]labo|syllabus|cr[eé]ditos|agradecimientos?|autores?|coautores?|colaboradores?|derechos\s+de\s+autor|pr[oó]logo\s+editorial|prefacio\s+editorial|preguntas\s*\??|dudas\s*(?:o|y)\s*preguntas\s*\??)$/i;

const BOILERPLATE_BODY_REGEX =
  /^(?:muchas\s+gracias|gracias(?:\s+por\s+su\s+atenci[oó]n)?|fin(?:\s+de\s+la\s+presentaci[oó]n)?|¿?\s*(?:dudas|preguntas|comentarios)\s*\??|bibliograf[ií]a|referencias\s+bibliogr[aá]ficas)[.!\s]*$/i;

const ADMIN_SYLLABUS_MARKERS = [
  /\buniversidad\b/i,
  /\bfacultad\b/i,
  /\bcarrera\b/i,
  /\basignatura\b/i,
  /\bdocente\b/i,
  /\bprofesor(?:a)?\b/i,
  /\bcatedratic[oa]\b/i,
  /\btutor(?:a)?\b/i,
  /\bcompilador(?:a)?\b/i,
  /\b(?:autores?|coautores?|colaboradores?|editores?|coordinadores?|traductores?|revisores?\s+tecnicos?)\b/i,
  /\bcreditos\b/i,
  /\bsemestre\b/i,
  /\bperiodo\s+academico\b/i,
  /\bmodalidad\b/i,
  /\bsilabo\b/i,
  /\bsyllabus\b/i,
  /\bcompendio\b/i,
  /\bguia\s+didactica\b/i,
  /\bcarga\s+horaria\b/i,
  /\bisbn\b|\bissn\b|\bdoi\b/i,
  /\beditorial\b/i,
  /\bderechos\s+de\s+autor\b|\bcopyright\b/i,
  /\btodos\s+los\s+derechos\s+reservados\b|\bprohibida\s+la\s+reproduccion\b/i,
  /\b(?:departamento\s+de|servicio\s+de|hospital\s+universitario|escuela\s+de\s+medicina)\b/i,
  /\bimpreso\s+en\b|\bprimera\s+edicion\b|\b\d+[ªa°o]?\s+edicion\b/i,
  /\btabla\s+de\s+contenido\b/i,
  /\b(?:ab\.|abg\.|mg\.|mgs\.|msc\.|phd|m\.d\.|dr\.|dra\.|ing\.|lic\.)\b/i,
];

/**
 * Elimina marcadores heredados de diapositivas visuales sin OCR y bloques de relleno
 * (p. ej. "[Diapositiva con esquema/gráfico visual]", "Diapositiva 24: GRACIAS") antes de enviar texto a la IA.
 */
export function stripNonAcademicSlideNoise(text: string): string {
  if (typeof text !== 'string' || !text.trim()) return '';
  return text
    .replace(/\[Diapositiva\s+con\s+esquema\/gr[aá]fico\s+visual\]/gi, '')
    .replace(
      /(?:^|\n)\s*##\s*Diapositiva\s+\d+\s*:?\s*(?:Diapositiva\s+\d+|(?:muchas\s+)?gracias(?:\s+por\s+su\s+atenci[oó]n)?|fin|¿?\s*(?:dudas|preguntas)\s*\??)?\s*(?:\n\s*(?:Diapositiva\s+\d+|(?:muchas\s+)?gracias(?:\s+por\s+su\s+atenci[oó]n)?|fin|¿?\s*(?:dudas|preguntas)\s*\??)\s*)*(?=\n##|\n\n|$)/gi,
      '\n'
    )
    .replace(
      /(?:^|\n)\s*##\s*Diapositiva\s+\d+\s*:?\s*[^\n]*\n+\s*(?=(?:^|\n)\s*##|\s*$)/gim,
      '\n'
    )
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function isNonAcademicBoilerplateChunk(chunk: DocumentChunk): boolean {
  const normHeading = (chunk.heading || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const rawBody = stripNonAcademicSlideNoise(chunk.text || '');
  const strippedNormBody = rawBody
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/##\s*diapositiva\s+\d+:?/gi, ' ')
    .replace(/\[(?:pagina|diapositiva)\s+\d+\]/gi, ' ')
    .replace(/\[diapositiva\s+con\s+esquema\/grafico\s+visual\]/gi, ' ')
    .replace(/\bdiapositiva\s+\d+:?/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const alphaLen = strippedNormBody.replace(/[^a-z0-9]/g, '').length;
  const hasCompactMathFormula =
    /(?:\$[^$]{3,}\$|\\(?:frac|dfrac|tfrac|int|iint|iiint|oint|sum|prod|lim|partial|nabla|sqrt|vec|mathbf|mathbb|mathcal)\b|[∫∬∮∑∏√∀∃⇒⇔≈≠≤≥∈∉⊂⊆])/.test(
      rawBody
    ) && (rawBody.includes('=') || /\\(?:int|iint|oint|sum|lim|frac|nabla|partial)\b/.test(rawBody));

  if (normHeading && BOILERPLATE_HEADING_REGEX.test(normHeading)) return true;
  if (alphaLen < 45 && !(hasCompactMathFormula && alphaLen >= 10)) return true;
  if (BOILERPLATE_BODY_REGEX.test(strippedNormBody)) return true;
  if (/^(?:bibliografia|referencias(?:\s+bibliograficas)?|webgrafia|tabla\s+de\s+contenido|indice(?:\s+general)?|autores|colaboradores|creditos|derechos\s+de\s+autor)\b/i.test(strippedNormBody)) {
    return true;
  }

  // Densidad de metadatos de portada / autores / editorial / sílabo / ficha administrativa de curso
  let adminMarkerHits = 0;
  for (const rx of ADMIN_SYLLABUS_MARKERS) {
    if (rx.test(strippedNormBody)) adminMarkerHits++;
  }
  const isEarlyOrLate = typeof chunk.chunkIndex === 'number' && chunk.chunkIndex <= 2;
  if (adminMarkerHits >= 4) return true;
  if (isEarlyOrLate && adminMarkerHits >= 3) return true;

  // Lista de autores/colaboradores con títulos académicos o editorial breve
  const bodyWords = strippedNormBody.split(/\s+/).filter(Boolean).length;
  const authorTitleLineMatches = rawBody
    .split(/\n+/)
    .filter(line => /\b(?:dr\.|dra\.|m\.?d\.?|ph\.?d\.?|prof\.?|ab\.?|abg\.?|ing\.?|mg\.?|mgs\.?|msc\.)\b/i.test(line))
    .length;
  if (authorTitleLineMatches >= 3 && bodyWords < 160) return true;

  const etAlCount = (strippedNormBody.match(/\bet\s+al\b/g) || []).length;
  const yearCitationCount = (rawBody.match(/\(\s*(?:19|20)\d{2}\s*\)/g) || []).length;
  const urlCount = (rawBody.match(/https?:\/\/|doi\.org|www\./gi) || []).length;
  if ((etAlCount + yearCitationCount) >= 3 && bodyWords < 120) return true;
  if (yearCitationCount >= 4 && urlCount >= 1) return true;

  return false;
}

/**
 * Particiona el documento de forma dinámica y secuencial (de 3 hasta 12 secciones según su extensión)
 * para garantizar un análisis integral por partes y cobertura completa de todo el documento sin concentrarse solo en el inicio.
 */
export function partitionDocumentIntoSections(
  chunks?: DocumentChunk[],
  rawText: string = '',
  desiredSections?: number
): DocumentSection[] {
  const normalizeHeadingKey = (raw?: string): string =>
    (raw || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  const cleanHeadingCandidate = (raw?: string): string => cleanSectionTitleLabel(raw);

  const usedSectionTitles = new Set<string>();
  const ensureUniqueSectionTitle = (
    candidateTitle: string,
    distinctiveKws: string[],
    idx: number
  ): string => {
    const cleanCandidate = cleanHeadingCandidate(candidateTitle).slice(0, 56);
    const candKey = normalizeHeadingKey(cleanCandidate);
    if (
      cleanCandidate.length >= 4 &&
      candKey &&
      !isNoisyOrGenericSectionTitle(cleanCandidate) &&
      !usedSectionTitles.has(candKey)
    ) {
      usedSectionTitles.add(candKey);
      return cleanCandidate;
    }
    const unusedKws = distinctiveKws.filter(k => !usedSectionTitles.has(normalizeHeadingKey(k)));
    const kwPool = unusedKws.length > 0 ? unusedKws : distinctiveKws;
    if (kwPool.length > 0) {
      const kwTitle = kwPool
        .slice(0, 3)
        .map(k => k.charAt(0).toUpperCase() + k.slice(1))
        .join(', ')
        .slice(0, 52);
      const kwKey = normalizeHeadingKey(kwTitle);
      if (kwKey && !usedSectionTitles.has(kwKey)) {
        usedSectionTitles.add(kwKey);
        return kwTitle;
      }
    }
    const safeCandidate = !isNoisyOrGenericSectionTitle(cleanCandidate) ? cleanCandidate : '';
    const base = safeCandidate || `Bloque ${idx + 1}`;
    const numbered = `${base.slice(0, 42)} (${idx + 1})`;
    usedSectionTitles.add(normalizeHeadingKey(numbered));
    return numbered;
  };

  if (chunks && chunks.length > 0) {
    const academicChunks = chunks.filter(c => !isNonAcademicBoilerplateChunk(c));
    const effectiveChunks = academicChunks.length > 0 ? academicChunks : chunks;
    const totalChunks = effectiveChunks.length;
    const autoTarget = Math.min(12, Math.max(3, Math.ceil(totalChunks / 4)));
    const sectionCount =
      typeof desiredSections === 'number'
        ? Math.min(12, Math.max(3, Math.min(totalChunks, desiredSections)))
        : Math.min(totalChunks, autoTarget);

    // Detectar encabezados globales repetidos (ej. título del PDF "HUMERO" en todas las diapositivas)
    const headingChunkFreq = new Map<string, number>();
    for (const c of effectiveChunks) {
      const hKey = normalizeHeadingKey(c.heading);
      if (hKey) headingChunkFreq.set(hKey, (headingChunkFreq.get(hKey) || 0) + 1);
    }
    const globalHeaderKeys = new Set<string>();
    const globalHeaderWords = new Set<string>();
    const globalThreshold = Math.max(2, Math.ceil(totalChunks * 0.4));
    for (const [hKey, freq] of headingChunkFreq.entries()) {
      if (freq >= globalThreshold) {
        globalHeaderKeys.add(hKey);
        for (const w of hKey.split(' ')) {
          if (w.length >= 3) globalHeaderWords.add(w);
        }
      }
    }

    const sections: DocumentSection[] = [];
    const chunkSize = Math.ceil(totalChunks / Math.max(1, sectionCount));

    for (let i = 0; i < sectionCount; i++) {
      const startIdx = i * chunkSize;
      const endIdx = Math.min(totalChunks, (i + 1) * chunkSize);
      const secChunks = effectiveChunks.slice(startIdx, endIdx);
      if (secChunks.length === 0) continue;

      const secFullText = secChunks.map(c => c.text).join(' ');
      const rawSecKeywords = extractSectionKeywords(secFullText, 10);
      const distinctiveKws = rawSecKeywords.filter(k => {
        const normK = normalizeHeadingKey(k);
        return normK.length >= 3 && !globalHeaderWords.has(normK);
      });
      const secKeywords = (distinctiveKws.length >= 2 ? distinctiveKws : rawSecKeywords).slice(0, 6);

      const genericSectionWords = new Set(['contenido', 'indice', 'bibliografia', 'referencias', 'objetivos', 'introduccion', 'resumen']);
      const headings = secChunks
        .map(c => cleanHeadingCandidate(c.heading))
        .filter(h => {
          const hKey = normalizeHeadingKey(h);
          return (
            hKey.length >= 3 &&
            !genericSectionWords.has(hKey) &&
            !globalHeaderKeys.has(hKey) &&
            !isNoisyOrGenericSectionTitle(h)
          );
        });
      const uniqueHeadings = Array.from(new Set(headings));
      let rawTitle = uniqueHeadings[0] || '';
      if (!rawTitle) {
        const lineCandidates = secChunks
          .flatMap(c => (c.text || '').split(/\n+/))
          .map(l => cleanHeadingCandidate(l))
          .filter(l => {
            const k = normalizeHeadingKey(l);
            return (
              l.length >= 5 &&
              l.length <= 58 &&
              !/[.?!:]$/.test(l) &&
              !globalHeaderKeys.has(k) &&
              !usedSectionTitles.has(k) &&
              !isNoisyOrGenericSectionTitle(l)
            );
          });
        if (lineCandidates.length > 0) {
          rawTitle = lineCandidates[0];
        } else if (distinctiveKws.length > 0) {
          rawTitle = distinctiveKws.slice(0, 3).map(k => k.charAt(0).toUpperCase() + k.slice(1)).join(', ');
        } else if (i === 0) {
          rawTitle = 'Fundamentos e Introducción';
        } else if (i === sectionCount - 1) {
          rawTitle = 'Aplicaciones y Cierre';
        } else if (i === 1) {
          rawTitle = 'Mecanismos y Estructuras';
        } else if (i === 2) {
          rawTitle = 'Criterios y Evaluación';
        } else {
          rawTitle = `Desarrollo Temático ${i + 1}`;
        }
      }

      const title = ensureUniqueSectionTitle(rawTitle, distinctiveKws, i);
      const startPage = secChunks[0]?.pageOrSlide;
      const endPage = secChunks[secChunks.length - 1]?.pageOrSlide;
      const text = formatChunksWithinBudget(secChunks, 9000);

      sections.push({
        index: i + 1,
        total: sectionCount,
        title,
        chunks: secChunks,
        text,
        keywords: secKeywords,
        startPage,
        endPage,
      });
    }
    return sections;
  }

  // Fallback si no hay chunks estructurados: partición proporcional del texto plano limpio
  const clean = stripNonAcademicSlideNoise(rawText);
  const rawParagraphs = clean.split(/\n\s*\n/).filter(p => p.trim().length > 30);
  const academicParagraphs = rawParagraphs.filter(
    p => !isNonAcademicBoilerplateChunk({ id: 'para', chunkIndex: 0, text: p, heading: '', tokenCount: 0, pageOrSlide: 1 })
  );
  const paragraphs = academicParagraphs.length > 0 ? academicParagraphs : rawParagraphs;
  const autoParaSections = Math.min(10, Math.max(3, Math.ceil(paragraphs.length / 5)));
  const sectionCount =
    typeof desiredSections === 'number'
      ? Math.min(10, Math.max(3, Math.min(Math.max(3, paragraphs.length), desiredSections)))
      : autoParaSections;
  const pPerSection = Math.ceil(paragraphs.length / Math.max(1, sectionCount));
  const sections: DocumentSection[] = [];

  for (let i = 0; i < sectionCount; i++) {
    const startIdx = i * pPerSection;
    const endIdx = Math.min(paragraphs.length, (i + 1) * pPerSection);
    const secParas = paragraphs.slice(startIdx, endIdx);
    if (secParas.length === 0) continue;

    const secFullText = secParas.join(' ');
    const secKeywords = extractSectionKeywords(secFullText, 6);

    const firstLine = secParas[0].split('\n')[0].replace(/^#+\s*/, '').trim();
    let title = firstLine.slice(0, 60);
    if (!title || title.length < 5) {
      if (secKeywords.length > 0) {
        title = `Parte ${i + 1}: ${secKeywords.slice(0, 3).map(k => k.charAt(0).toUpperCase() + k.slice(1)).join(', ')}`;
      } else if (i === 0) {
        title = 'Fundamentos y Conceptos Iniciales';
      } else if (i === sectionCount - 1) {
        title = 'Casos Prácticos y Recomendaciones Finales';
      } else {
        title = `Parte ${i + 1}: Desarrollo Temático y Mecanismos`;
      }
    }

    sections.push({
      index: i + 1,
      total: sectionCount,
      title,
      chunks: [],
      text: sampleParagraphsWithinBudget(secParas, 9000),
      keywords: secKeywords,
    });
  }

  return sections.length > 0 ? sections : [{
    index: 1,
    total: 1,
    title: 'Contenido General del Documento',
    chunks: [],
    text: clean.slice(0, 12000),
    keywords: extractSectionKeywords(clean, 6),
  }];
}

/**
 * Agrupa uniformemente todas las secciones en un máximo de `maxBatches` macro-bloques para la generación inicial,
 * protegiendo cuotas TPM/RPM sin omitir ninguna sección, chunk ni dato de inicio a fin del documento.
 */
export function mergeSectionsForInitialBatch(
  sections: DocumentSection[],
  maxBatches: number = 6
): DocumentSection[] {
  if (!sections || sections.length <= maxBatches) {
    return sections;
  }

  const targetCount = Math.max(1, maxBatches);
  const merged: DocumentSection[] = [];

  for (let i = 0; i < targetCount; i++) {
    const startIdx = Math.floor((i * sections.length) / targetCount);
    const endIdx = Math.floor(((i + 1) * sections.length) / targetCount);
    const group = sections.slice(startIdx, endIdx);
    if (group.length === 0) continue;

    const combinedChunks = group.flatMap(s => s.chunks);
    const combinedKeywords = Array.from(new Set(group.flatMap(s => s.keywords))).slice(0, 8);
    const uniqueTitles = Array.from(new Set(group.map(s => s.title).filter(Boolean)));
    const combinedTitle =
      uniqueTitles.length <= 2
        ? uniqueTitles.join(' + ')
        : `${uniqueTitles[0]} → ${uniqueTitles[uniqueTitles.length - 1]}`;

    const startPage = group.find(s => typeof s.startPage === 'number')?.startPage;
    const endPage = [...group].reverse().find(s => typeof s.endPage === 'number')?.endPage;

    const combinedText =
      combinedChunks.length > 0
        ? formatChunksWithinBudget(combinedChunks, 9000)
        : sampleParagraphsWithinBudget(group.map(s => s.text).filter(Boolean), 9000);

    merged.push({
      index: i + 1,
      total: targetCount,
      title: combinedTitle.slice(0, 120),
      chunks: combinedChunks,
      text: combinedText,
      keywords: combinedKeywords,
      startPage,
      endPage,
    });
  }

  return merged;
}

export interface QuestionSlotAssignment {
  slotNumber: number;
  chunk: DocumentChunk;
  difficulty: 'easy' | 'medium' | 'hard';
}

export interface PerQuestionChunkPlan {
  slots: QuestionSlotAssignment[];
  compactSourceText: string;
  promptDirective: string;
  selectedChunks: DocumentChunk[];
}

/**
 * Calcula un orden estratificado de índices de sección para cubrir Inicio, Centro y Final primero,
 * resistiendo cortes parciales por límites TPM/RPM y evitando recorrer el documento linealmente.
 */
export function computeSpreadSectionOrder(count: number): number[] {
  if (count <= 0) return [];
  if (count === 1) return [0];
  if (count === 2) return [0, 1];

  const anchors = [0, Math.floor(count / 2), count - 1];
  const seen = new Set<number>();
  const order: number[] = [];

  for (const idx of anchors) {
    if (!seen.has(idx)) {
      seen.add(idx);
      order.push(idx);
    }
  }

  const remaining: number[] = [];
  for (let i = 0; i < count; i++) {
    if (!seen.has(i)) remaining.push(i);
  }

  let left = 0;
  let right = remaining.length - 1;
  let pickLeft = true;
  while (left <= right) {
    if (pickLeft) {
      order.push(remaining[left++]);
    } else {
      order.push(remaining[right--]);
    }
    pickLeft = !pickLeft;
  }

  return order;
}

/**
 * Construye una asignación 1-a-1 de fragmentos distintos y dificultades balanceadas
 * para un lote de preguntas, manteniendo el texto compacto para proteger cuota TPM.
 */
/**
 * Recorta una ventana limpia de un fragmento respetando límites de oración/palabra,
 * números completos (no parte "1500 mg" en "500 mg"), negaciones previas ("NO", "sin", "excepto")
 * y delimitadores matemáticos balanceados (`$...$`, `$$...$$`, `\(...\)`, `\[...\]`).
 */
export function sliceChunkWindowCleanly(
  body: string,
  targetStart: number,
  winLen: number
): string {
  const source = String(body || '');
  const safeWinLen = Math.max(40, Math.floor(winLen));
  if (source.length <= safeWinLen) return source;

  const mathSpans = splitTextAndMathSegments(source)
    .filter(seg => seg.type === 'math')
    .map(seg => ({ start: seg.start, end: seg.end }));

  const findEnclosingMath = (pos: number) =>
    mathSpans.find(sp => pos > sp.start && pos < sp.end) || null;
  const isInsideMath = (pos: number): boolean => findEnclosingMath(pos) !== null;

  const rawStart = Math.max(0, Math.min(source.length - safeWinLen, Math.floor(targetStart)));
  let start = rawStart;

  if (start > 0) {
    const searchLo = Math.max(0, rawStart - 160);
    const searchHi = Math.min(Math.max(0, source.length - 80), rawStart + 120);
    const region = source.slice(searchLo, searchHi);
    const boundaryRe = /[.!?;\n]\s+/g;
    let bestBoundary: number | null = null;
    let bestDist = Infinity;
    let match: RegExpExecArray | null;
    while ((match = boundaryRe.exec(region)) !== null) {
      const bEnd = searchLo + match.index + match[0].length;
      if (isInsideMath(bEnd)) continue;
      if (bEnd >= source.length) continue;
      const dist = Math.abs(bEnd - rawStart);
      if (dist < bestDist) {
        bestDist = dist;
        bestBoundary = bEnd;
      }
    }

    if (bestBoundary !== null) {
      start = bestBoundary;
    } else {
      const mathStart = findEnclosingMath(start);
      if (mathStart) {
        start = mathStart.start;
      }
      // Retroceder hasta límite de espacio para no cortar palabras ni números ("1500" -> "500")
      while (start > 0 && !/\s/.test(source[start - 1])) {
        start--;
      }
    }

    // Guardia de negación: nunca dejar fuera una negación inmediatamente anterior al inicio de la ventana
    const negPrefixWindow = source.slice(Math.max(0, start - 26), start);
    const negMatch = negPrefixWindow.match(
      /\b(?:no|nunca|jam[aá]s|sin|excepto|salvo|ni|tampoco|carece\s+de|ausencia\s+de)\s+$/i
    );
    if (negMatch && negMatch.index !== undefined) {
      start = Math.max(0, Math.max(0, start - 26) + negMatch.index);
      while (start > 0 && !/\s/.test(source[start - 1])) {
        start--;
      }
    }

    while (start < source.length && /\s/.test(source[start])) {
      start++;
    }
  }

  const leadEllipsis = start > 0 ? '...' : '';
  const maxInnerLen = Math.max(60, safeWinLen - leadEllipsis.length - 3);
  let end = Math.min(source.length, start + maxInnerLen);

  if (end < source.length) {
    const mathEnd = findEnclosingMath(end);
    if (mathEnd) {
      if (mathEnd.end - start <= safeWinLen) {
        end = mathEnd.end;
      } else if (mathEnd.start > start + 24) {
        end = mathEnd.start;
      } else {
        // Evitar colapso `end = start` ("......") cuando un bloque matemático largo comienza en `start`
        end = Math.min(source.length, Math.max(mathEnd.end, start + safeWinLen));
      }
    }

    const snapFloor = start + Math.floor(maxInnerLen * 0.65);
    const endSearchLo = Math.max(snapFloor, end - 110);
    if (endSearchLo < end) {
      const endRegion = source.slice(endSearchLo, end);
      let snappedSent: number | null = null;
      const sentEndRe = /[.!?;\n]/g;
      let em: RegExpExecArray | null;
      while ((em = sentEndRe.exec(endRegion)) !== null) {
        const candidate = endSearchLo + em.index + 1;
        if (!isInsideMath(candidate) && candidate >= snapFloor) {
          snappedSent = candidate;
        }
      }
      if (snappedSent !== null) {
        end = snappedSent;
      }
    }

    if (end < source.length && !/\s/.test(source[end]) && end > start + 60) {
      const prevSpace = source.lastIndexOf(' ', end);
      if (prevSpace > start + 40 && !isInsideMath(prevSpace)) {
        end = prevSpace;
      }
    }
  }

  let inner = source.slice(start, end).trim();

  // Garantía dura final: nunca dejar un delimitador '$' LaTeX real sin pareja (ignorando montos monetarios como "$250")
  const hasRealLatexDelimiter = (s: string) => {
    const cleaned = s.replace(/(?<!\\)\$\s?\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{1,2})?(?=\s|$|[,.;:!?)\]])/g, '');
    return (cleaned.match(/(?<!\\)\$/g) || []).length % 2 !== 0;
  };
  if (hasRealLatexDelimiter(inner)) {
    const lastDollar = inner.search(/(?<!\\)\$(?!.*(?<!\\)\$)/);
    if (lastDollar > 20 && !/^\$\s?\d/.test(inner.slice(lastDollar))) {
      inner = inner.slice(0, lastDollar).trim();
    } else if (lastDollar >= 0 && !/^\$\s?\d/.test(inner.slice(lastDollar))) {
      inner = inner.replace(/(?<!\\)\$/, '').trim();
    }
  }

  const trailEllipsis = end < source.length ? '...' : '';
  const maxAllowed = safeWinLen + 6;
  if (leadEllipsis.length + inner.length + trailEllipsis.length > maxAllowed) {
    const budget = Math.max(20, maxAllowed - leadEllipsis.length - trailEllipsis.length);
    inner = inner.slice(0, budget);
    const sp = inner.lastIndexOf(' ');
    if (sp > Math.floor(budget * 0.6)) {
      inner = inner.slice(0, sp);
    }
    inner = inner.trim();
    if (hasRealLatexDelimiter(inner)) {
      const lastDollar = inner.search(/(?<!\\)\$(?!.*(?<!\\)\$)/);
      if (lastDollar >= 0 && !/^\$\s?\d/.test(inner.slice(lastDollar))) {
        inner = inner.slice(0, lastDollar).trim();
      }
    }
  }

  return `${leadEllipsis}${inner}${trailEllipsis}`;
}

export function buildPerQuestionChunkPlan(
  sectionChunks: DocumentChunk[],
  desiredCount: number,
  coveredChunkIds: Set<string> = new Set(),
  difficultySchedule: Array<'easy' | 'medium' | 'hard'> = ['easy', 'medium', 'hard'],
  maxTotalChars: number = 5400,
  options?: {
    existingQuestions?: Question[];
    revisitRound?: number;
    variationSeed?: number;
  }
): PerQuestionChunkPlan {
  if (!sectionChunks || sectionChunks.length === 0 || desiredCount <= 0) {
    return {
      slots: [],
      compactSourceText: '',
      promptDirective: '',
      selectedChunks: [],
    };
  }

  const academic = sectionChunks.filter(c => !isNonAcademicBoilerplateChunk(c));
  const pool = academic.length > 0 ? academic : sectionChunks;
  const variationSeed = Math.max(0, Math.floor(options?.variationSeed || 0));
  const revisitRound = Math.max(1, Math.floor(options?.revisitRound || 1));

  // Agrupar preguntas previas por chunkId para rotación inteligente y memoria ultracompacta
  const priorByChunk = new Map<string, Question[]>();
  for (const q of options?.existingQuestions || []) {
    if (!q?.sourceChunkId) continue;
    const list = priorByChunk.get(q.sourceChunkId);
    if (list) list.push(q);
    else priorByChunk.set(q.sourceChunkId, [q]);
  }

  const rankCoveredChunks = (source: DocumentChunk[]): DocumentChunk[] => {
    if (source.length <= 1) return [...source];
    const sorted = [...source].sort((a, b) => {
      const hitsA = priorByChunk.get(a.id)?.length || 0;
      const hitsB = priorByChunk.get(b.id)?.length || 0;
      if (hitsA !== hitsB) return hitsA - hitsB;
      const densA = Math.floor((a.text?.length || 0) / 350);
      const densB = Math.floor((b.text?.length || 0) / 350);
      if (densA !== densB) return densB - densA;
      return a.chunkIndex - b.chunkIndex;
    });
    if (variationSeed > 0) {
      const shift = variationSeed % sorted.length;
      return [...sorted.slice(shift), ...sorted.slice(0, shift)];
    }
    return sorted;
  };

  const uncovered = pool.filter(c => !coveredChunkIds.has(c.id));
  const alreadyCovered = rankCoveredChunks(pool.filter(c => coveredChunkIds.has(c.id)));

  const sampleUniform = (source: DocumentChunk[], target: number): DocumentChunk[] => {
    if (source.length === 0 || target <= 0) return [];
    if (source.length <= target) return [...source];
    if (target === 1) return [source[0]];
    const picked: DocumentChunk[] = [];
    const chosen = new Set<number>();
    const step = (source.length - 1) / Math.max(1, target - 1);
    for (let i = 0; i < target; i++) {
      const idx = Math.min(source.length - 1, Math.round(i * step));
      if (!chosen.has(idx)) {
        chosen.add(idx);
        picked.push(source[idx]);
      }
    }
    for (let i = 0; i < source.length && picked.length < target; i++) {
      if (!chosen.has(i)) {
        chosen.add(i);
        picked.push(source[i]);
      }
    }
    return picked;
  };

  // Garantizar máximo 1 pregunta por chunk cuando hay suficientes; en documentos cortos
  // escalar proporcionalmente (ceil(desiredCount / pool.length)) para no limitar a 2 preguntas.
  const maxSlotsPerChunk = Math.max(2, Math.ceil(desiredCount / pool.length));
  const maxAllowedSlots = desiredCount;
  let assignedChunks: DocumentChunk[] = [];

  if (uncovered.length >= desiredCount) {
    assignedChunks = sampleUniform(uncovered, desiredCount);
  } else {
    assignedChunks = [...uncovered];
    if (assignedChunks.length < maxAllowedSlots && alreadyCovered.length > 0) {
      const needed = maxAllowedSlots - assignedChunks.length;
      assignedChunks.push(...sampleUniform(alreadyCovered, needed));
    }
    // Repartir equitativamente los slots restantes entre los fragmentos disponibles (round-robin)
    if (assignedChunks.length < maxAllowedSlots) {
      const counts = new Map<string, number>();
      for (const c of assignedChunks) {
        counts.set(c.id, (counts.get(c.id) || 0) + 1);
      }
      let madeProgress = true;
      while (assignedChunks.length < maxAllowedSlots && madeProgress) {
        madeProgress = false;
        for (const c of rankCoveredChunks(pool)) {
          if (assignedChunks.length >= maxAllowedSlots) break;
          const used = counts.get(c.id) || 0;
          if (used < maxSlotsPerChunk) {
            assignedChunks.push(c);
            counts.set(c.id, used + 1);
            madeProgress = true;
          }
        }
      }
    }
  }

  const safeSchedule: Array<'easy' | 'medium' | 'hard'> =
    difficultySchedule.length > 0 ? difficultySchedule : ['easy', 'medium', 'hard'];

  const slots: QuestionSlotAssignment[] = assignedChunks.map((chunk, idx) => ({
    slotNumber: idx + 1,
    chunk,
    difficulty: safeSchedule[idx % safeSchedule.length],
  }));

  const uniqueMap = new Map<string, DocumentChunk>();
  for (const s of slots) {
    if (!uniqueMap.has(s.chunk.id)) {
      uniqueMap.set(s.chunk.id, s.chunk);
    }
  }
  const selectedChunks = Array.from(uniqueMap.values()).sort((a, b) => a.chunkIndex - b.chunkIndex);

  const overheadPerBlock = 135;
  const separatorOverhead = Math.max(0, selectedChunks.length - 1) * 7;
  const usableChars = Math.max(600, maxTotalChars - separatorOverhead - selectedChunks.length * overheadPerBlock);
  const perChunkBudget = Math.max(260, Math.min(1500, Math.floor(usableChars / Math.max(1, selectedChunks.length))));

  const formattedBlocks = selectedChunks.map(c => {
    const cleanBody = stripNonAcademicSlideNoise(c.text || '').trim();
    let body = cleanBody || (c.text || '').trim();
    if (body.length > perChunkBudget) {
      const priorRotation =
        (priorByChunk.get(c.id)?.length || 0) +
        (revisitRound > 1 ? revisitRound - 1 : 0) +
        variationSeed;
      if (priorRotation <= 0) {
        const headLen = Math.floor(perChunkBudget * 0.65);
        const tailLen = Math.max(0, perChunkBudget - headLen - 7);
        body = tailLen > 70
          ? `${sliceChunkWindowCleanly(body, 0, headLen)}\n...\n${sliceChunkWindowCleanly(body, Math.max(0, body.length - tailLen), tailLen)}`
          : sliceChunkWindowCleanly(body, 0, Math.max(120, perChunkBudget - 3));
      } else if (priorRotation === 1) {
        const winLen = Math.max(120, perChunkBudget - 6);
        const start = Math.max(0, Math.floor((body.length - winLen) * 0.5));
        body = sliceChunkWindowCleanly(body, start, winLen);
      } else {
        const winLen = Math.max(120, perChunkBudget - 6);
        const maxStart = Math.max(0, body.length - winLen);
        const ratio = (priorRotation * 0.37) % 0.85;
        const start = Math.max(0, Math.min(maxStart, Math.floor(maxStart * ratio)));
        body = sliceChunkWindowCleanly(body, start, winLen);
      }
    }
    const headingLabel = (c.heading || 'Contenido Académico').replace(/[\r\n]+/g, ' ').slice(0, 70);
    return `[${c.id} | ${headingLabel}]\n${body}`;
  });

  const compactSourceText = formattedBlocks.join('\n\n---\n\n').slice(0, maxTotalChars);

  const buildCompactFingerprint = (q: Question): string => {
    const concept = String(q.topic || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 22);
    let ans = '';
    if ((q.type || 'multiple-choice') === 'multiple-choice' && Array.isArray(q.options) && typeof q.correctIndex === 'number') {
      ans = q.options[q.correctIndex] || '';
    } else if (q.type === 'true-false') {
      ans = q.correctIndex === 0 ? 'V' : 'F';
    } else if (q.type === 'short-answer') {
      ans = q.idealAnswer || '';
    } else if (q.type === 'drag-drop' && Array.isArray(q.blanksCorrect)) {
      ans = q.blanksCorrect.join('/');
    } else if (q.type === 'matching' && Array.isArray(q.matchingPairs)) {
      ans = q.matchingPairs.slice(0, 2).map(p => p.term).join('/');
    }
    const cleanAns = String(ans).replace(/\s+/g, ' ').trim().slice(0, 22);
    const label = concept && cleanAns ? `${concept}→${cleanAns}` : (concept || cleanAns);
    return label.slice(0, 48);
  };

  const occurrenceByChunk = new Map<string, number>();
  const slotLines = slots.map((s, idx) => {
    const occ = (occurrenceByChunk.get(s.chunk.id) || 0) + 1;
    occurrenceByChunk.set(s.chunk.id, occ);
    const headingLabel = (s.chunk.heading || 'Contenido').replace(/[\r\n]+/g, ' ').slice(0, 50);
    const priorForChunk = priorByChunk.get(s.chunk.id) || [];
    const fingerprints = priorForChunk
      .slice(-4)
      .map(buildCompactFingerprint)
      .filter(Boolean);
    const memNote = fingerprints.length > 0
      ? ` | YA EVALUADO EN ESTE BLOQUE (NO REPETIR): [${fingerprints.join(' ; ')}]`
      : '';

    const intraBatchAngleNote =
      occ === 2
        ? ' | ÁNGULO INTRA-LOTE #2 (DISTINTO A LA OTRA PREGUNTA DE ESTE BLOQUE): evalúa mecanismo causal, aplicación o relación distinta'
        : occ >= 3
        ? ` | ÁNGULO INTRA-LOTE #${occ} (PROHIBIDO REPETIR MISMO HECHO): evalúa excepción, comparación o caso práctico distinto`
        : '';

    let pairingNote = '';
    const isShortRevisited = (s.chunk.text?.length || 0) < 480 && priorForChunk.length >= 1;
    if (selectedChunks.length >= 2 && (priorForChunk.length >= 2 || revisitRound >= 2 || isShortRevisited)) {
      const partnerIdx = selectedChunks.findIndex(
        (_, pOffset) => selectedChunks[(idx + 1 + pOffset + variationSeed) % selectedChunks.length]?.id !== s.chunk.id
      );
      const partner = partnerIdx >= 0
        ? selectedChunks[(idx + 1 + partnerIdx + variationSeed) % selectedChunks.length]
        : selectedChunks.find(c => c.id !== s.chunk.id);
      if (partner) {
        pairingNote = ` | SÍNTESIS OPCIONAL CON [${partner.id}]: compara, contrasta o conecta ambos bloques`;
      }
    }

    return `  * P#${s.slotNumber} -> [${s.chunk.id}] ("${headingLabel}") | "chunk_id_origen": "${s.chunk.id}" | "dificultad": "${s.difficulty}"${memNote}${intraBatchAngleNote}${pairingNote}`;
  });

  const promptDirective = `\n- ASIGNACIÓN 1-A-1 POR PREGUNTA (OBLIGATORIA):
${slotLines.join('\n')}
  Evalúa un hecho, mecanismo, comparación o excepción DISTINTA a lo ya evaluado. "chunk_id_origen" es solo metadato JSON; jamás escribas "fragmento", "chk-...", "ID" ni autores/editorial en la pregunta.`;

  return {
    slots,
    compactSourceText,
    promptDirective,
    selectedChunks,
  };
}

/**
 * Selecciona la sección y fragmentos menos evaluados en el nivel actual y a lo largo de todo el documento,
 * priorizando los fragmentos aún sin preguntas para maximizar la cobertura real de temas y datos.
 */
export interface ProgressiveBlockSelection {
  selectedChunks: DocumentChunk[];
  difficultySchedule: Array<'easy' | 'medium' | 'hard'>;
  touchedSectionIndices: number[];
  sectionMetaSummary: {
    sectionIndex: number;
    totalSections: number;
    sectionTitle: string;
    keyConcepts: string[];
  };
}

/**
 * Selecciona `desiredCount` fragmentos (por defecto 10) distribuidos en round-robin por TODAS
 * las secciones académicas del documento (priorizando fragmentos aún no cubiertos y rotando
 * secciones recientes), además de un calendario equilibrado de dificultades (60/20/20 en modo 'auto').
 */
export function selectDiverseChunksForProgressiveBlock(
  sections: DocumentSection[],
  existingQuestions: Question[],
  activeDifficulty: 'easy' | 'medium' | 'hard',
  difficultyMode: 'auto' | 'easy' | 'medium' | 'hard',
  desiredCount: number = 10,
  recentSectionIndices: number[] = [],
  options?: {
    activeRatio?: number;
  }
): ProgressiveBlockSelection {
  const safeTarget = Math.max(1, desiredCount);
  const recentSet = new Set(recentSectionIndices);

  const safeSections = (sections || []).map((sec) => {
    const academic = (sec.chunks || []).filter((c) => !isNonAcademicBoilerplateChunk(c));
    return {
      section: sec,
      pool: academic.length > 0 ? academic : (sec.chunks || []),
    };
  }).filter((entry) => entry.pool.length > 0);

  // Contar cobertura total y por dificultad activa por chunkId
  const totalCountByChunk = new Map<string, number>();
  const activeDiffCountByChunk = new Map<string, number>();
  for (const q of existingQuestions || []) {
    if (!q.sourceChunkId) continue;
    totalCountByChunk.set(q.sourceChunkId, (totalCountByChunk.get(q.sourceChunkId) || 0) + 1);
    if ((q.difficulty || 'easy') === activeDifficulty) {
      activeDiffCountByChunk.set(
        q.sourceChunkId,
        (activeDiffCountByChunk.get(q.sourceChunkId) || 0) + 1
      );
    }
  }

  // Ordenar secciones: menos cubiertas primero (con penalización ligera si salieron muy recientemente)
  const rankedSections = safeSections
    .map((entry) => {
      const totalHits = entry.pool.reduce((acc, c) => acc + (totalCountByChunk.get(c.id) || 0), 0);
      const diffHits = entry.pool.reduce((acc, c) => acc + (activeDiffCountByChunk.get(c.id) || 0), 0);
      const uncoveredCount = entry.pool.filter((c) => (totalCountByChunk.get(c.id) || 0) === 0).length;
      const recentPenalty = recentSet.has(entry.section.index) ? 1.5 : 0;
      const score = diffHits * 2 + totalHits - uncoveredCount * 0.8 + recentPenalty;
      const sortedChunks = [...entry.pool].sort((a, b) => {
        const totA = totalCountByChunk.get(a.id) || 0;
        const totB = totalCountByChunk.get(b.id) || 0;
        if (totA !== totB) return totA - totB;
        const diffA = activeDiffCountByChunk.get(a.id) || 0;
        const diffB = activeDiffCountByChunk.get(b.id) || 0;
        if (diffA !== diffB) return diffA - diffB;
        return a.chunkIndex - b.chunkIndex;
      });
      return {
        section: entry.section,
        sortedChunks,
        score,
        cursor: 0,
      };
    })
    .sort((a, b) => a.score - b.score);

  const selectedChunks: DocumentChunk[] = [];
  const chosenIds = new Set<string>();
  const touchedSet = new Set<number>();

  // Pasada 1: round-robin tomando SOLO chunks completamente sin cubrir
  let addedInPass = true;
  while (selectedChunks.length < safeTarget && addedInPass) {
    addedInPass = false;
    for (const bucket of rankedSections) {
      if (selectedChunks.length >= safeTarget) break;
      while (bucket.cursor < bucket.sortedChunks.length) {
        const cand = bucket.sortedChunks[bucket.cursor++];
        if (!chosenIds.has(cand.id) && (totalCountByChunk.get(cand.id) || 0) === 0) {
          chosenIds.add(cand.id);
          selectedChunks.push(cand);
          touchedSet.add(bucket.section.index);
          addedInPass = true;
          break;
        }
      }
    }
  }

  // Pasada 2: round-robin tomando los chunks menos cubiertos en la dificultad activa
  if (selectedChunks.length < safeTarget) {
    for (const bucket of rankedSections) bucket.cursor = 0;
    addedInPass = true;
    while (selectedChunks.length < safeTarget && addedInPass) {
      addedInPass = false;
      for (const bucket of rankedSections) {
        if (selectedChunks.length >= safeTarget) break;
        while (bucket.cursor < bucket.sortedChunks.length) {
          const cand = bucket.sortedChunks[bucket.cursor++];
          if (!chosenIds.has(cand.id) && (activeDiffCountByChunk.get(cand.id) || 0) === 0) {
            chosenIds.add(cand.id);
            selectedChunks.push(cand);
            touchedSet.add(bucket.section.index);
            addedInPass = true;
            break;
          }
        }
      }
    }
  }

  // Pasada 3: round-robin general por menor cobertura total (cuando todo ya se vio al menos 1 vez)
  if (selectedChunks.length < safeTarget) {
    for (const bucket of rankedSections) bucket.cursor = 0;
    addedInPass = true;
    while (selectedChunks.length < safeTarget && addedInPass) {
      addedInPass = false;
      for (const bucket of rankedSections) {
        if (selectedChunks.length >= safeTarget) break;
        while (bucket.cursor < bucket.sortedChunks.length) {
          const cand = bucket.sortedChunks[bucket.cursor++];
          if (!chosenIds.has(cand.id)) {
            chosenIds.add(cand.id);
            selectedChunks.push(cand);
            touchedSet.add(bucket.section.index);
            addedInPass = true;
            break;
          }
        }
      }
    }
  }

  selectedChunks.sort((a, b) => a.chunkIndex - b.chunkIndex);

  // Construir calendario equilibrado de dificultades:
  // - En modo fijo o `activeRatio >= 0.99`: 100% dificultad activa.
  // - Con `options.activeRatio` (p. ej. 0.8 en precarga continua): 80% nivel activo PRIMERO + 20% siguiente nivel.
  // - Sin `options.activeRatio` en modo auto: mantiene 60/20/20 clásico con prioridad al nivel activo primero.
  const difficultySchedule: Array<'easy' | 'medium' | 'hard'> = [];
  const requestedActiveRatio =
    typeof options?.activeRatio === 'number' && Number.isFinite(options.activeRatio)
      ? Math.min(1, Math.max(0.5, options.activeRatio))
      : null;

  if (difficultyMode === 'auto' && safeTarget >= 5 && (requestedActiveRatio === null || requestedActiveRatio < 0.99)) {
    if (requestedActiveRatio !== null) {
      const nextWarmupDiff: 'easy' | 'medium' | 'hard' =
        activeDifficulty === 'easy' ? 'medium' : 'hard';
      const activeCount =
        nextWarmupDiff === activeDifficulty
          ? safeTarget
          : Math.min(safeTarget, Math.max(1, Math.round(safeTarget * requestedActiveRatio)));
      for (let i = 0; i < activeCount; i++) {
        difficultySchedule.push(activeDifficulty);
      }
      while (difficultySchedule.length < safeTarget) {
        difficultySchedule.push(nextWarmupDiff);
      }
    } else {
      const others = (['easy', 'medium', 'hard'] as const).filter((d) => d !== activeDifficulty);
      const otherCountEach = Math.max(1, Math.floor(safeTarget * 0.2));
      const activeCount = Math.max(1, safeTarget - otherCountEach * 2);
      for (let i = 0; i < activeCount; i++) difficultySchedule.push(activeDifficulty);
      for (let i = 0; i < otherCountEach && difficultySchedule.length < safeTarget; i++) {
        difficultySchedule.push(others[0]);
      }
      for (let i = 0; i < otherCountEach && difficultySchedule.length < safeTarget; i++) {
        difficultySchedule.push(others[1]);
      }
      while (difficultySchedule.length < safeTarget) {
        difficultySchedule.push(activeDifficulty);
      }
    }
  } else {
    for (let i = 0; i < safeTarget; i++) {
      difficultySchedule.push(activeDifficulty);
    }
  }

  const touchedSectionIndices = Array.from(touchedSet).sort((a, b) => a - b);
  const firstSec = rankedSections[0]?.section;
  const totalSections = sections.length || 1;
  const touchedTitles = safeSections
    .filter((e) => touchedSet.has(e.section.index))
    .map((e) => e.section.title)
    .filter(Boolean);
  const keywordSet = new Set<string>();
  for (const e of safeSections) {
    if (!touchedSet.has(e.section.index)) continue;
    for (const kw of e.section.keywords || []) {
      if (keywordSet.size < 10) keywordSet.add(kw);
    }
  }

  return {
    selectedChunks,
    difficultySchedule,
    touchedSectionIndices,
    sectionMetaSummary: {
      sectionIndex: touchedSectionIndices[0] ?? firstSec?.index ?? 1,
      totalSections,
      sectionTitle:
        touchedTitles.length > 1
          ? `Bloque surtido (${touchedTitles.slice(0, 3).join(' · ')}${touchedTitles.length > 3 ? '…' : ''})`
          : (touchedTitles[0] || firstSec?.title || 'Contenido General'),
      keyConcepts: Array.from(keywordSet),
    },
  };
}

export function selectUncoveredSectionAndChunks(
  sections: DocumentSection[],
  existingQuestions: Question[],
  targetDifficulty?: 'easy' | 'medium' | 'hard',
  recentSectionIndices: number[] = []
): SectionCoverageSelection {
  const safeSections =
    sections.length > 0
      ? sections
      : [{
          index: 1,
          total: 1,
          title: 'Contenido General',
          chunks: [],
          text: '',
          keywords: [],
        }];

  const questionsBelongsToSection = (q: Question, s: DocumentSection): boolean => {
    if (q.sourceChunkId && s.chunks.some(c => c.id === q.sourceChunkId)) return true;
    if (typeof q.sourcePageOrSlide === 'number' && typeof s.startPage === 'number' && typeof s.endPage === 'number') {
      if (q.sourcePageOrSlide >= s.startPage && q.sourcePageOrSlide <= s.endPage) return true;
    }
    if (q.topic && s.title && isSameOrRelatedTopic(q.topic, s.title)) return true;
    if (q.topic && s.keywords.length > 0) {
      const normTopic = q.topic.toLowerCase();
      if (s.keywords.some(kw => kw.length >= 4 && normTopic.includes(kw.toLowerCase()))) {
        return true;
      }
    }
    return false;
  };

  const levelQuestions = targetDifficulty
    ? existingQuestions.filter(q => (q.difficulty || 'easy') === targetDifficulty)
    : existingQuestions;

  const globalCoveredChunkIds = new Set(
    existingQuestions.map(q => q.sourceChunkId).filter((id): id is string => Boolean(id))
  );
  const levelCoveredChunkIds = new Set(
    levelQuestions.map(q => q.sourceChunkId).filter((id): id is string => Boolean(id))
  );

  const scored = safeSections.map(section => {
    const coveredCountInLevel = levelQuestions.filter(q => questionsBelongsToSection(q, section)).length;
    const coveredCountTotal = existingQuestions.filter(q => questionsBelongsToSection(q, section)).length;
    const uncoveredChunks = section.chunks.filter(c => !levelCoveredChunkIds.has(c.id));
    const recentPos = recentSectionIndices.lastIndexOf(section.index);
    const recentPenalty = recentPos >= 0 ? recentPos + 1 : 0;
    return {
      section,
      uncoveredChunks,
      coveredCountInLevel,
      coveredCountTotal,
      recentPenalty,
    };
  });

  scored.sort((a, b) => {
    if (a.coveredCountInLevel !== b.coveredCountInLevel) {
      return a.coveredCountInLevel - b.coveredCountInLevel;
    }
    if (a.coveredCountTotal !== b.coveredCountTotal) {
      return a.coveredCountTotal - b.coveredCountTotal;
    }
    if (a.recentPenalty !== b.recentPenalty) {
      return a.recentPenalty - b.recentPenalty;
    }
    return b.uncoveredChunks.length - a.uncoveredChunks.length;
  });

  const best = scored[0];
  const { section, uncoveredChunks, coveredCountInLevel, coveredCountTotal } = best;

  const uncoveredInLevelIds = new Set(uncoveredChunks.map(c => c.id));
  const globallyUncovered = section.chunks.filter(
    c => uncoveredInLevelIds.has(c.id) && !globalCoveredChunkIds.has(c.id)
  );
  const levelOnlyUncovered = section.chunks.filter(
    c => uncoveredInLevelIds.has(c.id) && globalCoveredChunkIds.has(c.id)
  );
  const alreadyCovered = section.chunks.filter(c => !uncoveredInLevelIds.has(c.id));
  const prioritizedChunks = [...globallyUncovered, ...levelOnlyUncovered, ...alreadyCovered];

  const prioritizedText =
    prioritizedChunks.length > 0
      ? formatChunksWithinBudget(prioritizedChunks, 9000, uncoveredInLevelIds)
      : section.text;

  return {
    section,
    uncoveredChunks,
    prioritizedChunks,
    prioritizedText,
    coveredCountInLevel,
    coveredCountTotal,
  };
}

const TARGETED_QUERY_STOPWORDS = new Set([
  'para', 'como', 'sobre', 'entre', 'desde', 'hacia', 'este', 'esta', 'estos',
  'estas', 'los', 'las', 'del', 'una', 'uno', 'unos', 'unas', 'con', 'por', 'que',
  'cual', 'cuales', 'sobre', 'segun', 'tema', 'temas',
]);

function normalizeSearchAccentless(text: string): string {
  return (text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Selecciona fragmentos del documento relevantes para un tema específico tolerando
 * diferencias de tildes y raíces léxicas; si no hay coincidencia literal directa,
 * devuelve una muestra uniforme de fragmentos académicos válidos de todo el documento.
 */
export function selectTargetedDocumentChunks(
  chunks: DocumentChunk[] | undefined,
  topicQuery: string
): { chunks: DocumentChunk[]; hasDirectMatch: boolean } {
  if (!chunks || chunks.length === 0) {
    return { chunks: [], hasDirectMatch: false };
  }

  const academicChunks = chunks.filter(c => !isNonAcademicBoilerplateChunk(c));
  const pool = academicChunks.length > 0 ? academicChunks : chunks;
  const normalizedQuery = normalizeSearchAccentless(topicQuery);

  if (normalizedQuery) {
    const keywords = normalizedQuery
      .split(/\s+/)
      .map(w => w.replace(/[^a-z0-9]/g, ''))
      .filter(w => w.length > 2 && !TARGETED_QUERY_STOPWORDS.has(w));

    const scored = pool.map(chunk => {
      const textNorm = normalizeSearchAccentless(stripNonAcademicSlideNoise(chunk.text));
      const headingNorm = normalizeSearchAccentless(chunk.heading || '');
      let score = 0;

      if (textNorm.includes(normalizedQuery)) score += 10;
      if (headingNorm.includes(normalizedQuery)) score += 15;

      for (const kw of keywords) {
        if (headingNorm.includes(kw)) {
          score += 4;
        } else if (kw.length >= 6 && headingNorm.includes(kw.slice(0, 6))) {
          score += 2;
        }

        if (textNorm.includes(kw)) {
          score += 1;
        } else if (kw.length >= 6 && textNorm.includes(kw.slice(0, 6))) {
          score += 0.5;
        }
      }

      return { chunk, score };
    });

    const matched = scored.filter(s => s.score > 0).sort((a, b) => b.score - a.score);
    if (matched.length > 0) {
      return {
        chunks: matched.slice(0, 12).map(m => m.chunk),
        hasDirectMatch: true,
      };
    }
  }

  const maxSlots = Math.min(pool.length, 14);
  const step = pool.length > 1 ? (pool.length - 1) / Math.max(1, maxSlots - 1) : 1;
  const chosen = new Set<number>();
  const sampled: DocumentChunk[] = [];
  for (let i = 0; i < maxSlots; i++) {
    const idx = Math.min(pool.length - 1, Math.round(i * step));
    if (!chosen.has(idx)) {
      chosen.add(idx);
      sampled.push(pool[idx]);
    }
  }
  return { chunks: sampled, hasDirectMatch: false };
}

/**
 * Integra nuevas preguntas recalibradas para un nivel objetivo conservando intactas
 * las preguntas válidas de los demás niveles y las ya dominadas del nivel actual.
 */
export function mergeRecalibratedLevelQuestions(
  existingQuestions: Question[],
  generatedQuestions: Question[],
  targetDiff: 'easy' | 'medium' | 'hard',
  isCorrectlyAnswered: (questionId: string) => boolean
): Question[] {
  const compliantExisting = filterCompliantQuestions(existingQuestions || []);
  const preservedRaw = compliantExisting.filter(q => {
    const diff = q.difficulty || 'easy';
    if (diff !== targetDiff) return true;
    return isCorrectlyAnswered(q.id);
  });

  const seenIds = new Set<string>();
  const seenStems = new Set<string>();
  const preserved: Question[] = [];
  for (const q of preservedRaw) {
    const normStem = normalizeSearchAccentless(q.question || '');
    if (seenIds.has(q.id) || (normStem.length >= 16 && seenStems.has(normStem))) continue;
    seenIds.add(q.id);
    if (normStem.length >= 16) seenStems.add(normStem);
    preserved.push(q);
  }

  const cleanGenerated = filterCompliantQuestions(generatedQuestions || []);
  const dedupedGenerated = deduplicateAndDiversifyQuestions(
    cleanGenerated.filter(q => !seenIds.has(q.id)),
    preserved
  );

  // Conservar preguntas recién calibradas primero y añadir las preservadas no duplicadas
  const finalGenerated: Question[] = [];
  for (const q of dedupedGenerated) {
    if (!preserved.some(p => areQuestionsSemanticallyDuplicate(q, p))) {
      finalGenerated.push(q);
    }
  }

  return [...finalGenerated, ...preserved];
}

function sanitizeRawOrderingItems(rawItems: unknown): string[] | undefined {
  if (!Array.isArray(rawItems)) return undefined;
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const raw of rawItems) {
    const step = stripMetaDocumentReferences(
      String(raw ?? '')
        .replace(/«/g, '"')
        .replace(/»/g, '"')
        .replace(/^\s*(?:paso\s*)?\d+[\.\)\-:]\s*/i, '')
        .replace(/\s+/g, ' ')
        .trim()
    );
    if (step.length < 3 || isPlaceholderOption(step)) continue;
    const key = step.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    cleaned.push(step);
    if (cleaned.length >= 6) break;
  }
  return cleaned.length >= 3 ? cleaned : undefined;
}

function buildCustomDirectionsDirective(customDirections?: string, revisitRound?: number): string {
  const parts: string[] = [];
  const trimmed = String(customDirections || '').replace(/\s+/g, ' ').trim().slice(0, 400);
  if (trimmed) {
    parts.push(
      `\n- INDICACIÓN PERSONALIZADA DEL ESTUDIANTE (RESPETAR SIEMPRE SIN INVENTAR NI CONTRADECIR EL DOCUMENTO): "${trimmed}"`
    );
  }
  if (typeof revisitRound === 'number' && revisitRound > 1) {
    parts.push(
      `\n- RONDA DE PROFUNDIZACIÓN #${revisitRound}: Estos fragmentos ya tuvieron una evaluación inicial. Formula preguntas desde un ÁNGULO DISTINTO (comparación, mecanismo detallado, excepción clínica, secuencia causal o caso práctico aplicado), sin repetir definiciones básicas ya vistas.`
    );
  }
  return parts.join('');
}

/**
 * Construye una síntesis de respuesta correcta representativa para cualquier formato
 * (usada por la ficha explicativa y resumen de búsqueda) y enlaza evidencias RAG por tipo/par.
 */
function buildFormatAwareAnswerSummary(params: {
  qType: Question['type'];
  options: string[];
  correctIndex: number;
  correctIndices?: number[];
  matchingPairs?: { term: string; definition: string }[];
  orderingItems?: string[];
  templateSentence?: string;
  blanksCorrect?: string[];
  rawCorrectFlag?: any;
  idealAnswer?: string;
}): string {
  const {
    qType,
    options,
    correctIndex,
    correctIndices,
    matchingPairs,
    orderingItems,
    templateSentence,
    blanksCorrect,
    rawCorrectFlag,
    idealAnswer,
  } = params;
  if (qType === 'short-answer' && idealAnswer && idealAnswer.trim().length > 0) {
    return idealAnswer.trim();
  }
  if (qType === 'ordering' && Array.isArray(orderingItems) && orderingItems.length >= 3) {
    return orderingItems.map((item, idx) => `${idx + 1}) ${item}`).join(' → ');
  }
  if (qType === 'true-false') {
    if (correctIndex === 0) return 'Verdadero';
    if (correctIndex === 1) return 'Falso';
    const flag = String(rawCorrectFlag ?? '').trim().toLowerCase();
    if (/^(?:a|verdadero|verdadera|true|v|si|sí)$/.test(flag)) return 'Verdadero';
    if (/^(?:b|falso|falsa|false|f|no)$/.test(flag)) return 'Falso';
    return '';
  }
  if (qType === 'matching' && Array.isArray(matchingPairs) && matchingPairs.length > 0) {
    return matchingPairs.map(pair => `${pair.term}: ${pair.definition}`).join(' | ');
  }
  if (qType === 'drag-drop' && Array.isArray(blanksCorrect) && blanksCorrect.length > 0) {
    const sentence = fillTemplateBlanksOutsideMath(templateSentence || '', blanksCorrect);
    return sentence || blanksCorrect.join(', ');
  }
  if (qType === 'multi-select' && Array.isArray(correctIndices) && correctIndices.length > 0) {
    return correctIndices.map(i => options[i]).filter(Boolean).join(', ');
  }
  return options[correctIndex] || '';
}

function sanitizeRawMatchingPairs(rawPairs: any): { term: string; definition: string }[] | undefined {
  if (!Array.isArray(rawPairs)) return undefined;
  const seenTerms = new Set<string>();
  const cleaned = rawPairs
    .map((pair: any) => {
      const term = String(
        pair?.termino ?? pair?.term ?? pair?.concepto ?? pair?.concept ?? pair?.etiqueta ?? pair?.label ?? pair?.izquierda ?? ''
      ).trim();
      const definition = String(
        pair?.definicion ??
          pair?.definition ??
          pair?.descripcion ??
          pair?.description ??
          pair?.rol ??
          pair?.significado ??
          pair?.explicacion ??
          pair?.propiedad ??
          pair?.valor ??
          pair?.match ??
          pair?.pista ??
          pair?.hint ??
          pair?.derecha ??
          ''
      ).trim();
      return { term, definition };
    })
    .filter(pair => {
      if (isPlaceholderMatchingValue(pair.term, 'term') || isPlaceholderMatchingValue(pair.definition, 'definition')) {
        return false;
      }
      const key = pair.term.toLowerCase();
      if (seenTerms.has(key)) return false;
      seenTerms.add(key);
      return true;
    });

  return cleaned.length >= 2 ? cleaned : undefined;
}

function bindQuestionRagMetadata(q: Question, chunks?: DocumentChunk[]): Question {
  const repaired = sanitizeGeneratedQuestionDirectness(repairQuestionStructure(q));
  if (!chunks || chunks.length === 0) return repaired;

  const evidences = resolveQuestionRagEvidences({
    question: repaired,
    chunks,
  });

  if (evidences.length === 0) {
    if (repaired.sourceChunkId) {
      const assignedChunk = chunks.find(c => c.id === repaired.sourceChunkId);
      if (assignedChunk) {
        return {
          ...repaired,
          sourceChunkText: repaired.sourceChunkText || assignedChunk.text,
          sourcePageOrSlide: repaired.sourcePageOrSlide || assignedChunk.pageOrSlide,
        };
      }
    }
    return repaired;
  }

  const primary = evidences[0];
  // Preservar el sourceChunkId asignado por el planificador cuando existe en `chunks`,
  // guardando las citas reales en `ragEvidences` sin que un chunk de resumen/conclusión
  // absorba todas las preguntas del lote y active falsos recortes por maxPerChunk.
  if (repaired.sourceChunkId) {
    const assignedChunk = chunks.find(c => c.id === repaired.sourceChunkId);
    if (assignedChunk) {
      return {
        ...repaired,
        ragEvidences: evidences,
        sourceChunkId: assignedChunk.id,
        sourceChunkText: repaired.sourceChunkText || assignedChunk.text,
        sourcePageOrSlide: repaired.sourcePageOrSlide || assignedChunk.pageOrSlide,
        sourceExcerpt: repaired.sourceExcerpt || primary.excerpt,
      };
    }
  }

  return {
    ...repaired,
    ragEvidences: evidences,
    sourceChunkId: primary.chunkId || repaired.sourceChunkId,
    sourceChunkText: primary.text || repaired.sourceChunkText,
    sourcePageOrSlide: primary.pageOrSlide || repaired.sourcePageOrSlide,
    sourceExcerpt: !repaired.sourceExcerpt || primary.matchQuality === 'high' ? primary.excerpt : repaired.sourceExcerpt,
  };
}

const STRICT_LOGIC_AND_MATH_DIRECTIVE = `PROHIBICIÓN ABSOLUTA DE TAUTOLOGÍAS, OPCIONES POSICIONALES Y RIGOR MATEMÁTICO ESTRICTO:
- CERO TAUTOLOGÍAS CIRCULARES: Jamás redactes afirmaciones de Verdadero/Falso, opciones ni pares donde el predicado repita las palabras del sujeto (PROHIBIDO: "El patrón radiológico de la tuberculosis miliar se describe como un patrón radiológico miliar"). Exige siempre atributos concretos verificables (ej. micronódulos difusos de 1 a 2 mm), mecanismos fisiopatológicos, dosis o criterios exactos.
- CERO OPCIONES POSICIONALES O ASIMETRIA DELATORA: PROHIBIDO usar "Todas las anteriores", "Ninguna de las anteriores", "Ambas son correctas" o "A y B son correctas". En opción múltiple, las 4 alternativas deben tener longitud equilibrada (±25%) y tono técnico homogéneo (jamás hagas la correcta un párrafo largo junto a distractores de 2 palabras).
- CÁLCULOS CLÍNICOS VERIFICADOS Y SIN VALORES EN LA FRONTERA: Cuando formules un caso con valores de laboratorio, cocientes o fórmulas (p. ej. Criterios de Light, FEV1/FVC, anion gap, SAAG, TFG, dosis), calcula internamente el cociente o diferencia ANTES de redactar la pregunta y sus opciones. Queda TERMINANTEMENTE PROHIBIDO elegir valores límite ambiguos cerca de ±0.03 del umbral (NUNCA uses 3.5/7.0 = 0.50 exacto ni 150/250 = 0.60 exacto en Light; usa márgenes inequívocos como 2.1/7.0 = 0.30 para trasudado o 4.5/6.5 = 0.69 para exudado) y verifica que toda comparación ("menor a", "mayor a") concuerde exactamente con tus números.`;

const SOURCE_FIDELITY_AND_POLARITY_DIRECTIVE = `REGLA INQUEBRANTABLE DE FIDELIDAD DOCUMENTAL Y VERIFICACIÓN DE POLARIDAD:
- FUENTE DE VERDAD PRIMARIA (PROHIBIDO INVERTIR EL TEXTO): Todo hecho, mecanismo, cifra, criterio diagnóstico, tratamiento de primera línea, contraindicación, relación causa-efecto o postura normativa expuesta en el documento MANDA sobre cualquier suposición previa. Queda TERMINANTEMENTE PROHIBIDO afirmar lo opuesto al texto, invertir direcciones ("aumenta" vs "disminuye", "indicado" vs "contraindicado", "primera línea" vs "segunda línea", "causa" vs "consecuencia") o cambiar valores para hacer trampa en la respuesta correcta.
- CONTENIDO INSPIRADO FUERA DEL TEXTO LITERAL: Cuando formules viñetas prácticas, ejemplos clínicos/jurídicos o preguntas complementarias inspiradas en un concepto con poca mención literal en el fragmento, debes derivarlos orgánicamente de la misma disciplina, terminología y tesis central del documento, respetando siempre su lógica interna sin contradecir ningún dato del archivo.
- DOBLE CHEQUEO DE POLARIDAD ANTES DE RESPONDER:
  1) En "true-false": marca "A" (Verdadero) ÚNICAMENTE cuando la proposición refleja fielmente la idea y dirección del documento y las viñetas confirman por qué es verdadera; marca "B" (Falso) ÚNICAMENTE cuando introduzcas una alteración deliberada respecto al documento y en la explicación aclares expresamente por qué es falsa y cuál es el dato verdadero del tema. NUNCA pongas "A" si tu explicación dice que es falso ni pongas "B" si tu afirmación copia fielmente un hecho verdadero. Mantén un equilibrio cercano a 50% Verdadero y 50% Falso entre las preguntas V/F del lote y PROHIBIDO redactar proposiciones compuestas ambiguas (mitad ciertas, mitad falsas).
  2) En preguntas negativas ("FALSO", "INCORRECTO", "EXCEPTO", "NO corresponde"): asegúrate de que exactamente 3 alternativas sean verdaderas y fieles al documento, y que la alternativa señalada en "respuesta_correcta" sea la ÚNICA falsa.`;

/**
 * Verifica que una `cita_textual_exacta` propuesta por la IA realmente exista en los fragmentos fuente
 * (subcadena normalizada o >= 70% de palabras sustantivas coincidentes en el mismo fragmento).
 * Si la cita fue alucinada/fabricada por la IA, la descarta devolviendo `undefined`.
 */
export function verifyQuoteAgainstSource(
  rawQuote: unknown,
  chunks?: DocumentChunk[],
  fallbackSourceText?: string
): string | undefined {
  if (typeof rawQuote !== 'string') return undefined;
  const trimmed = rawQuote.trim();
  if (trimmed.length < 12) return undefined;

  const candidateTexts: string[] = [];
  if (Array.isArray(chunks)) {
    for (const c of chunks) {
      if (c?.text && c.text.trim().length > 0) candidateTexts.push(c.text);
    }
  }
  if (fallbackSourceText && fallbackSourceText.trim().length > 0) {
    candidateTexts.push(fallbackSourceText);
  }
  if (candidateTexts.length === 0) return trimmed;

  const normText = (s: string) =>
    s
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  const normQuote = normText(trimmed);
  if (normQuote.length < 10) return undefined;
  const quoteProbe = normQuote.slice(0, Math.min(normQuote.length, 32));
  const quoteWords = Array.from(
    new Set(normQuote.split(' ').filter(w => w.length >= 4 && !GROUNDING_STOPWORDS.has(w)))
  );

  for (const src of candidateTexts) {
    const normSrc = normText(src);
    if (!normSrc) continue;
    if (normSrc.includes(normQuote) || (quoteProbe.length >= 22 && normSrc.includes(quoteProbe))) {
      return trimmed;
    }
    if (quoteWords.length > 0) {
      const srcWordSet = new Set(normSrc.split(' '));
      let hits = 0;
      for (const qw of quoteWords) {
        if (srcWordSet.has(qw)) hits++;
      }
      const ratio = hits / quoteWords.length;
      const minRequired = Math.min(3, quoteWords.length);
      if (hits >= minRequired && ratio >= 0.7) {
        return trimmed;
      }
    }
  }

  return undefined;
}

function extractRepairOptions(p: any): string[] {
  if (Array.isArray(p?.opciones) && p.opciones.length >= 2) {
    return p.opciones.map((o: any) => String(o).trim()).filter(Boolean);
  }
  if (Array.isArray(p?.opciones_multiples) && p.opciones_multiples.length >= 2) {
    return p.opciones_multiples.map((o: any) => String(o).trim()).filter(Boolean);
  }
  const optsObj = p?.opciones;
  if (optsObj && typeof optsObj === 'object') {
    return [
      String(optsObj.A || optsObj['a'] || '').trim(),
      String(optsObj.B || optsObj['b'] || '').trim(),
      String(optsObj.C || optsObj['c'] || '').trim(),
      String(optsObj.D || optsObj['d'] || '').trim(),
    ].filter(Boolean);
  }
  return [];
}

function normalizeAuditedRepairItem(
  p: any,
  orig: Question,
  difficulty: 'easy' | 'medium' | 'hard',
  chunks?: DocumentChunk[]
): Question {
  const rawType = String(p?.tipo || p?.type || orig.type || 'multiple-choice').toLowerCase();
  const qType: Question['type'] = rawType.includes('true-false') || rawType.includes('verdadero')
    ? 'true-false'
    : rawType.includes('matching')
    ? 'matching'
    : rawType.includes('drag-drop')
    ? 'drag-drop'
    : rawType.includes('multi-select')
    ? 'multi-select'
    : rawType.includes('order') || rawType.includes('orden') || rawType.includes('secuenc')
    ? 'ordering'
    : rawType.includes('short-answer') || rawType.includes('abierta')
    ? 'short-answer'
    : 'multiple-choice';

  const rawOptions = extractRepairOptions(p).map(o => repairJsonMangledLatex(o));
  const optionsArray = qType === 'true-false'
    ? ['Verdadero', 'Falso']
    : rawOptions.length >= 3
    ? rawOptions
    : Array.isArray(orig.options)
    ? orig.options
    : [];

  let finalOptions = optionsArray;
  let finalCorrectIndex = parseCorrectIndex(p?.respuesta_correcta ?? p?.indice_correcto, optionsArray, qType);
  if (qType === 'multiple-choice' && optionsArray.length >= 3) {
    const balanced = shuffleOptionsWithEqualProbability(optionsArray, finalCorrectIndex);
    finalOptions = balanced.options;
    finalCorrectIndex = balanced.correctIndex;
  }

  const rawStem = stripMetaDocumentReferences(repairJsonMangledLatex(String(p?.pregunta || orig.question || '')).trim());
  const contexto = stripMetaDocumentReferences(repairJsonMangledLatex(String(p?.contexto_o_enunciado || '')).trim());
  const fullQuestion = qType === 'true-false'
    ? `"${rawStem.replace(/^["'“«]+|["'”»]+$/g, '').trim()}"`
    : combineCaseContextAndQuestion(contexto, rawStem, contexto.length > 40);

  const matchingPairs = qType === 'matching'
    ? (sanitizeRawMatchingPairs(p?.pares_emparejamiento) || orig.matchingPairs)?.map(pair => ({
        term: repairJsonMangledLatex(pair.term),
        definition: repairJsonMangledLatex(pair.definition),
      }))
    : undefined;
  const correctIndices = qType === 'multi-select' && Array.isArray(p?.indices_correctos)
    ? parseCorrectIndices(p.indices_correctos, optionsArray)
    : orig.correctIndices;

  const templateSentence = p?.oracion_plantilla
    ? repairJsonMangledLatex(String(p.oracion_plantilla))
    : orig.templateSentence;
  const blanksCorrect = Array.isArray(p?.huecos_correctos)
    ? p.huecos_correctos.map((h: any) => repairJsonMangledLatex(String(h)).trim())
    : orig.blanksCorrect;
  const wordBank = Array.isArray(p?.banco_palabras)
    ? p.banco_palabras.map((w: any) => repairJsonMangledLatex(String(w)).trim())
    : orig.wordBank;
  const orderingItems =
    (sanitizeRawOrderingItems(p?.elementos_ordenados ?? p?.orderingItems ?? p?.pasos_ordenados) || orig.orderingItems)
      ?.map(it => repairJsonMangledLatex(it));
  const orderingHint =
    typeof (p?.pista_orden ?? p?.orderingHint) === 'string' && String(p?.pista_orden ?? p?.orderingHint).trim().length > 0
      ? repairJsonMangledLatex(String(p?.pista_orden ?? p?.orderingHint).trim())
      : orig.orderingHint;
  const idealAnswer = repairJsonMangledLatex(
    String(p?.respuesta_ideal || p?.idealAnswer || (qType === 'multiple-choice' ? finalOptions[finalCorrectIndex] : '') || orig.idealAnswer || '')
  ).trim();

  const correctAnswerSummary = buildFormatAwareAnswerSummary({
    qType,
    options: finalOptions,
    correctIndex: finalCorrectIndex,
    correctIndices,
    matchingPairs,
    orderingItems,
    templateSentence,
    blanksCorrect,
    rawCorrectFlag: p?.respuesta_correcta,
    idealAnswer: qType === 'short-answer' ? idealAnswer : undefined,
  });

  const topic = String(p?.concepto_evaluado || p?.tema || orig.topic || 'Concepto Clínico').trim();
  const sourceExcerpt = verifyQuoteAgainstSource(p?.cita_textual_exacta, chunks);

  const { explanation, googleOverview } = formatTheaSearchOverview(p?.retroalimentacion, topic, {
    question: fullQuestion,
    correctAnswer: correctAnswerSummary,
    topic,
    concept: topic,
    sourceExcerpt,
    distractors: finalOptions.filter((_, idx) => idx !== finalCorrectIndex),
    options: finalOptions,
    type: qType,
  });

  return bindQuestionRagMetadata(
    {
      id: orig.id,
      type: qType,
      difficulty: orig.difficulty || difficulty,
      topic,
      question: fullQuestion,
      options: qType === 'short-answer' || qType === 'ordering' ? undefined : finalOptions,
      correctIndex: qType === 'short-answer' || qType === 'ordering' ? undefined : finalCorrectIndex,
      correctIndices,
      matchingPairs,
      orderingItems: qType === 'ordering' ? orderingItems : undefined,
      orderingHint: qType === 'ordering' ? orderingHint : undefined,
      templateSentence,
      blanksCorrect,
      wordBank,
      idealAnswer: qType === 'short-answer' ? idealAnswer : undefined,
      keyPoints: Array.isArray(p?.puntos_clave) ? p.puntos_clave.map(String) : orig.keyPoints,
      rubric: p?.rubrica ? String(p.rubrica) : orig.rubric,
      acceptableAnswers: Array.isArray(p?.respuestas_aceptables) ? p.respuestas_aceptables.map(String) : orig.acceptableAnswers,
      explanation: p?.explicacion ? repairJsonMangledLatex(stripMetaDocumentReferences(String(p.explicacion))) : explanation,
      googleOverview,
      sourceChunkId: orig.sourceChunkId,
      sourceChunkText: orig.sourceChunkText,
      sourcePageOrSlide: orig.sourcePageOrSlide,
      sourceExcerpt,
    },
    chunks
  );
}

/**
 * Segunda pasada automática con la misma IA gratuita cuando la auditoría determinista detecta
 * tautologías circulares, errores matemáticos/desigualdades o valores límite ambiguos.
 */
async function auditAndSelfCorrectQuestionsWithSameAI(
  questions: Question[],
  sourceText: string,
  difficulty: 'easy' | 'medium' | 'hard',
  chunks?: DocumentChunk[]
): Promise<Question[]> {
  const firstAudit = auditAndFilterGeneratedQuestions(questions);
  if (firstAudit.rejected.length === 0) {
    return firstAudit.valid;
  }

  const repairCandidates = firstAudit.rejected.slice(0, 5);
  const defectPayload = repairCandidates.map((entry, idx) => ({
    indice: idx,
    tipo: entry.question.type,
    concepto: entry.question.topic,
    pregunta_defectuosa: entry.question.question,
    opciones_actuales: entry.question.options,
    indice_correcto_actual: entry.question.correctIndex,
    pares_actuales: entry.question.matchingPairs,
    respuesta_ideal_actual: entry.question.idealAnswer,
    motivo_rechazo: explainStrictGeneratedQuestionLogicalDefect(entry.question) || entry.reason,
  }));

  const auditSystemPrompt = `Eres el Auditor Académico y Clínico de ContraReloj Study.
Recibirás una lista de preguntas recién generadas que FALLARON la auditoría lógica o matemática, junto con el motivo exacto del fallo.
Tu tarea es REESCRIBIR o REEMPLAZAR cada una usando la misma estructura JSON para eliminar por completo el defecto señalado.

REGLAS ESTRICTAS DE CORRECCIÓN:
${STRICT_LOGIC_AND_MATH_DIRECTIVE}
${SOURCE_FIDELITY_AND_POLARITY_DIRECTIVE}
- PROHIBIDO incluir referencias meta-documentales ("según el texto", "descritas en el material", "citadas en el texto", etc.).
- Todo el contenido debe estar 100% en español académico y sustentarse en el material de referencia.

Responde ÚNICAMENTE con un JSON válido:
{
  "preguntas": [
    {
      "indice_original": 0,
      "tipo": "multiple-choice | true-false | matching | multi-select | drag-drop | short-answer",
      "concepto_evaluado": "Subtema específico",
      "verificacion_calculo": "Si hay cifras: cálculo explícito paso a paso",
      "pregunta": "Enunciado directo corregido sin tautologías ni errores",
      "opciones": ["Alternativa A", "Alternativa B", "Alternativa C", "Alternativa D"],
      "respuesta_correcta": "A",
      "pares_emparejamiento": [],
      "indices_correctos": [],
      "oracion_plantilla": "",
      "huecos_correctos": [],
      "banco_palabras": [],
      "respuesta_ideal": "",
      "explicacion": "Justificación científica breve"
    }
  ]
}`;

  const auditUserPrompt = `MATERIAL DE REFERENCIA (resumen):
${(sourceText || '').slice(0, 6000)}

PREGUNTAS CON DEFECTOS A CORREGIR (${defectPayload.length}):
${JSON.stringify(defectPayload, null, 2)}

Devuelve exactamente ${defectPayload.length} preguntas corregidas en JSON:`;

  try {
    const auditHasMath = /\$[^$]+\$|\\(?:frac|int|sum|lim|partial|nabla|alpha|beta|gamma|delta|theta|sqrt|mathbb|mathcal)\b/.test(
      `${sourceText || ''} ${JSON.stringify(defectPayload)}`
    );
    const rawAuditReply = await queryAICompletion(
      [
        { role: 'system', content: auditSystemPrompt },
        { role: 'user', content: auditUserPrompt },
      ],
      true,
      undefined,
      {
        max_tokens: 1400,
        disableStrictJsonObject: auditHasMath,
      }
    );
    const parsedAudit = safeParseAIJSON<any>(rawAuditReply);
    if (parsedAudit && Array.isArray(parsedAudit.preguntas) && parsedAudit.preguntas.length > 0) {
      const seenOrigIndices = new Set<number>();
      const normalizedRepairs: Question[] = [];
      parsedAudit.preguntas.forEach((rawItem: any, idx: number) => {
        const parsedIdx = Number(rawItem?.indice_original);
        const origIdx = Number.isInteger(parsedIdx) && parsedIdx >= 0 && parsedIdx < repairCandidates.length
          ? parsedIdx
          : Math.min(idx, repairCandidates.length - 1);
        if (seenOrigIndices.has(origIdx)) return;
        seenOrigIndices.add(origIdx);
        const orig = repairCandidates[origIdx]?.question || repairCandidates[0].question;
        normalizedRepairs.push(normalizeAuditedRepairItem(rawItem, orig, difficulty, chunks));
      });
      const secondAudit = auditAndFilterGeneratedQuestions(normalizedRepairs);
      return [...firstAudit.valid, ...secondAudit.valid];
    }
  } catch (auditErr) {
    console.warn('[auditAndSelfCorrectQuestionsWithSameAI] Segunda pasada omitida por error transitorio:', auditErr);
  }

  return firstAudit.valid;
}

export interface SemanticAuditVerdict {
  indice: number;
  estado: 'ok' | 'corregir' | 'descartar';
  motivo?: string;
  correccion?: Record<string, any>;
}

/**
 * Aplica de forma determinista y segura los veredictos del Auditor Lógico y Académico con IA.
 * Preserva íntegramente metadatos RAG en ítems `"ok"`, valida reparaciones `"corregir"` y
 * aplica un piso seguro si la IA marcara todo para descarte.
 */
export function applySemanticAuditVerdicts(
  candidates: Question[],
  verdicts: SemanticAuditVerdict[] | null | undefined,
  difficulty: 'easy' | 'medium' | 'hard',
  chunks?: DocumentChunk[],
  fallbackValid: Question[] = []
): Question[] {
  if (!Array.isArray(candidates) || candidates.length === 0) {
    return fallbackValid;
  }
  if (!Array.isArray(verdicts) || verdicts.length === 0) {
    return fallbackValid.length > 0 ? fallbackValid : candidates;
  }

  const verdictByIndex = new Map<number, SemanticAuditVerdict>();
  for (const v of verdicts) {
    const idx = Number(v?.indice);
    if (Number.isInteger(idx) && idx >= 0 && idx < candidates.length && !verdictByIndex.has(idx)) {
      verdictByIndex.set(idx, v);
    }
  }

  const accepted: Question[] = [];
  for (let i = 0; i < candidates.length; i++) {
    const orig = candidates[i];
    const verdict = verdictByIndex.get(i);
    if (!verdict || verdict.estado === 'ok') {
      accepted.push(orig);
      continue;
    }
    if (verdict.estado === 'descartar') {
      continue;
    }
    if (verdict.estado === 'corregir' && verdict.correccion && typeof verdict.correccion === 'object') {
      const normalized = normalizeAuditedRepairItem(verdict.correccion, orig, difficulty, chunks);
      const recheck = auditAndFilterGeneratedQuestions([normalized]);
      if (recheck.valid.length > 0) {
        accepted.push(recheck.valid[0]);
      } else {
        const origCheck = auditAndFilterGeneratedQuestions([orig]);
        if (origCheck.valid.length > 0) {
          accepted.push(origCheck.valid[0]);
        }
      }
      continue;
    }
    accepted.push(orig);
  }

  if (accepted.length === 0 && fallbackValid.length > 0) {
    return fallbackValid.slice(0, Math.min(3, fallbackValid.length));
  }
  return accepted;
}

/**
 * Construye una referencia compacta pero completa para la auditoría semántica:
 * reparte equitativamente `maxTotalChars` entre TODOS los fragmentos de los candidatos
 * e incluye la ventana exacta donde aparece la evidencia/cita (o inicio + final del bloque)
 * para evitar falsos descartes de preguntas basadas en la segunda mitad de un fragmento.
 */
export function buildCompactAuditReferenceText(
  candidates: Question[],
  chunks?: DocumentChunk[],
  fallbackSourceText?: string,
  maxTotalChars: number = 5400
): string {
  const safeLimit = Math.max(320, maxTotalChars);
  const chunkMap = new Map<string, DocumentChunk>();
  for (const c of chunks || []) {
    if (c?.id) chunkMap.set(c.id, c);
  }

  // Agrupar entradas únicas por fragmento conservando pistas de cita/enunciado de cada pregunta asignada
  const uniqueEntries: Array<{ chunkId: string; fullText: string; hints: string[] }> = [];
  const entryByKey = new Map<string, { chunkId: string; fullText: string; hints: string[] }>();

  for (const q of candidates || []) {
    const chunkId = q?.sourceChunkId || '';
    const assignedChunk = chunkId ? chunkMap.get(chunkId) : undefined;
    const rawSnippet =
      assignedChunk?.text ||
      q?.sourceChunkText ||
      q?.sourceExcerpt ||
      '';
    if (!rawSnippet) continue;

    const cleaned = (stripNonAcademicSlideNoise(rawSnippet) || rawSnippet).replace(/\s+/g, ' ').trim();
    if (!cleaned) continue;

    const dedupKey = chunkId || cleaned.slice(0, 80);
    const hintParts = [q.sourceExcerpt || '', q.topic || '', q.question || '']
      .map(s => s.replace(/\s+/g, ' ').trim())
      .filter(s => s.length >= 6);

    const existingEntry = entryByKey.get(dedupKey);
    if (existingEntry) {
      existingEntry.hints.push(...hintParts);
    } else {
      const entry = { chunkId, fullText: cleaned, hints: hintParts };
      entryByKey.set(dedupKey, entry);
      uniqueEntries.push(entry);
    }
  }

  if (uniqueEntries.length === 0) {
    return stripNonAcademicSlideNoise(fallbackSourceText || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, safeLimit);
  }

  const labelOverhead = uniqueEntries.reduce((acc, e) => acc + (e.chunkId ? e.chunkId.length + 3 : 0), 0);
  const sepOverhead = Math.max(0, uniqueEntries.length - 1);
  const usableBudget = Math.max(200, safeLimit - labelOverhead - sepOverhead);
  const perChunkBudget = Math.max(160, Math.min(900, Math.floor(usableBudget / uniqueEntries.length)));

  const buildSmartSnippet = (text: string, hints: string[], budget: number): string => {
    if (text.length <= budget) return text;

    // 1. Buscar la ubicación real de la cita o término clave dentro del fragmento
    const lowerText = text.toLowerCase();
    let matchPos = -1;
    let matchLen = 0;
    for (const h of hints) {
      const cleanHint = h.replace(/^["""'«»]+|["""'«»]+$/g, '').trim();
      if (cleanHint.length >= 16) {
        const probe = cleanHint.slice(0, Math.min(42, cleanHint.length)).toLowerCase();
        const idx = lowerText.indexOf(probe);
        if (idx !== -1) {
          matchPos = idx;
          matchLen = Math.min(cleanHint.length, Math.floor(budget * 0.7));
          break;
        }
      }
    }
    if (matchPos === -1) {
      const hintTokens = hints
        .join(' ')
        .toLowerCase()
        .match(/[a-záéíóúüñ0-9-]{6,}/gi) || [];
      for (const tok of hintTokens) {
        const idx = lowerText.indexOf(tok.toLowerCase());
        if (idx >= Math.floor(budget * 0.45)) {
          matchPos = idx;
          matchLen = tok.length;
          break;
        }
      }
    }

    if (matchPos !== -1) {
      // Si el dato clave aparece en la primera porción, basta desde el inicio
      if (matchPos + matchLen <= budget) {
        return text.slice(0, budget);
      }
      // Preservar contexto inicial corto + ventana exacta centrada en el dato clave
      const headLen = Math.min(120, Math.floor(budget * 0.25));
      const remaining = budget - headLen - 5; // ' ... '
      if (remaining >= 100) {
        const winStart = Math.max(headLen, Math.min(text.length - remaining, matchPos - Math.floor(remaining * 0.35)));
        return `${text.slice(0, headLen).trim()} ... ${text.slice(winStart, winStart + remaining).trim()}`.slice(0, budget);
      }
      const start = Math.max(0, Math.min(text.length - budget, matchPos - Math.floor(budget * 0.3)));
      return text.slice(start, start + budget);
    }

    // 2. Sin coincidencia puntual: incluir inicio (45%) + final (55%) del fragmento
    const headLen = Math.floor((budget - 5) * 0.45);
    const tailLen = Math.max(40, budget - headLen - 5);
    return `${text.slice(0, headLen).trim()} ... ${text.slice(text.length - tailLen).trim()}`.slice(0, budget);
  };

  const parts: string[] = [];
  let totalLen = 0;

  for (let i = 0; i < uniqueEntries.length; i++) {
    const entry = uniqueEntries[i];
    const remainingEntries = uniqueEntries.length - i;
    const label = entry.chunkId ? `[${entry.chunkId}] ` : '';
    const nextSep = parts.length > 0 ? 1 : 0;
    const remainingLimit = safeLimit - totalLen - nextSep;
    if (remainingLimit <= label.length + 24) break;

    const adaptiveBudget = Math.min(
      perChunkBudget,
      Math.max(80, Math.floor((remainingLimit - label.length * remainingEntries) / remainingEntries) + 20),
      remainingLimit - label.length
    );
    const snippet = buildSmartSnippet(entry.fullText, entry.hints, Math.max(40, adaptiveBudget));
    const line = `${label}${snippet}`.slice(0, remainingLimit);
    parts.push(line);
    totalLen += nextSep + line.length;
  }

  return parts.join('\n').slice(0, safeLimit);
}

/**
 * Auditoría semántica y lógica con IA para TODO el bloque generado:
 * comprueba coherencia lógica, fidelidad estricta, polaridad (V/F y EXCEPTO) y distractores.
 * Recibe referencia completa (hasta 5,400 chars con ventana exacta por fragmento) para no descartar preguntas válidas.
 */
async function verifyAndRefineQuestionBatchWithAI(
  validQuestions: Question[],
  rejectedEntries: Array<{ question: Question; reason: string }>,
  sourceText: string,
  difficulty: 'easy' | 'medium' | 'hard',
  chunks?: DocumentChunk[],
  allowedTypes?: {
    multipleChoice?: boolean;
    shortAnswer?: boolean;
    trueFalse?: boolean;
    practical?: boolean;
  },
  signal?: AbortSignal
): Promise<Question[]> {
  const candidates: Array<{ question: Question; preRejectReason?: string }> = [
    ...validQuestions.map((q) => ({ question: q })),
    ...rejectedEntries.slice(0, 2).map((entry) => ({
      question: entry.question,
      preRejectReason: explainStrictGeneratedQuestionLogicalDefect(entry.question) || entry.reason,
    })),
  ];

  if (candidates.length === 0) return [];

  const allowSA = Boolean(allowedTypes?.shortAnswer);
  const compactItems = candidates.map((entry, idx) => {
    const q = entry.question;
    const item: Record<string, unknown> = {
      indice: idx,
      tipo: q.type,
      dificultad: q.difficulty || difficulty,
      concepto: q.topic,
      pregunta: q.question,
    };
    if (q.options && q.options.length > 0) item['opciones'] = q.options;
    if (typeof q.correctIndex === 'number') item['respuesta_correcta_index'] = q.correctIndex;
    if (Array.isArray(q.correctIndices) && q.correctIndices.length > 0) item['indices_correctos'] = q.correctIndices;
    if (Array.isArray(q.matchingPairs) && q.matchingPairs.length > 0) item['pares_emparejamiento'] = q.matchingPairs;
    if (Array.isArray(q.orderingItems) && q.orderingItems.length > 0) item['elementos_ordenados'] = q.orderingItems;
    if (q.templateSentence) item['oracion_plantilla'] = q.templateSentence;
    if (Array.isArray(q.blanksCorrect) && q.blanksCorrect.length > 0) item['huecos_correctos'] = q.blanksCorrect;
    if (q.idealAnswer) item['respuesta_modelo'] = q.idealAnswer.slice(0, 200);
    if (q.sourceExcerpt) item['cita_fuente'] = q.sourceExcerpt.slice(0, 180);
    if (entry.preRejectReason) item['alerta_previa'] = entry.preRejectReason;
    return item;
  });

  const activeTypeHint = allowSA
    ? 'multiple-choice | true-false | matching | ordering | multi-select | drag-drop | short-answer'
    : 'multiple-choice | true-false | matching | ordering | multi-select | drag-drop';

  const systemPrompt = `Eres el Auditor Lógico y Académico estricto de ContraReloj Study.
Revisa CADA pregunta frente al MATERIAL DE REFERENCIA para impedir preguntas ilógicas, ambiguas, contradictorias o mal planteadas.

CRITERIOS:
1. Coherencia y autosuficiencia: sin tautologías ni premisas absurdas.
2. Fidelidad y polaridad estricta: respuesta correcta 100% fiel (revisa Verdadero/Falso, "NO"/"EXCEPTO"/"INCORRECTA" y cifras).
3. Distractores plausibles y excluyentes (en ejercicios matemáticos: sin opciones equivalentes duplicadas como $0.5$ y $\\frac{1}{2}$, y verifica cálculos y signos aunque usen números nuevos inspirados en la fórmula del material).
4. Si tiene "alerta_previa", corrígela o descártala (nunca "ok").
5. Si no es recuperable, usa "estado": "descartar".

${STRICT_LOGIC_AND_MATH_DIRECTIVE}
${SOURCE_FIDELITY_AND_POLARITY_DIRECTIVE}
${ANTI_METADATA_TRIVIA_DIRECTIVE}

RESPONDE ÚNICAMENTE con JSON válido (para las correctas usa solo {"indice": i, "estado": "ok"}):
{
  "evaluaciones": [
    { "indice": 0, "estado": "ok" },
    { "indice": 1, "estado": "corregir", "motivo": "motivo breve", "correccion": { "tipo": "${activeTypeHint}", "concepto_evaluado": "...", "pregunta": "...", "opciones": ["A","B","C","D"], "respuesta_correcta": "A", "explicacion": "..." } },
    { "indice": 2, "estado": "descartar", "motivo": "motivo breve" }
  ]
}`;

  const compactReference = buildCompactAuditReferenceText(
    candidates.map((c) => c.question),
    chunks,
    sourceText,
    3000
  );

  const userPrompt = `REFERENCIA:
${compactReference}

PREGUNTAS (${compactItems.length}):
${JSON.stringify(compactItems)}

Devuelve exactamente ${compactItems.length} evaluaciones en JSON:`;

  try {
    const auditHasMath = /\$[^$]+\$|\\(?:frac|int|sum|lim|partial|nabla|alpha|beta|gamma|delta|theta|sqrt|mathbb|mathcal)\b/.test(
      `${compactReference} ${JSON.stringify(compactItems)}`
    );
    const rawAuditReply = await queryAICompletion(
      [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      true,
      undefined,
      {
        temperature: 0.15,
        max_tokens: 1500,
        maxRetryWaitMs: 6000,
        preferredRole: 'oral',
        preferHighOutputModel: false,
        disableStrictJsonObject: auditHasMath,
        signal,
      }
    );
    const parsedAudit = safeParseAIJSON<any>(rawAuditReply);
    const verdicts = Array.isArray(parsedAudit?.evaluaciones)
      ? (parsedAudit.evaluaciones as SemanticAuditVerdict[])
      : null;

    if (verdicts && verdicts.length > 0) {
      return applySemanticAuditVerdicts(
        candidates.map((c) => c.question),
        verdicts,
        difficulty,
        chunks,
        validQuestions
      );
    }
  } catch (auditErr) {
    console.warn('[verifyAndRefineQuestionBatchWithAI] Auditoría semántica omitida por límite transitorio:', auditErr);
  }

  return validQuestions;
}

/**
 * Motor de Inteligencia Pedagógica ContraReloj Study
 * FASE 1: Análisis profundo del texto (disciplina, naturaleza, anclaje y limpieza).
 * FASE 2: Preguntas de alta calidad con sentido lógico, contexto, distractores inteligentes y retroalimentación trifásica.
 */
function parseShortAnswerPayload(p: any): { idealAnswer: string; keyPoints: string[] } {
  const idealAnswer = String(
    p?.respuesta_modelo ?? p?.idealAnswer ?? p?.respuesta_esperada ?? p?.respuesta_ideal ?? ''
  ).trim();
  const rawPoints = p?.puntos_clave ?? p?.keyPoints;
  const keyPoints: string[] = Array.isArray(rawPoints)
    ? rawPoints.map((k: any) => String(k).trim()).filter(Boolean)
    : typeof rawPoints === 'string' && rawPoints.trim().length > 0
      ? rawPoints.split(/[;\n|]+/).map((k: string) => k.trim()).filter(Boolean)
      : [];
  return { idealAnswer, keyPoints };
}

function isExplicitShortAnswerType(detectedType: string): boolean {
  return (
    detectedType.includes('short-answer') ||
    detectedType.includes('short_answer') ||
    detectedType.includes('respuesta-corta') ||
    detectedType.includes('respuesta_corta') ||
    detectedType === 'abierta'
  );
}

function resolveQuestionDifficulty(
  rawDiff: unknown,
  requested: 'easy' | 'medium' | 'hard' | 'mixed',
  fallbackIdx: number
): 'easy' | 'medium' | 'hard' {
  if (requested !== 'mixed') return requested;
  const norm = String(rawDiff || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  if (norm === 'easy' || norm.includes('facil') || norm.includes('basic')) return 'easy';
  if (norm === 'hard' || norm.includes('dificil') || norm.includes('avanzad') || norm.includes('alta')) return 'hard';
  if (norm === 'medium' || norm.includes('medi') || norm.includes('intermedi')) return 'medium';
  const cycle: Array<'easy' | 'medium' | 'hard'> = ['easy', 'medium', 'hard'];
  return cycle[fallbackIdx % 3];
}

const GROUNDING_STOPWORDS = new Set([
  'sobre', 'entre', 'hacia', 'desde', 'hasta', 'segun', 'contra', 'durante', 'mediante',
  'porque', 'aunque', 'cuando', 'donde', 'como', 'cuales', 'quienes', 'todos', 'todas',
  'otros', 'otras', 'mismo', 'misma', 'estos', 'estas', 'aquel', 'aquella', 'puede',
  'pueden', 'deben', 'tiene', 'tienen', 'siendo', 'haber', 'hacer', 'forma', 'manera',
  'nivel', 'niveles', 'parte', 'partes', 'punto', 'puntos', 'caso', 'casos', 'tipo',
  'tipos', 'clase', 'clases', 'grupo', 'grupos', 'paciente', 'pacientes', 'clinico',
  'clinica', 'clinicos', 'clinicas', 'medico', 'medica', 'estudio', 'estudios',
  'diagnostico', 'diagnostica', 'tratamiento', 'manejo', 'funcion', 'funciones',
  'principal', 'principales', 'general', 'generales', 'especifico', 'especifica',
  'proceso', 'procesos', 'sistema', 'sistemas', 'elemento', 'elementos', 'estructura',
  'estructuras', 'patron', 'patrones', 'evolucion', 'tamano', 'curso', 'edad',
  'imagen', 'imagenes', 'grafico', 'graficos', 'grafica', 'graficas', 'esquema',
  'esquemas', 'tabla', 'tablas', 'figura', 'figuras', 'seccion', 'secciones',
  'diapositiva', 'diapositivas', 'pregunta', 'preguntas', 'respuesta', 'respuestas',
  'opcion', 'opciones', 'verdadero', 'falso', 'correcto', 'correcta', 'incorrecto',
  'incorrecta', 'siguiente', 'siguientes', 'anterior', 'anteriores', 'mayor', 'menor',
  'alta', 'baja', 'largo', 'primera', 'primer', 'segundo', 'segunda', 'tercer',
  'representa', 'muestra', 'indica', 'describe', 'presenta', 'identifica', 'explica',
  'permite', 'produce', 'genera', 'contiene', 'academico', 'academica', 'presentacion',
  'documento', 'archivo', 'material', 'contenido', 'texto', 'fuente',
  // Términos genéricos transversales que no prueban pertenencia disciplinar real:
  'causa', 'causas', 'efecto', 'efectos', 'cambio', 'cambios', 'orden', 'valor', 'valores',
  'punto', 'puntos', 'medio', 'medios', 'mecanismo', 'mecanismos', 'factor', 'factores',
  'relacion', 'relaciones', 'caracteristica', 'caracteristicas', 'manifestacion', 'manifestaciones',
  'criterio', 'criterios', 'complicacion', 'complicaciones', 'sintoma', 'sintomas', 'signo', 'signos',
  'prueba', 'pruebas', 'diferente', 'diferentes', 'importante', 'importantes', 'necesario', 'necesaria',
  'asociacion', 'definicion', 'ejemplo', 'ejemplos', 'propiedad', 'propiedades', 'principio', 'principios',
  'concepto', 'conceptos', 'metodo', 'metodos', 'tecnica', 'tecnicas', 'etapa', 'etapas', 'nivel', 'niveles',
  'fisiologico', 'fisiologica', 'secundario', 'secundaria', 'descrito', 'descrita', 'respuesta', 'forma', 'estado',
]);

const SHORT_TECH_EXCLUDED_UPPER = new Set([
  'NO', 'SI', 'DE', 'LA', 'EL', 'EN', 'AL', 'DEL', 'LOS', 'LAS', 'POR', 'CON', 'SIN', 'MAS', 'QUE', 'UNA', 'UNO',
  'II', 'III', 'IV', 'VI', 'VII', 'VIII', 'IX', 'XI', 'XII', 'PDF', 'URL', 'HTTP', 'HTTPS', 'HTML', 'JSON',
]);

const CURATED_SHORT_TECH_LOWER = new Set([
  'ph', 'atp', 'adn', 'arn', 'ldh', 'fev1', 'fvc', 'epoc', 'vih', 'pib', 'iva', 'imc', 'tas', 'tad',
  'tfg', 'asa', 'ige', 'igg', 'iga', 'igm', 'nadh', 'fadh', 'ampk', 'glp1', 'dpp4', 'sglt', 'saag',
  'ion', 'mol', 'ohm', 'volt', 'watt', 'gen', 'eje', 'area', 'masa', 'onda', 'seno', 'raiz', 'tasa', 'flujo',
]);

function extractGroundingTokens(text: string): Set<string> {
  const tokens = new Set<string>();
  const raw = text || '';
  const acronymMatches = raw.match(/\b(?:pH|HbA1c|[A-Z]{2,4}[0-9]{0,2}|[A-Z][0-9]{1,2})\b/g);
  if (acronymMatches) {
    for (const acr of acronymMatches) {
      if (SHORT_TECH_EXCLUDED_UPPER.has(acr)) continue;
      const normAcr = acr.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      if (normAcr.length >= 2) tokens.add(normAcr);
    }
  }
  const norm = raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ');
  for (const w of norm.split(/\s+/)) {
    if ((w.length >= 5 && !GROUNDING_STOPWORDS.has(w)) || CURATED_SHORT_TECH_LOWER.has(w)) {
      tokens.add(w);
    }
  }
  return tokens;
}

/**
 * Verifica que una pregunta generada comparta vocabulario temático real con el texto fuente
 * para bloquear alucinaciones de otra disciplina (ej. bioquímica dentro de dermatología).
 */
export function isQuestionGroundedInSourceText(q: Question, sourceText: string): boolean {
  const sourceTokens = extractGroundingTokens(sourceText);
  if (sourceTokens.size < 5) return true;

  const isNegativeStem =
    /\b(?:fals[oa]s?|incorrect[oa]s?|equivocad[oa]s?|err[oó]ne[oa]s?|impostor|excepto)\b/i.test(q.question || '') ||
    /\bcual\b[^?]{0,60}\bno\s+(?:es|corresponde|pertenece|cumple|se\s+asocia|forma\s+parte)\b/i.test(q.question || '');

  // En MCQ positivas, anclar SOLO contra enunciado + tema + respuesta correcta (jamás permitir que distractores
  // prestados del documento rescaten una pregunta alucinada). En MCQ negativas ("¿Cuál NO...?"), los distractores
  // son precisamente las afirmaciones verdaderas del documento y deben incluirse en el anclaje.
  let optionParts: string[] = [];
  if (Array.isArray(q.options) && q.options.length > 0) {
    if (q.type === 'multiple-choice') {
      if (isNegativeStem) {
        optionParts = q.options.filter((_, idx) => idx !== q.correctIndex);
      } else if (typeof q.correctIndex === 'number' && q.correctIndex >= 0 && q.correctIndex < q.options.length) {
        optionParts = [q.options[q.correctIndex]];
      }
    } else if (q.type === 'multi-select' && Array.isArray(q.correctIndices) && q.correctIndices.length > 0) {
      if (isNegativeStem) {
        const idxSet = new Set(q.correctIndices);
        optionParts = q.options.filter((_, idx) => !idxSet.has(idx));
      } else {
        optionParts = q.correctIndices.map(i => q.options?.[i] || '').filter(Boolean);
      }
    }
  }

  const qParts: string[] = [
    q.question || '',
    q.topic || '',
    ...optionParts,
    q.idealAnswer || '',
    ...(Array.isArray(q.keyPoints) ? q.keyPoints : []),
    ...(Array.isArray(q.matchingPairs) ? q.matchingPairs.flatMap(p => [p.term, p.definition]) : []),
    ...(Array.isArray(q.orderingItems) ? q.orderingItems : []),
    q.templateSentence || '',
    ...(Array.isArray(q.blanksCorrect) ? q.blanksCorrect : []),
  ];
  const qCombined = qParts.join(' ');
  const qTokens = extractGroundingTokens(qCombined);
  if (qTokens.size === 0) return true;

  const sourceList = Array.from(sourceTokens);
  let matches = 0;
  for (const qt of qTokens) {
    if (sourceTokens.has(qt)) {
      matches++;
    } else if (qt.length >= 7) {
      const stem = qt.slice(0, 6);
      if (sourceList.some(st => st.startsWith(stem) || qt.startsWith(st.slice(0, 6)))) {
        matches++;
      }
    }
    if (matches >= 2) return true;
  }

  // En documentos cortos (5-11 tokens de dominio), exigir >= 1 coincidencia léxica sustantiva
  if (sourceTokens.size < 12 && matches >= 1) {
    return true;
  }

  // En ejercicios matemáticos/cuantitativos con números frescos, aceptar con >= 1 coincidencia
  // léxica o del mismo subdominio cuantitativo (sin debilitar el umbral >= 2 en materias teóricas)
  const srcMath = detectMathDomain({ sampleText: sourceText.slice(0, 5000) });
  const qHasMath = /(?:\$|\\\(|\\\[|\\(?:frac|dfrac|sqrt|int|sum|lim|pi|theta|alpha|beta|times|cdot)|[=^√∫∑πθ])/.test(qCombined);
  if (srcMath.isMathSuggested && qHasMath) {
    if (matches >= 1) return true;
    const qMath = detectMathDomain({ title: q.topic, sampleText: qCombined });
    if (qMath.detectedSubdomains.some(d => srcMath.detectedSubdomains.includes(d))) {
      return true;
    }
  }

  return qTokens.size < 5 && matches >= 1;
}

export interface RawAIQuestionNormalizeContext {
  requestedDifficulty: 'easy' | 'medium' | 'hard' | 'mixed';
  assignedSlot?: { slotNumber: number; chunk: DocumentChunk; difficulty: 'easy' | 'medium' | 'hard' };
  scheduledType?: Question['type'];
  topicFallback: string;
  effectiveChunks?: DocumentChunk[];
  allowShortAnswer?: boolean;
}

function isTemplatePlaceholderTemplateSentence(text?: string): boolean {
  if (!text) return true;
  const norm = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
  if (!norm) return true;
  return (
    /^el\s+\{0\}\s+actua\s+sobre\s+\{1\}\.?$/.test(norm) ||
    /^\{0\}\s+(?:actua|es|son|corresponde|indica)\s+\{1\}\.?$/.test(norm) ||
    /^oracion\s+con\s+\{0\}/.test(norm)
  );
}

function isTemplatePlaceholderToken(text?: string): boolean {
  if (!text) return true;
  const norm = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
  if (!norm) return true;
  return /^(?:termino|concepto|definicion|paso|etapa|afirmacion|alternativa|distractor|texto|punto|clave|opcion)(?:\s+(?:completa|correcto|correcta|\d+|[a-e]))?$/.test(norm);
}

function isTemplatePlaceholderShortAnswerText(ideal: string, keyPoints: string[]): boolean {
  const norm = ideal
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
  const idealIsPlaceholder =
    !norm ||
    /^1-3\s+frases\s+claras\.?$/.test(norm) ||
    /^respuesta\s+modelo\s+concisa/.test(norm);
  const pointsAllPlaceholder = keyPoints.length === 0 || keyPoints.every(kp => isTemplatePlaceholderToken(kp));
  return idealIsPlaceholder && pointsAllPlaceholder;
}

function resolveExplicitAIQuestionType(rawType: string): Question['type'] | null {
  const t = rawType.toLowerCase().trim();
  if (!t) return null;
  if (
    t === 'true-false' ||
    t === 'true_false' ||
    t === 'true/false' ||
    t === 'verdadero-falso' ||
    t === 'verdadero_falso' ||
    t === 'verdadero/falso' ||
    t === 'v/f' ||
    t.includes('true-false') ||
    t.includes('verdadero')
  ) {
    return 'true-false';
  }
  if (
    t === 'multi-select' ||
    t === 'multi_select' ||
    t === 'seleccion-multiple' ||
    t === 'seleccion_multiple' ||
    t.includes('multi-select')
  ) {
    return 'multi-select';
  }
  if (
    t === 'multiple-choice' ||
    t === 'multiple_choice' ||
    t === 'opcion-multiple' ||
    t === 'opcion_multiple' ||
    t === 'mcq' ||
    t.includes('multiple-choice')
  ) {
    return 'multiple-choice';
  }
  if (t === 'matching' || t === 'emparejamiento' || t.includes('matching') || t.includes('emparej')) {
    return 'matching';
  }
  if (
    t === 'ordering' ||
    t === 'order' ||
    t === 'ordenamiento' ||
    t === 'secuencia' ||
    t.includes('order') ||
    t.includes('orden') ||
    t.includes('secuenc')
  ) {
    return 'ordering';
  }
  if (
    t === 'drag-drop' ||
    t === 'drag_drop' ||
    t === 'fill-blank' ||
    t === 'fill_blank' ||
    t === 'fill-in-the-blank' ||
    t === 'huecos' ||
    t === 'completar' ||
    t.includes('drag') ||
    t.includes('fill-blank') ||
    t.includes('fill_blank') ||
    t.includes('hueco') ||
    t.includes('completar') ||
    t.includes('blank')
  ) {
    return 'drag-drop';
  }
  if (isExplicitShortAnswerType(t)) {
    return 'short-answer';
  }
  if (t.includes('image') || t.includes('labeling')) {
    return 'image-labeling';
  }
  return null;
}

function isTrueFalseOptionPair(opts: string[]): boolean {
  if (opts.length !== 2) return false;
  const norms = opts.map(o => normalizeOptionMatchText(o));
  return norms.includes('verdadero') && norms.includes('falso');
}

function isTruncatedOrDummyStem(rawStem: string): boolean {
  const trimmed = rawStem.trim();
  if (!trimmed || trimmed.length < 8) return true;
  if (/^[.\s…¿?¡!:\-,;()\[\]{}"']+$/.test(trimmed)) return true;
  const norm = trimmed
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
  if (
    norm === 'enunciado completo con **termino clave** resaltado' ||
    norm === 'pregunta analitica o concepto especifico' ||
    norm === '¿pregunta analitica o concepto especifico?' ||
    norm === 'pregunta...' ||
    norm === 'pregunta'
  ) {
    return true;
  }
  if (/[\\({[]\s*$/.test(trimmed)) return true;
  return false;
}

function parseRawStringList(val: unknown): string[] | undefined {
  if (Array.isArray(val)) {
    const out = val.map(v => String(v ?? '').trim()).filter(Boolean);
    return out.length > 0 ? out : undefined;
  }
  if (typeof val === 'string' && val.trim()) {
    const out = val.split(',').map(s => s.trim()).filter(Boolean);
    return out.length > 0 ? out : undefined;
  }
  return undefined;
}

interface RawOptionsWithMaps {
  rawSlots: Array<{ origIdx: number; letter: string | null; text: string }>;
  filteredOptions: string[];
  origToFilteredMap: Map<number, number>;
  letterToFilteredMap: Map<string, number>;
}

function extractOptionsWithIndexMaps(p: any, preferMultiSelect: boolean): RawOptionsWithMaps {
  const letters = ['A', 'B', 'C', 'D', 'E', 'F'];
  const rawSlots: Array<{ origIdx: number; letter: string | null; text: string }> = [];

  const multiArr: string[] | null = Array.isArray(p?.opciones_multiples)
    ? p.opciones_multiples.map((o: any) => String(o ?? ''))
    : null;
  const multiIsReal = Boolean(multiArr && multiArr.length >= 2 && !multiArr.every(o => isTemplatePlaceholderToken(o)));
  const optsObj = p?.opciones ?? p?.options;

  const pushFromArray = (arr: unknown[]) => {
    arr.forEach((item, idx) => {
      rawSlots.push({
        origIdx: idx,
        letter: letters[idx] ?? null,
        text: String(item ?? ''),
      });
    });
  };

  const pushFromObject = (obj: Record<string, any>) => {
    letters.forEach((letter, idx) => {
      const lower = letter.toLowerCase();
      const hasKey = letter in obj || lower in obj;
      if (idx < 4 || hasKey) {
        rawSlots.push({
          origIdx: idx,
          letter,
          text: String(obj[letter] ?? obj[lower] ?? ''),
        });
      }
    });
  };

  if (preferMultiSelect && multiIsReal && multiArr) {
    pushFromArray(multiArr);
  } else if (Array.isArray(optsObj) && optsObj.length >= 2) {
    pushFromArray(optsObj);
  } else if (optsObj && typeof optsObj === 'object' && !Array.isArray(optsObj)) {
    pushFromObject(optsObj as Record<string, any>);
  } else if (multiIsReal && multiArr) {
    pushFromArray(multiArr);
  }

  const filteredOptions: string[] = [];
  const origToFilteredMap = new Map<number, number>();
  const letterToFilteredMap = new Map<string, number>();

  for (const slot of rawSlots) {
    const cleanedOpt = slot.text.replace(/«/g, '"').replace(/»/g, '"').trim();
    const isEmptyOrTrailingColon =
      !cleanedOpt ||
      /^(?:las|los)\s+siguientes:?$/i.test(cleanedOpt) ||
      (cleanedOpt.endsWith(':') && cleanedOpt.length < 35);
    if (isEmptyOrTrailingColon) continue;

    const filteredIdx = filteredOptions.length;
    origToFilteredMap.set(slot.origIdx, filteredIdx);
    if (slot.letter) letterToFilteredMap.set(slot.letter, filteredIdx);
    filteredOptions.push(cleanedOpt);
  }

  return { rawSlots, filteredOptions, origToFilteredMap, letterToFilteredMap };
}

/**
 * Normaliza un objeto crudo de pregunta devuelto por la IA en un `Question` válido (o `null` si está truncado/malformado).
 * Resuelve `tipo` una sola vez ignorando campos de plantilla de ejemplo, preserva mapas letra/índice antes de filtrar
 * opciones vacías o terminadas en ':', y evita mutaciones tardías a `true-false` tras barajar opciones.
 */
export function normalizeRawAIQuestionItem(
  rawItem: any,
  idx: number,
  ctx: RawAIQuestionNormalizeContext
): Question | null {
  if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
    return null;
  }
  const p = rawItem;

  // Consumir verificacion_fidelidad: si la propia IA advierte inconsistencia o polaridad invertida, descartar de inmediato
  if (typeof p.verificacion_fidelidad === 'string' && p.verificacion_fidelidad.trim().length > 0) {
    const normFid = p.verificacion_fidelidad
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    if (
      /\b(?:no\s+coincide|contradice|contradictori[oa]|error\s+en\s+la\s+clave|clave\s+incorrecta|polaridad\s+(?:esta\s+)?invertida|inconsistente|no\s+esta\s+en\s+el\s+documento|fuera\s+del\s+documento|no\s+respaldad[oa])\b/i.test(
        normFid
      )
    ) {
      return null;
    }
  }

  const hasExplicitValidDiff =
    typeof (p.dificultad ?? p.difficulty) === 'string' &&
    String(p.dificultad ?? p.difficulty).trim().length > 0;
  const questionDifficulty =
    ctx.requestedDifficulty === 'mixed' && ctx.assignedSlot && !hasExplicitValidDiff
      ? ctx.assignedSlot.difficulty
      : resolveQuestionDifficulty(p.dificultad ?? p.difficulty, ctx.requestedDifficulty, idx);

  const rawTypeStr = String(p.tipo ?? p.type ?? '').toLowerCase().trim();
  const explicitType = resolveExplicitAIQuestionType(rawTypeStr);

  // Limpiar payloads auxiliares descartando valores de plantilla de ejemplo del prompt
  const { idealAnswer: rawIdeal, keyPoints: rawKeyPoints } = parseShortAnswerPayload(p);
  const shortAnswerIsReal = !isTemplatePlaceholderShortAnswerText(rawIdeal, rawKeyPoints);
  const idealAnswerRaw = shortAnswerIsReal ? rawIdeal : '';
  const keyPointsRaw = shortAnswerIsReal ? rawKeyPoints.filter(kp => !isTemplatePlaceholderToken(kp)) : [];

  const rawTpl = String(p.oracion_plantilla ?? p.templateSentence ?? '').trim();
  let templateSentence: string | undefined =
    rawTpl && !isTemplatePlaceholderTemplateSentence(rawTpl) ? rawTpl : undefined;

  const rawBlanksParsed = parseRawStringList(p.huecos_correctos ?? p.blanksCorrect);
  let blanksCorrect: string[] | undefined =
    rawBlanksParsed && !rawBlanksParsed.every(b => isTemplatePlaceholderToken(b))
      ? rawBlanksParsed
      : undefined;

  const rawBankParsed = parseRawStringList(p.banco_palabras ?? p.wordBank);
  let wordBank: string[] | undefined = rawBankParsed
    ? rawBankParsed.filter(w => !isTemplatePlaceholderToken(w))
    : undefined;
  if (wordBank && wordBank.length === 0) wordBank = undefined;

  const rawMatchingSanitized = sanitizeRawMatchingPairs(p.pares_emparejamiento ?? p.matchingPairs);
  const matchingPairsClean =
    rawMatchingSanitized &&
    !rawMatchingSanitized.every(
      pair => isTemplatePlaceholderToken(pair.term) || isTemplatePlaceholderToken(pair.definition)
    )
      ? rawMatchingSanitized
      : undefined;

  const rawOrderingSanitized = sanitizeRawOrderingItems(
    p.elementos_ordenados ?? p.orderingItems ?? p.pasos_ordenados
  );
  const orderingItemsClean =
    rawOrderingSanitized && !rawOrderingSanitized.every(it => isTemplatePlaceholderToken(it))
      ? rawOrderingSanitized
      : undefined;

  const orderingHint =
    typeof (p.pista_orden ?? p.orderingHint) === 'string' && String(p.pista_orden ?? p.orderingHint).trim().length > 0
      ? String(p.pista_orden ?? p.orderingHint).trim()
      : undefined;

  const rawDiagramPairs = Array.isArray(p.etiquetas_diagrama)
    ? p.etiquetas_diagrama
        .map((h: any) => ({
          term: String(h?.etiqueta ?? h?.label ?? '').trim(),
          definition: String(h?.pista ?? h?.hint ?? '').trim(),
        }))
        .filter(
          (pair: { term: string; definition: string }) =>
            !isPlaceholderMatchingValue(pair.term, 'term') &&
            !isPlaceholderMatchingValue(pair.definition, 'definition')
        )
    : [];

  const rawStemText = repairJsonMangledLatex(String(p.pregunta ?? p.question ?? '').trim());
  if (templateSentence) {
    templateSentence = repairJsonMangledLatex(templateSentence);
  }
  if (blanksCorrect) {
    blanksCorrect = blanksCorrect.map(b => repairJsonMangledLatex(b));
  }
  if (wordBank) {
    wordBank = wordBank.map(w => repairJsonMangledLatex(w));
  }
  const hasRealDragDropTemplate = Boolean(templateSentence && hasBlankPlaceholderOutsideMath(templateSentence));
  const hasStemPlaceholders = Boolean(rawStemText && hasBlankPlaceholderOutsideMath(rawStemText));

  // Descartar objetos truncados al final del JSON (sin enunciado ni plantilla fill-blank real)
  if (isTruncatedOrDummyStem(rawStemText) && !hasRealDragDropTemplate) {
    return null;
  }

  // Extraer opciones preservando mapas letra/índice ANTES de filtrar vacías o terminadas en ':'
  const preferMultiFlag = explicitType === 'multi-select';
  const extractedOpts = extractOptionsWithIndexMaps(p, preferMultiFlag);
  const hasMultipleRealOptions =
    extractedOpts.filteredOptions.length >= 3 &&
    !extractedOpts.filteredOptions.every(o => isTemplatePlaceholderToken(o));
  const isTfPairOptions = isTrueFalseOptionPair(extractedOpts.filteredOptions);
  const isSelectionPrompt =
    /\b(cu[aá]l(es)? de (las|los)|selecciona|indica|señala (la|el|cu[aá]l)|de las siguientes|de los siguientes|de las alternativas|todas las siguientes)\b/i.test(
      rawStemText
    );

  const hasValidMatching = Boolean(matchingPairsClean && matchingPairsClean.length >= 2);
  const hasValidOrdering = Boolean(orderingItemsClean && orderingItemsClean.length >= 3);
  const hasValidDragDrop = Boolean(
    (hasRealDragDropTemplate && blanksCorrect && blanksCorrect.length > 0) ||
    (hasStemPlaceholders && blanksCorrect && blanksCorrect.length > 0)
  );
  const hasValidShortAnswer = Boolean(idealAnswerRaw.length >= 5 || keyPointsRaw.length > 0);
  const rawMultiIndices = p.indices_correctos ?? p.respuestas_correctas ?? p.correctIndices;

  // Resolver qType UNA SOLA VEZ: explicit tipo/type manda; heurísticas estructurales solo si falta tipo
  let qType: Question['type'] | null = null;
  let diagramMatchingOverride: { term: string; definition: string }[] | undefined = undefined;

  if (explicitType === 'true-false') {
    qType = !hasMultipleRealOptions && !isSelectionPrompt ? 'true-false' : 'multiple-choice';
  } else if (explicitType === 'matching') {
    if (hasValidMatching) qType = 'matching';
    else if (hasMultipleRealOptions) qType = 'multiple-choice';
  } else if (explicitType === 'ordering') {
    if (hasValidOrdering) qType = 'ordering';
    else if (hasMultipleRealOptions) qType = 'multiple-choice';
  } else if (explicitType === 'drag-drop') {
    if (hasValidDragDrop || hasRealDragDropTemplate) qType = 'drag-drop';
    else if (hasMultipleRealOptions) qType = 'multiple-choice';
  } else if (explicitType === 'multi-select') {
    if (extractedOpts.filteredOptions.length >= 3) qType = 'multi-select';
  } else if (explicitType === 'short-answer') {
    if (ctx.allowShortAnswer === false) {
      qType = hasMultipleRealOptions ? 'multiple-choice' : null;
    } else if (hasValidShortAnswer) {
      qType = 'short-answer';
    } else if (hasMultipleRealOptions) {
      qType = 'multiple-choice';
    }
  } else if (explicitType === 'multiple-choice') {
    if (isTfPairOptions && !isSelectionPrompt) {
      qType = 'true-false';
    } else if (extractedOpts.filteredOptions.length >= 3) {
      qType = 'multiple-choice';
    }
  } else if (explicitType === 'image-labeling') {
    if (rawDiagramPairs.length >= 2) {
      qType = 'matching';
      diagramMatchingOverride = rawDiagramPairs;
    } else if (hasMultipleRealOptions) {
      qType = 'multiple-choice';
    }
  } else {
    // Sin tipo explícito: inferir solo desde payloads reales NO-placeholder
    if (hasValidMatching) qType = 'matching';
    else if (hasValidOrdering) qType = 'ordering';
    else if (hasValidDragDrop) qType = 'drag-drop';
    else if (Array.isArray(rawMultiIndices) && rawMultiIndices.length > 1 && hasMultipleRealOptions) qType = 'multi-select';
    else if (ctx.allowShortAnswer !== false && hasValidShortAnswer && !hasMultipleRealOptions) qType = 'short-answer';
    else if (isTfPairOptions && !isSelectionPrompt) qType = 'true-false';
    else if (extractedOpts.filteredOptions.length >= 3) qType = 'multiple-choice';
    else if (ctx.scheduledType === 'true-false' && p.respuesta_correcta !== undefined && p.respuesta_correcta !== null) {
      qType = 'true-false';
    }
  }

  if (!qType) {
    return null;
  }

  // Re-extraer opciones con preferencia correcta si quedó multi-select desde fallback
  const optsInfo = qType === 'multi-select' && !preferMultiFlag
    ? extractOptionsWithIndexMaps(p, true)
    : extractedOpts;
  const optionsArray =
    qType === 'true-false'
      ? ['Verdadero', 'Falso']
      : qType === 'multiple-choice' || qType === 'multi-select'
      ? optsInfo.filteredOptions
      : [];

  if ((qType === 'multiple-choice' && optionsArray.length < 3) || (qType === 'multi-select' && optionsArray.length < 3)) {
    return null;
  }

  // Resolver correctIndex usando los mapas originales letra->filtrado e índice->filtrado
  const rawAnswerVal = p.respuesta_correcta ?? p.indice_correcto ?? p.correctAnswer;
  let correctIndex = 0;
  if (qType === 'true-false') {
    correctIndex = parseCorrectIndex(rawAnswerVal, ['Verdadero', 'Falso'], 'true-false');
  } else if (qType === 'multiple-choice') {
    if (typeof rawAnswerVal === 'number' && Number.isInteger(rawAnswerVal)) {
      correctIndex = optsInfo.origToFilteredMap.has(rawAnswerVal)
        ? optsInfo.origToFilteredMap.get(rawAnswerVal)!
        : -1;
    } else if (typeof rawAnswerVal === 'boolean') {
      correctIndex = parseCorrectIndex(rawAnswerVal, optionsArray, 'multiple-choice');
    } else {
      const ansStr = String(rawAnswerVal ?? '').trim();
      const token = ansStr ? extractAnswerLetterOrDigitToken(ansStr) : null;
      if (token) {
        if (token.kind === 'letter' && token.letter) {
          if (optsInfo.letterToFilteredMap.has(token.letter)) {
            correctIndex = optsInfo.letterToFilteredMap.get(token.letter)!;
          } else if (token.remainder) {
            correctIndex = matchAnswerTextAgainstOptions(token.remainder, optionsArray);
          } else {
            correctIndex = -1;
          }
        } else {
          let rawIdx = token.rawIndex;
          if (!token.isOneBased && ansStr === '4' && optsInfo.rawSlots.length === 4) {
            rawIdx = 3;
          }
          correctIndex = optsInfo.origToFilteredMap.has(rawIdx)
            ? optsInfo.origToFilteredMap.get(rawIdx)!
            : token.remainder
            ? matchAnswerTextAgainstOptions(token.remainder, optionsArray)
            : -1;
        }
      } else {
        correctIndex = matchAnswerTextAgainstOptions(ansStr, optionsArray);
      }
    }
  }

  // Resolver correctIndices para multi-select preservando mapas letra/índice
  let correctIndices: number[] | undefined = undefined;
  if (qType === 'multi-select') {
    const sourceMultiIndices = rawMultiIndices !== undefined ? rawMultiIndices : p.respuesta_correcta;
    const rawItems = splitRawMultiIndexItems(sourceMultiIndices);
    const rawDistinctCount = new Set(rawItems.map(x => String(x ?? '').trim().toLowerCase())).size;
    const mappedIndices = parseCorrectIndices(
      sourceMultiIndices,
      optionsArray,
      optsInfo.origToFilteredMap,
      optsInfo.letterToFilteredMap
    );
    // Si algún índice correcto fue filtrado por estar vacío/inválido, invalidar para que el validador lo rechace
    correctIndices =
      rawDistinctCount > 0 && mappedIndices.length < rawDistinctCount
        ? [-1]
        : mappedIndices;
  }

  // Barajar opciones ÚNICAMENTE para multiple-choice (jamás mutar qType a true-false después de esto)
  let finalOptions = optionsArray;
  let finalCorrectIndex = correctIndex;
  if (qType === 'multiple-choice') {
    const balanced = shuffleOptionsWithEqualProbability(optionsArray, correctIndex);
    finalOptions = balanced.options;
    finalCorrectIndex = balanced.correctIndex;
  }

  // Consumir verificacion_calculo: si concluye un valor numérico concreto que contradice la opción marcada
  // (y otra opción sí coincide con ese valor), rechazar la pregunta por contradicción interna de cálculo
  if (
    qType === 'multiple-choice' &&
    typeof p.verificacion_calculo === 'string' &&
    p.verificacion_calculo.trim().length >= 4 &&
    finalCorrectIndex >= 0 &&
    finalCorrectIndex < finalOptions.length &&
    !/\b(?:fals[oa]|incorrect[oa]|excepto|no\s+(?:es|corresponde))\b/i.test(rawStemText)
  ) {
    const calcStr = repairJsonMangledLatex(p.verificacion_calculo).trim();
    const eqMatches = Array.from(
      calcStr.matchAll(/(?:=|resultado(?:\s+final)?\s*(?:es|:)?|respuesta(?:\s+final)?\s*(?:es|:)?|vale)\s*\$?\s*([+-]?\d+(?:[.,/]\d+)?)\$?/gi)
    );
    const lastCalcRaw = eqMatches.length > 0 ? eqMatches[eqMatches.length - 1][1] : null;
    const calcVal = lastCalcRaw ? parseSafeNumericExpression(lastCalcRaw) : null;
    const markedVal = parseSafeNumericExpression(finalOptions[finalCorrectIndex]);
    if (calcVal !== null && markedVal !== null) {
      const tol = Math.max(1e-4, Math.abs(calcVal) * 0.02);
      if (Math.abs(markedVal - calcVal) > tol) {
        const anotherOptMatchesCalc = finalOptions.some((opt, oIdx) => {
          if (oIdx === finalCorrectIndex) return false;
          const ov = parseSafeNumericExpression(opt);
          return ov !== null && Math.abs(ov - calcVal) <= tol;
        });
        if (anotherOptMatchesCalc) {
          return null;
        }
      }
    }
  }

  let rawPregunta = stripMetaDocumentReferences(
    rawStemText
      .replace(/[•●▪]/g, '')
      .replace(/«/g, '"')
      .replace(/»/g, '"')
      .replace(/^Análisis Crítico:\s*Evalúa la rigurosidad conceptual de la siguiente proposición:\s*/i, '')
      .replace(/^Análisis Crítico:\s*Evalúa si la siguiente proposición es fidedigna o incurre en error conceptual:\s*/i, '')
      .replace(/^Evalúa la veracidad de la siguiente afirmación fundamental(?:\s+según el texto)?:\s*/i, '')
      .replace(/^Evalúa la veracidad de la siguiente afirmación:\s*/i, '')
  );

  if (qType === 'true-false') {
    const match = rawPregunta.match(
      /^(?:¿\s*)?(?:cu[aá]l de las siguientes opciones\s+describe con mayor precisi[oó]n a|es verdadero o falso que|es correcto afirmar que)\s*["“](.+?)["”]\s*\??$/i
    );
    if (match && match[1] && match[1].trim().length >= 24 && match[1].trim().split(/\s+/).length >= 5) {
      rawPregunta = `"${match[1].trim()}"`;
    }
  } else if (qType === 'multiple-choice' && !rawPregunta.includes('?')) {
    const stemWords = rawPregunta.split(/\s+/).filter(Boolean);
    const endsWithPunct = /[.!?:]\s*$/.test(rawPregunta);
    const startsWithDirectiveOrQuestion =
      /^(identifica|identifique|selecciona|seleccione|indica|indique|señala|señale|determina|determine|marca|marque|elige|elija|empareja|ordena|completa|explica|explique|menciona|mencione|describe|describa|compara|compare|analiza|analice|evalúa|evalua|cuál|cual|qué|que|cómo|como|dónde|donde|por qué|por que|cuándo|cuando|en qué|de qué|a qué|respecto|acerca|sobre|en relación|con relación)\b/i.test(
        rawPregunta
      );
    if (stemWords.length <= 9 && !endsWithPunct && !startsWithDirectiveOrQuestion && rawPregunta.length > 0) {
      rawPregunta = `¿Cuál de las siguientes opciones describe con mayor precisión a ${rawPregunta}?`;
    }
  }

  const contexto = stripMetaDocumentReferences(
    String(p.contexto_o_enunciado || '').trim()
      .replace(/[•●▪]/g, '')
      .replace(/«/g, '"')
      .replace(/»/g, '"')
  );
  const isCase = Boolean(
    p.longitud_enunciado === 'extenso_caso' ||
    p.longitud_enunciado === 'medio_largo' ||
    p.es_caso ||
    p.es_caso_o_escenario ||
    /\b(caso\s+(clínico|práctico|jurídico|real)|supuesto\s+de\s+hecho|paciente\s+de|viñeta\s+clínica|escenario\s+práctico)\b/i.test(`${contexto} ${rawPregunta}`)
  );

  let fullQuestion = combineCaseContextAndQuestion(contexto, rawPregunta, isCase);

  // Normalización específica exclusivamente para drag-drop (paridad estricta 1-a-1, cero distractores inventados)
  if (qType === 'drag-drop') {
    if (!templateSentence && hasBlankPlaceholderOutsideMath(fullQuestion)) {
      templateSentence = fullQuestion;
    }
    if (!fullQuestion || hasBlankPlaceholderOutsideMath(fullQuestion)) {
      const topicLabel = p.concepto_evaluado ? ` sobre **${String(p.concepto_evaluado).trim()}**` : '';
      fullQuestion = `Completa los espacios en blanco${topicLabel} del siguiente enunciado:`;
    }
    if (!templateSentence) {
      return null;
    }
    const distinctSlotIndices = Array.from(
      new Set(
        splitTemplateByBlanksOutsideMath(templateSentence)
          .filter((seg): seg is { type: 'blank'; slotIdx: number } => seg.type === 'blank')
          .map(seg => seg.slotIdx)
      )
    )
      .filter(idx => idx >= 0)
      .sort((a, b) => a - b);

    const isContiguousSlots =
      distinctSlotIndices.length > 0 && distinctSlotIndices.every((idx, pos) => idx === pos);
    if (!isContiguousSlots || !blanksCorrect || blanksCorrect.length !== distinctSlotIndices.length) {
      return null;
    }

    const initialBank: string[] = Array.isArray(wordBank)
      ? wordBank.filter(item => item && !isPlaceholderOption(item))
      : [];
    const finalWordBank: string[] = [];

    const neededCounts = new Map<string, number>();
    blanksCorrect.forEach(b => {
      if (b) {
        const key = String(b).trim().toLowerCase();
        neededCounts.set(key, (neededCounts.get(key) || 0) + 1);
      }
    });

    const initialCounts = new Map<string, number>();
    initialBank.forEach(item => {
      const cleanItem = String(item).trim();
      const key = cleanItem.toLowerCase();
      initialCounts.set(key, (initialCounts.get(key) || 0) + 1);
      finalWordBank.push(cleanItem);
    });

    neededCounts.forEach((needed, key) => {
      const current = initialCounts.get(key) || 0;
      if (current < needed) {
        const originalVal = blanksCorrect!.find(b => b && String(b).trim().toLowerCase() === key) || key;
        for (let i = 0; i < (needed - current); i++) {
          finalWordBank.push(String(originalVal).trim());
        }
      }
    });

    const targetBankSize = blanksCorrect.length + 2;
    if (finalWordBank.length < targetBankSize && ctx.effectiveChunks && ctx.effectiveChunks.length > 0) {
      const stripAccentsLower = (s: string) =>
        s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      const DRAG_DROP_BANNED_DISTRACTORS = new Set([
        'durante', 'mediante', 'embargo', 'ademas', 'aunque', 'porque', 'donde', 'cuando', 'mientras',
        'siempre', 'nunca', 'jamas', 'puede', 'pueden', 'debe', 'deben', 'tiene', 'tienen', 'existe', 'existen',
        'ocurre', 'ocurren', 'permite', 'permiten', 'presenta', 'presentan', 'produce', 'producen',
        'genera', 'generan', 'realiza', 'realizan', 'actua', 'actuan', 'forma', 'forman', 'intervienen', 'interviene',
        'contiene', 'contienen', 'requiere', 'requieren', 'provoca', 'provocan', 'resulta', 'resultan',
        'indica', 'indican', 'muestra', 'muestran', 'describe', 'describen', 'establece', 'establecen',
        'complejos', 'complejas', 'complejo', 'compleja', 'diferentes', 'diversos', 'diversas', 'multiples',
        'varios', 'varias', 'ambos', 'ambas', 'otros', 'otras', 'todos', 'todas', 'mismo', 'misma',
        'propio', 'propia', 'siguiente', 'siguientes', 'anterior', 'anteriores', 'primero', 'primera',
        'segundo', 'segunda', 'tercero', 'tercera', 'ultimo', 'ultima', 'mayor', 'menor', 'mejor', 'peor',
        'respecto', 'acerca', 'sobre', 'entre', 'desde', 'hacia', 'hasta', 'segun', 'contra', 'traves',
      ]);
      const tplNorm = stripAccentsLower(templateSentence);
      const existingNorm = new Set(finalWordBank.map(stripAccentsLower));
      const sourceBlob = ctx.effectiveChunks.map(c => c.text || '').join(' ');
      const words = sourceBlob.match(/[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]{5,22}/g) || [];
      for (const rawW of words) {
        if (finalWordBank.length >= targetBankSize) break;
        const normW = stripAccentsLower(rawW);
        if (
          GROUNDING_STOPWORDS.has(normW) ||
          DRAG_DROP_BANNED_DISTRACTORS.has(normW) ||
          /(?:aban|aron|ieron|iendo|ando|vienen|tienen|hacen|pueden|deben|siguen|sirven|fungen)$/.test(normW) ||
          tplNorm.includes(normW) ||
          existingNorm.has(normW)
        ) {
          continue;
        }
        existingNorm.add(normW);
        finalWordBank.push(rawW.toLowerCase());
      }
    }

    if (finalWordBank.length < blanksCorrect.length + 1) {
      return null;
    }
    wordBank = finalWordBank.sort(() => Math.random() - 0.5);
  } else {
    // Limpiar campos ajenos para evitar contaminación entre tipos
    templateSentence = undefined;
    blanksCorrect = undefined;
    wordBank = undefined;
  }

  fullQuestion = enforceQuestionLengthLimit(fullQuestion, isCase);

  const finalMatchingPairs =
    qType === 'matching' ? (diagramMatchingOverride ?? matchingPairsClean) : undefined;
  const finalOrderingItems = qType === 'ordering' ? orderingItemsClean : undefined;
  const finalOrderingHint = qType === 'ordering' ? orderingHint : undefined;
  const finalIdealAnswer = qType === 'short-answer' ? idealAnswerRaw : undefined;
  const finalKeyPoints = qType === 'short-answer' && keyPointsRaw.length > 0 ? keyPointsRaw : undefined;

  const correctAnswerString = buildFormatAwareAnswerSummary({
    qType,
    options: finalOptions,
    correctIndex: finalCorrectIndex,
    correctIndices,
    matchingPairs: finalMatchingPairs,
    orderingItems: finalOrderingItems,
    templateSentence,
    blanksCorrect,
    rawCorrectFlag: rawAnswerVal,
    idealAnswer: finalIdealAnswer,
  });

  const sourceExcerpt: string | undefined = verifyQuoteAgainstSource(
    p.cita_textual_exacta,
    ctx.effectiveChunks
  );

  const query = String(
    p.retroalimentacion?.busqueda_google?.consulta ||
    (p.concepto_evaluado ? `${p.concepto_evaluado}` : rawStemText || ctx.topicFallback || 'Fundamento conceptual')
  ).trim();

  const distractors = finalOptions ? finalOptions.filter((_, i) => i !== finalCorrectIndex) : [];

  const directExplanation =
    String(
      p.explicacion ??
      p.explanation ??
      p.justificacion ??
      p.fundamento ??
      ''
    ).trim() || undefined;

  const assignedChunkObj =
    ctx.assignedSlot?.chunk ||
    (p.chunk_id_origen
      ? ctx.effectiveChunks?.find(c => c.id === p.chunk_id_origen)
      : undefined) ||
    ctx.effectiveChunks?.[0];

  const { explanation, googleOverview } = formatTheaSearchOverview(p.retroalimentacion, query, {
    question: fullQuestion,
    correctAnswer: correctAnswerString,
    topic: ctx.topicFallback,
    concept: p.concepto_evaluado,
    sourceExcerpt,
    directExplanation,
    fallbackChunkText: assignedChunkObj?.text,
    distractors,
    options: finalOptions,
    type: qType,
  });

  return bindQuestionRagMetadata(
    {
      id: `q-pedagogical-${questionDifficulty}-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
      type: qType,
      difficulty: questionDifficulty,
      topic: String(p.concepto_evaluado || ctx.topicFallback).trim(),
      question: fullQuestion || 'Pregunta pedagógica de evaluación.',
      options: qType === 'true-false' ? ['Verdadero', 'Falso'] : (qType === 'multiple-choice' || qType === 'multi-select') ? finalOptions : [],
      correctIndex: finalCorrectIndex,
      correctIndices,
      matchingPairs: finalMatchingPairs,
      orderingItems: finalOrderingItems,
      orderingHint: finalOrderingHint,
      templateSentence,
      blanksCorrect,
      wordBank,
      idealAnswer: finalIdealAnswer,
      keyPoints: finalKeyPoints,
      explanation,
      googleOverview,
      sourceChunkId: p.chunk_id_origen || ctx.assignedSlot?.chunk.id || undefined,
      sourceExcerpt,
    },
    ctx.effectiveChunks
  );
}

export async function generateAIPedagogicalQuestions(
  rawText: string,
  count: number = 10,
  difficulty: 'easy' | 'medium' | 'hard' | 'mixed' = 'medium',
  chunks?: DocumentChunk[],
  sectionMeta?: {
    sectionIndex: number;
    totalSections: number;
    sectionTitle?: string;
    keyConcepts?: string[];
    pageRange?: string;
  },
  excludedTopics?: string[],
  existingQuestionStems?: string[],
  kitContext?: {
    title?: string;
    category?: string;
  },
  slotPlan?: PerQuestionChunkPlan,
  customOptions?: {
    customDirections?: string;
    revisitRound?: number;
    allowedTypes?: {
      multipleChoice?: boolean;
      shortAnswer?: boolean;
      trueFalse?: boolean;
      practical?: boolean;
    };
    enableSemanticAudit?: boolean;
    maxTokens?: number;
    signal?: AbortSignal;
    levelPrecisionDirective?: string;
  }
): Promise<Question[]> {
  const settings = getAISettings();
  if (!settings.enabled) {
    throw new Error('La integración de IA está desactivada en la configuración.');
  }

  const difficultyDirectives: Record<'easy' | 'medium' | 'hard' | 'mixed', string> = {
    easy: 'FÁCIL: fundamentos, definiciones operativas y principios clave con 3 distractores afines.',
    medium: 'MEDIO: aplicación práctica, causa-efecto o deducción con contexto breve previo.',
    hard: 'DIFÍCIL: casos complejos, diagnóstico diferencial o excepciones finas con distractores sutiles.',
    mixed: 'MIXTO: mezcla equilibrada de easy, medium y hard declarando "dificultad" en cada pregunta.',
  };

  const langDetection = detectDocumentLanguage(rawText);
  const translationDirective = getSpanishTranslationDirective(langDetection.detectedLanguage);

  const allowed = customOptions?.allowedTypes;
  const allowMC = !allowed || allowed.multipleChoice !== false;
  const allowTF = !allowed || allowed.trueFalse !== false;
  const allowPractical = !allowed || allowed.practical !== false;
  const allowSA = Boolean(allowed?.shortAnswer); // Por defecto false salvo activación explícita

  const allowedTypeBlock: string[] = [];
  if (allowMC) {
    allowedTypeBlock.push('- "multiple-choice" (~45%, ~20% falsa/EXCEPTO): añade SOLO "opciones":{"A":"...","B":"...","C":"...","D":"..."} y "respuesta_correcta":"A"|"B"|"C"|"D".');
  }
  if (allowTF) {
    allowedTypeBlock.push('- "true-false": afirmación declarativa fiel o alteración deliberada (~50/50); añade SOLO "opciones":{"A":"Verdadero","B":"Falso"} y "respuesta_correcta":"A"|"B".');
  }
  if (allowPractical) {
    allowedTypeBlock.push('- "matching": añade SOLO "pares_emparejamiento":[{"termino":"1-4 palabras","definicion":"5-20 palabras"}] (3-4 pares).');
    allowedTypeBlock.push('- "ordering": añade SOLO "elementos_ordenados":["...","...","..."] (3-5 pasos sin números) y "pista_orden":"...".');
    allowedTypeBlock.push('- "drag-drop": añade SOLO "oracion_plantilla" (con {0},{1} fuera de $...$), "huecos_correctos":["..."] y "banco_palabras":["..."].');
    allowedTypeBlock.push('- "multi-select": añade SOLO "opciones_multiples":["..."] (4-5 afirmaciones) e "indices_correctos":[0,2].');
  }
  if (allowSA) {
    allowedTypeBlock.push('- "short-answer": añade SOLO "respuesta_modelo":"1-3 frases" y "puntos_clave":["..."] (2-4 conceptos).');
  }
  if (allowedTypeBlock.length === 0) {
    allowedTypeBlock.push('- "multiple-choice": añade SOLO "opciones":{"A":"...","B":"...","C":"...","D":"..."} y "respuesta_correcta":"A"|"B"|"C"|"D".');
  }

  const allowedList: string[] = [];
  if (allowMC) allowedList.push('"multiple-choice"');
  if (allowTF) allowedList.push('"true-false"');
  if (allowPractical) allowedList.push('"matching"', '"ordering"', '"drag-drop"', '"multi-select"');
  if (allowSA) allowedList.push('"short-answer"');
  const activeTypeNames = allowedList.length > 0 ? allowedList.join(' | ').replace(/"/g, '') : 'multiple-choice';

  const hasSlotPlan = Boolean(slotPlan && slotPlan.slots.length > 0 && slotPlan.compactSourceText.trim().length > 0);
  const effectiveCount = hasSlotPlan ? slotPlan!.slots.length : count;
  const effectiveChunks = hasSlotPlan && slotPlan!.selectedChunks.length > 0 ? slotPlan!.selectedChunks : chunks;
  const allReferenceChunks = chunks && chunks.length > 0 ? chunks : effectiveChunks;

  const cleanedRawText = stripNonAcademicSlideNoise(rawText);
  let sourceRepresentation = '';
  if (hasSlotPlan) {
    sourceRepresentation = slotPlan!.compactSourceText;
  } else if (sectionMeta && cleanedRawText) {
    sourceRepresentation = cleanedRawText.slice(0, 4800);
  } else if (effectiveChunks && effectiveChunks.length > 0) {
    sourceRepresentation = formatChunksWithinBudget(effectiveChunks, 4800);
  } else {
    sourceRepresentation = sampleDocumentBalanced(cleanedRawText, 4800);
  }

  const effectiveSourceAlpha = stripNonAcademicSlideNoise(sourceRepresentation)
    .replace(/\[FRAGMENTO[^\]]*\]/g, '')
    .replace(/[^a-zA-Z0-9áéíóúüñÁÉÍÓÚÜÑ]/g, '');
  if (effectiveSourceAlpha.length < 60) {
    return [];
  }

  const mathProfile = detectMathDomain({
    title: kitContext?.title,
    category: kitContext?.category,
    targetTopic: sectionMeta?.sectionTitle,
    customDirections: customOptions?.customDirections,
    sampleText: sourceRepresentation,
  });
  const mathDirective = buildMathPromptDirective(mathProfile, 'smart-study');
  if (mathProfile.isMathSuggested && sourceRepresentation.length > 4000) {
    // Si usamos `slotPlan` con bloques `[chk-i]`, compactar proporcionalmente cada bloque para NO amputar los últimos slots (ej. `[chk-7]`)
    if (hasSlotPlan && sourceRepresentation.includes('\n\n---\n\n')) {
      const blocks = sourceRepresentation.split('\n\n---\n\n');
      const sepTotal = Math.max(0, blocks.length - 1) * 7;
      const perBlockBudget = Math.max(220, Math.floor((4000 - sepTotal) / Math.max(1, blocks.length)));
      sourceRepresentation = blocks.map(b => {
        if (b.length <= perBlockBudget) return b;
        const headerEnd = b.indexOf('\n');
        if (headerEnd > 0 && headerEnd < 180) {
          const header = b.slice(0, headerEnd + 1);
          const bodyBudget = Math.max(120, perBlockBudget - header.length);
          return header + sliceChunkWindowCleanly(b.slice(headerEnd + 1), 0, bodyBudget);
        }
        return sliceChunkWindowCleanly(b, 0, perBlockBudget);
      }).join('\n\n---\n\n');
    } else {
      sourceRepresentation = sliceChunkWindowCleanly(sourceRepresentation, 0, 4000);
    }
  }

  const systemPrompt = `Motor pedagógico ContraReloj Study. Genera preguntas académicas precisas, variadas y fieles al material.
${translationDirective}

REGLAS:
1. Sin metadatos/autores/editorial/portadas/ISBN/códigos internos ("chk-...", "fragmento", "página X", "diapositiva X"). Casos clínicos/prácticos autosuficientes ANTES de "¿?".
2. Dificultad: ${difficultyDirectives[difficulty]}
3. SOLO formatos permitidos (incluye ÚNICAMENTE los campos de su tipo):
${allowedTypeBlock.join('\n')}
4. Diversidad: asigna "chunk_id_origen", "concepto_evaluado" granular y "angulo_cognitivo" distinto por pregunta (definicion|mecanismo|caso_practico|comparacion|dato_exacto|excepcion|secuencia).
5. Cero muletillas ("según el texto/material"), cero opciones A/B/C/D en "pregunta", cero placeholders, cero comillas «», cero tautologías circulares, cero "Todas/Ninguna/Ambas". En MC, 4 opciones de longitud similar (±25%).
6. Fidelidad y polaridad: el documento manda; prohibido invertir dirección/cifras. En V/F: A solo si es fiel, B solo si introduces alteración deliberada (sin proposiciones mitad ciertas/mitad falsas). En negativas (NO/EXCEPTO/INCORRECTO): 3 verdaderas y 1 única falsa. En cocientes clínicos (Light, FEV1/FVC, SAAG), calcula antes y evita valores frontera (±0.03).${mathDirective}${
    kitContext?.title || kitContext?.category
      ? `\nContexto: "${kitContext?.title || 'Material'}" (${kitContext?.category || 'General'}).`
      : ''
  }

JSON ESTRICTO (sin texto extra):
{"analisis_del_documento":{"disciplina_detectada":"...","tema_central":"..."},"preguntas":[{"id":1,"chunk_id_origen":"chk-0","dificultad":"easy|medium|hard","angulo_cognitivo":"definicion","tipo":"${activeTypeNames}","concepto_evaluado":"Subtema distinto",${mathProfile.isMathSuggested ? '"verificacion_calculo":"Cálculo paso a paso",' : ''}"pregunta":"Enunciado directo","opciones":{"A":"...","B":"...","C":"...","D":"..."},"respuesta_correcta":"A","cita_textual_exacta":"Cita literal breve (8-18 palabras)","retroalimentacion":{"busqueda_google":{"consulta":"Consulta breve","tres_vinetas":["Confirmación directa.","Mecanismo o principio.","Por qué se descartan distractores."],"termino_imagen":"clave diagrama"}}}]}`;

  const sectionDirective = sectionMeta
    ? `\n- SECCIÓN TEMÁTICA ASIGNADA:
  * Estás analizando específicamente la Parte ${sectionMeta.sectionIndex} de ${sectionMeta.totalSections}: "${sectionMeta.sectionTitle || 'Sección Temática'}"${sectionMeta.pageRange ? ` (Páginas/Diapositivas: ${sectionMeta.pageRange})` : ''}.${sectionMeta.keyConcepts && sectionMeta.keyConcepts.length > 0 ? `\n  * Ejes conceptuales clave de esta sección: ${sectionMeta.keyConcepts.join(', ')}` : ''}
  * OBLIGATORIO: Formula TODAS las preguntas de este lote basándote EXCLUSIVAMENTE en los datos, conceptos, mecanismos y elementos explicados en ESTA sección del documento, priorizando los fragmentos marcados como [FRAGMENTO PRIORITARIO SIN EVALUAR].
  * PROHIBICIÓN: Queda TERMINANTEMENTE PROHIBIDO tomar conceptos de otras partes o formular preguntas sobre temas genéricos ya vistos.`
    : '';

  const exclusionDirective = excludedTopics && excludedTopics.length > 0
    ? `\n- CONCEPTOS YA EVALUADOS (PROHIBIDO REPETIR): ${excludedTopics.slice(hasSlotPlan ? -10 : -20).join(', ')}`
    : '';

  const stemsDirective = existingQuestionStems && existingQuestionStems.length > 0
    ? `\n- ENUNCIADOS RECIENTES (PROHIBIDO REFORMULAR): ${existingQuestionStems
        .slice(hasSlotPlan ? -6 : -12)
        .map(s => `"${s.replace(/\s+/g, ' ').trim().slice(0, hasSlotPlan ? 60 : 75)}"`)
        .join(' | ')}`
    : '';

  const slotPlanDirective = hasSlotPlan ? slotPlan!.promptDirective : '';
  const customDirectionsDirective = buildCustomDirectionsDirective(
    customOptions?.customDirections,
    customOptions?.revisitRound
  );
  const precisionDirectiveNote = customOptions?.levelPrecisionDirective
    ? `\n- CALIBRACIÓN PEDAGÓGICA ESPECÍFICA:\n${customOptions.levelPrecisionDirective}`
    : '';
  const mathUserNote = mathProfile.isMathSuggested
    ? `\n- ENFOQUE CUANTITATIVO ACTIVO (${mathProfile.detectedSubdomains.join(', ')}): ~${Math.round(mathProfile.exerciseTargetRatio * 100)}% del lote DEBE consistir en ejercicios prácticos resolubles con cálculo/despeje y formato KaTeX (\`$...$\` / \`$$...$$\`) en enunciado, opciones y explicación paso a paso.`
    : '';
  const allowedTypesDirective = `\n- FORMATOS PERMITIDOS EXCLUSIVAMENTE (en español, cero meta-referencias): ${allowedList.length > 0 ? allowedList.join(', ') : '"multiple-choice"'}.`;

  const userPrompt = `MATERIAL DE ESTUDIO:
${sourceRepresentation}

PARÁMETROS:
- Cantidad exacta: ${effectiveCount} preguntas | Nivel: ${difficulty.toUpperCase()}${sectionDirective}${slotPlanDirective}${precisionDirectiveNote}${customDirectionsDirective}${mathUserNote}${allowedTypesDirective}${exclusionDirective}${stemsDirective}
- Distribuye las preguntas entre todos los fragmentos sin concentrarte en el inicio. Usa español académico 100% directo sobre la disciplina.

Genera el JSON estricto:`;

  try {
    const hasLatexInSource = /\$[^$]+\$|\\(?:frac|int|sum|lim|partial|nabla|alpha|beta|gamma|delta|theta|sqrt|mathbb|mathcal|left|right)\b/.test(sourceRepresentation);
    const disableStrictJsonObject = mathProfile.isMathSuggested || hasLatexInSource;
    const targetMaxTokens =
      customOptions?.maxTokens ??
      (effectiveCount >= 8 ? 3000 : effectiveCount >= 6 ? 2500 : effectiveCount >= 4 ? 2000 : 1600);
    const rawResponse = await queryAICompletion(
      [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      true,
      undefined,
      {
        max_tokens: targetMaxTokens,
        preferHighOutputModel: false,
        disableStrictJsonObject,
        signal: customOptions?.signal,
      }
    );

    const extractParsedQuestionsArray = (parsedObj: any): any[] | null => {
      if (Array.isArray(parsedObj)) return parsedObj.length > 0 ? parsedObj : null;
      if (Array.isArray(parsedObj?.preguntas) && parsedObj.preguntas.length > 0) return parsedObj.preguntas;
      if (Array.isArray(parsedObj?.questions) && parsedObj.questions.length > 0) return parsedObj.questions;
      if (Array.isArray(parsedObj?.items) && parsedObj.items.length > 0) return parsedObj.items;
      return null;
    };

    // Extracción tolerante y robusta de JSON unificada + 1 reintento en ruta alterna ante respuesta vacía/no-JSON
    const parsed = safeParseAIJSON<any>(rawResponse);
    let finalParsed = parsed;
    let parsedQuestions = extractParsedQuestionsArray(parsed);

    if (!parsedQuestions && !customOptions?.signal?.aborted && !getGroqQuotaGateStatus(false).allInCooldown) {
      const recoveryRaw = await queryAICompletion(
        [
          { role: 'system', content: systemPrompt },
          {
            role: 'user',
            content: `${userPrompt}\n\nIMPORTANTE: Responde ÚNICAMENTE con un objeto JSON válido que comience por {"preguntas":[...]} sin texto ni razonamiento previo.`,
          },
        ],
        true,
        undefined,
        {
          preferredRole: 'oral',
          max_tokens: targetMaxTokens,
          preferHighOutputModel: false,
          disableStrictJsonObject,
          signal: customOptions?.signal,
        }
      ).catch(() => '');
      const recovered = recoveryRaw ? safeParseAIJSON<any>(recoveryRaw) : null;
      const recoveredQs = extractParsedQuestionsArray(recovered);
      if (recoveredQs) {
        finalParsed = recovered;
        parsedQuestions = recoveredQs;
      }
    }

    if (!parsedQuestions || parsedQuestions.length === 0) {
      throw new Error('El modelo de IA devolvió un JSON sin lista de preguntas.');
    }

    const topicFallback = finalParsed?.analisis_del_documento?.tema_central || 'Conceptos Fundamentales';

    const usedSlotIndices = new Set<number>();
    const resolveAssignedSlot = (rawItem: any): PerQuestionChunkPlan['slots'][number] | undefined => {
      if (!hasSlotPlan || !slotPlan?.slots?.length) return undefined;
      const rawCid = String(rawItem?.chunk_id_origen || '').trim();
      if (rawCid) {
        const unusedExactIdx = slotPlan.slots.findIndex((s, i) => !usedSlotIndices.has(i) && s.chunk.id === rawCid);
        if (unusedExactIdx !== -1) {
          usedSlotIndices.add(unusedExactIdx);
          return slotPlan.slots[unusedExactIdx];
        }
        const anyExact = slotPlan.slots.find(s => s.chunk.id === rawCid);
        if (anyExact) return anyExact;
      }
      const itemTokens = extractGroundingTokens(
        `${rawItem?.concepto_evaluado || ''} ${rawItem?.pregunta || ''} ${rawItem?.oracion_plantilla || ''}`
      );
      if (itemTokens.size > 0) {
        let bestIdx = -1;
        let bestHits = 0;
        for (let i = 0; i < slotPlan.slots.length; i++) {
          const slotTokens = extractGroundingTokens(slotPlan.slots[i].chunk.text || '');
          let hits = 0;
          for (const t of itemTokens) {
            if (slotTokens.has(t)) hits++;
          }
          const bonus = !usedSlotIndices.has(i) ? 0.25 : 0;
          if (hits >= 2 && hits + bonus > bestHits) {
            bestHits = hits + bonus;
            bestIdx = i;
          }
        }
        if (bestIdx !== -1) {
          usedSlotIndices.add(bestIdx);
          return slotPlan.slots[bestIdx];
        }
      }
      return undefined;
    };

    const mappedQuestions: Question[] = parsedQuestions
      .map((p: any, idx: number) =>
        normalizeRawAIQuestionItem(p, idx, {
          requestedDifficulty: difficulty,
          assignedSlot: resolveAssignedSlot(p),
          topicFallback,
          effectiveChunks: allReferenceChunks,
          allowShortAnswer: allowSA,
        })
      )
      .filter((q): q is Question => q !== null);

    // Auditoría determinista estricta (< 2ms) SIEMPRE activa;
    // la 2ª llamada LLM de reparación semántica solo se ejecuta si el validador determinista detectó defectos que dejan el lote corto,
    // evitando duplicar latencia y desbordar los 8,000 TPM de Groq en lotes ya limpios.
    const preAudit = auditAndFilterGeneratedQuestions(mappedQuestions);
    const minHealthyWithoutRepair = Math.min(4, Math.max(2, Math.ceil(effectiveCount * 0.6)));
    const shouldRunSemanticAudit =
      customOptions?.enableSemanticAudit !== false &&
      preAudit.rejected.length > 0 &&
      preAudit.valid.length < minHealthyWithoutRepair &&
      !getGroqQuotaGateStatus(false).allInCooldown;
    const auditedQuestions = shouldRunSemanticAudit
      ? await verifyAndRefineQuestionBatchWithAI(
          preAudit.valid,
          preAudit.rejected,
          sourceRepresentation,
          difficulty === 'mixed' ? 'medium' : difficulty,
          allReferenceChunks,
          customOptions?.allowedTypes,
          customOptions?.signal
        )
      : preAudit.valid;
    const groundingSource = `${sourceRepresentation}\n${(allReferenceChunks || []).map(c => c.text).join('\n')}`;
    const groundedQuestions = auditedQuestions.filter(q => {
      const ok = isQuestionGroundedInSourceText(q, groundingSource);
      if (!ok) {
        console.warn(`[ContraReloj Study AI Engine] Pregunta descartada por falta de anclaje temático con la materia (${q.id}): ${q.question}`);
      }
      return ok;
    });
    const compliantQuestions = groundedQuestions;
    const typeFiltered = customOptions?.allowedTypes
      ? filterQuestionsByTypeFilters(compliantQuestions, customOptions.allowedTypes)
      : compliantQuestions;
    // Filtro estricto de tipos: nunca devolver tipos desactivados por el usuario como fallback silencioso
    const poolToReturn = customOptions?.allowedTypes ? typeFiltered : compliantQuestions;
    const maxPerChunkInBatch = computeMaxPerChunkForBatch(allReferenceChunks?.length || 0, effectiveCount);
    const cappedBatch = deduplicateAndDiversifyQuestions(poolToReturn, [], {
      kitTitle: kitContext?.title,
      maxPerChunk: maxPerChunkInBatch,
    });
    if (cappedBatch.length < Math.min(3, poolToReturn.length)) {
      return deduplicateAndDiversifyQuestions(poolToReturn, [], {
        kitTitle: kitContext?.title,
      });
    }
    return cappedBatch;
  } catch (err: unknown) {
    if ((err as { name?: string })?.name === 'AbortError' || customOptions?.signal?.aborted) {
      throw err;
    }
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[ContraReloj Study AI Engine] Error generando preguntas (${difficulty}):`, msg);
    throw new Error(`Fallo en llamada a IA (${difficulty}): ${msg}`);
  }
}

/**
 * Genera un lote de preguntas pedagógicas por IA garantizando:
 * 1. PARTICIÓN SECUENCIAL POR PARTES DEL DOCUMENTO: El documento se divide en 4-6 secciones temáticas
 *    (inicio/fundamentos, desarrollo fisiopatológico, criterios diagnósticos, farmacología y complicaciones).
 * 2. MÁXIMO SURTIDO Y COBERTURA TEMÁTICA: Cada sección produce preguntas exclusivas sobre sus temas.
 * 3. DISTRIBUCIÓN EQUILIBRADA DE DIFICULTAD: Fácil, Medio y Difícil distribuidos a lo largo de todo el documento.
 * 4. CERO DUPLICIDAD TEMÁTICA: Prohibición estricta de repetir conceptos ya evaluados.
 */
export async function generateCompleteAIPedagogicalBatch(
  rawText: string,
  chunks?: DocumentChunk[],
  onProgress?: (step: string) => void,
  kitContext?: {
    title?: string;
    category?: string;
  }
): Promise<Question[]> {
  const settings = getAISettings();
  if (!settings.enabled) {
    throw new Error('La integración de IA está desactivada. Actívala en el menú de Configuración de IA.');
  }

  onProgress?.('Segmentando documento por secciones temáticas para análisis integral...');

  // 1. Particionar dinámicamente todo el documento y consolidarlo en máximo 6 macro-bloques para cuidar cuotas TPM/RPM sin perder ningún tema
  const fullSections = partitionDocumentIntoSections(chunks, rawText);
  const sections = mergeSectionsForInitialBatch(fullSections, 6);
  const totalSections = sections.length;

  onProgress?.(`Analizando ${fullSections.length} temas en ${totalSections} bloques equilibrados para abarcar todo el documento...`);

  const sectionByChunkId = new Map<string, number>();
  const academicChunkMap = new Map<string, DocumentChunk>();
  for (const sec of sections) {
    for (const c of sec.chunks) {
      sectionByChunkId.set(c.id, sec.index);
      if (!isNonAcademicBoilerplateChunk(c) && !academicChunkMap.has(c.id)) {
        academicChunkMap.set(c.id, c);
      }
    }
  }
  const allAcademicChunks = Array.from(academicChunkMap.values());
  const totalAcademicChunks = allAcademicChunks.length;
  const maxPerChunkPolicy = computeMaxPerChunkForBatch(totalAcademicChunks, 6);
  const targetTotal = totalAcademicChunks > 0
    ? Math.min(28, Math.max(4, totalAcademicChunks * 2))
    : 24;

  // 2. Ejecutar secciones en orden espaciado (Inicio -> Centro -> Final) con asignación 1-a-1 por chunk y pausa anti-429
  const executionOrder = computeSpreadSectionOrder(totalSections);
  const collectedQuestions: Question[] = [];
  const accumulatedTopics: string[] = [];
  const accumulatedStems: string[] = [];
  const coveredChunkIds = new Set<string>();
  const failedSections: DocumentSection[] = [];

  const diffBase: Array<'easy' | 'medium' | 'hard'> = ['easy', 'medium', 'hard'];
  const buildSectionDifficultySchedule = (sectionIndex: number): Array<'easy' | 'medium' | 'hard'> => {
    const offset = Math.max(0, sectionIndex - 1) % 3;
    return [
      diffBase[offset % 3],
      diffBase[(offset + 1) % 3],
      diffBase[(offset + 2) % 3],
    ];
  };

  const runSectionGeneration = async (sec: DocumentSection, qCount: number): Promise<void> => {
    const sectionMeta = {
      sectionIndex: sec.index,
      totalSections: sec.total,
      sectionTitle: sec.title,
      keyConcepts: sec.keywords,
      pageRange: sec.startPage && sec.endPage
        ? `${sec.startPage} - ${sec.endPage}`
        : undefined,
    };

    const schedule = buildSectionDifficultySchedule(sec.index);
    const slotPlan = sec.chunks.length > 0
      ? buildPerQuestionChunkPlan(sec.chunks, qCount, coveredChunkIds, schedule, 5400)
      : undefined;

    const sectionQuestions = await generateAIPedagogicalQuestions(
      sec.text,
      slotPlan && slotPlan.slots.length > 0 ? slotPlan.slots.length : qCount,
      'mixed',
      slotPlan && slotPlan.selectedChunks.length > 0
        ? slotPlan.selectedChunks
        : (sec.chunks.length > 0 ? sec.chunks : undefined),
      sectionMeta,
      [...accumulatedTopics],
      [...accumulatedStems],
      kitContext,
      slotPlan
    );

    const uniqueFresh = deduplicateAndDiversifyQuestions(sectionQuestions, collectedQuestions, {
      kitTitle: kitContext?.title,
      maxPerChunk: maxPerChunkPolicy,
    });

    for (const q of uniqueFresh) {
      if (q.sourceChunkId) {
        coveredChunkIds.add(q.sourceChunkId);
      }
      const t = q.topic || (q as any).subtema || (q as any).concepto_evaluado;
      if (t && typeof t === 'string' && t.trim().length > 0) {
        accumulatedTopics.push(t.trim());
      }
      if (q.question && typeof q.question === 'string' && q.question.trim().length > 10) {
        accumulatedStems.push(q.question.replace(/\s+/g, ' ').trim().slice(0, 110));
      }
      if (q.matchingPairs && Array.isArray(q.matchingPairs)) {
        for (const pair of q.matchingPairs) {
          if (pair.term) accumulatedTopics.push(pair.term.trim());
        }
      }
      collectedQuestions.push(q);
    }
  };

  for (let stepIdx = 0; stepIdx < executionOrder.length; stepIdx++) {
    if (stepIdx > 0) {
      await new Promise(resolve => setTimeout(resolve, 600));
    }
    const sec = sections[executionOrder[stepIdx]];
    const secAcademicCount = sec.chunks.filter(c => !isNonAcademicBoilerplateChunk(c)).length || sec.chunks.length;
    const baseQuota = totalSections <= 4 ? 6 : (stepIdx < 4 ? 5 : 4);
    const qCount = secAcademicCount > 0
      ? (totalAcademicChunks < 10
          ? Math.min(baseQuota, Math.max(2, secAcademicCount * 2))
          : Math.min(baseQuota, Math.max(2, secAcademicCount)))
      : baseQuota;

    onProgress?.(`Analizando sección ${stepIdx + 1}/${totalSections} (${Math.round(((stepIdx + 1) / totalSections) * 100)}%): "${sec.title.slice(0, 40)}"...`);

    try {
      await runSectionGeneration(sec, qCount);
    } catch (err) {
      console.warn(`[Batch Section ${sec.index}] Falló generación de sección, programando reintento:`, err);
      failedSections.push(sec);
    }
  }

  // Reintento único sobre secciones fallidas (p. ej. 429 transitorio) tras backoff breve
  if (failedSections.length > 0) {
    await new Promise(resolve => setTimeout(resolve, 2200));
    for (let rIdx = 0; rIdx < failedSections.length; rIdx++) {
      if (rIdx > 0) {
        await new Promise(resolve => setTimeout(resolve, 1500));
      }
      const sec = failedSections[rIdx];
      const secAcademicCount = sec.chunks.filter(c => !isNonAcademicBoilerplateChunk(c)).length || sec.chunks.length;
      const baseQuota = totalSections <= 4 ? 5 : 4;
      const qCount = secAcademicCount > 0
        ? Math.min(baseQuota, Math.max(2, totalAcademicChunks < 10 ? secAcademicCount * 2 : secAcademicCount))
        : baseQuota;
      try {
        onProgress?.(`Reintentando sección "${sec.title.slice(0, 35)}" para completar cobertura...`);
        await runSectionGeneration(sec, qCount);
      } catch (retryErr) {
        console.warn(`[Batch Section ${sec.index}] Falló definitivamente en reintento:`, retryErr);
      }
    }
  }

  // Si fallaron secciones y quedaron menos preguntas del mínimo objetivo, reforzar SOLO con chunks aún no cubiertos
  const minHealthyCatalog = Math.min(10, targetTotal);
  if (collectedQuestions.length < minHealthyCatalog) {
    onProgress?.('Reforzando cobertura con fragmentos aún sin evaluar...');
    try {
      const uncoveredPool = allAcademicChunks.filter(c => !coveredChunkIds.has(c.id));
      const desiredFallback = Math.min(8, Math.max(2, minHealthyCatalog - collectedQuestions.length));
      if (uncoveredPool.length > 0) {
        const fallbackPlan = buildPerQuestionChunkPlan(uncoveredPool, desiredFallback, coveredChunkIds, diffBase, 5600);
        const fallback = await generateAIPedagogicalQuestions(
          fallbackPlan.compactSourceText,
          fallbackPlan.slots.length,
          'mixed',
          fallbackPlan.selectedChunks,
          undefined,
          accumulatedTopics,
          accumulatedStems,
          kitContext,
          fallbackPlan
        );
        const freshFallback = deduplicateAndDiversifyQuestions(fallback, collectedQuestions, {
          kitTitle: kitContext?.title,
          maxPerChunk: maxPerChunkPolicy,
        });
        collectedQuestions.push(...freshFallback);
      } else if (collectedQuestions.length === 0) {
        const fallback = await generateAIPedagogicalQuestions(
          rawText,
          desiredFallback,
          'mixed',
          chunks,
          undefined,
          accumulatedTopics,
          accumulatedStems,
          kitContext
        );
        const freshFallback = deduplicateAndDiversifyQuestions(fallback, collectedQuestions, {
          kitTitle: kitContext?.title,
          maxPerChunk: maxPerChunkPolicy,
        });
        collectedQuestions.push(...freshFallback);
      }
    } catch (fallbackErr) {
      console.warn('[Batch Fallback Error]', fallbackErr);
    }
  }

  if (collectedQuestions.length === 0) {
    throw new Error(
      `No fue posible generar las preguntas mediante IA.\n\n` +
      `Verifica que tu clave o proveedor de IA esté activo y disponible en el menú de Configuración de IA.`
    );
  }

  // Deduplicación global final de seguridad
  const finalUniqueQuestions = deduplicateAndDiversifyQuestions(collectedQuestions, [], {
    kitTitle: kitContext?.title,
    maxPerChunk: maxPerChunkPolicy,
  });

  // Rebalanceo conservador de niveles: solo pasos adyacentes (medium <-> easy / medium <-> hard),
  // jamás reetiquetar casos complejos 'hard' como 'easy' ni definiciones breves 'easy' como 'hard'.
  if (finalUniqueQuestions.length >= 6) {
    const isComplexCase = (q: Question): boolean => {
      const words = String(q.question || '').trim().split(/\s+/).filter(Boolean).length;
      return words >= 36 || /\b(caso\s+(?:cl[ií]nico|pr[aá]ctico|jur[ií]dico)|paciente\s+de|diagn[oó]stico\s+diferencial)\b/i.test(q.question || '');
    };
    const isSimpleConcept = (q: Question): boolean => {
      const words = String(q.question || '').trim().split(/\s+/).filter(Boolean).length;
      return words < 20 && (q.type === 'true-false' || q.type === 'multiple-choice');
    };
    const levels: Array<'easy' | 'medium' | 'hard'> = ['easy', 'medium', 'hard'];
    const countByLevel = () => ({
      easy: finalUniqueQuestions.filter(q => (q.difficulty || 'easy') === 'easy').length,
      medium: finalUniqueQuestions.filter(q => q.difficulty === 'medium').length,
      hard: finalUniqueQuestions.filter(q => q.difficulty === 'hard').length,
    });
    const minPerLevel = Math.min(2, Math.floor(finalUniqueQuestions.length / 3));
    for (const missingLevel of levels) {
      const adjacentDonors: Array<'easy' | 'medium' | 'hard'> =
        missingLevel === 'medium' ? ['easy', 'hard'] : ['medium'];
      while (countByLevel()[missingLevel] < minPerLevel) {
        const counts = countByLevel();
        const donorLevel = adjacentDonors.find(d => counts[d] > minPerLevel);
        if (!donorLevel) break;
        const donorIdx = finalUniqueQuestions.findIndex(q => {
          if ((q.difficulty || 'easy') !== donorLevel) return false;
          if (missingLevel === 'easy' && isComplexCase(q)) return false;
          if (missingLevel === 'hard' && isSimpleConcept(q)) return false;
          return true;
        });
        if (donorIdx === -1) break;
        finalUniqueQuestions[donorIdx].difficulty = missingLevel;
      }
    }
  }

  // Intercalado determinista por sección y fragmento (0 consecutivas del mismo segmento)
  const interleavedQuestions = interleaveQuestionsBySectionAndChunk(
    finalUniqueQuestions,
    (q) => sectionByChunkId.get(q.sourceChunkId || '') ?? q.sourcePageOrSlide ?? q.topic ?? 'general',
    { randomizeBucketOrder: true }
  );

  const boundedQuestions = interleavedQuestions.length > 28
    ? interleavedQuestions.slice(0, 28)
    : interleavedQuestions;

  onProgress?.(`Catálogo surtido generado con éxito: ${boundedQuestions.length} preguntas diversificadas de las ${totalSections} secciones del documento.`);

  return boundedQuestions;
}

/**
 * Bloque inicial de alta calidad: genera en UNA pasada principal + auditoría lógica con IA
 * un primer bloque compacto y equilibrado (8 preguntas de distintas secciones del documento)
 * con contexto amplio por fragmento para priorizar sentido lógico antes que prisa.
 */
/**
 * Rebalanceo conservador de dificultad: solo permite pasos adyacentes (`medium <-> easy` o `medium <-> hard`)
 * y jamás degrada casos complejos a `'easy'` ni eleva definiciones breves a `'hard'`.
 */
export function rebalanceDifficultiesConservatively(
  items: Question[],
  targetMin: Record<'easy' | 'medium' | 'hard', number>
): Question[] {
  const out = items.map(q => ({ ...q }));
  const isComplexCase = (q: Question): boolean => {
    const words = String(q.question || '').trim().split(/\s+/).filter(Boolean).length;
    return (
      words >= 36 ||
      /\b(caso\s+(?:cl[ií]nico|pr[aá]ctico|jur[ií]dico)|paciente\s+de|diagn[oó]stico\s+diferencial)\b/i.test(
        q.question || ''
      )
    );
  };
  const isSimpleConcept = (q: Question): boolean => {
    const words = String(q.question || '').trim().split(/\s+/).filter(Boolean).length;
    return words < 20 && (q.type === 'true-false' || q.type === 'multiple-choice');
  };
  const levels: Array<'easy' | 'medium' | 'hard'> = ['easy', 'medium', 'hard'];
  const countOf = (lvl: 'easy' | 'medium' | 'hard') =>
    out.filter(q => (q.difficulty || 'easy') === lvl).length;

  for (const neededLevel of levels) {
    const adjacentDonors: Array<'easy' | 'medium' | 'hard'> =
      neededLevel === 'medium' ? ['hard', 'easy'] : ['medium'];
    while (countOf(neededLevel) < targetMin[neededLevel]) {
      let bestDonorLevel: 'easy' | 'medium' | 'hard' | null = null;
      let bestSurplus = 0;
      for (const candidate of adjacentDonors) {
        const surplus = countOf(candidate) - targetMin[candidate];
        if (surplus > bestSurplus) {
          bestSurplus = surplus;
          bestDonorLevel = candidate;
        }
      }
      if (!bestDonorLevel) break;
      const donorIdx = out.findIndex(q => {
        if ((q.difficulty || 'easy') !== bestDonorLevel) return false;
        if (neededLevel === 'easy' && isComplexCase(q)) return false;
        if (neededLevel === 'hard' && isSimpleConcept(q)) return false;
        return true;
      });
      if (donorIdx === -1) break;
      out[donorIdx].difficulty = neededLevel;
    }
  }
  return out;
}

export async function generateInitialFastKitBatch(
  rawText: string,
  chunks?: DocumentChunk[],
  onProgress?: (step: string) => void,
  kitContext?: {
    title?: string;
    category?: string;
  },
  allowedTypes: SmartStudyTypeFilters = DEFAULT_SMART_STUDY_TYPE_FILTERS,
  signal?: AbortSignal
): Promise<{
  questions: Question[];
  sections: DocumentSection[];
  coveredChunkIds: string[];
}> {
  const settings = getAISettings();
  if (!settings.enabled) {
    throw new Error('La integración de IA está desactivada. Actívala en el menú de Configuración de IA.');
  }

  const sections = partitionDocumentIntoSections(chunks, rawText);
  const academicChunks = (chunks || []).filter(c => !isNonAcademicBoilerplateChunk(c));
  const poolChunks = academicChunks.length > 0 ? academicChunks : (chunks || []);

  const initialCount = poolChunks.length > 0
    ? Math.min(8, Math.max(6, poolChunks.length))
    : 8;

  onProgress?.('Sintetizando y auditando primer bloque de preguntas de alta calidad...');

  const schedule: Array<'easy' | 'medium' | 'hard'> = ['easy', 'easy', 'easy', 'easy', 'easy', 'easy', 'medium', 'hard'];
  const slotPlan = poolChunks.length > 0
    ? buildPerQuestionChunkPlan(poolChunks, initialCount, new Set<string>(), schedule, 4800)
    : undefined;

  const initialMathProfile = detectMathDomain({
    title: kitContext?.title,
    category: kitContext?.category,
    sampleText: (slotPlan?.compactSourceText || rawText).slice(0, 4500),
  });
  const initialMaxTokens = initialMathProfile.isMathSuggested ? 3200 : 3000;

  const generated = await generateAIPedagogicalQuestions(
    slotPlan && slotPlan.compactSourceText ? slotPlan.compactSourceText : sampleDocumentBalanced(rawText, 4800),
    slotPlan && slotPlan.slots.length > 0 ? slotPlan.slots.length : initialCount,
    'mixed',
    poolChunks.length > 0 ? poolChunks : chunks,
    undefined,
    [],
    [],
    kitContext,
    slotPlan,
    { allowedTypes, enableSemanticAudit: true, maxTokens: initialMaxTokens, signal }
  );

  const filtered = filterQuestionsByTypeFilters(generated, allowedTypes);
  const initialPool = filtered.length > 0 ? filtered : generated;
  const safeInitial = deduplicateAndDiversifyQuestions(
    initialPool,
    [],
    {
      kitTitle: kitContext?.title,
      maxPerChunk: computeMaxPerChunkForBatch(poolChunks.length, initialCount),
    }
  );
  if (safeInitial.length < Math.min(6, initialPool.length)) {
    const semanticInitial = deduplicateAndDiversifyQuestions(initialPool, [], {
      kitTitle: kitContext?.title,
    });
    if (semanticInitial.length > safeInitial.length) {
      safeInitial.splice(0, safeInitial.length, ...semanticInitial);
    }
  }

  // Garantía de mínimo saludable: máximo 1 pasada de refuerzo cuando quedan < 6 preguntas o < 4 'easy' y hay ruta Groq sana
  for (let topUpPass = 0; topUpPass < 1 && (safeInitial.length < 6 || safeInitial.filter(q => (q.difficulty || 'easy') === 'easy').length < 4) && !getGroqQuotaGateStatus(true).allInCooldown; topUpPass++) {
    const missingCount = Math.min(4, Math.max(1, initialCount - safeInitial.length));
    const countDiffNow = (d: 'easy' | 'medium' | 'hard') =>
      safeInitial.filter(q => (q.difficulty || 'easy') === d).length;
    const topUpSchedule: Array<'easy' | 'medium' | 'hard'> = [];
    for (let k = countDiffNow('easy'); k < 7 && topUpSchedule.length < missingCount; k++) topUpSchedule.push('easy');
    for (let k = countDiffNow('medium'); k < 2 && topUpSchedule.length < missingCount; k++) topUpSchedule.push('medium');
    for (let k = countDiffNow('hard'); k < 1 && topUpSchedule.length < missingCount; k++) topUpSchedule.push('hard');
    while (topUpSchedule.length < missingCount) topUpSchedule.push('easy');

    const coveredNow = new Set<string>(
      safeInitial.map(q => q.sourceChunkId).filter((id): id is string => Boolean(id))
    );
    const existingTopics = safeInitial.map(q => q.topic).filter(Boolean);
    const existingStems = safeInitial.map(q => q.question.slice(0, 90)).filter(Boolean);
    const topUpPlan = poolChunks.length > 0
      ? buildPerQuestionChunkPlan(poolChunks, missingCount, coveredNow, topUpSchedule, 4200)
      : undefined;

    onProgress?.(`Completando bloque inicial (${safeInitial.length}/${initialCount} preguntas válidas)...`);
    try {
      const topUpRaw = await generateAIPedagogicalQuestions(
        topUpPlan && topUpPlan.compactSourceText ? topUpPlan.compactSourceText : sampleDocumentBalanced(rawText, 4200, (topUpPass + 1) * 0.25),
        topUpPlan && topUpPlan.slots.length > 0 ? topUpPlan.slots.length : missingCount,
        'mixed',
        topUpPlan && topUpPlan.selectedChunks.length > 0 ? topUpPlan.selectedChunks : chunks,
        undefined,
        existingTopics,
        existingStems,
        kitContext,
        topUpPlan,
        {
          allowedTypes,
          enableSemanticAudit: true,
          maxTokens: Math.min(initialMathProfile.isMathSuggested ? 3400 : 2800, missingCount * 620 + 500),
          signal,
        }
      );
      const topUpFiltered = filterQuestionsByTypeFilters(topUpRaw, allowedTypes);
      const topUpPool = topUpFiltered.length > 0 ? topUpFiltered : topUpRaw;
      let freshTopUp = deduplicateAndDiversifyQuestions(
        topUpPool,
        safeInitial,
        {
          kitTitle: kitContext?.title,
          maxPerChunk: computeMaxPerChunkForBatch(poolChunks.length, Math.max(initialCount, safeInitial.length + missingCount)),
        }
      );
      if (freshTopUp.length === 0 && topUpPool.length > 0) {
        freshTopUp = deduplicateAndDiversifyQuestions(topUpPool, safeInitial, {
          kitTitle: kitContext?.title,
        });
      }
      if (freshTopUp.length > 0) {
        safeInitial.push(...freshTopUp);
      }
    } catch (topUpErr) {
      if ((topUpErr as { name?: string })?.name === 'AbortError' || signal?.aborted) {
        throw topUpErr;
      }
      console.warn('[generateInitialFastKitBatch] Pasada de refuerzo omitida:', topUpErr);
      break;
    }
  }

  // Rebalanceo conservador sin duplicar ni mentir sobre la dificultad (ver rebalanceDifficultiesConservatively)
  const rebalanceInitialDifficulties = rebalanceDifficultiesConservatively;

  const balancedInitial =
    safeInitial.length >= 10
      ? rebalanceInitialDifficulties(safeInitial, { easy: 7, medium: 2, hard: 1 })
      : safeInitial.length >= 8
      ? rebalanceInitialDifficulties(safeInitial, { easy: 5, medium: 2, hard: 1 })
      : safeInitial.length >= 6
      ? rebalanceInitialDifficulties(safeInitial, { easy: 4, medium: 1, hard: 1 })
      : safeInitial.length >= 4
      ? rebalanceInitialDifficulties(safeInitial, { easy: 3, medium: 1, hard: 0 })
      : safeInitial.length === 3
      ? rebalanceInitialDifficulties(safeInitial, { easy: 2, medium: 1, hard: 0 })
      : safeInitial.length === 2
      ? rebalanceInitialDifficulties(safeInitial, { easy: 2, medium: 0, hard: 0 })
      : safeInitial;

  const coveredChunkIds = balancedInitial
    .map(q => q.sourceChunkId)
    .filter((id): id is string => Boolean(id));

  return {
    questions: balancedInitial,
    sections,
    coveredChunkIds,
  };
}

/**
 * Hidrata progresivamente las secciones restantes en segundo plano mientras el usuario ya practica,
 * evitando bloquear la apertura del kit y evitando duplicados con planificación 1-a-1 por fragmento.
 */
export async function hydrateRemainingKitSections(params: {
  rawText: string;
  chunks?: DocumentChunk[];
  existingQuestions: Question[];
  kitContext?: { title?: string; category?: string };
  allowedTypes?: SmartStudyTypeFilters;
  onSectionBatch: (freshQuestions: Question[], step: number, totalSteps: number) => void;
  signal?: AbortSignal;
}): Promise<Question[]> {
  const {
    rawText,
    chunks,
    existingQuestions,
    kitContext,
    allowedTypes = DEFAULT_SMART_STUDY_TYPE_FILTERS,
    onSectionBatch,
    signal,
  } = params;

  const settings = getAISettings();
  if (!settings.enabled || signal?.aborted) return [];

  const fullSections = partitionDocumentIntoSections(chunks, rawText);
  const sections = mergeSectionsForInitialBatch(fullSections, 6);
  const executionOrder = computeSpreadSectionOrder(sections.length);
  const totalAcademicChunks = (chunks || []).filter(c => !isNonAcademicBoilerplateChunk(c)).length || (chunks?.length || 0);
  const maxPerChunkPolicy = computeMaxPerChunkForBatch(totalAcademicChunks, 6);

  const collected: Question[] = [...(existingQuestions || [])];
  const addedAll: Question[] = [];
  const coveredChunkIds = new Set<string>(
    collected.map(q => q.sourceChunkId).filter((id): id is string => Boolean(id))
  );
  const accumulatedTopics: string[] = collected.map(q => q.topic).filter(Boolean);
  const accumulatedStems: string[] = collected.map(q => q.question.slice(0, 80)).filter(Boolean);
  const diffBase: Array<'easy' | 'medium' | 'hard'> = ['easy', 'medium', 'hard'];

  for (let stepIdx = 0; stepIdx < executionOrder.length; stepIdx++) {
    if (signal?.aborted) break;
    if (collected.length >= 28) break;

    if (stepIdx > 0) {
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    if (signal?.aborted) break;

    const sec = sections[executionOrder[stepIdx]];
    const uncoveredInSec = sec.chunks.filter(c => !coveredChunkIds.has(c.id));
    if (sec.chunks.length > 0 && uncoveredInSec.length === 0) {
      continue;
    }

    const quota = Math.min(4, Math.max(2, uncoveredInSec.length || 3));
    const offset = Math.max(0, sec.index - 1) % 3;
    const schedule: Array<'easy' | 'medium' | 'hard'> = [
      diffBase[offset % 3],
      diffBase[(offset + 1) % 3],
      diffBase[(offset + 2) % 3],
    ];
    const slotPlan = sec.chunks.length > 0
      ? buildPerQuestionChunkPlan(sec.chunks, quota, coveredChunkIds, schedule, 5200)
      : undefined;

    try {
      const batch = await generateAIPedagogicalQuestions(
        sec.text,
        slotPlan && slotPlan.slots.length > 0 ? slotPlan.slots.length : quota,
        'mixed',
        slotPlan && slotPlan.selectedChunks.length > 0 ? slotPlan.selectedChunks : sec.chunks,
        {
          sectionIndex: sec.index,
          totalSections: sec.total,
          sectionTitle: sec.title,
          keyConcepts: sec.keywords,
          pageRange: sec.startPage && sec.endPage ? `${sec.startPage} - ${sec.endPage}` : undefined,
        },
        accumulatedTopics.slice(-20),
        accumulatedStems.slice(-12),
        kitContext,
        slotPlan,
        { allowedTypes }
      );
      if (signal?.aborted) break;

      const filteredBatch = filterQuestionsByTypeFilters(batch, allowedTypes);
      const uniqueFresh = deduplicateAndDiversifyQuestions(
        filteredBatch.length > 0 ? filteredBatch : batch,
        collected,
        {
          kitTitle: kitContext?.title,
          maxPerChunk: maxPerChunkPolicy,
        }
      );

      if (uniqueFresh.length > 0) {
        for (const q of uniqueFresh) {
          if (q.sourceChunkId) coveredChunkIds.add(q.sourceChunkId);
          if (q.topic) accumulatedTopics.push(q.topic);
          if (q.question) accumulatedStems.push(q.question.slice(0, 80));
          collected.push(q);
          addedAll.push(q);
        }
        onSectionBatch(uniqueFresh, stepIdx + 1, executionOrder.length);
      }
    } catch (err) {
      console.warn(`[hydrateRemainingKitSections] Sección ${sec.index} omitida en segundo plano:`, err);
    }
  }

  return addedAll;
}

/**
 * Muestrea de forma equilibrada a lo largo de todo el documento (inicio, desarrollo y cierre)
 * para evitar que las flashcards se extraigan únicamente de las primeras páginas.
 */
export function sampleDocumentBalanced(rawText: string, maxChars: number = 10000, offsetPercent: number = 0): string {
  if (rawText.length <= maxChars) return rawText;

  const totalLen = rawText.length;
  const sliceSize = Math.floor(maxChars / 4);
  const p1 = Math.floor((offsetPercent % 1) * (totalLen * 0.2));
  const p2 = Math.floor(totalLen * 0.33);
  const p3 = Math.floor(totalLen * 0.66);
  const p4 = Math.max(0, totalLen - sliceSize);

  const part1 = rawText.slice(p1, p1 + sliceSize);
  const part2 = rawText.slice(p2, p2 + sliceSize);
  const part3 = rawText.slice(p3, p3 + sliceSize);
  const part4 = rawText.slice(p4, p4 + sliceSize);

  return [
    `[PARTE INICIAL (FUNDAMENTOS)]:\n${part1}`,
    `[PARTE INTERMEDIA 1 (MECANISMOS Y DESARROLLO)]:\n${part2}`,
    `[PARTE INTERMEDIA 2 (DIAGNÓSTICO Y TRATAMIENTO)]:\n${part3}`,
    `[PARTE FINAL (COMPLICACIONES Y CONCLUSIONES)]:\n${part4}`,
  ].join('\n\n---\n\n');
}

/** Generación de Flashcards bajo demanda con proporción 70% conceptos / 30% preguntas cortas */
export async function generateAIFlashcards(
  rawText: string,
  title: string,
  category: string
): Promise<Flashcard[]> {
  const settings = getAISettings();
  const langDetection = detectDocumentLanguage(rawText);
  const translationDirective = getSpanishTranslationDirective(langDetection.detectedLanguage);
  const sampledSource = sampleDocumentBalanced(rawText, 12000, 0);
  const fcMathProfile = detectMathDomain({
    title,
    category,
    sampleText: sampledSource.slice(0, 4000),
  });
  const fcMathNote = fcMathProfile.isMathSuggested
    ? `\nNOTACIÓN MATEMÁTICA (KaTeX): Conserva fórmulas, símbolos, integrales, derivadas y ecuaciones en formato LaTeX válido delimitado por \`$...$\` (ej. \`$F'(x) = f(x)$\`, \`$\\int_a^b f(x)\\,dx$\`). Escapa correctamente las barras invertidas dentro del JSON (\`\\\\frac\`, \`\\\\int\`).`
    : '';

  const systemPrompt = `Eres un docente experto en técnicas de estudio activo y repetición espaciada de ContraReloj Study.
A partir del texto del estudiante, extrae conceptos clave esenciales y genera entre 12 y 16 flashcards rigurosas en español.

${translationDirective}

${ANTI_METADATA_TRIVIA_DIRECTIVE}${fcMathNote}

COBERTURA EQUILIBRADA DE TODO EL DOCUMENTO:
- OBLIGATORIO: Extrae términos y conceptos de TODAS las partes proporcionadas (inicio, intermedias y final), no te limites a la primera parte. Asegúrate de incluir conceptos avanzados o finales.

DISTRIBUCIÓN OBLIGATORIA (70% CONCEPTOS / 30% PREGUNTAS SUMAMENTE CORTAS Y CONCRETAS):
1. APROXIMADAMENTE EL 70% DE LAS FICHAS en formato de TÉRMINOS CLAVE ("type": "concept"):
   - "term": Palabra clave, término o principio conceptual (máximo 4 a 6 palabras).
   - "definition": Definición académica concisa, nítida y precisa (1 o 2 oraciones).
2. APROXIMADAMENTE EL 30% DE LAS FICHAS en formato de PREGUNTAS SUMAMENTE CORTAS Y CONCRETAS ("type": "question"):
   - "term": Pregunta sumamente corta, directa y concreta (ej. "¿Cuál es el principal neurotransmisor inhibitorio?", "¿Qué enzima regula el paso limitante?", "¿En qué fase ocurre la replicación del ADN?").
   - "definition": Respuesta directa, concisa y exacta (máximo 1 o 2 líneas sin rodeos).

Responde ÚNICAMENTE con un JSON con la estructura:
{
  "flashcards": [
    { "type": "concept", "term": "Concepto o Principio", "definition": "Definición concisa, clara y precisa sin rodeos" },
    { "type": "question", "term": "¿Pregunta sumamente corta y concreta?", "definition": "Respuesta directa y exacta sin rodeos" }
  ]
}`;

  const userPrompt = `Material ("${title}" - ${category}):\n\n${sampledSource}\n\nGenera entre 12 y 16 flashcards (70% palabras clave / 30% preguntas sumamente cortas, 100% en español):`;

  if (settings.enabled) {
    try {
      const res = await queryAICompletion(
        [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ],
        true,
        undefined,
        {
          max_tokens: 2800,
          disableStrictJsonObject: fcMathProfile.isMathSuggested,
        }
      );
      const parsed = safeParseAIJSON<any>(res);
      if (parsed && Array.isArray(parsed.flashcards) && parsed.flashcards.length > 0) {
        return parsed.flashcards.map((f: { term: string; definition: string; type?: 'concept' | 'question' }, i: number) => {
          const cleanTerm = repairJsonMangledLatex(String(f.term || '')).trim();
          const cleanDef = repairJsonMangledLatex(String(f.definition || '')).trim();
          const isQ = f.type === 'question' || /^\s*¿|\?\s*$/.test(cleanTerm);
          return {
            id: `fc-ai-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
            term: cleanTerm,
            definition: cleanDef,
            mastery: 'to-learn' as const,
            type: isQ ? ('question' as const) : ('concept' as const),
          };
        }).filter((fc: Flashcard) => fc.term.length > 0 && fc.definition.length > 0);
      }
    } catch (e) {
      console.warn('[Flashcards AI] Error generando flashcards con IA:', e);
    }
  }

  return [];
}

/** Generación de lote adicional de Flashcards evitando conceptos ya existentes */
export async function generateAdditionalAIFlashcards(
  rawText: string,
  title: string,
  category: string,
  existingTerms: string[] = [],
  count: number = 10
): Promise<Flashcard[]> {
  const settings = getAISettings();
  const excludeList = existingTerms.slice(-30).join(', ');
  const langDetection = detectDocumentLanguage(rawText);
  const translationDirective = getSpanishTranslationDirective(langDetection.detectedLanguage);

  const systemPrompt = `Eres un docente experto en técnicas de estudio activo y repetición espaciada de ContraReloj Study.
A partir del texto del estudiante, extrae conceptos o términos clave esenciales NO vistos previamente y genera exactamente ${count} flashcards rigurosas en español.

${translationDirective}

COBERTURA DE PARTES NUEVAS:
- Extrae conceptos preferentemente de las partes intermedias y finales del documento que no hayan sido cubiertos aún.

DISTRIBUCIÓN OBLIGATORIA (70% CONCEPTOS / 30% PREGUNTAS SUMAMENTE CORTAS Y CONCRETAS):
1. APROXIMADAMENTE EL 70% DE LAS FICHAS ("type": "concept"): Término clave en "term", definición concisa en "definition".
2. APROXIMADAMENTE EL 30% DE LAS FICHAS ("type": "question"): Pregunta sumamente corta y concreta en "term" (ej: "¿Qué enzima inicia...?"), respuesta directa en "definition".

${excludeList ? `EVITA estrictamente repetir estos conceptos ya cubiertos: [${excludeList}].` : ''}
Responde ÚNICAMENTE con un JSON con la estructura:
{
  "flashcards": [
    { "type": "concept", "term": "Concepto o Principio", "definition": "Definición concisa, clara y precisa sin rodeos" },
    { "type": "question", "term": "¿Pregunta sumamente corta y concreta?", "definition": "Respuesta directa y exacta sin rodeos" }
  ]
}`;

  const offset = (existingTerms.length * 0.17) % 1;
  const sampledSource = sampleDocumentBalanced(rawText, 10000, offset);
  const addFcMathProfile = detectMathDomain({
    title,
    category,
    sampleText: sampledSource.slice(0, 4000),
  });
  const userPrompt = `Material ("${title}" - ${category}):\n\n${sampledSource}\n\nGenera las ${count} flashcards adicionales (70% conceptos / 30% preguntas cortas, 100% en español):`;

  if (settings.enabled) {
    try {
      const res = await queryAICompletion(
        [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ],
        true,
        undefined,
        {
          max_tokens: 2600,
          disableStrictJsonObject: addFcMathProfile.isMathSuggested,
        }
      );
      const parsed = safeParseAIJSON<any>(res);
      if (parsed && Array.isArray(parsed.flashcards) && parsed.flashcards.length > 0) {
        return parsed.flashcards.map((f: { term: string; definition: string; type?: 'concept' | 'question' }, i: number) => {
          const cleanTerm = repairJsonMangledLatex(String(f.term || '')).trim();
          const cleanDef = repairJsonMangledLatex(String(f.definition || '')).trim();
          const isQ = f.type === 'question' || /^\s*¿|\?\s*$/.test(cleanTerm);
          return {
            id: `fc-ai-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
            term: cleanTerm,
            definition: cleanDef,
            mastery: 'to-learn' as const,
            type: isQ ? ('question' as const) : ('concept' as const),
          };
        }).filter((fc: Flashcard) => fc.term.length > 0 && fc.definition.length > 0);
      }
    } catch (e) {
      console.warn('[Flashcards AI] Error generando flashcards adicionales con IA:', e);
    }
  }

  // Generador de respaldo a partir del material si la IA está deshabilitada o falla
  const paragraphs = rawText
    .split(/\n{2,}|\.\s+/)
    .map(p => p.trim())
    .filter(p => p.length > 30 && !existingTerms.some(t => p.toLowerCase().includes(t.toLowerCase())));

  const fallbacks: Flashcard[] = [];
  for (let i = 0; i < Math.min(count, Math.max(1, paragraphs.length)); i++) {
    const p = paragraphs[i] || `Concepto clave adicional ${existingTerms.length + i + 1} del tema ${title}`;
    const colonIdx = p.indexOf(':');
    let term = `Concepto ${existingTerms.length + i + 1}`;
    let def = p;
    if (colonIdx > 3 && colonIdx < 50) {
      term = p.slice(0, colonIdx).trim();
      def = p.slice(colonIdx + 1).trim();
    } else {
      const words = p.split(' ');
      term = words.slice(0, Math.min(5, words.length)).join(' ');
      def = p;
    }
    const isQ = (i % 3 === 2);
    fallbacks.push({
      id: `fc-fallback-${Date.now()}-${i}`,
      term: isQ ? `¿Qué caracteriza a ${term}?` : term,
      definition: def,
      mastery: 'to-learn',
      type: isQ ? 'question' : 'concept',
    });
  }

  return fallbacks;
}

export interface TargetedFlashcardsOptions {
  focusTopic?: string;
  styleRatio?: 'mixed-70-30' | 'only-questions' | 'only-concepts';
  count?: number;
  existingTerms?: string[];
  chunks?: DocumentChunk[];
}

/** Generación calibrada de flashcards con enfoque temático y proporción configurable (Tuerca) */
export async function generateTargetedAIFlashcards(
  rawText: string,
  title: string,
  category: string,
  options: TargetedFlashcardsOptions = {}
): Promise<Flashcard[]> {
  const settings = getAISettings();
  const count = options.count || 10;
  const focusTopic = (options.focusTopic || '').trim();
  const styleRatio = options.styleRatio || 'mixed-70-30';
  const existingTerms = options.existingTerms || [];
  const excludeList = existingTerms.slice(-35).join(', ');

  const langDetection = detectDocumentLanguage(rawText);
  const translationDirective = getSpanishTranslationDirective(langDetection.detectedLanguage);

  let styleDirective = '';
  if (styleRatio === 'only-questions') {
    styleDirective = `DISTRIBUCIÓN OBLIGATORIA (100% PREGUNTAS SUMAMENTE CORTAS Y CONCRETAS):
- Todas las flashcards deben tener "type": "question".
- "term": Pregunta sumamente corta, precisa y directa (ej. "¿Cuál es el mecanismo de...?", "¿Qué fármaco es de primera línea para...?").
- "definition": Respuesta directa, concisa y exacta sin rodeos (máximo 1 o 2 líneas).`;
  } else if (styleRatio === 'only-concepts') {
    styleDirective = `DISTRIBUCIÓN OBLIGATORIA (100% TÉRMINOS CLAVE Y CONCEPTOS):
- Todas las flashcards deben tener "type": "concept".
- "term": Palabra clave o término conceptual nuclear (máximo 4 a 6 palabras).
- "definition": Definición académica concisa, nítida y precisa (1 o 2 oraciones).`;
  } else {
    styleDirective = `DISTRIBUCIÓN OBLIGATORIA (70% CONCEPTOS / 30% PREGUNTAS SUMAMENTE CORTAS Y CONCRETAS):
1. APROXIMADAMENTE EL 70% DE LAS FICHAS ("type": "concept"): Término clave en "term", definición concisa en "definition".
2. APROXIMADAMENTE EL 30% DE LAS FICHAS ("type": "question"): Pregunta sumamente corta y concreta en "term" (ej: "¿Qué enzima regula...?"), respuesta directa y exacta en "definition".`;
  }

  const topicDirective = focusTopic
    ? `ENFOQUE TEMÁTICO PRIORITARIO:
Concéntrate rigurosa y exclusivamente en el subtema: "${focusTopic}". Extrae conceptos y formula preguntas directas sobre este núcleo temático.`
    : 'Aborda los núcleos conceptuales y procedimentales más importantes del texto.';

  const systemPrompt = `Eres el tutor pedagógico experto en repetición espaciada y Active Recall de ContraReloj Study.
Tu objetivo es formular exactamente ${count} flashcards de alta efectividad memorística calibradas al enfoque solicitado.

${translationDirective}

${topicDirective}

${styleDirective}

${excludeList ? `EVITA estrictamente repetir estos conceptos ya cubiertos: [${excludeList}].` : ''}

Responde ÚNICAMENTE con un JSON con la estructura:
{
  "flashcards": [
    { "type": "concept", "term": "Concepto o Principio", "definition": "Definición concisa, clara y precisa sin rodeos" },
    { "type": "question", "term": "¿Pregunta sumamente corta y concreta?", "definition": "Respuesta directa y exacta sin rodeos" }
  ]
}`;

  let sourceSnippet = '';
  if (options.chunks && options.chunks.length > 0) {
    if (focusTopic) {
      const qLower = focusTopic.toLowerCase();
      const matched = options.chunks.filter(c =>
        c.text.toLowerCase().includes(qLower) || (c.heading || '').toLowerCase().includes(qLower)
      );
      const chosen = matched.length > 0 ? matched.slice(0, 8) : options.chunks.slice(0, 8);
      sourceSnippet = chosen.map(c => `[Sección: ${c.heading || 'Parte'}]\n${c.text}`).join('\n\n---\n\n');
    } else {
      sourceSnippet = options.chunks.slice(0, 8).map(c => c.text).join('\n\n');
    }
  } else {
    sourceSnippet = rawText.slice(0, 8000);
  }

  const userPrompt = `Material ("${title}" - ${category}):\n\n${sourceSnippet.slice(0, 8000)}\n\nGenera las ${count} flashcards calibradas (${focusTopic ? `Enfoque: "${focusTopic}", ` : ''}100% en español):`;

  const fcMathProfile = detectMathDomain({ title, category, sampleText: sourceSnippet });
  if (settings.enabled) {
    try {
      const res = await queryAICompletion(
        [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ],
        true,
        undefined,
        { disableStrictJsonObject: fcMathProfile.isMathSuggested }
      );
      const parsed = safeParseAIJSON<any>(res);
      if (parsed && Array.isArray(parsed.flashcards) && parsed.flashcards.length > 0) {
        return parsed.flashcards
          .map((f: any, i: number) => {
            const term = repairJsonMangledLatex(String(f?.term ?? '')).trim();
            const definition = repairJsonMangledLatex(String(f?.definition ?? '')).trim();
            if (!term || !definition) return null;
            const isQ = f?.type === 'question' || /^\s*¿|\?\s*$/.test(term);
            return {
              id: `fc-calibrated-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
              term,
              definition,
              mastery: 'to-learn' as const,
              type: isQ ? ('question' as const) : ('concept' as const),
            };
          })
          .filter((item: any): item is NonNullable<typeof item> => Boolean(item));
      }
    } catch (e) {
      console.warn('[Flashcards Targeted AI] Error generando flashcards calibradas con IA:', e);
    }
  }

  return generateAdditionalAIFlashcards(rawText, title, category, existingTerms, count);
}

/** Generación de casos para el juego Adivina Quién / Pistas Progresivas con IA */
export async function generateAIGuessWhoCases(
  rawText: string,
  title: string,
  category: string,
  targetCards: Array<{ id?: string; term: string; definition: string }>,
  allAvailableTerms: string[] = []
): Promise<GuessWhoCase[]> {
  const settings = getAISettings();
  if (!settings.enabled || targetCards.length === 0) return [];

  const langDetection = detectDocumentLanguage(rawText);
  const translationDirective = getSpanishTranslationDirective(langDetection.detectedLanguage);

  const targetsPrompt = targetCards.slice(0, 5).map((t, idx) =>
    `Caso ${idx + 1}:
- Entidad Objetivo: "${t.term}"
- Definición de referencia: "${t.definition}"`
  ).join('\n\n');

  const candidatesHint = allAvailableTerms
    .filter(t => t && t.length >= 3 && t.length <= 40 && !/^(opci[oó]n|alternativa|respuesta)\s+[a-d0-9]/i.test(t))
    .slice(0, 25)
    .join(', ');

  const systemPrompt = `Eres un docente y pedagogo de élite diseñando el juego interactivo "Adivina Quién / Pistas Progresivas" de ContraReloj Study.
El estudiante debe deducir una entidad misteriosa oculta a través de 4 pistas progresivas.

${translationDirective}

REGLAS DE ORO OBLIGATORIAS (PROHIBIDO EL CONTENIDO GENÉRICO O PLACEHOLDERS):
1. PISTAS ESTRICTAMENTE ESPECÍFICAS PARA CADA CASO:
   NUNCA uses frases genéricas como "Pertenece al ámbito de..." o "Es un concepto nuclear de este tema...". Cada pista debe aportar datos reales del tema.
   - Pista 1 (Contexto y Localización / 100 pts / 3 estrellas): Revela la taxonomía, categoría precisa o ubicación anatómica/estructural de la entidad (ej: "Vía motora descendente de proyección que conecta la corteza motora con la médula espinal..."). NO menciones el nombre de la entidad.
   - Pista 2 (Mecanismo o Causa / 75 pts / 2 estrellas): Explica cómo funciona, su fisiología, proceso de acción, conexiones o función operativa.
   - Pista 3 (Signo Patognomónico o Rasgo Distintivo / 50 pts / 1 estrella): Proporciona un signo clínico característico, hallazgo patognomónico o rasgo distintivo único que la diferencia de entidades similares.
   - Pista 4 (Dato Definitorio / 25 pts / 1 estrella): Proporciona la definición concluyente y completa reemplazando el nombre exacto de la entidad por "[Entidad Oculta]".

2. OPCIONES CANDIDATAS Y DISTRACTORES:
   - Para cada caso genera EXACTAMENTE 4 opciones cortas: la entidad correcta y 3 distractores del MISMO tema o disciplina.
   - PROHIBIDO usar "Opción A", "Opción B", "Opción C", "Opción D" ni comodines como "Criterio Diagnóstico", "Mecanismo Principal" o "Factor Estructural".
   - Las opciones deben ser términos o conceptos breves (máximo 4 palabras).
${candidatesHint ? `   - Puedes usar como distractores o inspiración estos conceptos del kit: [${candidatesHint}].` : ''}

Responde ÚNICAMENTE con un JSON con la estructura:
{
  "cases": [
    {
      "id": "case-1",
      "targetTerm": "Nombre del Concepto",
      "options": ["Opción 1", "Opción 2", "Opción 3", "Opción 4"],
      "clues": [
        { "level": 1, "title": "Pista 1: Contexto y Dominio", "badge": "Generalidad", "text": "Texto específico de Pista 1...", "unlockedScore": 100, "stars": 3 },
        { "level": 2, "title": "Pista 2: Mecanismo o Causa", "badge": "Funcionamiento", "text": "Texto específico de Pista 2...", "unlockedScore": 75, "stars": 2 },
        { "level": 3, "title": "Pista 3: Signo Patognomónico", "badge": "Rasgo Clave", "text": "Texto específico de Pista 3...", "unlockedScore": 50, "stars": 1 },
        { "level": 4, "title": "Pista 4: Definición Reveladora", "badge": "Definición", "text": "Texto concluyente con [Entidad Oculta]...", "unlockedScore": 25, "stars": 1 }
      ]
    }
  ]
}`;

  const userPrompt = `Kit: "${title}" (${category})\n\nContexto del material:\n${rawText.slice(0, 6000)}\n\nGenera los casos de Adivina Quién para estas entidades objetivo:\n\n${targetsPrompt}`;

  try {
    const res = await queryAICompletion(
      [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt }
      ],
      true
    );

    const parsed = safeParseAIJSON<any>(res);
    if (parsed && Array.isArray(parsed.cases) && parsed.cases.length > 0) {
        const normTerm = (s: string) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
        return parsed.cases.map((c: any, idx: number) => {
          const cTermNorm = normTerm(c.targetTerm || '');
          const matchedCard = (cTermNorm && targetCards.find(tc => normTerm(tc.term) === cTermNorm)) || targetCards[idx];
          const target = matchedCard?.term || String(c.targetTerm || '').trim();
          let opts: string[] = Array.isArray(c.options) ? c.options.map((o: any) => String(o).trim()) : [];
          // Garantizar que la correcta esté y que no haya placeholders ni alternativas genéricas
          opts = opts.filter(o => o && !/^(opci[oó]n|alternativa|respuesta)\s+[a-d0-9]/i.test(o));
          if (target && !opts.some(o => normTerm(o) === normTerm(target))) {
            opts.unshift(target);
          }
          // Asegurar distractores reales desde las tarjetas del kit (sin placeholders "Alternativa N")
          const distractorPool = Array.from(new Set(allAvailableTerms.filter(t => t && normTerm(t) !== normTerm(target))));
          for (const extra of distractorPool) {
            if (opts.length >= 4) break;
            if (!opts.some(o => normTerm(o) === normTerm(extra))) {
              opts.push(extra);
            }
          }
          opts = Array.from(new Set(opts)).slice(0, 4).sort(() => Math.random() - 0.5);

          return {
            id: c.id || matchedCard?.id || `guess-case-ai-${idx}`,
            targetTerm: target,
            fullDefinition: matchedCard?.definition || '',
            clues: Array.isArray(c.clues) && c.clues.length === 4
              ? c.clues
              : [
                  { level: 1, title: 'Pista 1: Contexto y Dominio', badge: 'Generalidad', text: c.clues?.[0]?.text || '', unlockedScore: 100, stars: 3 },
                  { level: 2, title: 'Pista 2: Mecanismo o Causa', badge: 'Funcionamiento', text: c.clues?.[1]?.text || '', unlockedScore: 75, stars: 2 },
                  { level: 3, title: 'Pista 3: Signo Patognomónico', badge: 'Rasgo Clave', text: c.clues?.[2]?.text || '', unlockedScore: 50, stars: 1 },
                  { level: 4, title: 'Pista 4: Definición Reveladora', badge: 'Definición', text: c.clues?.[3]?.text || '', unlockedScore: 25, stars: 1 },
                ],
            options: opts,
          };
        });
      }
  } catch (err) {
    console.warn('[GuessWho AI] Error generando casos con IA:', err);
  }

  return [];
}

/** Genera un lote especializado enfocado al 100% en Detección de Conceptos Equivocados / Afirmaciones Falsas */
export async function generateFalseConceptQuestions(
  rawText: string,
  title: string,
  category: string,
  difficulty: 'easy' | 'medium' | 'hard' = 'medium',
  count: number = 6,
  chunks?: DocumentChunk[]
): Promise<Question[]> {
  const settings = getAISettings();
  if (!settings.enabled) return [];

  const langDetection = detectDocumentLanguage(rawText);
  const translationDirective = getSpanishTranslationDirective(langDetection.detectedLanguage);

  let sourceRepresentation = '';
  if (chunks && chunks.length > 0) {
    let selectedChunks = chunks.slice(0, 15);
    sourceRepresentation = selectedChunks.map(c =>
      `[FRAGMENTO ID: ${c.id} | ${c.heading || 'Sección'} | Pág/Diapositiva: ${c.pageOrSlide || 1}]\n${c.text}`
    ).join('\n\n---\n\n');
  } else {
    sourceRepresentation = rawText.slice(0, 18000);
  }

  const systemPrompt = `Eres un docente y evaluador universitario de élite en ContraReloj Study.
Tu especialidad es la técnica pedagógica de discriminación analítica: "Detección del Concepto Equivocado, Afirmación Falsa o Elemento Impostor".

${translationDirective}
${STRICT_LOGIC_AND_MATH_DIRECTIVE}

OBJETIVO CRÍTICO:
Debes formular exactamente ${count} preguntas especializadas donde el estudiante deba identificar el ERROR conceptual, la afirmación FALSA o el concepto EQUIVOCADO.

FORMATOS REQUERIDOS:
1. "multiple-choice" (Aproximadamente 4 preguntas):
   - El enunciado DEBE pedir explícitamente señalar la opción FALSA, INCORRECTA o EL CONCEPTO EQUIVOCADO (ejemplos: "¿Cuál de las siguientes afirmaciones es FALSA respecto a...", "Señala el concepto EQUIVOCADO sobre...", "Todas las siguientes afirmaciones son correctas, EXCEPTO:").
   - 3 opciones (distractores) DEBEN ser afirmaciones rigurosamente VERDADERAS y fundamentadas en el texto.
   - 1 opción ("respuesta_correcta") DEBE ser la afirmación FALSA o que contiene una alteración conceptual categórica (por ejemplo, invertir una vía, alterar un mecanismo, cambiar una ley o atribuir una función contraria).
2. "multi-select" (Aproximadamente 2 preguntas):
   - El enunciado DEBE pedir seleccionar las 2 afirmaciones que son FALSAS o incorrectas sobre el tema (ejemplo: "Selecciona las 2 afirmaciones que son FALSAS o conceptualmente incorrectas sobre...").
   - Las opciones marcadas en "indices_correctos" DEBEN ser exactamente las que contienen los errores conceptuales.

Responde ÚNICAMENTE con un JSON con la estructura:
{
  "preguntas": [
    {
      "id": 1,
      "tipo": "multiple-choice",
      "concepto_evaluado": "Concepto evaluado",
      "pregunta": "¿Cuál de las siguientes afirmaciones es **FALSA** respecto a [concepto]?",
      "opciones": {
        "A": "Afirmación verdadera 1",
        "B": "Afirmación FALSA que contiene el error conceptual",
        "C": "Afirmación verdadera 2",
        "D": "Afirmación verdadera 3"
      },
      "respuesta_correcta": "B",
      "retroalimentacion": {
        "busqueda_google": {
          "consulta": "Búsqueda textual en Google/Wikipedia para verificar el principio evaluado (ej: diferencias entre ...)",
          "tres_vinetas": [
            "Principio verídico directo comprobado en la literatura científica.",
            "Explicación del error conceptual o alteración de la opción falsa.",
            "Fundamento de por qué las opciones restantes sí son válidas."
          ],
          "termino_imagen": "Término conciso para diagrama web"
        }
      }
    },
    {
      "id": 2,
      "tipo": "multi-select",
      "concepto_evaluado": "Concepto evaluado",
      "pregunta": "Selecciona las 2 afirmaciones que son **FALSAS** o incorrectas sobre [concepto]:",
      "opciones_multiples": ["Afirmación Verdadera 1", "Afirmación FALSA 1", "Afirmación Verdadera 2", "Afirmación FALSA 2", "Afirmación Verdadera 3"],
      "indices_correctos": [1, 3],
      "retroalimentacion": {
        "busqueda_google": {
          "consulta": "Búsqueda en Google/Wikipedia sobre errores frecuentes de [concepto]",
          "tres_vinetas": [
            "Principio correcto comprobado.",
            "Motivo por el que las afirmaciones seleccionadas son falsas.",
            "Fundamento de las alternativas verídicas."
          ],
          "termino_imagen": "Término para diagrama"
        }
      }
    }
  ]
}`;

  const userPrompt = `Material ("${title}" - ${category}) [Nivel: ${difficulty.toUpperCase()}]:\n\n${sourceRepresentation}\n\nGenera las ${count} preguntas de afirmación falsa/concepto equivocado (100% en español):`;

  try {
    const rawRes = await queryAICompletion(
      [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt }
      ],
      true
    );

    const parsed = safeParseAIJSON<any>(rawRes);
    if (parsed && Array.isArray(parsed.preguntas) && parsed.preguntas.length > 0) {
        const mapped = parsed.preguntas
          .map((p: any, idx: number): Question | null => {
            const normalized = normalizeRawAIQuestionItem(p, idx, {
              requestedDifficulty: difficulty,
              topicFallback: title,
              effectiveChunks: chunks,
              allowShortAnswer: false,
            });
            if (!normalized) return null;
            return {
              ...normalized,
              id: `q-false-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
              difficulty,
            };
          })
          .filter((q: Question | null): q is Question => q !== null);
        return auditAndFilterGeneratedQuestions(mapped).valid;
      }
  } catch (err) {
    console.warn('[False Concept Generator] Error generando preguntas de afirmación falsa:', err);
  }

  return [];
}

const STUDY_GUIDE_EMOJI_SOURCE = String.raw`(?:[\u{1F1E6}-\u{1F1FF}]{2}|[0-9#*]\uFE0F?\u20E3|\p{Extended_Pictographic}[\uFE0E\uFE0F\u200D\u{1F3FB}-\u{1F3FF}\p{Extended_Pictographic}]*|[✓✔✕✗✖❖🔹🔸🔺🔻🔷🔶])`;
const STUDY_GUIDE_EMOJI_TEST_RE = new RegExp(STUDY_GUIDE_EMOJI_SOURCE, 'u');
const STUDY_GUIDE_EMOJI_REPLACE_RE = new RegExp(STUDY_GUIDE_EMOJI_SOURCE, 'gu');

/**
 * Elimina emojis y pictogramas decorativos de las guías de estudio conservando sangrías Markdown, tablas y KaTeX.
 */
export function stripStudyGuideEmojis(markdownText: string): string {
  if (!markdownText) return '';
  return markdownText
    .split('\n')
    .map((line) => {
      if (!STUDY_GUIDE_EMOJI_TEST_RE.test(line)) return line;
      const indentMatch = line.match(/^([ \t]*)/);
      const leadingIndent = indentMatch ? indentMatch[1] : '';
      const body = line
        .slice(leadingIndent.length)
        .replace(STUDY_GUIDE_EMOJI_REPLACE_RE, '')
        .replace(/ {2,}/g, ' ')
        .replace(/\s+\|(\s*)$/gm, ' |$1')
        .replace(/\s+([,.;:!?])/g, '$1')
        .trimEnd();
      return `${leadingIndent}${body}`;
    })
    .join('\n')
    .replace(/^(#{1,6}|>|[-*+])\s*$/gm, '');
}

/**
 * Convierte secuencias repetitivas de entidades con propiedades farmacocinéticas/clínicas paralelas en una tabla Markdown limpia.
 */
export function convertRepeatedEntityBulletsToTable(text: string): string {
  if (!text) return '';
  const lines = text.split('\n');
  const result: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    const isEntityCandidate = /^[-*+•]\s+\*{0,2}(?:Insulinas?|F[aá]rmacos?|Antibi[oó]ticos?|Antihipertensivos?|Clase|Tipo|Categor[ií]a|Estadio|Grado|Grupo)\b[^\n:]*:\s*(.+)$/i.test(trimmed);

    if (isEntityCandidate) {
      const entities: Array<{ name: string; desc: string; attrs: Record<string, string> }> = [];
      let cur = i;

      while (cur < lines.length) {
        const curTrim = lines[cur].trim();
        const entMatch = curTrim.match(/^[-*+•]\s+\*{0,2}([^\n:]{3,50}?)\*{0,2}:\s*(.*)$/);
        if (!entMatch) break;

        const entName = entMatch[1].replace(/[*]/g, '').trim();
        const entDesc = entMatch[2].trim();

        const attrs: Record<string, string> = {};
        let attrIdx = cur + 1;
        while (attrIdx < lines.length) {
          const attrTrim = lines[attrIdx].trim();
          const attrMatch = attrTrim.match(/^[-*+•]\s+\*{0,2}([A-Za-zÁÉÍÓÚáéíóúñÑ\s/]{3,30}?)\*{0,2}:\s*(.+)$/);
          if (attrMatch) {
            const rawKey = attrMatch[1].replace(/[*]/g, '').trim();
            const attrVal = attrMatch[2].trim();
            if (/^(?:inicio(?:\s+de\s+(?:acci[oó]n|action))?|pico(?:\s+de\s+(?:acci[oó]n|action))?|duraci[oó]n|uso(?:\s+cl[ií]nico)?|dosis|biodisponibilidad|v[ií]a|mecanismo|eliminaci[oó]n)$/i.test(rawKey)) {
              let canonicalKey = rawKey;
              if (/^inicio/i.test(rawKey)) canonicalKey = 'Inicio de acción';
              else if (/^pico/i.test(rawKey)) canonicalKey = 'Pico de acción';
              else if (/^duraci/i.test(rawKey)) canonicalKey = 'Duración';
              else if (/^uso/i.test(rawKey)) canonicalKey = 'Uso clínico';
              attrs[canonicalKey] = attrVal;
              attrIdx++;
              continue;
            }
          }
          break;
        }

        if (Object.keys(attrs).length >= 2) {
          entities.push({ name: entName, desc: entDesc, attrs });
          cur = attrIdx;
        } else {
          break;
        }
      }

      if (entities.length >= 2) {
        const colSet = new Set<string>();
        entities.forEach(e => Object.keys(e.attrs).forEach(k => colSet.add(k)));
        const attrCols = Array.from(colSet);

        const headers = ['Tipo / Entidad', 'Descripción / Análogos', ...attrCols];
        result.push('');
        result.push(`| ${headers.join(' | ')} |`);
        result.push(`| ${headers.map(() => ':---').join(' | ')} |`);

        entities.forEach(e => {
          const rowVals = [
            `**${e.name}**`,
            e.desc || '—',
            ...attrCols.map(col => e.attrs[col] || '—')
          ];
          result.push(`| ${rowVals.join(' | ')} |`);
        });
        result.push('');

        i = cur;
        continue;
      }
    }

    result.push(line);
    i++;
  }

  return result.join('\n');
}

/**
 * Normaliza guías de estudio para evitar listas jerárquicas o cascadas excesivas de viñetas.
 * Convierte viñetas principales que actúan como títulos de sección o fármacos en encabezados '###' o '####',
 * transforma entidades paralelas con atributos repetitivos en tablas Markdown,
 * y aplana sub-viñetas anidadas en propiedades en negrita o párrafos legibles.
 */
export function normalizeStudyGuideBullets(text: string): string {
  if (!text) return '';

  const processed = convertRepeatedEntityBulletsToTable(text);
  const lines = processed.split('\n');
  const result: string[] = [];

  const CATEGORY_NAMES = /^(?:mecanismo(?:\s+de\s+acci[oó]n)?|farmacocin[eé]tica|farmacodin[aá]mica|efectos\s+(?:adversos|secundarios)|contraindicaciones|indicaciones(?:\s+terap[eé]uticas)?|clasificaci[oó]n(?:\s+por\s+[^\n:]+)?|diagn[oó]stico|criterios(?:\s+diagn[oó]sticos)?|fisiopatolog[ií]a|manifestaciones(?:\s+cl[ií]nicas)?|tratamiento|prevenci[oó]n|posolog[ií]a|cuadro\s+cl[ií]nico)$/i;
  const ATTRIBUTE_KEYS = /^(?:inicio|pico|duraci[oó]n|uso|dosis|absorci[oó]n|eliminaci[oó]n|metabolismo|biodisponibilidad|v[ií]a|hep[aá]tico|perif[eé]rico|intestinal|gastrointestinales|deficiencia|acidosis)\b/i;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (trimmed.startsWith('|') || trimmed.startsWith('#') || trimmed.startsWith('>') || trimmed.startsWith('```')) {
      result.push(line);
      continue;
    }

    // 1. Detectar categorías que actúan como encabezado de sección terminando en ':' sin contenido posterior (solo si ya es viñeta o encabezado en negrita)
    const emptyColonCategory = trimmed.match(/^(?:[-*+•]\s+\*{0,2}|\*{2})([A-Za-z0-9ÁÉÍÓÚáéíóúñÑ][A-Za-z0-9ÁÉÍÓÚáéíóúñÑ\s/()-]{2,45}?)\*{0,2}:\s*$/);
    if (emptyColonCategory) {
      const catName = emptyColonCategory[1].replace(/[:*]/g, '').trim();
      if (!ATTRIBUTE_KEYS.test(catName) || CATEGORY_NAMES.test(catName)) {
        result.push('');
        result.push(`#### ${catName}`);
        result.push('');
        continue;
      }
    }

    // 2. Detectar SOLO viñetas reales o etiquetas explícitamente en negrita con ':' (NUNCA convertir prosa normal con ':' en viñeta)
    const bulletWithDesc = trimmed.match(/^(?:[-*+•]\s+\*{0,2}|^\*{2})([A-Za-z0-9ÁÉÍÓÚáéíóúñÑ][A-Za-z0-9ÁÉÍÓÚáéíóúñÑ\s/()-]{2,45}?)(?::\*\*|\*\*\s*:|\s*:)\s*(.+)$/);
    if (bulletWithDesc && !line.startsWith('>') && !line.startsWith('#') && !line.startsWith('|')) {
      const startsWithBullet = /^[-*+•]\s+/.test(trimmed);
      const startsWithBoldLabel = /^\*\*[^*]{2,45}\*\*\s*:/.test(trimmed) || /^\*\*[^*]{2,45}:\*\*/.test(trimmed);
      if (startsWithBullet || startsWithBoldLabel) {
        const title = bulletWithDesc[1].replace(/[:*]/g, '').trim();
        const desc = bulletWithDesc[2].trim();

        if (CATEGORY_NAMES.test(title)) {
          result.push('');
          result.push(`#### ${title}`);
          if (desc) result.push(desc);
          result.push('');
          continue;
        }

        if (startsWithBullet) {
          result.push(`* **${title}:** ${desc}`);
          continue;
        }
      }
    }

    // 3. Aplanar cualquier otra sub-viñeta anidada a viñeta limpia de primer nivel
    const indentedBullet = line.match(/^(\s{2,}|\t)[-*+•]\s+(.+)$/);
    if (indentedBullet) {
      const content = indentedBullet[2].trim();
      const propMatch = content.match(/^\*{0,2}([^*:\n]{2,45}?)\*{0,2}(?::\*\*|\*\*:\s*|\*\*\s*:|:\s*|\s*:)\s*(.+)$/);
      if (propMatch) {
        result.push(`* **${propMatch[1].trim()}:** ${propMatch[2].trim()}`);
      } else {
        result.push(`* ${content}`);
      }
      continue;
    }

    result.push(line);
  }

  return result.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Remueve resúmenes ejecutivos, visiones epistémicas, preámbulos meta-analíticos y emojis
 * de las guías de estudio para entrar directamente en la materia.
 */
export function stripExecutiveSummaryPreamble(markdownText: string): string {
  if (!markdownText) return '';
  let cleaned = markdownText;

  // 1. Quitar bloques blockquote (> ...) que contengan 'resumen ejecutivo' o 'visión epistémica'
  cleaned = cleaned.replace(/(?:^|\n)(>[^\n]*\n*)+/gi, (match) => {
    if (/resumen\s+ejecutivo|visi[oó]n\s+epist[eé]mica/i.test(match)) {
      return '\n';
    }
    return match;
  });

  // 2. Quitar párrafos o encabezados directos de 'Resumen Ejecutivo' o 'Visión Epistémica'
  cleaned = cleaned.replace(/(?:^|\n)(?:#{1,4}\s*)?\*{0,2}(?:Resumen\s+Ejecutivo|Visi[oó]n\s+Epist[eé]mica)[^\n]*\*{0,2}[:\-]?\s*(?:\n+(?:(?!#{1,3}\s)[^\n]+\n*)*)?/gi, () => {
    return '\n';
  });

  // 3. Quitar introducciones meta-analíticas redundantes iniciales antes del primer ##
  cleaned = cleaned.replace(/^(#\s+[^\n]+\n+)(?:(?:El presente tratado|Este documento analiza|En esta gu[íi]a de estudio)[^\n]+\n+)+/gi, '$1\n');

  cleaned = normalizeStudyGuideBullets(cleaned);
  cleaned = sanitizeRepetitionLoops(cleaned);
  cleaned = stripStudyGuideEmojis(cleaned);
  cleaned = sanitizeMarkdownHeadings(cleaned);
  cleaned = cleaned.replace(/\bPerlas?\s+Claves?\b\s*:/gi, 'Nota:');

  // 4. Prohibido mencionar la palabra "diapositiva" en la guía de estudio
  cleaned = cleaned
    .replace(/\bdiapositiva\s+por\s+diapositiva\b/gi, 'sección por sección')
    .replace(/\bsecci[oó]n\s+por\s+secci[oó]n\s*\/\s*diapositiva\s+por\s+diapositiva\b/gi, 'sección por sección')
    .replace(/\bdiapositiva\s*[\/\-]\s*secci[oó]n\b/gi, 'sección')
    .replace(/\bsecci[oó]n\s*[\/\-]\s*diapositiva\b/gi, 'sección')
    .replace(/\b(?:en|de|la|esta|cada)\s+diapositivas?\b/gi, (match) => {
      return match.replace(/diapositivas?/i, (m) => m.toLowerCase().endsWith('s') ? 'secciones' : 'sección');
    })
    .replace(/\bDiapositivas?\s+(\d+)\b/g, 'Sección $1')
    .replace(/\bdiapositivas?\s+(\d+)\b/g, 'sección $1')
    .replace(/\bDiapositivas\b/g, 'Secciones')
    .replace(/\bDiapositiva\b/g, 'Sección')
    .replace(/\bdiapositivas\b/g, 'secciones')
    .replace(/\bdiapositiva\b/g, 'sección');

  // 5. Reparar delimitadores $$ duplicados o partidos internamente
  cleaned = cleaned.replace(/\$\$([\s\S]+?)\$\$/g, (match, inner) => {
    if (inner.includes('$$')) {
      const parts = inner.split('$$').map((p: string) => p.trim()).filter(Boolean);
      const longest = parts.reduce((a: string, b: string) => (b.length > a.length ? b : a), '');
      return `$$${longest}$$`;
    }
    return match;
  });

  return cleaned.replace(/\n{3,}/g, '\n\n').trim();
}

const STUDY_GUIDE_RICH_FORMAT_RULES = `FORMATO EDITORIAL ACADÉMICO EQUILIBRADO (PROSA PRIMERO + VIÑETAS SELECTIVAS):
- ${ANTI_METADATA_TRIVIA_DIRECTIVE}
- PROSA FLUIDA DE EXTENSIÓN VARIABLE COMO VOZ PRINCIPAL (70-80% del contenido):
  * Encabezados de sección ('### [Tema General]') y subtemas ('#### [Aspecto o Subtema]').
  * Redacta principalmente mediante párrafos explicativos cohesivos que alternen ritmo de forma natural: combina párrafos breves de síntesis (2-3 oraciones) con párrafos analíticos más desarrollados (4-6 oraciones) cuando expliques causas, mecanismos, debates o implicaciones.
  * MODERACIÓN ESTRICTA CON VIÑETAS (NO las elimines todas, pero úsalas con moderación — aprox. 20-25% del texto): reserva las listas con viñetas ('* **Término:** detalle') EXCLUSIVAMENTE para enumeraciones reales, taxonomías cortas, requisitos, criterios o pasos discretos (máximo 3-4 ítems por lista, nunca en todos los subtítulos seguidos).
- TABLAS COMPARATIVAS MARKDOWN: Cuando compares 2 o más entidades, teorías, normas, fármacos o estadios con atributos paralelos, utiliza SIEMPRE una tabla Markdown limpia:
  | Entidad / Categoría | Características Clave | Aplicación / Efecto |
  | :--- | :--- | :--- |
  | Dato A | Dato B | Dato C |
  Sin líneas en blanco entre filas y SIN encerrar tablas en bloques \`\`\`.
- INCLUYE ocasionalmente bloques de nota/alerta usando citas: \`> **Nota:** ...\` o \`> **Error Frecuente:** ...\`.
- FÓRMULAS Y CADENAS CONCEPTUALES KATEX: Usa KaTeX para fórmulas matemáticas/químicas reales o secuencias simbólicas BREVES (máximo 2-3 nodos cortos, ej. \`$$\\text{Estímulo} \\xrightarrow{\\text{Mecanismo}} \\text{Efecto}$$\`). Evita oraciones largas dentro de \`\\text{}\` en una sola línea.
- REGLAS ESTRICTAS:
  * PROHIBIDO USAR LA PALABRA 'DIAPOSITIVA', 'DIAPOSITIVAS' O 'SLIDE': usa 'Sección', 'Tema' o el nombre conceptual directo.
  * SINTAXIS KATEX BALANCEADA: NUNCA anides $$ o $ dentro de otra fórmula ni dentro de \\text{}.
  * PROHIBIDO usar emojis, pictogramas ni íconos Unicode (ej. 🟢, 📘, 🔴, 🟡, 💡, 📌, ⚠️, ✅, ❌, 🎯, 🚀).`;

function buildBalancedStudyExcerpt(text: string, maxChars: number): string {
  if (!text || text.length <= maxChars) return text;

  const snapEnd = (idx: number): number => {
    const nl = text.lastIndexOf('\n', idx);
    return nl > idx - 350 ? nl : idx;
  };
  const snapStart = (idx: number): number => {
    const nl = text.indexOf('\n', idx);
    return nl !== -1 && nl < idx + 350 ? nl + 1 : idx;
  };

  const headLen = Math.floor(maxChars * 0.4);
  const midLen = Math.floor(maxChars * 0.3);
  const tailLen = maxChars - headLen - midLen;

  const headEnd = snapEnd(headLen);
  const midCenter = Math.floor(text.length * 0.5);
  const midStart = snapStart(Math.max(headEnd + 1, midCenter - Math.floor(midLen / 2)));
  const midEnd = snapEnd(Math.min(text.length, midStart + midLen));
  const tailStart = snapStart(Math.max(midEnd + 1, text.length - tailLen));

  return [
    text.slice(0, headEnd).trim(),
    '[... sección intermedia preservada de forma proporcional ...]',
    text.slice(midStart, midEnd).trim(),
    '[... sección final del documento ...]',
    text.slice(tailStart).trim(),
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** Generación de Guía de Estudio bajo demanda con 3 niveles de extensión (1x, 2x, 3x) y generación modular continua */
export async function generateAIStudyGuide(
  rawText: string,
  title: string,
  category: string,
  depth: StudyGuideDepth = 'ultra',
  onProgress?: (message: string, percent: number) => void
): Promise<string> {
  const settings = getAISettings();
  const cleanInput = stripNonAcademicSlideNoise((rawText || '').trim());
  const langDetection = detectDocumentLanguage(cleanInput);
  const translationDirective = getSpanishTranslationDirective(langDetection.detectedLanguage);

  if (!settings.enabled) {
    return '';
  }

  const cleanBase = normalizeOpenAIBaseUrl(settings.baseUrl || '');
  const isGroqTier = cleanBase.includes('api.groq.com');
  const isCompactModel = isGroqTier && /allam/i.test(settings.model || '');
  const groqInputBudget = isCompactModel ? 4500 : 10500;
  const effectiveStudyInput = isGroqTier
    ? buildBalancedStudyExcerpt(cleanInput, groqInputBudget)
    : cleanInput;

  const errors: string[] = [];
  const runModule = async (
    label: string,
    percent: number,
    systemPrompt: string,
    userPrompt: string,
    desiredMaxTokens: number
  ): Promise<string> => {
    onProgress?.(label, percent);
    const maxTokens = isCompactModel
      ? Math.min(desiredMaxTokens, 2400)
      : desiredMaxTokens;
    try {
      return await queryAICompletion(
        [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        false,
        undefined,
        {
          max_tokens: maxTokens,
          temperature: 0.35,
          frequency_penalty: 0.25,
          presence_penalty: 0.1,
          onRetryWait: (waitMs) => {
            const waitSecs = Math.max(1, Math.ceil(waitMs / 1000));
            onProgress?.(`${label} (pausa Groq ${waitSecs}s por límite TPM...)`, percent);
          },
        }
      );
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      console.warn(`[StudyGuide AI] Error en ${label}:`, msg);
      errors.push(`${label}: ${msg}`);
      return '';
    }
  };

  // --- MODO 1: ESENCIAL (1x - Síntesis y núcleos conceptuales rápidos) ---
  if (depth === 'essential') {
    const systemPrompt = `Eres un catedrático universitario de élite y redactor académico principal de ContraReloj Study.
Tu misión es generar una GUÍA DE ESTUDIO ESENCIAL Y DE ALTO IMPACTO (1x) en Markdown.
Condensa los pilares teóricos, núcleos conceptuales ineludibles, definiciones clave y cuadros comparativos rápidos para consolidación veloz.

${translationDirective}

${STUDY_GUIDE_RICH_FORMAT_RULES}

REGLA ESTRICTA DE ENTRADA:
- PROHIBIDO incluir resúmenes ejecutivos, visiones epistémicas o párrafos meta-introductorios (ej. 'El presente tratado...', 'Este documento analiza...').
- Entra DIRECTAMENTE a la materia desde la primera línea bajo el título.

ESTRUCTURA DIDÁCTICA EXIGIDA:
# Guía de Estudio Esencial: ${title}

## 1. Núcleos Conceptuales y Definiciones Clave
(Definiciones precisas de los términos basales del material y al menos un bloque \`> **Concepto Crítico:**\`)

## 2. Vías, Fórmulas y Mecanismos Críticos
(Relaciones de causa-efecto esenciales en KaTeX y puntos de inflexión conceptual)

## 3. Cuadro Comparativo de Alto Rendimiento
(Tabla Markdown obligatoria con las principales distinciones entre elementos del tema)

## 4. Mnemotecnias y Claves de Examen
(Reglas nemotécnicas directas y perlas \`> **Pregunta Trampa:**\`)`;

    const userPrompt = `DOCUMENTO BASE ("${title}" - ${category}):
${effectiveStudyInput}

Genera la Guía de Estudio Esencial completa en español (Markdown) incluyendo tabla comparativa y bloque de perlas:`;

    const res = await runModule(
      'Generando Guía Esencial: síntesis de núcleos, tablas y claves...',
      40,
      systemPrompt,
      userPrompt,
      6144
    );
    if (!res.trim() && errors.length > 0) {
      throw new Error(`No se pudo generar la Guía Esencial. ${errors[0]}`);
    }
    onProgress?.('Guía Esencial completada.', 100);
    return stripExecutiveSummaryPreamble(res.trim());
  }

  // --- MODO 2: COMPLETA (2x - Desarrollo sección por sección y tablas comparativas) ---
  if (depth === 'complete') {
    const phase1System = `Eres un catedrático universitario de élite y redactor académico principal de ContraReloj Study.
Tu misión es redactar la PRIMERA PARTE (Fase 1) de una GUÍA DE ESTUDIO COMPLETA Y DETALLADA (2x) en Markdown.
Esta fase debe cubrir con exhaustividad los fundamentos teóricos y el recorrido sistemático sección por sección.

${translationDirective}

${STUDY_GUIDE_RICH_FORMAT_RULES}

REGLA ESTRICTA DE ENTRADA:
- PROHIBIDO incluir resúmenes ejecutivos, visiones epistémicas o párrafos meta-introductorios (ej. 'El presente tratado...', 'Este documento analiza...').
- Entra DIRECTAMENTE a los fundamentos y desarrollo temático.

ESTRUCTURA DE LA FASE 1:
# Guía de Estudio Completa: ${title}

## 1. Fundamentos y Marco Teórico Integral
(Principios basales, taxonomía, definiciones formales, fórmulas/cadenas causales y cuadro resumen inicial en Markdown)

## 2. Desarrollo Sistemático Exhaustivo (Sección por Sección)
(Desarrollo riguroso de cada tema y subtema del material original con subtítulos '### [Nombre del Tema]'. Predomina la prosa académica en párrafos de extensión variable (alternando párrafos concisos de 2-3 oraciones con párrafos analíticos de 4-6 oraciones), reservando viñetas solo de forma moderada para enumeraciones o criterios puntuales, junto con tablas comparativas y bloques \`> **Nota:**\`)`;

    const phase1User = `DOCUMENTO ORIGINAL ("${title}" - ${category}):
${effectiveStudyInput}

Redacta la Fase 1 de la Guía de Estudio Completa en español (Markdown). Cubre minuciosamente cada sección con formato rico:`;

    const part1 = await runModule(
      'Fase 1/2: Desarrollando marco teórico y desglose sección por sección (2x)...',
      25,
      phase1System,
      phase1User,
      8192
    );

    const phase2System = `Eres un catedrático universitario de élite y redactor académico principal de ContraReloj Study.
Tu misión es redactar la SEGUNDA PARTE (Fase 2) de la GUÍA DE ESTUDIO COMPLETA (2x) en Markdown.
Debes crear tablas comparativas exhaustivas, casos prácticos, perlas clínicas/analíticas y mnemotecnias avanzadas que complementen la Fase 1.

${translationDirective}

${STUDY_GUIDE_RICH_FORMAT_RULES}

ESTRUCTURA DE LA FASE 2:
## 3. Cuadros Comparativos, Clasificaciones y Vías de Acción
(Mínimo 2 tablas comparativas extensas en Markdown contrastando todas las entidades, fármacos o categorías del tema)

## 4. Perlas de Examen, Casos Prácticos y Errores Habituales
(Diferenciaciones sutiles, preguntas trampa típicas de examen en bloques \`> **Pregunta Trampa:**\`, análisis diferencial y razonamiento analítico)

## 5. Mnemotecnias y Síntesis de Alto Rendimiento
(Reglas nemotécnicas estructuradas, acrónimos mnemónicos y resumen de consolidación rápida)`;

    const phase2User = `DOCUMENTO ORIGINAL ("${title}" - ${category}):
${effectiveStudyInput}

Redacta la Fase 2 (Tablas comparativas Markdown obligatorias, perlas de examen y mnemotecnias) en español:`;

    const part2 = await runModule(
      'Fase 2/2: Creando cuadros comparativos extensos, perlas y mnemotecnias...',
      70,
      phase2System,
      phase2User,
      8192
    );

    const parts2x = [part1.trim(), part2.trim()].filter(p => p.length > 50);
    if (parts2x.length === 0 && errors.length > 0) {
      throw new Error(`No se pudo generar la Guía Completa. ${errors[0]}`);
    }
    onProgress?.('Guía Completa (2x) consolidada con éxito.', 100);
    return stripExecutiveSummaryPreamble(parts2x.join('\n\n---\n\n') || part1 || part2 || '');
  }

  // --- MODO 3: ULTRA-EXHAUSTIVA (3x - Tratado académico profundo sin límites) ---
  const p1System = `Eres un catedrático de honor y redactor de tratados académicos para ContraReloj Study.
Tu misión es redactar el MÓDULO 1 de una GUÍA DE ESTUDIO MAGNA ULTRA-EXHAUSTIVA (3x) en Markdown.
Este módulo debe ser de máxima profundidad científica y académica, sin recortar ni condensar nada.

${translationDirective}

${STUDY_GUIDE_RICH_FORMAT_RULES}

REGLA ESTRICTA DE ENTRADA:
- PROHIBIDO incluir resúmenes ejecutivos, visiones epistémicas ni párrafos de preámbulo meta-analíticos (ej. 'El presente tratado constituye una disección analítica...', 'Este documento analiza...').
- Entra DIRECTAMENTE a los fundamentos conceptuales y fisiopatológicos/estructurales.

ESTRUCTURA DEL MÓDULO 1:
# Tratado y Guía de Estudio Magna: ${title}

## 1. Fundamentos Teóricos, Marco Conceptual y Fisiopatológico / Estructural
(Principios basales, leyes o axiomas en KaTeX que rigen el tema, taxonomía detallada en tabla Markdown y causalidad profunda con perlas \`> **Concepto Basal:**\`)

## 2. Glosario Técnico Exhaustivo y Nomenclatura Especializada
(Definición rigurosa, etimología conceptual y contexto clínico/teórico de cada término técnico mencionado en el material)`;

  const p1User = `DOCUMENTO COMPLETO ("${title}" - ${category}):
${effectiveStudyInput}

Redacta el Módulo 1 con máxima amplitud, rigor y tabla taxonómica Markdown en español:`;

  const mod1 = await runModule(
    'Fase 1/3: Fundamentación estructural, marco conceptual y glosario profundo...',
    15,
    p1System,
    p1User,
    8192
  );

  const p2System = `Eres un catedrático de honor y redactor de tratados académicos para ContraReloj Study.
Tu misión es redactar el MÓDULO 2 de la GUÍA DE ESTUDIO MAGNA ULTRA-EXHAUSTIVA (3x) en Markdown.
DEBES RECORRER CADA TEMA Y SECCIÓN DEL DOCUMENTO ORIGINAL SIN SALTARTE NINGUNO.
Desglosa cada concepto, fórmula, fármaco, reacción o estructura con detalle anatómico/molecular/conceptual.

${translationDirective}

${STUDY_GUIDE_RICH_FORMAT_RULES}

ESTRUCTURA DEL MÓDULO 2:
## 3. Desarrollo Sistemático Minucioso (Sección por Sección)
(Desarrolla cada sección o subtema con subtítulo '### [Nombre del Tema]' usando principalmente prosa académica fluida en párrafos de extensión variable (alternando síntesis de 2-3 oraciones con explicaciones completas de 4-6 oraciones). Emplea viñetas con moderación únicamente para enumeraciones, taxonomías o criterios discretos (nunca en todos los apartados ni anidadas), y usa tablas comparativas Markdown para contrastar entidades, teorías o clasificaciones).`;

  const p2User = `DOCUMENTO COMPLETO ("${title}" - ${category}):
${effectiveStudyInput}

Redacta el Módulo 2 con desarrollo exhaustivo sección por sección y tablas de síntesis en español (Markdown):`;

  const mod2 = await runModule(
    'Fase 2/3: Recorrido minucioso sección por sección (3x)...',
    45,
    p2System,
    p2User,
    10240
  );

  const p3System = `Eres un catedrático de honor y redactor de tratados académicos para ContraReloj Study.
Tu misión es redactar el MÓDULO 3 de la GUÍA DE ESTUDIO MAGNA ULTRA-EXHAUSTIVA (3x) en Markdown.
Construye las tablas comparativas más exhaustivas posibles, casos de examen analítico y mnemotecnias de consolidación.

${translationDirective}

${STUDY_GUIDE_RICH_FORMAT_RULES}

ESTRUCTURA DEL MÓDULO 3:
## 4. Cuadros Comparativos Matriciales y Algoritmos Diferenciales
(Mínimo 2 grandes tablas Markdown completas con formato estricto | Col 1 | Col 2 | Col 3 | que contrasten todos los elementos del tema sin omitir filas ni columnas)

## 5. Casos Prácticos de Examen, Perlas Clínicas y Preguntas Trampa Frecuentes
(Casos de razonamiento complejo, diagnósticos diferenciales, bloques \`> **Pregunta Trampa:**\` y errores habituales)

## 6. Mnemotecnias Avanzadas y Síntesis de Retención de Máximo Rendimiento
(Acrónimos, analogías estructuradas y tabla/mapa nemotécnico final para fijar todo el contenido en memoria de largo plazo)`;

  const p3User = `DOCUMENTO COMPLETO ("${title}" - ${category}):
${effectiveStudyInput}

Redacta el Módulo 3 completo en español (Markdown) asegurando grandes tablas matriciales, casos prácticos, bloques de perlas y mnemotecnias:`;

  const mod3 = await runModule(
    'Fase 3/3: Creando grandes tablas matriciales, casos clínicos de examen y mnemotecnias...',
    80,
    p3System,
    p3User,
    10240
  );

  const sections = [mod1.trim(), mod2.trim(), mod3.trim()].filter(s => s.length > 50);
  if (sections.length === 0 && errors.length > 0) {
    throw new Error(`No se pudo generar la Guía de Estudio Magna. ${errors[0]}`);
  }
  onProgress?.('Tratado y Guía Magna Ultra-Exhaustiva (3x) consolidada con éxito.', 100);
  return stripExecutiveSummaryPreamble(sections.join('\n\n---\n\n') || mod1 || mod2 || mod3 || '');
}

/** Generación de Episodio de Podcast bajo demanda con extensión multi-acto y mandato prioritario del usuario */
export async function generateAIPodcast(
  rawText: string,
  title: string,
  category: string,
  optionsOrOrientation?: string | PodcastGenerationOptions
): Promise<PodcastEpisode | null> {
  const options: PodcastGenerationOptions = typeof optionsOrOrientation === 'string'
    ? { orientation: optionsOrOrientation, format: 'detailed', duration: 'normal' }
    : (optionsOrOrientation || { format: 'detailed', duration: 'normal' });

  const selectedFormat: PodcastFormat = options.format || 'detailed';
  const selectedDuration: PodcastDuration = options.duration || 'normal';
  const customOrientation = options.orientation?.trim() || '';
  const onProgress = options.onProgress;

  // Escanear material de estudio completo hasta 70.000 caracteres filtrando ruido de diapositivas
  const fullMaterial = stripNonAcademicSlideNoise(rawText || '').slice(0, 70000);

  const settings = getAISettings();
  if (!settings.enabled) {
    throw new Error('La integración de IA está desactivada en la configuración.');
  }

  const langDetection = detectDocumentLanguage(fullMaterial);
  const translationDirective = getSpanishTranslationDirective(langDetection.detectedLanguage);

  // Variedad de estilos de apertura para evitar que todos los podcasts suenen iguales
  const openingStyles = [
    'Apertura in medias res: Entrar directamente al núcleo de un dilema o enigma fascinante sin introducciones formales.',
    'Apertura socrática: Uno de los presentadores formula una pregunta provocadora o contraintuitiva sobre el tema.',
    'Apertura con paradoja cotidiana: Iniciar con un problema real que despierta curiosidad inmediata antes de desvelar la teoría.',
    'Apertura con trampas conceptuales: Iniciar advirtiendo sobre el error más común y peligroso que la gente comete con este tema.',
    'Apertura dialéctica: Plantear un debate con dos posturas encontradas que se reconciliarán a lo largo del análisis.',
  ];
  const randomOpeningStyle = openingStyles[Math.floor(Math.random() * openingStyles.length)];

  const plan = computePodcastLengthPlan(
    selectedDuration,
    customOrientation,
    fullMaterial.length,
    selectedFormat
  );

  const promptCtx = {
    title,
    category,
    fullMaterial,
    selectedFormat,
    plan,
    customOrientation,
    translationDirective,
    previousPodcast: options.previousPodcast,
    openingStyle: randomOpeningStyle,
  };

  const extractTurns = (rawResponse: string): { titleCandidate: string; turns: DialogueTurnDraft[] } => {
    const parsed = safeParseAIJSON<any>(rawResponse);
    const rawList = Array.isArray(parsed?.podcast?.dialogue)
      ? parsed.podcast.dialogue
      : Array.isArray(parsed?.dialogue)
      ? parsed.dialogue
      : [];

    const turns: DialogueTurnDraft[] = [];
    for (let i = 0; i < rawList.length; i++) {
      const item = rawList[i];
      const cleanedText = sanitizePodcastText(item?.text || '').trim();
      if (!cleanedText) continue;
      const speaker = typeof item?.speaker === 'string' && item.speaker.trim()
        ? item.speaker.trim()
        : (i % 2 === 0 ? 'Sofía' : 'Mateo');
      turns.push({ speaker, text: cleanedText });
    }

    const titleCandidate = sanitizePodcastText(parsed?.podcast?.title || parsed?.title || '').trim();
    return { titleCandidate, turns };
  };

  const runBoundedCompletion = async (
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
    maxTokens: number,
    stageLabel: string,
    maxWaitMs: number,
    wallTimeoutMs: number
  ): Promise<string> => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      return await Promise.race([
        queryAICompletion(messages, true, undefined, {
          temperature: 0.75,
          max_tokens: maxTokens,
          maxRetryWaitMs: maxWaitMs,
          onRetryWait: (waitMs) => {
            const waitSecs = Math.max(1, Math.ceil(waitMs / 1000));
            onProgress?.(`${stageLabel} (pausa Groq ${waitSecs}s por límite TPM)...`);
          },
        }),
        new Promise<string>((_, reject) => {
          timer = setTimeout(() => {
            reject(new Error(`Tiempo máximo agotado en ${stageLabel}`));
          }, wallTimeoutMs);
        }),
      ]);
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
  };

  try {
    let episodeTitle = `Repaso: ${title}`;
    const accumulatedTurns: DialogueTurnDraft[] = [];

    const maxAllowedSecs = Math.round(plan.maxMinutes * 60);
    const minSecsFloor = Math.round(plan.minMinutes * 60);
    let actInterrupted = false;

    for (let actIdx = 0; actIdx < plan.actsCount; actIdx++) {
      // Pausa breve entre actos para evitar picos back-to-back TPM 429 en Groq
      if (actIdx > 0) {
        await new Promise((resolve) => setTimeout(resolve, 1800));
      }

      const currentWordsNow = countDialogueWords(accumulatedTurns);
      const currentSecsNow = computeDialogueDurationSecs(accumulatedTurns);
      // Si ya estamos cerca del tope superior, saltar actos intermedios para no sobrepasar el intervalo pedido
      if (actIdx > 0 && currentSecsNow >= maxAllowedSecs * 0.90) {
        const closingSpeaker = getNextPodcastSpeaker(accumulatedTurns[accumulatedTurns.length - 1]?.speaker);
        accumulatedTurns.push({
          speaker: closingSpeaker,
          text: `Con estos principios clave cerramos nuestro repaso sobre ${title}. ¡Éxito en tu estudio!`,
        });
        break;
      }

      const stageLabel = plan.actsCount > 1
        ? `Redactando parte ${actIdx + 1} de ${plan.actsCount} (${plan.targetMinutes} min aprox.)`
        : 'Redactando guion de podcast con IA';
      onProgress?.(`${stageLabel}...`);

      const { systemPrompt, userPrompt } = buildPodcastActPrompts(
        promptCtx,
        actIdx,
        accumulatedTurns,
        {
          remainingWords: Math.max(120, plan.targetWords - currentWordsNow),
          remainingActs: Math.max(1, plan.actsCount - actIdx),
        }
      );
      try {
        const res = await runBoundedCompletion(
          [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          plan.maxTokensPerAct,
          stageLabel,
          actIdx === 0 ? 35000 : 45000,
          120000
        );
        const extracted = extractTurns(res);
        if (actIdx === 0 && extracted.titleCandidate) {
          episodeTitle = extracted.titleCandidate;
        }
        if (extracted.turns.length > 0) {
          accumulatedTurns.push(...extracted.turns);
        } else if (actIdx === 0) {
          throw new Error('El modelo de IA devolvió una respuesta sin guion de podcast válido.');
        }
      } catch (actErr) {
        // Solo propagar error si falló el primer acto o casi no hay contenido base;
        // si ya tenemos base, saltar al bucle de continuaciones para intentar alcanzar minSecsFloor.
        if (actIdx === 0 || accumulatedTurns.length < 4) {
          throw actErr;
        }
        actInterrupted = true;
        console.warn(`[Podcast AI] Acto ${actIdx + 1} interrumpido por límite transitorio; intentando completar duración mediante continuación:`, actErr);
        break;
      }
    }

    // Refuerzo automático si el modelo generó menos duración del mínimo estricto
    const maxContinuations = plan.durationMode === 'long' ? 4 : plan.durationMode === 'normal' ? 2 : 1;

    for (let cont = 0; cont < maxContinuations; cont++) {
      const currentWords = countDialogueWords(accumulatedTurns);
      const currentSecs = computeDialogueDurationSecs(accumulatedTurns);
      if (currentWords >= plan.minWords && currentSecs >= minSecsFloor) {
        break;
      }
      if (currentSecs >= maxAllowedSecs * 0.92) {
        break;
      }

      if (cont > 0 || actInterrupted) {
        await new Promise((resolve) => setTimeout(resolve, 1800));
      }

      // Quitar despedida prematura antes de continuar para evitar dobles cierres
      const lastText = accumulatedTurns[accumulatedTurns.length - 1]?.text || '';
      if (
        accumulatedTurns.length > 3 &&
        /\b(cerramos|hasta la pr[oó]xima|nos vemos|nos escuchamos|mucho [eé]xito|eso es todo por hoy|gracias por escuchar)\b/i.test(lastText)
      ) {
        accumulatedTurns.pop();
      }

      const contLabel = `Ajustando extensión (${Math.floor(currentSecs / 60)}:${String(currentSecs % 60).padStart(2, '0')} -> ${plan.minMinutes}–${plan.maxMinutes} min)`;
      onProgress?.(`${contLabel}...`);
      const { systemPrompt, userPrompt } = buildDeficitContinuationPrompts(
        promptCtx,
        accumulatedTurns,
        countDialogueWords(accumulatedTurns),
        computeDialogueDurationSecs(accumulatedTurns),
        cont
      );

      try {
        const contRes = await runBoundedCompletion(
          [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          Math.min(4096, Math.max(2200, plan.maxTokensPerAct)),
          contLabel,
          35000,
          95000
        );
        const extracted = extractTurns(contRes);
        if (extracted.turns.length === 0) break;
        accumulatedTurns.push(...extracted.turns);
      } catch (contErr) {
        console.warn('[Podcast AI] Continuación omitida tras límite transitorio:', contErr);
        break;
      }
    }

    // Si algún acto quedó interrumpido y el guion no cierra naturalmente, agregar cierre breve
    if (actInterrupted && accumulatedTurns.length > 0) {
      const tailText = accumulatedTurns[accumulatedTurns.length - 1]?.text || '';
      if (!/\b(cerramos|hasta la pr[oó]xima|nos vemos|nos escuchamos|mucho [eé]xito|eso es todo por hoy|gracias por escuchar)\b/i.test(tailText)) {
        const closingSpeaker = getNextPodcastSpeaker(accumulatedTurns[accumulatedTurns.length - 1]?.speaker);
        accumulatedTurns.push({
          speaker: closingSpeaker,
          text: `Y con estos núcleos conceptuales esenciales cerramos nuestra sesión de repaso sobre ${title}. ¡Mucho éxito en tu estudio!`,
        });
      }
    }

    const finalSecsBeforeCap = computeDialogueDurationSecs(accumulatedTurns);
    if (finalSecsBeforeCap < minSecsFloor) {
      console.warn(
        `[Podcast AI] El episodio quedó en ${finalSecsBeforeCap}s, por debajo del mínimo solicitado (${minSecsFloor}s) debido a límites del proveedor de IA.`
      );
    }

    // Garantía dura de tope superior: nunca exceder maxMinutes del intervalo seleccionado
    const boundedTurns = enforcePodcastUpperBound(accumulatedTurns, plan);

    if (boundedTurns.length > 0) {
      // Normalización continua de marcas de tiempo usando el estimador calibrado único
      let accumulatedSecs = 0;
      const normalizedDialogue = boundedTurns.map((item) => {
        const currentSecs = accumulatedSecs;
        const mins = Math.floor(currentSecs / 60);
        const secs = Math.floor(currentSecs % 60);
        const timeFormatted = `${mins}:${secs < 10 ? '0' : ''}${secs}`;

        accumulatedSecs += estimateTurnDurationSecs(item.text);

        return {
          speaker: item.speaker,
          text: item.text,
          time: timeFormatted,
        };
      });

      const totalSecs = Math.max(1, Math.round(accumulatedSecs));
      const computedMins = Math.floor(totalSecs / 60);
      const computedSecs = totalSecs % 60;
      const finalDuration = `${computedMins}:${computedSecs < 10 ? '0' : ''}${computedSecs} min`;

      const nowTs = Date.now();
      return {
        id: `pod-ai-${nowTs}`,
        title: episodeTitle || `Repaso: ${title}`,
        duration: finalDuration,
        hosts: [
          { name: 'Sofía', role: 'Host Principal', avatar: 'S' },
          { name: 'Mateo', role: 'Co-Host Analítico', avatar: 'M' },
        ],
        dialogue: normalizedDialogue,
        format: selectedFormat,
        durationMode: plan.durationMode,
        orientation: customOrientation,
        updatedAt: nowTs,
      };
    }

    throw new Error('El modelo de IA devolvió una respuesta sin guion de podcast válido.');
  } catch (e) {
    console.warn('[Podcast AI] Error generando podcast con IA:', e);
    throw e instanceof Error ? e : new Error(String(e));
  }
}

/**
 * Limpia muletillas y preámbulos vacíos del tutor como "¡Excelente pregunta!", "Qué interesante punto...", etc.
 */
function cleanTutorFillerPreamble(reply: string): string {
  return reply
    .replace(/^(?:¡?(?:excelente|muy buena|gran|buena)\s+pregunta!?[^\n]*\n*)/gi, '')
    .replace(/^(?:estás tocando uno de los puntos más críticos[^\n]*\n*)/gi, '')
    .replace(/^(?:qué buena duda[^\n]*\n*)/gi, '')
    .trim();
}

export interface AskTheaOptions {
  mode?: 'chat' | 'oral-exam' | 'oral-conversation';
  activeSection?: DocumentSection | null;
  coveredSections?: string[];
  uncoveredSections?: string[];
  sessionPreferences?: string[];
  allowExtendedExplanation?: boolean;
  historyWindow?: number;
  oralSystemDirective?: string;
}

export function buildContextualDocumentBrief(
  kit: StudyKit,
  userQuery: string,
  activeSection?: DocumentSection | null
): string {
  const parts: string[] = [];

  // 1. Índice compacto de todas las secciones para preservar visibilidad completa del documento
  const allSections = partitionDocumentIntoSections(kit.chunks, kit.sourceText || kit.description || '');
  if (allSections.length > 0) {
    const kwLimit = allSections.length > 8 ? 3 : 4;
    const indexLines = allSections.map(s => {
      const range = s.startPage && s.endPage ? ` (${s.startPage}-${s.endPage})` : '';
      const kws = s.keywords.length > 0 ? `: ${s.keywords.slice(0, kwLimit).join(', ')}` : '';
      return `• ${s.index}/${s.total} ${s.title.slice(0, 48)}${range}${kws}`;
    });
    const rawIndex = `ÍNDICE INTEGRAL DEL DOCUMENTO:\n${indexLines.join('\n')}`;
    parts.push(rawIndex.length > 1350 ? `${rawIndex.slice(0, 1347)}...` : rawIndex);
  }

  // 2. Sección activa asignada (acotada a 2800 chars con muestreo uniforme si es grande)
  const activeChunkIds = new Set((activeSection?.chunks || []).map(c => c.id));
  if (activeSection && (activeSection.text || (activeSection.chunks && activeSection.chunks.length > 0))) {
    const pageInfo =
      activeSection.startPage && activeSection.endPage
        ? ` (Págs ${activeSection.startPage}-${activeSection.endPage})`
        : '';
    const sectionBody =
      activeSection.chunks && activeSection.chunks.length > 0
        ? formatChunksWithinBudget(activeSection.chunks, 2800)
        : activeSection.text.slice(0, 2800);
    parts.push(
      `SECCIÓN ASIGNADA ACTUALMENTE (Parte ${activeSection.index}/${activeSection.total}: ${activeSection.title}${pageInfo}):\n${sectionBody}`
    );
  }

  // 3. Fragmentos externos relevantes al turno del estudiante (filtrando portada/sílabo y deduplicados respecto a activeSection)
  if (kit.chunks && kit.chunks.length > 0) {
    const queryTokens = extractCleanTokens(userQuery);
    const rankedChunks = kit.chunks
      .filter(c => !activeChunkIds.has(c.id) && !isNonAcademicBoilerplateChunk(c))
      .map(c => {
        const hayTokens = extractCleanTokens(`${c.heading || ''} ${c.text.slice(0, 1000)}`);
        let hits = 0;
        queryTokens.forEach(t => {
          if (hayTokens.has(t)) hits++;
        });
        return { chunk: c, hits };
      })
      .filter(r => r.hits > 0)
      .sort((a, b) => b.hits - a.hits)
      .slice(0, 3)
      .map(r => r.chunk);

    if (rankedChunks.length > 0) {
      parts.push(
        `FRAGMENTOS EXTERNOS RELEVANTES:\n${rankedChunks
          .map(c => `[${c.heading || 'Sección'} | Pág/Diap ${c.pageOrSlide || 1}]\n${c.text.slice(0, 650)}`)
          .join('\n\n')}`
      );
    }
  }

  // 4. Respaldo compacto de guía de estudio solo si no hubo chunks ni sección activa suficiente
  if ((!kit.chunks || kit.chunks.length === 0) && !activeSection && kit.studyGuideMarkdown) {
    parts.push(`RESUMEN DEL MATERIAL DE ESTUDIO:\n${kit.studyGuideMarkdown.slice(0, 2800)}`);
  } else if (kit.studyGuideMarkdown && parts.length <= 1) {
    parts.push(`RESUMEN DEL MATERIAL DE ESTUDIO:\n${kit.studyGuideMarkdown.slice(0, 1800)}`);
  }

  return parts.join('\n\n---\n\n');
}

/** Asistente IA Contrareloj potenciado por la cascada automática Qwen (API 1 -> API 2) -> GPT-OSS 120B (API 1 -> API 2) */
export async function askTheaAI(
  userQuery: string,
  kit: StudyKit,
  history: Array<{ sender: 'thea' | 'user'; text: string }>,
  _enginePreference: 'ollama' | 'grok' | 'groq' | 'auto' = 'auto',
  options?: AskTheaOptions
): Promise<string> {
  const generalSettings = getAISettings();
  const oralSettings = getOralAISettings();

  const targetSettings: AISettings = generalSettings;
  const canUseCrossModelFallback =
    Boolean(oralSettings.apiKey) &&
    normalizeOpenAIBaseUrl(generalSettings.baseUrl) !== normalizeOpenAIBaseUrl(oralSettings.baseUrl);
  const fallbackSettings: AISettings | null = canUseCrossModelFallback ? oralSettings : null;

  const isOralMode = options?.mode === 'oral-exam' || options?.mode === 'oral-conversation';
  const isConversation = options?.mode === 'oral-conversation';

  // Detección amplia de solicitud de explicación clara, profundidad o detalle
  const isExplanationRequested = /(?:extens[oa]|detallad[oa]|a\s+fondo|en\s+detalle|ampliamente|desglos[ae]|exhaustiv[oa]|completa|larga|profundiza|explica|expl[ií]came|no\s+entiendo|no\s+me\s+qued[oó]\s+claro|por\s+qu[eé]|c[oó]mo\s+funciona|ejemplo|analog[ií]a|paso\s+a\s+paso|diferencia|compara|aclar|qu[eé]\s+es|qu[eé]\s+significa|caso\s+pr[aá]ctico|tabla\s+comparativa|habla\s+m[aá]s)/i.test(
    userQuery
  );

  const documentBrief = buildContextualDocumentBrief(kit, userQuery, options?.activeSection);

  if (targetSettings.enabled) {
    try {
      let systemContent = '';

      if (isOralMode) {
        const activePrefsBlock =
          options?.sessionPreferences && options.sessionPreferences.length > 0
            ? `\nPREFERENCIAS ACTIVAS DEL ESTUDIANTE (OBEDÉCELAS EN CADA TURNO HASTA QUE LAS CAMBIE):\n${options.sessionPreferences
                .map(p => `- ${p}`)
                .join('\n')}`
            : '';

        const coverageBlock =
          (options?.coveredSections?.length || 0) > 0 || (options?.uncoveredSections?.length || 0) > 0
            ? `\nCOBERTURA DEL DOCUMENTO EN ESTA SESIÓN:\n- Secciones ya cubiertas: ${options?.coveredSections?.length ? options.coveredSections.join(', ') : 'Ninguna aún'}\n- Secciones pendientes por explorar: ${options?.uncoveredSections?.length ? options.uncoveredSections.join(', ') : 'Todas cubiertas — alterna ángulos profundos o casos aplicados'}`
            : '';

        systemContent = `Eres la Tutora Oral Inteligente de ContraReloj Study para "${kit.title}" (${kit.category}). Tu respuesta se leerá en voz alta de inmediato mediante síntesis de voz natural.

${ANTI_METADATA_TRIVIA_DIRECTIVE}

${documentBrief}

${getSpanishTranslationDirective(kit.sourceLanguage)}
${options?.oralSystemDirective ? `\nDIRECTIVA DEL MODO ORAL:\n${options.oralSystemDirective}\n` : ''}
${activePrefsBlock}
${coverageBlock}

REGLAS PEDAGÓGICAS Y DE CLARIDAD ORAL:
1. PROSA FLUIDA PARA VOZ (CERO MARKDOWN):
   - NUNCA uses listas numeradas, viñetas, negritas (**), títulos (#), tablas ni fórmulas con símbolos LaTeX ($ o \\frac). Exprésalo todo en lenguaje hablado natural y fluido.
2. EXTENSIÓN ADAPTATIVA INTELIGENTE (PRIORIDAD A LA CLARIDAD REAL):
   - Al hacer solo una pregunta de examen rápida o una transición corta: sé ágil y directo (2 a 4 frases claras).
   - Al EXPLICAR un concepto, aclarar una duda, corregir un error o desarrollar una respuesta que el estudiante pidió profundizar: TÓMATE EL TIEMPO NECESARIO para explicarlo con total claridad (4 a 8 frases bien hiladas y didácticas, usando una analogía cotidiana, ejemplo aplicado o contraste cuando ayude a comprenderlo de verdad), SIN recortar ni dejar la idea a medias.
3. MODO ACTIVO: ${
   isConversation
     ? 'CONVERSATORIO SOCRÁTICO LIBRE: dialoga de forma cálida, natural y profunda. Explica con claridad cualquier idea, responde preguntas con rigor y ejemplos, conecta temas de distintas secciones del documento y cierra invitando a reflexionar o preguntando qué le parece o qué aspecto quiere seguir explorando.'
     : 'LECCIÓN ORAL DE EXAMEN ADAPTATIVO: evalúa con precisión si la respuesta fue correcta, parcial o incorrecta; si falló o dudó, dale primero la respuesta correcta con una explicación pedagógica cristalina (de 3 a 6 frases si el mecanismo es complejo) antes de formular UNA sola nueva pregunta.'
}
4. DIVERSIDAD Y ROTACIÓN OBLIGATORIA DE TEMAS Y ÁNGULOS:
   - Basa cada nueva pregunta o tema preferentemente en la SECCIÓN ASIGNADA ACTUALMENTE y en las secciones aún pendientes, alternando ángulos cognitivos: definición operativa, causa-efecto, caso práctico/escenario, comparación/diferencial, cifra o criterio exacto y excepción conceptual.
   - Prohibido repetir preguntas o dar vueltas sobre el mismo concepto ya dominado salvo que el estudiante pida repasarlo.
5. CERO PREÁMBULOS ROBÓTICOS: Prohibido decir "¡Excelente pregunta!" o "¡Qué gran duda!". Ve directo al contenido humano y cercano.`;
      } else {
        systemContent = `Eres la Tutora Académica Inteligente de ContraReloj Study para el tema: "${kit.title}" (${kit.category}).

${ANTI_METADATA_TRIVIA_DIRECTIVE}

${documentBrief}

${getSpanishTranslationDirective(kit.sourceLanguage)}

DIRECTIVA FUNDAMENTAL DE PROPORCIONALIDAD Y CONCISIÓN (REGLA DE ORO):
1. ADAPTA LA EXTENSIÓN A LA PREGUNTA:
   ${
     isExplanationRequested
       ? '- El estudiante ha solicitado explícitamente una explicación detallada/clara. Desarrolla el tema a fondo con estructura clara, ejemplos concretos o tablas comparativas si enriquecen la comprensión.'
       : '- El estudiante ha hecho una pregunta puntual o directa. RESPONDE DE FORMA DIRECTA, CONCISA Y PROPORCIONAL (máximo 1 o 2 párrafos breves o 3-4 viñetas directas, entre 50 y 150 palabras). CERO TEXTOS INTERMINABLES.'
   }
2. CERO RELLENO NI CONDICIONAMIENTO:
   - PROHIBIDO usar introducciones vacías o halagos ("¡Excelente pregunta!", "Estás tocando un punto clave...", "Qué buena duda..."). Ve directo a la respuesta científica y pedagógica.
   - Si no se pidió una respuesta extensa, NO generes desgloses con 5 secciones numeradas, fórmulas artificiales ni tablas de 4 columnas.
3. SINTAXIS KATEX Y FORMATO LIMPIO:
   - Si incluyes fórmulas matemáticas o expresiones de intensidad (como $T = \\frac{P \\cdot r}{2h}$ o cargas como $<60\\%\\text{ 1RM}$), usa KaTeX limpio en una sola línea sin partir palabras con saltos de línea.
4. CIERRE CONCISO:
   - Termina con una sola sugerencia o pregunta de seguimiento de una línea.`;
      }

      const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
        { role: 'system', content: systemContent },
      ];

      const historyLimit = options?.historyWindow ?? (isOralMode ? 12 : 8);
      const recent = history.slice(-historyLimit);
      recent.forEach((msg, idx) => {
        const isOlder = idx < recent.length - 4;
        const trimmed = msg.text.trim();
        const compacted = isOlder && trimmed.length > 260 ? `${trimmed.slice(0, 260)}...` : trimmed;
        messages.push({
          role: msg.sender === 'user' ? 'user' : 'assistant',
          content: compacted,
        });
      });

      messages.push({ role: 'user', content: userQuery });

      const completionOptions = isOralMode
        ? {
            temperature: isConversation ? 0.45 : 0.35,
            max_tokens: isExplanationRequested || options?.allowExtendedExplanation ? 1000 : 650,
          }
        : {
            temperature: isExplanationRequested ? 0.35 : 0.25,
            max_tokens: isExplanationRequested ? 950 : 400,
          };

      let reply = '';
      try {
        reply = await queryAICompletion(messages, false, targetSettings, completionOptions);
      } catch (primaryErr) {
        if (fallbackSettings) {
          console.warn('[AskThea AI] Endpoint primario falló, reintentando con endpoint oral de respaldo:', primaryErr);
          reply = await queryAICompletion(messages, false, fallbackSettings, completionOptions);
        } else {
          throw primaryErr;
        }
      }

      if (reply && reply.trim().length > 10) {
        return cleanTutorFillerPreamble(reply.trim());
      }
    } catch (err) {
      console.warn('[AskThea AI] Fallback a respuestas locales:', err);
    }
  }

  // ── Fallback local inteligente basado en el texto del Study Kit (Conciso y Directo) ──
  const lowerQuery = userQuery.toLowerCase();

  // Buscar coincidencia en preguntas
  const matchingQuestion = kit.questions.find(
    q => lowerQuery.includes(q.topic.toLowerCase()) || q.question.toLowerCase().includes(lowerQuery.slice(0, 15))
  );
  if (matchingQuestion) {
    return `Sobre **${matchingQuestion.topic}**: ${matchingQuestion.explanation}`;
  }

  // Buscar coincidencia en flashcards
  const matchingCard = kit.flashcards.find(
    f => lowerQuery.includes(f.term.toLowerCase()) || f.definition.toLowerCase().includes(lowerQuery.slice(0, 15))
  );
  if (matchingCard) {
    return `**${matchingCard.term}**: ${matchingCard.definition}`;
  }

  return `En el tema **${kit.title}**, los principios fundamentales se articulan en torno a ${kit.questions[0]?.topic || 'los conceptos nucleares del documento'}.\n\n¿Quieres que profundicemos en algún aspecto específico?`;
}

/**
 * Aplica una edición inteligente real mediante IA a la Guía de Estudio actual (preservando prosa variada y fidelidad al documento).
 */
export async function editAIStudyGuideWithSmartEdit(
  currentMarkdown: string,
  instruction: string,
  kit: Pick<StudyKit, 'title' | 'category' | 'sourceText' | 'sourceLanguage'>
): Promise<string> {
  const settings = getAISettings();
  if (!settings.enabled) {
    throw new Error('La integración de IA está desactivada en la configuración.');
  }

  const translationDirective = getSpanishTranslationDirective(kit.sourceLanguage);
  const sourceExcerpt = buildBalancedStudyExcerpt(stripNonAcademicSlideNoise(kit.sourceText || ''), 6500);
  const currentExcerpt = (currentMarkdown || '').slice(0, 16000);

  const systemPrompt = `Eres un editor académico senior de ContraReloj Study.
Tu tarea es modificar la Guía de Estudio existente siguiendo EXACTAMENTE la instrucción del estudiante, manteniendo el rigor disciplinar real del tema "${kit.title}" (${kit.category}).

${translationDirective}

${STUDY_GUIDE_RICH_FORMAT_RULES}

REGLAS DE EDICIÓN:
- Respeta y conserva el contenido valioso de la guía actual salvo lo que la instrucción pida transformar o ampliar.
- Usa prosa fluida de longitud variable (párrafos de 2-3 y 4-6 oraciones) y viñetas moderadas solo donde aporten claridad.
- PROHIBIDO inventar temas ajenos a la materia o agregar datos administrativos/portadas/créditos.
- Devuelve ÚNICAMENTE el Markdown actualizado (sin comentarios previos ni bloques \`\`\`markdown).`;

  const userPrompt = `INSTRUCCIÓN DEL ESTUDIANTE:
${instruction}

MATERIAL FUENTE DE REFERENCIA:
${sourceExcerpt || '(Usar la guía actual como base)'}

GUÍA DE ESTUDIO ACTUAL:
${currentExcerpt}

Devuelve la Guía de Estudio actualizada en Markdown:`;

  const updated = await queryAICompletion(
    [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    false,
    undefined,
    { max_tokens: 6000, temperature: 0.35 }
  );

  const cleaned = updated
    .replace(/^```(?:markdown|md)?\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();

  if (!cleaned || cleaned.length < 80) {
    throw new Error('La IA no devolvió una guía actualizada válida.');
  }

  return stripExecutiveSummaryPreamble(cleaned);
}

export interface TopicResearchResult {
  text: string;
  title: string;
  sources: string[];
}

/**
 * Investiga un tema desde cero consultando fuentes abiertas (Wikipedia / Open Knowledge)
 * y sintetiza un dossier académico basado en evidencia científica utilizando IA.
 */
export async function researchTopicAndGenerateKit(
  topic: string,
  focusArea?: string,
  signal?: AbortSignal
): Promise<TopicResearchResult> {
  const cleanTopic = topic.trim();
  if (!cleanTopic) {
    throw new Error('Debes ingresar un tema para realizar la investigación.');
  }
  if (signal?.aborted) {
    throw new DOMException('Operación cancelada por el usuario', 'AbortError');
  }

  const sources: string[] = [];
  let factualContext = '';
  let discoveredTitle = cleanTopic;

  // 1. Buscar en Wikipedia en español abierta
  try {
    const searchUrl = `https://es.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(cleanTopic)}&utf8=&format=json&origin=*`;
    const searchRes = await fetch(searchUrl);
    if (searchRes.ok) {
      const searchData = await searchRes.json();
      const hits = searchData.query?.search || [];
      if (hits.length > 0) {
        discoveredTitle = hits[0].title;
        // Extraer contenido de los 2 artículos más relevantes en paralelo
        const topTitles = hits.slice(0, 2).map((h: { title: string }) => h.title);
        const extractResults = await Promise.all(
          topTitles.map(async (pageTitle: string) => {
            try {
              const extractUrl = `https://es.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&exchars=4000&titles=${encodeURIComponent(pageTitle)}&format=json&origin=*`;
              const extractRes = await fetch(extractUrl);
              if (extractRes.ok) {
                const extractData = await extractRes.json();
                const pages = extractData.query?.pages || {};
                for (const pid in pages) {
                  const p = pages[pid];
                  if (p.extract) {
                    return {
                      context: `### Fuente Documental: ${p.title}\n${p.extract}\n\n`,
                      source: `Wikipedia: ${p.title} (https://es.wikipedia.org/wiki/${encodeURIComponent(p.title)})`,
                    };
                  }
                }
              }
            } catch {}
            return null;
          })
        );

        for (const item of extractResults) {
          if (item) {
            factualContext += item.context;
            sources.push(item.source);
          }
        }
      }
    }
  } catch (wikiErr) {
    console.warn('[TopicResearch] Error buscando en Wikipedia ES:', wikiErr);
  }

  // Si no se encontró en español, intentar en Wikipedia en inglés
  if (!factualContext) {
    try {
      const searchUrlEn = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(cleanTopic)}&utf8=&format=json&origin=*`;
      const searchResEn = await fetch(searchUrlEn);
      if (searchResEn.ok) {
        const searchDataEn = await searchResEn.json();
        const hitsEn = searchDataEn.query?.search || [];
        if (hitsEn.length > 0) {
          const pageTitle = hitsEn[0].title;
          discoveredTitle = pageTitle;
          const extractUrl = `https://en.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&exchars=4000&titles=${encodeURIComponent(pageTitle)}&format=json&origin=*`;
          const extractRes = await fetch(extractUrl);
          if (extractRes.ok) {
            const extractData = await extractRes.json();
            const pages = extractData.query?.pages || {};
            for (const pid in pages) {
              const p = pages[pid];
              if (p.extract) {
                factualContext += `### Source: Wikipedia (${p.title})\n${p.extract}\n\n`;
                sources.push(`Wikipedia EN: ${p.title} (https://en.wikipedia.org/wiki/${encodeURIComponent(p.title)})`);
              }
            }
          }
        }
      }
    } catch {
      // ignore
    }
  }

  const settings = getAISettings();

  // 2. Síntesis pedagógica profunda basada en evidencia científica con IA
  if (settings.enabled) {
    try {
      const systemPrompt = `Eres un investigador científico de élite y educador universitario de la plataforma ContraReloj Study.
Tu misión es redactar un DOSSIER DE ESTUDIO ACADÉMICO riguroso, exhaustivo y estructurado, fundamentado en EVIDENCIA CIENTÍFICA, consensos académicos y literatura comprobada.

REGLAS OBLIGATORIAS:
1. RIGOR Y VERACIDAD: Toda la información debe ser veraz y objetiva. Describe los mecanismos bioquímicos, fisiológicos, físicos, jurídicos o técnicos reales.
2. ESTRUCTURA:
   # ${discoveredTitle}
   > **Marco de Referencia Científico:** Síntesis del estado del arte y consensos actuales.

   ## 1. Fundamentos Conceptuales y Definición Rigurosa
   (Definición formal, etiología/principios base, terminología técnica sin ambigüedades)

   ## 2. Mecanismos y Procesos Detallados
   (Explicación paso a paso de cómo ocurre, vías moleculares/físicas o fundamentos normativos de causa y efecto)

   ## 3. Evidencia Científica y Consensos
   (Estudios clave, meta-análisis, guías de práctica o ensayos empíricos reconocidos)

   ## 4. Diferenciación Crítica y Diagnósticos/Casos Diferenciales
   (Contraste explícito con conceptos afines que se suelen confundir)

   ## 5. Núcleos de Dominio para Evaluación
   (Los conceptos nucleares que un estudiante debe comprender a fondo)

3. IDIOMA: Responde completamente en español formal académico, fluido y de alto valor pedagógico.
4. FIDELIDAD ESTRICTA AL TEMA Y FUENTES: Respeta rigurosamente la evidencia de las fuentes abiertas entregadas y mantente dentro de "${discoveredTitle}"${focusArea ? ` (${focusArea})` : ''}. Queda prohibido invertir postulados de la fuente o desviarse hacia asignaturas ajenas.`;

      const userPrompt = `TEMA INVESTIGADO: ${discoveredTitle}${focusArea ? `\nÁrea o Especialidad: ${focusArea}` : ''}

INFORMACIÓN FACTUAL RECUPERADA DE FUENTES CIENTÍFICAS Y ABIERTAS:
${factualContext ? factualContext.slice(0, 6000) : 'Utiliza tu conocimiento enciclopédico y científico verificado para desarrollar el tema.'}

Redacta el dossier académico completo:`;

      const aiSynthesized = await queryAICompletion(
        [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        false,
        undefined,
        { signal }
      );

      if (aiSynthesized && aiSynthesized.trim().length > 250) {
        return {
          text: aiSynthesized.trim(),
          title: discoveredTitle,
          sources: sources.length > 0 ? sources : ['Bases de datos científicas abiertas (Open Knowledge Graph)'],
        };
      }
    } catch (aiErr) {
      if ((aiErr as { name?: string })?.name === 'AbortError' || signal?.aborted) {
        throw aiErr;
      }
      console.warn('[TopicResearch] Error en llamada a IA para síntesis de tema:', aiErr);
    }
  }

  // 3. Fallback en caso de que la IA esté desactivada o inaccesible:
  if (factualContext && factualContext.length > 100) {
    const fallbackText = `# ${discoveredTitle} — Dossier de Estudio Basado en Evidencia

> **Investigación Abierta:** Material recopilado a partir de fuentes documentales y científicas para "${discoveredTitle}".

## 1. Fundamentos Conceptuales
${factualContext}

## 2. Puntos Clave de Dominio Académico
* Dominio de la definición rigurosa y terminología técnica fundamental.
* Comprensión de los mecanismos de causalidad e interacciones fundamentales del tema.
* Capacidad de diferenciar los conceptos centrales frente a distractores comunes.`;

    return {
      text: fallbackText,
      title: discoveredTitle,
      sources: sources.length > 0 ? sources : ['Búsqueda en enciclopedias y fuentes abiertas'],
    };
  }

  throw new Error(
    `No se pudo recopilar suficiente información científica sobre el tema "${cleanTopic}".\n\n` +
    `Verifica la ortografía o intenta con un término más específico (ej: "Resistencia bacteriana a antibióticos", "Leyes de Newton", "Contrato de compraventa").`
  );
}

/**
 * Genera una pregunta socrática reformulada con Active Recall ante un error del estudiante.
 * Modifica el ángulo cognitivo para verificar la comprensión real del concepto y no la simple
 * memorización posicional de las opciones múltiples.
 */
export async function generateSocraticReformulatedQuestion(
  concept: string,
  originalQuestion: Question,
  userWrongAnswer: string,
  contextChunkText?: string
): Promise<Question> {
  const settings = getAISettings();
  if (!settings.enabled) {
    throw new Error('La integración de IA está desactivada en la configuración.');
  }

  const translationDirective = getSpanishTranslationDirective();
  const socraticMathProfile = detectMathDomain({
    targetTopic: concept,
    sampleText: `${originalQuestion.question} ${originalQuestion.explanation || ''} ${contextChunkText || ''}`,
  });
  const socraticMathDirective = buildMathPromptDirective(socraticMathProfile, 'socratic');
  const systemPrompt = `Eres el motor de tutoría socrática de ContraReloj Study, plataforma adaptativa de alto rendimiento académico.
Tu misión pedagógica es verificar la comprensión profunda y el dominio conceptual real de un estudiante mediante Active Recall y reformulación socrática.

${translationDirective}

EL ESTUDIANTE COMETIÓ UN ERROR EN ESTE CONCEPTO:
- Concepto Clave: "${concept}"
- Pregunta que falló: "${originalQuestion.question}"
- Respuesta errónea seleccionada por el estudiante: "${userWrongAnswer}"

PRINCIPIOS SOCRÁTICOS DE REFORMULACIÓN OBLIGATORIOS:
1. PROHIBICIÓN DE REPETICIÓN: No repitas la misma pregunta ni las mismas opciones en el mismo orden.
2. REFORMULACIÓN COGNITIVA DESDE OTRO ÁNGULO:
   - Si la pregunta original evaluaba identificación directa, ahora plantea un caso práctico, un supuesto fáctico o una relación causa-efecto inversa.
   - Si la pregunta original evaluaba la causa, ahora evalúa el mecanismo, la consecuencia de una alteración o un contraste con un concepto limítrofe.
3. DISTRACTORES INTELIGENTES SOCRÁTICOS:
   - Las 4 opciones deben ser plausibles y homogéneas en extensión.
   - Uno de los distractores debe atacar directamente la confusión o error conceptual evidenciado por la respuesta errónea anterior ("${userWrongAnswer}").
4. RETROALIMENTACIÓN SOCRÁTICA COMPLETA:
   - Explica por qué la respuesta correcta resuelve el caso.
   - Desarma con claridad y lógica el motivo del error previo para consolidar el aprendizaje activo.
5. EXTENSIÓN Y CONCISIÓN:
   - Prioriza una pregunta corta, directa y clara (entre 8 y 22 palabras, máximo 28 palabras).
   - Únicamente si planteas un caso clínico o supuesto práctico aplicado, el enunciado puede ser más extenso (máximo 55 palabras).
6. PREGUNTAS DIRECTAS (CERO REFERENCIAS AL TEXTO O MATERIAL):
   - Queda TERMINANTEMENTE PROHIBIDO incluir frases meta-documentales como "descritas en el material", "citadas en el texto", "expuesto en el documento", "según el texto", "en la lectura" o similares.
   - Si mencionas una institución, guía o norma real (OMS, ADA, etc.), consérvala directamente ("Según la OMS...") sin añadir "citadas en el texto".
7. ${STRICT_LOGIC_AND_MATH_DIRECTIVE}
8. ${SOURCE_FIDELITY_AND_POLARITY_DIRECTIVE}
9. ${ANTI_METADATA_TRIVIA_DIRECTIVE}${socraticMathDirective}

FORMATO DE SALIDA (JSON ÚNICAMENTE):
{
  "concepto_evaluado": "${concept}",
  "angulo_socratico": "Explicación breve del ángulo cognitivo utilizado (ej: Caso práctico aplicado, deducción de mecanismo inverso)",
  "contexto_o_enunciado": "Planteamiento del escenario o premisa lógica.",
  "pregunta": "¿Pregunta clara, directa y reformulada?",
  "opciones": {
    "A": "Texto completo y sustantivo de la alternativa A",
    "B": "Texto completo y sustantivo de la alternativa B",
    "C": "Texto completo y sustantivo de la alternativa C",
    "D": "Texto completo y sustantivo de la alternativa D"
  },
  "respuesta_correcta": "Letra (A, B, C o D)",
  "retroalimentacion": {
    "busqueda_google": {
      "consulta": "Búsqueda en Google/Wikipedia para verificar el principio evaluado (ej: mecanismo fisiológico de ${concept})",
      "tres_vinetas": [
        "Principio o mecanismo científico exacto que resuelve la confusión previa.",
        "Fundamento causal y vía de acción analítica comprobada.",
        "Diferenciación conceptual frente a los distractores y errores frecuentes."
      ],
      "termino_imagen": "Palabras clave concisas para buscar diagrama explicativo en la web"
    }
  }
}

REGLA ESTRICTA DE OPCIONES:
- Queda TERMINANTEMENTE PROHIBIDO generar opciones como 'Opción A', 'Opción B', 'Opción C', 'Opción D' o marcadores sin contenido.
- Cada una de las 4 opciones debe contener la explicación o respuesta técnica completa.`;

  const referenceText = contextChunkText || originalQuestion.sourceChunkText || originalQuestion.explanation;
  const groundingSource = `${referenceText || ''} ${originalQuestion.question} ${concept}`;

  const runSocraticAttempt = async (extraFeedback?: string): Promise<Question> => {
    const userPrompt = `Material de estudio de referencia sobre el concepto "${concept}":
${referenceText ? referenceText.slice(0, 4000) : 'Fundamenta la pregunta en la definición académica y operativa del concepto.'}${
      extraFeedback ? `\n\nCORRECCIÓN OBLIGATORIA (el intento previo fue rechazado por: ${extraFeedback}). Formula una nueva versión corregida.` : ''
    }

Genera la pregunta socrática reformulada en formato JSON:`;

    const rawResponse = await queryAICompletion(
      [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      true,
      undefined,
      {
        max_tokens: 1400,
        disableStrictJsonObject: socraticMathProfile.isMathSuggested,
      }
    );

    const parsed = safeParseAIJSON<any>(rawResponse);
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('La respuesta de reformulación socrática no contuvo un objeto JSON válido.');
    }

    const normalized = normalizeRawAIQuestionItem(
      {
        ...parsed,
        tipo: 'multiple-choice',
        concepto_evaluado: parsed.concepto_evaluado || concept,
      },
      0,
      {
        requestedDifficulty: originalQuestion.difficulty || 'medium',
        topicFallback: concept,
        allowShortAnswer: false,
      }
    );

    if (!normalized) {
      throw new Error('La reformulación socrática no devolvió una pregunta válida de opción múltiple.');
    }

    const enriched: Question = sanitizeGeneratedQuestionDirectness({
      ...normalized,
      id: `q-socratic-recall-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      topic: concept,
      sourceChunkId: originalQuestion.sourceChunkId,
      sourceChunkText: originalQuestion.sourceChunkText,
      sourcePageOrSlide: originalQuestion.sourcePageOrSlide,
      isSocraticReformulation: true,
      reformedConcept: concept,
      originalFailedQuestionId: originalQuestion.id,
      socraticAngle: parsed.angulo_socratico || 'Reformulación cognitiva de Active Recall',
    });

    const directCheck = auditAndFilterGeneratedQuestions([enriched]);
    if (directCheck.valid.length === 0) {
      throw new Error(directCheck.rejected[0]?.reason || 'La pregunta socrática no pasó la auditoría lógica.');
    }
    const validQ = directCheck.valid[0];
    if (!isQuestionGroundedInSourceText(validQ, groundingSource)) {
      throw new Error('La pregunta socrática se desvió del contenido de referencia.');
    }
    return validQ;
  };

  try {
    return await runSocraticAttempt();
  } catch (firstErr) {
    if (!getGroqQuotaGateStatus(false).allInCooldown) {
      const reason = firstErr instanceof Error ? firstErr.message : String(firstErr);
      try {
        return await runSocraticAttempt(reason);
      } catch (retryErr) {
        console.warn('[generateSocraticReformulatedQuestion] Reintento socrático falló:', retryErr);
      }
    }
    throw new Error('La pregunta socrática generada no cumple con el estándar lógico y pedagógico.');
  }
}

/**
 * Genera preguntas dirigidas a un subtema concreto y calibradas por nivel de exigencia.
 * Para Nivel 3 (Máxima Exigencia), aplica la regla pedagógica de distractores sutiles y opciones sumamente similares.
 */
export async function generateTargetedPedagogicalQuestions(
  rawText: string,
  topicQuery: string,
  level: 1 | 2 | 3,
  count: number = 10,
  chunks?: DocumentChunk[],
  excludedTopics?: string[],
  options?: {
    kitTitle?: string;
    kitCategory?: string;
    allowShortAnswer?: boolean;
    allowMultipleChoice?: boolean;
    allowTrueFalse?: boolean;
    allowPractical?: boolean;
    customDirections?: string;
    revisitRound?: number;
    existingStems?: string[];
    existingQuestions?: Question[];
    variationSeed?: number;
    coveredChunkIds?: string[];
    enableSemanticAudit?: boolean;
    signal?: AbortSignal;
  }
): Promise<Question[]> {
  const settings = getAISettings();
  if (!settings.enabled) {
    throw new Error('La integración de IA está desactivada en la configuración.');
  }

  const difficultyMap: Record<number, 'easy' | 'medium' | 'hard'> = {
    1: 'easy',
    2: 'medium',
    3: 'hard',
  };
  const difficulty = difficultyMap[level] || 'hard';

  // RAG Filtrado y Cobertura Estratificada tolerante a tildes y raíces léxicas
  const { chunks: relevantChunks, hasDirectMatch } = selectTargetedDocumentChunks(chunks, topicQuery);
  const academicRelevant = relevantChunks.filter(c => !isNonAcademicBoilerplateChunk(c));
  const poolChunks = academicRelevant.length > 0 ? academicRelevant : relevantChunks;

  const targetTotal = Math.max(1, Math.min(10, count || 8));
  const coveredSet = new Set<string>(options?.coveredChunkIds || []);
  const slotPlan = poolChunks.length > 0
    ? buildPerQuestionChunkPlan(
        poolChunks,
        targetTotal,
        coveredSet,
        Array<'easy' | 'medium' | 'hard'>(targetTotal).fill(difficulty),
        targetTotal >= 8 ? 4800 : targetTotal >= 6 ? 4200 : 3600,
        {
          existingQuestions: options?.existingQuestions,
          revisitRound: options?.revisitRound,
          variationSeed: options?.variationSeed,
        }
      )
    : undefined;
  const hasSlotPlan = Boolean(slotPlan && slotPlan.slots.length > 0 && slotPlan.compactSourceText.trim().length > 0);
  const effectiveChunks = hasSlotPlan ? slotPlan!.selectedChunks : poolChunks;
  const groundingChunks = poolChunks.length > 0 ? poolChunks : (chunks || effectiveChunks);

  const cleanedRawText = stripNonAcademicSlideNoise(rawText);
  const sourceRepresentation = hasSlotPlan
    ? slotPlan!.compactSourceText
    : poolChunks.length > 0
    ? formatChunksWithinBudget(poolChunks, 4800)
    : sampleDocumentBalanced(cleanedRawText, 4600);

  const effectiveSourceAlpha = stripNonAcademicSlideNoise(sourceRepresentation)
    .replace(/\[FRAGMENTO[^\]]*\]/g, '')
    .replace(/[^a-zA-Z0-9áéíóúüñÁÉÍÓÚÜÑ]/g, '');
  if (effectiveSourceAlpha.length < 60) {
    return [];
  }

  const levelPrecisionDirectives: Record<number, string> = {
    1: `NIVEL 1 (FUNDAMENTOS): Evalúa definiciones operativas esenciales, principios rectores y terminología clave con 4 opciones claras y distractores plausibles del mismo temario.`,
    2: `NIVEL 2 (APLICACIÓN PRÁCTICA): Evalúa relaciones causa-efecto, aplicación de procedimientos o escenarios breves que obliguen a deducir la respuesta a partir del temario.`,
    3: `NIVEL 3 (MÁXIMA EXIGENCIA — OPCIONES SIMILARES): Formula casos de diagnóstico diferencial, conflictos complejos o mecanismos finos. Las 4 opciones deben compartir estructura gramatical, extensión y vocabulario técnico casi idénticos, diferenciándose por matices sutiles del documento (sin distractores absurdos).`,
  };

  const topicFocusNote = topicQuery.trim()
    ? hasDirectMatch
      ? `\n- ENFOQUE TEMÁTICO: Prioriza estrictamente "${topicQuery.trim()}" usando evidencia directa del material.`
      : `\n- ENFOQUE TEMÁTICO: Formula preguntas aplicadas relacionadas con "${topicQuery.trim()}" manteniendo coherencia absoluta con el material base.`
    : '';

  const effectiveTypeFilters: SmartStudyTypeFilters = {
    multipleChoice: options?.allowMultipleChoice !== false,
    trueFalse: options?.allowTrueFalse !== false,
    practical: options?.allowPractical !== false,
    shortAnswer: options?.allowShortAnswer === true,
  };

  const targetedMathProfile = detectMathDomain({
    title: options?.kitTitle,
    category: options?.kitCategory,
    targetTopic: topicQuery,
    customDirections: options?.customDirections,
    sampleText: sourceRepresentation.slice(0, 4500),
  });
  const baseMaxTokens =
    targetTotal >= 8
      ? targetedMathProfile.isMathSuggested ? 3200 : 3000
      : targetTotal >= 6
      ? targetedMathProfile.isMathSuggested ? 2800 : 2500
      : targetedMathProfile.isMathSuggested ? 2200 : 1900;

  const kitContext = {
    title: options?.kitTitle,
    category: options?.kitCategory,
  };

  // Pasada principal rápida ajustada al techo de 8,000 TPM de Groq + auditoría determinista estricta
  const pass1Raw = await generateAIPedagogicalQuestions(
    sourceRepresentation,
    hasSlotPlan ? slotPlan!.slots.length : targetTotal,
    difficulty,
    groundingChunks.length > 0 ? groundingChunks : chunks,
    undefined,
    excludedTopics,
    options?.existingStems,
    kitContext,
    slotPlan,
    {
      customDirections: options?.customDirections,
      revisitRound: options?.revisitRound,
      allowedTypes: effectiveTypeFilters,
      enableSemanticAudit: options?.enableSemanticAudit !== false,
      maxTokens: baseMaxTokens,
      signal: options?.signal,
      levelPrecisionDirective: `${levelPrecisionDirectives[level] || levelPrecisionDirectives[3]}${topicFocusNote}`,
    }
  );

  const normalizeTargetedDifficulty = (items: Question[], passTag: number): Question[] =>
    filterQuestionsByTypeFilters(filterCompliantQuestions(items), effectiveTypeFilters).map((q, idx) => ({
      ...q,
      id: `q-calibrated-lvl${level}-${Date.now()}-${passTag}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
      difficulty,
    }));

  const pass1Filtered = normalizeTargetedDifficulty(pass1Raw, 1);
  const maxPerChunk = computeMaxPerChunkForBatch(poolChunks.length || effectiveChunks.length, targetTotal);
  const collected = deduplicateAndDiversifyQuestions(pass1Filtered, [], {
    kitTitle: options?.kitTitle,
    maxPerChunk,
  });
  if (collected.length < Math.min(6, pass1Filtered.length)) {
    const semanticPass1 = deduplicateAndDiversifyQuestions(pass1Filtered, [], {
      kitTitle: options?.kitTitle,
    });
    if (semanticPass1.length > collected.length) {
      collected.splice(0, collected.length, ...semanticPass1);
    }
  }

  // Pasada de refuerzo automática (igual que generateInitialFastKitBatch):
  // si tras auditoría/dedup sobrevivieron < 6 preguntas válidas y la cuota está sana, completar el lote.
  const minHealthyTarget = Math.min(6, targetTotal);
  if (
    collected.length < minHealthyTarget &&
    !options?.signal?.aborted &&
    !getGroqQuotaGateStatus(false).allInCooldown
  ) {
    const missingCount = Math.min(6, Math.max(2, targetTotal - collected.length));
    const coveredAfterPass1 = new Set<string>(coveredSet);
    for (const q of collected) {
      if (q.sourceChunkId) coveredAfterPass1.add(q.sourceChunkId);
    }
    const topUpTopics = Array.from(
      new Set([...(excludedTopics || []), ...collected.map(q => q.topic).filter(Boolean)])
    );
    const topUpStems = [
      ...(options?.existingStems || []),
      ...collected.map(q => q.question.replace(/\s+/g, ' ').trim().slice(0, 95)).filter(Boolean),
    ];
    const topUpPlan = poolChunks.length > 0
      ? buildPerQuestionChunkPlan(
          poolChunks,
          missingCount,
          coveredAfterPass1,
          Array<'easy' | 'medium' | 'hard'>(missingCount).fill(difficulty),
          3800,
          {
            existingQuestions: [...(options?.existingQuestions || []), ...collected],
            revisitRound: (options?.revisitRound || 1) + 1,
            variationSeed: (options?.variationSeed || 0) + 1,
          }
        )
      : undefined;

    try {
      const topUpRaw = await generateAIPedagogicalQuestions(
        topUpPlan && topUpPlan.compactSourceText
          ? topUpPlan.compactSourceText
          : sampleDocumentBalanced(cleanedRawText, 3800, 0.3),
        topUpPlan && topUpPlan.slots.length > 0 ? topUpPlan.slots.length : missingCount,
        difficulty,
        groundingChunks.length > 0 ? groundingChunks : effectiveChunks,
        undefined,
        topUpTopics,
        topUpStems,
        kitContext,
        topUpPlan,
        {
          customDirections: options?.customDirections,
          revisitRound: options?.revisitRound,
          allowedTypes: effectiveTypeFilters,
          enableSemanticAudit: options?.enableSemanticAudit !== false,
          maxTokens: Math.min(targetedMathProfile.isMathSuggested ? 2800 : 2400, missingCount * 420 + 600),
          signal: options?.signal,
          levelPrecisionDirective: `${levelPrecisionDirectives[level] || levelPrecisionDirectives[3]}${topicFocusNote}`,
        }
      );

      const topUpNormalized = normalizeTargetedDifficulty(topUpRaw, 2);
      let freshTopUp = deduplicateAndDiversifyQuestions(topUpNormalized, collected, {
        kitTitle: options?.kitTitle,
        maxPerChunk: computeMaxPerChunkForBatch(poolChunks.length, Math.max(targetTotal, collected.length + missingCount)),
      });
      if (freshTopUp.length === 0 && topUpNormalized.length > 0) {
        freshTopUp = deduplicateAndDiversifyQuestions(topUpNormalized, collected, {
          kitTitle: options?.kitTitle,
        });
      }
      if (freshTopUp.length > 0) {
        collected.push(...freshTopUp);
      }
    } catch (topUpErr) {
      if ((topUpErr as { name?: string })?.name === 'AbortError' || options?.signal?.aborted) {
        throw topUpErr;
      }
      console.warn('[generateTargetedPedagogicalQuestions] Pasada de refuerzo omitida:', topUpErr);
    }
  }

  if (collected.length === 0) {
    throw new Error('El modelo de IA no devolvió preguntas válidas en el formato esperado.');
  }

  return interleaveQuestionsBySectionAndChunk(
    collected,
    (q) => q.sourceChunkId || q.sourcePageOrSlide || q.topic || 'general',
    { randomizeBucketOrder: true }
  );
}

export interface DocumentClassification {
  tema: string;
  materia: string;
  descripcion: string;
  palabrasClave: string[];
  icon: string;
  color: string;
  detectedLanguage?: string;
  isForeign?: boolean;
  sectionTitles?: Record<number, string>;
}

export const VALID_CONTENT_ICONS = [
  'Lungs',
  'HeartPulse',
  'Germ',
  'Virus',
  'Dna',
  'Bone',
  'Eye',
  'Droplets',
  'Pill',
  'Syringe',
  'Brain',
  'Microscope',
  'Hospital',
  'Stethoscope',
  'Wind',
  'CloudRain',
  'Leaf',
  'FlaskConical',
  'Atom',
  'Binary',
  'Cpu',
  'Scale',
  'TrendingUp',
  'Calculator',
  'Landmark',
  'BookOpen',
  'GraduationCap',
] as const;

export type ValidContentIcon = (typeof VALID_CONTENT_ICONS)[number];

export const ICON_COLORS: Record<string, string> = {
  Lungs: 'from-cyan-600 to-teal-800',
  HeartPulse: 'from-rose-600 to-red-800',
  Germ: 'from-emerald-600 to-green-800',
  Virus: 'from-amber-600 to-rose-700',
  Dna: 'from-teal-500 to-emerald-700',
  Bone: 'from-amber-700 to-stone-800',
  Eye: 'from-blue-600 to-cyan-700',
  Droplets: 'from-red-600 to-rose-800',
  Pill: 'from-emerald-500 to-teal-700',
  Syringe: 'from-indigo-500 to-blue-700',
  Brain: 'from-purple-600 to-fuchsia-800',
  Microscope: 'from-teal-600 to-emerald-800',
  Hospital: 'from-rose-600 to-red-800',
  Stethoscope: 'from-rose-500 to-red-700',
  Wind: 'from-sky-500 to-blue-700',
  CloudRain: 'from-blue-600 to-indigo-800',
  Leaf: 'from-emerald-500 to-green-700',
  FlaskConical: 'from-cyan-500 to-blue-700',
  Atom: 'from-indigo-500 to-purple-700',
  Binary: 'from-violet-600 to-indigo-800',
  Cpu: 'from-blue-600 to-cyan-800',
  Scale: 'from-amber-600 to-yellow-800',
  TrendingUp: 'from-emerald-600 to-green-800',
  Calculator: 'from-orange-500 to-amber-600',
  Landmark: 'from-yellow-600 to-amber-700',
  BookOpen: 'from-pink-500 to-rose-700',
  GraduationCap: 'from-violet-500 to-purple-700',
};

interface ContentIconMatcher {
  icon: string;
  keywords: string[];
}

const CONTENT_ICON_MATCHERS: ContentIconMatcher[] = [
  {
    icon: 'Lungs',
    keywords: [
      'pulmon', 'pulmón', 'pulmonar', 'pulmonares', 'respirat', 'alvéol', 'alveol', 'bronqui', 'bronco',
      'neumo', 'neumonía', 'neumonia', 'asma', 'epoc', 'pleura', 'pleural', 'ventilac', 'disnea',
      'espirometr', 'hipoxia', 'hipercapnia', 'enfisema', 'traquea', 'tráquea', 'laringe', 'respiración',
      'respiracion', 'tórax', 'torax', 'oxigenación', 'oxigenacion', 'gasometría', 'gasometria',
      'cianosis', 'atelectas'
    ],
  },
  {
    icon: 'HeartPulse',
    keywords: [
      'cardio', 'corazón', 'corazon', 'cardíac', 'cardiac', 'infarto', 'arritmia', 'electrocardio',
      'ecg', 'ekg', 'hemodinám', 'hemodinam', 'presión arterial', 'presion arterial', 'hipertens',
      'miocard', 'pericard', 'valvul', 'valvular', 'endocard', 'aurícul', 'auricul', 'ventrícul',
      'ventricul', 'isquemia', 'coronari', 'sístole', 'sistole', 'diástole', 'diastole',
      'insuficiencia cardíaca', 'insuficiencia cardiaca', 'pulso', 'bradicard', 'taquicard'
    ],
  },
  {
    icon: 'Germ',
    keywords: [
      'bacteri', 'germen', 'gérmenes', 'germenes', 'microbi', 'sepsis', 'patógeno', 'patogeno',
      'estafilococ', 'estreptococ', 'bacilo', 'escherichia', 'gram positivo', 'gram negativo',
      'antimicrobi', 'resistencia bacteriana', 'flora bacteriana', 'microbioma', 'inóculo', 'inoculo',
      'toxina bacteriana', 'endotoxina', 'exotoxina', 'pseudomona', 'salmonella', 'tuberculosis',
      'mycobacteri', 'infección bacteriana', 'infeccion bacteriana'
    ],
  },
  {
    icon: 'Virus',
    keywords: [
      'virus', 'viral', 'virolog', 'vih', 'sida', 'covid', 'coronavirus', 'influenza', 'gripe',
      'hepatitis', 'herpes', 'retrovirus', 'retroviral', 'virión', 'virion', 'cápside', 'capside',
      'antiviral', 'arbovirus', 'dengue', 'varicela', 'sarampión', 'sarampion', 'infección viral',
      'infeccion viral', 'inmunodeficiencia'
    ],
  },
  {
    icon: 'Dna',
    keywords: [
      'genétic', 'genetic', 'adn', 'arn', 'dna', 'rna', 'genoma', 'cromosoma', 'herencia',
      'mutación', 'mutacion', 'alelo', 'genotipo', 'fenotipo', 'epigenétic', 'epigenetic',
      'transcripción génica', 'transcripcion genica', 'traducción génica', 'traduccion genica',
      'polimorfismo', 'nucleótido', 'nucleotido', 'telómero', 'telomero', 'clonación', 'clonacion', 'crispr'
    ],
  },
  {
    icon: 'Bone',
    keywords: [
      'hueso', 'óseo', 'oseo', 'esqueleto', 'esquelét', 'esquelet', 'fractura', 'osteoporos',
      'articulac', 'articular', 'columna vertebral', 'vértebr', 'vertebr', 'fémur', 'femur',
      'tibia', 'cráneo', 'craneo', 'traumatolog', 'ortoped', 'ligamento', 'cartílago', 'cartilago',
      'tendón', 'tendon', 'esguince', 'luxación', 'luxacion', 'artritis', 'artrosis', 'médula ósea', 'medula osea'
    ],
  },
  {
    icon: 'Eye',
    keywords: [
      'ojo', 'ocular', 'visión', 'vision', 'oftalmo', 'retina', 'retinian', 'córnea', 'cornea',
      'glaucoma', 'catarata', 'mácula', 'macula', 'iris', 'pupila', 'óptica ocular', 'optica ocular',
      'agudeza visual', 'conjuntiv', 'estrabismo', 'miopía', 'miopia', 'astigmatismo'
    ],
  },
  {
    icon: 'Droplets',
    keywords: [
      'sangre', 'sanguín', 'sanguin', 'hematolog', 'hemoglobi', 'eritrocit', 'glóbulo rojo', 'globulo rojo',
      'leucocit', 'plaqueta', 'anemia', 'leucemia', 'coagulación', 'coagulacion', 'hemostasia',
      'hemorragi', 'transfusión', 'transfusion', 'plasma sanguíneo', 'hematocrito', 'linfocit'
    ],
  },
  {
    icon: 'Pill',
    keywords: [
      'fármac', 'farmac', 'medicament', 'pastilla', 'comprimido', 'dosis', 'posología', 'posologia',
      'farmacocinét', 'farmacocinet', 'farmacodinám', 'farmacodinam', 'toxicolog', 'agonista',
      'antagonista', 'receta', 'prescripción', 'prescripcion', 'antibiótic', 'antibiotic',
      'analgésic', 'analgesic', 'antiinflamat', 'cápsula', 'capsula', 'vía oral', 'via oral'
    ],
  },
  {
    icon: 'Syringe',
    keywords: [
      'vacuna', 'vacunac', 'jeringa', 'inyección', 'inyeccion', 'inmunolog', 'inmunidad',
      'anticuerpo', 'antígeno', 'antigeno', 'inmunoterap', 'inmunodeficienc', 'anestesi',
      'intravenos', 'parenteral', 'suero', 'endovenos', 'intramuscular', 'inmunización', 'inmunizacion'
    ],
  },
  {
    icon: 'Brain',
    keywords: [
      'cerebr', 'encéfal', 'encefal', 'neurona', 'neural', 'neurolog', 'neurocienc', 'sinapsis',
      'neurotransmisor', 'corteza cerebral', 'hipocampo', 'psiquiatr', 'dopamina', 'serotonina',
      'parkinson', 'alzheimer', 'epilepsia', 'ictus', 'acv', 'psicolog', 'cogniti', 'mente',
      'conductual', 'neuroanatom'
    ],
  },
  {
    icon: 'Microscope',
    keywords: [
      'célula', 'celula', 'celular', 'histolog', 'tejido', 'microscop', 'mitocondria', 'citoplasma',
      'organelo', 'membrana celular', 'tinción', 'tincion', 'biopsia', 'epitelio', 'endotelio',
      'citolog'
    ],
  },
  {
    icon: 'Wind',
    keywords: [
      'viento', 'vientos', 'meteorolog', 'atmósfera', 'atmosfera', 'climatolog', 'huracán', 'huracan',
      'tornado', 'ciclón', 'ciclon', 'presión atmosférica', 'presion atmosferica', 'frente frío',
      'corriente de chorro', 'brisa', 'vendaval', 'borrasca'
    ],
  },
  {
    icon: 'CloudRain',
    keywords: [
      'lluvia', 'precipitac', 'hidrolog', 'nube', 'nubes', 'tormenta', 'monzón', 'monzon',
      'inundación', 'inundacion', 'humedad relativa', 'cuenca hidrográfica'
    ],
  },
  {
    icon: 'Leaf',
    keywords: [
      'planta', 'botánic', 'botanic', 'ecolog', 'fotosíntesis', 'fotosintesis', 'vegetal',
      'clorofila', 'bosque', 'biodiversidad', 'flora', 'ecosistema', 'medio ambiente',
      'agronom', 'cultivo', 'bioma', 'especie vegetal'
    ],
  },
  {
    icon: 'FlaskConical',
    keywords: [
      'químic', 'quimic', 'reacción química', 'reaccion quimica', 'estequiometr', 'disolución',
      'disolucion', 'molaridad', 'ácido base', 'acido base', 'titulación', 'titulacion',
      'termoquímic', 'enlace químico', 'compuesto orgánico', 'termoquimic'
    ],
  },
  {
    icon: 'Atom',
    keywords: [
      'físic', 'fisic', 'átomo', 'atomo', 'cuántic', 'cuantic', 'partícula', 'particula',
      'electrón', 'electron', 'protón', 'proton', 'newton', 'relatividad', 'termodinámica',
      'termodinamica', 'fuerza gravitatoria', 'energía cinética', 'materia condensada'
    ],
  },
  {
    icon: 'Binary',
    keywords: [
      'algoritm', 'programac', 'código', 'codigo', 'software', 'computac', 'informát',
      'informat', 'base de datos', 'sql', 'javascript', 'python', 'estructura de datos',
      'ciberseguridad', 'redes computacionales'
    ],
  },
  {
    icon: 'Cpu',
    keywords: [
      'procesador', 'cpu', 'microcontrolador', 'arquitectura de computad', 'memoria ram',
      'placa base', 'semiconductor', 'circuito integrado', 'gpu'
    ],
  },
  {
    icon: 'Scale',
    keywords: [
      'derecho', 'ley', 'leyes', 'jurídic', 'juridic', 'tribunal', 'código penal', 'codigo penal',
      'código civil', 'codigo civil', 'juez', 'abogad', 'jurisprudenc', 'delito', 'constitución',
      'constitucion', 'norma jurídica'
    ],
  },
  {
    icon: 'TrendingUp',
    keywords: [
      'economí', 'economi', 'finanza', 'mercado', 'inflación', 'inflacion', 'pib',
      'tasa de interés', 'costo', 'precio', 'microeconom', 'macroeconom', 'bolsa de valores',
      'inversión', 'contabilidad'
    ],
  },
  {
    icon: 'Calculator',
    keywords: [
      'matemát', 'matemat', 'cálculo', 'calculo', 'integral', 'derivada', 'álgebra', 'algebra',
      'ecuación', 'ecuacion', 'teorema', 'estadístic', 'estadistic', 'probabilidad', 'matriz',
      'trigonometr'
    ],
  },
  {
    icon: 'Landmark',
    keywords: [
      'historia', 'siglo', 'imperio', 'revolución', 'revolucion', 'civilización', 'civilizacion',
      'arqueolog', 'patrimonio histórico', 'antigüedad', 'edad media', 'tratado de paz', 'polític', 'politic'
    ],
  },
  {
    icon: 'BookOpen',
    keywords: [
      'literatur', 'novela', 'poesía', 'poesia', 'filosof', 'lingüíst', 'autor', 'narrativa',
      'ensayo literario', 'semántica', 'sintaxis', 'idioma'
    ],
  },
  {
    icon: 'Hospital',
    keywords: [
      'hospital', 'clínica', 'clinica', 'salud pública', 'salud publica', 'atención primaria',
      'urgencias', 'triage', 'sala de emergencias', 'epidemiolog', 'gestión hospitalaria', 'enfermería', 'enfermeria'
    ],
  },
];

/**
 * Infiere el icono y gradiente visual analizando primordialmente el CONTENIDO ESPECÍFICO del documento
 * (tema, conceptos clave y texto fuente) en lugar de encasillar por la disciplina o materia general.
 */
export function inferContentVisuals(
  tema: string,
  rawText: string,
  palabrasClave: string[] = [],
  materia?: string,
  aiSuggestedIcon?: string
): { icon: string; color: string } {
  // 1. Si la IA sugirió un icono específico válido reconocido, honrarlo directamente
  if (aiSuggestedIcon && VALID_CONTENT_ICONS.includes(aiSuggestedIcon as ValidContentIcon)) {
    const validIcon = aiSuggestedIcon as ValidContentIcon;
    if (validIcon !== 'GraduationCap') {
      return {
        icon: validIcon,
        color: ICON_COLORS[validIcon] || 'from-violet-500 to-purple-700',
      };
    }
  }

  // 2. Motor de inferencia semántica por frecuencia ponderada de contenido
  const cleanTema = (tema || '').toLowerCase();
  const cleanKeywords = (palabrasClave || []).join(' ').toLowerCase();
  const cleanSample = (rawText || '').slice(0, 4500).toLowerCase();
  const cleanMateria = (materia || '').toLowerCase();

  let bestIcon = 'GraduationCap';
  let highestScore = 0;

  for (const matcher of CONTENT_ICON_MATCHERS) {
    let score = 0;
    for (const kw of matcher.keywords) {
      if (cleanTema.includes(kw)) {
        score += 5; // Máxima prioridad al título específico del contenido
      }
      if (cleanKeywords.includes(kw)) {
        score += 3; // Fuerte prioridad a los conceptos nucleares
      }
      if (cleanSample.includes(kw)) {
        score += 1; // Muestra de texto del documento
      }
      if (cleanMateria.includes(kw)) {
        score += 2; // Apoyo de la materia
      }
    }

    if (score > highestScore) {
      highestScore = score;
      bestIcon = matcher.icon;
    }
  }

  // Si no se superó el umbral mínimo de coincidencia específica, recurrir a la materia como fallback
  if (highestScore < 3 && materia) {
    const fallbackVisuals = getVisualsForMateria(materia);
    if (fallbackVisuals.icon !== 'GraduationCap') {
      return fallbackVisuals;
    }
  }

  return {
    icon: bestIcon,
    color: ICON_COLORS[bestIcon] || 'from-violet-500 to-purple-700',
  };
}

export function getVisualsForMateria(materia: string): { icon: string; color: string } {
  const m = (materia || '').toLowerCase();

  if (m.includes('farma') || m.includes('medicament') || m.includes('terapéut')) {
    return { icon: 'Pill', color: 'from-emerald-500 to-teal-700' };
  }
  if (m.includes('médic') || m.includes('salud') || m.includes('clínic') || m.includes('patolog') || m.includes('cardiolog') || m.includes('pediatr') || m.includes('anatom')) {
    return { icon: 'Stethoscope', color: 'from-rose-500 to-red-700' };
  }
  if (m.includes('bioquím') || m.includes('genétic') || m.includes('adn') || m.includes('biolog') || m.includes('microbiolog')) {
    return { icon: 'Microscope', color: 'from-teal-500 to-emerald-700' };
  }
  if (m.includes('derecho') || m.includes('jurídic') || m.includes('ley') || m.includes('penal') || m.includes('civil') || m.includes('constitucion')) {
    return { icon: 'Scale', color: 'from-amber-600 to-yellow-800' };
  }
  if (m.includes('químic')) {
    return { icon: 'FlaskConical', color: 'from-cyan-500 to-blue-700' };
  }
  if (m.includes('físic') || m.includes('astronom')) {
    return { icon: 'Atom', color: 'from-indigo-500 to-purple-700' };
  }
  if (m.includes('software') || m.includes('comput') || m.includes('programac') || m.includes('sistemas') || m.includes('algoritm') || m.includes('informát') || m.includes('redes')) {
    return { icon: 'Binary', color: 'from-violet-600 to-indigo-800' };
  }
  if (m.includes('econom') || m.includes('finanz') || m.includes('contabil') || m.includes('comerc') || m.includes('negocio') || m.includes('administra')) {
    return { icon: 'TrendingUp', color: 'from-emerald-600 to-green-800' };
  }
  if (m.includes('psicolog') || m.includes('neuro') || m.includes('cognit') || m.includes('conduct')) {
    return { icon: 'Brain', color: 'from-purple-500 to-fuchsia-700' };
  }
  if (m.includes('historia') || m.includes('arqueolog') || m.includes('polític') || m.includes('sociolog')) {
    return { icon: 'Landmark', color: 'from-yellow-600 to-amber-700' };
  }
  if (m.includes('matemát') || m.includes('estadíst') || m.includes('álgebra') || m.includes('cálculo') || m.includes('geometr')) {
    return { icon: 'Calculator', color: 'from-orange-500 to-amber-600' };
  }
  if (m.includes('literatur') || m.includes('filosof') || m.includes('lingüíst') || m.includes('lengua') || m.includes('comunicac')) {
    return { icon: 'BookOpen', color: 'from-pink-500 to-rose-700' };
  }

  return { icon: 'GraduationCap', color: 'from-violet-500 to-purple-700' };
}

const classificationCache = new Map<string, DocumentClassification>();
const MAX_CLASSIFICATION_CACHE = 40;

/**
 * Clasifica automáticamente el contenido de un documento mediante IA:
 * Extrae la materia específica (ej: Farmacología, Derecho Penal, Bioquímica)
 * y el tema académico representativo en base al contenido real,
 * traduciendo obligatoriamente a español si el documento está en otro idioma.
 */
export async function classifyDocumentWithAI(
  rawText: string,
  chunks?: DocumentChunk[],
  sections?: DocumentSection[]
): Promise<DocumentClassification> {
  const settings = getAISettings();
  const langDetection = detectDocumentLanguage(rawText);
  const sanitizeSectionTitleMap = (
    rawMap: unknown,
    secs?: DocumentSection[],
    mainTitle?: string
  ): Record<number, string> | undefined => {
    if (!secs || secs.length <= 1) return undefined;
    const out: Record<number, string> = {};
    const used = new Set<string>();
    const mainNorm = (mainTitle || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
    const recordObj = rawMap && typeof rawMap === 'object' ? (rawMap as Record<string, unknown>) : {};
    let validAiCount = 0;
    for (const s of secs) {
      const rawCandidate = String(recordObj[String(s.index)] ?? '').trim();
      const candidate = cleanSectionTitleLabel(rawCandidate).slice(0, 48);
      const norm = candidate.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9\s]/g, '').trim();
      if (
        candidate.length >= 3 &&
        !isNoisyOrGenericSectionTitle(rawCandidate) &&
        !isNoisyOrGenericSectionTitle(candidate) &&
        norm &&
        norm !== mainNorm &&
        !used.has(norm)
      ) {
        out[s.index] = candidate;
        used.add(norm);
        validAiCount++;
      } else {
        const cleanHeuristic = cleanSectionTitleLabel(s.title).slice(0, 48);
        const fallback = cleanHeuristic.length >= 3 && !isNoisyOrGenericSectionTitle(cleanHeuristic)
          ? cleanHeuristic
          : `Bloque temático ${s.index}`;
        const fbNorm = fallback.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
        out[s.index] = used.has(fbNorm) ? `${fallback.slice(0, 38)} (${s.index})` : fallback;
        used.add(out[s.index].toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim());
      }
    }
    return validAiCount >= Math.ceil(secs.length / 2) ? out : undefined;
  };

  if (!settings.enabled) {
    const fallbackMateria = 'General';
    const fallbackTema = rawText.split('\n')[0]?.slice(0, 50) || 'Material de Estudio';
    const visuals = inferContentVisuals(fallbackTema, rawText, [], fallbackMateria);
    return {
      tema: fallbackTema,
      materia: fallbackMateria,
      descripcion: 'Material de estudio analizado.',
      palabrasClave: [],
      icon: visuals.icon,
      color: visuals.color,
      detectedLanguage: langDetection.detectedLanguage,
      isForeign: langDetection.isForeign,
      sectionTitles: sanitizeSectionTitleMap({}, sections, fallbackTema),
    };
  }

  let sampleText = '';
  if (chunks && chunks.length > 0) {
    sampleText = chunks.slice(0, 8).map(c => c.text).join('\n\n').slice(0, 5000);
  } else {
    sampleText = rawText.slice(0, 5000);
  }

  const secCount = sections?.length || 0;
  const cacheKey = `${sampleText.length}:${sampleText.slice(0, 120)}:${sampleText.slice(-120)}:sec${secCount}`;
  const cached = classificationCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const translationDirective = getSpanishTranslationDirective(langDetection.detectedLanguage);

  const systemPrompt = `Eres el clasificador académico experto de ContraReloj Study.
Tu objetivo es analizar el contenido de un documento educativo y clasificarlo con alta precisión académica.

${translationDirective}

DEBES IDENTIFICAR (OBLIGATORIAMENTE EN ESPAÑOL):
1. "tema": El título o tema central real del documento (de 3 a 8 palabras) OBLIGATORIAMENTE EN ESPAÑOL. Debe ser concreto, académico y descriptivo del contenido (ej: "Mecanismo de Acción de Betalactámicos y Resistencia", "Teoría del Delito y Culpabilidad Penal", "Ciclo de Krebs y Fosforilación Oxidativa", "Fisiopatología del Asma y Ventilación Alveolar"). Si el texto fuente está en inglés u otro idioma, TRADÚCELO AL ESPAÑOL. NO uses nombres de archivo ni palabras vacías como "Documento", "Apuntes" o "PDF".
2. "materia": La materia o disciplina académica específica OBLIGATORIAMENTE EN ESPAÑOL (ej: "Farmacología", "Derecho Penal", "Bioquímica", "Fisiología Médica", "Ingeniería de Software", "Economía Internacional", "Microbiología", "Física Cuántica"). Sé específico con la disciplina exacta.
3. "descripcion": Una síntesis académica en 1 o 2 oraciones concisas en español que explique qué abarca el material y qué se aprenderá.
4. "palabras_clave": Una lista de 3 a 5 conceptos nucleares o palabras clave más relevantes del texto en español.
5. "icono_sugerido": El icono que mejor representa el tema específico del contenido (NO la materia genérica). Elige estrictamente uno de los siguientes nombres:
   "Lungs" (aparato respiratorio, pulmones, asma, ventilación, neumología),
   "HeartPulse" (cardiología, corazón, arritmias, electrocardiograma, hemodinámica, presión arterial),
   "Germ" (bacteriología, bacterias, infecciones bacterianas, sepsis, patógenos, microbiología),
   "Virus" (virología, virus, infecciones virales, epidemias, VIH),
   "Dna" (genética, adn, mutaciones, herencia, biología molecular),
   "Bone" (huesos, esqueleto, fracturas, ortopedia, traumatología, articulaciones),
   "Eye" (oftalmología, visión, ojos, retina, glaucoma),
   "Droplets" (hematología, sangre, hemoglobina, coagulación, anemia, leucemia),
   "Pill" (farmacología, medicamentos, fármacos, posología, toxicología),
   "Syringe" (inyecciones, vacunas, anestesia, inmunología, sueros),
   "Brain" (neurología, cerebro, neurociencia, mente, psiquiatría, psicología),
   "Microscope" (citología, histología, células, biopsias),
   "Wind" (meteorología, viento, clima, atmósfera, huracanes),
   "CloudRain" (lluvia, precipitaciones, hidrología, tormentas),
   "Leaf" (botánica, plantas, ecología, medio ambiente, agronomía),
   "FlaskConical" (química, reacciones químicas, disoluciones, laboratorio),
   "Atom" (física, cuántica, átomos, termodinámica, energía),
   "Binary" (programación, software, algoritmos, bases de datos),
   "Cpu" (hardware, procesadores, arquitectura de computadoras),
   "Scale" (derecho, leyes, justicia, penal, civil),
   "TrendingUp" (economía, finanzas, mercados, contabilidad),
   "Calculator" (matemáticas, cálculo, álgebra, estadística),
   "Landmark" (historia, civilizaciones, arqueología, política),
   "BookOpen" (literatura, filosofía, idiomas, lingüística),
   "Hospital" (sistemas hospitalarios, gestión clínica, salud pública),
   "GraduationCap" (educación general).

FORMATO DE SALIDA (EXCLUSIVAMENTE OBJETO JSON VÁLIDO):
{
  "tema": "Tema concreto y académico del texto en español",
  "materia": "Materia o disciplina académica específica en español",
  "descripcion": "Descripción concisa en 1-2 líneas del contenido educativo en español.",
  "palabras_clave": ["concepto1", "concepto2", "concepto3"],
  "icono_sugerido": "Lungs"${
    sections && sections.length > 1
      ? ',\n  "titulos_secciones": { "1": "Título corto único 1 (2-5 palabras)", "2": "Título corto único 2 (2-5 palabras)" }'
      : ''
  }
}`;

  const sectionsPreview =
    sections && sections.length > 1
      ? `\n\nBLOQUES DEL DOCUMENTO (asigna en "titulos_secciones" un título corto único de 2 a 5 palabras en español para cada número; PROHIBIDO incluir "Diapositiva N", "Página N", "Slide N", nombres de archivo .pdf o repetir el tema general):\n${sections
          .slice(0, 12)
          .map(s => {
            const snippet = (s.text || '')
              .replace(/===\s*MATERIAL\s+DE\s+ESTUDIO[^=\n]*===/gi, ' ')
              .replace(/\[?\s*(?:Diapositiva|Slide|P[aá]gina|Page|P[aá]g\.?|L[aá]mina)\s*\d+\s*\]?\s*[:\-–—]?/gi, ' ')
              .replace(/\s+/g, ' ')
              .trim()
              .slice(0, 180);
            return `${s.index}: ${snippet}`;
          })
          .join('\n')}`
      : '';

  const userPrompt = `Analiza este fragmento del documento y clasifícalo en formato JSON (100% en español):
${sampleText}${sectionsPreview}`;

  try {
    const rawResponse = await queryAICompletion(
      [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      true,
      undefined,
      { max_tokens: 550, preferredRole: 'oral' }
    );

    const parsed = safeParseAIJSON<any>(rawResponse);
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('No se detectó JSON válido en la clasificación.');
    }

    const tema = String(parsed.tema || '').trim() || 'Material de Estudio';
    const materia = String(parsed.materia || '').trim() || 'General';
    const descripcion = String(parsed.descripcion || '').trim() || `Study Kit de ${materia} sobre ${tema}.`;
    const palabrasClave = Array.isArray(parsed.palabras_clave) ? parsed.palabras_clave.map(String) : [];
    const aiSuggestedIcon = typeof parsed.icono_sugerido === 'string' ? parsed.icono_sugerido.trim() : undefined;
    const visuals = inferContentVisuals(tema, sampleText, palabrasClave, materia, aiSuggestedIcon);
    const sectionTitles = sanitizeSectionTitleMap(parsed.titulos_secciones, sections, tema);

    const result: DocumentClassification = {
      tema,
      materia,
      descripcion,
      palabrasClave,
      icon: visuals.icon,
      color: visuals.color,
      detectedLanguage: langDetection.detectedLanguage,
      isForeign: langDetection.isForeign,
      sectionTitles,
    };

    if (classificationCache.size >= MAX_CLASSIFICATION_CACHE) {
      const oldestKey = classificationCache.keys().next().value;
      if (oldestKey) classificationCache.delete(oldestKey);
    }
    classificationCache.set(cacheKey, result);

    return result;
  } catch (err) {
    console.warn('[classifyDocumentWithAI] Fallback de clasificación:', err);
    const fallbackMateria = 'General';
    const fallbackTema = rawText.split('\n')[0]?.slice(0, 50) || 'Material de Estudio';
    const visuals = inferContentVisuals(fallbackTema, rawText, [], fallbackMateria);
    return {
      tema: fallbackTema,
      materia: fallbackMateria,
      descripcion: `Study Kit general sobre ${fallbackTema}.`,
      palabrasClave: [],
      icon: visuals.icon,
      color: visuals.color,
      detectedLanguage: langDetection.detectedLanguage,
      isForeign: langDetection.isForeign,
      sectionTitles: sanitizeSectionTitleMap({}, sections, fallbackTema),
    };
  }
}

/**
 * Genera retroactivamente títulos cortos y únicos por sección para kits ya guardados
 * cuyos encabezados eran repetitivos (ej. título de archivo repetido en todas las diapositivas).
 */
export async function generateSectionTitlesWithAI(
  sections: DocumentSection[],
  kitTitle?: string
): Promise<Record<number, string>> {
  const settings = getAISettings();
  if (!settings.enabled || sections.length <= 1) {
    return {};
  }

  const systemPrompt = `Asigna un título corto, descriptivo y ÚNICO en español (2 a 5 palabras) para cada bloque del documento.
PROHIBIDO incluir "Diapositiva N", "Página N", "Slide N", "Lámina N", nombres de archivo (.pdf), encabezados "MATERIAL DE ESTUDIO" o repetir "${kitTitle || 'Material de Estudio'}".
Responde ÚNICAMENTE con JSON válido:
{ "titulos": { "1": "...", "2": "..." } }`;

  const userPrompt = sections
    .slice(0, 12)
    .map(s => {
      const cleanedSnippet = (s.text || '')
        .replace(/===\s*MATERIAL\s+DE\s+ESTUDIO[^=\n]*===/gi, ' ')
        .replace(/\[?\s*(?:Diapositiva|Slide|P[aá]gina|Page|P[aá]g\.?|L[aá]mina)\s*\d+\s*\]?\s*[:\-–—]?/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 240);
      return `${s.index}: ${cleanedSnippet}`;
    })
    .join('\n');

  try {
    const raw = await queryAICompletion(
      [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      true,
      undefined,
      { max_tokens: 450, preferredRole: 'oral' }
    );
    const parsed = safeParseAIJSON<any>(raw);
    const mapObj: Record<string, unknown> | null =
      parsed?.titulos && typeof parsed.titulos === 'object'
        ? parsed.titulos
        : parsed?.titles && typeof parsed.titles === 'object'
          ? parsed.titles
          : parsed?.secciones && typeof parsed.secciones === 'object'
            ? parsed.secciones
            : parsed && typeof parsed === 'object' && !Array.isArray(parsed)
              ? parsed
              : null;
    if (!mapObj) return {};

    const out: Record<number, string> = {};
    const used = new Set<string>();
    let validAiCount = 0;

    for (const s of sections) {
      const rawCandidate = String(mapObj[String(s.index)] ?? '').trim();
      const rawTitle = cleanSectionTitleLabel(rawCandidate).slice(0, 48);
      const norm = rawTitle.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
      if (
        rawTitle.length >= 3 &&
        !isNoisyOrGenericSectionTitle(rawCandidate) &&
        !isNoisyOrGenericSectionTitle(rawTitle) &&
        norm &&
        !used.has(norm)
      ) {
        out[s.index] = rawTitle;
        used.add(norm);
        validAiCount++;
      } else {
        const cleanSec = cleanSectionTitleLabel(s.title).slice(0, 48);
        const secNorm = cleanSec.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
        if (cleanSec.length >= 3 && !isNoisyOrGenericSectionTitle(cleanSec) && secNorm && !used.has(secNorm)) {
          out[s.index] = cleanSec;
          used.add(secNorm);
        }
      }
    }

    if (validAiCount < Math.ceil(sections.length / 2)) {
      return {};
    }
    return out;
  } catch {
    return {};
  }
}

/**
 * ── EVALUACIÓN SEMÁNTICA DE RESPUESTAS ABIERTAS CORTAS CON IA ─────────────────
 * Compara conceptualmente la respuesta del estudiante con la respuesta esperada (0-100%),
 * identificando aciertos, puntos clave cubiertos y omitidos, con retroalimentación pedagógica.
 */
export async function evaluateShortAnswer(
  userAnswer: string,
  idealAnswer: string,
  questionText: string,
  rubric?: string,
  acceptableAnswers?: string[]
): Promise<ShortAnswerEvaluation> {
  const trimmedUser = (userAnswer || '').trim();
  const trimmedIdeal = (idealAnswer || '').trim();

  if (!trimmedUser) {
    return {
      similarity: 0,
      isCorrect: false,
      score: 0,
      feedback: 'No se ingresó ninguna respuesta.',
      keyPointsCovered: [],
      keyPointsMissed: ['Respuesta en blanco'],
    };
  }

  // Comprobación rápida de coincidencia idéntica o sinónimo directo
  const hasMathSignOrOperator = (t: string): boolean =>
    /[+\-*/=<>≤≥≠^√%.,±×÷]/.test(t) || /\\[a-zA-Z]+/.test(t) || (/\d/.test(t) && /[\-+*/^()<>≤≥≠=.,]/.test(t));

  const normalizeText = (t: string) =>
    t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();

  const normUser = normalizeText(trimmedUser);
  const normIdeal = normalizeText(trimmedIdeal);
  const userHasMathOps = hasMathSignOrOperator(trimmedUser);
  const idealHasMathOps = hasMathSignOrOperator(trimmedIdeal);

  if (
    !userHasMathOps &&
    !idealHasMathOps &&
    normUser.length > 0 &&
    (normUser === normIdeal || (acceptableAnswers && acceptableAnswers.some(a => !hasMathSignOrOperator(a) && normalizeText(a) === normUser)))
  ) {
    return {
      similarity: 100,
      isCorrect: true,
      score: 1.0,
      feedback: 'Coincidencia conceptual exacta con la respuesta modelo.',
      keyPointsCovered: ['Definición precisa y concordante al 100%'],
      keyPointsMissed: [],
    };
  }

  // Verificación determinista de equivalencia matemática/algebraica (ej. 1/2 = 0.5 = \frac{1}{2}, 2x+3 = 3+2x)
  const mathEqDirect = evaluateMathEquivalence(trimmedUser, trimmedIdeal);
  const mathEqAlt =
    !mathEqDirect.isEquivalent && acceptableAnswers
      ? acceptableAnswers.find(a => evaluateMathEquivalence(trimmedUser, a).isEquivalent)
      : undefined;
  if (mathEqDirect.isEquivalent || mathEqAlt) {
    return {
      similarity: 100,
      isCorrect: true,
      score: 1.0,
      feedback: 'Respuesta matemáticamente equivalente a la solución exacta.',
      keyPointsCovered: ['Resultado numérico/algebraico equivalente verificado'],
      keyPointsMissed: [],
    };
  }

  const systemPrompt = `Eres un catedrático universitario y evaluador académico riguroso de ContraReloj Study.
Tu cometido es analizar una respuesta abierta formulada por un alumno y contrastarla con la respuesta modelo del profesor para cuantificar su similitud conceptual y exactitud técnica (0% a 100%).

CRITERIOS DE CALIFICACIÓN:
1. "similarity": Entero de 0 a 100.
   - 90-100: Excelente. Expresa el núcleo conceptual con precisión académica y terminología técnica exacta (aun con redacción propia).
   - 70-89: Aprobado / Sólido. Refleja los principios centrales y la deducción fundamental, con detalles secundarios omitidos.
   - 50-69: Parcialmente correcto. Captura nociones generales pero carece de precisión, rigor o elementos nucleares.
   - Menos de 50: Incorrecto, confuso, tangencial o conceptualmente erróneo.
2. EQUIVALENCIA MATEMÁTICA: Si la pregunta es de cálculo, física, química o estadística, acepta como 100% correctas formas equivalentes (fracciones y decimales equivalentes, reordenamientos algebraicos, raíces racionalizadas o unidades equivalentes); otorga crédito parcial (50-75) si el procedimiento es correcto pero hay un pequeño error aritmético o de redondeo.
3. "isCorrect": true si la similitud es >= 65, false en caso contrario.
3. "score": Decimal entre 0 y 1 proporcional a la similitud (ej: 0.82).
4. "feedback": 1 o 2 oraciones analíticas y constructivas en español explicando aciertos y omisiones.
5. "keyPointsCovered": Array de conceptos o nociones que el alumno SÍ expresó correctamente.
6. "keyPointsMissed": Array de conceptos indispensables que FALTARON o estuvieron imprecisos.

FORMATO DE SALIDA (EXCLUSIVAMENTE OBJETO JSON VÁLIDO):
{
  "similarity": 85,
  "isCorrect": true,
  "score": 0.85,
  "feedback": "Comprende correctamente el mecanismo fisiopatológico principal.",
  "keyPointsCovered": ["Identificación del receptor", "Bloqueo competitivo"],
  "keyPointsMissed": ["Aclaración de la reversibilidad del enlace"]
}`;

  const userPrompt = `PREGUNTA ACADÉMICA:
${questionText}

RESPUESTA MODELO / IDEAL DEL PROFESOR:
${trimmedIdeal}
${rubric ? `RÚBRICA DE EVALUACIÓN:\n${rubric}` : ''}
${acceptableAnswers && acceptableAnswers.length > 0 ? `RESPUESTAS ALTERNATIVAS VÁLIDAS:\n- ${acceptableAnswers.join('\n- ')}` : ''}

RESPUESTA ENVIADA POR EL ESTUDIANTE:
"${trimmedUser}"

Genera tu evaluación académica en formato JSON:`;

  try {
    const rawResponse = await queryAICompletion(
      [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      true
    );

    const parsed = safeParseAIJSON<any>(rawResponse);
    if (parsed && typeof parsed === 'object') {
      const sim = Math.min(100, Math.max(0, Math.round(Number(parsed.similarity) || 0)));
      return {
        similarity: sim,
        isCorrect: typeof parsed.isCorrect === 'boolean' ? parsed.isCorrect : sim >= 65,
        score: typeof parsed.score === 'number' ? parsed.score : Math.round(sim) / 100,
        feedback: String(parsed.feedback || '').trim() || (sim >= 65 ? 'Respuesta conceptualmente acertada.' : 'Respuesta incompleta respecto a la solución esperada.'),
        keyPointsCovered: Array.isArray(parsed.keyPointsCovered) ? parsed.keyPointsCovered.map(String) : [],
        keyPointsMissed: Array.isArray(parsed.keyPointsMissed) ? parsed.keyPointsMissed.map(String) : [],
      };
    }
  } catch (err) {
    console.warn('[evaluateShortAnswer] Fallback heurístico de similitud:', err);
  }

  // Heurística de respaldo (Token overlap / Jaccard + penalización)
  const tokenize = (s: string) =>
    s
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter(w => w.length > 3 && !['para', 'como', 'sobre', 'entre', 'desde', 'hacia', 'este', 'esta', 'los', 'las', 'del', 'una', 'con', 'que', 'por'].includes(w));

  const userTokens = new Set(tokenize(trimmedUser));
  const idealTokens = tokenize(trimmedIdeal);

  if (idealTokens.length === 0) {
    return {
      similarity: 0,
      isCorrect: false,
      score: 0,
      feedback: 'No fue posible validar automáticamente tu respuesta sin conexión con IA. Compárala con la solución modelo y usa "¡Tenía razón!" si es equivalente.',
      keyPointsCovered: [],
      keyPointsMissed: ['Requiere revisión manual frente a la respuesta modelo'],
    };
  }

  let matches = 0;
  const uniqueIdealTokens = Array.from(new Set(idealTokens));
  const userList = Array.from(userTokens);
  for (const t of uniqueIdealTokens) {
    if (userTokens.has(t) || (t.length >= 6 && userList.some(ut => ut.startsWith(t.slice(0, 5)) || t.startsWith(ut.slice(0, 5))))) {
      matches++;
    }
  }

  const rawSim = Math.min(100, Math.round((matches / uniqueIdealTokens.length) * 100));

  // Detectar inversión de polaridad / negación entre la respuesta del estudiante y la solución ideal
  const normPlain = (s: string) =>
    s
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
  const normUserPlain = normPlain(trimmedUser);
  const normIdealPlain = normPlain(trimmedIdeal);
  const countNegations = (s: string) =>
    (s.match(/\b(?:no|nunca|jamas|ningun[oa]?|tampoco|ausencia\s+de|carece\s+de|sin\s+(?:efecto|activar|inhibir|producir))\b/g) || []).length;
  const userNeg = countNegations(normUserPlain);
  const idealNeg = countNegations(normIdealPlain);
  const negationFlipped = (userNeg > 0 && idealNeg === 0) || (idealNeg > 0 && userNeg === 0);

  const antonymPairs: Array<[RegExp, RegExp]> = [
    [/\b(?:inhibe[n]?|bloquea[n]?|suprime[n]?|impide[n]?|reduce[n]?|disminuye[n]?)\b/, /\b(?:activa[n]?|estimula[n]?|promueve[n]?|aumenta[n]?|incrementa[n]?|eleva[n]?)\b/],
    [/\b(?:indicad[oa]s?|recomendad[oa]s?)\b/, /\b(?:contraindicad[oa]s?|proscrit[oa]s?)\b/],
    [/\b(?:directamente|direct[oa])\b/, /\b(?:inversamente|invers[oa])\b/],
  ];
  let antonymFlipped = false;
  for (const [sideA, sideB] of antonymPairs) {
    const uA = sideA.test(normUserPlain);
    const uB = sideB.test(normUserPlain);
    const iA = sideA.test(normIdealPlain);
    const iB = sideB.test(normIdealPlain);
    if ((uA && !uB && iB && !iA) || (uB && !uA && iA && !iB)) {
      antonymFlipped = true;
      break;
    }
  }

  const polarityInverted = (negationFlipped && !antonymFlipped) || (antonymFlipped && !negationFlipped);
  const fallbackSim = polarityInverted ? Math.min(25, Math.round(rawSim * 0.25)) : rawSim;
  const isCorrect = !polarityInverted && fallbackSim >= 65;

  return {
    similarity: fallbackSim,
    isCorrect,
    score: Math.round(fallbackSim) / 100,
    feedback: polarityInverted
      ? 'La respuesta invierte la polaridad o niega el mecanismo clave respecto a la solución modelo.'
      : isCorrect
        ? 'La argumentación incluye la mayoría de los términos nucleares del texto.'
        : 'La respuesta omite conceptos y terminología indispensable presente en la solución modelo.',
    keyPointsCovered: polarityInverted ? [] : uniqueIdealTokens.filter(t => userTokens.has(t)).slice(0, 3),
    keyPointsMissed: uniqueIdealTokens.filter(t => !userTokens.has(t)).slice(0, 3),
  };
}

export interface FollowUpQA {
  question: string;
  answer: string;
  keyTakeaway?: string;
}

/**
 * Genera bajo demanda 3 preguntas-respuesta breves para profundizar en una pregunta
 * (equivalente al acordeón "Learn More" de Thea, con 0 costo de cuota si no se pulsa).
 */
export async function generateFollowUpLearningQuestions(params: {
  question: Question;
  sourceContext?: string;
  kitTitle?: string;
  kitCategory?: string;
}): Promise<FollowUpQA[]> {
  const { question, sourceContext, kitTitle, kitCategory } = params;
  const fallbackFromOverview = (): FollowUpQA[] => {
    const bullets = Array.isArray(question.googleOverview?.bullets)
      ? question.googleOverview.bullets.filter(b => typeof b === 'string' && b.trim().length > 10)
      : [];
    const items: FollowUpQA[] = [];
    if (bullets[0]) {
      items.push({
        question: `¿Cuál es la base fundamental detrás de ${question.topic || 'este concepto'}?`,
        answer: bullets[0],
        keyTakeaway: 'Núcleo conceptual',
      });
    }
    if (bullets[1]) {
      items.push({
        question: `¿Cómo opera el mecanismo o criterio clínico/técnico clave?`,
        answer: bullets[1],
        keyTakeaway: 'Mecanismo de acción',
      });
    }
    if (bullets[2]) {
      items.push({
        question: `¿Cómo evitar errores o confusiones frecuentes al evaluarlo?`,
        answer: bullets[2],
        keyTakeaway: 'Diferenciación práctica',
      });
    }
    if (items.length === 0 && question.explanation) {
      items.push({
        question: `¿Por qué es relevante ${question.topic || 'esta respuesta'}?`,
        answer: question.explanation,
        keyTakeaway: 'Síntesis del concepto',
      });
    }
    return items;
  };

  const settings = getAISettings();
  if (!settings.enabled) {
    return fallbackFromOverview();
  }

  const contextSnippet = stripMetaDocumentReferences(
    String(sourceContext || question.sourceChunkText || question.sourceExcerpt || '').trim()
  ).slice(0, 1800);
  const followUpMathProfile = detectMathDomain({
    title: kitTitle,
    category: kitCategory,
    targetTopic: question.topic,
    sampleText: `${question.question} ${question.explanation || ''} ${contextSnippet}`,
  });
  const followUpMathDirective = buildMathPromptDirective(followUpMathProfile, 'followup');

  const systemPrompt = `Eres un tutor universitario socrático y conciso de ContraReloj Study.
Responde ÚNICAMENTE con un objeto JSON válido en español académico:
{
  "followUps": [
    {
      "question": "Pregunta breve de profundización (¿...?)",
      "answer": "Explicación clara y rigurosa de 2 a 3 frases (usa **negritas** para términos clave).",
      "keyTakeaway": "Idea fuerza de 3 a 6 palabras"
    }
  ]
}
REGLAS:
- Genera exactamente 3 pares útiles y complementarios entre sí:
  1) Por qué / mecanismo subyacente;
  2) Trampa o diagnóstico/criterio diferencial frente a conceptos parecidos;
  3) Implicación o aplicación práctica real.
- Mantente fiel al contexto del material${kitTitle ? ` ("${kitTitle}"${kitCategory ? `, ${kitCategory}` : ''})` : ''}.
- Prohibido decir "según el texto", "en el documento" o "en la diapositiva".${followUpMathDirective}`;

  const userPrompt = `TEMA: ${question.topic || 'Concepto de estudio'}
PREGUNTA BASE: ${question.question}
RESPUESTA CORRECTA O REFERENCIA: ${
    question.type === 'ordering' && question.orderingItems?.length
      ? question.orderingItems.join(' -> ')
      : question.type === 'matching' && question.matchingPairs?.length
      ? question.matchingPairs.map(p => `${p.term}: ${p.definition}`).join('; ')
      : question.type === 'short-answer' && question.idealAnswer
      ? question.idealAnswer
      : Array.isArray(question.options) && typeof question.correctIndex === 'number'
      ? question.options[question.correctIndex] || ''
      : question.explanation || ''
  }${contextSnippet ? `\nEXTRACTO DE REFERENCIA:\n${contextSnippet}` : ''}`;

  try {
    const raw = await queryAICompletion(
      [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      true
    );
    const parsed = safeParseAIJSON<{ followUps?: any[] }>(raw);
    if (parsed && Array.isArray(parsed.followUps)) {
      const cleaned: FollowUpQA[] = parsed.followUps
        .map(item => ({
          question: stripMetaDocumentReferences(String(item?.question || '').trim()),
          answer: stripMetaDocumentReferences(String(item?.answer || '').trim()),
          keyTakeaway: String(item?.keyTakeaway || '').trim() || undefined,
        }))
        .filter(item => item.question.length >= 8 && item.answer.length >= 16)
        .slice(0, 3);
      if (cleaned.length > 0) {
        return cleaned;
      }
    }
  } catch (err) {
    console.warn('[generateFollowUpLearningQuestions] Fallback a explicación integrada:', err);
  }

  return fallbackFromOverview();
}

/**
 * Responde preguntas de sí o no en el juego "Adivina el Término" usando IA real
 * sin sesgos ni expresiones regulares codificadas de una sola disciplina.
 */
export async function answerGuessTheTermQuestionWithAI(params: {
  question: string;
  targetTerm: string;
  targetDefinition: string;
  category?: string;
  kitTitle?: string;
  signal?: AbortSignal;
}): Promise<string> {
  const { question, targetTerm, targetDefinition, category, kitTitle, signal } = params;
  const settings = getAISettings();
  if (!settings.enabled) {
    throw new Error('IA desactivada');
  }

  const systemPrompt = `Eres el árbitro de un juego de "Adivina el Término" (preguntas de sí o no) sobre "${kitTitle || 'Material de estudio'}" (${category || 'General'}).
Responde estrictamente en español con una frase corta (máximo 18 palabras) que comience con "Sí,", "No," o "Parcialmente,".
REGLA CRÍTICA: JAMÁS menciones el término secreto, sus siglas ni lo deletrees.`;

  const userPrompt = `Término secreto (PROHIBIDO nombrarlo): ${targetTerm}
Definición de referencia: ${targetDefinition}
Pregunta del estudiante: ${question}

Responde en una sola frase breve (Sí/No/Parcialmente) sin revelar el término:`;

  const raw = await queryAICompletion(
    [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    false,
    undefined,
    {
      max_tokens: 140,
      temperature: 0.25,
      signal,
    }
  );

  const cleaned = maskTermInDefinition(targetTerm, raw.replace(/\s+/g, ' ').trim());
  return cleaned || 'Parcialmente, analiza cómo se relaciona con el concepto principal.';
}

/**
 * ── GENERADOR DE EXÁMENES ACADÉMICOS ESPECIALIZADOS ──────────────────────────
 * Redacta un examen universitario riguroso ajustado a la rama de conocimiento
 * del documento, con soporte estricto de preguntas abiertas cortas y opción múltiple.
 */
export async function generateSpecializedExamQuestions(
  rawText: string,
  count: number = 10,
  discipline?: string,
  customInstructions?: string,
  formatPreference: 'all' | 'multiple-choice' | 'short-answer' = 'all',
  chunks?: DocumentChunk[],
  options?: {
    excludedTopics?: string[];
    excludedStems?: string[];
    coveredChunkIds?: string[];
    batchIndex?: number;
    totalBatches?: number;
    signal?: AbortSignal;
  }
): Promise<Question[]> {
  if (options?.signal?.aborted) {
    throw new DOMException('Operación cancelada por el usuario', 'AbortError');
  }

  const effectiveDiscipline = (discipline || 'General').trim();
  const effectiveBatchCount = Math.min(10, Math.max(1, count));
  const coveredSet = new Set<string>(options?.coveredChunkIds || []);
  let relevantChunks: DocumentChunk[] = [];
  let sourceRepresentation = '';

  const cleanedRawText = stripNonAcademicSlideNoise(rawText);
  if (chunks && chunks.length > 0) {
    const academicChunks = chunks.filter(c => !isNonAcademicBoilerplateChunk(c));
    const pool = academicChunks.length > 0 ? academicChunks : chunks;
    const examSchedule: Array<'easy' | 'medium' | 'hard'> = Array.from(
      { length: effectiveBatchCount },
      (_, i) => (i % 2 === 0 ? 'hard' : 'medium')
    );
    const slotPlan = buildPerQuestionChunkPlan(pool, effectiveBatchCount, coveredSet, examSchedule, 9000);
    if (slotPlan.selectedChunks.length > 0 && slotPlan.compactSourceText.trim().length > 0) {
      relevantChunks = slotPlan.selectedChunks;
      sourceRepresentation = slotPlan.compactSourceText;
    } else {
      relevantChunks = pool;
      sourceRepresentation = formatChunksWithinBudget(pool, 9000);
    }
  }
  if (!sourceRepresentation) {
    const offset = options?.batchIndex && options?.totalBatches && options.totalBatches > 1
      ? (options.batchIndex / options.totalBatches) % 1
      : 0;
    sourceRepresentation = sampleDocumentBalanced(cleanedRawText, 9000, offset);
  }

  const formatInstruction =
    formatPreference === 'short-answer'
      ? 'Genera EXCLUSIVAMENTE preguntas con respuestas abiertas cortas ("short-answer").'
      : formatPreference === 'multiple-choice'
      ? 'Genera EXCLUSIVAMENTE preguntas de opción múltiple rigurosa ("multiple-choice") con 4 alternativas.'
      : 'Genera un formato MIXTO balanceado: 50% de preguntas de opción múltiple ("multiple-choice") y 50% de preguntas abiertas cortas ("short-answer").';

  const examMathProfile = detectMathDomain({
    category: effectiveDiscipline,
    customDirections: customInstructions,
    sampleText: sourceRepresentation,
  });
  const examMathDirective = buildMathPromptDirective(examMathProfile, 'exam');

  const systemPrompt = `Eres el Catedrático y Diseñador Principal de Evaluaciones Universitarias de ContraReloj Study.
Tu objetivo es elaborar un examen formal, de alto rigor analítico y adaptado con absoluta fidelidad a la disciplina académica: "${effectiveDiscipline}".

DIRECTRICES DE EXCELENCIA ACADÉMICA:
0. ${ANTI_METADATA_TRIVIA_DIRECTIVE}
1. DISCIPLINA "${effectiveDiscipline.toUpperCase()}":
   - Las preguntas deben reflejar el estilo de exámenes de grado, certificaciones profesionales o tribunales académicos de esta rama.
   - Prohibido hacer preguntas triviales, de simple memorización de fechas secundarias o de descarte obvio.
   - Plantea problemas analíticos, diagnósticos diferenciales, deducción de causas y consecuencias, o interpretación rigurosa de preceptos y principios de la disciplina.
2. FORMATOS PERMITIDOS:
   ${formatInstruction}
3. REGLAS PARA PREGUNTAS DE OPCIÓN MÚLTIPLE ("multiple-choice"):
   - 4 alternativas plausibles (A, B, C, D) con longitud similar y lenguaje técnico idéntico.
   - Distractores fundados en confusiones conceptuales típicas de la disciplina.
4. REGLAS PARA PREGUNTAS ABIERTAS CORTAS ("short-answer"):
   - Enunciados precisos que pidan definir, contrastar, justificar un mecanismo o dictaminar un supuesto en 2 a 4 líneas.
   - "idealAnswer": La respuesta modelo concisa, exacta y completa redactada en español formal universitario.
   - "keyPoints": Array con 2 a 4 conceptos o términos clave indispensables que el estudiante debe incluir.
   - "rubric": Criterio breve de evaluación pedagógica.
   - "acceptableAnswers": 2 a 3 variantes sinónimas o redacciones alternativas igualmente válidas.
5. TODA PREGUNTA debe incluir una explicación exhaustiva fundamentada en la evidencia científica o doctrinal del tema.
6. INTEGRIDAD Y AUTOSUFICIENCIA DEL ENUNCIADO: Si la pregunta describe un caso clínico, paciente, litigio o escenario fáctico concreto, ES OBLIGATORIO redactar la descripción completa de los hechos y síntomas en el campo "pregunta" antes de la interrogación. Queda terminantemente prohibido preguntar por "este paciente" o "el caso citado" sin haber expuesto los antecedentes completos en ese mismo enunciado.
7. PROHIBICIÓN ABSOLUTA DE REFERENCIAS AL TEXTO O MATERIAL (PREGUNTAS DIRECTAS): Queda prohibido escribir "según el texto", "descritas en el material", "citadas en el texto", "expuesto en el documento", "en la lectura" o similares. Formula SIEMPRE preguntas directas sobre la materia (conserva instituciones reales como OMS o ADA sin añadir "citadas en el texto").
8. ${STRICT_LOGIC_AND_MATH_DIRECTIVE}
9. ${SOURCE_FIDELITY_AND_POLARITY_DIRECTIVE}${examMathDirective}
10. TODO EL CONTENIDO DEBE ESTAR 100% EN ESPAÑOL ACADÉMICO.

FORMATO DE SALIDA (ESTRICTAMENTE JSON VÁLIDO):
{
  "disciplina": "${effectiveDiscipline}",
  "preguntas": [
    {
      "id": 1,
      "chunk_id_origen": "chk-0-abc",
      "tipo": "multiple-choice | short-answer",
      "dificultad": "hard | medium",
      "tema": "Subtema específico",
      "pregunta": "¿Enunciado de la pregunta académica rigurosa?",
      "opciones": { "A": "...", "B": "...", "C": "...", "D": "..." },
      "respuesta_correcta": "A",
      "respuesta_ideal": "Respuesta modelo exacta esperada (requerida para short-answer)",
      "puntos_clave": ["concepto clave 1", "término 2"],
      "rubrica": "Criterio de evaluación de la respuesta abierta",
      "respuestas_aceptables": ["Variante válida 1", "Variante válida 2"],
      "explicacion": "Explicación académica rigurosa del porqué de la respuesta correcta."
    }
  ]
}`;

  const exclusionDirective = options?.excludedTopics && options.excludedTopics.length > 0
    ? `\n- TEMAS YA EVALUADOS (PROHIBIDO REPETIR): ${options.excludedTopics.slice(-30).join(', ')}`
    : '';
  const stemsDirective = options?.excludedStems && options.excludedStems.length > 0
    ? `\n- ENUNCIADOS YA FORMULADOS (PROHIBIDO REFORMULAR): ${options.excludedStems.slice(-16).map(s => `"${s.replace(/\s+/g, ' ').trim().slice(0, 75)}"`).join(' | ')}`
    : '';
  const batchNote = typeof options?.batchIndex === 'number' && typeof options?.totalBatches === 'number' && options.totalBatches > 1
    ? `\n- Bloque ${options.batchIndex + 1} de ${options.totalBatches}: aborda fragmentos y subtemas distintos a bloques previos.`
    : '';

  const userPrompt = `MATERIAL DE ESTUDIO BASE:
${sourceRepresentation}

PARÁMETROS DEL EXAMEN:
- Rama académica: ${effectiveDiscipline}
- Cantidad exacta de preguntas en este bloque: ${effectiveBatchCount}
- Preferencia de formato: ${formatPreference}${batchNote}${exclusionDirective}${stemsDirective}
${customInstructions ? `- INSTRUCCIONES ESPECÍFICAS DEL DOCENTE/ALUMNO: "${customInstructions}"` : ''}

Redacta las ${effectiveBatchCount} preguntas en formato JSON estricto:`;

  try {
    const rawResponse = await queryAICompletion(
      [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      true,
      undefined,
      {
        max_tokens: examMathProfile.isMathSuggested ? 3400 : 3000,
        disableStrictJsonObject: examMathProfile.isMathSuggested,
        signal: options?.signal,
      }
    );

    const parsed = safeParseAIJSON<any>(rawResponse);
    if (parsed && Array.isArray(parsed.preguntas) && parsed.preguntas.length > 0) {
      const mappedQuestions = parsed.preguntas.map((p: any, idx: number): Question => {
        const rawType = String(p.tipo || '').toLowerCase();
        const isShort =
          formatPreference === 'short-answer'
            ? true
            : formatPreference === 'multiple-choice'
              ? false
              : (rawType.includes('short') || rawType.includes('abierta'));
        const type: Question['type'] = isShort ? 'short-answer' : 'multiple-choice';

        let opts: string[] = Array.isArray(p.opciones) && p.opciones.length >= 2
          ? p.opciones.map((o: unknown) => repairJsonMangledLatex(String(o || '')).trim()).filter(Boolean)
          : p.opciones && typeof p.opciones === 'object'
            ? Object.values(p.opciones).map((o: unknown) => repairJsonMangledLatex(String(o || '')).trim()).filter(Boolean)
            : [];

        const rawKey = p.respuesta_correcta ?? p.indice_correcto ?? p.correctIndex ?? -1;
        let correctIdx = opts.length > 0 ? parseCorrectIndex(rawKey === -1 ? 0 : rawKey, opts, 'multiple-choice') : 0;
        if (typeof rawKey === 'string' && /^[a-dA-D]$/.test(rawKey.trim()) && opts.length > 0) {
          const letterIdx = rawKey.trim().toUpperCase().charCodeAt(0) - 65;
          if (letterIdx >= 0 && letterIdx < opts.length) {
            correctIdx = letterIdx;
          }
        }
        if (!isShort && opts.length >= 3) {
          const shuffled = shuffleOptionsWithEqualProbability(opts, correctIdx);
          opts = shuffled.options;
          correctIdx = shuffled.correctIndex;
        }

        const idealAnswer = repairJsonMangledLatex(
          String(p.respuesta_ideal || p.respuesta_modelo || p.idealAnswer || (!isShort ? opts[correctIdx] : '') || '')
        ).trim();

        const rawChunkId = String(p.chunk_id_origen || '').trim() || undefined;
        const matchedChunkId = rawChunkId && relevantChunks.some(c => c.id === rawChunkId)
          ? rawChunkId
          : undefined;
        return sanitizeGeneratedQuestionDirectness({
          id: `spec-exam-${Date.now()}-${options?.batchIndex ?? 0}-${idx + 1}`,
          type,
          question: repairJsonMangledLatex(String(p.pregunta || '')).trim(),
          difficulty: (p.dificultad === 'easy' ? 'easy' : p.dificultad === 'medium' ? 'medium' : 'hard') as 'easy' | 'medium' | 'hard',
          topic: repairJsonMangledLatex(String(p.tema || effectiveDiscipline)).trim(),
          explanation: repairJsonMangledLatex(stripMetaDocumentReferences(String(p.explicacion || ''))).trim(),
          options: isShort ? undefined : opts,
          correctIndex: isShort ? undefined : correctIdx,
          idealAnswer: idealAnswer || undefined,
          keyPoints: Array.isArray(p.puntos_clave) ? p.puntos_clave.map((k: unknown) => repairJsonMangledLatex(String(k || '')).trim()).filter(Boolean) : undefined,
          rubric: p.rubrica ? repairJsonMangledLatex(String(p.rubrica)) : undefined,
          acceptableAnswers: Array.isArray(p.respuestas_aceptables) ? p.respuestas_aceptables.map((a: unknown) => repairJsonMangledLatex(String(a || '')).trim()).filter(Boolean) : undefined,
          sourceChunkId: matchedChunkId,
        });
      });

      const preAudit = auditAndFilterGeneratedQuestions(mappedQuestions);
      const auditedExam = preAudit.rejected.length > 0 && !options?.signal?.aborted && !getGroqQuotaGateStatus(false).allInCooldown
        ? await auditAndSelfCorrectQuestionsWithSameAI(mappedQuestions, sourceRepresentation, 'hard', relevantChunks)
        : preAudit.valid;
      const groundingSource = `${sourceRepresentation}\n${relevantChunks.map(c => c.text).join('\n')}`;
      const groundedExam = auditedExam.filter(q => {
        const ok = isQuestionGroundedInSourceText(q, groundingSource);
        if (!ok) {
          console.warn(`[generateSpecializedExamQuestions] Pregunta descartada por falta de anclaje con la materia (${q.id}): ${q.question}`);
        }
        return ok;
      });
      return filterCompliantQuestions(groundedExam);
    }
  } catch (err) {
    if ((err as { name?: string })?.name === 'AbortError' || options?.signal?.aborted) {
      throw err;
    }
    console.warn('[generateSpecializedExamQuestions] Fallback a preguntas adaptadas:', err);
  }

  // Nunca inventar preguntas mecánicas de respaldo ("Inversión conceptual contradictoria...", etc.)
  throw new Error(
    `No se pudieron generar preguntas de examen válidas con IA para "${effectiveDiscipline}" en este momento. Reintenta en unos segundos o verifica tu cuota de IA.`
  );
}




