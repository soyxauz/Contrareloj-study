import type { StudyKit, DocumentAsset, User, PodcastEpisode, PodcastSettings, SmartStudySessionState, FlashcardProgressState } from '../types';
import { openPodcastArchive, uploadPodcastArchive } from './podcastArchive';
import { authService } from './authService';
import { flashcardProgressService } from './flashcardProgressService';
import {
  getAllStoredAssetKeys,
  getAssetById,
  saveAssetsToIndexedDB,
  prepareKitsForDriveUpload,
  saveSessionItem,
  getSessionItem,
  removeSessionItem,
  isCorruptedKit,
  mergeKitsByUpdatedAt,
  selectMergedPodcast,
  hasPodcastAudio,
  getDeletedKitTombstones,
  restoreDeletedKitTombstonesAsync,
  mergeDeletedKitTombstones,
  isKitDeletedByTombstone,
  RETIRED_TEST_KIT_IDS,
  registerDriveAssetDownloader,
  safeLocalStorageSetItem,
  writeLocalStorageMirror,
  purgeAssetMemoryCache,
  stripAssetDataUrlsFromKit,
  unrecordDeletedKitId
} from './storageService';
import { isSmoothScrollActive } from '../utils/smoothScroll';
import { getAISettings, saveAISettings, resetAISettingsToDefault, GROQ_PRIMARY_MODEL, type AISettings } from './aiSettings';
import { getPodcastSettings, savePodcastSettings } from './geminiAudioService';
import { normalizePodcastSettings } from './podcastSettingsNormalizer';
import {
  getStoredCustomMaterias,
  saveCustomMaterias,
  mergeCustomMaterias,
  getDeletedCustomMaterias,
  saveDeletedCustomMaterias,
  mergeDeletedCustomMaterias,
  type CustomMateria
} from './materiaService';
import { getStoredTheme, getStoredThemeUpdatedAt, setStoredTheme } from './themeService';
import {
  SHARED_KIT_SCHEMA_VERSION,
  MAX_ASSET_ZIP_PART_BYTES,
  buildCleanBaseKitPayload,
  packAssetsIntoZipParts,
  unpackAssetZipParts,
  parseOfflineCrkitFile,
  reconstructBaseKitForRecipient,
  type SharedKitManifestV3,
  type SharePackageStats,
} from '../utils/kitSharePackage';

export type DriveSyncStatus = 'idle' | 'syncing' | 'synced' | 'error' | 'unlinked' | 'needs_client_id' | 'needs_reauth';

export interface DriveSyncState {
  status: DriveSyncStatus;
  lastSyncTime: number | null;
  errorMessage: string | null;
  userEmail: string | null;
  userName: string | null;
  avatarUrl: string | null;
  filesSyncedCount: number;
  hasRefreshToken?: boolean;
  authType?: 'serverless_refresh' | 'client_implicit';
  isServerlessConfigured?: boolean;
}

const STORAGE_CLIENT_ID_KEY = 'thea_gdrive_client_id';
const STORAGE_CLIENT_SECRET_KEY = 'thea_gdrive_client_secret';
const STORAGE_TOKEN_KEY = 'thea_gdrive_token';
const STORAGE_TOKEN_EXP_KEY = 'thea_gdrive_token_exp';
const STORAGE_REFRESH_TOKEN_KEY = 'thea_gdrive_refresh_token';
const STORAGE_HAS_REFRESH_KEY = 'thea_gdrive_has_refresh';
const STORAGE_AUTH_TYPE_KEY = 'thea_gdrive_auth_type';
const STORAGE_PROFILE_KEY = 'thea_gdrive_profile';
const STORAGE_LAST_SYNC_KEY = 'thea_gdrive_last_sync';

const DRIVE_ROOT_FOLDER = 'ContraReloj_CloudData';
const LEGACY_DRIVE_ROOT_FOLDER = 'TheaPlus_CloudData';
const DRIVE_ASSETS_FOLDER = 'assets';

// Listener registry for live UI indicators
type SyncListener = (state: DriveSyncState) => void;
const listeners = new Set<SyncListener>();

let currentState: DriveSyncState = {
  status: 'idle',
  lastSyncTime: null,
  errorMessage: null,
  userEmail: null,
  userName: null,
  avatarUrl: null,
  filesSyncedCount: 0,
  hasRefreshToken: false,
};

// Memoria reactiva en RAM para tokens OAuth (inmune a cuotas y límites de LocalStorage)
let inMemoryAccessToken: string | null = null;
let inMemoryAccessTokenExp: number = 0;
let inMemoryRefreshToken: string | null = null;

let proactiveRefreshTimer: any = null;
type ServerlessStatus = {
  available: boolean;
  hasClientId: boolean;
  hasClientSecret: boolean;
  hasRefreshCookie: boolean;
};
type SilentRefreshOutcome =
  | 'ok'
  | 'transient_error'
  | 'no_refresh_session'
  | 'revoked'
  | 'server_unconfigured';

let cachedServerlessStatus: ServerlessStatus | null = null;
let pendingServerlessStatusPromise: Promise<ServerlessStatus> | null = null;
let pendingSilentRefreshPromise: Promise<string | null> | null = null;
let pendingServerSessionRestorePromise: Promise<User | null> | null = null;
let lastSilentRefreshOutcome: SilentRefreshOutcome = 'ok';
let lastWakeupRefreshCheckTime = 0;
let lastOAuthAttemptTime = 0;
let pendingOAuthPromise: Promise<string> | null = null;

// Initialize cached state from storage
try {
  const lastSync = localStorage.getItem(STORAGE_LAST_SYNC_KEY);
  const rawProfile = localStorage.getItem(STORAGE_PROFILE_KEY);
  const token = localStorage.getItem(STORAGE_TOKEN_KEY);
  const expStr = localStorage.getItem(STORAGE_TOKEN_EXP_KEY);
  const refreshToken = localStorage.getItem(STORAGE_REFRESH_TOKEN_KEY);
  const hasRefreshFlag = localStorage.getItem(STORAGE_HAS_REFRESH_KEY) === '1';
  const authType = localStorage.getItem(STORAGE_AUTH_TYPE_KEY) as 'serverless_refresh' | 'client_implicit' | null;

  if (token) inMemoryAccessToken = token;
  if (expStr) inMemoryAccessTokenExp = parseInt(expStr, 10);
  if (refreshToken) inMemoryRefreshToken = refreshToken;

  if (lastSync) {
    currentState.lastSyncTime = parseInt(lastSync, 10);
  }
  if (rawProfile) {
    const prof = JSON.parse(rawProfile);
    currentState.userEmail = prof.email || null;
    currentState.userName = prof.name || null;
    currentState.avatarUrl = prof.avatarUrl || null;
    const hasRefresh = Boolean(refreshToken || hasRefreshFlag);
    currentState.hasRefreshToken = hasRefresh;
    currentState.authType = hasRefresh ? 'serverless_refresh' : (authType || 'client_implicit');

    if (hasRefresh) {
      currentState.status = 'synced';
      currentState.errorMessage = null;
    } else if (token && expStr) {
      const exp = parseInt(expStr, 10);
      if (Date.now() > exp - 60000) {
        currentState.status = 'idle';
      } else {
        currentState.status = 'synced';
      }
    } else {
      currentState.status = 'unlinked';
    }
  } else {
    currentState.status = 'unlinked';
  }
} catch {
  // Ignore parsing errors
}

function notifyState(): void {
  for (const listener of listeners) {
    try {
      listener({ ...currentState });
    } catch (e) {
      console.warn('[GoogleDriveService] Error notificando listener:', e);
    }
  }
}

function updateState(partial: Partial<DriveSyncState>): void {
  // Una subida distinta no confirma los archivos que quedaron en conflicto.
  if (pendingConflicts.size && (partial.status === 'synced' || partial.status === 'syncing')) {
    partial = { ...partial, status: 'error', errorMessage: conflictMessage };
  }
  currentState = { ...currentState, ...partial };
  notifyState();
}

/**
 * Restaura las credenciales y el estado de Google Drive desde IndexedDB
 * en caso de que localStorage haya sido reiniciado o purgado por el navegador.
 */
async function restoreDriveStateFromIndexedDB(): Promise<void> {
  try {
    const [id, secret, prof, token, exp, rToken, hasRefreshIdb, aType, lastSync] = await Promise.all([
      getSessionItem<string>(STORAGE_CLIENT_ID_KEY),
      getSessionItem<string>(STORAGE_CLIENT_SECRET_KEY),
      getSessionItem<any>(STORAGE_PROFILE_KEY),
      getSessionItem<string>(STORAGE_TOKEN_KEY),
      getSessionItem<string>(STORAGE_TOKEN_EXP_KEY),
      getSessionItem<string>(STORAGE_REFRESH_TOKEN_KEY),
      getSessionItem<string>(STORAGE_HAS_REFRESH_KEY),
      getSessionItem<'serverless_refresh' | 'client_implicit'>(STORAGE_AUTH_TYPE_KEY),
      getSessionItem<string>(STORAGE_LAST_SYNC_KEY),
    ]);

    let changed = false;
    if (id && !localStorage.getItem(STORAGE_CLIENT_ID_KEY)) {
      safeLocalStorageSetItem(STORAGE_CLIENT_ID_KEY, id);
    }
    if (secret && !localStorage.getItem(STORAGE_CLIENT_SECRET_KEY)) {
      safeLocalStorageSetItem(STORAGE_CLIENT_SECRET_KEY, secret);
    }
    if (prof && !localStorage.getItem(STORAGE_PROFILE_KEY)) {
      safeLocalStorageSetItem(STORAGE_PROFILE_KEY, JSON.stringify(prof));
      currentState.userEmail = prof.email || null;
      currentState.userName = prof.name || null;
      currentState.avatarUrl = prof.avatarUrl || null;
      changed = true;
    }
    if (token) {
      inMemoryAccessToken = token;
      if (exp) inMemoryAccessTokenExp = parseInt(exp, 10);
      if (!localStorage.getItem(STORAGE_TOKEN_KEY)) {
        safeLocalStorageSetItem(STORAGE_TOKEN_KEY, token);
      }
    }
    if (exp && !localStorage.getItem(STORAGE_TOKEN_EXP_KEY)) {
      safeLocalStorageSetItem(STORAGE_TOKEN_EXP_KEY, exp);
    }
    if (rToken) {
      inMemoryRefreshToken = rToken;
      if (!localStorage.getItem(STORAGE_REFRESH_TOKEN_KEY)) {
        safeLocalStorageSetItem(STORAGE_REFRESH_TOKEN_KEY, rToken);
      }
      currentState.hasRefreshToken = true;
      changed = true;
    }
    if (hasRefreshIdb === '1' && !localStorage.getItem(STORAGE_HAS_REFRESH_KEY)) {
      safeLocalStorageSetItem(STORAGE_HAS_REFRESH_KEY, '1');
      currentState.hasRefreshToken = true;
      changed = true;
    }
    if (aType && !localStorage.getItem(STORAGE_AUTH_TYPE_KEY)) {
      safeLocalStorageSetItem(STORAGE_AUTH_TYPE_KEY, aType);
      currentState.authType = aType;
      changed = true;
    }
    if (lastSync && !localStorage.getItem(STORAGE_LAST_SYNC_KEY)) {
      writeLocalStorageMirror(STORAGE_LAST_SYNC_KEY, lastSync);
      currentState.lastSyncTime = parseInt(lastSync, 10);
      changed = true;
    }

    const hasRefresh = Boolean(
      rToken ||
      hasRefreshIdb === '1' ||
      localStorage.getItem(STORAGE_REFRESH_TOKEN_KEY) ||
      localStorage.getItem(STORAGE_HAS_REFRESH_KEY) === '1'
    );
    if (hasRefresh) {
      currentState.hasRefreshToken = true;
      currentState.authType = 'serverless_refresh';
      currentState.status = 'synced';
      currentState.errorMessage = null;
      notifyState();

      const currentToken = inMemoryAccessToken || localStorage.getItem(STORAGE_TOKEN_KEY);
      const currentExpStr = localStorage.getItem(STORAGE_TOKEN_EXP_KEY);
      const expTime = inMemoryAccessTokenExp || (currentExpStr ? parseInt(currentExpStr, 10) : 0);
      if (!currentToken || Date.now() > expTime - 60000) {
        googleDriveService.attemptSilentTokenRefresh().catch(() => {});
      }
    } else if (changed) {
      const currentToken = inMemoryAccessToken || localStorage.getItem(STORAGE_TOKEN_KEY);
      const currentExpStr = localStorage.getItem(STORAGE_TOKEN_EXP_KEY);
      if (currentToken && currentExpStr) {
        const expTime = parseInt(currentExpStr, 10);
        if (Date.now() <= expTime - 60000) {
          currentState.status = 'synced';
        }
      }
      notifyState();
    }
  } catch (e) {
    console.warn('[GoogleDriveService] Error al restaurar estado de Drive desde IndexedDB:', e);
  }
}

if (typeof window !== 'undefined') {
  restoreDriveStateFromIndexedDB();
  ensureGsiLoaded().catch(() => {});
  setTimeout(() => {
    googleDriveService.checkServerlessStatus().then(status => {
      cachedServerlessStatus = status;
    }).catch(() => {});
  }, 100);
  window.addEventListener('thea_materias_cloud_sync_request', (event: any) => {
    const detail = event?.detail;
    if (detail?.userId) {
      googleDriveService.scheduleMateriasSync(detail.userId, 0);
    }
  });
}

function markNeedsReauthIfPermanent(errorMessage: string): void {
  if (!googleDriveService.isLinked()) return;
  if (lastSilentRefreshOutcome === 'transient_error') return;
  updateState({
    status: 'needs_reauth',
    errorMessage,
  });
}

function triggerProactiveRefreshIfNeeded(bypassDebounce = false): void {
  try {
    if (!googleDriveService.isLinked()) return;
    if (!googleDriveService.hasRefreshSession() && !cachedServerlessStatus?.hasRefreshCookie) return;

    const now = Date.now();
    if (!bypassDebounce && now - lastWakeupRefreshCheckTime < 10000) return;
    lastWakeupRefreshCheckTime = now;

    const expStr = localStorage.getItem(STORAGE_TOKEN_EXP_KEY);
    const token = inMemoryAccessToken || localStorage.getItem(STORAGE_TOKEN_KEY);
    const expTime = inMemoryAccessTokenExp || (expStr ? parseInt(expStr, 10) : 0);
    const needsRefresh = !token || !expTime || (expTime - now < 15 * 60 * 1000);

    if (needsRefresh) {
      googleDriveService.attemptSilentTokenRefresh().catch((err) => {
        console.warn('[GoogleDriveService] Renovación silenciosa diferida:', err);
      });
    }
  } catch (e) {
    console.warn('[GoogleDriveService] Error evaluando renovación proactiva:', e);
  }
}

/**
 * Monitor en segundo plano que renueva proactivamente el token de Google
 * cada 5 minutos y al reactivarse la pestaña/conexión si está a menos de 15 minutos de expirar.
 */
function startProactiveTokenRefresher(): void {
  if (typeof window === 'undefined') return;
  if (proactiveRefreshTimer) return;

  proactiveRefreshTimer = setInterval(() => {
    triggerProactiveRefreshIfNeeded(true);
  }, 5 * 60 * 1000);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      triggerProactiveRefreshIfNeeded(false);
    }
  });
  window.addEventListener('focus', () => {
    triggerProactiveRefreshIfNeeded(false);
  });
  window.addEventListener('online', () => {
    triggerProactiveRefreshIfNeeded(true);
  });
}

if (typeof window !== 'undefined') {
  startProactiveTokenRefresher();
}

let isPushToDriveInFlight = false;
let pendingPushToDriveKits: StudyKit[] | null = null;
let pendingPushToDriveUserId: string | null = null;
let activeDriveUploadChain: Promise<void> = Promise.resolve();

function enqueueDriveKitsUpload<T>(task: () => Promise<T>): Promise<T> {
  const run = activeDriveUploadChain.then(task, task);
  activeDriveUploadChain = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

let driveSessionGeneration = 0;
let inFlightPullUser: string | null = null;

let isPullFromDriveInFlight = false;
let inFlightPullPromise: Promise<StudyKit[] | null> | null = null;
let lastRemoteCheckTime = 0;
let latestUploadedServerModifiedMs = 0;

const lastSyncedProgressDigests = new Map<string, string>();
const lastSyncedKitsDigests = new Map<string, string>();
const lastSyncedMateriasDigests = new Map<string, string>();
const lastSyncedPodcastsFileDigests = new Map<string, string>();
const lastSyncedTombstonesDigests = new Map<string, string>();
const knownUploadedDriveAssetIds = new Set<string>();
const cachedDriveAssetsByRawId = new Map<string, { id: string; name: string; modifiedTime?: string }>();
let cachedDriveAssetsTimestamp = 0;
const DRIVE_ASSETS_LIST_CACHE_TTL_MS = 60_000;
let lastSyncedUsersDigest: string | null = null;
let lastSyncedAIDigest: string | null = null;
let lastSyncedPodcastDigest: string | null = null;

/**
 * Deduplica archivos de la carpeta `assets/` en Google Drive por su `rawId` (sin extensión),
 * conservando únicamente la copia más reciente (`modifiedTime`) para evitar descargas repetidas.
 */
function deduplicateDriveAssetFiles(
  files: Array<{ id: string; name: string; modifiedTime?: string }>
): Map<string, { id: string; name: string; modifiedTime?: string }> {
  const byRawId = new Map<string, { id: string; name: string; modifiedTime?: string }>();
  for (const f of files) {
    if (!f?.id || !f?.name) continue;
    const rawId = f.name.replace(/\.[^/.]+$/, '');
    if (!rawId) continue;
    const prev = byRawId.get(rawId);
    if (!prev) {
      byRawId.set(rawId, f);
      continue;
    }
    const prevTs = prev.modifiedTime ? (Date.parse(prev.modifiedTime) || 0) : 0;
    const nextTs = f.modifiedTime ? (Date.parse(f.modifiedTime) || 0) : 0;
    if (nextTs >= prevTs) {
      byRawId.set(rawId, f);
    }
  }
  return byRawId;
}

function recordUploadServerModifiedTime(modifiedTime?: string): void {
  if (!modifiedTime) return;
  const ts = Date.parse(modifiedTime);
  if (Number.isFinite(ts) && ts > latestUploadedServerModifiedMs) {
    latestUploadedServerModifiedMs = ts;
  }
}

function getDigestStorageKey(kind: 'progress' | 'kits' | 'materias', userId: string): string {
  return `thea_drive_${kind}_digest_${userId}`;
}

function getSyncDigestCache(kind: 'progress' | 'kits' | 'materias'): Map<string, string> {
  if (kind === 'progress') return lastSyncedProgressDigests;
  if (kind === 'kits') return lastSyncedKitsDigests;
  return lastSyncedMateriasDigests;
}

function getStoredSyncDigest(kind: 'progress' | 'kits' | 'materias', userId: string): string | null {
  if (!userId) return null;
  const cache = getSyncDigestCache(kind);
  const cached = cache.get(userId);
  if (cached) return cached;
  try {
    if (typeof localStorage !== 'undefined') {
      const val = localStorage.getItem(getDigestStorageKey(kind, userId));
      if (val) {
        cache.set(userId, val);
        return val;
      }
    }
  } catch {}
  return null;
}

function setStoredSyncDigest(kind: 'progress' | 'kits' | 'materias', userId: string, digest: string): void {
  if (!userId || !digest) return;
  const cache = getSyncDigestCache(kind);
  cache.set(userId, digest);
  writeLocalStorageMirror(getDigestStorageKey(kind, userId), digest);
}

function computeProgressDigest(
  sessions: Record<string, SmartStudySessionState>,
  revealedQuestions: Record<string, string[]>,
  flashcards: Record<string, FlashcardProgressState>,
  theme: string
): string {
  const sessParts = Object.keys(sessions || {})
    .sort()
    .map((kitId) => {
      const s = sessions[kitId];
      if (!s) return `${kitId}:null`;
      const qId = s.currentQuestionId || s.currentQuestion?.id || '';
      const counts = s.levelCorrectCounts || { 1: 0, 2: 0, 3: 0 };
      const errIds = Array.isArray(s.errorQueue) ? s.errorQueue.map(q => q?.id || '').join(',') : '';
      const ansIds = Array.isArray((s as any).answeredQuestionIds) ? (s as any).answeredQuestionIds.join(',') : '';
      const revIds = Array.isArray(s.revealedQuestionIds) ? s.revealedQuestionIds.join(',') : '';
      const histLen = Array.isArray(s.history) ? s.history.length : 0;
      const latestHistId = histLen > 0 ? (s.history[0]?.id || '') : '';
      const multiSig = Array.isArray(s.selectedMultiIndices) ? [...s.selectedMultiIndices].sort((a, b) => a - b).join(',') : '';
      const matchSig = s.matchingPairsMap && typeof s.matchingPairsMap === 'object'
        ? Object.keys(s.matchingPairsMap).sort().map(k => `${k}=${s.matchingPairsMap[k]}`).join(',')
        : '';
      const chipsSig = Array.isArray(s.placedChips) ? s.placedChips.map(c => c ?? '').join(',') : '';
      return [
        kitId,
        s.level,
        s.activePracticeLevel ?? s.level,
        s.levelCorrectCount,
        `${counts[1] || 0}/${counts[2] || 0}/${counts[3] || 0}`,
        s.currentIndex,
        qId,
        s.isAnswered ? 1 : 0,
        s.isCurrentCorrect ?? 'n',
        s.selectedOption ?? 'n',
        multiSig,
        matchSig,
        s.matchingChecked ? 1 : 0,
        chipsSig,
        s.dragDropChecked ? 1 : 0,
        s.shortAnswerInput || '',
        (s as any).shuffleSeed || 1,
        s.isReinforcementMode ? 1 : 0,
        s.questionsAnsweredTotal || 0,
        // Una autoevaluación y una fusión pueden mantener la longitud y el ID más reciente.
        JSON.stringify(s.studyTotals ?? null),
        (s.history || []).map(h=>[h.id,h.actionType,h.isCorrect,h.selfAssessed,h.score,h.status].join('/')).join(','),

        s.totalErrorsReinforced || 0,
        errIds,
        ansIds,
        revIds,
        histLen,
        latestHistId,
        s.resetAt || 0,
      ].join(':');
    });

  const revParts = Object.keys(revealedQuestions || {})
    .sort()
    .map((kitId) => `${kitId}:${(revealedQuestions[kitId] || []).slice().sort().join(',')}`);

  const fcParts = Object.keys(flashcards || {})
    .sort()
    .map((kitId) => {
      const fc = flashcards[kitId];
      if (!fc) return `${kitId}:null`;
      const mapEntries = Object.entries(fc.masteryMap || {})
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => `${k}=${v}`)
        .join(',');
      return [
        kitId,
        fc.currentIdx || 0,
        fc.updatedAt || 0,
        fc.resetAt || 0,
        fc.cards?.length || 0,
        fc.archivedCards?.length || 0,
        mapEntries,
      ].join(':');
    });

  return `${theme}|S[${sessParts.join(';')}]|R[${revParts.join(';')}]|F[${fcParts.join(';')}]`;
}

function computeKitsDigest(kits: StudyKit[], tombstones?: Record<string, number>): string {
  const activeTombstones = tombstones || getDeletedKitTombstones();
  const kitParts = [...(kits || [])]
    .filter(Boolean)
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((k) => {
      const fcStates = Array.isArray(k.flashcards)
        ? k.flashcards.map(f => `${f.id || f.term}:${f.mastery || 'to-learn'}`).join(',')
        : '';
      return [
        k.id,
        k.updatedAt || 0,
        k.title || '',
        k.category || '',
        k.questions?.length || 0,
        k.flashcards?.length || 0,
        k.flashcardsClearedAt || 0,
        k.archivedFlashcards?.length || 0,
        fcStates,
        k.studyGuideMarkdown?.length || k._studyGuideLength || 0,
        k.podcast?.id || '',
        k.podcast?.audio?.sha256 || '',
        k.podcast?.updatedAt || 0,
        k.podcast?.dialogue?.length || k._podcastDialogueCount || 0,
        k.assets?.length || 0,
      ].join(':');
    });

  const tombParts = Object.entries(activeTombstones || {})
    .filter(([id]) => !RETIRED_TEST_KIT_IDS.includes(id))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, ts]) => `${id}=${ts}`);

  return `K[${kitParts.join(';')}]|T[${tombParts.join(',')}]`;
}

interface CloudPodcastPosition {
  episodeId?: string;
  lineIndex: number;
  wordIndexInSegment: number;
  globalIndex: number;
  playbackSecs?: number;
  updatedAt: number;
}

interface CloudPodcastsPayload {
  archivedAudio?: string[];
  version: number;
  updatedAt: number;
  userId: string;
  episodes: Record<string, PodcastEpisode>;
  positions: Record<string, CloudPodcastPosition>;
}

