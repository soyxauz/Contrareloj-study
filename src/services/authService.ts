import {recordStudyAttempt} from '../engine/studyProgress';
import { attemptAction, mergeStudyTotals, readStudyTotals } from '../engine/studyProgress';
import { compareSessionTime, extractCleanKitId, isCorruptedStorageKey } from '../utils/storageKeys';
import type { User, StudyKit, SmartStudySessionState, PodcastSettings, FlashcardProgressState } from '../types';
import type { AISettings } from './aiService';
import { normalizePodcastSettings } from './podcastSettingsNormalizer';
import {
  saveSessionItem,
  getSessionItem,
  getSessionItemsByPrefix,
  removeSessionItem,
  requestPersistentStorage,
  safeLocalStorageSetItem,
  writeLocalStorageMirror,
  notifyQuotaExceeded,
} from './storageService';
import { kitRepositoryService, inMemoryKitsCache } from './kitRepositoryService';
import { flashcardProgressService } from './flashcardProgressService';

export { inMemoryKitsCache, kitRepositoryService, flashcardProgressService };

interface StoredUserRecord extends User {
  passwordHash: string;
  aiSettings?: AISettings;
  podcastSettings?: PodcastSettings;
}

const STORAGE_USERS_KEY = 'thea_auth_users';
const STORAGE_CURRENT_SESSION_KEY = 'thea_auth_session';

function setSessionCookie(key: string, value: string, maxAgeDays = 365): void {
  if (typeof document === 'undefined') return;
  try {
    const maxAge = maxAgeDays * 24 * 60 * 60;
    const isHttps = typeof window !== 'undefined' && window.location?.protocol === 'https:';
    document.cookie = `${encodeURIComponent(key)}=${encodeURIComponent(value)}; path=/; max-age=${maxAge}; SameSite=Strict${isHttps ? '; Secure' : ''}`;
  } catch (e) {
    console.warn('[authService] Error guardando cookie de sesión:', e);
  }
}

function getSessionCookie(key: string): string | null {
  if (typeof document === 'undefined') return null;
  try {
    const cookies = document.cookie.split('; ');
    const encodedKey = encodeURIComponent(key);
    for (const c of cookies) {
      const parts = c.split('=');
      if (parts[0] === encodedKey) {
        return decodeURIComponent(parts.slice(1).join('='));
      }
    }
  } catch (e) {
    console.warn('[authService] Error leyendo cookie de sesión:', e);
  }
  return null;
}

function removeSessionCookie(key: string): void {
  if (typeof document === 'undefined') return;
  try {
    const isHttps = typeof window !== 'undefined' && window.location?.protocol === 'https:';
    document.cookie = `${encodeURIComponent(key)}=; path=/; max-age=0; SameSite=Strict${isHttps ? '; Secure' : ''}`;
  } catch (e) {
    console.warn('[authService] Error eliminando cookie de sesión:', e);
  }
}

function persistSessionRecord(userId: string): void {
  try {
    safeLocalStorageSetItem(STORAGE_CURRENT_SESSION_KEY, userId);
    setSessionCookie(STORAGE_CURRENT_SESSION_KEY, userId, 365);
    saveSessionItem(STORAGE_CURRENT_SESSION_KEY, userId).catch(notifyQuotaExceeded);
    requestPersistentStorage().catch(() => {});
  } catch (e) {
    console.warn('[authService] Error al persistir sesión extendida:', e);
  }
}

function clearPersistedSessionRecord(): void {
  try {
    localStorage.removeItem(STORAGE_CURRENT_SESSION_KEY);
    removeSessionCookie(STORAGE_CURRENT_SESSION_KEY);
    removeSessionItem(STORAGE_CURRENT_SESSION_KEY).catch(() => {});
  } catch (e) {
    console.warn('[authService] Error al limpiar sesión extendida:', e);
  }
}

async function hashPassword(password: string, existingSalt?: string): Promise<string> {
  const encoder = new TextEncoder();
  const saltBytes = existingSalt
    ? Uint8Array.from(atob(existingSalt), c => c.charCodeAt(0))
    : crypto.getRandomValues(new Uint8Array(16));
  const saltB64 = existingSalt || btoa(String.fromCharCode(...saltBytes));
  if (typeof crypto !== 'undefined' && crypto.subtle && typeof crypto.subtle.importKey === 'function') {
    const baseKey = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt: saltBytes, iterations: 100000, hash: 'SHA-256' },
      baseKey,
      256
    );
    const hashHex = Array.from(new Uint8Array(bits)).map(b => b.toString(16).padStart(2, '0')).join('');
    return `pbkdf2$${saltB64}$${hashHex}`;
  }
  const data = encoder.encode(`${saltB64}:${password}`);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashHex = Array.from(new Uint8Array(hashBuffer)).map(b => b.toString(16).padStart(2, '0')).join('');
  return `sha256s$${saltB64}$${hashHex}`;
}

async function verifyPasswordHash(password: string, storedHash: string): Promise<{ matches: boolean; needsRehash: boolean }> {
  if (!storedHash) return { matches: false, needsRehash: false };
  if (storedHash.startsWith('pbkdf2$') || storedHash.startsWith('sha256s$')) {
    const parts = storedHash.split('$');
    const salt = parts[1];
    if (!salt) return { matches: false, needsRehash: false };
    const candidate = await hashPassword(password, salt);
    return { matches: candidate === storedHash, needsRehash: storedHash.startsWith('sha256s$') };
  }
  // Migración compatible para hashes SHA-256 heredados sin sal
  const legacyData = new TextEncoder().encode(password);
  const hashBuffer = await crypto.subtle.digest('SHA-256', legacyData);
  const legacyHex = Array.from(new Uint8Array(hashBuffer)).map(b => b.toString(16).padStart(2, '0')).join('');
  return { matches: storedHash === legacyHex, needsRehash: storedHash === legacyHex };
}

function getStoredUsers(): StoredUserRecord[] {
  try {
    const raw = localStorage.getItem(STORAGE_USERS_KEY);
    if (!raw) return [];
    return JSON.parse(raw) as StoredUserRecord[];
  } catch (e) {
    console.error('Error al leer usuarios de localStorage', e);
    return [];
  }
}

function saveStoredUsers(users: StoredUserRecord[]): void {
  try {
    safeLocalStorageSetItem(STORAGE_USERS_KEY, JSON.stringify(users));
    saveSessionItem(STORAGE_USERS_KEY, users).catch(notifyQuotaExceeded);
  } catch (e) {
    console.error('Error al guardar usuarios en localStorage', e);
  }
}

const inMemorySessionCache = new Map<string, SmartStudySessionState>();
// Conservar como máximo un espejo para evitar volver a analizar las colas de
// repaso en el siguiente guardado. Leer siempre el valor real por si otra pestaña lo cambió.
let lastMirror: { key: string; raw: string; state: SmartStudySessionState } | null = null;

function getSessionProgressRank(s: SmartStudySessionState): number {
  const ansCount = Array.isArray((s as any).answeredQuestionIds) ? (s as any).answeredQuestionIds.length : 0;
  const histCount = Array.isArray(s.history) ? s.history.length : 0;
  return (s.level || 1) * 1000 + (s.levelCorrectCount || 0) * 10 + ansCount + histCount + (s.currentIndex || 0);
}

function getSessionDraftRank(s: SmartStudySessionState): number {
  const qRank = s.currentQuestionId || s.currentQuestion?.id ? 1 : 0;
  const singleRank = s.selectedOption !== null && s.selectedOption !== undefined ? 1 : 0;
  const multiRank = Array.isArray(s.selectedMultiIndices) ? s.selectedMultiIndices.length : 0;
  const matchRank = s.matchingPairsMap && typeof s.matchingPairsMap === 'object' ? Object.keys(s.matchingPairsMap).length : 0;
  const chipRank = Array.isArray(s.placedChips) ? s.placedChips.filter(Boolean).length : 0;
  const shortRank = s.shortAnswerInput && s.shortAnswerInput.trim().length > 0 ? 1 : 0;
  return qRank + singleRank + multiRank + matchRank + chipRank + shortRank;
}

/**
 * Compara dos instantáneas de sesión para determinar si `candidate` debe prevalecer sobre `baseline`.
 * Evita que copias antiguas de IndexedDB o caché en memoria sobreescriban progreso local más reciente.
 */
