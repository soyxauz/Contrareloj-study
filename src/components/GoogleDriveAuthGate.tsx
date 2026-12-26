import React, { useState, useEffect } from 'react';
import {
  Cloud,
  FolderSync,
  AlertCircle,
  RefreshCw,
  Sparkles,
  ShieldCheck,
  Share2,
  BookOpen,
  Brain,
  Headphones,
  Layers,
  FileCheck2,
  Mic,
  ArrowRight,
  Lock,
} from 'lucide-react';
import { googleDriveService } from '../services/googleDriveService';
import { useTheme } from '../services/themeService';
import { GeminiIcon } from './GeminiIcon';
import type { StudyKit, User as AppUser } from '../types';

interface GoogleDriveAuthGateProps {
  onAuthSuccess: (user: AppUser, kits: StudyKit[] | null) => void;
  pendingSharedFileId?: string | null;
  pendingSharedPayload?: string | null;
}

type PublicRoute = '/' | '/funciones' | '/privacidad' | '/terminos';

function resolvePublicRoute(pathname: string): PublicRoute {
  if (pathname === '/funciones' || pathname === '/funciones/') return '/funciones';
  if (pathname === '/privacidad' || pathname === '/privacidad/') return '/privacidad';
  if (pathname === '/terminos' || pathname === '/terminos/') return '/terminos';
  return '/';
}

/**
 * Pantalla pública informativa + Control de Acceso basado en Google Drive.
 * Mantiene el inicio de sesión obligatorio con Google Drive sin fricción,
 * a la vez que expone documentación clara, rutas públicas indexables y políticas legales.
 */