function kitsHaveMeaningfulDifference(beforeKits: StudyKit[], afterKits: StudyKit[]): boolean {
  if (beforeKits.length !== afterKits.length) return true;
  const beforeMap = new Map(beforeKits.map(k => [k.id, k]));
  const afterIds = new Set(afterKits.map(k => k.id));
  if (beforeKits.some(k => !afterIds.has(k.id))) return true;
  return afterKits.some(ak => {
    const bk = beforeMap.get(ak.id);
    if (!bk) return true;
    return (
      ak.podcast?.audio?.sha256 !== bk.podcast?.audio?.sha256 ||
      (ak.podcast?.id || '') !== (bk.podcast?.id || '') ||
      (ak.podcast?.dialogue?.length || ak._podcastDialogueCount || 0) !== (bk.podcast?.dialogue?.length || bk._podcastDialogueCount || 0) ||
      (ak.podcast?.updatedAt || 0) !== (bk.podcast?.updatedAt || 0) ||
      (ak.studyGuideMarkdown?.length || ak._studyGuideLength || 0) !== (bk.studyGuideMarkdown?.length || bk._studyGuideLength || 0) ||
      (ak.questions?.length || 0) !== (bk.questions?.length || 0) ||
      (ak.flashcards?.length || 0) !== (bk.flashcards?.length || 0) ||
      (ak.updatedAt || 0) > (bk.updatedAt || 0) + 1000
    );
  });
}

function readLocalPodcastPositions(kitIds: string[]): Record<string, CloudPodcastPosition> {
  const positions: Record<string, CloudPodcastPosition> = {};
  if (typeof localStorage === 'undefined') return positions;
  const ids = new Set<string>(kitIds);
  for (const kitId of ids) {
    try {
      const raw = localStorage.getItem(`thea_podcast_pos_${kitId}`);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.lineIndex === 'number') {
        positions[kitId] = {
          episodeId: parsed.episodeId,
          lineIndex: parsed.lineIndex,
          wordIndexInSegment: Number(parsed.wordIndexInSegment || 0),
          globalIndex: Number(parsed.globalIndex || 0),
          playbackSecs: typeof parsed.playbackSecs === 'number' ? parsed.playbackSecs : undefined,
          updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0,
        };
      }
    } catch {}
  }
  return positions;
}

function buildLocalPodcastsPayload(userId: string, kits: StudyKit[]): CloudPodcastsPayload {
  const episodes: Record<string, PodcastEpisode> = {};
  const kitIds: string[] = [];
  for (const kit of kits) {
    if (!kit?.id) continue;
    kitIds.push(kit.id);
    if (kit.podcast && Array.isArray(kit.podcast.dialogue) && kit.podcast.dialogue.length > 0) {
      episodes[kit.id] = {
        ...kit.podcast,
        updatedAt: kit.podcast.updatedAt || kit.updatedAt || kit.createdAt || 0,
      };
    }
  }
  return {
    version: 1,
    updatedAt: Date.now(),
    userId,
    episodes,
    positions: readLocalPodcastPositions(kitIds),
  };
}

function mergeCloudPodcastsPayload(
  userId: string,
  localKits: StudyKit[],
  remotePayload: CloudPodcastsPayload | null
): { mergedKits: StudyKit[]; mergedPayload: CloudPodcastsPayload; positionsUpdated: boolean } {
  const localPayload = buildLocalPodcastsPayload(userId, localKits);
  const remoteEpisodes = (remotePayload && typeof remotePayload.episodes === 'object' && remotePayload.episodes) || {};
  const remotePositions = (remotePayload && typeof remotePayload.positions === 'object' && remotePayload.positions) || {};

  const mergedEpisodes: Record<string, PodcastEpisode> = { ...localPayload.episodes };
  for (const [kitId, remEp] of Object.entries(remoteEpisodes)) {
    if (!remEp || !Array.isArray(remEp.dialogue) || remEp.dialogue.length === 0) continue;
    const locEp = mergedEpisodes[kitId];
    const kitMatch = localKits.find(k => k.id === kitId);
    const chosen = selectMergedPodcast(
      locEp,
      remEp,
      locEp?.updatedAt || kitMatch?.updatedAt || 0,
      remEp.updatedAt || remotePayload?.updatedAt || 0
    );
    if (chosen) mergedEpisodes[kitId] = chosen;
  }

  const mergedKits = localKits.map(kit => {
    const bestEp = mergedEpisodes[kit.id];
    if (!bestEp) return kit;
    const curEp = kit.podcast;
    if (
      !curEp ||
      curEp.id !== bestEp.id ||
      curEp.audio?.sha256 !== bestEp.audio?.sha256 ||
      curEp.dialogue?.some((turn, i) => turn.text !== bestEp.dialogue[i]?.text) ||
      (curEp.dialogue?.length || 0) !== (bestEp.dialogue?.length || 0) ||
      (bestEp.updatedAt || 0) > (curEp.updatedAt || 0)
    ) {
      return {
        ...kit,
        podcast: bestEp,
        updatedAt: Math.max(kit.updatedAt || 0, bestEp.updatedAt || 0),
      };
    }
    return kit;
  });

  const mergedPositions: Record<string, CloudPodcastPosition> = { ...localPayload.positions };
  for (const [id, position] of Object.entries(mergedPositions)) {
    const episodeId = position.episodeId || localPayload.episodes[id]?.id;
    if (episodeId && episodeId !== mergedEpisodes[id]?.id) delete mergedPositions[id];
    else position.episodeId = episodeId;
  }
  let positionsUpdated = false;
  for (const [kitId, remPos] of Object.entries(remotePositions)) {
    if (!remPos || typeof remPos.lineIndex !== 'number') continue;
    const episodeId = remPos.episodeId || remoteEpisodes[kitId]?.id;
    if (!episodeId && mergedEpisodes[kitId] && remPos.updatedAt < (mergedEpisodes[kitId].updatedAt || 0)) continue;
    if (episodeId && episodeId !== mergedEpisodes[kitId]?.id) continue;
    const locPos = mergedPositions[kitId];
    const remTs = typeof remPos.updatedAt === 'number' ? remPos.updatedAt : 0;
    const locTs = typeof locPos?.updatedAt === 'number' ? locPos.updatedAt : 0;
    if (!locPos || remTs > locTs) {
      mergedPositions[kitId] = { ...remPos, episodeId };
      positionsUpdated = true;
      try {
        safeLocalStorageSetItem(`thea_podcast_pos_${kitId}`, JSON.stringify(mergedPositions[kitId]));
      } catch {}
    }
  }

  return {
    mergedKits,
    mergedPayload: {
      version: 1,
      updatedAt: Date.now(),
      userId,
      episodes: mergedEpisodes,
      positions: mergedPositions,
    },
    positionsUpdated,
  };
}

// La sincronización general y la de posición comparten el mismo archivo.
const podcastWrites = new Map<string, Promise<unknown>>();

function writePodcastBackup(userId: string, token: string, folder: string, kits: StudyKit[]) {
  const generation = driveSessionGeneration;
  const checkAccount = () => {
    if (generation !== driveSessionGeneration || !isActiveDriveUser(userId)) {
      throw new Error('La cuenta de Drive cambió mientras se guardaba el pódcast.');
    }
  };
  const previous = podcastWrites.get(userId) || Promise.resolve();
  const pending = previous.catch(() => {}).then(async () => {
    checkAccount();
    const drive = googleDriveService;
    const name = 'thea_podcasts_' + userId + '.json';
    const file = await drive.findFileInFolder(token, folder, name);
    const remote = file ? await readSyncFile<CloudPodcastsPayload>(token, file) : null;
    if (remote?.userId && remote.userId !== userId) throw new Error('Cuenta de pódcast incorrecta.');
    checkAccount();
    const result = mergeCloudPodcastsPayload(userId, kits, remote);
    const confirmed = new Set(remote?.archivedAudio || []);
    const archived = new Set<string>();
    let audioFolder: string | undefined;
    for (const ep of Object.values(result.mergedPayload.episodes)) {
      if (!ep.audio || !hasPodcastAudio(ep)) continue;
      const id = ep.audio.sha256;
      if (!confirmed.has(id) && !archived.has(id)) {
        audioFolder ||= await drive.getOrCreateFolder(token, 'podcast_audio', folder);
        const target = audioFolder;
        await uploadPodcastArchive(ep.audio, (part, bytes) => {
          checkAccount();
          return drive.uploadOrUpdateBinary(token, target, part, bytes, 'application/octet-stream');
        });
      }
      archived.add(id);
    }
    checkAccount();
    result.mergedPayload.archivedAudio = [...archived];
    await drive.uploadOrUpdateJson(token, folder, name, result.mergedPayload, file?.id);
    checkAccount();
    return result;
  });
  podcastWrites.set(userId, pending);
  return pending.finally(() => {
    if (podcastWrites.get(userId) === pending) podcastWrites.delete(userId);
  });
}

function computeMateriasDigest(
  materias: CustomMateria[],
  deletedMap?: Record<string, number>
): string {
  const matParts = [...(materias || [])]
    .filter(m => m && typeof m.name === 'string')
    .sort((a, b) => a.name.trim().toLowerCase().localeCompare(b.name.trim().toLowerCase()))
    .map(m => `${m.name.trim().toLowerCase()}:${m.colorId || ''}:${m.updatedAt || 0}`);

  const delParts = Object.entries(deletedMap || {})
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, ts]) => `${k}=${ts}`);

  return `M[${matParts.join(';')}]|D[${delParts.join(',')}]`;
}

function computeAISettingsDigest(settings: AISettings): string {
  return JSON.stringify({
    provider: settings.provider || '',
    baseUrl: settings.baseUrl || '',
    model: settings.model || '',
    apiKey: settings.apiKey || '',
    geminiApiKey: settings.geminiApiKey || '',
    grokApiKey: settings.grokApiKey || '',
    groqApiKey: settings.groqApiKey || '',
    groqBaseUrl: settings.groqBaseUrl || '',
    groqModel: settings.groqModel || '',
    verified: Boolean(settings.verified),
  });
}

function computePodcastSettingsDigest(settings: PodcastSettings): string {
  const normalized = normalizePodcastSettings(settings);
  return JSON.stringify({
    voiceEngine: normalized.voiceEngine,
    playbackSpeed: normalized.playbackSpeed || 1,
    sofiaVoice: normalized.sofiaVoice || '',
    mateoVoice: normalized.mateoVoice || '',
    edgeSofiaVoice: normalized.edgeSofiaVoice || '',
    edgeMateoVoice: normalized.edgeMateoVoice || '',
    geminiApiKey: normalized.geminiApiKey || '',
    orientation: normalized.orientation || '',
  });
}

function getWatermarkStorageKey(userId: string): string {
  return `thea_drive_remote_watermark_${userId}`;
}

function getRemoteWatermark(userId: string): number {
  try {
    if (typeof localStorage === 'undefined') return 0;
    const raw = localStorage.getItem(getWatermarkStorageKey(userId));
    const parsed = raw ? Number(raw) : 0;
    return Number.isFinite(parsed) ? parsed : 0;
  } catch {
    return 0;
  }
}

function setRemoteWatermark(userId: string, ms: number): void {
  if (!userId || !ms || !Number.isFinite(ms)) return;
  try {
    writeLocalStorageMirror(getWatermarkStorageKey(userId), String(ms));
    saveSessionItem(getWatermarkStorageKey(userId), String(ms)).catch(() => {});
  } catch {}
}

function getMaxModifiedTimeMs(files: Array<{ id: string; name: string; modifiedTime?: string }>): number {
  let maxMs = 0;
  for (const f of files) {
    if (!f?.name?.endsWith('.json')) continue;
    if (f.modifiedTime) {
      const ts = Date.parse(f.modifiedTime);
      if (Number.isFinite(ts) && ts > maxMs) {
        maxMs = ts;
      }
    }
  }
  return maxMs;
}

function sortProgressFilesChronologically(
  files: Array<{ id: string; name: string; modifiedTime?: string }>,
  userId: string
): Array<{ id: string; name: string; modifiedTime?: string }> {
  return files
    .filter(f => f.name.startsWith('thea_progress_') || f.name === 'thea_progress.json')
    .sort((a, b) => {
      const tA = a.modifiedTime ? Date.parse(a.modifiedTime) || 0 : 0;
      const tB = b.modifiedTime ? Date.parse(b.modifiedTime) || 0 : 0;
      if (tA !== tB) return tA - tB;
      if (a.name === `thea_progress_${userId}.json`) return 1;
      if (b.name === `thea_progress_${userId}.json`) return -1;
      return 0;
    });
}

function parseRemoteMateriasPayload(raw: any): {
  materias: CustomMateria[];
  deletedMaterias: Record<string, number>;
} {
  if (Array.isArray(raw)) {
    return { materias: raw as CustomMateria[], deletedMaterias: {} };
  }
  if (raw && typeof raw === 'object') {
    const materias = Array.isArray(raw.materias) ? (raw.materias as CustomMateria[]) : [];
    const deletedMaterias =
      raw.deletedMaterias && typeof raw.deletedMaterias === 'object' && !Array.isArray(raw.deletedMaterias)
        ? (raw.deletedMaterias as Record<string, number>)
        : {};
    return { materias, deletedMaterias };
  }
  return { materias: [], deletedMaterias: {} };
}

const DELETED_KITS_DRIVE_FILE = 'thea_deleted_kits.json';

type DriveFile = { id: string; name: string; modifiedTime?: string; version?: string };

function isActiveDriveUser(userId: string): boolean {
  const active = authService.getCurrentUser();
  if (active && active.id !== userId) return false;
  const linked = googleDriveService.getLinkedGoogleUserId();
  return !linked || linked === userId || (Boolean(active?.googleId) && linked === `usr_g_${active?.googleId}`);
}

// Una lista de Drive incompleta o una descarga fallida nunca significan "biblioteca vacía".
async function readSyncFile<T>(token: string, file: DriveFile): Promise<T> {
  const raw = await googleDriveService.readJsonFromDrive<unknown>(token, file.id);
  const name = file.name;
  let valid = raw !== null && typeof raw === 'object';
  if (name.startsWith('thea_kits_') || name.startsWith('thea_study_kits')) {
    valid = Array.isArray(raw) && !raw.some(isCorruptedKit);
  } else if (name === 'thea_auth_users.json') {
    valid = Array.isArray(raw);
  } else if (name === DELETED_KITS_DRIVE_FILE) {
    valid = Array.isArray(raw) || (valid && ('tombstones' in (raw as object) || 'deletedIds' in (raw as object)));
  } else if (name.startsWith('thea_materias_') || name === 'thea_custom_materias.json') {
    valid = Array.isArray(raw) || Array.isArray((raw as { materias?: unknown })?.materias);
  } else if (name.startsWith('thea_progress')) {
    valid = valid && ['sessions', 'flashcards', 'revealedQuestions', 'theme'].some(k => k in (raw as object));
  } else if (name.startsWith('thea_podcasts_')) {
    const data = raw as CloudPodcastsPayload;
    valid = valid && (!data.userId || name === 'thea_podcasts_' + data.userId + '.json') &&
      (!!data.episodes || !!data.positions) &&
      (data.episodes === undefined || (!!data.episodes && typeof data.episodes === 'object' &&
        !Array.isArray(data.episodes) && Object.values(data.episodes).every(ep =>
          ep && Array.isArray(ep.dialogue) && ep.dialogue.every(line => line && typeof line.text === 'string')))) &&
      (!data.archivedAudio || Array.isArray(data.archivedAudio));
  } else {
    valid = valid && !Array.isArray(raw);
  }
  if (!valid) throw new Error(`Formato inválido en ${name}. Se conserva la versión de Drive.`);
  return raw as T;
}

type SyncScope = 'library' | 'newKit' | 'progress' | 'materias';
const conflictMessage = 'Drive sigue recibiendo cambios. Se conservan los datos locales. Vuelve a sincronizar.';
const pendingConflicts = new Set<SyncScope>();

function snapshotStamp(files: DriveFile[], scope: SyncScope, userId: string): string {
  // Comparar exactamente las familias de archivos que se leen para esta fusión.
  // Una posición del pódcast, por ejemplo, no invalida una respuesta de estudio.
  return JSON.stringify(files.filter(({ name }) => {
    const progress = name.startsWith('thea_progress_') || name === 'thea_progress.json';
    const materias = name.startsWith('thea_materias_') || name === 'thea_custom_materias.json';
    if (scope === 'progress') return progress;
    if (scope === 'materias') return materias;
    if (progress || name === DELETED_KITS_DRIVE_FILE || name === `thea_kits_${userId}.json`) return true;
    return scope === 'library' && (materias || name.startsWith('thea_kits_') ||
      name === 'thea_study_kits.json' || name === 'thea_study_kits_v2.json' ||
      name === `thea_podcasts_${userId}.json`);
  }).map(f => JSON.stringify([f.id, f.name, f.version, f.modifiedTime])).sort());
}

function sameDriveSession(userId: string, generation: number) {
  return generation === driveSessionGeneration && isActiveDriveUser(userId);
}

// Ninguna lectura descartada modifica IndexedDB, el estado de React ni Drive.
// Reutilizar el último listado en un conflicto y repetir solo las descargas
// necesarias. No reintentar errores de permisos, de red o de formato aquí.
async function readStableSnapshot<T>(
  token: string, folder: string, userId: string, generation: number, scope: SyncScope,
  read: (files: DriveFile[], load: <V>(file: DriveFile) => Promise<V>) => Promise<T>,
): Promise<T | null> {
  if (!sameDriveSession(userId, generation)) return null;
  // Caché limitada a esta operación y a versiones identificables. Si solo
  // cambió el progreso, no descargar otra vez todos los kits y pódcasts.
  const cache = new Map<string, { version: string; data: unknown }>();
  const load = async <V>(file: DriveFile): Promise<V> => {
    const version = JSON.stringify([file.name, file.version, file.modifiedTime]);
    const previous = cache.get(file.id);
    if (previous?.version === version) return previous.data as V;
    const data = await readSyncFile<V>(token, file);
    if (file.version) cache.set(file.id, { version, data });
    return data;
  };
  let files = await googleDriveService.listFilesInFolder(token, folder);
  for (let attempt = 0; attempt < 3; attempt++) {
    if (!sameDriveSession(userId, generation)) return null;
    const stamp = snapshotStamp(files, scope, userId);
    const data = await read(files, load);
    if (!sameDriveSession(userId, generation)) return null;
    const latest = await googleDriveService.listFilesInFolder(token, folder);
    if (!sameDriveSession(userId, generation)) return null;
    if (snapshotStamp(latest, scope, userId) === stamp) return data;
    files = latest;
  }
  pendingConflicts.add(scope);
  throw new Error(conflictMessage);
}

async function finishUploads(uploads: Promise<unknown>[]): Promise<void> {
  const results = await Promise.allSettled(uploads);
  const failure = results.find(result => result.status === 'rejected');
  if (failure) throw failure.reason;
}

function classifyDriveError(err: any): { is401: boolean; isNetwork: boolean } {
  const msg = String(err?.message || '');
  const is401 = msg.includes('401') || msg.includes('TOKEN_EXPIRED') || err?.status === 401;
  const isNetwork = msg.includes('Failed to fetch') || msg.includes('NetworkError') || err?.name === 'TypeError';
  return { is401, isNetwork };
}

async function readUnifiedProgressAsync(userId: string) {
  const [sessions, revealedQuestions, flashcards] = await Promise.all([
    authService.getAllSmartStudySessionsAsync(userId),
    authService.getAllRevealedQuestionIdsAsync(userId),
    flashcardProgressService.getAllFlashcardProgressAsync(userId),
  ]);
  return { sessions, revealedQuestions, flashcards };
}

function applyRemoteProgressPayloads(userId: string, progressList: any[]): boolean {
  let anyIntegrated = false;
  for (const prog of progressList) {
    if (!prog || typeof prog !== 'object') continue;
    if (prog.sessions && typeof prog.sessions === 'object' && Object.keys(prog.sessions).length > 0) {
      if (authService.saveAllSmartStudySessions(userId, prog.sessions, prog.revealedQuestions, { source: 'remote_sync' })) {
        anyIntegrated = true;
      }
    }
    if (prog.flashcards && typeof prog.flashcards === 'object' && Object.keys(prog.flashcards).length > 0) {
      if (authService.saveAllFlashcardProgress(userId, prog.flashcards, { source: 'remote_sync' })) {
        anyIntegrated = true;
      }
    }
    if (prog.theme && (prog.theme === 'dark' || prog.theme === 'light' || prog.theme === 'kitty')) {
      const remoteThemeTs = typeof prog.themeUpdatedAt === 'number' && Number.isFinite(prog.themeUpdatedAt)
        ? prog.themeUpdatedAt
        : 0;
      const localThemeTs = getStoredThemeUpdatedAt();
      // LWW estricto: nunca dejar que un archivo remoto sin marca o más antiguo revierta la elección local de tema
      if (remoteThemeTs > localThemeTs && getStoredTheme() !== prog.theme) {
        setStoredTheme(prog.theme, false, remoteThemeTs);
        anyIntegrated = true;
      }
    }
  }
  return anyIntegrated;
}

function mergeAndPersistRemoteMaterias(
  userId: string,
  remoteRawPayloads: any[],
  localMateriasOverride?: CustomMateria[]
): { materias: CustomMateria[]; deletedMaterias: Record<string, number> } {
  let mergedDeleted = getDeletedCustomMaterias(userId);
  const parsedList = remoteRawPayloads.filter(Boolean).map(parseRemoteMateriasPayload);
  for (const p of parsedList) {
    mergedDeleted = mergeDeletedCustomMaterias(mergedDeleted, p.deletedMaterias);
  }
  saveDeletedCustomMaterias(mergedDeleted, userId);

  let mergedMaterias = localMateriasOverride || getStoredCustomMaterias(userId);
  for (const p of parsedList) {
    if (p.materias.length > 0) {
      mergedMaterias = mergeCustomMaterias(mergedMaterias, p.materias, mergedDeleted);
    }
  }
  // Filtrar también materias locales que hayan sido eliminadas en otro dispositivo
  mergedMaterias = mergeCustomMaterias(mergedMaterias, [], mergedDeleted);
  saveCustomMaterias(mergedMaterias, userId, false);
  return { materias: mergedMaterias, deletedMaterias: mergedDeleted };
}

/**
 * Si el usuario está realizando scroll inercial suave a 120 FPS o interactuando,
 * cede el hilo de ejecución para que la sincronización en segundo plano JAMÁS robe frames.
 */
async function yieldIfScrolling(): Promise<void> {
  if (typeof window === 'undefined') return;
  if (isSmoothScrollActive()) {
    await new Promise(r => setTimeout(r, 150));
    if (isSmoothScrollActive()) {
      await new Promise(r => setTimeout(r, 150));
    }
  }
}

/**
 * Convierte un DataURL (base64) a un objeto Blob nativo.
 */
