import { isLocalHostUrl } from '../utils/urlSafety';
import { safeLocalStorageSetItem } from './storageService';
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
export const GROQ_FALLBACK_MODEL = 'openai/gpt-oss-20b';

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
  const hasKey = Boolean(current.apiKey?.trim() || current.groqApiKey?.trim());
  if (isLocal) {
    return true;
  }
  return Boolean(hasKey || current.verified);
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

export function isDailyQuotaErrorText(errText?: string | null): boolean {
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
export function rememberGroqOutputCap(cleanBase: string, model: string, apiKey: string, capTokens: number): void {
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