function isSessionNewerOrBetter(
  candidate: SmartStudySessionState,
  baseline: SmartStudySessionState | null | undefined
): boolean {
  if (candidate === baseline) return false;
  if (!baseline) return true;
  const order = compareSessionTime(candidate, baseline);
  if (order !== 0) return order > 0;

  const candProg = getSessionProgressRank(candidate);
  const baseProg = getSessionProgressRank(baseline);
  if (candProg !== baseProg) return candProg > baseProg;

  const draftDifference = getSessionDraftRank(candidate) - getSessionDraftRank(baseline);
  if (draftDifference !== 0) return draftDifference > 0;

  // Al empatar las versiones, conservar las preguntas completas del mismo historial.
  const entries = candidate.history;
  const previous = baseline.history;
  if (!entries?.length || entries.length !== previous?.length) return false;
  let richer = false;
  for (const [i, item] of entries.entries()) {
    const other = previous[i];
    if (item.id !== other.id || item.questionId !== other.questionId ||
        (other.questionSnapshot && !item.questionSnapshot)) return false;
    if (item.questionSnapshot && !other.questionSnapshot) richer = true;
    for (const field of ['questionText', 'userAnswer', 'correctAnswer', 'explanation'] as const) {
      const text = item[field] || '';
      const compact = other[field] || '';
      if (text === compact) continue;
      if (typeof text !== 'string' || typeof compact !== 'string' || !text.startsWith(compact)) return false;
      richer = true;
    }
  }
  return richer;
}

function readLocalStorageSmartStudySession(key: string): SmartStudySessionState | null {
  if (typeof localStorage === 'undefined' || !key || isCorruptedStorageKey(key)) return null;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    if (lastMirror?.key === key && lastMirror.state === inMemorySessionCache.get(key) && raw === lastMirror.raw) {
      return lastMirror.state;
    }
    return sanitizeSmartStudySession(JSON.parse(raw));
  } catch {
    return null;
  }
}

/**
 * Valida y calibra la sesión de Smart Study para garantizar que siempre refleje el nivel real y exacto.
 * Invariante pedagógico de Smart Study:
 * - Nivel 1: Retención & Fundamentos (hasta 25 aciertos).
 * - Nivel 2: Aplicación y Relaciones (requiere haber alcanzado 25 aciertos en Nivel 1).
 * - Nivel 3: Casos Prácticos y Síntesis (requiere haber alcanzado 25 aciertos en Nivel 1 y 25 aciertos en Nivel 2).
 * Sin subir ni bajar arbitrariamente el nivel real ganado.
 */
export function sanitizeSmartStudySession(session: SmartStudySessionState | null | undefined): SmartStudySessionState | null {
  if (!session || typeof session !== 'object') return null;

  let l1 = typeof session.levelCorrectCounts?.[1] === 'number' ? Math.max(0, session.levelCorrectCounts[1]) : 0;
  let l2 = typeof session.levelCorrectCounts?.[2] === 'number' ? Math.max(0, session.levelCorrectCounts[2]) : 0;
  let l3 = typeof session.levelCorrectCounts?.[3] === 'number' ? Math.max(0, session.levelCorrectCounts[3]) : 0;

  // Si no venía levelCorrectCounts detallado pero sí levelCorrectCount
  if (!session.levelCorrectCounts && typeof session.levelCorrectCount === 'number') {
    if (session.level === 1) l1 = session.levelCorrectCount;
    else if (session.level === 2) { l1 = 25; l2 = session.levelCorrectCount; }
    else if (session.level === 3) { l1 = 25; l2 = 25; l3 = session.levelCorrectCount; }
  }

  const rawCorrect = l1 + l2 + l3;
  const history = (Array.isArray(session.history) ? session.history : [])
    .filter(item => item && typeof item === 'object')
    .map(item => {
      const actionType = attemptAction(item);
      return actionType === 'answer'
        ? { ...item, actionType }
        : { ...item, actionType, isCorrect: false, score: 0 };
    });
  const studyTotals = readStudyTotals({ ...session, history });
  const answeredTotal = studyTotals.partial
    ? Math.max(session.questionsAnsweredTotal || 0, studyTotals.answered)
    : studyTotals.answered;
  const answeredQuestionIds = Array.isArray(session.answeredQuestionIds)
    ? session.answeredQuestionIds
    : Array.from(new Set<string>(history.filter(h => h.actionType !== 'skip' &&
      (!session.resetAt || (h.timestampEpoch || 0) > session.resetAt)).map(h => h.questionId).filter(Boolean)));

  if (answeredTotal === 0 && rawCorrect === 0) {
    return {
      ...session,
      history,
      studyTotals,
      answeredQuestionIds,
      level: 1,
      levelCorrectCount: 0,
      levelCorrectCounts: { 1: 0, 2: 0, 3: 0 },
      questionsAnsweredTotal: 0,
    };
  }

  // Nivel 4+ (Dominio continuo estilo Thea Uncapped): conservar contadores por nivel >= 4 cuando L1, L2 y L3 ya están en 25
  const countsMap: Record<number, number> = {
    1: Math.min(25, Math.max(0, l1)),
    2: Math.min(25, Math.max(0, l2)),
    3: Math.min(25, Math.max(0, l3)),
  };

  let realLevel: number = 1;
  let extraSum = 0;
  if (l1 >= 25) {
    l1 = 25;
    countsMap[1] = 25;
    if (l2 >= 25) {
      l2 = 25;
      countsMap[2] = 25;
      if (l3 >= 25 && (session.level || 1) >= 4) {
        l3 = 25;
        countsMap[3] = 25;
        realLevel = 4;
        const maxStoredLvl = Math.max(4, session.level || 4);
        for (let lv = 4; lv <= maxStoredLvl; lv++) {
          const val = typeof session.levelCorrectCounts?.[lv] === 'number'
            ? Math.min(25, Math.max(0, session.levelCorrectCounts[lv]))
            : (lv === (session.level || 4) ? Math.min(25, Math.max(0, session.levelCorrectCount || 0)) : 25);
          countsMap[lv] = val;
          extraSum += val;
          if (val >= 25 && lv < maxStoredLvl) {
            realLevel = lv + 1;
          } else {
            realLevel = lv;
            break;
          }
        }
      } else {
        realLevel = 3;
      }
    } else {
      realLevel = 2;
      l3 = 0;
      countsMap[3] = 0;
    }
  } else {
    realLevel = 1;
    l2 = 0;
    l3 = 0;
    countsMap[2] = 0;
    countsMap[3] = 0;
  }

  const currentCount = countsMap[realLevel] ?? 0;

  return {
    ...session,
    level: realLevel,
    levelCorrectCount: Math.min(25, Math.max(0, currentCount)),
    levelCorrectCounts: countsMap,
    questionsAnsweredTotal: Math.max(answeredTotal, l1 + l2 + l3 + extraSum),
    history,
    studyTotals,
    answeredQuestionIds,
  };
}

function normalizeOrderedIds(ids: unknown): string {
  return Array.isArray(ids) ? ids.filter(Boolean).join(',') : '';
}

function normalizeMultiIndicesSig(indices: unknown): string {
  return Array.isArray(indices)
    ? [...indices].filter(n => typeof n === 'number' && !isNaN(n)).sort((a, b) => a - b).join(',')
    : '';
}

function normalizeMatchingMapSig(map: unknown): string {
  if (!map || typeof map !== 'object' || Array.isArray(map)) return '';
  return Object.keys(map as Record<string, unknown>)
    .sort()
    .map(k => `${k}=>${String((map as Record<string, unknown>)[k] ?? '')}`)
    .join('|');
}

function normalizePlacedChipsSig(chips: unknown): string {
  return Array.isArray(chips) ? chips.map(c => (c == null ? '' : String(c))).join('\x1f') : '';
}

