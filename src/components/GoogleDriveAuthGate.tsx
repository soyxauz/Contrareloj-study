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
      // 1. Lanzar el popup nativo de Google GIS
      await googleDriveService.launchDirectAuthPopup();
      // 2. Iniciar sesión y sincronizar perfil y kits
      const res = await googleDriveService.loginAndSync(undefined, true);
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

  const renderConnectButton = (label = 'Continuar con Google Drive') => (
    <button
      type="button"
      onClick={handleConnect}
      disabled={isProcessing}
      aria-label="Iniciar sesión con Google Drive"
      className="group relative w-full py-3.5 px-6 rounded-2xl bg-white hover:bg-slate-100 text-zinc-950 font-bold text-sm shadow-[0_4px_24px_rgba(255,255,255,0.2),inset_0_1px_0_rgba(255,255,255,1)] flex items-center justify-center gap-3 cursor-pointer transition-[transform,background-color,box-shadow] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.985] disabled:opacity-60 disabled:cursor-not-allowed select-none"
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
    <div className="min-h-screen min-h-[100dvh] w-full max-w-full overflow-x-clip bg-[#07050d] text-white flex flex-col relative">
      {/* Luces de ambiente difusas (Apple/Linear Mesh) */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden" aria-hidden="true">
        <div className="absolute top-12 left-1/2 -translate-x-1/2 w-[550px] h-[350px] bg-gradient-to-tr from-sky-600/15 via-indigo-600/15 to-purple-600/15 blur-[120px] rounded-full" />
        <div className="absolute bottom-0 left-1/3 w-[400px] h-[300px] bg-rose-600/10 blur-[140px] rounded-full" />
      </div>

      {/* Cabecera semántica pública con enlaces reales */}
      <header className="relative z-10 w-full border-b border-white/[0.08] bg-[#090612]/80 backdrop-blur-xl">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <a
            href="/"
            onClick={(e) => navigatePublic(e, '/')}
            className="flex items-center gap-2.5 text-white font-bold tracking-tight text-sm sm:text-base shrink-0"
          >
            <span className="w-7 h-7 rounded-lg bg-gradient-to-br from-rose-600 to-violet-700 flex items-center justify-center text-xs font-black text-white shadow-sm">
              C
            </span>
            <span>ContraReloj Study</span>
          </a>

          <nav aria-label="Navegación principal" className="flex items-center gap-3 sm:gap-5 text-xs sm:text-sm font-medium text-slate-300">
            <a
              href="/"
              onClick={(e) => navigatePublic(e, '/')}
              className={`hover:text-white transition-colors ${publicRoute === '/' ? 'text-white font-semibold' : ''}`}
            >
              Inicio
            </a>
            <a
              href="/funciones"
              onClick={(e) => navigatePublic(e, '/funciones')}
              className={`hover:text-white transition-colors ${publicRoute === '/funciones' ? 'text-white font-semibold' : ''}`}
            >
              Funciones
            </a>
            <a
              href="/privacidad"
              onClick={(e) => navigatePublic(e, '/privacidad')}
              className={`hover:text-white transition-colors ${publicRoute === '/privacidad' ? 'text-white font-semibold' : ''}`}
            >
              Privacidad
            </a>
            <a
              href="/terminos"
              onClick={(e) => navigatePublic(e, '/terminos')}
              className={`hidden sm:inline hover:text-white transition-colors ${publicRoute === '/terminos' ? 'text-white font-semibold' : ''}`}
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
            {/* Sección Hero + Auth Gate Dark Glass */}
            <section aria-labelledby="hero-auth-heading" className="flex flex-col items-center justify-center py-2 sm:py-6">
              <div className="relative w-full max-w-lg bg-[#0e0b16]/90 border border-white/[0.12] rounded-[32px] p-6 sm:p-10 shadow-[0_24px_80px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.12)] backdrop-blur-2xl text-center overflow-hidden animate-fadeIn">
                <div className="absolute top-0 left-1/2 -translate-x-1/2 w-48 h-[2px] bg-gradient-to-r from-transparent via-white/50 to-transparent pointer-events-none" />

                <div className="relative w-16 h-16 mx-auto mb-6 flex items-center justify-center">
                  <div className="absolute inset-0 rounded-2xl bg-gradient-to-tr from-sky-500/25 via-indigo-500/25 to-pink-500/25 blur-lg" />
                  <div className="relative w-16 h-16 rounded-2xl bg-white/[0.05] border border-white/15 flex items-center justify-center shadow-inner">
                    <Cloud className="w-8 h-8 text-sky-400" />
                    <div className="absolute -bottom-1 -right-1 p-1 rounded-lg bg-[#14040c] border border-white/20 shadow-sm">
                      <GeminiIcon className="w-4 h-4" />
                    </div>
                  </div>
                </div>

                <h1 id="hero-auth-heading" className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white mb-2">
                  ContraReloj+ Studio
                </h1>
                <p className="text-xs sm:text-sm text-slate-300 max-w-sm mx-auto leading-relaxed mb-6 font-normal">
                  Inicia sesión con tu cuenta de Google Drive para acceder a tus kits de estudio, flashcards, guías KaTeX e inteligencia artificial con citas RAG.
                </p>

                {(pendingSharedFileId || pendingSharedPayload) && (
                  <div className="mb-6 p-4 rounded-2xl bg-gradient-to-br from-indigo-950/70 via-sky-950/50 to-purple-950/60 border border-sky-400/30 text-left shadow-[0_8px_24px_rgba(56,189,248,0.12)] animate-fadeIn">
                    <div className="flex items-start gap-3">
                      <div className="p-2 rounded-xl bg-sky-500/20 border border-sky-400/30 text-sky-300 shrink-0">
                        <Share2 className="w-4 h-4" />
                      </div>
                      <div>
                        <h2 className="text-xs font-bold text-sky-200 tracking-tight flex items-center gap-1.5">
                          <span>Kit de Estudio Compartido Recibido</span>
                          <span className="px-1.5 py-0.5 rounded-full text-[9px] bg-sky-400/20 text-sky-300 font-mono">
                            Acceso Invitado
                          </span>
                        </h2>
                        <p className="text-[11px] text-slate-300 mt-1 leading-relaxed">
                          Has recibido un kit compartido listo para estudiar. Conecta tu cuenta de Google para importarlo automáticamente a tu biblioteca personal.
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-2.5 mb-7 text-left">
                  <div className="flex items-center gap-3 p-3 rounded-xl bg-white/[0.025] border border-white/[0.06]">
                    <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                    <div className="text-xs">
                      <span className="font-semibold text-white">Privacidad y Soberanía Total:</span>{' '}
                      <span className="text-slate-400">Tus datos y apuntes se almacenan en tu propia unidad personal.</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 p-3 rounded-xl bg-white/[0.025] border border-white/[0.06]">
                    <FolderSync className="w-4 h-4 text-sky-400 shrink-0" />
                    <div className="text-xs">
                      <span className="font-semibold text-white">Sincronización Multi-Dispositivo:</span>{' '}
                      <span className="text-slate-400">Continúa tu estudio desde cualquier computadora o móvil.</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 p-3 rounded-xl bg-white/[0.025] border border-white/[0.06]">
                    <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
                    <div className="text-xs">
                      <span className="font-semibold text-white">Respaldo Automático 0 Latencia:</span>{' '}
                      <span className="text-slate-400">Flashcards, guías completas e imágenes siempre a salvo.</span>
                    </div>
                  </div>
                </div>

                {errorMessage && (
                  <div className="mb-6 p-3.5 rounded-2xl bg-rose-950/50 border border-rose-500/40 text-rose-200 text-xs text-left flex items-start gap-2.5 animate-fadeIn">
                    <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                    <div className="flex-1 leading-relaxed">
                      <span>{errorMessage}</span>
                    </div>
                  </div>
                )}

                {renderConnectButton()}

                <p className="text-[11px] text-slate-400 mt-4 leading-normal">
                  ContraReloj+ requiere conexión con Google Drive para autorizar el uso de la aplicación y salvaguardar tus sesiones de estudio.{' '}
                  <a href="/privacidad" onClick={(e) => navigatePublic(e, '/privacidad')} className="underline text-slate-300 hover:text-white">
                    Ver política de privacidad
                  </a>.
                </p>
              </div>
            </section>

            {/* Sección Pública Indexable sobre Metodología y Modos de Estudio */}
            <section aria-labelledby="methodology-heading" className="mt-16 sm:mt-24 space-y-8">
              <div className="max-w-3xl mx-auto text-center space-y-3">
                <h2 id="methodology-heading" className="text-xl sm:text-2xl font-bold tracking-tight text-white">
                  Plataforma de Estudio Activo con Evidencia Documental (RAG)
                </h2>
                <p className="text-sm text-slate-300 leading-relaxed">
                  ContraReloj Study transforma apuntes universitarios, documentos PDF, presentaciones PowerPoint (PPTX), archivos Word (DOCX) e imágenes escaneadas mediante OCR en un sistema completo de estudio adaptativo sin inventar información fuera de tu temario.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                <article className="p-6 rounded-2xl bg-[#0e0b16]/85 border border-white/[0.08] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] space-y-2.5">
                  <div className="w-9 h-9 rounded-xl bg-violet-500/15 border border-violet-400/25 flex items-center justify-center text-violet-300">
                    <Brain className="w-4 h-4" />
                  </div>
                  <h3 className="text-base font-bold text-white">Smart Study Adaptativo en 3 Niveles</h3>
                  <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                    Avanza desde retención y fundamentos (Nivel 1) hasta relaciones fisiológicas o conceptuales (Nivel 2) y casos prácticos de síntesis (Nivel 3). Cada pregunta se audita para evitar tautologías y enlaza su fragmento textual exacto con número de página o diapositiva.
                  </p>
                </article>

                <article className="p-6 rounded-2xl bg-[#0e0b16]/85 border border-white/[0.08] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] space-y-2.5">
                  <div className="w-9 h-9 rounded-xl bg-sky-500/15 border border-sky-400/25 flex items-center justify-center text-sky-300">
                    <BookOpen className="w-4 h-4" />
                  </div>
                  <h3 className="text-base font-bold text-white">Guías Estructuradas con KaTeX y Figuras</h3>
                  <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                    Genera síntesis temáticas con tipografía científica KaTeX para fórmulas químicas, clínicas o matemáticas, junto con una galería automática de diagramas, tablas y esquemas extraídos localmente de tus documentos originales.
                  </p>
                </article>

                <article className="p-6 rounded-2xl bg-[#0e0b16]/85 border border-white/[0.08] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] space-y-2.5">
                  <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-400/25 flex items-center justify-center text-amber-300">
                    <Layers className="w-4 h-4" />
                  </div>
                  <h3 className="text-base font-bold text-white">Flashcards y Juegos de Repaso</h3>
                  <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                    Practica recuperación activa con mazos inteligentes, clasificación por nivel de dominio y cinco minijuegos interactivos (emparejamiento, constructor de definiciones y término oculto) sincronizados en todos tus dispositivos.
                  </p>
                </article>

                <article className="p-6 rounded-2xl bg-[#0e0b16]/85 border border-white/[0.08] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] space-y-2.5">
                  <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-400/25 flex items-center justify-center text-emerald-300">
                    <Headphones className="w-4 h-4" />
                  </div>
                  <h3 className="text-base font-bold text-white">Podcasts Educativos con Edge-TTS</h3>
                  <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                    Convierte cualquier kit de estudio en episodios conversacionales en español natural con síntesis neuronal Edge-TTS de baja latencia para repasar mientras caminas o viajas, conservando los términos clave de tus apuntes.
                  </p>
                </article>

                <article className="p-6 rounded-2xl bg-[#0e0b16]/85 border border-white/[0.08] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] space-y-2.5">
                  <div className="w-9 h-9 rounded-xl bg-pink-500/15 border border-pink-400/25 flex items-center justify-center text-pink-300">
                    <Mic className="w-4 h-4" />
                  </div>
                  <h3 className="text-base font-bold text-white">Lección Oral y Simulacros</h3>
                  <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                    Pon a prueba tu expresión oral frente a un tutor socrático con modo examen o conversación guiada, y evalúa tu preparación real con exámenes cronometrados de respuesta múltiple, múltiple selección y desarrollo corto.
                  </p>
                </article>

                <article className="p-6 rounded-2xl bg-[#0e0b16]/85 border border-white/[0.08] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] space-y-2.5">
                  <div className="w-9 h-9 rounded-xl bg-indigo-500/15 border border-indigo-400/25 flex items-center justify-center text-indigo-300">
                    <Lock className="w-4 h-4" />
                  </div>
                  <h3 className="text-base font-bold text-white">Arquitectura BYOK y Google Drive</h3>
                  <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                    Cada estudiante conecta sus propias claves API (Groq, Gemini, OpenAI u Ollama) sin suscripciones obligatorias. Todos tus kits y progresos se guardan localmente en IndexedDB y se respaldan en la carpeta privada <code className="text-slate-200">ContraReloj_CloudData</code> de tu Google Drive.
                  </p>
                </article>
              </div>

              <div className="text-center pt-2">
                <a
                  href="/funciones"
                  onClick={(e) => navigatePublic(e, '/funciones')}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.12] text-xs sm:text-sm font-semibold text-white transition-[background-color,transform] duration-150 active:scale-[0.98]"
                >
                  <span>Explorar todas las funciones en detalle</span>
                  <ArrowRight className="w-4 h-4" />
                </a>
              </div>

              {/* Bloque adicional de flujo de trabajo y garantías técnicas (>550 palabras indexables) */}
              <div className="mt-10 grid grid-cols-1 md:grid-cols-2 gap-6 pt-8 border-t border-white/[0.08]">
                <div className="p-6 rounded-2xl bg-[#0e0b16]/85 border border-white/[0.08] space-y-3">
                  <h3 className="text-base font-bold text-white">Cómo funciona en 3 pasos</h3>
                  <ol className="space-y-2 text-xs sm:text-sm text-slate-300 leading-relaxed list-decimal list-inside">
                    <li>
                      <strong className="text-white">Sube o pega tus apuntes:</strong> Carga PDF con texto u OCR automático mediante Tesseract, presentaciones PowerPoint (.pptx), documentos Word (.docx), enlaces web públicos o texto directo.
                    </li>
                    <li>
                      <strong className="text-white">Generación auditada sin alucinaciones:</strong> El motor segmenta el documento por páginas o diapositivas, construye un índice local RAG y verifica cada pregunta frente a la evidencia textual exacta antes de mostrarla.
                    </li>
                    <li>
                      <strong className="text-white">Estudia a contrarreloj o comparte:</strong> Alterna entre cuestionarios multinivel, flashcards, guías KaTeX, simulacros, lección oral y podcasts neuronales sincronizados en tu Google Drive.
                    </li>
                  </ol>
                </div>

                <div className="p-6 rounded-2xl bg-[#0e0b16]/85 border border-white/[0.08] space-y-3">
                  <h3 className="text-base font-bold text-white">Preguntas frecuentes técnicas y de privacidad</h3>
                  <div className="space-y-2.5 text-xs sm:text-sm text-slate-300 leading-relaxed">
                    <p>
                      <strong className="text-white">¿Mis archivos son públicos?</strong> No. Con el permiso restringido <code className="text-slate-200">drive.file</code> la aplicación accede únicamente a la carpeta que crea para respaldar tus kits; solo se genera enlace público si tú eliges compartir un kit específico.
                    </p>
                    <p>
                      <strong className="text-white">¿Qué proveedores de IA admite el modo BYOK?</strong> Puedes conectar claves gratuitas o personales de Groq, Google Gemini, OpenAI u Ollama (cloud o servidor local compatible), además de respaldo determinista local para seguir estudiando sin fricción.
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
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-violet-500/15 border border-violet-400/30 text-violet-200 text-xs font-semibold">
                <Sparkles className="w-3.5 h-3.5" />
                Ecosistema Completo de Aprendizaje Activo
              </span>
              <h1 className="text-2xl sm:text-4xl font-extrabold tracking-tight text-white">
                Funciones de ContraReloj Study
              </h1>
              <p className="text-sm sm:text-base text-slate-300 leading-relaxed">
                Diseñado para estudiantes de medicina, ciencias, ingeniería y oposiciones que necesitan convertir grandes volúmenes de documentos en práctica deliberada verificable.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div className="p-6 rounded-2xl bg-[#0e0b16]/90 border border-white/[0.1] space-y-2">
                <h2 className="text-lg font-bold text-white flex items-center gap-2">
                  <Brain className="w-5 h-5 text-violet-400" />
                  Cuestionarios RAG con Evidencia Exacta
                </h2>
                <p className="text-sm text-slate-300 leading-relaxed">
                  Cada pregunta generada desde PDF, DOCX o PPTX incluye su bloque de evidencia documental (Fragmento RAG), indicando la página o diapositiva de origen para eliminar alucinaciones y verificar fórmulas o dosis clínicas al instante.
                </p>
              </div>
              <div className="p-6 rounded-2xl bg-[#0e0b16]/90 border border-white/[0.1] space-y-2">
                <h2 className="text-lg font-bold text-white flex items-center gap-2">
                  <FileCheck2 className="w-5 h-5 text-emerald-400" />
                  Simulacros, Flashcards y Lecciones Orales
                </h2>
                <p className="text-sm text-slate-300 leading-relaxed">
                  Alterna entre simulacros con cronómetro, tarjetas de memoria adaptativas, chat tutor contextual y sesiones orales con voz neuronal en español para consolidar memoria a largo plazo.
                </p>
              </div>
              <div className="p-6 rounded-2xl bg-[#0e0b16]/90 border border-white/[0.1] space-y-2">
                <h2 className="text-lg font-bold text-white flex items-center gap-2">
                  <Headphones className="w-5 h-5 text-sky-400" />
                  Podcasts Educativos Multi-Acto
                </h2>
                <p className="text-sm text-slate-300 leading-relaxed">
                  Transforma apuntes extensos en guiones conversacionales estructurados por actos con síntesis de audio Edge-TTS sin costo adicional por minuto.
                </p>
              </div>
              <div className="p-6 rounded-2xl bg-[#0e0b16]/90 border border-white/[0.1] space-y-2">
                <h2 className="text-lg font-bold text-white flex items-center gap-2">
                  <FolderSync className="w-5 h-5 text-amber-400" />
                  Ingestión Local y Respaldo en Drive
                </h2>
                <p className="text-sm text-slate-300 leading-relaxed">
                  Todo el análisis de PDF (con OCR para escaneos mediante Tesseract), DOCX y PPTX ocurre dentro de tu navegador, guardándose en tu Google Drive personal con permisos limitados a los archivos de la aplicación.
                </p>
              </div>
            </div>

            <div className="max-w-md pt-2 space-y-3">
              {renderConnectButton('Comenzar con Google Drive')}
              <a
                href="/"
                onClick={(e) => navigatePublic(e, '/')}
                className="inline-block text-xs text-slate-400 hover:text-white underline"
              >
                ← Volver a la portada principal
              </a>
            </div>
          </section>
        )}

        {publicRoute === '/privacidad' && (
          <article className="max-w-3xl mx-auto bg-[#0e0b16]/90 border border-white/[0.1] rounded-3xl p-6 sm:p-10 space-y-5 animate-fadeIn">
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
              Política de Privacidad — ContraReloj Study
            </h1>
            <p className="text-xs text-slate-400">Última actualización: 7 de diciembre de 2026</p>
            <div className="space-y-4 text-sm text-slate-300 leading-relaxed">
              <section className="space-y-1.5">
                <h2 className="text-base font-bold text-white">1. Alcance de Google Drive (`drive.file`)</h2>
                <p>
                  ContraReloj Study solicita únicamente el permiso mínimo necesario de Google OAuth 2.0 (<code className="text-slate-200">https://www.googleapis.com/auth/drive.file</code>, perfil y correo básico). Este permiso limita el acceso exclusivamente a la carpeta <code className="text-slate-200">ContraReloj_CloudData</code> y a los kits que tú creas o compartes dentro de la aplicación. No leemos ni modificamos otros documentos de tu Google Drive.
                </p>
              </section>
              <section className="space-y-1.5">
                <h2 className="text-base font-bold text-white">2. Procesamiento Local y Claves API (BYOK)</h2>
                <p>
                  El análisis de archivos PDF, DOCX, PPTX e imágenes OCR se ejecuta localmente en tu navegador. Las claves API de proveedores externos que configures (Groq, Gemini, OpenAI u Ollama) se almacenan en tu navegador y en tu propio respaldo privado en Drive; al cerrar sesión se purgan las credenciales locales de almacenamiento y cookies del dispositivo.
                </p>
              </section>
              <section className="space-y-1.5">
                <h2 className="text-base font-bold text-white">3. Lectura Opcional de Enlaces Web y Servicios de Apoyo</h2>
                <p>
                  Cuando decides importar explícitamente una URL pública en el generador de kits, la dirección introducida se consulta mediante servicios de extracción (Jina AI Reader / AllOrigins) sin adjuntar tu sesión de Google ni tus archivos privados. La síntesis de voz Edge-TTS procesa únicamente el texto temporal del audio solicitado sin almacenamiento persistente en caché pública.
                </p>
              </section>
              <section className="space-y-1.5">
                <h2 className="text-base font-bold text-white">4. Control y Revocación de Datos</h2>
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
                className="text-xs text-slate-400 hover:text-white underline"
              >
                Volver al inicio
              </a>
            </div>
          </article>
        )}

        {publicRoute === '/terminos' && (
          <article className="max-w-3xl mx-auto bg-[#0e0b16]/90 border border-white/[0.1] rounded-3xl p-6 sm:p-10 space-y-5 animate-fadeIn">
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
              Términos de Servicio — ContraReloj Study
            </h1>
            <p className="text-xs text-slate-400">Última actualización: 7 de diciembre de 2026</p>
            <div className="space-y-4 text-sm text-slate-300 leading-relaxed">
              <section className="space-y-1.5">
                <h2 className="text-base font-bold text-white">1. Propósito Educativo</h2>
                <p>
                  ContraReloj Study es una herramienta de apoyo al aprendizaje activo y la autoevaluación académica. Los cuestionarios, explicaciones y resúmenes generados con inteligencia artificial no sustituyen el criterio profesional, médico ni las fuentes académicas oficiales.
                </p>
              </section>
              <section className="space-y-1.5">
                <h2 className="text-base font-bold text-white">2. Contenido del Usuario</h2>
                <p>
                  Conservas la propiedad total sobre tus apuntes, materiales cargados y kits de estudio generados. Eres responsable de contar con los derechos o permisos académicos necesarios sobre los documentos que subas o compartas mediante enlaces públicos.
                </p>
              </section>
              <section className="space-y-1.5">
                <h2 className="text-base font-bold text-white">3. Proveedores Externos de IA (BYOK)</h2>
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
                className="text-xs text-slate-400 hover:text-white underline"
              >
                Volver al inicio
              </a>
            </div>
          </article>
        )}
      </main>

      {/* Pie de página semántico público */}
      <footer className="relative z-10 w-full border-t border-white/[0.08] bg-[#090612]/80 backdrop-blur-xl py-6 px-4 sm:px-6 text-xs text-slate-400">
        <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3">
          <p>ContraReloj Study — Estudio Activo con IA, Flashcards y Respaldo Documental RAG</p>
          <div className="flex items-center gap-4">
            <a href="/funciones" onClick={(e) => navigatePublic(e, '/funciones')} className="hover:text-white transition-colors">
              Funciones
            </a>
            <a href="/privacidad" onClick={(e) => navigatePublic(e, '/privacidad')} className="hover:text-white transition-colors">
              Privacidad
            </a>
            <a href="/terminos" onClick={(e) => navigatePublic(e, '/terminos')} className="hover:text-white transition-colors">
              Términos
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
};