export const GoogleDriveAuthGate: React.FC<GoogleDriveAuthGateProps> = ({
  onAuthSuccess,
  pendingSharedFileId,
  pendingSharedPayload,
}) => {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const isKitty = theme === 'kitty';
  const [isProcessing, setIsProcessing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [publicRoute, setPublicRoute] = useState<PublicRoute>(() =>
    typeof window !== 'undefined' ? resolvePublicRoute(window.location.pathname) : '/'
  );

  // Pre-cargar Google Identity Services preventivamente para respuesta instantánea al clic
  useEffect(() => {
    googleDriveService.preloadGsi().catch(() => {});
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setPublicRoute(resolvePublicRoute(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const titles: Record<PublicRoute, string> = {
      '/': 'ContraReloj Study — Estudio Activo con IA, Flashcards y Cuestionarios RAG',
      '/funciones': 'Funciones de ContraReloj Study — Smart Study RAG, KaTeX, Flashcards y Podcasts IA',
      '/privacidad': 'Política de Privacidad — ContraReloj Study',
      '/terminos': 'Términos de Servicio — ContraReloj Study',
    };
    document.title = titles[publicRoute];
    const canonical = document.querySelector('link[rel="canonical"]');
    if (canonical) {
      canonical.setAttribute('href', `https://contrareloj-study-ynjt.vercel.app${publicRoute === '/' ? '/' : publicRoute}`);
    }
    const robotsMeta = document.querySelector('meta[name="robots"]');
    if (robotsMeta) {
      const path = typeof window !== 'undefined' ? window.location.pathname : '/';
      const isShared = /^\/(?:s|kit|smartStudy|study)(?:\/|$)/.test(path);
      robotsMeta.setAttribute('content', isShared ? 'noindex, nofollow' : 'index, follow');
    }
  }, [publicRoute]);

  const navigatePublic = (e: React.MouseEvent<HTMLAnchorElement>, target: PublicRoute) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (typeof window !== 'undefined') {
      window.history.pushState({ publicRoute: target }, '', target);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    setPublicRoute(target);
  };

  const handleConnect = async () => {
    if (isProcessing) return;
    setIsProcessing(true);
    setErrorMessage(null);
    try {
      // Inicia sesión usando Authorization Code Flow (cookie HttpOnly 6 meses) o flujo implícito si no hay secreto de servidor
      const res = await googleDriveService.loginAndSync(undefined, false);
      if (res.user) {
        onAuthSuccess(res.user, res.kits);
      }
    } catch (err: any) {
      console.warn('[GoogleDriveAuthGate] Error al conectar con Google Drive:', err);
      const isBlocked =
        err?.message === 'POPUP_BLOCKED' ||
        err?.type === 'popup_failed_to_open' ||
        String(err?.message || '').toLowerCase().includes('popup');
      if (isBlocked) {
        setErrorMessage(
          'El navegador bloqueó la ventana de Google. Por favor permite las ventanas emergentes (popups) en la barra de direcciones y reintenta.'
        );
      } else if (err?.message !== 'CLIENT_ID_MISSING') {
        setErrorMessage(err?.message || 'No se pudo completar el inicio de sesión con Google Drive.');
      }
    } finally {
      setIsProcessing(false);
    }
  };

  const pageSurfaceClass = isDark
    ? 'bg-[#0d090d] text-[#f6f2f4]'
    : isKitty
    ? 'bg-[#fff0f7] text-[#09090b]'
    : 'bg-[#fbf8f6] text-[#181215]';

  const chromeBarClass = isDark
    ? 'border-white/[0.08] bg-[#130b13]/85'
    : isKitty
    ? 'border-pink-200/80 bg-[#fff6fb]/88'
    : 'border-[#eae3df] bg-white/85';

  const heroCardClass = isDark
    ? 'bg-[#150f15]/92 border-white/[0.12] shadow-[0_24px_80px_rgba(0,0,0,0.78),inset_0_1px_0_rgba(255,255,255,0.12)]'
    : isKitty
    ? 'bg-white/92 border-pink-200/85 shadow-[0_2px_8px_rgba(236,72,153,0.10),0_20px_50px_-14px_rgba(236,72,153,0.18),inset_0_1px_0_rgba(255,255,255,0.95)]'
    : 'bg-white/95 border-[#eae3df] shadow-[0_2px_6px_rgba(24,18,21,0.04),0_20px_50px_-14px_rgba(24,18,21,0.10),inset_0_1px_0_rgba(255,255,255,1)]';

  const featureCardClass = isDark
    ? 'bg-[#150f15]/88 border-white/[0.09] shadow-[0_2px_6px_rgba(0,0,0,0.45),0_12px_28px_-6px_rgba(0,0,0,0.55),inset_0_1px_0_rgba(255,255,255,0.10)]'
    : isKitty
    ? 'bg-white/90 border-pink-200/75 shadow-[0_2px_8px_-1px_rgba(236,72,153,0.10),0_12px_26px_-6px_rgba(244,114,182,0.14),inset_0_1px_0_rgba(255,255,255,0.95)]'
    : 'bg-white/95 border-[#eae3df] shadow-[0_2px_6px_rgba(24,18,21,0.04),0_12px_26px_-6px_rgba(24,18,21,0.07),inset_0_1px_0_rgba(255,255,255,1)]';

  const innerRowClass = isDark
    ? 'bg-white/[0.03] border-white/[0.07]'
    : isKitty
    ? 'bg-[#fff5fa] border-pink-200/70'
    : 'bg-[#fbf8f6] border-[#eae3df]';

  const headingTextClass = isDark ? 'text-white' : isKitty ? 'text-[#09090b]' : 'text-[#181215]';
  const bodyTextClass = isDark ? 'text-slate-300' : isKitty ? 'text-zinc-700' : 'text-[#4c4045]';
  const mutedTextClass = isDark ? 'text-slate-400' : isKitty ? 'text-zinc-600' : 'text-[#64595e]';
  const codeTextClass = isDark
    ? 'text-slate-200 bg-white/[0.06] px-1 py-0.5 rounded'
    : isKitty
    ? 'text-pink-800 bg-pink-50 px-1 py-0.5 rounded'
    : 'text-[#181215] bg-[#f3ece8] px-1 py-0.5 rounded';

  const navLinkClass = (active: boolean) =>
    isDark
      ? `transition-colors duration-150 hover:text-white ${active ? 'text-white font-semibold' : 'text-slate-300'}`
      : isKitty
      ? `transition-colors duration-150 hover:text-pink-700 ${active ? 'text-pink-700 font-semibold' : 'text-zinc-700'}`
      : `transition-colors duration-150 hover:text-[#181215] ${active ? 'text-[#181215] font-semibold' : 'text-[#5b4d53]'}`;

  const renderConnectButton = (label = 'Continuar con Google Drive') => (
    <button
      type="button"
      onClick={handleConnect}
      disabled={isProcessing}
      aria-label="Iniciar sesión con Google Drive"
      className={`group relative w-full py-3.5 px-6 rounded-2xl font-bold text-sm flex items-center justify-center gap-3 cursor-pointer transition-[transform,background-color,box-shadow,border-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.985] disabled:opacity-60 disabled:cursor-not-allowed select-none ${
        isDark
          ? 'bg-white hover:bg-slate-100 text-zinc-950 shadow-[0_4px_24px_rgba(255,255,255,0.18),inset_0_1px_0_rgba(255,255,255,1)]'
          : isKitty
          ? 'bg-white hover:bg-pink-50/70 text-[#09090b] border border-pink-300/90 shadow-[0_2px_10px_rgba(236,72,153,0.14),inset_0_1px_0_rgba(255,255,255,1)]'
          : 'bg-white hover:bg-[#f6f1ef] text-[#181215] border border-[#dcd1cb] shadow-[0_2px_8px_rgba(24,18,21,0.07),inset_0_1px_0_rgba(255,255,255,1)]'
      }`}
    >
      {isProcessing ? (
        <>
          <RefreshCw className="w-5 h-5 animate-spin text-zinc-950" />
          <span>Conectando con Google...</span>
        </>
      ) : (
        <>
          <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
            <path
              fill="#4285F4"
              d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
            />
            <path
              fill="#34A853"
              d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
            />
            <path
              fill="#FBBC05"
              d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
            />
            <path
              fill="#EA4335"
              d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
            />
          </svg>
          <span>{label}</span>
        </>
      )}
    </button>
  );

  return (
    <div className={`min-h-screen min-h-[100dvh] w-full max-w-full overflow-x-clip flex flex-col relative ${pageSurfaceClass}`}>
      {/* Luces de ambiente difusas (Apple/Linear Mesh) adaptadas a cada tema */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden" aria-hidden="true">
        <div
          className={`absolute top-12 left-1/2 -translate-x-1/2 w-[550px] h-[350px] blur-[120px] rounded-full ${
            isDark
              ? 'bg-gradient-to-tr from-rose-600/18 via-violet-600/14 to-amber-500/12'
              : isKitty
              ? 'bg-gradient-to-tr from-pink-400/20 via-rose-300/18 to-fuchsia-300/15'
              : 'bg-gradient-to-tr from-rose-400/12 via-amber-300/10 to-rose-300/10'
          }`}
        />
        <div
          className={`absolute bottom-0 left-1/3 w-[400px] h-[300px] blur-[140px] rounded-full ${
            isDark ? 'bg-rose-600/10' : isKitty ? 'bg-pink-400/15' : 'bg-rose-300/10'
          }`}
        />
      </div>

      {/* Cabecera semántica pública con enlaces reales */}
      <header className={`sticky top-0 z-20 w-full border-b backdrop-blur-xl safe-area-header-pt ${chromeBarClass}`}>
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <a
            href="/"
            onClick={(e) => navigatePublic(e, '/')}
            className={`flex items-center gap-2.5 font-bold tracking-tight text-sm sm:text-base shrink-0 ${headingTextClass}`}
          >
            <span
              className={`keep-white w-7 h-7 rounded-lg flex items-center justify-center text-xs font-black text-white shadow-sm ${
                isKitty ? 'bg-gradient-to-br from-pink-500 to-rose-500' : 'bg-gradient-to-br from-rose-600 to-rose-800'
              }`}
            >
              C
            </span>
            <span>{isKitty ? 'Kitty Study' : 'ContraReloj Study'}</span>
          </a>

          <nav aria-label="Navegación principal" className="flex items-center gap-3 sm:gap-5 text-xs sm:text-sm font-medium">
            <a
              href="/"
              onClick={(e) => navigatePublic(e, '/')}
              className={navLinkClass(publicRoute === '/')}
            >
              Inicio
            </a>
            <a
              href="/funciones"
              onClick={(e) => navigatePublic(e, '/funciones')}
              className={navLinkClass(publicRoute === '/funciones')}
            >
              Funciones
            </a>
            <a
              href="/privacidad"
              onClick={(e) => navigatePublic(e, '/privacidad')}
              className={navLinkClass(publicRoute === '/privacidad')}
            >
              Privacidad
            </a>
            <a
              href="/terminos"
              onClick={(e) => navigatePublic(e, '/terminos')}
              className={`hidden sm:inline ${navLinkClass(publicRoute === '/terminos')}`}
            >
              Términos
            </a>
          </nav>
        </div>
      </header>

      {/* Contenido Principal único */}
      <main className="relative z-10 flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 py-8 sm:py-12">
        {publicRoute === '/' && (
          <>
            {/* Sección Hero + Auth Gate */}
            <section aria-labelledby="hero-auth-heading" className="flex flex-col items-center justify-center py-2 sm:py-6">
              <div className={`relative w-full max-w-lg border rounded-[32px] p-6 sm:p-10 backdrop-blur-2xl text-center overflow-hidden animate-fadeIn ${heroCardClass}`}>
                <div
                  className={`absolute top-0 left-1/2 -translate-x-1/2 w-48 h-[2px] bg-gradient-to-r from-transparent to-transparent pointer-events-none ${
                    isDark ? 'via-white/45' : isKitty ? 'via-pink-400/60' : 'via-rose-400/40'
                  }`}
                />

                <div className="relative w-16 h-16 mx-auto mb-6 flex items-center justify-center">
                  <div
                    className={`absolute inset-0 rounded-2xl blur-lg ${
                      isDark
                        ? 'bg-gradient-to-tr from-sky-500/25 via-indigo-500/25 to-pink-500/25'
                        : isKitty
                        ? 'bg-gradient-to-tr from-pink-400/25 via-sky-300/25 to-rose-300/25'
                        : 'bg-gradient-to-tr from-sky-400/20 via-rose-300/18 to-amber-300/20'
                    }`}
                  />
                  <div
                    className={`relative w-16 h-16 rounded-2xl border flex items-center justify-center shadow-inner ${
                      isDark
                        ? 'bg-white/[0.06] border-white/15'
                        : isKitty
                        ? 'bg-[#fff5fa] border-pink-200'
                        : 'bg-[#fbf8f6] border-[#eae3df]'
                    }`}
                  >
                    <Cloud className={`w-8 h-8 ${isDark ? 'text-sky-400' : 'text-sky-600'}`} />
                    <div
                      className={`absolute -bottom-1 -right-1 p-1 rounded-lg border shadow-sm ${
                        isDark
                          ? 'bg-[#1d141c] border-white/20'
                          : isKitty
                          ? 'bg-white border-pink-200'
                          : 'bg-white border-[#eae3df]'
                      }`}
                    >
                      <GeminiIcon className="w-4 h-4" />
                    </div>
                  </div>
                </div>

                <h1 id="hero-auth-heading" className={`text-2xl sm:text-3xl font-extrabold tracking-tight mb-2 ${headingTextClass}`}>
                  ContraReloj+ Studio
                </h1>
                <p className={`text-xs sm:text-sm max-w-sm mx-auto leading-relaxed mb-6 font-normal ${bodyTextClass}`}>
                  Inicia sesión con tu cuenta de Google Drive para acceder a tus kits de estudio, flashcards, guías KaTeX e inteligencia artificial con citas RAG.
                </p>

                {(pendingSharedFileId || pendingSharedPayload) && (
                  <div
                    className={`mb-6 p-4 rounded-2xl border text-left animate-fadeIn ${
                      isDark
                        ? 'bg-gradient-to-br from-indigo-950/70 via-sky-950/50 to-purple-950/60 border-sky-400/30 shadow-[0_8px_24px_rgba(56,189,248,0.12)]'
                        : isKitty
                        ? 'bg-gradient-to-br from-pink-50 via-sky-50/70 to-rose-50 border-pink-300/80 shadow-sm'
                        : 'bg-gradient-to-br from-sky-50 via-white to-indigo-50/60 border-sky-200 shadow-sm'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <div
                        className={`p-2 rounded-xl border shrink-0 ${
                          isDark
                            ? 'bg-sky-500/20 border-sky-400/30 text-sky-300'
                            : 'bg-sky-100 border-sky-200 text-sky-700'
                        }`}
                      >
                        <Share2 className="w-4 h-4" />
                      </div>
                      <div>
                        <h2 className={`text-xs font-bold tracking-tight flex items-center gap-1.5 ${isDark ? 'text-sky-200' : 'text-sky-900'}`}>
                          <span>Kit de Estudio Compartido Recibido</span>
                          <span
                            className={`px-1.5 py-0.5 rounded-full text-[9px] font-mono ${
                              isDark ? 'bg-sky-400/20 text-sky-300' : 'bg-sky-100 text-sky-800'
                            }`}
                          >
                            Acceso Invitado
                          </span>
                        </h2>
                        <p className={`text-[11px] mt-1 leading-relaxed ${bodyTextClass}`}>
                          Has recibido un kit compartido listo para estudiar. Conecta tu cuenta de Google para importarlo automáticamente a tu biblioteca personal.
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-2.5 mb-7 text-left">
                  <div className={`flex items-center gap-3 p-3 rounded-xl border ${innerRowClass}`}>
                    <ShieldCheck className={`w-4 h-4 shrink-0 ${isDark ? 'text-emerald-400' : 'text-emerald-600'}`} />
                    <div className="text-xs">
                      <span className={`font-semibold ${headingTextClass}`}>Privacidad y Soberanía Total:</span>{' '}
                      <span className={mutedTextClass}>Tus datos y apuntes se almacenan en tu propia unidad personal.</span>
                    </div>
                  </div>

                  <div className={`flex items-center gap-3 p-3 rounded-xl border ${innerRowClass}`}>
                    <FolderSync className={`w-4 h-4 shrink-0 ${isDark ? 'text-sky-400' : 'text-sky-600'}`} />
                    <div className="text-xs">
                      <span className={`font-semibold ${headingTextClass}`}>Sincronización Multi-Dispositivo:</span>{' '}
                      <span className={mutedTextClass}>Continúa tu estudio desde cualquier computadora o móvil.</span>
                    </div>
                  </div>

                  <div className={`flex items-center gap-3 p-3 rounded-xl border ${innerRowClass}`}>
                    <Sparkles className={`w-4 h-4 shrink-0 ${isDark ? 'text-amber-400' : 'text-amber-600'}`} />
                    <div className="text-xs">
                      <span className={`font-semibold ${headingTextClass}`}>Respaldo Automático 0 Latencia:</span>{' '}
                      <span className={mutedTextClass}>Flashcards, guías completas e imágenes siempre a salvo.</span>
                    </div>
                  </div>
                </div>

                {errorMessage && (
                  <div
                    className={`mb-6 p-3.5 rounded-2xl border text-xs text-left flex items-start gap-2.5 animate-fadeIn ${
                      isDark
                        ? 'bg-rose-950/50 border-rose-500/40 text-rose-200'
                        : 'bg-rose-50 border-rose-300 text-rose-900'
                    }`}
                  >
                    <AlertCircle className={`w-4 h-4 shrink-0 mt-0.5 ${isDark ? 'text-rose-400' : 'text-rose-600'}`} />
                    <div className="flex-1 leading-relaxed">
                      <span>{errorMessage}</span>
                    </div>
                  </div>
                )}

                {renderConnectButton()}

                <p className={`text-[11px] mt-4 leading-normal ${mutedTextClass}`}>
                  ContraReloj+ requiere conexión con Google Drive para autorizar el uso de la aplicación y salvaguardar tus sesiones de estudio.{' '}
                  <a
                    href="/privacidad"
                    onClick={(e) => navigatePublic(e, '/privacidad')}
                    className={`underline transition-colors duration-150 ${
                      isDark
                        ? 'text-slate-300 hover:text-white'
                        : isKitty
                        ? 'text-pink-700 hover:text-pink-900'
                        : 'text-[#4c4045] hover:text-[#181215]'
                    }`}
                  >
                    Ver política de privacidad
                  </a>.
                </p>
              </div>
            </section>

            {/* Sección Pública Indexable sobre Metodología y Modos de Estudio */}
            <section aria-labelledby="methodology-heading" className="mt-16 sm:mt-24 space-y-8">
              <div className="max-w-3xl mx-auto text-center space-y-3">
                <h2 id="methodology-heading" className={`text-xl sm:text-2xl font-bold tracking-tight ${headingTextClass}`}>
                  Plataforma de Estudio Activo con Evidencia Documental (RAG)
                </h2>
                <p className={`text-sm leading-relaxed ${bodyTextClass}`}>
                  ContraReloj Study transforma apuntes universitarios, documentos PDF, presentaciones PowerPoint (PPTX), archivos Word (DOCX) e imágenes escaneadas mediante OCR en un sistema completo de estudio adaptativo sin inventar información fuera de tu temario.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                <article className={`p-6 rounded-2xl border space-y-2.5 ${featureCardClass}`}>
                  <div
                    className={`w-9 h-9 rounded-xl border flex items-center justify-center ${
                      isDark
                        ? 'bg-violet-500/15 border-violet-400/25 text-violet-300'
                        : isKitty
                        ? 'bg-pink-50 border-pink-200 text-pink-700'
                        : 'bg-rose-50 border-rose-200 text-rose-700'
                    }`}
                  >
                    <Brain className="w-4 h-4" />
                  </div>
                  <h3 className={`text-base font-bold ${headingTextClass}`}>Smart Study Adaptativo en 3 Niveles</h3>
                  <p className={`text-xs sm:text-sm leading-relaxed ${bodyTextClass}`}>
                    Avanza desde retención y fundamentos (Nivel 1) hasta relaciones fisiológicas o conceptuales (Nivel 2) y casos prácticos de síntesis (Nivel 3). Cada pregunta se audita para evitar tautologías y enlaza su fragmento textual exacto con número de página o diapositiva.
                  </p>
                </article>

                <article className={`p-6 rounded-2xl border space-y-2.5 ${featureCardClass}`}>
                  <div
                    className={`w-9 h-9 rounded-xl border flex items-center justify-center ${
                      isDark
                        ? 'bg-sky-500/15 border-sky-400/25 text-sky-300'
                        : 'bg-sky-50 border-sky-200 text-sky-700'
                    }`}
                  >
                    <BookOpen className="w-4 h-4" />
                  </div>
                  <h3 className={`text-base font-bold ${headingTextClass}`}>Guías Estructuradas con KaTeX y Figuras</h3>
                  <p className={`text-xs sm:text-sm leading-relaxed ${bodyTextClass}`}>
                    Genera síntesis temáticas con tipografía científica KaTeX para fórmulas químicas, clínicas o matemáticas, junto con una galería automática de diagramas, tablas y esquemas extraídos localmente de tus documentos originales.
                  </p>
                </article>

                <article className={`p-6 rounded-2xl border space-y-2.5 ${featureCardClass}`}>
                  <div
                    className={`w-9 h-9 rounded-xl border flex items-center justify-center ${
                      isDark
                        ? 'bg-amber-500/15 border-amber-400/25 text-amber-300'
                        : 'bg-amber-50 border-amber-200 text-amber-700'
                    }`}
                  >
                    <Layers className="w-4 h-4" />
                  </div>
                  <h3 className={`text-base font-bold ${headingTextClass}`}>Flashcards y Juegos de Repaso</h3>
                  <p className={`text-xs sm:text-sm leading-relaxed ${bodyTextClass}`}>
                    Practica recuperación activa con mazos inteligentes, clasificación por nivel de dominio y cinco minijuegos interactivos (emparejamiento, constructor de definiciones y término oculto) sincronizados en todos tus dispositivos.
                  </p>
                </article>

                <article className={`p-6 rounded-2xl border space-y-2.5 ${featureCardClass}`}>
                  <div
                    className={`w-9 h-9 rounded-xl border flex items-center justify-center ${
                      isDark
                        ? 'bg-emerald-500/15 border-emerald-400/25 text-emerald-300'
                        : 'bg-emerald-50 border-emerald-200 text-emerald-700'
                    }`}
                  >
                    <Headphones className="w-4 h-4" />
                  </div>
                  <h3 className={`text-base font-bold ${headingTextClass}`}>Podcasts Educativos con Edge-TTS</h3>
                  <p className={`text-xs sm:text-sm leading-relaxed ${bodyTextClass}`}>
                    Convierte cualquier kit de estudio en episodios conversacionales en español natural con síntesis neuronal Edge-TTS de baja latencia para repasar mientras caminas o viajas, conservando los términos clave de tus apuntes.
                  </p>
                </article>

                <article className={`p-6 rounded-2xl border space-y-2.5 ${featureCardClass}`}>
                  <div
                    className={`w-9 h-9 rounded-xl border flex items-center justify-center ${
                      isDark
                        ? 'bg-pink-500/15 border-pink-400/25 text-pink-300'
                        : 'bg-pink-50 border-pink-200 text-pink-700'
                    }`}
                  >
                    <Mic className="w-4 h-4" />
                  </div>
                  <h3 className={`text-base font-bold ${headingTextClass}`}>Lección Oral y Simulacros</h3>
                  <p className={`text-xs sm:text-sm leading-relaxed ${bodyTextClass}`}>
                    Pon a prueba tu expresión oral frente a un tutor socrático con modo examen o conversación guiada, y evalúa tu preparación real con exámenes cronometrados de respuesta múltiple, múltiple selección y desarrollo corto.
                  </p>
                </article>

                <article className={`p-6 rounded-2xl border space-y-2.5 ${featureCardClass}`}>
                  <div
                    className={`w-9 h-9 rounded-xl border flex items-center justify-center ${
                      isDark
                        ? 'bg-indigo-500/15 border-indigo-400/25 text-indigo-300'
                        : 'bg-indigo-50 border-indigo-200 text-indigo-700'
                    }`}
                  >
                    <Lock className="w-4 h-4" />
                  </div>
                  <h3 className={`text-base font-bold ${headingTextClass}`}>Arquitectura BYOK y Google Drive</h3>
                  <p className={`text-xs sm:text-sm leading-relaxed ${bodyTextClass}`}>
                    Cada estudiante conecta sus propias claves API (Groq, Gemini, OpenAI u Ollama) sin suscripciones obligatorias. Todos tus kits y progresos se guardan localmente en IndexedDB y se respaldan en la carpeta privada <code className={codeTextClass}>ContraReloj_CloudData</code> de tu Google Drive.
                  </p>
                </article>
              </div>

              <div className="text-center pt-2">
                <a
                  href="/funciones"
                  onClick={(e) => navigatePublic(e, '/funciones')}
                  className={`inline-flex items-center gap-2 px-5 py-2.5 rounded-xl border text-xs sm:text-sm font-semibold transition-[background-color,border-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.98] ${
                    isDark
                      ? 'bg-white/[0.06] hover:bg-white/[0.12] border-white/[0.12] text-white'
                      : isKitty
                      ? 'bg-white hover:bg-pink-50 border-pink-300 text-pink-800 shadow-sm'
                      : 'bg-white hover:bg-[#f3ece8] border-[#dcd1cb] text-[#181215] shadow-sm'
                  }`}
                >
                  <span>Explorar todas las funciones en detalle</span>
                  <ArrowRight className="w-4 h-4" />
                </a>
              </div>

              {/* Bloque adicional de flujo de trabajo y garantías técnicas (>550 palabras indexables) */}
              <div
                className={`mt-10 grid grid-cols-1 md:grid-cols-2 gap-6 pt-8 border-t ${
                  isDark ? 'border-white/[0.08]' : isKitty ? 'border-pink-200/80' : 'border-[#eae3df]'
                }`}
              >
                <div className={`p-6 rounded-2xl border space-y-3 ${featureCardClass}`}>
                  <h3 className={`text-base font-bold ${headingTextClass}`}>Cómo funciona en 3 pasos</h3>
                  <ol className={`space-y-2 text-xs sm:text-sm leading-relaxed list-decimal list-inside ${bodyTextClass}`}>
                    <li>
                      <strong className={headingTextClass}>Sube o pega tus apuntes:</strong> Carga PDF con texto u OCR automático mediante Tesseract, presentaciones PowerPoint (.pptx), documentos Word (.docx), enlaces web públicos o texto directo.
                    </li>
                    <li>
                      <strong className={headingTextClass}>Generación auditada sin alucinaciones:</strong> El motor segmenta el documento por páginas o diapositivas, construye un índice local RAG y verifica cada pregunta frente a la evidencia textual exacta antes de mostrarla.
                    </li>
                    <li>
                      <strong className={headingTextClass}>Estudia a contrarreloj o comparte:</strong> Alterna entre cuestionarios multinivel, flashcards, guías KaTeX, simulacros, lección oral y podcasts neuronales sincronizados en tu Google Drive.
                    </li>
                  </ol>
                </div>

                <div className={`p-6 rounded-2xl border space-y-3 ${featureCardClass}`}>
                  <h3 className={`text-base font-bold ${headingTextClass}`}>Preguntas frecuentes técnicas y de privacidad</h3>
                  <div className={`space-y-2.5 text-xs sm:text-sm leading-relaxed ${bodyTextClass}`}>
                    <p>
                      <strong className={headingTextClass}>¿Mis archivos son públicos?</strong> No. Con el permiso restringido <code className={codeTextClass}>drive.file</code> la aplicación accede únicamente a la carpeta que crea para respaldar tus kits; solo se genera enlace público si tú eliges compartir un kit específico.
                    </p>
                    <p>
                      <strong className={headingTextClass}>¿Qué proveedores de IA admite el modo BYOK?</strong> Puedes conectar claves gratuitas o personales de Groq, Google Gemini, OpenAI u Ollama (cloud o servidor local compatible), además de respaldo determinista local para seguir estudiando sin fricción.
                    </p>
                  </div>
                </div>
              </div>
            </section>
          </>
        )}

        {publicRoute === '/funciones' && (
          <section className="max-w-4xl mx-auto space-y-8 animate-fadeIn">
            <div className="space-y-3">
              <span
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-xs font-semibold ${
                  isDark
                    ? 'bg-violet-500/15 border-violet-400/30 text-violet-200'
                    : isKitty
                    ? 'bg-pink-50 border-pink-200 text-pink-700'
                    : 'bg-rose-50 border-rose-200 text-rose-700'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                Ecosistema Completo de Aprendizaje Activo
              </span>
              <h1 className={`text-2xl sm:text-4xl font-extrabold tracking-tight ${headingTextClass}`}>
                Funciones de ContraReloj Study
              </h1>
              <p className={`text-sm sm:text-base leading-relaxed ${bodyTextClass}`}>
                Diseñado para estudiantes de medicina, ciencias, ingeniería y oposiciones que necesitan convertir grandes volúmenes de documentos en práctica deliberada verificable.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div className={`p-6 rounded-2xl border space-y-2 ${featureCardClass}`}>
                <h2 className={`text-lg font-bold flex items-center gap-2 ${headingTextClass}`}>
                  <Brain className={`w-5 h-5 ${isDark ? 'text-violet-400' : isKitty ? 'text-pink-600' : 'text-rose-600'}`} />
                  Cuestionarios RAG con Evidencia Exacta
                </h2>
                <p className={`text-sm leading-relaxed ${bodyTextClass}`}>
                  Cada pregunta generada desde PDF, DOCX o PPTX incluye su bloque de evidencia documental (Fragmento RAG), indicando la página o diapositiva de origen para eliminar alucinaciones y verificar fórmulas o dosis clínicas al instante.
                </p>
              </div>
              <div className={`p-6 rounded-2xl border space-y-2 ${featureCardClass}`}>
                <h2 className={`text-lg font-bold flex items-center gap-2 ${headingTextClass}`}>
                  <FileCheck2 className={`w-5 h-5 ${isDark ? 'text-emerald-400' : 'text-emerald-600'}`} />
                  Simulacros, Flashcards y Lecciones Orales
                </h2>
                <p className={`text-sm leading-relaxed ${bodyTextClass}`}>
                  Alterna entre simulacros con cronómetro, tarjetas de memoria adaptativas, chat tutor contextual y sesiones orales con voz neuronal en español para consolidar memoria a largo plazo.
                </p>
              </div>
              <div className={`p-6 rounded-2xl border space-y-2 ${featureCardClass}`}>
                <h2 className={`text-lg font-bold flex items-center gap-2 ${headingTextClass}`}>
                  <Headphones className={`w-5 h-5 ${isDark ? 'text-sky-400' : 'text-sky-600'}`} />
                  Podcasts Educativos Multi-Acto
                </h2>
                <p className={`text-sm leading-relaxed ${bodyTextClass}`}>
                  Transforma apuntes extensos en guiones conversacionales estructurados por actos con síntesis de audio Edge-TTS sin costo adicional por minuto.
                </p>
              </div>
              <div className={`p-6 rounded-2xl border space-y-2 ${featureCardClass}`}>
                <h2 className={`text-lg font-bold flex items-center gap-2 ${headingTextClass}`}>
                  <FolderSync className={`w-5 h-5 ${isDark ? 'text-amber-400' : 'text-amber-600'}`} />
                  Ingestión Local y Respaldo en Drive
                </h2>
                <p className={`text-sm leading-relaxed ${bodyTextClass}`}>
                  Todo el análisis de PDF (con OCR para escaneos mediante Tesseract), DOCX y PPTX ocurre dentro de tu navegador, guardándose en tu Google Drive personal con permisos limitados a los archivos de la aplicación.
                </p>
              </div>
            </div>

            <div className="max-w-md pt-2 space-y-3">
              {renderConnectButton('Comenzar con Google Drive')}
              <a
                href="/"
                onClick={(e) => navigatePublic(e, '/')}
                className={`inline-block text-xs underline transition-colors duration-150 ${
                  isDark ? 'text-slate-400 hover:text-white' : isKitty ? 'text-pink-700 hover:text-pink-900' : 'text-[#64595e] hover:text-[#181215]'
                }`}
              >
                ← Volver a la portada principal
              </a>
            </div>
          </section>
        )}

        {publicRoute === '/privacidad' && (
          <article className={`max-w-3xl mx-auto border rounded-3xl p-6 sm:p-10 space-y-5 animate-fadeIn ${featureCardClass}`}>
            <h1 className={`text-2xl sm:text-3xl font-extrabold tracking-tight ${headingTextClass}`}>
              Política de Privacidad — ContraReloj Study
            </h1>
            <p className={`text-xs ${mutedTextClass}`}>Última actualización: 7 de diciembre de 2026</p>
            <div className={`space-y-4 text-sm leading-relaxed ${bodyTextClass}`}>
              <section className="space-y-1.5">
                <h2 className={`text-base font-bold ${headingTextClass}`}>1. Alcance de Google Drive (`drive.file`)</h2>
                <p>
                  ContraReloj Study solicita únicamente el permiso mínimo necesario de Google OAuth 2.0 (<code className={codeTextClass}>https://www.googleapis.com/auth/drive.file</code>, perfil y correo básico). Este permiso limita el acceso exclusivamente a la carpeta <code className={codeTextClass}>ContraReloj_CloudData</code> y a los kits que tú creas o compartes dentro de la aplicación. No leemos ni modificamos otros documentos de tu Google Drive.
                </p>
              </section>
              <section className="space-y-1.5">
                <h2 className={`text-base font-bold ${headingTextClass}`}>2. Procesamiento Local y Claves API (BYOK)</h2>
                <p>
                  El análisis de archivos PDF, DOCX, PPTX e imágenes OCR se ejecuta localmente en tu navegador. Las claves API de proveedores externos que configures (Groq, Gemini, OpenAI u Ollama) se almacenan en tu navegador y en tu propio respaldo privado en Drive; al cerrar sesión se purgan las credenciales locales de almacenamiento y cookies del dispositivo.
                </p>
              </section>
              <section className="space-y-1.5">
                <h2 className={`text-base font-bold ${headingTextClass}`}>3. Lectura Opcional de Enlaces Web y Servicios de Apoyo</h2>
                <p>
                  Cuando decides importar explícitamente una URL pública en el generador de kits, la dirección introducida se consulta mediante servicios de extracción (Jina AI Reader / AllOrigins) sin adjuntar tu sesión de Google ni tus archivos privados. La síntesis de voz Edge-TTS procesa únicamente el texto temporal del audio solicitado sin almacenamiento persistente en caché pública.
                </p>
              </section>
              <section className="space-y-1.5">
                <h2 className={`text-base font-bold ${headingTextClass}`}>4. Control y Revocación de Datos</h2>
                <p>
                  Puedes desconectar tu cuenta y revocar el acceso en cualquier momento desde el menú de usuario en ContraReloj Study o desde los permisos de seguridad de tu cuenta de Google, así como eliminar tus archivos directamente desde tu carpeta en Google Drive.
                </p>
              </section>
            </div>
            <div className="pt-4 flex flex-wrap items-center gap-4">
              <div className="w-full sm:w-auto sm:min-w-[260px]">
                {renderConnectButton('Continuar con Google Drive')}
              </div>
              <a
                href="/"
                onClick={(e) => navigatePublic(e, '/')}
                className={`text-xs underline transition-colors duration-150 ${
                  isDark ? 'text-slate-400 hover:text-white' : isKitty ? 'text-pink-700 hover:text-pink-900' : 'text-[#64595e] hover:text-[#181215]'
                }`}
              >
                Volver al inicio
              </a>
            </div>
          </article>
        )}

        {publicRoute === '/terminos' && (
          <article className={`max-w-3xl mx-auto border rounded-3xl p-6 sm:p-10 space-y-5 animate-fadeIn ${featureCardClass}`}>
            <h1 className={`text-2xl sm:text-3xl font-extrabold tracking-tight ${headingTextClass}`}>
              Términos de Servicio — ContraReloj Study
            </h1>
            <p className={`text-xs ${mutedTextClass}`}>Última actualización: 7 de diciembre de 2026</p>
            <div className={`space-y-4 text-sm leading-relaxed ${bodyTextClass}`}>
              <section className="space-y-1.5">
                <h2 className={`text-base font-bold ${headingTextClass}`}>1. Propósito Educativo</h2>
                <p>
                  ContraReloj Study es una herramienta de apoyo al aprendizaje activo y la autoevaluación académica. Los cuestionarios, explicaciones y resúmenes generados con inteligencia artificial no sustituyen el criterio profesional, médico ni las fuentes académicas oficiales.
                </p>
              </section>
              <section className="space-y-1.5">
                <h2 className={`text-base font-bold ${headingTextClass}`}>2. Contenido del Usuario</h2>
                <p>
                  Conservas la propiedad total sobre tus apuntes, materiales cargados y kits de estudio generados. Eres responsable de contar con los derechos o permisos académicos necesarios sobre los documentos que subas o compartas mediante enlaces públicos.
                </p>
              </section>
              <section className="space-y-1.5">
                <h2 className={`text-base font-bold ${headingTextClass}`}>3. Proveedores Externos de IA (BYOK)</h2>
                <p>
                  Al introducir tus propias claves API de proveedores de modelos de lenguaje, el consumo, límites de uso y políticas de dichos proveedores quedan sujetos a sus respectivos términos de servicio.
                </p>
              </section>
            </div>
            <div className="pt-4 flex flex-wrap items-center gap-4">
              <div className="w-full sm:w-auto sm:min-w-[260px]">
                {renderConnectButton('Continuar con Google Drive')}
              </div>
              <a
                href="/"
                onClick={(e) => navigatePublic(e, '/')}
                className={`text-xs underline transition-colors duration-150 ${
                  isDark ? 'text-slate-400 hover:text-white' : isKitty ? 'text-pink-700 hover:text-pink-900' : 'text-[#64595e] hover:text-[#181215]'
                }`}
              >
                Volver al inicio
              </a>
            </div>
          </article>
        )}
      </main>

      {/* Pie de página semántico público */}
      <footer className={`relative z-10 w-full border-t backdrop-blur-xl py-6 px-4 sm:px-6 text-xs ${chromeBarClass} ${mutedTextClass}`}>
        <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3">
          <p>ContraReloj Study — Estudio Activo con IA, Flashcards y Respaldo Documental RAG</p>
          <div className="flex items-center gap-4">
            <a href="/funciones" onClick={(e) => navigatePublic(e, '/funciones')} className={navLinkClass(publicRoute === '/funciones')}>
              Funciones
            </a>
            <a href="/privacidad" onClick={(e) => navigatePublic(e, '/privacidad')} className={navLinkClass(publicRoute === '/privacidad')}>
              Privacidad
            </a>
            <a href="/terminos" onClick={(e) => navigatePublic(e, '/terminos')} className={navLinkClass(publicRoute === '/terminos')}>
              Términos
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
};