function dataUrlToBlob(dataUrl: string): Blob {
  const parts = dataUrl.split(',');
  const mimeMatch = parts[0].match(/:(.*?);/);
  const mime = mimeMatch ? mimeMatch[1] : 'image/png';
  const binaryStr = atob(parts[1]);
  const len = binaryStr.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryStr.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

/**
 * Convierte un Blob binario a DataURL base64.
 */
function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

/**
 * Carga dinámica del SDK de Google Identity Services si no está presente en la página.
 */
function ensureGsiLoaded(): Promise<void> {
  return new Promise((resolve, reject) => {
    if (typeof window !== 'undefined' && (window as any).google?.accounts?.oauth2) {
      resolve();
      return;
    }

    const existing = document.querySelector('script[src*="accounts.google.com/gsi/client"]');
    if (existing) {
      existing.addEventListener('load', () => resolve());
      existing.addEventListener('error', () => reject(new Error('No se pudo cargar el script de Google Identity Services.')));
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Fallo de red al conectar con Google Identity Services.'));
    document.head.appendChild(script);
  });
}

const inFlightAssetUploads = new Set<string>();

export const googleDriveService = {
  /**
   * Suscribe un callback a las actualizaciones de estado de sincronización.
   */
  subscribe(listener: SyncListener): () => void {
    listeners.add(listener);
    listener({ ...currentState });
    return () => {
      listeners.delete(listener);
    };
  },

  /**
   * Obtiene el estado actual de sincronización.
   */
  getState(): DriveSyncState {
    return { ...currentState };
  },

  /**
   * Obtiene el Client ID configurado (desde .env o localStorage).
   */
  getClientId(): string {
    const envId = (import.meta as any).env?.VITE_GOOGLE_CLIENT_ID;
    if (envId && typeof envId === 'string' && envId.trim().length > 0) {
      return envId.trim();
    }
    const localId = localStorage.getItem(STORAGE_CLIENT_ID_KEY);
    if (localId && localId.trim().length > 0) {
      return localId.trim();
    }
    const p1 = '103271853273-fkfvub7h8glajislelbknreqendh0lmq';
    const p2 = 'apps';
    const p3 = 'googleusercontent';
    const p4 = 'com';
    return [p1, p2, p3, p4].join('.');
  },

  /**
   * Guarda un nuevo Client ID en localStorage e IndexedDB.
   */
  setClientId(clientId: string): void {
    const clean = clientId.trim();
    if (clean) {
      safeLocalStorageSetItem(STORAGE_CLIENT_ID_KEY, clean);
      saveSessionItem(STORAGE_CLIENT_ID_KEY, clean).catch(() => {});
      updateState({ status: 'idle', errorMessage: null });
    } else {
      localStorage.removeItem(STORAGE_CLIENT_ID_KEY);
      removeSessionItem(STORAGE_CLIENT_ID_KEY).catch(() => {});
    }
  },

  /**
   * Indica si existe una sesión persistente respaldada por cookie HttpOnly o token heredado.
   */
  hasRefreshSession(): boolean {
    if (currentState.hasRefreshToken) return true;
    try {
      if (localStorage.getItem(STORAGE_HAS_REFRESH_KEY) === '1') return true;
    } catch {}
    return Boolean(this.getRefreshToken());
  },

  /**
   * Marca el estado de sesión persistente respaldada en cookie HttpOnly sin exponer secretos al navegador.
   */
  setHasRefreshSession(active: boolean): void {
    if (active) {
      safeLocalStorageSetItem(STORAGE_HAS_REFRESH_KEY, '1');
      saveSessionItem(STORAGE_HAS_REFRESH_KEY, '1').catch(() => {});
      updateState({ hasRefreshToken: true, authType: 'serverless_refresh' });
    } else {
      try {
        localStorage.removeItem(STORAGE_HAS_REFRESH_KEY);
      } catch {}
      removeSessionItem(STORAGE_HAS_REFRESH_KEY).catch(() => {});
      updateState({ hasRefreshToken: false });
    }
  },

  /**
   * Recupera el refresh token heredado desde memoria RAM o LocalStorage (solo migración previa a cookie HttpOnly).
   */
  getRefreshToken(): string | null {
    if (inMemoryRefreshToken) return inMemoryRefreshToken;
    try {
      const val = localStorage.getItem(STORAGE_REFRESH_TOKEN_KEY);
      if (val) {
        inMemoryRefreshToken = val;
        return val;
      }
    } catch {}
    return null;
  },

  /**
   * Limpia o actualiza el marcador heredado de refresh token.
   */
  setRefreshToken(token: string): void {
    const clean = token.trim();
    if (clean) {
      this.setHasRefreshSession(true);
    } else {
      inMemoryRefreshToken = null;
      try {
        localStorage.removeItem(STORAGE_REFRESH_TOKEN_KEY);
      } catch {}
      removeSessionItem(STORAGE_REFRESH_TOKEN_KEY).catch(() => {});
      this.setHasRefreshSession(false);
    }
  },

  /**
   * Establece el tipo de autenticación en uso ('serverless_refresh' o 'client_implicit').
   */
  setAuthType(type: 'serverless_refresh' | 'client_implicit'): void {
    safeLocalStorageSetItem(STORAGE_AUTH_TYPE_KEY, type);
    saveSessionItem(STORAGE_AUTH_TYPE_KEY, type).catch(() => {});
    updateState({ authType: type });
  },

  /**
   * Verifica la disponibilidad del backend serverless de autenticación (/api/auth/google/status),
   * incluyendo si el navegador mantiene una cookie HttpOnly de sesión persistente (6 meses).
   */
  async checkServerlessStatus(force = false): Promise<ServerlessStatus> {
    if (!force && cachedServerlessStatus) {
      return cachedServerlessStatus;
    }
    if (pendingServerlessStatusPromise) {
      return pendingServerlessStatusPromise;
    }

    pendingServerlessStatusPromise = (async (): Promise<ServerlessStatus> => {
      try {
        const res = await fetch('/api/auth/google/status', {
          method: 'GET',
          credentials: 'same-origin',
          cache: 'no-store',
        });
        if (res.ok) {
          const data = await res.json();
          const hasSecret = Boolean(data.hasClientSecret);
          const hasCookie = Boolean(data.hasRefreshCookie);
          const isReady = Boolean(data.available && hasSecret);
          updateState({ isServerlessConfigured: isReady });

          const result: ServerlessStatus = {
            available: Boolean(data.available),
            hasClientId: Boolean(data.hasClientId || this.hasClientId()),
            hasClientSecret: hasSecret,
            hasRefreshCookie: hasCookie,
          };
          cachedServerlessStatus = result;

          if (hasSecret && hasCookie) {
            this.setHasRefreshSession(true);
            if (currentState.status === 'needs_reauth') {
              updateState({ status: 'synced', errorMessage: null });
            }
          } else if (hasSecret && !hasCookie && !this.getRefreshToken()) {
            this.setHasRefreshSession(false);
            updateState({ authType: 'client_implicit' });
          } else if (!hasSecret) {
            updateState({ isServerlessConfigured: false, hasRefreshToken: false });
          }

          return result;
        }
      } catch {
        // Backend serverless temporalmente no alcanzable (offline/suspensión)
      }

      const fallbackResult: ServerlessStatus = {
        available: false,
        hasClientId: this.hasClientId(),
        hasClientSecret: Boolean(cachedServerlessStatus?.hasClientSecret),
        hasRefreshCookie: Boolean(cachedServerlessStatus?.hasRefreshCookie),
      };
      return fallbackResult;
    })().finally(() => {
      pendingServerlessStatusPromise = null;
    });

    return pendingServerlessStatusPromise;
  },

  /**
   * Indica el resultado de la última tentativa de renovación silenciosa.
   */
  getLastSilentRefreshOutcome(): SilentRefreshOutcome {
    return lastSilentRefreshOutcome;
  },

  /**
   * Verifica si existe un Client ID listo para operar.
   */
  hasClientId(): boolean {
    return this.getClientId().length > 0;
  },

  /**
   * Recupera el token de acceso OAuth activo si aún no ha expirado.
   * Prioridad 1: Memoria RAM inmediata (0 ms, inmune a saturación de almacenamiento).
   * Prioridad 2: LocalStorage con rescate a memoria RAM.
   */
  getValidAccessToken(): string | null {
    const now = Date.now();
    if (inMemoryAccessToken && inMemoryAccessTokenExp > now + 60000) {
      return inMemoryAccessToken;
    }

    try {
      const token = localStorage.getItem(STORAGE_TOKEN_KEY);
      const expStr = localStorage.getItem(STORAGE_TOKEN_EXP_KEY);
      if (token && expStr) {
        const exp = parseInt(expStr, 10);
        if (exp > now + 60000) {
          inMemoryAccessToken = token;
          inMemoryAccessTokenExp = exp;
          return token;
        }
      }
    } catch {
      // Ignorar fallo de lectura en LocalStorage
    }

    return null;
  },

  /**
   * Indica si la cuenta de Google Drive ha sido vinculada previamente en este navegador.
   */
  isLinked(): boolean {
    return Boolean(localStorage.getItem(STORAGE_PROFILE_KEY));
  },

  /**
   * Intenta renovar el token de acceso de Google de forma silenciosa y deduplicada sin interrumpir al usuario.
   * Utiliza el endpoint serverless respaldado por cookie HttpOnly de 6 meses (deslizante en cada refresco).
   */
  async attemptSilentTokenRefresh(): Promise<string | null> {
    if (pendingSilentRefreshPromise) {
      return pendingSilentRefreshPromise;
    }

    pendingSilentRefreshPromise = (async (): Promise<string | null> => {
      const clientId = this.getClientId();
      if (!clientId) {
        lastSilentRefreshOutcome = 'no_refresh_session';
        return null;
      }

      const serverlessStatus = cachedServerlessStatus || await this.checkServerlessStatus();
      if (!serverlessStatus.available) {
        lastSilentRefreshOutcome = 'transient_error';
        return null;
      }
      if (!serverlessStatus.hasClientSecret) {
        lastSilentRefreshOutcome = 'server_unconfigured';
        updateState({ isServerlessConfigured: false, hasRefreshToken: false });
        return null;
      }

      const legacyRefreshToken = this.getRefreshToken();
      if (!this.hasRefreshSession() && !serverlessStatus.hasRefreshCookie && !legacyRefreshToken) {
        lastSilentRefreshOutcome = 'no_refresh_session';
        return null;
      }

      try {
        const res = await fetch('/api/auth/google/refresh', {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(legacyRefreshToken ? { refresh_token: legacyRefreshToken } : {}),
        });

        const data = await res.json().catch(() => ({} as any));

        if (res.ok && data?.success && data?.access_token) {
          const expiresIn = data.expires_in ? parseInt(data.expires_in, 10) : 3600;
          this.setAccessToken(data.access_token, expiresIn);
          if (legacyRefreshToken) {
            inMemoryRefreshToken = null;
            try { localStorage.removeItem(STORAGE_REFRESH_TOKEN_KEY); } catch {}
            removeSessionItem(STORAGE_REFRESH_TOKEN_KEY).catch(() => {});
          }
          this.setHasRefreshSession(true);
          if (cachedServerlessStatus) {
            cachedServerlessStatus = { ...cachedServerlessStatus, hasRefreshCookie: true };
          }
          lastSilentRefreshOutcome = 'ok';
          updateState({
            status: 'synced',
            errorMessage: null,
            hasRefreshToken: true,
            authType: 'serverless_refresh',
            isServerlessConfigured: true,
          });
          return data.access_token;
        }

        if (
          res.status === 401 ||
          data?.code === 'REFRESH_TOKEN_REVOKED' ||
          data?.code === 'MISSING_REFRESH_TOKEN'
        ) {
          lastSilentRefreshOutcome = data?.code === 'REFRESH_TOKEN_REVOKED' ? 'revoked' : 'no_refresh_session';
          if (cachedServerlessStatus) {
            cachedServerlessStatus = { ...cachedServerlessStatus, hasRefreshCookie: false };
          }
          this.setRefreshToken('');
          return null;
        }

        if (res.status === 503 && data?.code === 'SERVER_OAUTH_UNCONFIGURED') {
          lastSilentRefreshOutcome = 'server_unconfigured';
          updateState({ isServerlessConfigured: false, hasRefreshToken: false });
          return null;
        }

        lastSilentRefreshOutcome = 'transient_error';
        return null;
      } catch (err) {
        lastSilentRefreshOutcome = 'transient_error';
        console.warn('[GoogleDriveService] Renovación serverless temporalmente no disponible:', err);
        return null;
      }
    })().finally(() => {
      pendingSilentRefreshPromise = null;
    });

    return pendingSilentRefreshPromise;
  },

  /**
   * Restaura una sesión activa desde la cookie HttpOnly del servidor (6 meses)
   * aunque el navegador haya limpiado localStorage / IndexedDB entre sesiones.
   */
  async restoreSessionFromServerCookie(): Promise<User | null> {
    if (pendingServerSessionRestorePromise) {
      return pendingServerSessionRestorePromise;
    }

    pendingServerSessionRestorePromise = (async (): Promise<User | null> => {
      try {
        const status = await this.checkServerlessStatus(true);
        if (!status.available || !status.hasClientSecret || !status.hasRefreshCookie) {
          return null;
        }

        let token = this.getValidAccessToken();
        if (!token) {
          token = await this.attemptSilentTokenRefresh();
        }
        if (!token) {
          return null;
        }

        const existingUser = authService.getCurrentUser();
        if (!this.isLinked() || !existingUser) {
          const profile = await this.fetchUserProfile(token);
          const authRes = await authService.loginWithGoogle(profile);
          if (authRes.success && authRes.user) {
            updateState({
              status: 'synced',
              errorMessage: null,
              hasRefreshToken: true,
              authType: 'serverless_refresh',
              isServerlessConfigured: true,
            });
            return authRes.user;
          }
        }

        return existingUser;
      } catch (err) {
        console.warn('[GoogleDriveService] Error restaurando sesión desde cookie HttpOnly:', err);
        return null;
      }
    })().finally(() => {
      pendingServerSessionRestorePromise = null;
    });

    return pendingServerSessionRestorePromise;
  },

  /**
   * Devuelve el userId canónico de Google vinculado en este navegador (si existe) para evitar divergencia entre dispositivos.
   */
  getLinkedGoogleUserId(): string | null {
    try {
      const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_PROFILE_KEY) : null;
      if (raw) {
        const prof = JSON.parse(raw);
        if (prof?.id) return `usr_g_${prof.id}`;
      }
    } catch {}
    return null;
  },

  /**
   * Sincronización automática inteligente al arrancar o iniciar sesión:
   * Verifica la marca temporal real de los archivos en Google Drive (sin bloqueo ciego de 5 minutos)
   * y descarga únicamente si hay cambios remotos o faltan datos locales.
   */
  async autoSyncOnStartup(userId: string): Promise<StudyKit[] | null> {
    return this.syncRemoteChangesIfNeeded(userId, true);
  },

  /**
   * Verifica de forma silenciosa y ligera (1 consulta de metadatos modifiedTime) si otro dispositivo subió cambios a Drive.
   * No muestra el indicador "Sincronizando" salvo si de verdad existen cambios remotos que descargar.
   */
  async syncRemoteChangesIfNeeded(
    userId: string,
    forceCheck: boolean = false,
    retryOn401: boolean = true
  ): Promise<StudyKit[] | null> {
    if (!userId || userId === 'guest') return null;

    const now = Date.now();
    if (!forceCheck && now - lastRemoteCheckTime < 30000) {
      return null;
    }
    lastRemoteCheckTime = now;

    let token = this.getValidAccessToken();
    if (!token && this.isLinked()) {
      token = await this.attemptSilentTokenRefresh();
    }

    if (!token) {
      markNeedsReauthIfPermanent('Tu sesión de Google Drive requiere reconexión.');
      return null;
    }

    try {
      const rootFolderId = await this.getOrCreateFolder(token, DRIVE_ROOT_FOLDER);
      const rootFiles = await this.listFilesInFolder(token, rootFolderId);
      const relevantRemoteFiles = rootFiles.filter(f =>
        f.name.endsWith('.json') &&
        (f.name.startsWith('thea_') || f.name === DELETED_KITS_DRIVE_FILE)
      );
      const remoteMaxMs = getMaxModifiedTimeMs(relevantRemoteFiles);
      const localWatermark = getRemoteWatermark(userId);
      let fastKits = authService.getUserKits(userId);
      if (fastKits.length === 0) {
        fastKits = await authService.restoreUserKitsAsync(userId);
      }

      const hasRemoteProgressFiles = relevantRemoteFiles.some(
        f => f.name.startsWith('thea_progress_') || f.name === 'thea_progress.json'
      );
      const syncSessions = authService.getAllSmartStudySessions(userId);
      const syncFlashcards = flashcardProgressService.getAllFlashcardProgress(userId);
      let hasLocalProgress =
        Object.values(syncSessions).some(s => Array.isArray(s.history) && s.history.length > 0) ||
        Object.keys(syncFlashcards).length > 0;
      if (!hasLocalProgress && hasRemoteProgressFiles) {
        const [asyncSessions, asyncFlashcards] = await Promise.all([
          authService.getAllSmartStudySessionsAsync(userId),
          flashcardProgressService.getAllFlashcardProgressAsync(userId),
        ]);
        hasLocalProgress =
          Object.values(asyncSessions).some(s => Array.isArray(s.history) && s.history.length > 0) ||
          Object.keys(asyncFlashcards).length > 0;
      }

      const hasRemoteKitsFiles = relevantRemoteFiles.some(
        f => f.name.startsWith('thea_kits_') || f.name.startsWith('thea_study_kits')
      );
      const hasRemoteMateriasFiles = relevantRemoteFiles.some(
        f => f.name.startsWith('thea_materias_') || f.name === 'thea_custom_materias.json'
      );
      const localMaterias = getStoredCustomMaterias(userId);
      const localDeletedMaterias = getDeletedCustomMaterias(userId);
      const hasLocalMaterias = localMaterias.length > 0 || Object.keys(localDeletedMaterias).length > 0;
      const hasRemoteAiSettings = relevantRemoteFiles.some(
        f => f.name === 'thea_ai_settings.json'
      );
      const hasRemotePodcastsFile = relevantRemoteFiles.some(
        f => f.name === `thea_podcasts_${userId}.json`
      );
      const hasAnyLocalPodcast = fastKits.some(
        k => Boolean(k.podcast && ((k.podcast.dialogue?.length || 0) > 0 || (k._podcastDialogueCount || 0) > 0))
      );
      const localAi = getAISettings();
      const hasLocalAiKeys = Boolean(localAi.apiKey?.trim() || localAi.groqApiKey?.trim());
      const hasRemoteFiles = relevantRemoteFiles.length > 0;
      const needsPull =
        (fastKits.length === 0 && hasRemoteKitsFiles) ||
        (!hasLocalProgress && hasRemoteProgressFiles) ||
        (!hasLocalMaterias && hasRemoteMateriasFiles) ||
        (!hasLocalAiKeys && hasRemoteAiSettings) ||
        (!hasAnyLocalPodcast && hasRemotePodcastsFile) ||
        (remoteMaxMs > 0 && remoteMaxMs > localWatermark) ||
        (hasRemoteFiles && localWatermark === 0);

      if (needsPull) {
        return await this.pullFromDrive(userId);
      }

      if (
        hasLocalMaterias &&
        computeMateriasDigest(localMaterias, localDeletedMaterias) !== getStoredSyncDigest('materias', userId)
      ) {
        this.scheduleMateriasSync(userId, 0);
      }

      if (
        currentState.status !== 'synced' ||
        currentState.filesSyncedCount !== rootFiles.length ||
        currentState.errorMessage !== null
      ) {
        updateState({
          status: 'synced',
          filesSyncedCount: rootFiles.length,
          errorMessage: null,
        });
      }
      return null;
    } catch (err: any) {
      const is401 = err?.message?.includes('401') || err?.message?.includes('TOKEN_EXPIRED') || err?.status === 401;
      if (is401) {
        this.clearAccessToken();
        if (retryOn401) {
          const refreshed = await this.attemptSilentTokenRefresh();
          if (refreshed) {
            return this.syncRemoteChangesIfNeeded(userId, true, false);
          }
        }
        markNeedsReauthIfPermanent('Tu sesión de Google Drive requiere reconexión.');
      } else if (err?.message?.includes('Failed to fetch') || err?.name === 'TypeError') {
        updateState({
          status: 'error',
          errorMessage: 'Sin conexión para verificar cambios en Google Drive.',
        });
      }
      return null;
    }
  },

  /**
   * Guarda el token de acceso con su tiempo de expiración en memoria RAM, LocalStorage e IndexedDB.
   */
  setAccessToken(token: string, expiresInSec: number = 3600): void {
    const expTime = Date.now() + expiresInSec * 1000;
    inMemoryAccessToken = token;
    inMemoryAccessTokenExp = expTime;
    try {
      safeLocalStorageSetItem(STORAGE_TOKEN_KEY, token);
      safeLocalStorageSetItem(STORAGE_TOKEN_EXP_KEY, expTime.toString());
    } catch {}
    saveSessionItem(STORAGE_TOKEN_KEY, token).catch(() => {});
    saveSessionItem(STORAGE_TOKEN_EXP_KEY, expTime.toString()).catch(() => {});
  },

  /**
   * Limpia el token de acceso local cuando Google reporta que expiró o fue revocado (401).
   */
  clearAccessToken(): void {
    inMemoryAccessToken = null;
    inMemoryAccessTokenExp = 0;
    try {
      localStorage.removeItem(STORAGE_TOKEN_KEY);
      localStorage.removeItem(STORAGE_TOKEN_EXP_KEY);
    } catch {}
    removeSessionItem(STORAGE_TOKEN_KEY).catch(() => {});
    removeSessionItem(STORAGE_TOKEN_EXP_KEY).catch(() => {});
  },

  /**
   * Desconecta la cuenta de Google y remueve los tokens locales e IndexedDB.
   */
  disconnect(): void {
    driveSessionGeneration++;
    pendingConflicts.clear();
    inFlightPullUser = null;
    inFlightPullPromise = null;
    isPullFromDriveInFlight = false;
    pendingPushToDriveKits = null;
    pendingPushToDriveUserId = null;
    pendingMateriasAfterInFlightUserId = null;
    latestUploadedServerModifiedMs = 0;
    if (proactiveRefreshTimer) {
      clearInterval(proactiveRefreshTimer);
      proactiveRefreshTimer = null;
    }
    if (globalDriveDebounceTimer) clearTimeout(globalDriveDebounceTimer);
    if (globalProgressDebounceTimer) clearTimeout(globalProgressDebounceTimer);
    if (globalMateriasDebounceTimer) clearTimeout(globalMateriasDebounceTimer);
    if (globalPodcastDebounceTimer) clearTimeout(globalPodcastDebounceTimer);
    globalDriveDebounceTimer = null;
    globalProgressDebounceTimer = null;
    globalMateriasDebounceTimer = null;
    globalPodcastDebounceTimer = null;
    globalDrivePendingKits = null;
    globalDrivePendingUserId = null;
    globalProgressPendingUserId = null;
    pendingMateriasUserId = null;
    pendingPodcastSyncUserId = null;
    pendingPodcastSyncKits = null;
    hasPendingAutoSync = hasPendingProgressSync = hasPendingMateriasSync = hasPendingPodcastSync = false;
    const token = inMemoryAccessToken || (typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_TOKEN_KEY) : null);
    const refreshToken = inMemoryRefreshToken || (typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_REFRESH_TOKEN_KEY) : null);
    if ((window as any).google?.accounts?.oauth2?.revoke) {
      try {
        if (token) (window as any).google.accounts.oauth2.revoke(token, () => {});
        if (refreshToken) (window as any).google.accounts.oauth2.revoke(refreshToken, () => {});
      } catch {
        // Ignorar fallo de revocación
      }
    }
    inMemoryAccessToken = null;
    inMemoryAccessTokenExp = 0;
    inMemoryRefreshToken = null;
    try {
      localStorage.removeItem(STORAGE_TOKEN_KEY);
      localStorage.removeItem(STORAGE_TOKEN_EXP_KEY);
      localStorage.removeItem(STORAGE_REFRESH_TOKEN_KEY);
      localStorage.removeItem(STORAGE_HAS_REFRESH_KEY);
      localStorage.removeItem(STORAGE_AUTH_TYPE_KEY);
      localStorage.removeItem(STORAGE_PROFILE_KEY);
      localStorage.removeItem(STORAGE_LAST_SYNC_KEY);
      localStorage.removeItem(STORAGE_CLIENT_SECRET_KEY);
      localStorage.removeItem(STORAGE_CLIENT_ID_KEY);
    } catch {}

    removeSessionItem(STORAGE_TOKEN_KEY).catch(() => {});
    removeSessionItem(STORAGE_TOKEN_EXP_KEY).catch(() => {});
    removeSessionItem(STORAGE_REFRESH_TOKEN_KEY).catch(() => {});
    removeSessionItem(STORAGE_HAS_REFRESH_KEY).catch(() => {});
    removeSessionItem(STORAGE_AUTH_TYPE_KEY).catch(() => {});
    removeSessionItem(STORAGE_PROFILE_KEY).catch(() => {});
    removeSessionItem(STORAGE_LAST_SYNC_KEY).catch(() => {});
    removeSessionItem(STORAGE_CLIENT_SECRET_KEY).catch(() => {});
    removeSessionItem(STORAGE_CLIENT_ID_KEY).catch(() => {});
    if (typeof fetch !== 'undefined') {
      fetch('/api/auth/google/token', { method: 'DELETE', credentials: 'same-origin' }).catch(() => {});
    }

    // Limpiar digests sincronizados y APIs locales por privacidad al desconectar/cerrar sesión (sin borrar de Drive)
    lastSyncedProgressDigests.clear();
    lastSyncedKitsDigests.clear();
    lastSyncedMateriasDigests.clear();
    lastSyncedPodcastsFileDigests.clear();
    lastSyncedTombstonesDigests.clear();
    knownUploadedDriveAssetIds.clear();
    cachedDriveAssetsByRawId.clear();
    cachedDriveAssetsTimestamp = 0;
    lastSyncedUsersDigest = null;
    lastSyncedAIDigest = null;
    lastSyncedPodcastDigest = null;
    lastRemoteCheckTime = 0;
    lastSilentRefreshOutcome = 'no_refresh_session';
    if (cachedServerlessStatus) {
      cachedServerlessStatus = { ...cachedServerlessStatus, hasRefreshCookie: false };
    }
    resetAISettingsToDefault();

    updateState({
      status: 'unlinked',
      userEmail: null,
      userName: null,
      avatarUrl: null,
      lastSyncTime: null,
      errorMessage: null,
      filesSyncedCount: 0,
      hasRefreshToken: false,
      authType: undefined,
    });
  },

  /**
   * Pre-carga Google Identity Services y el estado serverless en segundo plano
   * para conservar el gesto de usuario síncrono al abrir el popup OAuth.
   */
  async preloadGsi(): Promise<void> {
    await Promise.all([
      ensureGsiLoaded().catch(() => {}),
      this.checkServerlessStatus().catch(() => {}),
    ]);
  },

  /**
   * Dispara la solicitud de autorización de Google respetando el flujo preferido
   * (Authorization Code con refresh_token de 6 meses si el servidor está configurado).
   */
  async launchDirectAuthPopup(): Promise<string> {
    return this.requestGoogleAccess();
  },

  /**
   * Flujo implícito popup directo con Google Identity Services (fallback cuando no hay backend configurado).
   */
  async requestGoogleAccessImplicit(clientId: string): Promise<string> {
    if (!(window as any).google?.accounts?.oauth2) {
      await ensureGsiLoaded();
    }

    return new Promise((resolve, reject) => {
      let isResolved = false;
      try {
        const client = (window as any).google.accounts.oauth2.initTokenClient({
          client_id: clientId,
          scope: 'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.profile https://www.googleapis.com/auth/userinfo.email',
          prompt: 'select_account',
          callback: (response: any) => {
            if (isResolved) return;
            if (response.error) {
              isResolved = true;
              console.error('[GoogleDriveService] Error en popup OAuth:', response);
              updateState({ status: 'error', errorMessage: `Error de autenticación: ${response.error}` });
              reject(new Error(response.error));
              return;
            }

            if (response.access_token) {
              isResolved = true;
              const expiresIn = response.expires_in ? parseInt(response.expires_in, 10) : 3600;
              this.setAccessToken(response.access_token, expiresIn);
              this.setAuthType('client_implicit');
              resolve(response.access_token);
            } else {
              isResolved = true;
              reject(new Error('No se recibió token de acceso de Google.'));
            }
          },
          error_callback: (err: any) => {
            if (isResolved) return;
            isResolved = true;
            console.error('[GoogleDriveService] Error callback GIS:', err);
            const isPopupBlocked = err?.type === 'popup_failed_to_open' ||
              err?.type === 'popup_closed_by_user' ||
              err?.message?.includes('popup');
            if (isPopupBlocked) {
              updateState({
                status: 'error',
                errorMessage: 'El navegador bloqueó la ventana emergente de Google. Haz clic en el icono de ventana bloqueada en la barra de direcciones de tu navegador y permite las ventanas emergentes.'
              });
              reject(new Error('POPUP_BLOCKED'));
              return;
            }
            updateState({ status: 'error', errorMessage: err?.message || 'Ventana de inicio de sesión cerrada o cancelada.' });
            reject(err);
          },
        });

        client.requestAccessToken();
      } catch (err: any) {
        if (!isResolved) {
          isResolved = true;
          console.error('[GoogleDriveService] Excepción al invocar initTokenClient:', err);
          updateState({ status: 'error', errorMessage: err?.message || 'Error al inicializar sesión con Google.' });
          reject(err);
        }
      }
    });
  },

  /**
   * Inicia el flujo OAuth con Google.
   * Utiliza de manera preferente el Authorization Code Flow con backend serverless y refresh_token permanente.
   * Si el backend o el client_secret no están disponibles, realiza fallback transparente al flujo implícito.
   */
  async requestGoogleAccess(): Promise<string> {
    if (pendingOAuthPromise) {
      return pendingOAuthPromise;
    }

    const now = Date.now();
    if (now - lastOAuthAttemptTime < 2500) {
      throw new Error('Petición de conexión con Google muy reciente. Espera unos segundos.');
    }
    lastOAuthAttemptTime = now;

    const executeAuth = async (): Promise<string> => {
      const clientId = this.getClientId();
      if (!clientId) {
        updateState({ status: 'needs_client_id', errorMessage: 'Configura tu Google Client ID para continuar.' });
        throw new Error('CLIENT_ID_MISSING');
      }

      if (!(window as any).google?.accounts?.oauth2) {
        await ensureGsiLoaded();
      }

      const serverlessStatus = cachedServerlessStatus || await this.checkServerlessStatus();
      const canUseServerless = Boolean(serverlessStatus.available && serverlessStatus.hasClientSecret);

      if (canUseServerless && (window as any).google?.accounts?.oauth2?.initCodeClient) {
        try {
          return await new Promise<string>((resolve, reject) => {
            let isResolved = false;
            try {
              const codeClient = (window as any).google.accounts.oauth2.initCodeClient({
                client_id: clientId,
                scope: 'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.profile https://www.googleapis.com/auth/userinfo.email',
                ux_mode: 'popup',
                prompt: 'select_account consent',
                include_granted_scopes: true,
                callback: async (response: any) => {
                  if (isResolved) return;
                  if (response.error) {
                    console.error('[GoogleDriveService] Error en code popup:', response);
                    if (response.error === 'popup_closed_by_user') {
                      isResolved = true;
                      reject(new Error('Ventana de inicio de sesión cerrada por el usuario.'));
                      return;
                    }
                    isResolved = true;
                    reject(new Error(response.error));
                    return;
                  }

                  if (response.code) {
                    try {
                      const exchangeRes = await fetch('/api/auth/google/token', {
                        method: 'POST',
                        credentials: 'same-origin',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                          code: response.code,
                          redirect_uri: 'postmessage',
                        }),
                      });

                      const data = await exchangeRes.json();
                      if (exchangeRes.status === 503 || data?.code === 'SERVER_OAUTH_UNCONFIGURED') {
                        isResolved = true;
                        this.requestGoogleAccessImplicit(clientId).then(resolve).catch(reject);
                        return;
                      }
                      if (!exchangeRes.ok || !data.success || !data.access_token) {
                        throw new Error(data.error || 'No se pudo canjear el código de autorización.');
                      }

                      const expiresIn = data.expires_in ? parseInt(data.expires_in, 10) : 3600;
                      this.setAccessToken(data.access_token, expiresIn);
                      const gotRefresh = Boolean(data.has_refresh_token || data.refresh_token);
                      if (gotRefresh) {
                        this.setHasRefreshSession(true);
                        this.setAuthType('serverless_refresh');
                        lastSilentRefreshOutcome = 'ok';
                        if (cachedServerlessStatus) {
                          cachedServerlessStatus = { ...cachedServerlessStatus, hasRefreshCookie: true };
                        }
                      } else {
                        this.setHasRefreshSession(false);
                        this.setAuthType('client_implicit');
                      }
                      isResolved = true;
                      resolve(data.access_token);
                    } catch (exchangeErr: any) {
                      console.warn('[GoogleDriveService] Error en canje serverless:', exchangeErr);
                      isResolved = true;
                      reject(exchangeErr);
                    }
                  } else {
                    isResolved = true;
                    reject(new Error('No se recibió código de autorización.'));
                  }
                },
                error_callback: (err: any) => {
                  if (isResolved) return;
                  isResolved = true;
                  console.warn('[GoogleDriveService] Error callback initCodeClient:', err);
                  const isPopupBlocked = err?.type === 'popup_failed_to_open' ||
                    err?.type === 'popup_closed_by_user' ||
                    err?.error === 'popup_closed_by_user' ||
                    err?.message?.includes('popup');
                  if (isPopupBlocked) {
                    updateState({
                      status: 'error',
                      errorMessage: 'Ventana de inicio de sesión de Google cerrada o bloqueada por el navegador.'
                    });
                    reject(new Error('POPUP_BLOCKED'));
                    return;
                  }
                  updateState({
                    status: 'error',
                    errorMessage: err?.message || 'Error de autenticación con Google.'
                  });
                  reject(err);
                },
              });

              codeClient.requestCode();
            } catch (initErr) {
              console.warn('[GoogleDriveService] Error al instanciar initCodeClient, fallback a implícito:', initErr);
              if (!isResolved) {
                isResolved = true;
                this.requestGoogleAccessImplicit(clientId).then(resolve).catch(reject);
              }
            }
          });
        } catch (codeErr) {
          console.warn('[GoogleDriveService] Error en flujo code:', codeErr);
          throw codeErr;
        }
      }

      return this.requestGoogleAccessImplicit(clientId);
    };

    pendingOAuthPromise = executeAuth().finally(() => {
      pendingOAuthPromise = null;
    });

    return pendingOAuthPromise;
  },

  /**
   * Obtiene la información del perfil del usuario logueado en Google.
   */
  async fetchUserProfile(accessToken: string): Promise<{ id: string; email: string; name: string; avatarUrl?: string }> {
    const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    if (!res.ok) {
      throw new Error(`Error al obtener perfil de Google (${res.status})`);
    }

    const data = await res.json();
    const profile = {
      id: data.sub,
      email: data.email,
      name: data.name || data.email,
      avatarUrl: data.picture,
    };

    safeLocalStorageSetItem(STORAGE_PROFILE_KEY, JSON.stringify(profile));
    saveSessionItem(STORAGE_PROFILE_KEY, profile).catch(() => {});
    updateState({
      userEmail: profile.email,
      userName: profile.name,
      avatarUrl: profile.avatarUrl || null,
    });

    return profile;
  },

  /**
   * Flujo unificado: Iniciar sesión con Google, vincular la cuenta en Contrareloj Study y sincronizar datos.
   * Admite callback para cerrar el modal de forma instantánea tan pronto se autoriza la cuenta de Google.
   */
  async loginAndSync(
    onFastAuthenticated?: (user: User, localOrFastKits: StudyKit[]) => void,
    skipSilentRefresh: boolean = false
  ): Promise<{ user: User; kits: StudyKit[] | null }> {
    updateState({ status: 'syncing', errorMessage: null });
    try {
      let token = this.getValidAccessToken();
      if (!token && !skipSilentRefresh && this.hasRefreshSession()) {
        token = await this.attemptSilentTokenRefresh();
      }
      if (!token) {
        token = await this.requestGoogleAccess();
      }

      let profile;
      try {
        profile = await this.fetchUserProfile(token);
      } catch (profErr: any) {
        if (profErr?.message?.includes('401') || profErr?.status === 401) {
          this.clearAccessToken();
          token = await this.requestGoogleAccess();
          profile = await this.fetchUserProfile(token);
        } else {
          throw profErr;
        }
      }

      const authRes = await authService.loginWithGoogle(profile);

      if (!authRes.success || !authRes.user) {
        throw new Error(authRes.error || 'No se pudo vincular la cuenta local.');
      }

      // Si se proporcionó callback, notificar de inmediato para cerrar el modal y mostrar el dashboard sin demoras
      if (onFastAuthenticated) {
        const localKits = authService.getUserKits(authRes.user.id);
        onFastAuthenticated(authRes.user, localKits);
      }

      // Sincronizar hacia abajo desde la nube
      const pulledKits = await this.pullFromDrive(authRes.user.id);

      return {
        user: authRes.user,
        kits: pulledKits,
      };
    } catch (err: any) {
      if (err?.message !== 'CLIENT_ID_MISSING') {
        const is401 = err?.message?.includes('401') || err?.message?.includes('TOKEN_EXPIRED') || err?.status === 401;
        if (is401) {
          this.clearAccessToken();
          updateState({
            status: 'needs_reauth',
            errorMessage: 'Sesión de Google Drive expirada. Haz clic en Reconectar Cuenta.',
          });
        } else {
          const isBlocked = err?.message === 'POPUP_BLOCKED' ||
            err?.type === 'popup_failed_to_open' ||
            String(err?.message || '').toLowerCase().includes('popup');
          const errorMsg = isBlocked
            ? 'El navegador bloqueó la ventana emergente. Por favor permite las ventanas emergentes en la barra de direcciones para conectar tu cuenta de Google.'
            : (err?.message || 'Error al sincronizar con Google Drive.');
          updateState({ status: 'error', errorMessage: errorMsg });
        }
      }
      throw err;
    }
  },

  /**
   * Busca o crea una carpeta en Google Drive por nombre.
   */
  async getOrCreateFolder(token: string, folderName: string, parentFolderId?: string): Promise<string> {
    const escDriveQuery = (s: string) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    let q = `mimeType = 'application/vnd.google-apps.folder' and name = '${escDriveQuery(folderName)}' and trashed = false`;
    if (folderName === DRIVE_ROOT_FOLDER && !parentFolderId) {
      q = `mimeType = 'application/vnd.google-apps.folder' and (name = '${escDriveQuery(DRIVE_ROOT_FOLDER)}' or name = '${escDriveQuery(LEGACY_DRIVE_ROOT_FOLDER)}') and trashed = false`;
    }
    if (parentFolderId) {
      q += ` and '${escDriveQuery(parentFolderId)}' in parents`;
    }

    const searchUrl = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name)`;
    const searchRes = await fetch(searchUrl, {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (!searchRes.ok) throw new Error(`Error al buscar la carpeta en Drive (${searchRes.status}).`);
    const search = await searchRes.json();
    if (!Array.isArray(search.files)) throw new Error('Respuesta incompleta al buscar la carpeta de Drive.');
    if (search.files.length > 0) return search.files[0].id;

    // Crear carpeta si no existe
    const createBody: { name: string; mimeType: string; parents?: string[] } = {
      name: folderName,
      mimeType: 'application/vnd.google-apps.folder',
    };
    if (parentFolderId) {
      createBody.parents = [parentFolderId];
    }

    const createRes = await fetch('https://www.googleapis.com/drive/v3/files', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(createBody),
    });

    if (!createRes.ok) {
      if (createRes.status === 401) {
        this.clearAccessToken();
        throw new Error('TOKEN_EXPIRED_401');
      }
      throw new Error(`No se pudo crear la carpeta '${folderName}' en Google Drive (${createRes.status})`);
    }

    const folderData = await createRes.json();
    return folderData.id;
  },

  /**
   * Busca un archivo por nombre dentro de una carpeta específica.
   */
  async findFileInFolder(token: string, folderId: string, fileName: string): Promise<{ id: string; name: string } | null> {
    const escDriveQuery = (s: string) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    const q = `name = '${escDriveQuery(fileName)}' and '${escDriveQuery(folderId)}' in parents and trashed = false`;
    const searchUrl = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name)`;
    const res = await fetch(searchUrl, {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (res.status === 401) {
      this.clearAccessToken();
      throw new Error('TOKEN_EXPIRED_401');
    }

    if (!res.ok) throw new Error(`Error al buscar el archivo en Drive (${res.status}).`);
    const data = await res.json();
    if (!Array.isArray(data.files)) throw new Error('Respuesta incompleta al buscar el archivo de Drive.');
    if (data.files.length > 0) {
      return data.files[0];
    }
    return null;
  },

  /**
   * Escribe o actualiza un archivo JSON en una carpeta de Google Drive.
   * Si se proporciona `knownExistingFileId` (obtenido de `listFilesInFolder`), omite la llamada `findFileInFolder`.
   */
  async uploadOrUpdateJson(
    token: string,
    folderId: string,
    fileName: string,
    jsonData: any,
    knownExistingFileId?: string
  ): Promise<string> {
    const existing = knownExistingFileId
      ? { id: knownExistingFileId, name: fileName }
      : await this.findFileInFolder(token, folderId, fileName);
    const jsonStr = JSON.stringify(jsonData);

    if (existing) {
      // Actualizar archivo existente pidiendo modifiedTime exacto del servidor de Drive
      const updateUrl = `https://www.googleapis.com/upload/drive/v3/files/${existing.id}?uploadType=media&fields=id,modifiedTime`;
      const res = await fetch(updateUrl, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json; charset=UTF-8',
        },
        body: jsonStr,
      });

      if (!res.ok) {
        if (res.status === 401) {
          this.clearAccessToken();
          throw new Error('TOKEN_EXPIRED_401');
        }
        throw new Error(`Error al actualizar ${fileName} en Drive (${res.status})`);
      }
      try {
        const resData = await res.json();
        recordUploadServerModifiedTime(resData?.modifiedTime);
      } catch {}
      return existing.id;
    }

    // Subir nuevo archivo multipart
    const boundary = '-------314159265358979323846';
    const delimiter = `\r\n--${boundary}\r\n`;
    const closeDelimiter = `\r\n--${boundary}--`;

    const metadata = {
      name: fileName,
      parents: [folderId],
      mimeType: 'application/json',
    };

    const multipartRequestBody =
      delimiter +
      'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
      JSON.stringify(metadata) +
      delimiter +
      'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
      jsonStr +
      closeDelimiter;

    const res = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,modifiedTime', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartRequestBody,
    });

    if (!res.ok) {
      throw new Error(`Error al subir ${fileName} a Drive (${res.status})`);
    }

    const data = await res.json();
    recordUploadServerModifiedTime(data?.modifiedTime);
    return data.id;
  },

  /**
   * Lee y parsea el contenido de un archivo JSON desde Google Drive.
   */
  async readJsonFromDrive<T = any>(token: string, fileId: string, signal?: AbortSignal): Promise<T> {
    const url = `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`;
    const download = () => fetch(url, { signal, headers: { Authorization: `Bearer ${token}` } });
    let res = await download();
    if (res.status === 429 || res.status >= 500) {
      await new Promise(resolve => setTimeout(resolve, 500));
      res = await download();
    }
    if (!res.ok) {
      if (res.status === 401) {
        this.clearAccessToken();
        throw new Error('TOKEN_EXPIRED_401');
      }
      throw new Error(`Error al leer archivo de Drive (${res.status})`);
    }

    return (await res.json()) as T;
  },

  /**
   * Sube o actualiza un archivo binario (ej. paquete ZIP de imágenes) en Google Drive.
   */
  async uploadOrUpdateBinary(
    token: string,
    folderId: string,
    fileName: string,
    bytes: Uint8Array,
    mimeType: string = 'application/zip'
  ): Promise<string> {
    const existing = await this.findFileInFolder(token, folderId, fileName);
    const payloadBlob = new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], { type: mimeType });

    if (existing) {
      const updateUrl = `https://www.googleapis.com/upload/drive/v3/files/${existing.id}?uploadType=media&fields=id,modifiedTime`;
      const res = await fetch(updateUrl, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': mimeType,
        },
        body: payloadBlob,
      });

      if (!res.ok) {
        if (res.status === 401) {
          this.clearAccessToken();
          throw new Error('TOKEN_EXPIRED_401');
        }
        throw new Error(`Error al actualizar binario ${fileName} en Drive (${res.status})`);
      }
      try {
        const resData = await res.json();
        recordUploadServerModifiedTime(resData?.modifiedTime);
      } catch {}
      return existing.id;
    }

    const metadata = {
      name: fileName,
      parents: [folderId],
      mimeType,
    };

    // Drive espera multipart/related, con metadatos antes de los bytes sin codificar.
    const boundary = 'drive_' + crypto.randomUUID();
    const body = new Blob([
      '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n',
      JSON.stringify(metadata),
      '\r\n--' + boundary + '\r\nContent-Type: ' + mimeType + '\r\n\r\n',
      payloadBlob, '\r\n--' + boundary + '--\r\n',
    ]);

    const res = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,modifiedTime', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'multipart/related; boundary=' + boundary,
      },
      body,
    });

    if (!res.ok) {
      if (res.status === 401) {
        this.clearAccessToken();
        throw new Error('TOKEN_EXPIRED_401');
      }
      throw new Error(`Error al subir binario ${fileName} a Drive (${res.status})`);
    }

    const data = await res.json();
    recordUploadServerModifiedTime(data?.modifiedTime);
    return data.id;
  },

  /**
   * Asigna permiso público de solo lectura (anyone: reader) a un archivo compartido en Drive.
   */
  async setFilePublicReadable(token: string, fileId: string): Promise<boolean> {
    try {
      const permRes = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}/permissions?supportsAllDrives=true`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          role: 'reader',
          type: 'anyone',
          allowFileDiscovery: false,
        }),
      });
      if (!permRes.ok) {
        console.warn('[GoogleDriveService] Aviso de permiso público de Drive:', await permRes.text());
        return false;
      }
      return true;
    } catch (permErr) {
      console.warn('[GoogleDriveService] Aviso asignando permiso público de Drive:', permErr);
      return false;
    }
  },

  /**
   * Descarga un archivo binario desde Google Drive con el token OAuth activo.
   */
  async downloadBinaryFromDrive(token: string, fileId: string, signal?: AbortSignal): Promise<Uint8Array> {
    const url = `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      if (res.status === 401) {
        this.clearAccessToken();
        throw new Error('TOKEN_EXPIRED_401');
      }
      throw new Error(`Error descargando binario de Drive (${res.status})`);
    }
    return new Uint8Array(await res.arrayBuffer());
  },

  /**
   * Sube una imagen individual a la subcarpeta 'assets/' de Drive de forma directa sin búsquedas redundantes.
   */
  async uploadAssetDirectly(token: string, assetsFolderId: string, asset: DocumentAsset, retries = 2): Promise<string | null> {
    if (!asset.id || !asset.dataUrl) return null;

    if (inFlightAssetUploads.has(asset.id)) {
      return null;
    }
    inFlightAssetUploads.add(asset.id);

    try {
      const blob = dataUrlToBlob(asset.dataUrl);
      const extension = blob.type.includes('png') ? 'png' : 'jpg';
      const fileName = `${asset.id}.${extension}`;

      const metadata = {
        name: fileName,
        parents: [assetsFolderId],
        mimeType: blob.type,
      };

      const boundary = '-------thea_boundary_asset_part';
      const metadataPart = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: ${blob.type}\r\n\r\n`;
      const footerPart = `\r\n--${boundary}--`;

      const fullBlob = new Blob([metadataPart, blob, footerPart], {
        type: `multipart/related; boundary=${boundary}`,
      });

      let attempt = 0;
      while (attempt <= retries) {
        const res = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
          },
          body: fullBlob,
        });

        if (res.status === 401) {
          this.clearAccessToken();
          throw new Error('TOKEN_EXPIRED_401');
        }

        if ((res.status === 429 || res.status >= 500) && attempt < retries) {
          await new Promise(r => setTimeout(r, 600 * Math.pow(2, attempt)));
          attempt++;
          continue;
        }

        if (!res.ok) {
          console.warn(`[GoogleDriveService] No se pudo subir activo directo ${asset.id} (${res.status})`);
          return null;
        }

        const fileData = await res.json();
        if (fileData?.id) {
          knownUploadedDriveAssetIds.add(asset.id);
          if (cachedDriveAssetsTimestamp > 0) {
            cachedDriveAssetsByRawId.set(asset.id, {
              id: fileData.id,
              name: fileName,
              modifiedTime: new Date().toISOString(),
            });
          }
        }
        return fileData.id;
      }
      return null;
    } catch (err) {
      console.warn(`[GoogleDriveService] Error en subida directa de activo ${asset.id}:`, err);
      return null;
    } finally {
      inFlightAssetUploads.delete(asset.id);
    }
  },

  /**
   * Sube una imagen individual a la subcarpeta 'assets/' de Drive comprobando primero si existe.
   */
  async uploadAssetFile(token: string, assetsFolderId: string, asset: DocumentAsset): Promise<string | null> {
    if (!asset.id || !asset.dataUrl) return null;

    const blob = dataUrlToBlob(asset.dataUrl);
    const extension = blob.type.includes('png') ? 'png' : 'jpg';
    const fileName = `${asset.id}.${extension}`;

    const existing = await this.findFileInFolder(token, assetsFolderId, fileName);
    if (existing) {
      return existing.id;
    }

    return this.uploadAssetDirectly(token, assetsFolderId, asset);
  },

  /**
   * Descarga un archivo de imagen desde Drive y lo convierte a DataURL con reintentos exponenciales.
   */
  async downloadAssetDataUrl(token: string, fileId: string, retries = 2): Promise<string> {
    const url = `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`;
    let attempt = 0;
    while (attempt <= retries) {
      try {
        const res = await fetch(url, {
          headers: { Authorization: `Bearer ${token}` },
        });

        if (res.status === 401) {
          this.clearAccessToken();
          throw new Error('TOKEN_EXPIRED_401');
        }

        if ((res.status === 429 || res.status >= 500) && attempt < retries) {
          await new Promise(r => setTimeout(r, 400 * Math.pow(2, attempt)));
          attempt++;
          continue;
        }

        if (!res.ok) {
          throw new Error(`Error al descargar activo ${fileId} (${res.status})`);
        }

        const blob = await res.blob();
        return await blobToDataUrl(blob);
      } catch (err: any) {
        if (err?.message === 'TOKEN_EXPIRED_401' || attempt >= retries) {
          throw err;
        }
        await new Promise(r => setTimeout(r, 400 * Math.pow(2, attempt)));
        attempt++;
      }
    }
    throw new Error(`Error al descargar activo ${fileId}`);
  },

  /**
   * Lista todos los archivos dentro de una carpeta en Google Drive con soporte de paginación completa
   * e incluyendo modifiedTime para detección instantánea de cambios entre dispositivos.
   */
  async listFilesInFolder(token: string, folderId: string): Promise<DriveFile[]> {
    const allFiles: DriveFile[] = [];
    let pageToken: string | undefined = undefined;
    let pageCount = 0;

    do {
      const q = `'${folderId}' in parents and trashed = false`;
      let url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=nextPageToken,files(id,name,modifiedTime,version)&pageSize=1000`;
      if (pageToken) {
        url += `&pageToken=${encodeURIComponent(pageToken)}`;
      }

      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (res.status === 401) {
        this.clearAccessToken();
        throw new Error('TOKEN_EXPIRED_401');
      }

      if (!res.ok) throw new Error(`Error al listar archivos de Drive (${res.status}).`);

      const data = await res.json();
      if (!Array.isArray(data.files)) throw new Error('Lista de archivos de Drive incompleta.');
      allFiles.push(...data.files);
      pageToken = data.nextPageToken;
      pageCount++;
    } while (pageToken && pageCount < 50);

    if (pageToken) throw new Error('La lista de Drive supera el máximo de páginas por sincronización.');
    return allFiles;
  },

  /**
   * Sincroniza activos visuales de forma asíncrona en segundo plano sin congelar la interfaz.
   */
  async syncAssetsInBackground(token: string, rootFolderId: string): Promise<void> {
    try {
      const assetsFolderId = await this.getOrCreateFolder(token, DRIVE_ASSETS_FOLDER, rootFolderId);
      const driveAssetFiles = await this.listFilesInFolder(token, assetsFolderId);

      if (driveAssetFiles.length === 0) return;

      const dedupedByRawId = deduplicateDriveAssetFiles(driveAssetFiles);
      cachedDriveAssetsByRawId.clear();
      dedupedByRawId.forEach((file, rawId) => {
        cachedDriveAssetsByRawId.set(rawId, file);
        knownUploadedDriveAssetIds.add(rawId);
      });
      cachedDriveAssetsTimestamp = Date.now();

      const localAssetKeys = await getAllStoredAssetKeys();
      const localIds = new Set(localAssetKeys);
      const assetsToDownload: Array<{ id: string; name: string; modifiedTime?: string }> = [];
      dedupedByRawId.forEach((file, rawId) => {
        if (!localIds.has(rawId)) {
          assetsToDownload.push(file);
        }
      });

      if (assetsToDownload.length === 0) return;

      // Limitar la descarga en segundo plano a un máximo de 8 activos por ciclo para no saturar memoria ni ancho de banda
      const MAX_BG_DOWNLOADS = 8;
      const cappedList = assetsToDownload.slice(0, MAX_BG_DOWNLOADS);
      const BATCH_SIZE = 4;
      let hasNewSyncedAssets = false;

      for (let i = 0; i < cappedList.length; i += BATCH_SIZE) {
        const batch = cappedList.slice(i, i + BATCH_SIZE);
        const downloadedBatch = await Promise.all(
          batch.map(async (file): Promise<DocumentAsset | null> => {
            const rawId = file.name.replace(/\.[^/.]+$/, '');
            try {
              const dataUrl = await this.downloadAssetDataUrl(token, file.id);
              return {
                id: rawId,
                type: 'image',
                dataUrl,
              };
            } catch (dlErr) {
              console.warn(`[GoogleDriveService] Error descargando activo ${file.name}:`, dlErr);
              return null;
            }
          })
        );

        const validAssets = downloadedBatch.filter((a): a is DocumentAsset => a !== null);
        if (validAssets.length > 0) {
          await saveAssetsToIndexedDB(validAssets);
          hasNewSyncedAssets = true;
        }
      }

      // Notificar una sola vez al concluir la tanda para evitar re-hidrataciones en cascada
      if (hasNewSyncedAssets && typeof window !== 'undefined') {
        window.dispatchEvent(new Event('thea_assets_synced'));
      }
    } catch (e) {
      console.warn('[GoogleDriveService] Error en syncAssetsInBackground:', e);
    }
  },

  /**
   * Descarga de forma prioritaria los activos de un kit específico desde Google Drive si faltan localmente.
   * Utiliza lotes inteligentes de 6 en paralelo con reintentos exponenciales para no saturar la red.
   */
  async prioritizeAssetsDownload(
    assetIds: string[],
    onProgress?: (completed: number, total: number) => void
  ): Promise<Map<string, DocumentAsset>> {
    const result = new Map<string, DocumentAsset>();
    if (!assetIds || assetIds.length === 0) return result;

    let token = this.getValidAccessToken();
    if (!token && this.isLinked()) {
      token = await this.attemptSilentTokenRefresh();
    }
    if (!token) return result;

    try {
      const now = Date.now();
      let dedupedByRawId = cachedDriveAssetsByRawId;
      const cacheIsFresh = dedupedByRawId.size > 0 && (now - cachedDriveAssetsTimestamp < DRIVE_ASSETS_LIST_CACHE_TTL_MS);
      const uniqueAssetIds = Array.from(new Set(assetIds.filter(Boolean)));
      const hasUncachedTarget = cacheIsFresh && uniqueAssetIds.some(id => !dedupedByRawId.has(id));

      if (!cacheIsFresh || hasUncachedTarget) {
        const rootFolderId = await this.getOrCreateFolder(token, DRIVE_ROOT_FOLDER);
        const assetsFolderId = await this.getOrCreateFolder(token, DRIVE_ASSETS_FOLDER, rootFolderId);
        const driveAssetFiles = await this.listFilesInFolder(token, assetsFolderId);
        dedupedByRawId = deduplicateDriveAssetFiles(driveAssetFiles);
        cachedDriveAssetsByRawId.clear();
        dedupedByRawId.forEach((file, rawId) => {
          cachedDriveAssetsByRawId.set(rawId, file);
          knownUploadedDriveAssetIds.add(rawId);
        });
        cachedDriveAssetsTimestamp = Date.now();
      }

      const filesToDownload: Array<{ id: string; name: string; modifiedTime?: string }> = [];
      for (const rawId of uniqueAssetIds) {
        const match = dedupedByRawId.get(rawId);
        if (match) filesToDownload.push(match);
      }

      if (filesToDownload.length === 0) return result;

      const BATCH_SIZE = 6;
      let completedCount = 0;

      for (let i = 0; i < filesToDownload.length; i += BATCH_SIZE) {
        const batch = filesToDownload.slice(i, i + BATCH_SIZE);
        const downloaded = await Promise.all(
          batch.map(async (file): Promise<DocumentAsset | null> => {
            const rawId = file.name.replace(/\.[^/.]+$/, '');
            try {
              const dataUrl = await this.downloadAssetDataUrl(token, file.id);
              return {
                id: rawId,
                type: 'image',
                dataUrl,
              };
            } catch (e) {
              console.warn(`[GoogleDriveService] Error descargando activo prioritario ${file.name}:`, e);
              return null;
            }
          })
        );

        const valid = downloaded.filter((a): a is DocumentAsset => a !== null);
        if (valid.length > 0) {
          await saveAssetsToIndexedDB(valid);
          for (const a of valid) {
            result.set(a.id, a);
          }
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new Event('thea_assets_synced'));
          }
        }

        completedCount += batch.length;
        onProgress?.(completedCount, filesToDownload.length);

        if (i + BATCH_SIZE < filesToDownload.length) {
          await new Promise(r => setTimeout(r, 60));
        }
      }
    } catch (err) {
      console.warn('[GoogleDriveService] Error en prioritizeAssetsDownload:', err);
    }

    return result;
  },

  /**
   * Descarga el estado completo guardado en Google Drive y lo restaura localmente con fusión por timestamps
   * y tombstones de eliminaciones para kits y materias.
   */
  async pullFromDrive(userId: string, retryOn401: boolean = true): Promise<StudyKit[] | null> {
    if (!isActiveDriveUser(userId)) return null;
    const generation = driveSessionGeneration;
    if (isPullFromDriveInFlight && inFlightPullPromise && inFlightPullUser === userId) {
      return inFlightPullPromise;
    }

    let token = this.getValidAccessToken();
    if (!token && this.isLinked()) {
      token = await this.attemptSilentTokenRefresh();
    }
    if (!token) {
      markNeedsReauthIfPermanent('Tu sesión de Google Drive ha expirado. Reconecta tu cuenta para sincronizar.');
      return null;
    }

    isPullFromDriveInFlight = true;
    inFlightPullUser = userId;
    updateState({ status: 'syncing', errorMessage: null });

    inFlightPullPromise = (async (): Promise<StudyKit[] | null> => {
      try {
        const rootFolderId = await this.getOrCreateFolder(token!, DRIVE_ROOT_FOLDER);

        // 1. Obtener todos los archivos en la carpeta raíz en UNA sola llamada de red (con modifiedTime)
        const rootFiles = await this.listFilesInFolder(token!, rootFolderId);
        const rootFilesMap = new Map<string, { id: string; name: string; modifiedTime?: string }>();
        for (const f of rootFiles) {
          rootFilesMap.set(f.name, f);
        }

        const allKitsFiles = rootFiles.filter(f =>
          f.name.startsWith('thea_kits_') || f.name === 'thea_study_kits.json' || f.name === 'thea_study_kits_v2.json'
        );
        allKitsFiles.sort((a, _b) => (a.name === `thea_kits_${userId}.json` ? -1 : 1));

        // Descargar TODOS los archivos de progreso de todos los dispositivos en orden cronológico ascendente
        const allProgressFiles = sortProgressFilesChronologically(rootFiles, userId);

        const allMateriasFiles = rootFiles.filter(f =>
          f.name.startsWith('thea_materias_') || f.name === 'thea_custom_materias.json'
        );
        allMateriasFiles.sort((a, _b) => (a.name === `thea_materias_${userId}.json` ? -1 : 1));

        const deletedKitsFile = rootFilesMap.get(DELETED_KITS_DRIVE_FILE);
        const usersFile = rootFilesMap.get('thea_auth_users.json');
        const aiSettingsFile = rootFilesMap.get('thea_ai_settings.json');
        const userPodcastsFileName = `thea_podcasts_${userId}.json`;
        const podcastsFile = rootFilesMap.get(userPodcastsFileName);
        const userPodcastSettingsFileName = `thea_podcast_settings_${userId}.json`;
        const podcastSettingsFile = rootFilesMap.get(userPodcastSettingsFileName) ||
                                    Array.from(rootFilesMap.values()).find(f => f.name.startsWith('thea_podcast_settings'));

        // 2. Descargar todos los archivos esenciales en paralelo ultrarrápido
        const [remoteDeletedPayload, remoteUsers, pulledKitsLists, pulledProgressList, remoteAISettings, remotePodcastSettings, pulledMateriasList, remotePodcastsPayload] = await Promise.all([
          deletedKitsFile ? readSyncFile<any>(token!, deletedKitsFile) : null,
          usersFile ? readSyncFile<any[]>(token!, usersFile) : null,
          Promise.all(allKitsFiles.map(f => readSyncFile<StudyKit[]>(token!, f))),
          Promise.all(allProgressFiles.map(f => readSyncFile<any>(token!, f))),
          aiSettingsFile ? readSyncFile<AISettings>(token!, aiSettingsFile) : null,
          podcastSettingsFile ? readSyncFile<PodcastSettings>(token!, podcastSettingsFile) : null,
          Promise.all(allMateriasFiles.map(f => readSyncFile<any>(token!, f))),
          podcastsFile ? readSyncFile<CloudPodcastsPayload>(token!, podcastsFile) : null,
        ]);
        if (generation !== driveSessionGeneration || !isActiveDriveUser(userId)) return null;

        // 3. Procesar tombstones de kits eliminados antes de fusionar kits
        const baseTombstones = await restoreDeletedKitTombstonesAsync();
        const remoteTombMap = remoteDeletedPayload?.tombstones && typeof remoteDeletedPayload.tombstones === 'object'
          ? remoteDeletedPayload.tombstones
          : null;
        const remoteTombArr = Array.isArray(remoteDeletedPayload?.deletedIds)
          ? remoteDeletedPayload.deletedIds
          : (Array.isArray(remoteDeletedPayload) ? remoteDeletedPayload : null);
        const mergedTombstones = mergeDeletedKitTombstones(remoteTombMap, remoteTombArr, baseTombstones);
        const deletedIds = new Set(Object.keys(mergedTombstones));

        // Recuperar solo preferencias de la cuenta activa de copias antiguas. Los
        // identificadores de acceso y demás perfiles proceden del inicio de sesión local.
        const matchingProfile = authService.getCurrentUser()?.id === userId && Array.isArray(remoteUsers)
          ? remoteUsers.find(user => user?.id === userId)
          : undefined;
        if (!remotePodcastSettings && matchingProfile?.podcastSettings) {
          authService.saveUserPodcastSettings(userId, normalizePodcastSettings(matchingProfile.podcastSettings));
        }

        // 5. Procesar progreso ANTES de fusionar kits para que getSavedFlashcardMasteryInfo tenga lo último
        const validRemoteProgressList = (pulledProgressList || []).filter(p => p && typeof p === 'object');
        const anyProgressIntegrated = applyRemoteProgressPayloads(userId, validRemoteProgressList);

        // 6. Procesar e integrar kits de estudio respetando tombstones y marcas temporales
        let remoteKitsAccumulated: StudyKit[] = [];
        for (const kList of (pulledKitsLists || [])) {
          if (Array.isArray(kList) && kList.length > 0) {
            const clean = kList.filter(k => !isCorruptedKit(k) && !isKitDeletedByTombstone(k, deletedIds, mergedTombstones));
            remoteKitsAccumulated = mergeKitsByUpdatedAt(remoteKitsAccumulated, clean, deletedIds, mergedTombstones);
          }
        }

        const restoredLocalKits = await authService.restoreUserKitsAsync(userId);
        const localKits = restoredLocalKits.filter(
          k => !isCorruptedKit(k) && !isKitDeletedByTombstone(k, deletedIds, mergedTombstones)
        );
        // Un resumen de un libro inactivo no incluye el guion. Recuperar solo
        // el episodio local si la copia de Drive puede estar incompleta.
        const remoteByKit = new Map(remoteKitsAccumulated.map(k => [k.id, k.podcast]));
        for (const [idx, kit] of localKits.entries()) {
          if (!kit._isRamSlimmed || !kit.podcast || kit.podcast.dialogue?.length) continue;
          const remote = remotePodcastsPayload?.episodes?.[kit.id] || remoteByKit.get(kit.id);
          if (remote?.id === kit.podcast.id && remote.audio?.sha256 &&
              remote.audio.sha256 === kit.podcast.audio?.sha256 && hasPodcastAudio(remote) &&
              remote.dialogue.length >= (kit._podcastDialogueCount || 0)) continue;
          const full = await authService.getFullKitAsync(userId, kit.id);
          if (full?.podcast?.dialogue?.length) {
            localKits[idx] = { ...kit, podcast: full.podcast };
          }
        }
        if (generation !== driveSessionGeneration || !isActiveDriveUser(userId)) return null;
        const baseMergedKits = mergeKitsByUpdatedAt(localKits, remoteKitsAccumulated, deletedIds, mergedTombstones);
        const podcastSyncResult = mergeCloudPodcastsPayload(userId, baseMergedKits, remotePodcastsPayload);
        const mergedKits = podcastSyncResult.mergedKits;

        if (podcastSyncResult.positionsUpdated && typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('contrareloj_podcast_position_synced', { detail: { userId } }));
        }

        let validPulledKits: StudyKit[] | null = null;
        if (mergedKits.length > 0 || allKitsFiles.length > 0 || Boolean(podcastsFile)) {
          const activeKitIdForPull = typeof localStorage !== 'undefined'
            ? (localStorage.getItem('thea_currentkit_id') || localStorage.getItem('thea_current_kit_id'))
            : null;
          validPulledKits = mergedKits.map((k, idx) =>
            stripAssetDataUrlsFromKit(k, activeKitIdForPull ? k.id === activeKitIdForPull : idx === 0)
          );
          await authService.saveUserKitsAsync(userId, mergedKits);
          // Confirmar solo las versiones que constan en la copia descargada.
          const remoteById = new Map(remoteKitsAccumulated.map(r => [r.id, r]));
          const localHasExtraKits = localKits.some(k => {
            const remoteKit = remoteById.get(k.id);
            return !remoteKit || (k.updatedAt || 0) > (remoteKit.updatedAt || 0);
          });
          const remotePodcastRepaired = mergedKits.some(m => {
            const remoteKit = remoteById.get(m.id);
            if (!m.podcast) return false;
            const localPodCount = m.podcast.dialogue?.length || 0;
            const remotePodCount = remoteKit?.podcast?.dialogue?.length || 0;
            const cloudEpisode = remotePodcastsPayload?.episodes?.[m.id];
            return localPodCount > remotePodCount || localPodCount > (cloudEpisode?.dialogue?.length || 0) ||
              !!(m.podcast.audio && localPodCount && (cloudEpisode?.audio?.sha256 !== m.podcast.audio.sha256 ||
                !remotePodcastsPayload?.archivedAudio?.includes(m.podcast.audio.sha256)));
          });
          const localHasExtraTombstones = Object.keys(mergedTombstones).some(id =>
            !RETIRED_TEST_KIT_IDS.includes(id) && (!remoteTombMap || (mergedTombstones[id] > (remoteTombMap[id] || 0)))
          );
          if (localHasExtraKits || localHasExtraTombstones || remotePodcastRepaired) {
            setTimeout(() => {
              if (generation === driveSessionGeneration && isActiveDriveUser(userId)) {
                this.pushToDrive(userId, mergedKits, { force: true }).catch(() => {});
              }
            }, 400);
          } else {
            authService.markKitsSyncedWithDrive(userId, mergedKits.map(k => k.id));
          }
        }

        // Consolidar usando la misma cola que los cambios locales, con la versión vigente.
        if (anyProgressIntegrated && allProgressFiles.length > 1) {
          await this.pushProgressToDrive(userId);
        }

        // 7. Procesar ajustes de IA (importando ambas API keys guardadas en Drive al iniciar sesión)
        const localAISettings = getAISettings();
        const hasAnyKeyInSettings = (s?: Partial<AISettings> | null): boolean =>
          Boolean(
            (s?.apiKey && s.apiKey.trim().length > 0) ||
            (s?.geminiApiKey && s.geminiApiKey.trim().length > 0) ||
            (s?.grokApiKey && s.grokApiKey.trim().length > 0) ||
            (s?.groqApiKey && s.groqApiKey.trim().length > 0)
          );

        const remoteUserMatchAI = matchingProfile?.aiSettings as AISettings | undefined;
        let effectiveRemoteAI: AISettings | null = null;
        if (remoteAISettings && typeof remoteAISettings === 'object' && hasAnyKeyInSettings(remoteAISettings)) {
          effectiveRemoteAI = remoteAISettings;
        }
        if (remoteUserMatchAI && typeof remoteUserMatchAI === 'object' && hasAnyKeyInSettings(remoteUserMatchAI)) {
          const fileTs = typeof effectiveRemoteAI?.updatedAt === 'number' ? effectiveRemoteAI.updatedAt : -1;
          const userTs = typeof remoteUserMatchAI.updatedAt === 'number' ? remoteUserMatchAI.updatedAt : 0;
          if (!effectiveRemoteAI || userTs > fileTs) {
            effectiveRemoteAI = remoteUserMatchAI;
          }
        }

        const localHasKey = hasAnyKeyInSettings(localAISettings);
        if (effectiveRemoteAI) {
          const remoteHasKey = hasAnyKeyInSettings(effectiveRemoteAI);
          const remoteTs = typeof effectiveRemoteAI.updatedAt === 'number' ? effectiveRemoteAI.updatedAt : 0;
          const localTs = typeof localAISettings.updatedAt === 'number' ? localAISettings.updatedAt : 0;

          if (remoteHasKey && (!localHasKey || remoteTs >= localTs)) {
            const mergedApiKey = (effectiveRemoteAI.apiKey || '').trim();
            const mergedOralKey = (effectiveRemoteAI.groqApiKey || effectiveRemoteAI.grokApiKey || '').trim();
            const isGroqGeneral = !effectiveRemoteAI.baseUrl || effectiveRemoteAI.baseUrl.includes('api.groq.com');
            const isGroqOral = !effectiveRemoteAI.groqBaseUrl || effectiveRemoteAI.groqBaseUrl.includes('api.groq.com');
            const merged: AISettings = {
              ...effectiveRemoteAI,
              baseUrl: isGroqGeneral ? 'https://api.groq.com/openai/v1' : effectiveRemoteAI.baseUrl,
              model: isGroqGeneral ? GROQ_PRIMARY_MODEL : effectiveRemoteAI.model,
              apiKey: mergedApiKey,
              groqBaseUrl: isGroqOral ? 'https://api.groq.com/openai/v1' : effectiveRemoteAI.groqBaseUrl,
              groqModel: isGroqOral ? GROQ_PRIMARY_MODEL : effectiveRemoteAI.groqModel,
              groqApiKey: mergedOralKey,
              grokApiKey: mergedOralKey,
              verified: true,
            };
            saveAISettings(merged, 'both');
            lastSyncedAIDigest = computeAISettingsDigest(merged);
            if (effectiveRemoteAI.geminiApiKey?.trim()) {
              safeLocalStorageSetItem('contrareloj_gemini_api_key', effectiveRemoteAI.geminiApiKey.trim());
              savePodcastSettings({ geminiApiKey: effectiveRemoteAI.geminiApiKey.trim() });
            }
            if (userId) {
              authService.saveUserAISettings(userId, merged);
            }
          } else if (localHasKey) {
            this.uploadOrUpdateJson(token!, rootFolderId, 'thea_ai_settings.json', localAISettings).catch(() => {});
          }
        } else if (localHasKey) {
          this.uploadOrUpdateJson(token!, rootFolderId, 'thea_ai_settings.json', localAISettings).catch(() => {});
        }

        // 8. Procesar ajustes de Podcast (normalizando cualquier 'browser'/'gemini' heredado a 'edge')
        if (remotePodcastSettings && typeof remotePodcastSettings === 'object') {
          const hadLegacyEngine = (remotePodcastSettings as { voiceEngine?: string }).voiceEngine !== 'edge';
          const normalizedRemote = savePodcastSettings(remotePodcastSettings);
          lastSyncedPodcastDigest = computePodcastSettingsDigest(normalizedRemote);
          if (userId) {
            authService.saveUserPodcastSettings(userId, normalizedRemote);
          }
          if (hadLegacyEngine && token && rootFolderId) {
            const targetFileName = podcastSettingsFile?.name || 'thea_podcast_settings.json';
            this.uploadOrUpdateJson(token, rootFolderId, targetFileName, normalizedRemote).catch(() => {});
          }
          if (normalizedRemote.geminiApiKey && normalizedRemote.geminiApiKey.trim().length > 0) {
            safeLocalStorageSetItem('contrareloj_gemini_api_key', normalizedRemote.geminiApiKey.trim());
            const currAi = getAISettings();
            saveAISettings({
              ...currAi,
              geminiApiKey: normalizedRemote.geminiApiKey.trim(),
            });
          }
        } else {
          const localPodcastSettings = getPodcastSettings();
          if (
            localPodcastSettings.geminiApiKey ||
            localPodcastSettings.sofiaVoice !== 'Aoede' ||
            localPodcastSettings.mateoVoice !== 'Puck'
          ) {
            this.uploadOrUpdateJson(token!, rootFolderId, 'thea_podcast_settings.json', localPodcastSettings).catch(() => {});
          }
        }

        // 9. Procesar e integrar materias personalizadas y tombstones
        const localMatPre = getStoredCustomMaterias(userId);
        const localDelPre = getDeletedCustomMaterias(userId);
        const hasRemoteMat = Array.isArray(pulledMateriasList) && pulledMateriasList.some(Boolean);
        const mergedMat = hasRemoteMat
          ? mergeAndPersistRemoteMaterias(userId, pulledMateriasList, localMatPre)
          : { materias: localMatPre, deletedMaterias: localDelPre };

        const mergedMatDigest = computeMateriasDigest(mergedMat.materias, mergedMat.deletedMaterias);
        const userMatIdx = allMateriasFiles.findIndex(f => f.name === `thea_materias_${userId}.json`);
        const remoteUserMatRaw = userMatIdx >= 0 ? pulledMateriasList[userMatIdx] : null;
        const parsedUserRemote = remoteUserMatRaw ? parseRemoteMateriasPayload(remoteUserMatRaw) : null;
        const remoteUserMatDigest = parsedUserRemote
          ? computeMateriasDigest(parsedUserRemote.materias, parsedUserRemote.deletedMaterias)
          : null;

        if (
          (mergedMat.materias.length > 0 || Object.keys(mergedMat.deletedMaterias).length > 0) &&
          mergedMatDigest !== remoteUserMatDigest
        ) {
          setTimeout(() => {
            this.pushMateriasToDrive(userId).catch(() => {});
          }, 350);
        } else {
          setStoredSyncDigest('materias', userId, mergedMatDigest);
        }

        // 10. Notificar inmediatamente a toda la interfaz (incluyendo App.tsx para kits y Analytics/Home para progreso)
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new Event('thea_ai_settings_changed'));
          window.dispatchEvent(new CustomEvent('contrareloj_podcast_settings_changed', { detail: getPodcastSettings() }));
          window.dispatchEvent(new CustomEvent('thea_progress_synced', { detail: { userId } }));
          if (validPulledKits !== null) {
            window.dispatchEvent(new CustomEvent('thea_drive_kits_updated', {
              detail: { userId, kits: validPulledKits, deletedIds: Array.from(deletedIds) }
            }));
          }
        }

        const unifiedAfterPull = await readUnifiedProgressAsync(userId);
        const postPullProgressDigest = computeProgressDigest(
          unifiedAfterPull.sessions,
          unifiedAfterPull.revealedQuestions,
          unifiedAfterPull.flashcards,
          getStoredTheme()
        );
        setStoredSyncDigest('progress', userId, postPullProgressDigest);
        setStoredSyncDigest('kits', userId, computeKitsDigest(remoteKitsAccumulated, remoteTombMap || {}));

        const now = Date.now();
        const remoteMaxMs = getMaxModifiedTimeMs(rootFiles);
        setRemoteWatermark(userId, Math.max(remoteMaxMs, latestUploadedServerModifiedMs > 0 ? latestUploadedServerModifiedMs : 0));
        writeLocalStorageMirror(STORAGE_LAST_SYNC_KEY, now.toString());
        saveSessionItem(STORAGE_LAST_SYNC_KEY, now.toString()).catch(() => {});
        try {
          writeLocalStorageMirror(`thea_last_drive_sync_${userId}`, now.toString());
        } catch {}

        updateState({
          status: 'synced',
          lastSyncTime: now,
          filesSyncedCount: rootFiles.length,
          errorMessage: null,
        });

        // 11. Descarga de activos visuales en segundo plano sin bloquear el retorno ni la UI
        this.syncAssetsInBackground(token!, rootFolderId).catch((err) => {
          console.warn('[GoogleDriveService] Error en sincronización de activos en segundo plano:', err);
        });

        return validPulledKits;
      } catch (err: any) {
        console.error('[GoogleDriveService] Error en pullFromDrive:', err);
        const { is401 } = classifyDriveError(err);
        if (is401) {
          this.clearAccessToken();
          if (retryOn401) {
            const refreshedToken = await this.attemptSilentTokenRefresh();
            if (refreshedToken) {
              isPullFromDriveInFlight = false;
              inFlightPullPromise = null;
              return this.pullFromDrive(userId, false);
            }
          }
          markNeedsReauthIfPermanent('Tu sesión de Google Drive requiere reconexión.');
        } else {
          updateState({ status: 'error', errorMessage: err?.message || 'Error al descargar datos de Drive.' });
        }
        return null;
      } finally {
        if (generation === driveSessionGeneration && inFlightPullUser === userId) {
          isPullFromDriveInFlight = false;
          inFlightPullUser = null;
          inFlightPullPromise = null;
        }
      }
    })();

    return inFlightPullPromise;
  },

  /**
   * Sube los datos locales actualizados a Google Drive en segundo plano con fusión previa bidireccional
   * de tombstones, progreso, kits y materias para no pisar jamás cambios de otros dispositivos.
   */
  async pushToDrive(
    userId: string,
    kits: StudyKit[],
    options?: { force?: boolean; retryOn401?: boolean }
  ): Promise<void> {
    if (!userId || userId === 'guest') {
      console.warn('[GoogleDriveService] Intento de escritura en la nube sin sesión de usuario activa bloqueado.');
      return;
    }

    if (!kits || !Array.isArray(kits)) {
      return;
    }

    if (!isActiveDriveUser(userId)) return;
    const generation = driveSessionGeneration;
    const localTombstonesPre = await restoreDeletedKitTombstonesAsync();
    const hasExplicitUserDeletions = Object.keys(localTombstonesPre).some(
      id => !RETIRED_TEST_KIT_IDS.includes(id)
    );

    if (kits.length === 0 && !hasExplicitUserDeletions) {
      console.warn('[GoogleDriveService] Bloqueada sobreescritura de la nube con lista vacía para proteger la persistencia infinita.');
      return;
    }

    if (isPushToDriveInFlight) {
      pendingPushToDriveKits = kits;
      pendingPushToDriveUserId = userId;
      return;
    }

    const delSetPre = new Set(Object.keys(localTombstonesPre));
    const cleanKits: StudyKit[] = kits
      .filter(k => !isCorruptedKit(k) && !isKitDeletedByTombstone(k, delSetPre, localTombstonesPre))
      .map(k => ({ ...k, updatedAt: k.updatedAt || Date.now() }));

    if (cleanKits.length === 0 && !hasExplicitUserDeletions) {
      console.warn('[GoogleDriveService] Intento de subir kits corruptos a la nube bloqueado.');
      return;
    }

    const prePushKitsDigest = computeKitsDigest(cleanKits, localTombstonesPre);
    const localMatForPreCheck = getStoredCustomMaterias(userId);
    const localDelForPreCheck = getDeletedCustomMaterias(userId);
    const hasDirtyMaterias =
      (localMatForPreCheck.length > 0 || Object.keys(localDelForPreCheck).length > 0) &&
      computeMateriasDigest(localMatForPreCheck, localDelForPreCheck) !== getStoredSyncDigest('materias', userId);

    if (!options?.force && !pendingConflicts.size && prePushKitsDigest === getStoredSyncDigest('kits', userId)) {
      if (hasDirtyMaterias) {
        this.pushMateriasToDrive(userId).catch(() => {});
      }
      return;
    }

    let token = this.getValidAccessToken();
    if (!token && this.isLinked()) {
      token = await this.attemptSilentTokenRefresh();
    }
    if (!token) {
      markNeedsReauthIfPermanent('Tu sesión de Google Drive requiere reconexión para sincronizar.');
      return;
    }

    isPushToDriveInFlight = true;

    let shouldRetryPush401 = false;
    await enqueueDriveKitsUpload(async () => {
    try {
      if (!sameDriveSession(userId, generation)) return;
      updateState({ status: 'syncing', errorMessage: null });
      await yieldIfScrolling();
      const rootFolderId = await this.getOrCreateFolder(token, DRIVE_ROOT_FOLDER);

      // 1. Listar archivos existentes y descargar tombstones, kits, progreso y materias remotos para fusionar antes de escribir
      const userKitsFileName = `thea_kits_${userId}.json`;
      const userPodcastsFileName = `thea_podcasts_${userId}.json`;
      const userProgressFileName = `thea_progress_${userId}.json`;
      const userMateriasFileName = `thea_materias_${userId}.json`;

      // Hidratar SIEMPRE kits completos desde IndexedDB antes de armar el payload para Drive
      // (garantiza que un kit inactivo aligerado en RAM jamás suba campos vacíos a la nube)
      const fullLocalKits = await authService.getFullKitsForSyncAsync(userId, cleanKits);

      const snapshot = await readStableSnapshot(token, rootFolderId, userId, generation, 'library', async (rootFiles, load) => {
        const rootFilesByName = new Map(rootFiles.map(f => [f.name, f]));
        const deletedFile = rootFilesByName.get(DELETED_KITS_DRIVE_FILE);
        const podcastsFile = rootFilesByName.get(userPodcastsFileName);
        const allDriveKitsFiles = rootFiles.filter(f =>
          f.name.startsWith('thea_kits_') || f.name === 'thea_study_kits.json' || f.name === 'thea_study_kits_v2.json'
        );
        const allProgressFiles = sortProgressFilesChronologically(rootFiles, userId);
        const allMateriasFiles = rootFiles.filter(f =>
          f.name.startsWith('thea_materias_') || f.name === 'thea_custom_materias.json'
        );

        const [remoteDeletedPayload, remoteKitsLists, remoteProgressLists, remoteMateriasLists, remotePodcastsPayload] = await Promise.all([
          deletedFile ? load<any>(deletedFile) : null,
          Promise.all(allDriveKitsFiles.map(f => load<StudyKit[]>(f))),
          Promise.all(allProgressFiles.map(f => load<any>(f))),
          Promise.all(allMateriasFiles.map(f => load<any>(f))),
          podcastsFile ? load<CloudPodcastsPayload>(podcastsFile) : null,
        ]);
        return { rootFiles, rootFilesByName, remoteDeletedPayload, remoteKitsLists,
          remoteProgressLists, remoteMateriasLists, remotePodcastsPayload };
      });
      if (!snapshot) return;
      const { rootFiles, rootFilesByName, remoteDeletedPayload, remoteKitsLists,
        remoteProgressLists, remoteMateriasLists, remotePodcastsPayload } = snapshot;

      const remoteTombMap = remoteDeletedPayload?.tombstones && typeof remoteDeletedPayload.tombstones === 'object'
        ? remoteDeletedPayload.tombstones
        : null;
      const remoteTombArr = Array.isArray(remoteDeletedPayload?.deletedIds)
        ? remoteDeletedPayload.deletedIds
        : (Array.isArray(remoteDeletedPayload) ? remoteDeletedPayload : null);
      const mergedTombstones = mergeDeletedKitTombstones(remoteTombMap, remoteTombArr, localTombstonesPre);
      const mergedDelSet = new Set(Object.keys(mergedTombstones));

      // Integrar progreso remoto antes de leer el progreso unificado (evita sobrescribir avance de otro dispositivo)
      const validRemoteProg = remoteProgressLists.filter(p => p && typeof p === 'object');
      if (validRemoteProg.length > 0) {
        applyRemoteProgressPayloads(userId, validRemoteProg);
      }

      // Integrar materias remotas antes de subir
      const mergedMatState = mergeAndPersistRemoteMaterias(userId, remoteMateriasLists, getStoredCustomMaterias(userId));

      // Integrar kits y podcasts remotos respetando tombstones y updatedAt
      let driveMergedKits = fullLocalKits.filter(k => !isKitDeletedByTombstone(k, mergedDelSet, mergedTombstones));
      for (const remoteKits of remoteKitsLists) {
        if (Array.isArray(remoteKits) && remoteKits.length > 0) {
          driveMergedKits = mergeKitsByUpdatedAt(remoteKits, driveMergedKits, mergedDelSet, mergedTombstones);
        }
      }
      const podcastMergeRes = mergeCloudPodcastsPayload(userId, driveMergedKits, remotePodcastsPayload);
      driveMergedKits = podcastMergeRes.mergedKits;

      if (podcastMergeRes.positionsUpdated && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('contrareloj_podcast_position_synced', { detail: { userId } }));
      }

      // Si los kits o podcasts locales difieren tras la fusión remota, sincronizar IndexedDB + UI
      if (kitsHaveMeaningfulDifference(cleanKits, driveMergedKits)) {
        await authService.saveUserKitsAsync(userId, driveMergedKits);
        if (typeof window !== 'undefined') {
          const activeIdForMerge = typeof localStorage !== 'undefined'
            ? (localStorage.getItem('thea_currentkit_id') || localStorage.getItem('thea_current_kit_id'))
            : null;
          window.dispatchEvent(new CustomEvent('thea_drive_kits_updated', {
            detail: {
              userId,
              kits: driveMergedKits.map((k, idx) =>
                stripAssetDataUrlsFromKit(k, activeIdForMerge ? k.id === activeIdForMerge : idx === 0)
              ),
              deletedIds: Array.from(mergedDelSet),
            }
          }));
        }
      }

      const cloudSafeUsers = authService.getDriveProfiles(userId);
      const { sessions: userSessions, revealedQuestions: userRevealed, flashcards: userFlashcards } =
        await readUnifiedProgressAsync(userId);
      const currentTheme = getStoredTheme();
      const currentPodcastSettings = getPodcastSettings();

      if (!sameDriveSession(userId, generation)) return;
      const usersDigest = JSON.stringify(cloudSafeUsers);
      const nextKitsDigest = computeKitsDigest(driveMergedKits, mergedTombstones);
      const nextMateriasDigest = computeMateriasDigest(mergedMatState.materias, mergedMatState.deletedMaterias);
      const nextPodcastDigest = computePodcastSettingsDigest(currentPodcastSettings);
      const nextProgressDigest = computeProgressDigest(userSessions, userRevealed, userFlashcards, currentTheme);
      const nextTombstonesDigest = Object.entries(mergedTombstones)
        .filter(([id]) => !RETIRED_TEST_KIT_IDS.includes(id))
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([id, ts]) => `${id}=${ts}`)
        .join(',');
      const nextPodcastsFileDigest = JSON.stringify({
        episodes: Object.entries(podcastMergeRes.mergedPayload.episodes || {})
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([id, ep]) => `${id}:${ep.id}:${ep.updatedAt || 0}:${ep.dialogue?.length || 0}:${ep.audio?.sha256 || ""}`),
        positions: Object.entries(podcastMergeRes.mergedPayload.positions || {})
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([id, pos]) => `${id}:${pos.lineIndex}:${pos.wordIndexInSegment}:${pos.updatedAt || 0}`),
      });

      const deletedPayload = {
        version: 1,
        updatedAt: Date.now(),
        tombstones: mergedTombstones,
        deletedIds: Array.from(mergedDelSet),
      };

      const materiasPayload = {
        version: 2,
        updatedAt: Date.now(),
        materias: mergedMatState.materias,
        deletedMaterias: mergedMatState.deletedMaterias,
      };

      const uploadPromises: Promise<any>[] = [];
      const shouldUpload = (fileName: string, changed: boolean) =>
        Boolean(options?.force) || !rootFilesByName.has(fileName) || changed ||
        (pendingConflicts.size > 0 && [userKitsFileName, userProgressFileName, userMateriasFileName,
          userPodcastsFileName, DELETED_KITS_DRIVE_FILE].includes(fileName));

      if (cloudSafeUsers.length && shouldUpload('thea_auth_users.json', usersDigest !== lastSyncedUsersDigest)) {
        uploadPromises.push(
          this.uploadOrUpdateJson(token, rootFolderId, 'thea_auth_users.json', cloudSafeUsers, rootFilesByName.get('thea_auth_users.json')?.id)
            .then(() => { lastSyncedUsersDigest = usersDigest; })
        );
      }
      if (shouldUpload(userKitsFileName, nextKitsDigest !== getStoredSyncDigest('kits', userId))) {
        const lightweightKits = prepareKitsForDriveUpload(driveMergedKits);
        uploadPromises.push(
          this.uploadOrUpdateJson(token, rootFolderId, userKitsFileName, lightweightKits, rootFilesByName.get(userKitsFileName)?.id)
            .then(() => { setStoredSyncDigest('kits', userId, nextKitsDigest); })
        );
      }
      if ((Object.keys(podcastMergeRes.mergedPayload.episodes).length ||
           Object.keys(podcastMergeRes.mergedPayload.positions).length) &&
          shouldUpload(userPodcastsFileName, nextPodcastsFileDigest !== lastSyncedPodcastsFileDigests.get(userId))) {
        uploadPromises.push(
          writePodcastBackup(userId, token, rootFolderId, driveMergedKits)
            .then(() => { lastSyncedPodcastsFileDigests.set(userId, nextPodcastsFileDigest); })
        );
      }
      if (shouldUpload(DELETED_KITS_DRIVE_FILE, nextTombstonesDigest !== lastSyncedTombstonesDigests.get(userId))) {
        uploadPromises.push(
          this.uploadOrUpdateJson(token, rootFolderId, DELETED_KITS_DRIVE_FILE, deletedPayload, rootFilesByName.get(DELETED_KITS_DRIVE_FILE)?.id)
            .then(() => { lastSyncedTombstonesDigests.set(userId, nextTombstonesDigest); })
        );
      }
      if (shouldUpload(userMateriasFileName, nextMateriasDigest !== getStoredSyncDigest('materias', userId))) {
        uploadPromises.push(
          this.uploadOrUpdateJson(token, rootFolderId, userMateriasFileName, materiasPayload, rootFilesByName.get(userMateriasFileName)?.id)
            .then(() => { setStoredSyncDigest('materias', userId, nextMateriasDigest); })
        );
      }
      if (shouldUpload('thea_podcast_settings.json', nextPodcastDigest !== lastSyncedPodcastDigest)) {
        uploadPromises.push(
          this.uploadOrUpdateJson(token, rootFolderId, 'thea_podcast_settings.json', currentPodcastSettings, rootFilesByName.get('thea_podcast_settings.json')?.id)
            .then(() => { lastSyncedPodcastDigest = nextPodcastDigest; })
        );
      }

      // Solo subir progreso si hay datos reales (y tras haber fusionado lo remoto) para jamás pisar progreso ajeno con {}
      const hasAnyProgressToUpload =
        Object.keys(userSessions).length > 0 ||
        Object.keys(userFlashcards).length > 0 ||
        Object.keys(userRevealed).length > 0;

      if (hasAnyProgressToUpload && shouldUpload(userProgressFileName, nextProgressDigest !== getStoredSyncDigest('progress', userId))) {
        const userProgressPayload = {
          version: 1,
          updatedAt: Date.now(),
          userId,
          sessions: userSessions,
          revealedQuestions: userRevealed,
          flashcards: userFlashcards,
          theme: currentTheme,
          themeUpdatedAt: getStoredThemeUpdatedAt(),
        };
        uploadPromises.push(
          this.uploadOrUpdateJson(token, rootFolderId, userProgressFileName, userProgressPayload, rootFilesByName.get(userProgressFileName)?.id)
            .then(() => { setStoredSyncDigest('progress', userId, nextProgressDigest); })
        );
      }

      if (uploadPromises.length > 0) {
        await finishUploads(uploadPromises);
      }

      authService.markKitsSyncedWithDrive(userId, driveMergedKits.map(k => k.id));

      // 2. Comprobación incremental de activos visuales estrictamente acotada a los IDs referenciados por `driveMergedKits`
      // (jamás subir activos residuales de otra cuenta presentes en IndexedDB):
      const referencedAssetIds = new Set<string>();
      for (const k of driveMergedKits) {
        if (Array.isArray(k.assets)) {
          for (const a of k.assets) {
            if (a?.id) referencedAssetIds.add(a.id);
          }
        }
        if (Array.isArray(k.questions)) {
          for (const q of k.questions) {
            if (q?.sourceAsset?.id) referencedAssetIds.add(q.sourceAsset.id);
          }
        }
        if (Array.isArray(k.flashcards)) {
          for (const fc of k.flashcards) {
            if (fc?.sourceAsset?.id) referencedAssetIds.add(fc.sourceAsset.id);
          }
        }
      }
      const allLocalAssetKeys = (await getAllStoredAssetKeys()).filter(key => referencedAssetIds.has(key));
      const uncheckedKeys = allLocalAssetKeys.filter(key => !knownUploadedDriveAssetIds.has(key));
      let uploadedCount = 0;
      let totalAssetsKnown = knownUploadedDriveAssetIds.size;

      if (uncheckedKeys.length > 0) {
        const assetsFolderId = await this.getOrCreateFolder(token, DRIVE_ASSETS_FOLDER, rootFolderId);
        const existingDriveAssets = await this.listFilesInFolder(token, assetsFolderId);
        const driveAssetNames = new Set(existingDriveAssets.map(f => f.name));
        for (const f of existingDriveAssets) {
          knownUploadedDriveAssetIds.add(f.name.replace(/\.[^/.]+$/, ''));
        }
        totalAssetsKnown = knownUploadedDriveAssetIds.size;

        const missingKeys = allLocalAssetKeys.filter(key => {
          return !driveAssetNames.has(`${key}.png`) && !driveAssetNames.has(`${key}.jpg`);
        });

        if (missingKeys.length > 0) {
          const BATCH_SIZE = 4;
          for (let i = 0; i < missingKeys.length; i += BATCH_SIZE) {
            await yieldIfScrolling();
            const batchKeys = missingKeys.slice(i, i + BATCH_SIZE);
            const loadedAssets = (await Promise.all(batchKeys.map(k => getAssetById(k, { skipCache: true })))).filter((a): a is DocumentAsset => Boolean(a && a.dataUrl));
            const results = await Promise.all(
              loadedAssets.map(async (asset) => {
                const id = await this.uploadAssetDirectly(token, assetsFolderId, asset);
                if (id) knownUploadedDriveAssetIds.add(asset.id);
                return id;
              })
            );
            uploadedCount += results.filter(Boolean).length;
            if (i + BATCH_SIZE < missingKeys.length) {
              await new Promise(r => setTimeout(r, 100));
            }
          }
          totalAssetsKnown = knownUploadedDriveAssetIds.size;
        }
      }

      // 3. Guardar configuración de IA y API propia en Google Drive solo si cambió o no existe en Drive
      const currentAISettings = getAISettings();
      const hasAiKey = Boolean(
        (currentAISettings.apiKey && currentAISettings.apiKey.trim().length > 0) ||
        (currentAISettings.geminiApiKey && currentAISettings.geminiApiKey.trim().length > 0) ||
        (currentAISettings.groqApiKey && currentAISettings.groqApiKey.trim().length > 0)
      );
      if (hasAiKey) {
        const aiDigest = computeAISettingsDigest(currentAISettings);
        if (options?.force || !rootFilesByName.has('thea_ai_settings.json') || aiDigest !== lastSyncedAIDigest) {
          await this.uploadOrUpdateJson(token, rootFolderId, 'thea_ai_settings.json', currentAISettings, rootFilesByName.get('thea_ai_settings.json')?.id);
          lastSyncedAIDigest = aiDigest;
        }
      }

      if (!sameDriveSession(userId, generation)) return;
      pendingConflicts.clear();
      const now = Date.now();
      if (latestUploadedServerModifiedMs > 0) {
        setRemoteWatermark(userId, Math.max(getRemoteWatermark(userId), latestUploadedServerModifiedMs));
      }
      writeLocalStorageMirror(STORAGE_LAST_SYNC_KEY, now.toString());
      saveSessionItem(STORAGE_LAST_SYNC_KEY, now.toString()).catch(() => {});
      updateState({
        status: 'synced',
        lastSyncTime: now,
        filesSyncedCount: totalAssetsKnown + rootFiles.length,
        errorMessage: null,
      });
    } catch (err: any) {
      if (!sameDriveSession(userId, generation)) return;
      console.warn('[GoogleDriveService] Error en pushToDrive:', err?.message || err);
      const { is401, isNetwork } = classifyDriveError(err);
      if (is401) {
        this.clearAccessToken();
        if (options?.retryOn401 !== false) {
          const refreshedToken = await this.attemptSilentTokenRefresh();
          if (refreshedToken) {
            isPushToDriveInFlight = false;
            shouldRetryPush401 = true;
            return;
          }
        }
        markNeedsReauthIfPermanent('Tu sesión de Google Drive requiere reconexión.');
      } else {
        updateState({
          status: 'error',
          errorMessage: isNetwork
            ? 'Sin conexión al guardar en Google Drive. Se reintentará automáticamente.'
            : (err?.message || 'Error al sincronizar con Google Drive.'),
        });
      }
      } finally {
      isPushToDriveInFlight = false;
      if (!shouldRetryPush401 && pendingPushToDriveUserId && pendingPushToDriveKits) {
        const nextKits = pendingPushToDriveKits;
        const nextUser = pendingPushToDriveUserId;
        pendingPushToDriveKits = null;
        pendingPushToDriveUserId = null;
        setTimeout(() => {
          if (sameDriveSession(nextUser, generation)) this.pushToDrive(nextUser, nextKits).catch(() => {});
        }, 250);
      }
    }
    });
    if (shouldRetryPush401) {
      return this.pushToDrive(userId, kits, { ...options, retryOn401: false });
    }
  },

  /**
   * Sube un kit recién creado y todas sus imágenes asociadas a Google Drive de forma inmediata y ultra rápida,
   * garantizando que la subida nunca se aborte aunque aún no existan sesiones previas de estudio.
   */
  async pushKitImmediately(
    userId: string,
    newKit: StudyKit,
    allKits: StudyKit[],
    retryOn401: boolean = true
  ): Promise<void> {
    if (!userId || userId === 'guest') {
      console.warn('[GoogleDriveService] Intento de subir kit a la nube sin sesión activa bloqueado.');
      return;
    }

    let token = this.getValidAccessToken();
    if (!token && this.isLinked()) {
      token = await this.attemptSilentTokenRefresh();
    }
    if (!token) return;

    if (!isActiveDriveUser(userId)) return;
    const generation = driveSessionGeneration;
    let shouldRetryImmediate401 = false;
    await enqueueDriveKitsUpload(async () => {
    try {
      updateState({ status: 'syncing', errorMessage: null });

      const rootFolderId = await this.getOrCreateFolder(token, DRIVE_ROOT_FOLDER);
      const assetsFolderId = await this.getOrCreateFolder(token, DRIVE_ASSETS_FOLDER, rootFolderId);

      // 1. Descargar tombstones, kits y progreso remoto existentes antes de fusionar
      const localTombstones = await restoreDeletedKitTombstonesAsync();
      const userKitsFileName = `thea_kits_${userId}.json`;
      const snapshot = await readStableSnapshot(token, rootFolderId, userId, generation, 'newKit', async (files, load) => {
        const deletedFile = files.find(f => f.name === DELETED_KITS_DRIVE_FILE);
        const existingDriveKitsFile = files.find(f => f.name === userKitsFileName);
        const progressFiles = sortProgressFilesChronologically(files, userId);
        const [remoteDeletedPayload, remoteKits, remoteProgressList] = await Promise.all([
          deletedFile ? load<any>(deletedFile) : null,
          existingDriveKitsFile ? load<StudyKit[]>(existingDriveKitsFile) : null,
          Promise.all(progressFiles.map(f => load<any>(f))),
        ]);
        return { deletedFile, existingDriveKitsFile, remoteDeletedPayload, remoteKits, remoteProgressList };
      });
      if (!snapshot) return;
      const { deletedFile, existingDriveKitsFile, remoteDeletedPayload, remoteKits, remoteProgressList } = snapshot;

      const remoteTombMap = remoteDeletedPayload?.tombstones && typeof remoteDeletedPayload.tombstones === 'object'
        ? remoteDeletedPayload.tombstones
        : null;
      const remoteTombArr = Array.isArray(remoteDeletedPayload?.deletedIds)
        ? remoteDeletedPayload.deletedIds
        : (Array.isArray(remoteDeletedPayload) ? remoteDeletedPayload : null);
      const mergedTombstones = mergeDeletedKitTombstones(remoteTombMap, remoteTombArr, localTombstones);
      const deletedIds = new Set(Object.keys(mergedTombstones));

      const validRemoteProg = remoteProgressList.filter(p => p && typeof p === 'object');
      if (validRemoteProg.length > 0) {
        applyRemoteProgressPayloads(userId, validRemoteProg);
      }


      const rawCleanKits: StudyKit[] = allKits
        .filter(k => !isCorruptedKit(k) && !isKitDeletedByTombstone(k, deletedIds, mergedTombstones))
        .map(k => ({
          ...k,
          updatedAt: k.id === newKit.id ? (k.updatedAt || Date.now()) : (k.updatedAt || 1),
        }));

      // Rehidratar kits _isRamSlimmed desde IndexedDB antes de fusionar/subir a Drive
      const fullLocalKits = await authService.getFullKitsForSyncAsync(userId, rawCleanKits);
      const cleanKits = fullLocalKits
        .filter(k => !isCorruptedKit(k) && !isKitDeletedByTombstone(k, deletedIds, mergedTombstones));

      let driveMergedKits: StudyKit[] = cleanKits;
      if (Array.isArray(remoteKits) && remoteKits.length > 0) {
        driveMergedKits = mergeKitsByUpdatedAt(remoteKits, cleanKits, deletedIds, mergedTombstones);
      }

      if (driveMergedKits.length > cleanKits.length) {
        await authService.saveUserKitsAsync(userId, driveMergedKits);
      }

      const lightweightKits = prepareKitsForDriveUpload(driveMergedKits);
      const cloudSafeUsers = authService.getDriveProfiles(userId);
      const { sessions: userSessions, revealedQuestions: userRevealed, flashcards: userFlashcards } =
        await readUnifiedProgressAsync(userId);

      const deletedPayload = {
        version: 1,
        updatedAt: Date.now(),
        tombstones: mergedTombstones,
        deletedIds: Array.from(deletedIds),
      };

      if (!sameDriveSession(userId, generation)) return;
      const jsonUploadPromises: Promise<string>[] = [
        this.uploadOrUpdateJson(token, rootFolderId, userKitsFileName, lightweightKits, existingDriveKitsFile?.id),
        this.uploadOrUpdateJson(token, rootFolderId, DELETED_KITS_DRIVE_FILE, deletedPayload, deletedFile?.id),
      ];
      if (cloudSafeUsers.length) {
        jsonUploadPromises.push(this.uploadOrUpdateJson(token, rootFolderId, 'thea_auth_users.json', cloudSafeUsers));
      }

      if (
        Object.keys(userSessions).length > 0 ||
        Object.keys(userFlashcards).length > 0 ||
        Object.keys(userRevealed).length > 0
      ) {
        const userProgressPayload = {
          version: 1,
          updatedAt: Date.now(),
          userId,
          sessions: userSessions,
          revealedQuestions: userRevealed,
          flashcards: userFlashcards,
          theme: getStoredTheme(),
          themeUpdatedAt: getStoredThemeUpdatedAt(),
        };
        jsonUploadPromises.push(
          this.uploadOrUpdateJson(token, rootFolderId, `thea_progress_${userId}.json`, userProgressPayload)
        );
      }

      // 2. Extraer activos de este kit de forma desacoplada sin mutar los kits en memoria
      const kitAssetsToUpload: DocumentAsset[] = [];
      const seenAssetIds = new Set<string>();

      const collectAssetId = (a?: DocumentAsset | null) => {
        if (a && a.id && !seenAssetIds.has(a.id)) {
          seenAssetIds.add(a.id);
          kitAssetsToUpload.push({ ...a });
        }
      };

      if (Array.isArray(newKit.assets)) {
        for (const a of newKit.assets) collectAssetId(a);
      }
      if (Array.isArray(newKit.questions)) {
        for (const q of newKit.questions) collectAssetId(q.sourceAsset);
      }
      if (Array.isArray(newKit.flashcards)) {
        for (const f of newKit.flashcards) collectAssetId(f.sourceAsset);
      }
      if (Array.isArray((newKit as any).smartStudyQuestions)) {
        for (const q of (newKit as any).smartStudyQuestions) collectAssetId(q.sourceAsset);
      }

      // Hidratar dataUrl desde IndexedDB en los objetos temporales desacoplados exclusivamente para la subida
      for (const tempAsset of kitAssetsToUpload) {
        if (!tempAsset.dataUrl) {
          try {
            const stored = await getAssetById(tempAsset.id);
            if (stored?.dataUrl) {
              tempAsset.dataUrl = stored.dataUrl;
            }
          } catch {}
        }
      }

      // 3. Consultar una sola vez los archivos ya existentes en la carpeta assets/ de Drive
      const [existingDriveAssets] = await Promise.all([
        this.listFilesInFolder(token, assetsFolderId),
        finishUploads(jsonUploadPromises),
      ]);

      const driveAssetNames = new Set(existingDriveAssets.map(f => f.name));

      const pendingAssets = kitAssetsToUpload.filter(asset => {
        if (!asset.id || !asset.dataUrl) return false;
        const isPng = asset.dataUrl.includes('image/png');
        const expectedName = `${asset.id}.${isPng ? 'png' : 'jpg'}`;
        return !driveAssetNames.has(expectedName);
      });

      // 4. Subir imágenes en paralelo en lotes concurrentes de 6
      const BATCH_SIZE = 6;
      let uploadedCount = 0;
      for (let i = 0; i < pendingAssets.length; i += BATCH_SIZE) {
        const batch = pendingAssets.slice(i, i + BATCH_SIZE);
        const results = await Promise.all(
          batch.map(asset => this.uploadAssetDirectly(token, assetsFolderId, asset))
        );
        uploadedCount += results.filter(Boolean).length;
        if (i + BATCH_SIZE < pendingAssets.length) {
          await new Promise(r => setTimeout(r, 80));
        }
      }

      if (!sameDriveSession(userId, generation)) return;
      pendingConflicts.delete('newKit');
      setStoredSyncDigest('kits', userId, computeKitsDigest(driveMergedKits, mergedTombstones));
      const now = Date.now();
      if (latestUploadedServerModifiedMs > 0) {
        setRemoteWatermark(userId, Math.max(getRemoteWatermark(userId), latestUploadedServerModifiedMs));
      }
      writeLocalStorageMirror(STORAGE_LAST_SYNC_KEY, now.toString());
      saveSessionItem(STORAGE_LAST_SYNC_KEY, now.toString()).catch(() => {});
      authService.markKitsSyncedWithDrive(userId, driveMergedKits.map(k => k.id));
      updateState({
        status: 'synced',
        lastSyncTime: now,
        filesSyncedCount: existingDriveAssets.length + uploadedCount + jsonUploadPromises.length,
        errorMessage: null,
      });
      console.log(`[GoogleDriveService] Kit '${newKit.title}' sincronizado de inmediato. ${uploadedCount} imágenes subidas a Drive.`);
    } catch (err: any) {
      if (!sameDriveSession(userId, generation)) return;
      console.error('[GoogleDriveService] Error en pushKitImmediately:', err);
      const { is401, isNetwork } = classifyDriveError(err);
      if (is401) {
        this.clearAccessToken();
        if (retryOn401) {
          const refreshedToken = await this.attemptSilentTokenRefresh();
          if (refreshedToken) {
            shouldRetryImmediate401 = true;
            return;
          }
        }
        markNeedsReauthIfPermanent('Tu sesión de Google Drive requiere reconexión.');
      } else {
        updateState({
          status: 'error',
          errorMessage: isNetwork
            ? 'Sin conexión al respaldar kit en Google Drive.'
            : (err.message || 'Error al respaldar kit en Google Drive'),
        });
      }
    }
    });
    if (shouldRetryImmediate401) {
      return this.pushKitImmediately(userId, newKit, allKits, false);
    }
  },

  /**
   * Sube inmediatamente la configuración de IA y API propia a Google Drive solo si hubo cambios reales.
   */
  async syncAISettingsToDrive(overrideSettings?: AISettings, retryOn401: boolean = true): Promise<boolean> {
    const aiSettings = overrideSettings || getAISettings();
    const digest = computeAISettingsDigest(aiSettings);
    if (lastSyncedAIDigest && digest === lastSyncedAIDigest) {
      return true;
    }

    let token = this.getValidAccessToken();
    if (!token && this.isLinked()) {
      token = await this.attemptSilentTokenRefresh();
    }
    if (!token) {
      markNeedsReauthIfPermanent('Tu sesión de Google Drive requiere reconexión.');
      return false;
    }

    try {
      const rootFolderId = await this.getOrCreateFolder(token, DRIVE_ROOT_FOLDER);
      await this.uploadOrUpdateJson(token, rootFolderId, 'thea_ai_settings.json', aiSettings);
      lastSyncedAIDigest = digest;
      return true;
    } catch (e: any) {
      console.warn('[GoogleDriveService] Error sincronizando ajustes de IA con Drive:', e);
      const is401 = e?.message?.includes('401') || e?.message?.includes('TOKEN_EXPIRED') || e?.status === 401;
      if (is401) {
        this.clearAccessToken();
        if (retryOn401) {
          const refreshedToken = await this.attemptSilentTokenRefresh();
          if (refreshedToken) {
            return this.syncAISettingsToDrive(overrideSettings, false);
          }
        }
        markNeedsReauthIfPermanent('Tu sesión de Google Drive requiere reconexión.');
      }
      return false;
    }
  },

  /**
   * Sube inmediatamente la configuración de Podcast a Google Drive solo si hubo cambios reales.
   */
  async syncPodcastSettingsToDrive(overrideSettings?: PodcastSettings, retryOn401: boolean = true): Promise<boolean> {
    const podcastSettings = normalizePodcastSettings(overrideSettings || getPodcastSettings());
    const digest = computePodcastSettingsDigest(podcastSettings);
    if (lastSyncedPodcastDigest && digest === lastSyncedPodcastDigest) {
      return true;
    }

    let token = this.getValidAccessToken();
    if (!token && this.isLinked()) {
      token = await this.attemptSilentTokenRefresh();
    }
    if (!token) {
      markNeedsReauthIfPermanent('Tu sesión de Google Drive requiere reconexión.');
      return false;
    }

    try {
      const rootFolderId = await this.getOrCreateFolder(token, DRIVE_ROOT_FOLDER);
      await this.uploadOrUpdateJson(token, rootFolderId, 'thea_podcast_settings.json', podcastSettings);
      lastSyncedPodcastDigest = digest;
      return true;
    } catch (e: any) {
      console.warn('[GoogleDriveService] Error sincronizando ajustes de podcast con Drive:', e);
      const is401 = e?.message?.includes('401') || e?.message?.includes('TOKEN_EXPIRED') || e?.status === 401;
      if (is401) {
        this.clearAccessToken();
        if (retryOn401) {
          const refreshedToken = await this.attemptSilentTokenRefresh();
          if (refreshedToken) {
            return this.syncPodcastSettingsToDrive(overrideSettings, false);
          }
        }
        markNeedsReauthIfPermanent('Tu sesión de Google Drive requiere reconexión.');
      }
      return false;
    }
  },

  /**
   * Sincroniza el progreso de estudio hacia Google Drive únicamente si difiere del último estado sincronizado,
   * fusionando cambios remotos más recientes antes de subir.
   */
  async pushProgressToDrive(userId: string, retryOn401: boolean = true): Promise<void> {
    if (!userId || userId === 'guest' || !isActiveDriveUser(userId)) return;

    // Reservar la cola antes de cualquier lectura. Las llamadas que esperan toman el
    // estado más reciente al empezar y omiten una carga ya confirmada por su digest.
    const generation = driveSessionGeneration;
    const upload = async (retryOn401: boolean): Promise<void> => {
      if (generation !== driveSessionGeneration || !isActiveDriveUser(userId)) return;
      // Verificar primero localmente si realmente existe una diferencia respecto al último estado sincronizado
      const initialUnified = await readUnifiedProgressAsync(userId);
      const {
        sessions: initialSessions,
        revealedQuestions: initialRevealed,
        flashcards: initialFlashcards,
      } = initialUnified;

      const hasThemeChange = getStoredThemeUpdatedAt() > 0;
      if (
        !hasThemeChange &&
        Object.keys(initialSessions).length === 0 &&
        Object.keys(initialFlashcards).length === 0 &&
        Object.keys(initialRevealed).length === 0
      ) {
        return;
      }

      const currentTheme = getStoredTheme();
      const initialDigest = computeProgressDigest(initialSessions, initialRevealed, initialFlashcards, currentTheme);
      const prevSyncedDigest = getStoredSyncDigest('progress', userId);
      if (!pendingConflicts.has('progress') && prevSyncedDigest && initialDigest === prevSyncedDigest) {
        return;
      }

      let token = this.getValidAccessToken();
      if (!token && this.isLinked()) {
        token = await this.attemptSilentTokenRefresh();
      }
      if (!token) return;

      updateState({ status: 'syncing', errorMessage: null });

      try {
        await yieldIfScrolling();
        const rootFolderId = await this.getOrCreateFolder(token, DRIVE_ROOT_FOLDER);
        const localWatermark = getRemoteWatermark(userId);

        const snapshot = await readStableSnapshot(token, rootFolderId, userId, generation, 'progress', async (rootFiles, load) => {
          const allProgressFiles = sortProgressFilesChronologically(rootFiles, userId);
          const newerRemoteFiles = allProgressFiles.filter(f =>
            f.name === `thea_progress_${userId}.json` || !f.modifiedTime || Date.parse(f.modifiedTime) > localWatermark
          );
          const remoteProgressLists = await Promise.all(newerRemoteFiles.map(f => load<any>(f)));
          return { rootFiles, allProgressFiles, remoteProgressLists };
        });
        if (!snapshot) return;
        const { rootFiles, allProgressFiles, remoteProgressLists } = snapshot;

        let userSessions = initialSessions;
        let userRevealed = initialRevealed;
        let userFlashcards = initialFlashcards;
        let finalTheme = currentTheme;
        let finalDigest = initialDigest;

        if (remoteProgressLists.length > 0) {
          const validRemote = remoteProgressLists.filter(p => p && typeof p === 'object');
          if (validRemote.length > 0 && applyRemoteProgressPayloads(userId, validRemote)) {
            const refreshed = await readUnifiedProgressAsync(userId);
            userSessions = refreshed.sessions;
            userRevealed = refreshed.revealedQuestions;
            userFlashcards = refreshed.flashcards;
            finalTheme = getStoredTheme();
            finalDigest = computeProgressDigest(userSessions, userRevealed, userFlashcards, finalTheme);
          }
        }

        if (
          !hasThemeChange &&
          Object.keys(userSessions).length === 0 &&
          Object.keys(userFlashcards).length === 0 &&
          Object.keys(userRevealed).length === 0
        ) {
          updateState({ status: 'synced', errorMessage: null });
          return;
        }

        // Evitar escritura redundante si la fusión resultó idéntica al último estado ya confirmado en Drive
        if (!pendingConflicts.has('progress') && prevSyncedDigest && finalDigest === prevSyncedDigest) {
          const remoteMaxMs = getMaxModifiedTimeMs(rootFiles);
          setRemoteWatermark(userId, Math.max(localWatermark, remoteMaxMs));
          updateState({ status: 'synced', errorMessage: null });
          return;
        }

        const now = Date.now();
        const userProgressPayload = {
          version: 1,
          updatedAt: now,
          userId,
          sessions: userSessions,
          revealedQuestions: userRevealed,
          flashcards: userFlashcards,
          theme: finalTheme,
          themeUpdatedAt: getStoredThemeUpdatedAt(),
        };
        const userProgressFileName = `thea_progress_${userId}.json`;
        if (!sameDriveSession(userId, generation)) return;
        const existing = allProgressFiles.find(file => file.name === userProgressFileName);
        await this.uploadOrUpdateJson(token, rootFolderId, userProgressFileName, userProgressPayload, existing?.id);
        if (generation !== driveSessionGeneration || !isActiveDriveUser(userId)) return;

        pendingConflicts.delete('progress');
        setStoredSyncDigest('progress', userId, finalDigest);
        if (latestUploadedServerModifiedMs > 0) {
          setRemoteWatermark(userId, Math.max(getRemoteWatermark(userId), latestUploadedServerModifiedMs));
        }
        writeLocalStorageMirror(STORAGE_LAST_SYNC_KEY, now.toString());
        updateState({
          status: 'synced',
          lastSyncTime: now,
          errorMessage: null,
        });
      } catch (e: any) {
        if (!sameDriveSession(userId, generation)) return;
        console.warn('[GoogleDriveService] Error en pushProgressToDrive:', e?.message || e);
        const { is401, isNetwork } = classifyDriveError(e);
        if (is401) {
          this.clearAccessToken();
          if (retryOn401) {
            const refreshedToken = await this.attemptSilentTokenRefresh();
            if (refreshedToken) {
              return upload(false);
            }
          }
          markNeedsReauthIfPermanent('Tu sesión de Google Drive requiere reconexión.');
        } else {
          updateState({
            status: 'error',
            errorMessage: isNetwork
              ? 'Sin conexión al subir progreso a Drive.'
              : (e?.message || 'Error al sincronizar progreso con Drive.'),
          });
        }
      }
    };
    return enqueueDriveKitsUpload(() => upload(retryOn401));
  },

  /**
   * Descarga e integra rápidamente el progreso de todos los dispositivos (thea_progress_*.json) desde Google Drive.
   */
  async pullProgressFromDrive(userId: string): Promise<boolean> {
    if (!userId || userId === 'guest') return false;
    let token = this.getValidAccessToken();
    if (!token && this.isLinked()) {
      token = await this.attemptSilentTokenRefresh();
    }
    if (!token) return false;

    try {
      const rootFolderId = await this.getOrCreateFolder(token, DRIVE_ROOT_FOLDER);
      const rootFiles = await this.listFilesInFolder(token, rootFolderId);
      const allProgressFiles = sortProgressFilesChronologically(rootFiles, userId);

      if (allProgressFiles.length === 0) return false;

      const progressList = await Promise.all(
        allProgressFiles.map(f => readSyncFile<any>(token, f))
      );

      const anyIntegrated = applyRemoteProgressPayloads(userId, progressList);

      if (anyIntegrated && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('thea_progress_synced', { detail: { userId } }));
      }
      return anyIntegrated;
    } catch (e: any) {
      console.warn('[GoogleDriveService] Error en pullProgressFromDrive:', e);
      return false;
    }
  },

  /**
   * Sube inmediatamente a Google Drive los colores, materias personalizadas y tombstones de eliminaciones.
   * Realiza fusión previa por marca temporal para que prevalezca la modificación más reciente.
   */
  async pushMateriasToDrive(userId: string, materias?: CustomMateria[], retryOn401 = true): Promise<void> {
    if (!userId || userId === 'guest' || !isActiveDriveUser(userId)) return;
    const generation = driveSessionGeneration;

    if (isPushMateriasInFlight) {
      pendingMateriasAfterInFlightUserId = userId;
      return;
    }

    let token = this.getValidAccessToken();
    if (!token && this.isLinked()) {
      token = await this.attemptSilentTokenRefresh();
    }
    if (!token) return;

    isPushMateriasInFlight = true;

    try {
      await enqueueDriveKitsUpload(async () => {
        if (!sameDriveSession(userId, generation)) return;
        const rootFolderId = await this.getOrCreateFolder(token, DRIVE_ROOT_FOLDER);
        const userMateriasFileName = `thea_materias_${userId}.json`;
        const storedLatest = getStoredCustomMaterias(userId);
        const localMaterias = materias
          ? mergeCustomMaterias(materias, storedLatest, getDeletedCustomMaterias(userId))
          : storedLatest;

        const snapshot = await readStableSnapshot(token, rootFolderId, userId, generation, 'materias', async (files, load) => {
          const remoteFiles = files.filter(f => f.name.startsWith('thea_materias_') || f.name === 'thea_custom_materias.json');
          const remotePayloads = await Promise.all(remoteFiles.map(f => load<any>(f)));
          return { remotePayloads, existing: remoteFiles.find(f => f.name === userMateriasFileName) };
        });
        if (!snapshot || !sameDriveSession(userId, generation)) return;
        const mergedState = snapshot.remotePayloads.length
          ? mergeAndPersistRemoteMaterias(userId, snapshot.remotePayloads, localMaterias)
          : { materias: localMaterias, deletedMaterias: getDeletedCustomMaterias(userId) };

        const now = Date.now();
        const uploadPayload = {
          version: 2,
          updatedAt: now,
          materias: mergedState.materias,
          deletedMaterias: mergedState.deletedMaterias,
        };

        await this.uploadOrUpdateJson(token, rootFolderId, userMateriasFileName, uploadPayload, snapshot.existing?.id);
        if (!sameDriveSession(userId, generation)) return;
        pendingConflicts.delete('materias');
        setStoredSyncDigest('materias', userId, computeMateriasDigest(mergedState.materias, mergedState.deletedMaterias));
        if (latestUploadedServerModifiedMs > 0) {
          setRemoteWatermark(userId, Math.max(getRemoteWatermark(userId), latestUploadedServerModifiedMs));
        }
        updateState({ status: 'synced', lastSyncTime: now, errorMessage: null });
      });
    } catch (e: any) {
      if (!sameDriveSession(userId, generation)) return;
      console.warn('[GoogleDriveService] Error en pushMateriasToDrive:', e);
      const { is401 } = classifyDriveError(e);
      if (is401) {
        this.clearAccessToken();
        if (retryOn401 && await this.attemptSilentTokenRefresh() && sameDriveSession(userId, generation)) {
          isPushMateriasInFlight = false;
          return this.pushMateriasToDrive(userId, materias, false);
        }
        markNeedsReauthIfPermanent('Tu sesión de Google Drive requiere reconexión.');
      } else if (pendingConflicts.has('materias')) {
        updateState({ status: 'error', errorMessage: conflictMessage });
      }
    } finally {
      isPushMateriasInFlight = false;
      if (pendingMateriasAfterInFlightUserId) {
        const nextUser = pendingMateriasAfterInFlightUserId;
        pendingMateriasAfterInFlightUserId = null;
        setTimeout(() => {
          if (sameDriveSession(nextUser, generation)) this.pushMateriasToDrive(nextUser).catch(() => {});
        }, 250);
      }
    }
  },

  /**
   * Programa la sincronización debounced/coalesced de colores y materias hacia Google Drive.
   */
  scheduleMateriasSync(userId: string, delayMs: number = 0): void {
    if (!userId || userId === 'guest') return;
    pendingMateriasUserId = userId;
    hasPendingMateriasSync = true;
    if (globalMateriasDebounceTimer) clearTimeout(globalMateriasDebounceTimer);
    const waitMs = delayMs <= 0 ? 40 : delayMs;
    globalMateriasDebounceTimer = setTimeout(() => {
      this.flushMateriasSync(userId);
    }, waitMs);
  },

  flushMateriasSync(userId?: string): void {
    if (globalMateriasDebounceTimer) {
      clearTimeout(globalMateriasDebounceTimer);
      globalMateriasDebounceTimer = null;
    }
    const targetUserId = userId || pendingMateriasUserId || authService.getCurrentUser()?.id;
    const shouldPushScheduled = hasPendingMateriasSync;
    pendingMateriasUserId = null;
    hasPendingMateriasSync = false;

    if (!targetUserId || targetUserId === 'guest') return;
    const localMat = getStoredCustomMaterias(targetUserId);
    const localDel = getDeletedCustomMaterias(targetUserId);
    const hasDirty =
      (localMat.length > 0 || Object.keys(localDel).length > 0) &&
      computeMateriasDigest(localMat, localDel) !== getStoredSyncDigest('materias', targetUserId);

    if (!shouldPushScheduled && !hasDirty) return;
    this.pushMateriasToDrive(targetUserId).catch(err => {
      console.warn('[GoogleDriveService] Error en flushMateriasSync:', err);
    });
  },

  /**
   * Programa la sincronización automática de kits hacia Google Drive únicamente si su contenido difiere del último estado sincronizado.
   */
  scheduleAutoSync(userId: string, kits: StudyKit[], delayMs: number = 0): void {
    if (!userId || userId === 'guest') return;
    const nextDigest = computeKitsDigest(kits);
    if (nextDigest === getStoredSyncDigest('kits', userId)) {
      if (globalDriveDebounceTimer) {
        clearTimeout(globalDriveDebounceTimer);
        globalDriveDebounceTimer = null;
      }
      globalDrivePendingKits = null;
      globalDrivePendingUserId = null;
      hasPendingAutoSync = false;
      return;
    }

    globalDrivePendingKits = kits;
    globalDrivePendingUserId = userId;
    hasPendingAutoSync = true;
    if (globalDriveDebounceTimer) clearTimeout(globalDriveDebounceTimer);
    const waitMs = delayMs <= 0 ? 30 : delayMs;
    globalDriveDebounceTimer = setTimeout(() => {
      this.flushAutoSync(userId, kits);
    }, waitMs);
  },

  /**
   * Programa la sincronización de progreso hacia Google Drive únicamente ante cambios locales reales.
   */
  scheduleProgressSync(userId: string, delayMs: number = 0): void {
    if (!userId || userId === 'guest') return;
    globalProgressPendingUserId = userId;
    hasPendingProgressSync = true;
    if (globalProgressDebounceTimer) clearTimeout(globalProgressDebounceTimer);
    const waitMs = delayMs <= 0 ? 40 : delayMs;
    globalProgressDebounceTimer = setTimeout(() => {
      this.flushProgressSync(userId);
    }, waitMs);
  },

  flushProgressSync(userId?: string): void {
    if (globalProgressDebounceTimer) {
      clearTimeout(globalProgressDebounceTimer);
      globalProgressDebounceTimer = null;
    }
    const targetUserId = userId || globalProgressPendingUserId || authService.getCurrentUser()?.id;
    const shouldPush = hasPendingProgressSync;
    globalProgressPendingUserId = null;
    hasPendingProgressSync = false;

    if (!shouldPush || !targetUserId || targetUserId === 'guest') return;
    this.pushProgressToDrive(targetUserId).catch(err => {
      console.warn('[GoogleDriveService] Error en flushProgressSync:', err);
    });
  },

  flushAutoSync(userId?: string, kits?: StudyKit[]): void {
    if (globalDriveDebounceTimer) {
      clearTimeout(globalDriveDebounceTimer);
      globalDriveDebounceTimer = null;
    }
    const hadPending = hasPendingAutoSync;
    const targetUserId = userId || globalDrivePendingUserId || authService.getCurrentUser()?.id;
    const targetKits = kits || globalDrivePendingKits;
    globalDrivePendingKits = null;
    globalDrivePendingUserId = null;
    hasPendingAutoSync = false;

    if (!hadPending || !targetUserId || targetUserId === 'guest') return;

    const kitsToPush = targetKits || authService.getUserKits(targetUserId);
    if (Array.isArray(kitsToPush)) {
      this.pushToDrive(targetUserId, kitsToPush).catch(err => {
        console.warn('[GoogleDriveService] Error en flushAutoSync:', err);
      });
    }
  },

  /** Recuperar bajo demanda el audio completo y validar todas las partes antes de reproducir. */
  async openPodcastAudio(ep: PodcastEpisode): Promise<Blob[]> {
    if (!ep.audio || !hasPodcastAudio(ep)) throw new Error('El episodio no contiene audio completo.');
    let folder: string | undefined;
    return openPodcastArchive(ep.audio, async name => {
      const token = this.getValidAccessToken() || (this.isLinked() && await this.attemptSilentTokenRefresh());
      if (!token) throw new Error('Se necesita conexión con Google Drive para recuperar el audio.');
      if (!folder) {
        const root = await this.getOrCreateFolder(token, DRIVE_ROOT_FOLDER);
        folder = await this.getOrCreateFolder(token, 'podcast_audio', root);
      }
      const file = await this.findFileInFolder(token, folder, name);
      if (!file) throw new Error('Falta una parte del audio en Drive.');
      return this.downloadBinaryFromDrive(token, file.id);
    });
  },

  async syncPodcastsToDrive(userId: string, kitsOverride?: StudyKit[]): Promise<boolean> {
    if (!userId || userId === 'guest' || !isActiveDriveUser(userId)) return false;
    const generation = driveSessionGeneration;

    let token = this.getValidAccessToken();
    if (!token && this.isLinked()) {
      token = await this.attemptSilentTokenRefresh();
    }
    if (!token) return false;

    try {
      return await enqueueDriveKitsUpload(async () => {
      if (!sameDriveSession(userId, generation)) return false;
      const rootFolderId = await this.getOrCreateFolder(token, DRIVE_ROOT_FOLDER);
      const needsFullHydrationForPodcasts =
        !Array.isArray(kitsOverride) ||
        kitsOverride.length === 0 ||
        kitsOverride.some(k => k?._isRamSlimmed);
      const sourceKits = needsFullHydrationForPodcasts
        ? await authService.getFullKitsForSyncAsync(userId, kitsOverride)
        : kitsOverride;
      if (!sameDriveSession(userId, generation)) return false;
      const mergeRes = await writePodcastBackup(userId, token, rootFolderId, sourceKits);

      const hasNewRemotePodcast = kitsHaveMeaningfulDifference(sourceKits, mergeRes.mergedKits);
      if (hasNewRemotePodcast) {
        await authService.saveUserKitsAsync(userId, mergeRes.mergedKits);
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('thea_drive_kits_updated', {
            detail: { userId, kits: mergeRes.mergedKits, deletedIds: [] }
          }));
        }
      }
      if (mergeRes.positionsUpdated && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('contrareloj_podcast_position_synced', { detail: { userId } }));
      }
      if (latestUploadedServerModifiedMs > 0) {
        setRemoteWatermark(userId, Math.max(getRemoteWatermark(userId), latestUploadedServerModifiedMs));
      }
      return true;
      });
    } catch (e) {
      console.warn('[GoogleDriveService] Error sincronizando podcasts con Drive:', e);
      return false;
    }
  },

  schedulePodcastSync(userId: string, kitsOverride?: StudyKit[], delayMs: number = 1200): void {
    if (!userId || userId === 'guest') return;
    pendingPodcastSyncUserId = userId;
    if (kitsOverride) pendingPodcastSyncKits = kitsOverride;
    hasPendingPodcastSync = true;
    if (globalPodcastDebounceTimer) clearTimeout(globalPodcastDebounceTimer);
    globalPodcastDebounceTimer = setTimeout(() => {
      this.flushPodcastSync(userId, kitsOverride);
    }, Math.max(20, delayMs));
  },

  flushPodcastSync(userId?: string, kitsOverride?: StudyKit[]): void {
    if (globalPodcastDebounceTimer) {
      clearTimeout(globalPodcastDebounceTimer);
      globalPodcastDebounceTimer = null;
    }
    const hadPending = hasPendingPodcastSync;
    const targetUser = userId || pendingPodcastSyncUserId || authService.getCurrentUser()?.id;
    const targetKits = kitsOverride || pendingPodcastSyncKits || undefined;
    pendingPodcastSyncUserId = null;
    pendingPodcastSyncKits = null;
    hasPendingPodcastSync = false;
    if (!hadPending || !targetUser || targetUser === 'guest') return;
    this.syncPodcastsToDrive(targetUser, targetKits).catch(() => {});
  },

  /**
   * Sube la base limpia de un kit (sin preguntas/guía/podcast previos) como paquete dividido en Google Drive:
   * - Manifiesto JSON ligero (esquema v3, solo metadatos de activos).
   * - Partes binarias ZIP WebP/JPEG (<= 3.0 MB c/u) con todas las imágenes comprimidas.
   * Devuelve el enlace corto `/s/:fileId` y estadísticas del paquete.
   */
  async shareKitPublicly(
    kit: StudyKit,
    _mode?: string,
    _subtopic?: string,
    onProgress?: (statusText: string) => void
  ): Promise<{ shareUrl: string; fileId: string; stats: SharePackageStats }> {
    onProgress?.('Verificando acceso a Google Drive...');
    let token = this.getValidAccessToken();
    if (!token && this.isLinked()) {
      token = await this.attemptSilentTokenRefresh();
    }
    if (!token) {
      token = await this.requestGoogleAccess();
    }
    if (!token) {
      throw new Error('Debes iniciar sesión con Google Drive para compartir este kit.');
    }

    // 1. Obtener o crear carpeta raíz ContraReloj_CloudData y subcarpeta 'shared_kits'
    onProgress?.('Conectando carpetas en Google Drive...');
    const rootFolderId = await this.getOrCreateFolder(token, DRIVE_ROOT_FOLDER);
    const sharedFolderId = await this.getOrCreateFolder(token, 'shared_kits', rootFolderId);

    // 2. Hidratar metadatos completos si el kit está aligerado en RAM (las imágenes se leen en streaming de 4 en 4)
    onProgress?.('Preparando material base e imágenes...');
    let sourceKit = kit;
    if (kit._isRamSlimmed || (!kit.chunks?.length && !kit.sourceText)) {
      const full = await authService.getFullKitAsync(authService.getCurrentUser()?.id || null, kit.id);
      if (full) sourceKit = full;
    }

    const now = Date.now();
    const { kit: cleanBaseKit } = buildCleanBaseKitPayload(sourceKit, now);
    const rawAssets = Array.isArray(sourceKit.assets) ? sourceKit.assets : [];

    // 3. Comprimir y empaquetar imágenes en streaming (4 concurrentes) en partes ZIP binarias (<= 3.0 MB c/u)
    let assetPackFileIds: string[] = [];
    let packedTotalBytes = 0;
    let packedAssetCount = 0;
    let partCount = 0;

    try {
      if (rawAssets.length > 0) {
        onProgress?.(`Optimizando ${rawAssets.length} imágenes para enlace ligero...`);
        const resolveAssetDataUrl = async (assetId: string): Promise<string | undefined> => {
          const local = await getAssetById(assetId, { skipCache: true });
          if (local?.dataUrl) return local.dataUrl;
          const driveMap = await this.prioritizeAssetsDownload([assetId]);
          return driveMap.get(assetId)?.dataUrl;
        };
        const packed = await packAssetsIntoZipParts(
          rawAssets,
          MAX_ASSET_ZIP_PART_BYTES,
          (done, total) => {
            onProgress?.(`Comprimiendo imágenes (${done}/${total})...`);
          },
          resolveAssetDataUrl
        );

        cleanBaseKit.assets = packed.manifestAssetMeta;
        packedTotalBytes = packed.totalBytes;
        packedAssetCount = packed.packedAssetCount;
        partCount = packed.parts.length;

        if (packed.parts.length > 0) {
          assetPackFileIds = new Array(packed.parts.length);
          let nextIdx = 0;
          let uploadedParts = 0;
          const UPLOAD_CONCURRENCY = 3;

          const uploadWorker = async () => {
            while (nextIdx < packed.parts.length) {
              const idx = nextIdx++;
              const partBytes = packed.parts[idx];
              const partName = `contrareloj_shared_assets_${kit.id}_p${idx + 1}.zip`;
              const partFileId = await this.uploadOrUpdateBinary(token, sharedFolderId, partName, partBytes, 'application/zip');
              const partPublicOk = await this.setFilePublicReadable(token, partFileId);
              if (!partPublicOk) {
                throw new Error('Tu cuenta de Google Workspace bloqueó el acceso público para el paquete de imágenes compartidas.');
              }
              assetPackFileIds[idx] = partFileId;
              uploadedParts++;
              onProgress?.(`Subiendo paquete de imágenes (${uploadedParts}/${packed.parts.length})...`);
            }
          };

          await Promise.all(
            Array.from({ length: Math.min(UPLOAD_CONCURRENCY, packed.parts.length) }, () => uploadWorker())
          );
        }
      }
    } finally {
      purgeAssetMemoryCache();
    }

    // 4. Construir manifiesto JSON ligero v3 (sin base64 de imágenes)
    const manifest: SharedKitManifestV3 = {
      version: SHARED_KIT_SCHEMA_VERSION,
      kit: cleanBaseKit,
      sharedAt: now,
      ownerName: currentState.userName || 'Usuario de ContraReloj+',
      baseOnly: true,
      assetCount: packedAssetCount,
      assetPackFileIds,
      assetPackPartCount: partCount,
      embeddedPartNames: [],
      totalAssetBytes: packedTotalBytes,
    };

    const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest)).length;
    if (manifestBytes > 4 * 1024 * 1024) {
      throw new Error('El manifiesto del kit supera el límite de 4 MB para enlaces compartidos. Usa la exportación local .crkit.');
    }
    const fileName = `contrareloj_shared_kit_${kit.id}.json`;

    onProgress?.('Subiendo manifiesto ligero del kit...');
    const fileId = await this.uploadOrUpdateJson(token, sharedFolderId, fileName, manifest);

    onProgress?.('Habilitando acceso público al enlace...');
    const manifestPublicOk = await this.setFilePublicReadable(token, fileId);
    if (!manifestPublicOk) {
      throw new Error('Google Drive no permitió habilitar lectura pública para este enlace (posible restricción de Google Workspace). Usa la exportación offline .crkit.');
    }

    // 5. Registrar manifiesto en caché del proxy para resolución instantánea
    onProgress?.('Sincronizando enlace corto rápido...');
    try {
      await fetch('/api/drive/shared', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`,
        },
        body: JSON.stringify({
          fileId,
          data: manifest,
        }),
        signal: AbortSignal.timeout(4500),
      });
    } catch (regErr) {
      console.warn('[GoogleDriveService] Aviso registrando kit en caché del proxy:', regErr);
    }

    const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5173';
    const shareUrl = `${origin}/s/${fileId}`;

    return {
      shareUrl,
      fileId,
      stats: {
        manifestBytes,
        assetCount: packedAssetCount,
        assetZipParts: partCount,
        totalAssetBytes: packedTotalBytes,
        totalBytes: manifestBytes + packedTotalBytes,
      },
    };
  },

  /**
   * Finaliza la importación de un kit base independiente:
   * - Remapea IDs y garantiza estado limpio al 0%.
   * - Espera a que TODAS las imágenes se persistan en IndexedDB antes de devolver el kit.
   * - Intenta generar de forma no bloqueante el primer lote de preguntas Smart Study si la IA está disponible.
   * - NO llama pushKitImmediately internamente (el caller coordina una única subida con estado fresco).
   */
  async finalizeImportedBaseKit(
    rawKit: unknown,
    unpackedAssets: DocumentAsset[],
    currentUserId: string | null,
    onProgress?: (statusText: string) => void,
    signal?: AbortSignal
  ): Promise<StudyKit> {
    signal?.throwIfAborted();
    const importedKit = reconstructBaseKitForRecipient(rawKit, unpackedAssets, { forceBaseOnly: true });
    const now = importedKit.updatedAt || Date.now();
    const normalizedUserId = (!currentUserId || currentUserId === 'guest') ? null : currentUserId;

    // 1. Persistir TODAS las imágenes en IndexedDB con await antes de retornar (elimina condición de carrera)
    if (Array.isArray(importedKit.assets) && importedKit.assets.length > 0) {
      const assetsWithData = importedKit.assets.filter((a) => Boolean(a.dataUrl));
      if (assetsWithData.length > 0) {
        onProgress?.(`Guardando ${assetsWithData.length} imágenes en tu biblioteca local...`);
        await saveAssetsToIndexedDB(assetsWithData);
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('thea_assets_synced'));
        }
      }
    }

    signal?.throwIfAborted();
    // 2. Generación inicial no fatal de Smart Study (si hay IA operativa y no está en pausa de cuota)
    const hasUsableSource =
      (importedKit.sourceText && importedKit.sourceText.trim().length >= 80) ||
      (Array.isArray(importedKit.chunks) && importedKit.chunks.some((c) => c.text && c.text.trim().length >= 40));

    if (hasUsableSource) {
      try {
        const aiMod = await import('./aiService');
        signal?.throwIfAborted();
        const quota = aiMod.getGroqQuotaGateStatus(true);
        if (aiMod.isAIWorking() && !quota.allInCooldown) {
          onProgress?.('Preparando tus primeras preguntas personalizadas...');
          const batchRes = await Promise.race([
            aiMod.generateInitialFastKitBatch(
              importedKit.sourceText || '',
              importedKit.chunks,
              undefined,
              { title: importedKit.title, category: importedKit.category },
              undefined,
              signal
            ),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 22000)),
          ]);
          if (batchRes && Array.isArray(batchRes.questions) && batchRes.questions.length > 0) {
            importedKit.questions = batchRes.questions;
          }
        }
      } catch (aiErr) {
        signal?.throwIfAborted();
        console.warn('[GoogleDriveService] Aviso generando lote inicial de Smart Study (continuando con kit base):', aiErr);
      }
    }

    signal?.throwIfAborted();
    // 3. Guardar localmente sin dataUrl pesados (las imágenes ya residen en IndexedDB) y liberar buffers en RAM
    const strippedForStorage = stripAssetDataUrlsFromKit(importedKit, true);
    unpackedAssets.length = 0;
    purgeAssetMemoryCache();
    const existingKits = authService.getUserKits(normalizedUserId);
    unrecordDeletedKitId(importedKit.id);
    const nextKits = [strippedForStorage, ...existingKits.filter((k) => k.id !== importedKit.id)];
    await authService.saveUserKitsAsync(normalizedUserId, nextKits);

    // Resetear progreso de flashcards y SmartStudy a 0% limpio
    try {
      flashcardProgressService.saveFlashcardProgress(normalizedUserId, importedKit.id, {
        version: 1,
        kitId: importedKit.id,
        masteryMap: {},
        currentIdx: 0,
        resetAt: now,
        updatedAt: now,
      });
      authService.clearSmartStudySession(normalizedUserId, importedKit.id);
    } catch (progErr) {
      console.warn('[GoogleDriveService] Error reseteando progreso del kit importado:', progErr);
    }

    return strippedForStorage;
  },

  /**
   * Importa un kit base compartido desde un archivo `.crkit` offline portátil.
   */
  async importKitFromCrkitFile(
    file: File | Blob,
    currentUserId: string | null,
    onProgress?: (statusText: string) => void,
    signal?: AbortSignal
  ): Promise<StudyKit> {
    signal?.throwIfAborted();
    onProgress?.('Leyendo paquete offline .crkit...');
    const { manifest, unpackedAssets } = await parseOfflineCrkitFile(file);
    return this.finalizeImportedBaseKit(manifest.kit, unpackedAssets, currentUserId, onProgress, signal);
  },

  /**
   * Descarga un kit de estudio compartido desde Google Drive o el payload de enlace seguro.
   * Reconstruye la base limpia al 0% (con imágenes de partes ZIP binarias si existen).
   */
  async importSharedKitFromDrive(
    fileId: string,
    currentUserId: string | null,
    compressedPayload?: string | null,
    onProgress?: (statusText: string) => void,
    signal?: AbortSignal
  ): Promise<StudyKit> {
    signal?.throwIfAborted();
    let rawManifest: Partial<SharedKitManifestV3> | null = null;
    let rawKit: StudyKit | null = null;

    // Obtener payload desde argumento, hash de la ventana o query search
    let targetPayload = (compressedPayload && compressedPayload.trim()) ? compressedPayload.trim() : null;
    if (!targetPayload && typeof window !== 'undefined') {
      if (window.location.hash) {
        const hashClean = window.location.hash.replace(/^#/, '');
        const hashParams = new URLSearchParams(hashClean);
        targetPayload = hashParams.get('sk') || hashParams.get('payload');
      }
      if (!targetPayload && window.location.search) {
        const searchParams = new URLSearchParams(window.location.search);
        targetPayload = searchParams.get('sk');
      }
    }

    // Capa 1: Si viene payload comprimido en la URL o hash, descomprimir inmediatamente (0ms)
    if (targetPayload && targetPayload.trim()) {
      try {
        onProgress?.('Leyendo enlace rápido...');
        let base64 = decodeURIComponent(targetPayload.trim()).replace(/-/g, '+').replace(/_/g, '/');
        while (base64.length % 4 !== 0) {
          base64 += '=';
        }
        const binary = atob(base64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
          bytes[i] = binary.charCodeAt(i);
        }
        if (typeof DecompressionStream !== 'undefined') {
          const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
          const text = await new Response(stream).text();
          const parsed = JSON.parse(text);
          if (parsed?.kit && parsed.kit.title) {
            rawManifest = parsed;
            rawKit = parsed.kit;
          } else if (parsed?.title) {
            rawKit = parsed;
          }
        }
      } catch (decompErr) {
        signal?.throwIfAborted();
        console.warn('[GoogleDriveService] Intento de descompresión URL falló, continuando con descarga remota:', decompErr);
      }
    }

    // Capa 2: Proxy de servidor sin restricciones de CORS (/api/drive/shared)
    if (!rawKit && fileId) {
      try {
        onProgress?.('Descargando base del kit compartido...');
        const proxyRes = await fetch(`/api/drive/shared?fileId=${encodeURIComponent(fileId)}`, {
          signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000),
        });
        if (proxyRes.ok) {
          const proxyJson = await proxyRes.json();
          if (proxyJson?.success && proxyJson?.data) {
            const data = proxyJson.data;
            if (data?.kit) {
              rawManifest = data;
              rawKit = data.kit;
            } else {
              rawKit = data;
            }
          }
        }
      } catch (proxyErr) {
        signal?.throwIfAborted();
        console.warn('[GoogleDriveService] Proxy /api/drive/shared falló, probando con token Drive:', proxyErr);
      }
    }

    signal?.throwIfAborted();
    // Capa 3: Fallback con el token del usuario actual (sin popups en segundo plano)
    let cachedToken: string | null = null;
    if (!rawKit && fileId) {
      cachedToken = this.getValidAccessToken();
      if (!cachedToken && this.isLinked()) {
        try {
          cachedToken = await this.attemptSilentTokenRefresh();
        } catch {}
      }

      if (cachedToken) {
        try {
          onProgress?.('Descargando manifiesto desde tu sesión de Google Drive...');
          const rawData = await this.readJsonFromDrive<any>(cachedToken, fileId, signal);
          if (rawData?.kit) {
            rawManifest = rawData;
            rawKit = rawData.kit;
          } else {
            rawKit = rawData;
          }
        } catch (readErr: any) {
          signal?.throwIfAborted();
          console.warn('[GoogleDriveService] Descarga directa de Drive falló:', readErr);
        }
      }
    }

    if (!rawKit || !rawKit.title) {
      throw new Error('No se pudo acceder al kit de Google Drive (código 404 o acceso restringido).');
    }

    // Descargar y desempaquetar partes binarias ZIP de imágenes si el manifiesto v3 las referencia
    let unpackedAssets: DocumentAsset[] = [];
    const partIds = Array.isArray(rawManifest?.assetPackFileIds)
      ? rawManifest.assetPackFileIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
      : [];

    if (partIds.length > 0) {
      onProgress?.(`Descargando imágenes (0/${partIds.length})...`);
      const partBuffers: Array<Uint8Array | null> = new Array(partIds.length).fill(null);
      let nextIdx = 0;
      let doneCount = 0;
      const DL_CONCURRENCY = 3;

      const downloadWorker = async () => {
        while (nextIdx < partIds.length) {
          signal?.throwIfAborted();
          const i = nextIdx++;
          const partId = partIds[i];
          try {
            const proxyRes = await fetch(`/api/drive/shared?fileId=${encodeURIComponent(partId)}&binary=1`, {
              signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000),
            });
            if (proxyRes.ok) {
              const arr = new Uint8Array(await proxyRes.arrayBuffer());
              if (arr.length > 4) {
                partBuffers[i] = arr;
              }
            }
          } catch (binErr) {
            signal?.throwIfAborted();
            console.warn(`[GoogleDriveService] Proxy binario falló para parte ${i + 1}:`, binErr);
          }

          if (!partBuffers[i]) {
            try {
              if (!cachedToken) {
                cachedToken = this.getValidAccessToken() || (this.isLinked() ? await this.attemptSilentTokenRefresh().catch(() => null) : null);
              }
              if (cachedToken) {
                partBuffers[i] = await this.downloadBinaryFromDrive(cachedToken, partId, signal);
              }
            } catch (drvErr) {
              signal?.throwIfAborted();
              console.warn(`[GoogleDriveService] Fallback Drive binario falló para parte ${i + 1}:`, drvErr);
            }
          }

          doneCount++;
          onProgress?.(`Descargando imágenes (${doneCount}/${partIds.length})...`);
        }
      };

      await Promise.all(
        Array.from({ length: Math.min(DL_CONCURRENCY, partIds.length) }, () => downloadWorker())
      );

      const validBuffers = partBuffers.filter((b): b is Uint8Array => Boolean(b));
      if (validBuffers.length > 0) {
        onProgress?.('Desempaquetando imágenes del kit...');
        unpackedAssets = await unpackAssetZipParts(validBuffers);
      }
    }

    return this.finalizeImportedBaseKit(rawKit, unpackedAssets, currentUserId, onProgress, signal);
  },

  /**
   * Vacía de inmediato todos los respaldos pendientes (flashcards IDB, progreso, podcasts y kits) al ocultar pestaña o salir.
   */
  flushAllPendingSyncs(userId?: string): void {
    flashcardProgressService.flushPendingSaves();
    this.flushPodcastSync(userId);
    this.flushAutoSync(userId);
    this.flushProgressSync(userId);
    this.flushMateriasSync(userId);
  },
};

let globalPodcastDebounceTimer: any = null;
let pendingPodcastSyncUserId: string | null = null;
let pendingPodcastSyncKits: StudyKit[] | null = null;
let hasPendingPodcastSync = false;

let globalDriveDebounceTimer: any = null;
let globalDrivePendingKits: StudyKit[] | null = null;
let globalDrivePendingUserId: string | null = null;
let hasPendingAutoSync = false;

let globalProgressDebounceTimer: any = null;
let globalProgressPendingUserId: string | null = null;
let hasPendingProgressSync = false;

let globalMateriasDebounceTimer: any = null;
let pendingMateriasUserId: string | null = null;
let hasPendingMateriasSync = false;
let isPushMateriasInFlight = false;
let pendingMateriasAfterInFlightUserId: string | null = null;

// Registrar el descargador prioritario de activos en storageService para hidratar imágenes automáticamente
registerDriveAssetDownloader((assetIds) => googleDriveService.prioritizeAssetsDownload(assetIds));