function areSmartStudySessionsEquivalent(
  a: SmartStudySessionState | null | undefined,
  b: SmartStudySessionState | null | undefined
): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  const qIdA = a.currentQuestionId || a.currentQuestion?.id || '';
  const qIdB = b.currentQuestionId || b.currentQuestion?.id || '';
  if (
    a.level !== b.level ||
    a.activePracticeLevel !== b.activePracticeLevel ||
    a.levelCorrectCount !== b.levelCorrectCount ||
    a.currentIndex !== b.currentIndex ||
    qIdA !== qIdB ||
    Boolean(a.isAnswered) !== Boolean(b.isAnswered) ||
    (a.isCurrentCorrect ?? null) !== (b.isCurrentCorrect ?? null) ||
    (a.selectedOption ?? null) !== (b.selectedOption ?? null) ||
    normalizeMultiIndicesSig(a.selectedMultiIndices) !== normalizeMultiIndicesSig(b.selectedMultiIndices) ||
    normalizeMatchingMapSig(a.matchingPairsMap) !== normalizeMatchingMapSig(b.matchingPairsMap) ||
    Boolean(a.matchingChecked) !== Boolean(b.matchingChecked) ||
    normalizePlacedChipsSig(a.placedChips) !== normalizePlacedChipsSig(b.placedChips) ||
    Boolean(a.dragDropChecked) !== Boolean(b.dragDropChecked) ||
    (a.shortAnswerInput || '') !== (b.shortAnswerInput || '') ||
    (a.activeTab || 'practice') !== (b.activeTab || 'practice') ||
    ((a as any).shuffleSeed || 1) !== ((b as any).shuffleSeed || 1) ||
    Boolean(a.isReinforcementMode) !== Boolean(b.isReinforcementMode) ||
    (a.questionsAnsweredTotal || 0) !== (b.questionsAnsweredTotal || 0) ||
    (a.totalErrorsReinforced || 0) !== (b.totalErrorsReinforced || 0) ||
    (a.resetAt || 0) !== (b.resetAt || 0)
  ) {
    return false;
  }
  const countsA = a.levelCorrectCounts || { 1: 0, 2: 0, 3: 0 };
  const countsB = b.levelCorrectCounts || { 1: 0, 2: 0, 3: 0 };
  if (
    (countsA[1] || 0) !== (countsB[1] || 0) ||
    (countsA[2] || 0) !== (countsB[2] || 0) ||
    (countsA[3] || 0) !== (countsB[3] || 0)
  ) {
    return false;
  }
  const errA = Array.isArray(a.errorQueue) ? a.errorQueue.map(q => q?.id || '').join(',') : '';
  const errB = Array.isArray(b.errorQueue) ? b.errorQueue.map(q => q?.id || '').join(',') : '';
  if (errA !== errB) return false;

  if (
    normalizeOrderedIds((a as any).answeredQuestionIds) !== normalizeOrderedIds((b as any).answeredQuestionIds) ||
    normalizeOrderedIds(a.revealedQuestionIds) !== normalizeOrderedIds(b.revealedQuestionIds)
  ) {
    return false;
  }

  const histA = Array.isArray(a.history) ? a.history : [];
  const histB = Array.isArray(b.history) ? b.history : [];
  if (histA.length !== histB.length) return false;
  if (histA.some((item, index) => item.id !== histB[index].id ||
    item.selfAssessed !== histB[index].selfAssessed || item.actionType !== histB[index].actionType)) return false;
  if (JSON.stringify(a.studyTotals) !== JSON.stringify(b.studyTotals)) return false;

  return true;
}

