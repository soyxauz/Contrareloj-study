import React, { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react';
import type { StudyKit, StudyMode, DeveloperSettings, User } from './types';
import { BookOpen, AlertCircle, CheckCircle2, RefreshCw, X } from 'lucide-react';
import { GoogleDriveAuthGate } from './components/GoogleDriveAuthGate';
import { authService } from './services/authService';
import {
  isCorruptedKit,
  requestPersistentStorage,
  mergeKitsByUpdatedAt,
  recordDeletedKitId,
  recordDeletedKitIds,
  getDeletedKitIds,
  purgeAssetMemoryCache,
  clearAllStoredAssets,
  clearDeletedKitTombstones,
  clearInMemoryStorageCaches,
  stripAssetDataUrlsFromKit,
  cleanOrphanAssetsFromIndexedDB,
  safeLocalStorageSetItem,
  writeLocalStorageMirror,
  notifyQuotaExceeded,
  type LocalSaveFailure,
  unrecordDeletedKitId,
} from './services/storageService';
import { clearActiveGlobalStatsSnapshot } from './services/statsService';
import { purgeImageCleanerCache } from './utils/imageCleaner';
import { revokeAllAzureAudioUrls } from './services/azureEdgeTtsService';
import { revokeAllPodcastAudioUrls, savePodcastSettings } from './services/geminiAudioService';
import { googleDriveService } from './services/googleDriveService';
import { resetAISettingsToDefault, saveAISettings } from './services/aiSettings';
import type { InputTab } from './components/CreateStudyKitView';
import { restoreCustomMateriasAsync } from './services/materiaService';
import { initUltraLightSmoothScroll, resetUltraLightSmoothScroll } from './utils/smoothScroll';
import { useTheme, initTheme } from './services/themeService';
import {
  savePendingShareIntent,
  peekPendingShareIntent,
  clearPendingShareIntent,
} from './utils/kitSharePackage';

const resolveStudyModeFromPathname = (path: string): StudyMode => {
  if (path.startsWith('/kit/') || path.startsWith('/s/') || path.startsWith('/smartStudy/')) return 'smart-study';
  if (path.startsWith('/study/')) return 'study-guide';
  if (path.startsWith('/flashcards')) return 'flashcards';
  if (path.startsWith('/podcast')) return 'podcast';
  if (path.startsWith('/tests')) return 'tests';
  if (path.startsWith('/images')) return 'images';
  if (path.startsWith('/ask-thea')) return 'ask-thea';
  if (path.startsWith('/oral-lesson')) return 'oral-lesson';
  if (path.startsWith('/analytics')) return 'analytics';
  if (path.startsWith('/create')) return 'create';
  return 'home';
};

// Carga diferida (Lazy Loading) de vistas y barra principal para arranque ultrarrápido
const Navbar = React.lazy(() => import('./components/Navbar').then(m => ({ default: m.Navbar })));
const MobileBottomNav = React.lazy(() => import('./components/MobileBottomNav').then(m => ({ default: m.MobileBottomNav })));
const HomeView = React.lazy(() => import('./components/HomeView').then(m => ({ default: m.HomeView })));
const ShareKitModal = React.lazy(() => import('./components/ShareKitModal').then(m => ({ default: m.ShareKitModal })));

// Carga diferida (Lazy Loading) de vistas secundarias para arranque ultrarrápido
const SmartStudyView = React.lazy(() => import('./components/SmartStudyView').then(m => ({ default: m.SmartStudyView })));
const StudyGuideView = React.lazy(() => import('./components/StudyGuideView').then(m => ({ default: m.StudyGuideView })));
const ImagesGalleryView = React.lazy(() => import('./components/ImagesGalleryView').then(m => ({ default: m.ImagesGalleryView })));
const PodcastView = React.lazy(() => import('./components/PodcastView').then(m => ({ default: m.PodcastView })));
const AskTheaView = React.lazy(() => import('./components/AskTheaView').then(m => ({ default: m.AskTheaView })));
const OralLessonView = React.lazy(() => import('./components/OralLessonView').then(m => ({ default: m.OralLessonView })));
const PracticeTestView = React.lazy(() => import('./components/PracticeTestView').then(m => ({ default: m.PracticeTestView })));
const FlashcardsView = React.lazy(() => import('./components/FlashcardsView').then(m => ({ default: m.FlashcardsView })));
const AnalyticsView = React.lazy(() => import('./components/AnalyticsView').then(m => ({ default: m.AnalyticsView })));
const CreateStudyKitView = React.lazy(() => import('./components/CreateStudyKitView').then(m => ({ default: m.CreateStudyKitView })));
const AISettingsModal = React.lazy(() => import('./components/AISettingsModal').then(m => ({ default: m.AISettingsModal })));
const AuthModal = React.lazy(() => import('./components/AuthModal').then(m => ({ default: m.AuthModal })));
const GoogleDriveModal = React.lazy(() => import('./components/GoogleDriveModal').then(m => ({ default: m.GoogleDriveModal })));

const ViewLoadingFallback: React.FC = () => (
  <div className="flex-1 flex items-center justify-center py-24 min-h-[400px]">
    <div className="flex flex-col items-center gap-3">
      <div className="w-8 h-8 rounded-full border-2 border-violet-500/30 border-t-violet-500 animate-spin" />
      <span className="text-xs text-slate-400 font-medium">Cargando módulo de estudio...</span>
    </div>
  </div>
);

interface ErrorBoundaryProps {
  onReset: () => void;
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error?: Error;
}

class ViewErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('[ViewErrorBoundary] Error capturado en vista:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="max-w-md mx-auto px-6 py-24 text-center animate-fadeIn">
          <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-violet-600/20 border border-violet-500/30 flex items-center justify-center text-violet-400">
            <BookOpen className="w-8 h-8" />
          </div>
          <h3 className="text-xl font-bold text-white mb-2">Se produjo un problema al cargar esta vista</h3>
          <p className="text-sm text-slate-400 mb-6">
            Tus datos y progresos están a salvo. Puedes regresar a la pantalla principal para reabrir el kit.
          </p>
          <button
            onClick={() => {
              this.setState({ hasError: false });
              this.props.onReset();
            }}
            className="px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold text-sm transition-all cursor-pointer shadow-lg shadow-violet-900/30"
          >
            Volver al Inicio
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

const STORAGE_CURRENT_KIT_KEY = 'thea_currentkit_id';

interface AppHistoryState {
  mode: StudyMode;
  kitId?: string | null;
  modal?: 'ai' | 'auth' | 'drive' | null;
}

export const App: React.FC = () => {
  // Refs frescas para eliminar stale closures en popstate y sincronización
  const currentModeRef = useRef<StudyMode>('home');
  const currentKitRef = useRef<StudyKit | null>(null);
  const currentUserRef = useRef<User | null>(null);
  const isImportingSharedKitRef = useRef<boolean>(false);

  // User Authentication & Google Drive Auth Gate State
  const [isDriveLinked, setIsDriveLinked] = useState<boolean>(() => googleDriveService.isLinked());
  const [currentUser, setCurrentUser] = useState<User | null>(() => {
    const user = authService.getCurrentUser();
    if (user) return user;
    if (typeof localStorage !== 'undefined') {
      const gProf = localStorage.getItem('thea_gdrive_profile');
      if (gProf) {
        try {
          const p = JSON.parse(gProf);
          return {
            id: `usr_g_${p.id}`,
            username: p.email ? p.email.split('@')[0] : 'usuario',
            displayName: p.name || 'Usuario Google',
            createdAt: new Date().toISOString(),
            email: p.email || '',
            googleId: p.id,
            avatarUrl: p.avatarUrl || p.picture,
          };
        } catch {}
      }
    }
    return null;
  });

  // Estado para importar Kit compartido desde URL corta (/s/:fileId) o parámetros (?shared_drive_id=... o ?sk=... o #sk=...)
  const [sharedFileId, setSharedFileId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    // 1. Extraer de la ruta corta nativa /s/:fileId
    const sMatch = window.location.pathname.match(/^\/s\/([^/?#]+)/i);
    if (sMatch && sMatch[1]) {
      return decodeURIComponent(sMatch[1]);
    }
    // 2. Extraer de query params (?shared_drive_id=... o ?d=...)
    const params = new URLSearchParams(window.location.search);
    let id = params.get('shared_drive_id') || params.get('d');
    if (!id && window.location.hash) {
      const hash = window.location.hash.replace(/^#/, '');
      const hashParams = new URLSearchParams(hash);
      id = hashParams.get('shared_drive_id') || hashParams.get('d') || hashParams.get('id');
    }
    if (id) return id;
    // 3. Recuperar intención pendiente guardada antes del inicio de sesión con Google
    return peekPendingShareIntent()?.fileId || null;
  });
  const [sharedPayload, setSharedPayload] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const params = new URLSearchParams(window.location.search);
    let sk = params.get('sk');
    if (!sk && window.location.hash) {
      const hash = window.location.hash.replace(/^#/, '');
      const hashParams = new URLSearchParams(hash);
      sk = hashParams.get('sk') || hashParams.get('payload');
    }
    if (sk) return sk;
    return peekPendingShareIntent()?.payload || null;
  });
  const [isImportingFile, setIsImportingFile] = useState(false);
  const importUserId = currentUser?.id || null;
  const isImportingSharedKit = isImportingFile || Boolean((sharedFileId || sharedPayload) && isDriveLinked && importUserId);
  const [importProgressText, setImportProgressText] = useState<string>('');
  const [toastNotification, setToastNotification] = useState<string | null>(null);
  const [storageWarning, setStorageWarning] = useState<LocalSaveFailure | null>(null);
  useEffect(() => {
    const warn = (event: Event) => setStorageWarning((event as CustomEvent<LocalSaveFailure>).detail || 'write');
    window.addEventListener('thea_storage_warning', warn);
    return () => window.removeEventListener('thea_storage_warning', warn);
  }, []);
  const [kitToShare, setKitToShare] = useState<{ kit: StudyKit } | null>(null);

  const [showAuthModal, setShowAuthModal] = useState(false);
  const [showGoogleDriveModal, setShowGoogleDriveModal] = useState(false);
  const [showAIModal, setShowAIModal] = useState(false);
  const [driveNeedsReauth, setDriveNeedsReauth] = useState<boolean>(() => googleDriveService.getState().status === 'needs_reauth');
  const isLoggingOutRef = useRef(false);
  const isHydratedRef = useRef(false);
  const isStartupHydrationRef = useRef(true);
  const skipNextKitsEffectSaveRef = useRef(false);
  const latestSelectedKitIdRef = useRef<string | null>(null);
  const modeCleanupTimerRef = useRef<any>(null);
  const activeImportRef = useRef<AbortController | null>(null);
  const authRevision = useRef(0);
  useLayoutEffect(() => () => activeImportRef.current?.abort(), [currentUser?.id]);
  const [hydratingKitIds] = useState<Set<string>>(() => new Set());
  const hydrationControllersRef = useRef<Map<string, AbortController>>(new Map());

  useEffect(() => {
    const controllers = hydrationControllersRef.current;
    return () => {
      controllers.forEach(ctrl => ctrl.abort());
      controllers.clear();
    };
  }, []);

  useEffect(() => {
    const unsubscribe = googleDriveService.subscribe((state) => {
      const needs = state.status === 'needs_reauth';
      setDriveNeedsReauth(prev => prev !== needs ? needs : prev);
      setIsDriveLinked(googleDriveService.isLinked());
    });
    return unsubscribe;
  }, []);

  // Escuchar cambios de hash o popstate para enlaces compartidos dinámicos (/s/:id o params)
  useEffect(() => {
    const handleHashOrPopState = () => {
      const sMatch = window.location.pathname.match(/^\/s\/([^/?#]+)/i);
      const searchParams = new URLSearchParams(window.location.search);
      const hash = window.location.hash ? window.location.hash.replace(/^#/, '') : '';
      const hashParams = new URLSearchParams(hash);

      const fId = (sMatch && sMatch[1] ? decodeURIComponent(sMatch[1]) : null) ||
                  searchParams.get('shared_drive_id') ||
                  searchParams.get('d') ||
                  hashParams.get('shared_drive_id') ||
                  hashParams.get('d') ||
                  hashParams.get('id');
      const sk = searchParams.get('sk') || hashParams.get('sk') || hashParams.get('payload');

      if (fId && fId !== sharedFileId) setSharedFileId(fId);
      if (sk && sk !== sharedPayload) setSharedPayload(sk);
    };

    window.addEventListener('hashchange', handleHashOrPopState);
    window.addEventListener('popstate', handleHashOrPopState);
    return () => {
      window.removeEventListener('hashchange', handleHashOrPopState);
      window.removeEventListener('popstate', handleHashOrPopState);
    };
  }, [sharedFileId, sharedPayload]);

  // Carga inicial robusta de kits (para usuario autenticado o sesión de invitado con kits de fábrica garantizados)
  const [kits, setKits] = useState<StudyKit[]>(() => {
    const initialUserId = authService.getCurrentUser()?.id || null;
    const savedCurrentId = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_CURRENT_KIT_KEY) : null;
    const initialKits = authService
      .getUserKits(initialUserId)
      .filter(k => !isCorruptedKit(k))
      .map(k => stripAssetDataUrlsFromKit(k, k.id === savedCurrentId));
    if (savedCurrentId) {
      if (['bio-respiration', 'cs-algorithms', 'cs-algo'].includes(savedCurrentId)) {
        try { localStorage.removeItem(STORAGE_CURRENT_KIT_KEY); } catch {}
      } else {
        const activeIdx = initialKits.findIndex(k => k.id === savedCurrentId);
        if (activeIdx > 0) {
          const active = initialKits[activeIdx];
          const rest = initialKits.filter((_, i) => i !== activeIdx);
          return [active, ...rest];
        }
      }
    }
    return initialKits;
  });

  const kitsRef = useRef<StudyKit[]>(kits);
  useLayoutEffect(() => {
    kitsRef.current = kits;
  }, [kits]);

  // Selección inicial del kit activo (soporta detección de ID en rutas jerárquicas /study/:id y /smartStudy/:id)
  const [selectedKit, setCurrentKit] = useState<StudyKit | null>(() => {
    let targetKitId: string | null = null;
    if (typeof window !== 'undefined') {
      const match = window.location.pathname.match(/^\/(?:study|smartStudy|kit|flashcards)\/([^/?#]+)/i);
      if (match && match[1]) {
        targetKitId = decodeURIComponent(match[1]);
      }
    }
    if (!targetKitId && typeof localStorage !== 'undefined') {
      targetKitId = localStorage.getItem(STORAGE_CURRENT_KIT_KEY);
    }
    if (targetKitId) {
      if (['bio-respiration', 'cs-algorithms', 'cs-algo'].includes(targetKitId)) {
        try { localStorage.removeItem(STORAGE_CURRENT_KIT_KEY); } catch {}
      } else {
        const found = kits.find(k => k.id === targetKitId && !isCorruptedKit(k));
        if (found) return stripAssetDataUrlsFromKit(found, true);
      }
    }
    const cleanFirst = kits.find(k => !isCorruptedKit(k));
    if (cleanFirst) {
      writeLocalStorageMirror(STORAGE_CURRENT_KIT_KEY, cleanFirst.id);
      return stripAssetDataUrlsFromKit(cleanFirst, true);
    }
    return null;
  });


  const currentKit = selectedKit && isCorruptedKit(selectedKit)
    ? kits.find(kit => !isCorruptedKit(kit)) || null
    : selectedKit;

  const [currentMode, setCurrentMode] = useState<StudyMode>(() => {
    if (typeof window !== 'undefined') {
      return resolveStudyModeFromPathname(window.location.pathname);
    }
    return 'home';
  });

  // Helper unificado para activar un kit importado (enlace Drive o archivo .crkit) y sincronizarlo una sola vez
  const completeKitImport = useCallback((imported: StudyKit, effectiveUserId: string | null, assetCount: number) => {
    unrecordDeletedKitId(imported.id);
    const strippedImported = stripAssetDataUrlsFromKit(imported, true);
    const storedKits = authService.getUserKits(effectiveUserId);
    const syncList = [strippedImported, ...storedKits.filter(k => k.id !== imported.id)];

    // finalizeImportedBaseKit ya confirmó la escritura en IndexedDB.
    skipNextKitsEffectSaveRef.current = true;
    setKits(prev => [strippedImported, ...prev.filter(k => k.id !== imported.id)]);

    setCurrentKit(strippedImported);
    writeLocalStorageMirror(STORAGE_CURRENT_KIT_KEY, imported.id);

    // Sincronización única con lista fresca (evita duplicados y race de React 18)
    if (effectiveUserId) {
      googleDriveService.pushKitImmediately(effectiveUserId, imported, syncList).catch(() => {});
      googleDriveService.scheduleAutoSync(effectiveUserId, syncList, 400);
    }

    try {
      window.history.replaceState({
        mode: 'smart-study',
        kitId: imported.id,
        modal: null,
      }, '', `/smartStudy/${imported.id}`);
    } catch {
      try {
        const url = new URL(window.location.href);
        url.searchParams.delete('shared_drive_id');
        url.searchParams.delete('d');
        url.searchParams.delete('sk');
        url.hash = '';
        window.history.replaceState({
          mode: 'smart-study',
          kitId: imported.id,
          modal: null,
        }, '', url.pathname + (url.search ? url.search : ''));
      } catch {}
    }

    clearPendingShareIntent();
    setSharedFileId(null);
    setSharedPayload(null);

    const imgNote = assetCount > 0 ? ` (${assetCount} ${assetCount === 1 ? 'imagen' : 'imágenes'})` : '';
    setToastNotification(`¡Kit "${imported.title}" importado${imgNote} al 0% y listo para estudiar!`);
    setTimeout(() => setToastNotification(null), 5000);

    setCurrentMode('smart-study');
  }, []);

  const handleImportCrkitFile = useCallback(async (file: File) => {
    const activeUser = currentUser || authService.getCurrentUser();
    const effectiveUserId = activeUser ? activeUser.id : null;
    activeImportRef.current?.abort();
    const controller = new AbortController();
    activeImportRef.current = controller;
    setIsImportingFile(true);
    setImportProgressText('Leyendo paquete offline .crkit...');
    try {
      const imported = await googleDriveService.importKitFromCrkitFile(file, effectiveUserId, (status) => {
        if (!controller.signal.aborted) setImportProgressText(status);
      }, controller.signal);
      if (controller.signal.aborted) return;
      const assetCount = Array.isArray(imported.assets) ? imported.assets.length : 0;
      completeKitImport(imported, effectiveUserId, assetCount);
    } catch (err: any) {
      if (controller.signal.aborted) return;
      console.error('[App] Error al importar archivo .crkit:', err);
      setToastNotification(`Error al importar paquete: ${err?.message || 'Archivo .crkit inválido'}`);
      setTimeout(() => setToastNotification(null), 6000);
    } finally {
      if (activeImportRef.current === controller) {
        activeImportRef.current = null;
        setIsImportingFile(false);
        setImportProgressText('');
      }
    }
  }, [currentUser, completeKitImport]);

  // Importación reactiva de kit de estudio compartido desde Google Drive o payload directo
  useEffect(() => {
    if (!sharedFileId && !sharedPayload) return;

    // Si aún no está autenticado con Google Drive, persistir la intención para retomarla justo después del login
    if (!isDriveLinked) {
      savePendingShareIntent(sharedFileId, sharedPayload);
      return;
    }

    const effectiveUserId = importUserId;
    if (!effectiveUserId) return;
    activeImportRef.current?.abort();
    const controller = new AbortController();
    const { signal } = controller;
    activeImportRef.current = controller;
    // La pantalla de progreso se deriva del enlace activo y de la cuenta.

    // Timeout de seguridad ampliado (90s) para kits con múltiples partes ZIP de imágenes e IA inicial
    const safetyTimer = setTimeout(() => {
      if (signal.aborted) return;
      controller.abort();
      activeImportRef.current = null;
      isImportingSharedKitRef.current = false;
      setIsImportingFile(false);
      setImportProgressText('');
      clearPendingShareIntent();
      setSharedFileId(null);
      setSharedPayload(null);
      setToastNotification('La importación tardó demasiado. Intenta nuevamente o usa el paquete offline .crkit.');
      setTimeout(() => setToastNotification(null), 6000);
    }, 90000);

    (async () => {
      try {
        const imported = await googleDriveService.importSharedKitFromDrive(
          sharedFileId || '',
          effectiveUserId,
          sharedPayload,
          status => { if (!signal.aborted) setImportProgressText(status); },
          signal
        );
        if (signal.aborted) return;
        clearTimeout(safetyTimer);
        const assetCount = Array.isArray(imported.assets) ? imported.assets.length : 0;
        completeKitImport(imported, effectiveUserId, assetCount);
      } catch (err: any) {
        if (signal.aborted) return;
        clearTimeout(safetyTimer);
        console.error('[App] Error al importar kit compartido:', err);
        setToastNotification(`Error al importar kit: ${err?.message || 'Archivo no encontrado'}`);
        setTimeout(() => setToastNotification(null), 6000);

        try {
          if (window.location.pathname.startsWith('/s/')) {
            window.history.replaceState(window.history.state, '', '/');
          } else {
            const url = new URL(window.location.href);
            url.searchParams.delete('shared_drive_id');
            url.searchParams.delete('d');
            url.searchParams.delete('sk');
            url.hash = '';
            window.history.replaceState(window.history.state, '', url.pathname + (url.search ? url.search : ''));
          }
        } catch {}

        clearPendingShareIntent();
        setSharedFileId(null);
        setSharedPayload(null);
      } finally {
        clearTimeout(safetyTimer);
        if (activeImportRef.current === controller) {
          activeImportRef.current = null;
          isImportingSharedKitRef.current = false;
          setIsImportingFile(false);
          setImportProgressText('');
        }
      }
    })();

    return () => {
      clearTimeout(safetyTimer);
      controller.abort();
    };
  }, [sharedFileId, sharedPayload, importUserId, isDriveLinked, completeKitImport]);

  // Motor de scroll inercial suave ultraligero (0 dependencias, 0% CPU en reposo)
  useEffect(() => {
    return initUltraLightSmoothScroll();
  }, []);

  // Pre-carga diferida en reposo absoluto (evita robar ciclos de CPU durante el primer scroll de arranque)
  useEffect(() => {
    const timer = setTimeout(() => {
      if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
        (window as any).requestIdleCallback(() => {
          import('./components/AISettingsModal');
          import('./components/AuthModal');
          import('./components/GoogleDriveModal');
        });
      } else {
        import('./components/AISettingsModal');
        import('./components/AuthModal');
        import('./components/GoogleDriveModal');
      }
    }, 6000);
    return () => clearTimeout(timer);
  }, []);

  // Restauración de sesión persistente triple y recuperación asíncrona de kits desde IndexedDB
  useEffect(() => {
    let isCancelled = false;
    const revision = authRevision.current;
    const stillRestoring = () => !isCancelled && revision === authRevision.current;
    let hydrationTimer: ReturnType<typeof setTimeout> | undefined;
    const endHydration = () => {
      if (!stillRestoring()) return;
      clearTimeout(hydrationTimer);
      hydrationTimer = setTimeout(() => { isStartupHydrationRef.current = false; }, 1200);
    };

    // 1. Recuperar kits y materias inmediatamente desde IndexedDB sin esperar la sesión
    const initialUserId = currentUserRef.current?.id || authService.getCurrentUser()?.id || null;
    authService.restoreUserKitsAsync(initialUserId).then((recoveredKits) => {
      if (!stillRestoring() || (currentUserRef.current?.id || null) !== initialUserId) return;
      isHydratedRef.current = true;
      const cleanKits = recoveredKits.filter(k => !isCorruptedKit(k));
      if (cleanKits.length > 0) {
        const savedIdForMap = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_CURRENT_KIT_KEY) : null;
        const cleanStrippedKits = cleanKits.map(k => stripAssetDataUrlsFromKit(k, k.id === savedIdForMap));
        setKits(prev => {
          const merged = mergeKitsByUpdatedAt(prev, cleanStrippedKits);
          const savedCurrentId = savedIdForMap;
          if (savedCurrentId) {
            const activeIdx = merged.findIndex(k => k.id === savedCurrentId);
            if (activeIdx > 0) {
              const active = merged[activeIdx];
              const rest = merged.filter((_, i) => i !== activeIdx);
              return [active, ...rest];
            }
          }
          return merged;
        });
        setCurrentKit(prev => {
          const savedCurrentId = savedIdForMap;
          const targetId = prev ? prev.id : savedCurrentId;
          const fullKit = cleanKits.find(k => k.id === targetId);

          if (fullKit) {
            const stripped = stripAssetDataUrlsFromKit(fullKit, true);
            if (!prev) return stripped;
            const mergedCurrent = mergeKitsByUpdatedAt([prev], [stripped])[0];
            if (mergedCurrent) {
              return mergedCurrent;
            }
          }

          if (!prev) {
            const selected = fullKit ? stripAssetDataUrlsFromKit(fullKit, true) : cleanStrippedKits[0];
            return selected;
          }
          return prev;
        });
      }
    }).catch(notifyQuotaExceeded).finally(endHydration);

    restoreCustomMateriasAsync(initialUserId).catch(() => {});

    // Restauración universal e inmediata de sesiones de estudio y flashcards desde IndexedDB
    authService.restoreAllSessionsFromIndexedDB().catch(() => {});

    // Una sesión recuperada sustituye a la de invitado. Un inicio o cierre
    // manual posterior invalida los resultados pendientes del arranque.
    const restoreLibrary = async (user: User | null) => {
      if (!stillRestoring() || !user || currentUserRef.current?.id === user.id) return;
      currentUserRef.current = user;
      setCurrentUser(user);
      const stored = authService.getUserKits(user.id).filter(k => !isCorruptedKit(k));
      setKits(stored);
      setCurrentKit(stored[0] || null);
      void restoreCustomMateriasAsync(user.id).catch(() => {});
      const recovered = await authService.restoreUserKitsAsync(user.id);
      if (!stillRestoring() || currentUserRef.current?.id !== user.id) return;
      const clean = recovered.filter(k => !isCorruptedKit(k));
      const savedId = localStorage.getItem(STORAGE_CURRENT_KIT_KEY);
      const fresh = clean.map(k => stripAssetDataUrlsFromKit(k, k.id === savedId));
      isHydratedRef.current = true;
      setKits(prev => mergeKitsByUpdatedAt(prev, fresh));
      setCurrentKit(prev => {
        const match = fresh.find(k => k.id === (prev?.id || savedId));
        return prev && match ? mergeKitsByUpdatedAt([prev], [match])[0] || prev
          : prev || match || fresh[0] || null;
      });
      endHydration();
    };
    authService.restorePersistentSession().then(user => {
      if (!currentUserRef.current) return restoreLibrary(user);
    }).catch(notifyQuotaExceeded);
    googleDriveService.restoreSessionFromServerCookie().then(user => {
      if (!stillRestoring() || !user) return;
      setIsDriveLinked(true);
      setDriveNeedsReauth(false);
      return restoreLibrary(user);
    }).catch(() => {});

    return () => {
      isCancelled = true;
      clearTimeout(hydrationTimer);
    };
  }, []);

  // Solicitud de persistencia inmutable al navegador
  useEffect(() => {
    requestPersistentStorage().then((persisted) => {
      if (persisted) {
        console.log('[App] Almacenamiento persistente garantizado.');
      }
    });
  }, []);

  // Garbage Collection silencioso de activos huérfanos en IndexedDB
  useEffect(() => {
    if (kits.length > 0 && isHydratedRef.current) {
      const timer = setTimeout(() => {
        cleanOrphanAssetsFromIndexedDB(kitsRef.current).catch(() => {});
      }, 4000);
      return () => clearTimeout(timer);
    }
  }, [kits.length]);


  // Volcado de seguridad (Safety Flush) ante pagehide o cambio de pestaña (sin re-adjuntar listeners en cada cambio de kit)
  useEffect(() => {
    const handleSafetyFlush = () => {
      if (!isHydratedRef.current) return;
      try {
        const activeUser = authService.getCurrentUser();
        const userId = activeUser ? activeUser.id : null;
        const latestKits = kitsRef.current;
        if (latestKits && latestKits.length > 0) {
          authService.flushKitsSync(userId, latestKits);
          if (userId) {
            googleDriveService.flushAutoSync(userId);
          }
        }
      } catch (e) {
        console.warn('[App] Error en safety flush:', e);
      }
    };

    window.addEventListener('pagehide', handleSafetyFlush);
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        handleSafetyFlush();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.removeEventListener('pagehide', handleSafetyFlush);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  const prevModeRef = useRef<StudyMode>(currentMode);
  const { theme } = useTheme();

  useEffect(() => {
    initTheme();
  }, []);

  // Sincronizar título dinámico y meta robots (evitar indexación de rutas privadas/compartidas)
  useEffect(() => {
    if (!isDriveLinked || typeof document === 'undefined') return;
    const brand = theme === 'kitty' ? 'Kitty Study' : 'ContraReloj Study';
    const modeTitles: Record<StudyMode, string> = {
      home: `Inicio — ${brand}`,
      create: `Crear Kit — ${brand}`,
      'smart-study': `${currentKit?.title ? `${currentKit.title} | ` : ''}Smart Study — ${brand}`,
      'study-guide': `${currentKit?.title ? `${currentKit.title} | ` : ''}Guía de Estudio — ${brand}`,
      images: `Imágenes y Diagramas — ${brand}`,
      podcast: `Podcast Educativo — ${brand}`,
      'ask-thea': `Chat Tutor IA — ${brand}`,
      'oral-lesson': `Lección Oral — ${brand}`,
      tests: `Exámenes & Tests — ${brand}`,
      flashcards: `Flashcards — ${brand}`,
      analytics: `Analíticas — ${brand}`,
    };
    document.title = modeTitles[currentMode] || brand;

    const path = typeof window !== 'undefined' ? window.location.pathname : '/';
    const isNoIndexPath = /^\/(?:s|kit|smartStudy|study|analytics)(?:\/|$)/.test(path);
    const robotsMeta = document.querySelector('meta[name="robots"]');
    if (robotsMeta) {
      robotsMeta.setAttribute('content', isNoIndexPath ? 'noindex, nofollow' : 'index, follow');
    }
  }, [isDriveLinked, currentMode, currentKit?.title, theme]);

  // Reset sereno de scroll únicamente al cambiar de pantalla (nunca en el montaje inicial del arranque)
  useEffect(() => {
    if (prevModeRef.current !== currentMode) {
      prevModeRef.current = currentMode;
      resetUltraLightSmoothScroll(0);
    }
  }, [currentMode]);

  // Bloqueo estricto del scroll de la página de fondo mientras haya modales abiertos
  useEffect(() => {
    if (showAIModal || showAuthModal || showGoogleDriveModal) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [showAIModal, showAuthModal, showGoogleDriveModal]);
  const [createInitialTab, setCreateInitialTab] = useState<InputTab>('topic');

  // Modales sincronizados con el historial del navegador para permitir volver atrás
  const pushModalHistory = (modal: 'ai' | 'auth' | 'drive') => {
    if (window.history.state?.modal !== modal) {
      window.history.pushState({
        mode: currentMode,
        kitId: currentKit?.id || null,
        modal,
      }, '');
    }
  };

  const closeModalHistory = (
    modal: 'ai' | 'auth' | 'drive',
    setOpen: React.Dispatch<React.SetStateAction<boolean>>
  ) => {
    setOpen(false);
    if (window.history.state?.modal === modal) {
      window.history.back();
    }
  };

  const handleOpenAIModal = () => {
    setShowAIModal(true);
    pushModalHistory('ai');
  };

  const handleCloseAIModal = () => {
    closeModalHistory('ai', setShowAIModal);
  };

  const handleOpenAuthModal = () => {
    setShowAuthModal(true);
    pushModalHistory('auth');
  };

  const handleCloseAuthModal = () => {
    closeModalHistory('auth', setShowAuthModal);
  };

  const handleOpenGoogleDriveModal = () => {
    setShowGoogleDriveModal(true);
    pushModalHistory('drive');
  };

  const handleCloseGoogleDriveModal = () => {
    closeModalHistory('drive', setShowGoogleDriveModal);
  };

  const handleSelectMode = (mode: StudyMode, pushToHistory = true) => {
    // Forzar guardado en Drive al cambiar de modo únicamente si había cambios pendientes reales
    if (currentUser?.id) {
      googleDriveService.flushAllPendingSyncs(currentUser.id);
    }
    // Revocar activamente audios no protegidos y encolar purga de memoria con retención de 15 segundos
    if (mode !== currentMode) {
      if (modeCleanupTimerRef.current) {
        clearTimeout(modeCleanupTimerRef.current);
      }
      const nextMode = mode;
      modeCleanupTimerRef.current = setTimeout(() => {
        modeCleanupTimerRef.current = null;
        purgeAssetMemoryCache();
        purgeImageCleanerCache();
        if (
          nextMode !== 'podcast' &&
          nextMode !== 'study-guide' &&
          nextMode !== 'oral-lesson' &&
          nextMode !== 'smart-study'
        ) {
          revokeAllAzureAudioUrls(false);
          revokeAllPodcastAudioUrls();
        }
      }, 15000);

      if (mode !== 'images') {
        setKits(prev => prev.map(k => stripAssetDataUrlsFromKit(k, Boolean(currentKit && k.id === currentKit.id))));
        setCurrentKit(prev => (prev ? stripAssetDataUrlsFromKit(prev, true) : prev));
      }
    }

    setCurrentMode(mode);
    if (pushToHistory) {
      let targetPath = '/';
      if (mode === 'smart-study' && currentKit?.id) {
        targetPath = `/smartStudy/${currentKit.id}`;
      } else if (mode === 'study-guide' && currentKit?.id) {
        targetPath = `/study/${currentKit.id}`;
      } else if (mode !== 'home') {
        targetPath = `/${mode}`;
      }

      if (mode !== currentMode || window.history.state?.mode !== mode) {
        window.history.pushState({
          mode,
          kitId: currentKit?.id || null,
          modal: null,
        }, '', targetPath);
      }
    }
  };

  const handleNavigate = (mode: StudyMode, initialTab?: InputTab) => {
    if (initialTab) {
      setCreateInitialTab(initialTab);
    }
    handleSelectMode(mode, true);
  };

  // Mantener refs actualizadas para popstate y efectos asíncronos
  useEffect(() => {
    currentModeRef.current = currentMode;
  }, [currentMode]);
  useEffect(() => {
    currentKitRef.current = currentKit;
  }, [currentKit]);
  useLayoutEffect(() => {
    currentUserRef.current = currentUser;
  }, [currentUser]);
  useEffect(() => {
    isImportingSharedKitRef.current = isImportingSharedKit;
  }, [isImportingSharedKit]);

  // Limpiar timer pendiente de purga al desmontar la app
  useEffect(() => {
    return () => {
      if (modeCleanupTimerRef.current) {
        clearTimeout(modeCleanupTimerRef.current);
        modeCleanupTimerRef.current = null;
      }
    };
  }, []);

  // Integración completa con botones Atrás y Adelante del navegador (HTML5 History API)
  useEffect(() => {
    const initialState: AppHistoryState = {
      mode: currentModeRef.current,
      kitId: currentKitRef.current?.id || null,
      modal: null,
    };
    if (!window.history.state || window.history.state?.modal) {
      window.history.replaceState({
        ...initialState,
        ...(window.history.state || {}),
        modal: null,
      }, '');
    }

    const handlePopState = (e: PopStateEvent) => {
      const state = e.state as AppHistoryState | null;
      if (!state) {
        setShowAIModal(false);
        setShowAuthModal(false);
        setShowGoogleDriveModal(false);
        const resolved = resolveStudyModeFromPathname(window.location.pathname);
        setCurrentMode(resolved);
        return;
      }

      // Sincronizar modales
      setShowAIModal(state.modal === 'ai');
      setShowAuthModal(state.modal === 'auth');
      setShowGoogleDriveModal(state.modal === 'drive');

      // Sincronizar kit seleccionado y re-aligerar el kit anterior en RAM
      if (state.kitId) {
        const targetId = state.kitId;
        latestSelectedKitIdRef.current = targetId;
        setKits(prevKits => {
          const match = prevKits.find(k => k.id === targetId);
          if (!match) return prevKits;
          const activeSlim = stripAssetDataUrlsFromKit(match, true);
          setCurrentKit(activeSlim);
          writeLocalStorageMirror(STORAGE_CURRENT_KIT_KEY, targetId);
          if (activeSlim._isRamSlimmed || (!activeSlim.chunks?.length && (activeSlim.sourceText?.length || 0) <= 350)) {
            const activeUserId = currentUserRef.current?.id || authService.getCurrentUser()?.id || null;
            authService.getFullKitAsync(activeUserId, targetId).then(fullMatch => {
              if (!fullMatch || latestSelectedKitIdRef.current !== targetId) return;
              setCurrentKit(prev => (prev && prev.id === targetId ? mergeKitsByUpdatedAt([prev], [fullMatch])[0] || fullMatch : prev));
              setKits(prev => prev.map(k => (k.id === targetId ? (mergeKitsByUpdatedAt([k], [fullMatch])[0] || fullMatch) : k)));
            }).catch(() => {});
          }
          return prevKits.map(k => (k.id === targetId ? activeSlim : stripAssetDataUrlsFromKit(k, false)));
        });
      }

      // Sincronizar modo sin duplicar entrada en el historial ni capturar cierres obsoletos
      if (state.mode) {
        if (currentUserRef.current?.id) {
          googleDriveService.flushAllPendingSyncs(currentUserRef.current.id);
        }
        setCurrentMode(state.mode);
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, []);

  // Detención inmediata de podcast al salir de la pestaña o cambiar de sección en la app
  useEffect(() => {
    if (currentMode !== 'podcast') {
      window.dispatchEvent(new CustomEvent('thea_podcast_stop_request'));
    }
  }, [currentMode]);

  // Ajustes de plataforma permanentemente desbloqueados
  useEffect(() => {
    const permanentSettings: DeveloperSettings = {
      serverHasTheaPlus: true,
      unlimitedQuestions: true,
      unlockedSmartEdit: true,
      unlockedPodcast: true,
      unlockedAskThea: true,
      userProgressionLevel: 'Expert',
      forceExplanationImages: true,
      bypassPaywall: true,
    };
    safeLocalStorageSetItem('thea_developersettings', JSON.stringify(permanentSettings));
  }, []);

  // Sync Study Kits con debounce ligero para evitar escrituras sincrónicas repetidas durante hidratación o tras guardados explícitos
  const saveKitsDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (isLoggingOutRef.current) return;
    if (!isHydratedRef.current || isStartupHydrationRef.current) return;
    if (skipNextKitsEffectSaveRef.current) {
      skipNextKitsEffectSaveRef.current = false;
      return;
    }
    if (saveKitsDebounceRef.current) {
      clearTimeout(saveKitsDebounceRef.current);
    }
    const targetUserId = currentUser ? currentUser.id : null;
    saveKitsDebounceRef.current = setTimeout(() => {
      saveKitsDebounceRef.current = null;
      try {
        const latestKits = kitsRef.current;
        if (latestKits && latestKits.length > 0) {
          authService.saveUserKits(targetUserId, latestKits);
        }
      } catch (e) {
        console.error('Error al guardar Study Kits:', e);
      }
    }, 450);
    return () => {
      if (saveKitsDebounceRef.current) {
        clearTimeout(saveKitsDebounceRef.current);
        saveKitsDebounceRef.current = null;
      }
    };
  }, [kits, currentUser]);

  const lastStartupSyncUserRef = useRef<string | null>(null);

  // Sincronización automática ligera al inicio desde Google Drive (una sola vez por sesión de usuario)
  useEffect(() => {
    if (!currentUser?.id) {
      lastStartupSyncUserRef.current = null;
      return;
    }
    if (!googleDriveService.isLinked() && !googleDriveService.getValidAccessToken()) return;
    if (lastStartupSyncUserRef.current === currentUser.id) return;

    const targetUserId = currentUser.id;
    const timer = setTimeout(() => {
      if (isImportingSharedKitRef.current) return;
      if (lastStartupSyncUserRef.current === targetUserId) return;
      lastStartupSyncUserRef.current = targetUserId;
      googleDriveService.autoSyncOnStartup(targetUserId).then((pulled) => {
        if (isImportingSharedKitRef.current || currentUserRef.current?.id !== targetUserId) return;
        if (pulled && Array.isArray(pulled)) {
          const delIds = getDeletedKitIds();
          const clean = pulled.filter(k => !isCorruptedKit(k) && !delIds.has(k.id));
          setKits(prev => mergeKitsByUpdatedAt(
            prev.filter(k => !delIds.has(k.id)),
            clean,
            delIds
          ));
          setCurrentKit(prev => {
            if (prev && delIds.has(prev.id)) return clean[0] || null;
            if (!prev) return clean[0] || null;
            const match = clean.find(k => k.id === prev.id);
            if (match) {
              return mergeKitsByUpdatedAt([prev], [match], delIds)[0] || prev;
            }
            return prev;
          });
        }
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new Event('thea_ai_settings_changed'));
        }
      }).catch(err => {
        console.warn('[App] Error al sincronizar inicio desde Google Drive:', err);
      });
    }, 1200);

    return () => clearTimeout(timer);
  }, [currentUser?.id]);

  // Sincronización bidireccional reactiva: subida inmediata ante cambios reales + chequeo remoto silencioso (>30s) al volver a enfocar pestaña
  useEffect(() => {
    if (!currentUser?.id) return;

    restoreCustomMateriasAsync(currentUser.id).catch(() => {});

    const handleProgressSaved = (event: Event) => {
      const source = (event as CustomEvent)?.detail?.source;
      if (source === 'remote_sync' || source === 'idb_restore' || source === 'initial_pin') return;
      if (isLoggingOutRef.current) return;
      if (!googleDriveService.isLinked() && !googleDriveService.getValidAccessToken()) return;
      if (googleDriveService.getState().status === 'needs_reauth') return;

      googleDriveService.scheduleProgressSync(currentUser.id, event.type === 'thea_flashcard_saved' ? 1500 : 0);
    };

    const handleDriveKitsUpdated = (event: any) => {
      const detail = event?.detail;
      if (!detail || detail.userId !== currentUser.id || !Array.isArray(detail.kits)) return;
      const delSet = new Set<string>([
        ...Array.from(getDeletedKitIds()),
        ...(Array.isArray(detail.deletedIds) ? detail.deletedIds : []),
      ]);
      const activeIdForSync = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_CURRENT_KIT_KEY) : null;
      const cleanIncoming = (detail.kits as StudyKit[])
        .filter(k => !isCorruptedKit(k) && !delSet.has(k.id))
        .map(k => stripAssetDataUrlsFromKit(k, k.id === activeIdForSync));

      setKits(prev => {
        const filteredPrev = prev.filter(k => !delSet.has(k.id));
        return mergeKitsByUpdatedAt(filteredPrev, cleanIncoming, delSet);
      });
      setCurrentKit(prev => {
        if (prev && delSet.has(prev.id)) {
          return cleanIncoming[0] || null;
        }
        if (!prev) return cleanIncoming[0] || null;
        const match = cleanIncoming.find(k => k.id === prev.id);
        return match ? (mergeKitsByUpdatedAt([prev], [match], delSet)[0] || match) : prev;
      });
    };

    const flushAll = () => {
      if (isLoggingOutRef.current) return;
      if (!googleDriveService.isLinked() && !googleDriveService.getValidAccessToken()) return;
      googleDriveService.flushAllPendingSyncs(currentUser.id);
    };

    const checkCloudChanges = () => {
      if (isLoggingOutRef.current) return;
      if (!googleDriveService.isLinked() && !googleDriveService.getValidAccessToken()) return;
      if (googleDriveService.getState().status === 'needs_reauth') return;
      googleDriveService.syncRemoteChangesIfNeeded(currentUser.id).catch(() => {});
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushAll();
        return;
      }
      checkCloudChanges();
    };

    const handlePodcastPosChanged = () => {
      if (isLoggingOutRef.current) return;
      if (!googleDriveService.isLinked() && !googleDriveService.getValidAccessToken()) return;
      if (googleDriveService.getState().status === 'needs_reauth') return;
      googleDriveService.schedulePodcastSync(currentUser.id);
    };

    window.addEventListener('thea_session_saved', handleProgressSaved);
    window.addEventListener('thea_flashcard_saved', handleProgressSaved);
    window.addEventListener('contrareloj_podcast_pos_changed', handlePodcastPosChanged);
    window.addEventListener('thea_drive_kits_updated', handleDriveKitsUpdated);
    window.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', checkCloudChanges);
    window.addEventListener('online', checkCloudChanges);
    window.addEventListener('online', flushAll);
    window.addEventListener('pagehide', flushAll);
    window.addEventListener('beforeunload', flushAll);

    return () => {
      flushAll();
      window.removeEventListener('thea_session_saved', handleProgressSaved);
      window.removeEventListener('thea_flashcard_saved', handleProgressSaved);
      window.removeEventListener('contrareloj_podcast_pos_changed', handlePodcastPosChanged);
      window.removeEventListener('thea_drive_kits_updated', handleDriveKitsUpdated);
      window.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', checkCloudChanges);
      window.removeEventListener('online', checkCloudChanges);
      window.removeEventListener('online', flushAll);
      window.removeEventListener('pagehide', flushAll);
      window.removeEventListener('beforeunload', flushAll);
    };
  }, [currentUser?.id]);

  const activeKitId = currentKit && !isCorruptedKit(currentKit) ? currentKit.id : null;
  useEffect(() => {
    if (activeKitId) writeLocalStorageMirror(STORAGE_CURRENT_KIT_KEY, activeKitId);
    else localStorage.removeItem(STORAGE_CURRENT_KIT_KEY);
  }, [activeKitId]);

  const handleAuthSuccess = (user: User, syncedKits?: StudyKit[] | null) => {
    authRevision.current++;
    isStartupHydrationRef.current = false;
    isHydratedRef.current = true;
    isLoggingOutRef.current = false;
    setCurrentUser(user);

    // 0. Borrado total e inmediato de datos de invitado (aislamiento estricto)
    authService.clearGuestData();

    // 1. Restaurar ajustes de IA asociados a esta cuenta; las cuentas nuevas o sin claves propias inician vacías
    const userAISettings = authService.getUserAISettings(user.id);
    const userHasAiKey = Boolean(
      (userAISettings?.apiKey && userAISettings.apiKey.trim().length > 0) ||
      (userAISettings?.geminiApiKey && userAISettings.geminiApiKey.trim().length > 0) ||
      (userAISettings?.groqApiKey && userAISettings.groqApiKey.trim().length > 0) ||
      (userAISettings?.grokApiKey && userAISettings.grokApiKey.trim().length > 0)
    );

    if (userAISettings && userHasAiKey) {
      saveAISettings(userAISettings);
      if (userAISettings.geminiApiKey?.trim()) {
        safeLocalStorageSetItem('contrareloj_gemini_api_key', userAISettings.geminiApiKey.trim());
      }
    } else {
      resetAISettingsToDefault();
    }

    // 1.1 Restaurar ajustes de Podcast asociados a esta cuenta
    const userPodcastSettings = authService.getUserPodcastSettings(user.id);
    if (userPodcastSettings) {
      savePodcastSettings(userPodcastSettings);
    }

    // 2. Si ya vinieron kits sincronizados directamente de Google Drive (login con Google)
    if (syncedKits && Array.isArray(syncedKits) && syncedKits.length > 0) {
      const cleanPulled = syncedKits.filter(k => !isCorruptedKit(k));
      if (cleanPulled.length > 0) {
        const strippedPulled = cleanPulled.map((k, idx) => stripAssetDataUrlsFromKit(k, idx === 0));
        setKits(prev => mergeKitsByUpdatedAt(prev, strippedPulled));
        authService.saveUserKits(user.id, cleanPulled);
        const firstPulled = strippedPulled[0] || null;
        setCurrentKit(firstPulled);
        if (firstPulled) {
          writeLocalStorageMirror(STORAGE_CURRENT_KIT_KEY, firstPulled.id);
        }
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new Event('thea_ai_settings_changed'));
        }
        return;
      }
    }

    // 3. Restaurar kits del usuario guardados localmente
    const userKits = authService.getUserKits(user.id);
    const clean = userKits.filter(k => !isCorruptedKit(k)).map((k, idx) => stripAssetDataUrlsFromKit(k, idx === 0));
    setKits(clean);
    const first = clean[0] || null;
    setCurrentKit(first);
    if (first) {
      writeLocalStorageMirror(STORAGE_CURRENT_KIT_KEY, first.id);
    } else {
      localStorage.removeItem(STORAGE_CURRENT_KIT_KEY);
    }

    // 4. Sincronizar con Google Drive para recuperar todo el progreso en la nube
    if (googleDriveService.isLinked() || googleDriveService.getValidAccessToken()) {
      googleDriveService.autoSyncOnStartup(user.id).then((pulled) => {
        if (pulled && Array.isArray(pulled) && pulled.length > 0) {
          const cleanPulled = pulled.filter(k => !isCorruptedKit(k));
          if (cleanPulled.length > 0) {
            const targetActiveId = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_CURRENT_KIT_KEY) : null;
            const hasTargetActive = Boolean(targetActiveId && cleanPulled.some(k => k.id === targetActiveId));
            const strippedPulled = cleanPulled.map((k, idx) =>
              stripAssetDataUrlsFromKit(k, hasTargetActive ? k.id === targetActiveId : idx === 0)
            );
            setKits(prev => mergeKitsByUpdatedAt(prev, strippedPulled));
            const firstPulled = strippedPulled[0] || null;
            setCurrentKit(prev => prev || firstPulled);
            if (firstPulled) {
              writeLocalStorageMirror(STORAGE_CURRENT_KIT_KEY, firstPulled.id);
            }
          }
        }
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new Event('thea_ai_settings_changed'));
        }
      }).catch(err => {
        console.warn('[App] Error al sincronizar desde Google Drive tras login:', err);
      });
    }
  };

  const handleReconnectDrive = async () => {
    try {
      const silentToken = await googleDriveService.attemptSilentTokenRefresh();
      if (silentToken) {
        setDriveNeedsReauth(false);
        setIsDriveLinked(true);
        const res = await googleDriveService.pullFromDrive(currentUser?.id || '');
        if (res && res.length > 0) {
          const clean = res.filter(k => !isCorruptedKit(k));
          const targetActiveId = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_CURRENT_KIT_KEY) : null;
          const hasTargetActive = Boolean(targetActiveId && clean.some(k => k.id === targetActiveId));
          setKits(prev => mergeKitsByUpdatedAt(prev, clean.map((k, idx) =>
            stripAssetDataUrlsFromKit(k, hasTargetActive ? k.id === targetActiveId : idx === 0)
          )));
        }
        return;
      }
      if (googleDriveService.getLastSilentRefreshOutcome() === 'transient_error') {
        return;
      }
      const res = await googleDriveService.loginAndSync(undefined, true);
      if (res.kits) {
        const clean = res.kits.filter(k => !isCorruptedKit(k));
        if (clean.length > 0) {
          const targetActiveId = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_CURRENT_KIT_KEY) : null;
          setKits(prev => mergeKitsByUpdatedAt(prev, clean.map((k, idx) => stripAssetDataUrlsFromKit(k, targetActiveId ? k.id === targetActiveId : idx === 0))));
          if (!currentKit) setCurrentKit(stripAssetDataUrlsFromKit(clean[0], true));
        }
      }
      setDriveNeedsReauth(false);
      setIsDriveLinked(true);
    } catch (err) {
      console.error('Error al reconectar Google Drive:', err);
    }
  };

  const handleLogout = () => {
    authRevision.current++;
    isStartupHydrationRef.current = false;
    isHydratedRef.current = true;
    isLoggingOutRef.current = true;
    setIsDriveLinked(false);
    const prevUserId = currentUser?.id || null;
    try {
      googleDriveService.disconnect();
      authService.logout();
      authService.clearGuestData();
      revokeAllAzureAudioUrls(true);
      revokeAllPodcastAudioUrls();
      clearInMemoryStorageCaches();
      clearDeletedKitTombstones();
      clearAllStoredAssets().catch(() => {});
      clearActiveGlobalStatsSnapshot();
      if (typeof localStorage !== 'undefined') {
        try {
          localStorage.removeItem('thea_deleted_kit_tombstones');
          localStorage.removeItem('thea_deleted_kit_ids');
          const keysToRemove: string[] = [];
          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (k && k.startsWith('thea_podcast_pos_')) {
              keysToRemove.push(k);
            }
          }
          keysToRemove.forEach(k => localStorage.removeItem(k));
        } catch {}
      }
      if (prevUserId) {
        // Las API keys quedan respaldadas en Google Drive y se borran incondicionalmente del navegador al cerrar sesión
        authService.clearUserAISettings(prevUserId);
      }
      resetAISettingsToDefault();
      setShowAIModal(false);
      setShowAuthModal(false);
      setShowGoogleDriveModal(false);
      if (window.history.state?.modal) {
        window.history.replaceState({ ...window.history.state, modal: null }, '');
      }
      setCurrentUser(null);
      // Al cerrar sesión, cargar los kits limpios de fábrica para invitado en lugar de dejar la pantalla vacía
      const guestKits = authService.getUserKits(null).filter(k => !isCorruptedKit(k)).map((k, idx) => stripAssetDataUrlsFromKit(k, idx === 0));
      setKits(guestKits);
      const first = guestKits[0] || null;
      setCurrentKit(first);
      if (first) {
        writeLocalStorageMirror(STORAGE_CURRENT_KIT_KEY, first.id);
      } else {
        localStorage.removeItem(STORAGE_CURRENT_KIT_KEY);
      }
      setCurrentMode('home');
    } finally {
      setTimeout(() => {
        isLoggingOutRef.current = false;
      }, 400);
    }
  };

  const handleSelectKit = (kit: StudyKit, pushToHistory = false) => {
    if (!kit || isCorruptedKit(kit)) return;

    if (currentKit && currentKit.id !== kit.id) {
      purgeAssetMemoryCache();
      purgeImageCleanerCache();
      revokeAllAzureAudioUrls(false);
      revokeAllPodcastAudioUrls();
    }

    const fullKit = kits.find(k => k.id === kit.id);
    const bestKit = (fullKit && (fullKit.questions?.length || 0) > (kit.questions?.length || 0)) ? fullKit : kit;
    const strippedBest = stripAssetDataUrlsFromKit(bestKit, true);
    latestSelectedKitIdRef.current = bestKit.id;
    setCurrentKit(strippedBest);
    writeLocalStorageMirror(STORAGE_CURRENT_KIT_KEY, bestKit.id);

    // Re-aligerar el kit anteriormente activo en RAM y mover el nuevo kit activo al índice 0
    setKits(prev => {
      const updated = prev.map(k => (k.id === bestKit.id ? strippedBest : stripAssetDataUrlsFromKit(k, false)));
      const activeIdx = updated.findIndex(k => k.id === bestKit.id);
      if (activeIdx <= 0) return updated;
      const target = updated[activeIdx];
      return [target, ...updated.filter((_, i) => i !== activeIdx)];
    });

    // Hidratar bajo demanda únicamente este kit desde IndexedDB si estaba aligerado en RAM
    const needsFullHydration =
      Boolean(strippedBest._isRamSlimmed) ||
      (!strippedBest.chunks?.length && (strippedBest.sourceText?.length || 0) <= 350);
    if (needsFullHydration) {
      const targetId = bestKit.id;
      authService.getFullKitAsync(currentUser ? currentUser.id : null, targetId).then((fullMatch) => {
        if (!fullMatch || latestSelectedKitIdRef.current !== targetId) return;
        setCurrentKit(prev => (prev && prev.id === targetId ? mergeKitsByUpdatedAt([prev], [fullMatch])[0] || fullMatch : prev));
        setKits(prev => prev.map(k => (k.id === targetId ? (mergeKitsByUpdatedAt([k], [fullMatch])[0] || fullMatch) : k)));
      }).catch(() => {});
    }

    if (pushToHistory && currentKit?.id !== bestKit.id) {
      window.history.pushState({
        mode: currentMode,
        kitId: bestKit.id,
        modal: null,
      }, '');
    }
  };

  const handleKitCreated = (newKit: StudyKit) => {
    const kitWithTime: StudyKit = {
      ...newKit,
      updatedAt: Date.now(),
    };
    const strippedKit = stripAssetDataUrlsFromKit(kitWithTime, true);
    const updated = [strippedKit, ...kits.filter(k => k.id !== kitWithTime.id)];
    setKits(updated);
    setCurrentKit(strippedKit);
    writeLocalStorageMirror(STORAGE_CURRENT_KIT_KEY, kitWithTime.id);
    try {
      skipNextKitsEffectSaveRef.current = true;
      authService.saveUserKits(currentUser ? currentUser.id : null, updated);
    } catch (e) {
      console.error('Error al guardar Study Kits:', e);
    }
    if (currentUser) {
      googleDriveService.pushKitImmediately(currentUser.id, kitWithTime, updated).catch((err) => {
        console.warn('[App] Error en pushKitImmediately:', err);
      });
    }
    handleSelectMode('smart-study', true);
  };

  const handleUpdateKit = useCallback((updatedKit: StudyKit) => {
    const prevList = kitsRef.current;
    const previousKit = prevList.find(k => k.id === updatedKit.id) || null;
    const podcastChanged =
      previousKit?.podcast?.audio?.sha256 !== updatedKit.podcast?.audio?.sha256 ||
      (previousKit?.podcast?.id || '') !== (updatedKit.podcast?.id || '') ||
      (previousKit?.podcast?.updatedAt || 0) !== (updatedKit.podcast?.updatedAt || 0) ||
      (previousKit?.podcast?.dialogue?.length || 0) !== (updatedKit.podcast?.dialogue?.length || 0);

    const kitWithTime: StudyKit = {
      ...updatedKit,
      updatedAt: Date.now(),
    };
    const strippedKit = stripAssetDataUrlsFromKit(kitWithTime, true);
    setCurrentKit(prevCurr => (prevCurr && prevCurr.id === kitWithTime.id ? strippedKit : prevCurr));
    try {
      writeLocalStorageMirror(STORAGE_CURRENT_KIT_KEY, kitWithTime.id);
    } catch {}

    // Actualizar kit en la colección usando la referencia más reciente para evitar sobreescrituras por cierres obsoletos
    let updated: StudyKit[];
    let unstrippedUpdated: StudyKit[];
    if (prevList.length > 0 && prevList[0].id === kitWithTime.id) {
      updated = [strippedKit, ...prevList.slice(1)];
      unstrippedUpdated = [kitWithTime, ...prevList.slice(1)];
    } else {
      const rest = prevList.filter(k => k.id !== kitWithTime.id);
      updated = [strippedKit, ...rest];
      unstrippedUpdated = [kitWithTime, ...rest];
    }
    kitsRef.current = updated;
    skipNextKitsEffectSaveRef.current = true;
    setKits(updated);

    const userId = currentUser ? currentUser.id : null;
    try {
      authService.saveUserKitsAsync(userId, unstrippedUpdated, false).catch(notifyQuotaExceeded);
    } catch (e) {
      console.error('Error al persistir Study Kits tras actualizar:', e);
    }

    try {
      if (userId) {
        if (podcastChanged) {
          googleDriveService.syncPodcastsToDrive(userId, updated).catch(err => {
            console.warn('[App] Error sincronizando podcast con Drive:', err);
          });
        }
        googleDriveService.scheduleAutoSync(userId, updated, 1500);
      }
    } catch (e) {
      console.error('Error al programar sincronización de Study Kits tras actualizar:', e);
    }
  }, [currentUser]);

  const handleDeleteKit = (kitId: string) => {
    hydrationControllersRef.current.get(kitId)?.abort();
    hydrationControllersRef.current.delete(kitId);
    const targetKit = kits.find(k => k.id === kitId);
    const activeUid = currentUser ? currentUser.id : null;
    recordDeletedKitId(kitId, targetKit?.updatedAt);
    authService.removeFlashcardProgress(activeUid, kitId);
    authService.clearSmartStudySession(activeUid, kitId);
    const updated = kits.filter(k => k.id !== kitId);
    setKits(updated);
    try {
      skipNextKitsEffectSaveRef.current = true;
      authService.saveUserKits(currentUser ? currentUser.id : null, updated);
    } catch (e) {
      console.error('Error al guardar Study Kits tras eliminar:', e);
    }
    if (currentUser) {
      googleDriveService.pushToDrive(currentUser.id, updated).catch(() => {});
    }
    if (currentKit?.id === kitId) {
      if (updated.length > 0) {
        handleSelectKit(updated[0]);
      } else {
        setCurrentKit(null);
        localStorage.removeItem(STORAGE_CURRENT_KIT_KEY);
        setCurrentMode('home');
      }
    }
  };

  const handleDeleteKitsBatch = (kitIds: string[]) => {
    const idSet = new Set(kitIds);
    const activeUid = currentUser ? currentUser.id : null;
    for (const id of kitIds) {
      hydrationControllersRef.current.get(id)?.abort();
      hydrationControllersRef.current.delete(id);
      authService.removeFlashcardProgress(activeUid, id);
      authService.clearSmartStudySession(activeUid, id);
    }
    const maxUpdatedAt = kits.reduce((max, k) => (idSet.has(k.id) ? Math.max(max, k.updatedAt || 0) : max), 0);
    recordDeletedKitIds(kitIds, maxUpdatedAt);
    const updated = kits.filter(k => !idSet.has(k.id));
    setKits(updated);
    try {
      skipNextKitsEffectSaveRef.current = true;
      authService.saveUserKits(currentUser ? currentUser.id : null, updated);
    } catch (e) {
      console.error('Error al guardar Study Kits tras eliminar en lote:', e);
    }
    if (currentUser) {
      googleDriveService.pushToDrive(currentUser.id, updated).catch(() => {});
    }
    if (currentKit && idSet.has(currentKit.id)) {
      if (updated.length > 0) {
        handleSelectKit(updated[0]);
      } else {
        setCurrentKit(null);
        localStorage.removeItem(STORAGE_CURRENT_KIT_KEY);
        setCurrentMode('home');
      }
    }
  };

  const handleChangeCategoryBatch = (kitIds: string[], newCategory: string) => {
    const idSet = new Set(kitIds);
    const now = Date.now();
    const updated = kits.map(k => {
      if (idSet.has(k.id)) {
        return { ...k, category: newCategory, updatedAt: now };
      }
      return k;
    });
    setKits(updated);
    if (currentKit && idSet.has(currentKit.id)) {
      setCurrentKit(prev => (prev ? { ...prev, category: newCategory, updatedAt: now } : prev));
    }
    try {
      skipNextKitsEffectSaveRef.current = true;
      authService.saveUserKits(currentUser ? currentUser.id : null, updated);
    } catch (e) {
      console.error('Error al guardar Study Kits tras cambiar materia en lote:', e);
    }
    if (currentUser) {
      googleDriveService.scheduleAutoSync(currentUser.id, updated, 0);
    }
  };

  // Whether to show the full navbar with mode tabs (hide on home & create, or when no kit exists)
  const showModeTabs = currentMode !== 'home' && currentMode !== 'create' && currentKit !== null;

  // Study modes designed to fit within the desktop viewport but allow internal fluid scrolling on mobile, tablets, and smaller screens
  const isScreenFittingMode = currentMode === 'podcast' || currentMode === 'ask-thea' || currentMode === 'oral-lesson';

  const handleAuthGateSuccess = (user: User, pulledKits: StudyKit[] | null) => {
    authRevision.current++;
    isStartupHydrationRef.current = false;
    isHydratedRef.current = true;
    setIsDriveLinked(true);
    setCurrentUser(user);
    if (pulledKits && pulledKits.length > 0) {
      const clean = pulledKits.filter(k => !isCorruptedKit(k));
      if (clean.length > 0) {
        const targetActiveId = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_CURRENT_KIT_KEY) : null;
        const hasTargetActive = Boolean(targetActiveId && clean.some(k => k.id === targetActiveId));
        const slimmed = clean.map((k, idx) =>
          stripAssetDataUrlsFromKit(k, hasTargetActive ? k.id === targetActiveId : idx === 0)
        );
        setKits(slimmed);
        // Solo sobreescribir kit activo si NO hay un kit compartido pendiente por importar
        if (!sharedFileId && !sharedPayload) {
          const first = slimmed.find(k => !k._isRamSlimmed) || slimmed[0] || null;
          setCurrentKit(first);
          if (first) writeLocalStorageMirror(STORAGE_CURRENT_KIT_KEY, first.id);
        }
      }
    }
  };

  // Control de Acceso Estricto (Auth Gate): la aplicación solo se puede usar si la sesión de Google Drive está iniciada
  if (!isDriveLinked) {
    return (
      <GoogleDriveAuthGate
        pendingSharedFileId={sharedFileId}
        pendingSharedPayload={sharedPayload}
        onAuthSuccess={handleAuthGateSuccess}
      />
    );
  }

  return (
    <div className={`w-full max-w-full overflow-x-clip min-w-0 min-h-screen min-h-[100dvh] bg-thea-bg flex flex-col selection:bg-violet-600 selection:text-white ${
      theme === 'dark' ? 'text-slate-100' : 'text-zinc-950'
    } ${
      isScreenFittingMode ? 'md:h-screen md:max-h-screen md:overflow-hidden' : ''
    }`}>
      {/* Navigation */}
      <React.Suspense fallback={<div className="h-14 border-b border-thea-border/60 bg-thea-surface/95" />}>
        <Navbar
          kits={kits}
          currentKit={currentKit}
          onSelectKit={handleSelectKit}
          currentMode={currentMode}
          onSelectMode={handleSelectMode}
          onOpenAISettings={handleOpenAIModal}
          onOpenGoogleDrive={handleOpenGoogleDriveModal}
          showModeTabs={showModeTabs}
          currentUser={currentUser}
          onOpenAuth={handleOpenAuthModal}
          onLogout={handleLogout}
        />
      </React.Suspense>


      {/* Reconnect Google Drive Discrete Banner */}
      {currentUser && driveNeedsReauth && (
        <div className={`border-b px-4 py-2.5 text-xs flex items-center justify-between gap-3 animate-fadeIn shrink-0 ${
          theme === 'dark'
            ? 'bg-amber-950/80 border-amber-500/40 text-amber-200'
            : theme === 'kitty'
            ? 'bg-pink-50 border-pink-300 text-pink-950'
            : 'bg-amber-50 border-amber-300 text-amber-950'
        }`}>
          <div className="flex items-center gap-2">
            <AlertCircle className={`w-4 h-4 shrink-0 ${theme === 'dark' ? 'text-amber-400' : theme === 'kitty' ? 'text-pink-600' : 'text-amber-600'}`} />
            <span>Tu cuenta de Google Drive requiere renovar autorización para mantener la sincronización activa.</span>
          </div>
          <button
            type="button"
            onClick={handleReconnectDrive}
            className="px-3 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs shrink-0 cursor-pointer shadow-sm transition-[background-color,transform] duration-150 active:scale-95"
          >
            Reconectar en 1 clic
          </button>
        </div>
      )}

      {/* Main Mode View - always scrollable whenever content exceeds screen height */}
      <main className={`w-full max-w-full overflow-x-hidden min-w-0 flex-1 min-h-0 flex flex-col ${isScreenFittingMode ? 'overflow-y-auto p-0 pb-[calc(5.5rem+env(safe-area-inset-bottom,0px))] md:pb-4' : 'overflow-y-auto pb-[calc(6.5rem+env(safe-area-inset-bottom,0px))] md:pb-12'}`}>
        <ViewErrorBoundary
          key={`${currentKit?.id || 'none'}-${currentMode}`}
          onReset={() => handleSelectMode('home', true)}
        >
        {currentMode === 'home' && (
          <React.Suspense fallback={<ViewLoadingFallback />}>
            <HomeView
              kits={kits}
              currentKit={currentKit}
              onSelectKit={handleSelectKit}
              onNavigate={handleNavigate}
              onDeleteKit={handleDeleteKit}
              onUpdateKit={handleUpdateKit}
              onDeleteKitsBatch={handleDeleteKitsBatch}
              onChangeCategoryBatch={handleChangeCategoryBatch}
              userId={currentUser?.id || authService.getCurrentUser()?.id || null}
              userName={currentUser?.displayName || currentUser?.username || authService.getCurrentUser()?.displayName || authService.getCurrentUser()?.username || null}
              onOpenAISettings={handleOpenAIModal}
              onOpenAuth={handleOpenAuthModal}
              onShareKit={(k) => setKitToShare({ kit: k })}
              onImportCrkitFile={handleImportCrkitFile}
            />
          </React.Suspense>
        )}
        {currentMode === 'create' && (
          <React.Suspense fallback={<ViewLoadingFallback />}>
            <CreateStudyKitView
              onKitCreated={handleKitCreated}
              initialTab={createInitialTab}
              onOpenAISettings={handleOpenAIModal}
              userId={currentUser?.id || authService.getCurrentUser()?.id || null}
              onImportCrkitFile={handleImportCrkitFile}
            />
          </React.Suspense>
        )}

        {isImportingSharedKit ? (
          <div className="max-w-md mx-auto px-6 py-28 text-center animate-fadeIn select-none">
            <div className="relative w-16 h-16 mx-auto mb-5 flex items-center justify-center">
              <div className={`absolute inset-0 rounded-2xl blur-xl animate-pulse ${
                theme === 'kitty' ? 'bg-pink-400/30' : theme === 'light' ? 'bg-sky-400/30' : 'bg-sky-500/20'
              }`} />
              <div className={`relative w-16 h-16 rounded-2xl border flex items-center justify-center shadow-inner ${
                theme === 'kitty'
                  ? 'bg-pink-100 border-pink-400 text-pink-700'
                  : theme === 'light'
                  ? 'bg-sky-100 border-sky-400 text-sky-800'
                  : 'bg-white/[0.05] border-white/10 text-sky-400'
              }`}>
                <RefreshCw className="w-8 h-8 animate-spin" />
              </div>
            </div>
            <h3 className={`text-xl font-black mb-2 tracking-tight ${
              theme === 'kitty' ? 'text-pink-950 font-bold' : theme === 'light' ? 'text-zinc-950 font-bold' : 'text-white'
            }`}>
              Importando Kit Compartido...
            </h3>
            <p className={`text-sm max-w-xs mx-auto leading-relaxed mb-6 ${
              theme === 'kitty' ? 'text-pink-800 font-medium' : theme === 'light' ? 'text-zinc-700 font-medium' : 'text-slate-400'
            }`}>
              {importProgressText || 'Preparando el contenido base y configurando tu espacio de estudio con progreso 0% limpio.'}
            </p>
            <button
              type="button"
              onClick={() => {
                activeImportRef.current?.abort();
                activeImportRef.current = null;
                isImportingSharedKitRef.current = false;
                clearPendingShareIntent();
                setIsImportingFile(false);
                setImportProgressText('');
                setSharedFileId(null);
                setSharedPayload(null);
              }}
              className={`px-5 py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer border active:scale-95 ${
                theme === 'kitty'
                  ? 'bg-white hover:bg-pink-50 border-pink-300 text-pink-800 shadow-sm'
                  : theme === 'light'
                  ? 'bg-white hover:bg-zinc-50 border-zinc-300 text-zinc-800 shadow-sm'
                  : 'bg-white/10 hover:bg-white/15 border-white/10 text-white'
              }`}
            >
              Cancelar
            </button>
          </div>
        ) : currentKit ? (
          <React.Suspense fallback={<ViewLoadingFallback />}>
            {currentMode === 'smart-study' && (
              <SmartStudyView
                key={currentKit.id}
                kit={currentKit}
                userId={currentUser?.id || authService.getCurrentUser()?.id || null}
                isHydratingQuestions={hydratingKitIds.has(currentKit.id)}
                onUpdateKit={handleUpdateKit}
                onNavigate={handleNavigate}
                onShareKit={(k) => setKitToShare({ kit: k })}
              />
            )}
            {currentMode === 'study-guide' && (
              <StudyGuideView
                key={currentKit.id}
                kit={currentKit}
                onUpdateKit={handleUpdateKit}
              />
            )}
            {currentMode === 'images' && (
              <ImagesGalleryView key={currentKit.id} kit={currentKit} onUpdateKit={handleUpdateKit} />
            )}
            {currentMode === 'podcast' && (
              <PodcastView key={currentKit.id} kit={currentKit} onUpdateKit={handleUpdateKit} />
            )}
            {currentMode === 'ask-thea' && (
              <AskTheaView
                key={currentKit.id}
                kit={currentKit}
                onOpenAISettings={handleOpenAIModal}
                onNavigateToOral={() => setCurrentMode('oral-lesson')}
              />
            )}
            {currentMode === 'oral-lesson' && (
              <OralLessonView
                key={currentKit.id}
                kit={currentKit}
                onOpenAISettings={handleOpenAIModal}
                onNavigateToChat={() => setCurrentMode('ask-thea')}
              />
            )}
            {currentMode === 'tests' && <PracticeTestView key={currentKit.id} kit={currentKit} />}
            {currentMode === 'flashcards' && (
              <FlashcardsView
                key={currentKit.id}
                kit={currentKit}
                userId={currentUser?.id || authService.getCurrentUser()?.id || null}
                onUpdateKit={handleUpdateKit}
              />
            )}
            {currentMode === 'analytics' && (
              <AnalyticsView
                currentKit={currentKit}
                kits={kits}
                onSelectKit={handleSelectKit}
                userId={currentUser?.id || authService.getCurrentUser()?.id || null}
                onNavigateToSmartStudy={(kit) => {
                  handleSelectKit(kit);
                  handleSelectMode('smart-study', true);
                }}
              />
            )}
          </React.Suspense>
        ) : (
          currentMode !== 'home' && currentMode !== 'create' && (
            <div className="max-w-md mx-auto px-6 py-24 text-center animate-fadeIn">
              <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-violet-600/20 border border-violet-500/30 flex items-center justify-center text-violet-400">
                <BookOpen className="w-8 h-8" />
              </div>
              <h3 className="text-xl font-bold text-white mb-2">No hay ningún Study Kit activo</h3>
              <p className="text-sm text-slate-400 mb-6">
                No tienes ningún kit de estudio seleccionado. Crea un nuevo Study Kit o regresa al inicio para comenzar.
              </p>
              <div className="flex flex-col sm:flex-row gap-3 justify-center">
                <button
                  onClick={() => setCurrentMode('create')}
                  className="px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold text-sm transition-all cursor-pointer shadow-lg shadow-violet-900/30 active:scale-95"
                >
                  Crear Study Kit
                </button>
                <button
                  onClick={() => setCurrentMode('home')}
                  className="px-5 py-2.5 rounded-xl bg-thea-surface border border-thea-border text-slate-300 hover:text-white text-sm font-semibold transition-all cursor-pointer active:scale-95"
                >
                  Volver al Inicio
                </button>
              </div>
            </div>
          )
        )}
        </ViewErrorBoundary>
      </main>

      {/* AI / Ollama Engine Settings Modal */}
      {showAIModal && (
        <React.Suspense fallback={null}>
          <AISettingsModal
            isOpen={showAIModal}
            onClose={handleCloseAIModal}
          />
        </React.Suspense>
      )}

      {/* User Login & Registration Modal */}
      {showAuthModal && (
        <React.Suspense fallback={null}>
          <AuthModal
            isOpen={showAuthModal}
            onClose={handleCloseAuthModal}
            onAuthSuccess={handleAuthSuccess}
            onOpenGoogleDriveSetup={handleOpenGoogleDriveModal}
          />
        </React.Suspense>
      )}

      {/* Google Drive Cloud Sync Modal */}
      {showGoogleDriveModal && (
        <React.Suspense fallback={null}>
          <GoogleDriveModal
            isOpen={showGoogleDriveModal}
            onClose={handleCloseGoogleDriveModal}
            currentUser={currentUser}
            kits={kits}
            onAuthSuccess={handleAuthSuccess}
            onKitsSynced={(syncedKits) => {
              const delIds = getDeletedKitIds();
              const clean = (syncedKits || [])
                .filter(k => !isCorruptedKit(k) && !delIds.has(k.id))
                .map((k, idx) => stripAssetDataUrlsFromKit(k, currentKit ? k.id === currentKit.id : idx === 0));
              setKits(prev => mergeKitsByUpdatedAt(
                prev.filter(k => !delIds.has(k.id)),
                clean,
                delIds
              ));
              setCurrentKit(prev => {
                if (prev && delIds.has(prev.id)) {
                  return clean[0] || null;
                }
                if (!prev) return clean[0] || null;
                const match = clean.find(k => k.id === prev.id);
                return match ? mergeKitsByUpdatedAt([prev], [match], delIds)[0] : prev;
              });
            }}
            onLogout={handleLogout}
          />
        </React.Suspense>
      )}

      {/* Footer (hidden on small screens to prioritize clean mobile viewport) */}
      <footer className="hidden md:block py-6 border-t border-thea-border text-center text-xs text-slate-500">
        <p>
          {theme === 'kitty' ? 'Kitty Study' : 'ContraReloj Study'} • Plataforma de Aprendizaje Adaptativo con Inteligencia Pedagógica y RAG
        </p>
      </footer>

      {/* Mobile Bottom Navigation Bar (Thumb ergonomic) */}
      <React.Suspense fallback={null}>
        <MobileBottomNav
          currentMode={currentMode}
          onSelectMode={(mode) => handleNavigate(mode)}
          onOpenAISettings={handleOpenAIModal}
          onOpenAuth={handleOpenAuthModal}
          onOpenGoogleDrive={handleOpenGoogleDriveModal}
          currentUser={currentUser}
          currentKit={currentKit}
        />
      </React.Suspense>

      {/* Modal para Compartir Kit con Enlace Público de Google Drive */}
      {kitToShare && (
        <React.Suspense fallback={null}>
          <ShareKitModal
            isOpen={Boolean(kitToShare)}
            onClose={() => setKitToShare(null)}
            kit={kitToShare.kit}
          />
        </React.Suspense>
      )}

      {/* Notificación Toast Flotante */}
      {storageWarning && (
        <div role="alert" className="fixed inset-x-4 top-4 z-[100000] mx-auto max-w-lg rounded-xl border border-amber-400 bg-amber-50 p-4 text-sm text-amber-950 shadow-lg">
          No se pudo confirmar el guardado local.{' '}
          {storageWarning === 'quota' ? 'El navegador agotó el espacio disponible para esta página.'
            : storageWarning === 'database' ? 'El navegador no pudo abrir la base de datos local.'
              : 'El navegador no completó la escritura.'}{' '}
          Comprueba el respaldo en Drive antes de recargar o cerrar.
          <button type="button" className="ml-3 underline" onClick={() => setStorageWarning(null)}>Entendido</button>
        </div>
      )}
      {toastNotification && (
        <div className="fixed bottom-20 md:bottom-6 right-4 md:right-6 z-[99999] bg-zinc-900/95 text-white border border-white/10 px-4 py-3 rounded-2xl shadow-2xl flex items-center gap-2.5 backdrop-blur-xl animate-fadeIn">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span className="text-xs font-semibold">{toastNotification}</span>
        </div>
      )}

      {/* Banner de Descarga e Importación Activa de Kit Compartido */}
      {isImportingSharedKit && (
        <div className={`fixed top-[calc(1rem+env(safe-area-inset-top,0px))] left-1/2 -translate-x-1/2 z-[99999] px-5 py-2.5 rounded-full shadow-2xl flex items-center gap-3 backdrop-blur-xl animate-fadeIn text-xs font-bold transition-[transform,opacity] duration-200 max-w-[calc(100vw-2rem)] ${
          theme === 'kitty'
            ? 'bg-pink-100/98 border-2 border-pink-500 text-pink-900 shadow-[0_8px_30px_rgba(236,72,153,0.35)]'
            : theme === 'light'
            ? 'bg-sky-100/98 border-2 border-sky-600 text-sky-950 shadow-[0_8px_30px_rgba(14,165,233,0.35)]'
            : 'bg-slate-900/98 border border-sky-400 text-white shadow-[0_8px_30px_rgba(0,0,0,0.6)]'
        }`}>
          <div className={`w-3.5 h-3.5 rounded-full border-2 animate-spin shrink-0 ${
            theme === 'kitty'
              ? 'border-pink-300 border-t-pink-700'
              : theme === 'light'
              ? 'border-sky-300 border-t-sky-700'
              : 'border-sky-400/40 border-t-sky-300'
          }`} />
          <span className="tracking-tight">{importProgressText || 'Descargando e importando kit de estudio...'}</span>
          <button
            type="button"
            onClick={() => {
              activeImportRef.current?.abort();
              activeImportRef.current = null;
              isImportingSharedKitRef.current = false;
              clearPendingShareIntent();
              setIsImportingFile(false);
              setImportProgressText('');
              setSharedFileId(null);
              setSharedPayload(null);
            }}
            className={`ml-1 p-0.5 rounded-full hover:bg-black/10 transition-colors cursor-pointer ${
              theme === 'kitty' ? 'text-pink-800' : theme === 'light' ? 'text-sky-900' : 'text-slate-300'
            }`}
            title="Cancelar importación"
            aria-label="Cerrar"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
};

export default App;