export const authService = {
  /**
   * Obtiene el usuario actual logueado o null si está en modo invitado.
   * Cuenta con respaldo síncrono mediante cookie de 365 días en caso de purga de localStorage.
   */
  getCurrentUser(): User | null {
    try {
      let currentId = localStorage.getItem(STORAGE_CURRENT_SESSION_KEY);
      if (!currentId) {
        currentId = getSessionCookie(STORAGE_CURRENT_SESSION_KEY);
        if (currentId) {
          safeLocalStorageSetItem(STORAGE_CURRENT_SESSION_KEY, currentId);
        }
      }
      if (!currentId) return null;
      const users = getStoredUsers();
      const user = users.find(u => u.id === currentId);
      if (user) {
        const { passwordHash: _, ...safeUser } = user;
        return safeUser;
      }

      // Fallback sincrono inmediato en 0ms si la coleccion de usuarios esta hidratando desde IndexedDB
      try {
        const rawProf = localStorage.getItem('thea_gdrive_profile');
        if (rawProf) {
          const prof = JSON.parse(rawProf);
          return {
            id: currentId,
            username: prof.email ? prof.email.split('@')[0] : currentId,
            displayName: prof.name || prof.email || 'Usuario',
            createdAt: new Date().toISOString(),
          };
        }
      } catch {}

      return {
        id: currentId,
        username: currentId,
        displayName: 'Usuario',
        createdAt: new Date().toISOString(),
      };
    } catch (e) {
      console.error(e);
      return null;
    }
  },

  /**
   * Restaura la sesión persistente desde IndexedDB si tanto LocalStorage como Cookies fueron limpiados.
   */
  async restorePersistentSession(): Promise<User | null> {
    try {
      const syncUser = this.getCurrentUser();
      if (syncUser) {
        persistSessionRecord(syncUser.id);
        return syncUser;
      }

      const [storedId, storedUsers] = await Promise.all([
        getSessionItem<string>(STORAGE_CURRENT_SESSION_KEY),
        getSessionItem<StoredUserRecord[]>(STORAGE_USERS_KEY),
      ]);

      if (storedUsers && Array.isArray(storedUsers) && storedUsers.length > 0) {
        const localUsers = getStoredUsers();
        if (localUsers.length === 0) {
          saveStoredUsers(storedUsers);
        }
      }

      if (storedId) {
        persistSessionRecord(storedId);
        const users = getStoredUsers();
        const user = users.find(u => u.id === storedId);
        if (user) {
          const { passwordHash: _, ...safeUser } = user;
          return safeUser;
        }
      }
      return null;
    } catch (e) {
      console.warn('[authService] Error al restaurar sesión persistente desde IndexedDB:', e);
      return null;
    }
  },

  /**
   * Registra un nuevo usuario con contraseña cifrada y kits independientes.
   */
  async register(username: string, password: string, displayName?: string): Promise<{ success: boolean; user?: User; error?: string }> {
    const cleanUsername = username.trim().toLowerCase();
    if (cleanUsername.length < 3) {
      return { success: false, error: 'El nombre de usuario debe tener al menos 3 caracteres.' };
    }
    if (!/^[a-zA-Z0-9_-]+$/.test(cleanUsername)) {
      return { success: false, error: 'El usuario solo puede contener letras, números, guiones y guiones bajos.' };
    }
    if (password.length < 4) {
      return { success: false, error: 'La contraseña debe tener al menos 4 caracteres.' };
    }

    const users = getStoredUsers();
    if (users.some(u => u.username.toLowerCase() === cleanUsername)) {
      return { success: false, error: 'Este nombre de usuario ya está registrado. Por favor elige otro o inicia sesión.' };
    }

    const pwdHash = await hashPassword(password);
    const newUser: StoredUserRecord = {
      id: `usr_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      username: cleanUsername,
      displayName: (displayName && displayName.trim()) || username.trim(),
      createdAt: new Date().toISOString(),
      passwordHash: pwdHash,
    };

    users.push(newUser);
    saveStoredUsers(users);

    // Inicializar kits limpios de fábrica para este nuevo usuario
    kitRepositoryService.resetToDefaultKits(newUser.id);

    // Iniciar sesión persistente extendida (LocalStorage + Cookie 1 año + IndexedDB)
    persistSessionRecord(newUser.id);
    this.clearGuestData();

    const { passwordHash: _, ...safeUser } = newUser;
    return { success: true, user: safeUser };
  },

  /**
   * Inicia sesión verificando credenciales.
   */
  async login(username: string, password: string): Promise<{ success: boolean; user?: User; error?: string }> {
    const cleanUsername = username.trim().toLowerCase();
    const users = getStoredUsers();
    const user = users.find(u => u.username.toLowerCase() === cleanUsername);

    if (!user) {
      return { success: false, error: 'No existe una cuenta registrada con este usuario.' };
    }

    const verification = await verifyPasswordHash(password, user.passwordHash);
    if (!verification.matches) {
      return { success: false, error: 'Contraseña incorrecta. Por favor verifica tus datos.' };
    }
    if (verification.needsRehash) {
      user.passwordHash = await hashPassword(password);
      saveStoredUsers(users);
    }

    // Iniciar sesión persistente extendida (LocalStorage + Cookie 1 año + IndexedDB)
    persistSessionRecord(user.id);
    this.clearGuestData();
    const { passwordHash: _, ...safeUser } = user;
    return { success: true, user: safeUser };
  },

  /**
   * Inicia o registra una sesión utilizando una cuenta de Google verificada.
   */
  async loginWithGoogle(profile: { id: string; email: string; name: string; avatarUrl?: string }): Promise<{ success: boolean; user?: User; error?: string }> {
    try {
      const users = getStoredUsers();
      let existing = users.find(u => (u.googleId && u.googleId === profile.id) || (u.email && u.email.toLowerCase() === profile.email.toLowerCase()));

      if (!existing) {
        // Crear nuevo usuario vinculado con Google
        const generatedUsername = profile.email.split('@')[0].toLowerCase().replace(/[^a-z0-9_-]/g, '_');
        const newUser: StoredUserRecord = {
          id: `usr_g_${profile.id}`,
          username: generatedUsername,
          displayName: (profile.name && profile.name.trim()) || generatedUsername,
          email: profile.email,
          googleId: profile.id,
          avatarUrl: profile.avatarUrl,
          createdAt: new Date().toISOString(),
          passwordHash: '',
        };
        users.push(newUser);
        saveStoredUsers(users);

        // Inicializar kits limpios para este usuario de Google si no existen
        const key = `thea_user_kits_${newUser.id}`;
        if (!localStorage.getItem(key)) {
          kitRepositoryService.resetToDefaultKits(newUser.id);
        }
        existing = newUser;
      } else {
        // Actualizar datos de perfil si cambiaron
        if (profile.name) existing.displayName = profile.name;
        if (profile.avatarUrl) existing.avatarUrl = profile.avatarUrl;
        if (!existing.googleId) existing.googleId = profile.id;
        if (!existing.email) existing.email = profile.email;
        saveStoredUsers(users);
      }

      // Iniciar sesión persistente extendida (LocalStorage + Cookie 1 año + IndexedDB)
      persistSessionRecord(existing.id);
      this.clearGuestData();
      const { passwordHash: _, ...safeUser } = existing;
      return { success: true, user: safeUser };
    } catch (e: any) {
      console.error('Error al iniciar sesión con Google:', e);
      return { success: false, error: e?.message || 'Error al autenticar con Google' };
    }
  },

  /**
   * Cierra la sesión activa regresando al modo invitado.
   */
  logout(): void {
    lastMirror = null;
    clearPersistedSessionRecord();
  },

  /**
   * Obtiene la lista interna de usuarios para sincronización en la nube.
   */
  getRawStoredUsers(): StoredUserRecord[] {
    return getStoredUsers();
  },

  // La copia de perfil contiene solo campos públicos escalares. Las preferencias
  // de IA y podcast tienen sus propios archivos y no se copian entre perfiles.
  getDriveProfiles(userId: string): User[] {
    const active = this.getCurrentUser();
    if (active && active.id !== userId) return [];
    const profile = getStoredUsers().find(user => user.id === userId);
    if (!profile) return [];
    return [{
      id: userId,
      username: typeof profile.username === 'string' ? profile.username : '',
      displayName: typeof profile.displayName === 'string' ? profile.displayName : '',
      createdAt: typeof profile.createdAt === 'string' ? profile.createdAt : '',
      ...(typeof profile.avatarUrl === 'string' ? { avatarUrl: profile.avatarUrl } : {}),
    }];
  },

  /**
   * Actualiza la lista interna de usuarios desde la nube.
   */
  setRawStoredUsers(users: StoredUserRecord[]): void {
    saveStoredUsers(users);
  },

  /** Carga los kits asociados al usuario o a la sesion de invitado de manera sincrona. */
  getUserKits(userId: string | null): StudyKit[] {
    return kitRepositoryService.getUserKits(userId);
  },

  /** Restaura los kits asincronamente desde IndexedDB con tolerancia a fallos. */
  async restoreUserKitsAsync(userId: string | null): Promise<StudyKit[]> {
    return kitRepositoryService.restoreUserKitsAsync(userId);
  },

  /** Hidrata un único kit completo desde IndexedDB (para abrir o compartir un kit inactivo aligerado en RAM). */
  async getFullKitAsync(userId: string | null, kitId: string): Promise<StudyKit | null> {
    return kitRepositoryService.getFullKitAsync(userId, kitId);
  },

  /** Carga todos los kits completos para sincronización con Google Drive sin truncar campos aligerados en RAM. */
  async getFullKitsForSyncAsync(userId: string | null, inMemoryKits?: StudyKit[]): Promise<StudyKit[]> {
    return kitRepositoryService.getFullKitsForSyncAsync(userId, inMemoryKits);
  },

  /** Escribe el indice ligero en LocalStorage para garantizar disponibilidad inmediata tras reinicio. */
  writeIndexToLocalStorage(userId: string | null, kits: StudyKit[], pendingDriveSync = true): void {
    kitRepositoryService.writeIndexToLocalStorage(userId, kits, pendingDriveSync);
  },

  /** Actualiza el indicador de sincronizacion en el indice de kits cuando la subida a Drive culmina. */
  markKitsSyncedWithDrive(userId: string | null, kitIds: string[]): void {
    kitRepositoryService.markKitsSyncedWithDrive(userId, kitIds);
  },

  /** Vuelca de manera sincrona el estado de kits antes del cierre de pestana. */
  flushKitsSync(userId: string | null, kits: StudyKit[]): void {
    kitRepositoryService.flushKitsSync(userId, kits);
  },

  /** Guarda los kits para el usuario actual o invitado de forma asincrona asegurando confirmacion en IndexedDB. */
  async saveUserKitsAsync(userId: string | null, kits: StudyKit[], skipSyncLocal = false): Promise<void> {
    return kitRepositoryService.saveUserKitsAsync(userId, kits, skipSyncLocal);
  },

  /** Restablece los kits de estudio iniciales de fabrica para el usuario actual o invitado. */
  resetToDefaultKits(userId: string | null): StudyKit[] {
    return kitRepositoryService.resetToDefaultKits(userId);
  },

  /** Guarda los kits para el usuario actual o invitado delegando al repositorio. */
  saveUserKits(userId: string | null, kits: StudyKit[]): void {
    kitRepositoryService.saveUserKits(userId, kits);
  },


  /**
   * Obtiene la sesión de Smart Study guardada (memoria total en tiempo real).
   * Cuenta con respaldo inmediato en caché de memoria y fallback transparente a sesión de invitado.
   */
  getSmartStudySession(userId: string | null, rawKitId: string): SmartStudySessionState | null {
    try {
      const kitId = extractCleanKitId(rawKitId);
      if (!kitId) return null;
      const userKey = `thea_ss_mem_${userId || 'guest'}_${kitId}`;

      const cachedUser = inMemorySessionCache.get(userKey) || null;
      const lsUser = readLocalStorageSmartStudySession(userKey);
      let best: SmartStudySessionState | null = cachedUser;
      if (lsUser && isSessionNewerOrBetter(lsUser, best)) {
        inMemorySessionCache.set(userKey, lsUser);
        best = lsUser;
      }

      if (!best && userId && userId !== 'guest') {
        const guestKey = `thea_ss_mem_guest_${kitId}`;
        const cachedGuest = inMemorySessionCache.get(guestKey) || null;
        const lsGuest = readLocalStorageSmartStudySession(guestKey);
        let guestBest = cachedGuest;
        if (lsGuest && isSessionNewerOrBetter(lsGuest, guestBest)) {
          inMemorySessionCache.set(guestKey, lsGuest);
          guestBest = lsGuest;
        }
        best = guestBest;
      }

      if (!best) return null;
      const sanitized = sanitizeSmartStudySession(best);
      if (sanitized) {
        inMemorySessionCache.set(userKey, sanitized);
      }
      return sanitized;
    } catch (e) {
      console.error('Error al leer memoria de Smart Study', e);
      return null;
    }
  },

  /**
   * Restaura la sesión de Smart Study de forma asíncrona desde IndexedDB
   * si por alguna razón no se encontraba en memoria o LocalStorage.
   */
  async restoreSmartStudySessionAsync(userId: string | null, rawKitId: string): Promise<SmartStudySessionState | null> {
    try {
      const kitId = extractCleanKitId(rawKitId);
      if (!kitId) return null;
      const userKey = `thea_ss_mem_${userId || 'guest'}_${kitId}`;
      let idbVal = await getSessionItem<SmartStudySessionState>(userKey);
      const foundAtUserKey = Boolean(idbVal);
      if (!idbVal && userId && userId !== 'guest') {
        idbVal = await getSessionItem<SmartStudySessionState>(`thea_ss_mem_guest_${kitId}`);
      }
      // Puede haber llegado un reinicio mientras se abría IndexedDB.
      const syncSession = this.getSmartStudySession(userId, rawKitId);
      if (idbVal) {
        const sanitized = sanitizeSmartStudySession(idbVal);
        if (sanitized && isSessionNewerOrBetter(sanitized, syncSession)) {
          if (foundAtUserKey && syncSession && compareSessionTime(sanitized, syncSession) === 0) {
            inMemorySessionCache.set(userKey, sanitized);
          } else {
            this.saveSmartStudySession(userId, kitId, sanitized, { source: 'idb_restore', alreadyStored: foundAtUserKey });
          }
          return sanitized;
        }
      }
      return syncSession || null;
    } catch {
      return this.getSmartStudySession(userId, rawKitId);
    }
  },

  /**
   * Restaura todas las sesiones de Smart Study y progresos de Flashcards desde IndexedDB
   * consultando únicamente los prefijos de sesión con IDBKeyRange (sin clonar los registros pesados de kits).
   */
  async restoreAllSessionsFromIndexedDB(): Promise<number> {
    try {
      const [ssMap, fcMap] = await Promise.all([
        getSessionItemsByPrefix<any>('thea_ss_mem_'),
        getSessionItemsByPrefix<any>('thea_fc_mem_'),
      ]);
      const items: { key: string; value: any }[] = [];
      for (const [suffix, value] of Object.entries(ssMap)) {
        items.push({ key: `thea_ss_mem_${suffix}`, value });
      }
      for (const [suffix, value] of Object.entries(fcMap)) {
        items.push({ key: `thea_fc_mem_${suffix}`, value });
      }
      if (items.length === 0) return 0;

      let restoredCount = 0;
      for (const item of items) {
        if (!item || !item.key || !item.value) continue;

        // Purgar cualquier clave corrupta residual en IndexedDB sin restaurarla jamás
        if (isCorruptedStorageKey(item.key)) {
          removeSessionItem(item.key).catch(() => {});
          continue;
        }

        if (item.key.startsWith('thea_ss_mem_')) {
          const rawVal = typeof item.value === 'string' ? JSON.parse(item.value) : item.value;
          const sanitized = sanitizeSmartStudySession(rawVal);
          if (sanitized) {
            const existingMem = inMemorySessionCache.get(item.key) || null;
            const existingLs = readLocalStorageSmartStudySession(item.key);
            const currentBest = (existingLs && isSessionNewerOrBetter(existingLs, existingMem))
              ? existingLs
              : (existingMem || existingLs);

            if (currentBest && !isSessionNewerOrBetter(sanitized, currentBest)) {
              inMemorySessionCache.set(item.key, currentBest);
              if (isSessionNewerOrBetter(currentBest, sanitized)) {
                saveSessionItem(item.key, currentBest).catch(notifyQuotaExceeded);
              }
            } else {
              inMemorySessionCache.set(item.key, sanitized);
              const activeKitId = typeof localStorage !== 'undefined'
                ? (localStorage.getItem('thea_current_kit_id') || localStorage.getItem('thea_currentkit_id') || '')
                : '';
              const isActive = Boolean(activeKitId && item.key.endsWith(`_${activeKitId}`));
              if (isActive && typeof localStorage !== 'undefined' && !localStorage.getItem(item.key)) {
                const cleanCurrentQ = sanitized.currentQuestion ? {
                  ...sanitized.currentQuestion,
                  sourceAsset: sanitized.currentQuestion.sourceAsset ? {
                    id: sanitized.currentQuestion.sourceAsset.id,
                    type: sanitized.currentQuestion.sourceAsset.type,
                    caption: sanitized.currentQuestion.sourceAsset.caption,
                    pageOrSlide: sanitized.currentQuestion.sourceAsset.pageOrSlide,
                    contextNearby: sanitized.currentQuestion.sourceAsset.contextNearby,
                  } : undefined
                } : undefined;
                const compact = {
                  ...sanitized,
                  currentQuestion: cleanCurrentQ,
                  history: Array.isArray(sanitized.history) ? sanitized.history.slice(0, 15) : [],
                };
                writeLocalStorageMirror(item.key, JSON.stringify(compact));
              }
              restoredCount++;
            }
          }
        } else if (item.key.startsWith('thea_fc_mem_')) {
          const activeKitId = typeof localStorage !== 'undefined'
            ? (localStorage.getItem('thea_current_kit_id') || localStorage.getItem('thea_currentkit_id') || '')
            : '';
          const isActive = Boolean(activeKitId && item.key.endsWith(`_${activeKitId}`));
          if (isActive && typeof localStorage !== 'undefined' && !localStorage.getItem(item.key)) {
            const valStr = typeof item.value === 'string' ? item.value : JSON.stringify(item.value);
            writeLocalStorageMirror(item.key, valStr);
          }
          restoredCount++;
        }
      }

      if (restoredCount > 0 && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('thea_progress_synced', { detail: { restoredCount } }));
      }

      return restoredCount;
    } catch {
      return 0;
    }
  },

  /**
   * Guarda el instante exacto de la sesión de Smart Study en LocalStorage e IndexedDB,
   * emitiendo un evento en vivo para que HomeView y Google Drive sincronicen cuando corresponde.
   */
  saveSmartStudySession(
    userId: string | null,
    rawKitId: string,
    state: SmartStudySessionState,
    options?: { source?: 'local' | 'remote_sync' | 'idb_restore' | 'initial_pin'; alreadyStored?: boolean }
  ): void {
    const source = options?.source || 'local';
    try {
      const kitId = extractCleanKitId(rawKitId);
      if (!kitId) return;
      const sanitized = sanitizeSmartStudySession(state) || state;
      const key = `thea_ss_mem_${userId || 'guest'}_${kitId}`;
      
      if (source === 'local' || source === 'initial_pin') {
        const latest = this.getSmartStudySession(userId, kitId);
        if ((latest?.resetAt || 0) > (sanitized.resetAt || 0)) {
          this.mergeSmartStudySession(userId, kitId, sanitized, { source: 'local' });
          return;
        }
      }
      inMemorySessionCache.set(key, sanitized);

      // Omitir los datos binarios de la pregunta activa en el espejo de localStorage.
      const cleanCurrentQ = sanitized.currentQuestion ? {
        ...sanitized.currentQuestion,
        sourceAsset: sanitized.currentQuestion.sourceAsset ? {
          id: sanitized.currentQuestion.sourceAsset.id,
          type: sanitized.currentQuestion.sourceAsset.type,
          caption: sanitized.currentQuestion.sourceAsset.caption,
          pageOrSlide: sanitized.currentQuestion.sourceAsset.pageOrSlide,
          contextNearby: sanitized.currentQuestion.sourceAsset.contextNearby,
        } : undefined
      } : undefined;

      const compactSession = {
        ...sanitized,
        currentQuestion: cleanCurrentQ,
        answeredQuestionIds: Array.isArray((sanitized as any).answeredQuestionIds)
          ? sanitized.answeredQuestionIds
          : Array.from(new Set((sanitized.history || []).map((h: any) => h.questionId).filter(Boolean))),
        history: Array.isArray(sanitized.history) ? sanitized.history.slice(0, 15).map(h => ({
          id: h.id,
          questionId: h.questionId,
          questionText: (h.questionText || '').slice(0, 120),
          userAnswer: (h.userAnswer || '').slice(0, 80),
          correctAnswer: (h.correctAnswer || '').slice(0, 80),
          explanation: (h.explanation || '').slice(0, 120),
          topic: h.topic,
          difficulty: h.difficulty,
          type: h.type,
          isCorrect: h.isCorrect,
          actionType: h.actionType,
          status: h.status,
          score: h.score,
          selfAssessed: h.selfAssessed,
          timestamp: h.timestamp,
          timestampEpoch: h.timestampEpoch,
          attemptNumber: h.attemptNumber,
          level: h.level,
        })) : [],
      };
      const raw = JSON.stringify(compactSession);
      writeLocalStorageMirror(key, raw);
      lastMirror = raw.length <= 512 * 1024 ? { key, raw, state: sanitized } : null;
      
      if (source !== 'idb_restore' || !options?.alreadyStored) {
        saveSessionItem(key, sanitized).catch(notifyQuotaExceeded);
      }

      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('thea_session_saved', {
          detail: { userId, kitId, state: sanitized, source }
        }));
        window.dispatchEvent(new CustomEvent('thea_progress_synced', {
          detail: { userId, kitId, state: sanitized, source }
        }));
      }
    } catch (e) {
      console.error('Error al guardar memoria de Smart Study', e);
    }
  },

  /**
   * Obtiene un mapa de todas las sesiones de Smart Study para un usuario dado.
   */
  getAllSmartStudySessions(userId: string | null): Record<string, SmartStudySessionState> {
    const result: Record<string, SmartStudySessionState> = {};
    const targetUserId = userId || 'guest';
    const prefix = `thea_ss_mem_${targetUserId}_`;

    // 1. Incorporar lo presente en inMemorySessionCache ignorando claves corruptas o anidadas
    for (const [k, session] of inMemorySessionCache.entries()) {
      if (k.startsWith(prefix) && !isCorruptedStorageKey(k) && session) {
        const rawKitId = k.substring(prefix.length);
        const kitId = extractCleanKitId(rawKitId);
        if (kitId && rawKitId === kitId && isSessionNewerOrBetter(session, result[kitId])) {
          result[kitId] = session;
        }
      }
    }

    if (typeof localStorage === 'undefined') return result;

    // 2. Conciliar con LocalStorage preservando siempre la instantánea más reciente
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key) continue;

      if (key.startsWith(prefix) && !isCorruptedStorageKey(key)) {
        const rawKitId = key.substring(prefix.length);
        const kitId = extractCleanKitId(rawKitId);
        if (!kitId || rawKitId !== kitId) continue;
        const sanitized = readLocalStorageSmartStudySession(key);
        if (sanitized && isSessionNewerOrBetter(sanitized, result[kitId])) {
          result[kitId] = sanitized;
          inMemorySessionCache.set(key, sanitized);
        }
      }
    }
    return result;
  },

  /**
   * Obtiene TODAS las sesiones de Smart Study combinando RAM, LocalStorage e IndexedDB,
   * evitando perder avance de kits inactivos y protegiendo la sesión más reciente contra copias obsoletas.
   */
  async getAllSmartStudySessionsAsync(userId: string | null): Promise<Record<string, SmartStudySessionState>> {
    const result = this.getAllSmartStudySessions(userId);
    const targetUserId = userId || 'guest';
    const prefix = `thea_ss_mem_${targetUserId}_`;
    try {
      const idbMap = await getSessionItemsByPrefix<SmartStudySessionState>(prefix);
      for (const [rawKitId, rawSession] of Object.entries(idbMap)) {
        const fullKey = `${prefix}${rawKitId}`;
        if (isCorruptedStorageKey(fullKey)) {
          removeSessionItem(fullKey).catch(() => {});
          continue;
        }
        const kitId = extractCleanKitId(rawKitId);
        if (!kitId || rawKitId !== kitId || !rawSession) continue;
        const sanitized = sanitizeSmartStudySession(rawSession);
        if (!sanitized) continue;

        const canonicalKey = `${prefix}${kitId}`;
        const existing = result[kitId] || inMemorySessionCache.get(canonicalKey) || readLocalStorageSmartStudySession(canonicalKey);
        if (!existing || isSessionNewerOrBetter(sanitized, existing)) {
          inMemorySessionCache.set(canonicalKey, sanitized);
          result[kitId] = sanitized;
        }
      }
    } catch {}
    return result;
  },

  /**
   * Obtiene todos los conjuntos de preguntas reveladas del usuario.
   */
  getAllRevealedQuestionIds(userId: string | null): Record<string, string[]> {
    const result: Record<string, string[]> = {};
    if (typeof localStorage === 'undefined') return result;

    const prefix = `thea_revealed_q_${userId || 'guest'}_`;
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith(prefix) && !isCorruptedStorageKey(key)) {
        const rawKitId = key.substring(prefix.length);
        const kitId = extractCleanKitId(rawKitId);
        if (!kitId) continue;
        try {
          const raw = localStorage.getItem(key);
          if (raw) {
            result[kitId] = JSON.parse(raw);
          }
        } catch {}
      }
    }
    return result;
  },

  /**
   * Obtiene todas las preguntas reveladas combinando LocalStorage e IndexedDB.
   */
  async getAllRevealedQuestionIdsAsync(userId: string | null): Promise<Record<string, string[]>> {
    const result = this.getAllRevealedQuestionIds(userId);
    const prefix = `thea_revealed_q_${userId || 'guest'}_`;
    try {
      const idbMap = await getSessionItemsByPrefix<string[]>(prefix);
      for (const [rawKitId, arr] of Object.entries(idbMap)) {
        const kitId = extractCleanKitId(rawKitId);
        if (!kitId || !Array.isArray(arr)) continue;
        result[kitId] = Array.from(new Set([...(result[kitId] || []), ...arr]));
      }
    } catch {}
    return result;
  },

  /** Obtiene el progreso de flashcards guardado para el usuario y kit especificos. */
  getFlashcardProgress(userId: string | null, kitId: string): FlashcardProgressState | null {
    return flashcardProgressService.getFlashcardProgress(userId, kitId);
  },

  /** Recupera de forma asincrona el progreso de flashcards desde IndexedDB si LocalStorage fue purgado. */
  async restoreFlashcardProgressAsync(userId: string | null, kitId: string): Promise<FlashcardProgressState | null> {
    return flashcardProgressService.restoreFlashcardProgressAsync(userId, kitId);
  },

  /** Guarda de forma atomica el progreso de flashcards en LocalStorage e IndexedDB en tiempo real. */
  saveFlashcardProgress(userId: string | null, kitId: string, state: FlashcardProgressState): void {
    flashcardProgressService.saveFlashcardProgress(userId, kitId, state);
  },

  /** Obtiene todos los progresos de flashcards guardados para un usuario. */
  getAllFlashcardProgress(userId: string | null): Record<string, FlashcardProgressState> {
    return flashcardProgressService.getAllFlashcardProgress(userId);
  },

  /** Guarda o actualiza un lote completo de progresos de flashcards. */
  saveAllFlashcardProgress(
    userId: string | null,
    progressMap: Record<string, FlashcardProgressState>,
    options?: { source?: 'local' | 'remote_sync' }
  ): boolean {
    return flashcardProgressService.saveAllFlashcardProgress(userId, progressMap, options);
  },

  /** Elimina el progreso de flashcards de un kit. */
  removeFlashcardProgress(userId: string | null, kitId: string): void {
    flashcardProgressService.removeFlashcardProgress(userId, kitId);
  },

  /**
   * Fusiona una sesión entrante (ej. descargada de Google Drive) con la sesión local
   * sincronizando el progreso exacto sin subir ni bajar arbitrariamente el nivel real.
   * Devuelve true solo si hubo cambios reales respecto al estado local previo.
   */
  mergeSmartStudySession(
    userId: string | null,
    kitId: string,
    incomingSession: SmartStudySessionState,
    options?: { source?: 'local' | 'remote_sync' }
  ): boolean {
    const source = options?.source || 'remote_sync';
    if (!incomingSession) return false;
    const sanitizedIncoming = sanitizeSmartStudySession(incomingSession);
    if (!sanitizedIncoming) return false;

    const rawCurrent = this.getSmartStudySession(userId, kitId);
    if (!rawCurrent) {
      this.saveSmartStudySession(userId, kitId, sanitizedIncoming, { source });
      return true;
    }

    const localSession = sanitizeSmartStudySession(rawCurrent) || rawCurrent;
    const localResetAt = localSession.resetAt || 0;
    const incomingResetAt = sanitizedIncoming.resetAt || 0;
    const localLastUpdated = localSession.lastUpdated || 0;
    const incomingLastUpdated = sanitizedIncoming.lastUpdated || 0;

    // resetAt identifica la generación del progreso. Abrir una pestaña antigua
    // actualiza lastUpdated aunque no se conteste nada. Conservar únicamente
    // los intentos nuevos y fechados de una copia anterior al reinicio.
    if (incomingResetAt !== localResetAt) {
      const incomingWins = incomingResetAt > localResetAt;
      const baseline = incomingWins ? sanitizedIncoming : localSession;
      const older = incomingWins ? localSession : sanitizedIncoming;
      const cutoff = Math.max(incomingResetAt, localResetAt);
      const known = new Set(baseline.history.map(h => h.id));
      const after = older.history.filter(h => h.id && !known.has(h.id) && (h.timestampEpoch || 0) > cutoff);
      if (!after.length) {
        if (!incomingWins) return false;
        this.saveSmartStudySession(userId, kitId, baseline, {source});
        return true;
      }
      // La clave por intento impide volver a sumar eventos incluso tras compactar el historial.
      let totals = readStudyTotals(baseline);
      for (const item of after) {
        const key = 'recovered-' + item.id;
        if (!totals.sources?.[key]) totals = recordStudyAttempt(totals, item, key);
      }
      const history = [...baseline.history, ...after]
        .sort((a,b)=>(b.timestampEpoch||0)-(a.timestampEpoch||0)).slice(0,50);
      const recovered = {
        ...baseline, history, studyTotals: totals,
        questionsAnsweredTotal: Math.max(baseline.questionsAnsweredTotal || 0, totals.answered),
        answeredQuestionIds: [...new Set([...(baseline.answeredQuestionIds || []), ...totals.questionIds])],
        lastUpdated: Math.max(localLastUpdated, incomingLastUpdated),
      };
      if (areSmartStudySessionsEquivalent(localSession, recovered)) return false;
      this.saveSmartStudySession(userId, kitId, recovered, {source});
      return true;
    }

    // Fusión por marca temporal: si ambos dispositivos han progresado desde el mismo punto,
    // combinamos historial nuevo y tomamos el avance más reciente o mayor si empatan.
    const incomingClearlyNewer = incomingLastUpdated > localLastUpdated + 2000;
    const localClearlyNewer = localLastUpdated > incomingLastUpdated + 2000;

    const mergedLevelCorrectCounts: Record<number, number> = {};
    const allLevelKeys = new Set<number>([1, 2, 3]);
    for (const k of Object.keys(localSession.levelCorrectCounts || {})) {
      const num = Number(k);
      if (Number.isInteger(num) && num >= 1) allLevelKeys.add(num);
    }
    for (const k of Object.keys(sanitizedIncoming.levelCorrectCounts || {})) {
      const num = Number(k);
      if (Number.isInteger(num) && num >= 1) allLevelKeys.add(num);
    }
    const localRawLevel = Math.max(1, Number(localSession.level || 1));
    const incomingRawLevel = Math.max(1, Number(sanitizedIncoming.level || 1));
    if (localRawLevel >= 1) allLevelKeys.add(localRawLevel);
    if (incomingRawLevel >= 1) allLevelKeys.add(incomingRawLevel);

    for (const lv of Array.from(allLevelKeys).sort((a, b) => a - b)) {
      const lvLocal = localSession.levelCorrectCounts?.[lv] || 0;
      const lvIn = sanitizedIncoming.levelCorrectCounts?.[lv] || 0;
      mergedLevelCorrectCounts[lv] = Math.min(25, Math.max(lvLocal, lvIn));
    }

    const mergedL1 = mergedLevelCorrectCounts[1] || 0;
    const mergedL2 = mergedLevelCorrectCounts[2] || 0;

    let finalLevel = 1;
    if (mergedL1 >= 25) {
      if (mergedL2 >= 25) {
        finalLevel = 3;
        let probeLv = 3;
        while ((mergedLevelCorrectCounts[probeLv] || 0) >= 25 && probeLv < 99) {
          probeLv += 1;
          finalLevel = probeLv;
        }
      } else {
        finalLevel = 2;
      }
    }
    const highestExplicitLevel = Math.max(localRawLevel, incomingRawLevel);
    if (highestExplicitLevel > finalLevel) {
      finalLevel = highestExplicitLevel;
    }
    if (mergedLevelCorrectCounts[finalLevel] === undefined) {
      mergedLevelCorrectCounts[finalLevel] = 0;
    }
    const finalCurrentCount = mergedLevelCorrectCounts[finalLevel] || 0;

    const mergedRevealed = Array.from(new Set([
      ...(localSession.revealedQuestionIds || []),
      ...(sanitizedIncoming.revealedQuestionIds || []),
    ]));

    const getEpoch = (h: any): number => {
      if (typeof h?.timestampEpoch === 'number' && !isNaN(h.timestampEpoch)) return h.timestampEpoch;
      const match = (h?.id || '').match(/^hist-(\d+)/);
      if (match && match[1]) {
        const val = parseInt(match[1], 10);
        if (!isNaN(val)) return val;
      }
      return 0;
    };

    const attempts = new Map<string, any>();
    for (const item of [...localSession.history, ...sanitizedIncoming.history]) {
      const key = item.id || [item.questionId, item.timestampEpoch || item.timestamp, item.attemptNumber].join('_');
      const existing = attempts.get(key);
      if (!existing || item.selfAssessed) attempts.set(key, item);
    }
    const mergedHistory = Array.from(attempts.values());
    const studyTotals = mergeStudyTotals(readStudyTotals(localSession), readStudyTotals(sanitizedIncoming));
    // Ordenar historial por fecha más reciente descendente (última pregunta respondida primero)
    mergedHistory.sort((a, b) => {
      const epA = getEpoch(a);
      const epB = getEpoch(b);
      if (epA !== epB) return epB - epA;
      if (typeof b.attemptNumber === 'number' && typeof a.attemptNumber === 'number') {
        return b.attemptNumber - a.attemptNumber;
      }
      return 0;
    });

    const latestReset = Math.max(localResetAt, incomingResetAt);
    const mergedAnsweredIds = Array.from(new Set([
      ...(localResetAt >= incomingResetAt ? ((localSession as any).answeredQuestionIds || []) : []),
      ...(incomingResetAt >= localResetAt ? ((sanitizedIncoming as any).answeredQuestionIds || []) : []),
      ...mergedHistory.filter(h => h.actionType !== 'skip' && (!latestReset || getEpoch(h) >= latestReset)).map(h => h.questionId).filter(Boolean)
    ]));
    const mergedAnsweredSet = new Set(mergedAnsweredIds);

    // Determinar cuál sesión tenía el contexto activo más reciente para cursor y estado de pregunta actual,
    // protegiendo contra cursores obsoletos o rebotes que apunten a una pregunta ya superada localmente.
    let isIncomingMoreRecent = incomingLastUpdated > localLastUpdated && !localClearlyNewer;
    if (isIncomingMoreRecent && localResetAt === incomingResetAt) {
      const localProgress = getSessionProgressRank(localSession);
      const incomingProgress = getSessionProgressRank(sanitizedIncoming);
      const incomingQId = sanitizedIncoming.currentQuestionId || sanitizedIncoming.currentQuestion?.id;
      const localQId = localSession.currentQuestionId || localSession.currentQuestion?.id;
      const incomingPointsToAlreadyAnswered = Boolean(
        incomingQId &&
        mergedAnsweredSet.has(incomingQId) &&
        !sanitizedIncoming.isAnswered &&
        localQId &&
        !mergedAnsweredSet.has(localQId)
      );
      if (
        incomingPointsToAlreadyAnswered ||
        (!incomingClearlyNewer && localProgress > incomingProgress)
      ) {
        isIncomingMoreRecent = false;
      }
    }

    const activeContext = isIncomingMoreRecent ? sanitizedIncoming : localSession;
    const latestResetAt = latestReset;

    const mergedSession: SmartStudySessionState = {
      ...activeContext,
      level: finalLevel as any,
      levelCorrectCount: finalCurrentCount,
      levelCorrectCounts: mergedLevelCorrectCounts,
      revealedQuestionIds: mergedRevealed,
      answeredQuestionIds: mergedAnsweredIds,
      history: mergedHistory.slice(0, 50),
      questionsAnsweredTotal: Math.max(
        localSession.questionsAnsweredTotal || 0,
        sanitizedIncoming.questionsAnsweredTotal || 0,
        Object.values(mergedLevelCorrectCounts).reduce((acc, v) => acc + (v || 0), 0),
        studyTotals.answered
      ),
      studyTotals,
      lastUpdated: Math.max(localLastUpdated, incomingLastUpdated),
      ...(latestResetAt > 0 ? { resetAt: latestResetAt } : {}),
    };

    if (areSmartStudySessionsEquivalent(localSession, mergedSession)) {
      return false;
    }

    this.saveSmartStudySession(userId, kitId, mergedSession, { source });
    return true;
  },

  /**
   * Guarda y fusiona en lote las sesiones de estudio y preguntas reveladas recibidas desde Google Drive.
   */
  saveAllSmartStudySessions(
    userId: string | null,
    sessions: Record<string, SmartStudySessionState>,
    revealedQuestions?: Record<string, string[]>,
    options?: { source?: 'local' | 'remote_sync' }
  ): boolean {
    if (!sessions || typeof sessions !== 'object') return false;
    const source = options?.source || 'remote_sync';
    let anyChanged = false;

    for (const [rawKitId, session] of Object.entries(sessions)) {
      if (isCorruptedStorageKey(`thea_ss_mem_${userId || 'guest'}_${rawKitId}`)) continue;
      const kitId = extractCleanKitId(rawKitId);
      if (kitId && session && typeof session === 'object') {
        if (this.mergeSmartStudySession(userId, kitId, session, { source })) {
          anyChanged = true;
        }
      }
    }

    if (revealedQuestions && typeof revealedQuestions === 'object') {
      for (const [rawKitId, ids] of Object.entries(revealedQuestions)) {
        const kitId = extractCleanKitId(rawKitId);
        if (kitId && Array.isArray(ids)) {
          const current = this.getRevealedQuestionIds(userId, kitId);
          const union = Array.from(new Set([...current, ...ids]));
          if (union.length > current.length) {
            const key = `thea_revealed_q_${userId || 'guest'}_${kitId}`;
            try {
              writeLocalStorageMirror(key, JSON.stringify(union));
              saveSessionItem(key, union).catch(notifyQuotaExceeded);
              anyChanged = true;
            } catch {}
          }
        }
      }
    }

    if (anyChanged && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('thea_progress_synced', { detail: { userId, source } }));
    }
    return anyChanged;
  },

  /**
   * Borra total e inmediatamente todos los datos temporales del modo invitado
   * (kits, progreso de Smart Study, preguntas reveladas y caché de sesión) tanto de LocalStorage
   * como de IndexedDB al iniciar sesión, evitando cualquier contaminación cruzada con la nube.
   */
  clearGuestData(): void {
    try {
      inMemoryKitsCache.delete('thea_guest_kits');
      localStorage.removeItem('thea_guest_kits');
      localStorage.removeItem('thea_guest_kits_index');
      localStorage.removeItem('thea_study_kits_v2');

      const keysToRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (
          key &&
          (key.startsWith('thea_ss_mem_guest_') ||
           key.startsWith('thea_revealed_q_guest_') ||
           key.startsWith('thea_guest_'))
        ) {
          keysToRemove.push(key);
        }
      }
      for (const k of keysToRemove) {
        if (lastMirror?.key === k) lastMirror = null;
        inMemorySessionCache.delete(k);
        localStorage.removeItem(k);
        removeSessionItem(k).catch(() => {});
      }

      removeSessionItem('thea_guest_kits').catch(() => {});
      removeSessionItem('thea_guest_kits_index').catch(() => {});
      removeSessionItem('thea_study_kits_v2').catch(() => {});
      localStorage.removeItem('thea_custom_materias');
      removeSessionItem('thea_custom_materias').catch(() => {});
    } catch (e) {
      console.warn('[authService] Error al limpiar datos de invitado:', e);
    }
  },

  /**
   * @deprecated Prohibido fusionar datos de invitado con la cuenta de usuario.
   * Ejecuta en su lugar un borrado limpio de datos de invitado.
   */
  migrateGuestProgressToUser(_userId: string): void {
    this.clearGuestData();
  },

  /**
   * Limpia la memoria de un kit si el usuario decide reiniciar su progreso.
   */
  clearSmartStudySession(userId: string | null, rawKitId: string): void {
    try {
      const kitId = extractCleanKitId(rawKitId);
      const key = `thea_ss_mem_${userId || 'guest'}_${kitId}`;
      if (lastMirror?.key === key) lastMirror = null;
      inMemorySessionCache.delete(key);
      localStorage.removeItem(key);
      removeSessionItem(key).catch(() => {});
    } catch (e) {
      console.error(e);
    }
  },

  /**
   * Obtiene los IDs de preguntas que han sido reveladas voluntariamente en el banco de preguntas.
   */
  getRevealedQuestionIds(userId: string | null, kitId: string): string[] {
    try {
      const key = `thea_revealed_q_${userId || 'guest'}_${kitId}`;
      const raw = localStorage.getItem(key);
      const list: string[] = raw ? JSON.parse(raw) : [];

      // Sincronizar también con la memoria de sesión si existiera
      const session = this.getSmartStudySession(userId, kitId);
      if (session?.revealedQuestionIds && Array.isArray(session.revealedQuestionIds)) {
        for (const id of session.revealedQuestionIds) {
          if (!list.includes(id)) list.push(id);
        }
      }
      return list;
    } catch {
      return [];
    }
  },

  /**
   * Registra una pregunta como revelada en el banco para que no sume avance en SmartStudy.
   */
  markQuestionAsRevealed(userId: string | null, kitId: string, questionId: string): void {
    try {
      const current = this.getRevealedQuestionIds(userId, kitId);
      if (!current.includes(questionId)) {
        current.push(questionId);
      }
      const key = `thea_revealed_q_${userId || 'guest'}_${kitId}`;
      writeLocalStorageMirror(key, JSON.stringify(current));
      saveSessionItem(key, current).catch(notifyQuotaExceeded);

      // Actualizar también la sesión activa para consistencia inmediata
      const session = this.getSmartStudySession(userId, kitId);
      if (session) {
        session.revealedQuestionIds = current;
        this.saveSmartStudySession(userId, kitId, session);
      }
    } catch (e) {
      console.error('Error al registrar pregunta revelada', e);
    }
  },

  /**
   * Obtiene la configuración de IA guardada para un usuario específico.
   */
  getUserAISettings(userId: string | null): AISettings | null {
    if (!userId) return null;
    try {
      const key = `thea_user_ai_settings_${userId}`;
      const raw = localStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw);
        const hasKey = Boolean(
          (parsed.apiKey && parsed.apiKey.trim().length > 0) ||
          (parsed.geminiApiKey && parsed.geminiApiKey.trim().length > 0) ||
          (parsed.grokApiKey && parsed.grokApiKey.trim().length > 0) ||
          (parsed.groqApiKey && parsed.groqApiKey.trim().length > 0)
        );
        if (hasKey) return parsed;
      }
      // Buscar también dentro del registro de usuario
      const users = getStoredUsers();
      const user = users.find(u => u.id === userId);
      const userHasKey = Boolean(
        (user?.aiSettings?.apiKey && user.aiSettings.apiKey.trim().length > 0) ||
        (user?.aiSettings?.geminiApiKey && user.aiSettings.geminiApiKey.trim().length > 0) ||
        (user?.aiSettings?.grokApiKey && user.aiSettings.grokApiKey.trim().length > 0) ||
        (user?.aiSettings?.groqApiKey && user.aiSettings.groqApiKey.trim().length > 0)
      );
      if (user?.aiSettings && userHasKey) {
        return user.aiSettings;
      }
      return raw ? JSON.parse(raw) : (user?.aiSettings || null);
    } catch (e) {
      console.error('Error al leer configuración de IA del usuario', e);
      return null;
    }
  },

  /**
   * Guarda la configuración de IA asociada al perfil de un usuario específico.
   */
  saveUserAISettings(userId: string | null, settings: AISettings): void {
    if (!userId) return;
    try {
      const key = `thea_user_ai_settings_${userId}`;
      safeLocalStorageSetItem(key, JSON.stringify(settings));

      // Guardar también dentro del registro de usuario para sincronización con Google Drive
      const users = getStoredUsers();
      const userIndex = users.findIndex(u => u.id === userId);
      if (userIndex >= 0) {
        users[userIndex].aiSettings = settings;
        saveStoredUsers(users);
      }
    } catch (e) {
      console.error('Error al guardar configuración de IA del usuario', e);
    }
  },

  /**
   * Elimina del dispositivo (localStorage e IndexedDB) las API keys vinculadas a un usuario al cerrar sesión,
   * sin afectar las claves guardadas en Google Drive.
   */
  clearUserAISettings(userId: string | null): void {
    if (!userId) return;
    try {
      const key = `thea_user_ai_settings_${userId}`;
      const podcastKey = `thea_user_podcast_settings_${userId}`;
      localStorage.removeItem(key);
      localStorage.removeItem(podcastKey);
      removeSessionItem(key).catch(() => {});
      removeSessionItem(podcastKey).catch(() => {});

      const users = getStoredUsers();
      const userIndex = users.findIndex(u => u.id === userId);
      if (userIndex >= 0 && (users[userIndex].aiSettings || users[userIndex].podcastSettings)) {
        delete users[userIndex].aiSettings;
        delete users[userIndex].podcastSettings;
        saveStoredUsers(users);
      }
    } catch (e) {
      console.error('Error al limpiar configuración de IA del usuario', e);
    }
  },

  /**
   * Obtiene la configuración de Podcast guardada para un usuario específico.
   */
  getUserPodcastSettings(userId: string | null): PodcastSettings | null {
    if (!userId) return null;
    try {
      const key = `thea_user_podcast_settings_${userId}`;
      const raw = localStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw);
        const normalized = normalizePodcastSettings(parsed);
        if ((parsed as { voiceEngine?: string })?.voiceEngine !== 'edge') {
          safeLocalStorageSetItem(key, JSON.stringify(normalized));
        }
        return normalized;
      }
      const users = getStoredUsers();
      const user = users.find(u => u.id === userId);
      if (!user?.podcastSettings) return null;
      const normalized = normalizePodcastSettings(user.podcastSettings);
      if ((user.podcastSettings as { voiceEngine?: string }).voiceEngine !== 'edge') {
        const userIndex = users.findIndex(u => u.id === userId);
        if (userIndex >= 0) {
          users[userIndex].podcastSettings = normalized;
          saveStoredUsers(users);
        }
      }
      return normalized;
    } catch (e) {
      console.error('Error al leer configuración de podcast del usuario', e);
      return null;
    }
  },

  /**
   * Guarda la configuración de Podcast asociada al perfil de un usuario específico.
   */
  saveUserPodcastSettings(userId: string | null, settings: PodcastSettings): void {
    if (!userId) return;
    try {
      const normalized = normalizePodcastSettings(settings);
      const key = `thea_user_podcast_settings_${userId}`;
      safeLocalStorageSetItem(key, JSON.stringify(normalized));

      const users = getStoredUsers();
      const userIndex = users.findIndex(u => u.id === userId);
      if (userIndex >= 0) {
        users[userIndex].podcastSettings = normalized;
        saveStoredUsers(users);
      }
    } catch (e) {
      console.error('Error al guardar configuración de podcast del usuario', e);
    }
  }
};
