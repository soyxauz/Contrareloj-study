import React, { useMemo, useState, useEffect } from 'react';
import type { StudyKit, StudyMode, User } from '../types';
import { calculateRealStreak, getGlobalStatsSnapshot } from '../services/statsService';
import { authService } from '../services/authService';
import { googleDriveService, type DriveSyncState } from '../services/googleDriveService';
import { useTheme } from '../services/themeService';
import { hasPersonalApiKey } from '../services/aiSettings';
import { ThemeSwitcher } from './ThemeSwitcher';
import { HELLO_KITTY_PNG_DATA_URL } from '../utils/kittyAsset';
import { useDragScroll } from '../utils/useDragScroll';
import { FlameIcon } from './ui/FlameIcon';
import {
  BookOpen,
  Brain,
  Headphones,
  MessageSquareText,
  FileCheck2,
  Layers,
  BarChart3,
  Home,
  Plus,
  Bot,
  User as UserIcon,
  LogOut,
  Image as ImageIcon,
  Cloud,
  RefreshCw,
  Mic,
} from 'lucide-react';

interface NavbarProps {
  kits: StudyKit[];
  currentKit: StudyKit | null;
  onSelectKit?: (kit: StudyKit) => void;
  currentMode: StudyMode;
  onSelectMode: (mode: StudyMode) => void;
  onOpenAISettings: () => void;
  onOpenGoogleDrive: () => void;
  showModeTabs: boolean;
  currentUser: User | null;
  onOpenAuth: () => void;
  onLogout: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  kits,
  currentKit,
  currentMode,
  onSelectMode,
  onOpenAISettings,
  onOpenGoogleDrive,
  showModeTabs,
  currentUser,
  onOpenAuth,
  onLogout,
}) => {
  const [driveState, setDriveState] = useState<DriveSyncState>(() => googleDriveService.getState());

  useEffect(() => {
    return googleDriveService.subscribe((state) => {
      setDriveState(state);
    });
  }, []);
  const [navStatsVersion, setNavStatsVersion] = useState(0);
  const [aiConfigured, setAiConfigured] = useState<boolean>(() => hasPersonalApiKey());

  useEffect(() => {
    const onSessionSaved = () => setNavStatsVersion(v => v + 1);
    const onAiChanged = () => setAiConfigured(hasPersonalApiKey());
    window.addEventListener('thea_session_saved', onSessionSaved);
    window.addEventListener('thea_flashcard_saved', onSessionSaved);
    window.addEventListener('thea_progress_synced', onSessionSaved);
    window.addEventListener('thea_ai_settings_changed', onAiChanged);
    return () => {
      window.removeEventListener('thea_session_saved', onSessionSaved);
      window.removeEventListener('thea_flashcard_saved', onSessionSaved);
      window.removeEventListener('thea_progress_synced', onSessionSaved);
      window.removeEventListener('thea_ai_settings_changed', onAiChanged);
    };
  }, []);

  const kitIdsKey = useMemo(() => kits.map(k => k.id).join(','), [kits]);
  const realStreak = useMemo(() => {
    const ids = kitIdsKey ? kitIdsKey.split(',') : [];
    const sessions = ids.map(id => authService.getSmartStudySession(currentUser?.id || null, id));
    const streak = calculateRealStreak(sessions);
    if (streak === 0 && ids.length === 0) {
      const snap = getGlobalStatsSnapshot(currentUser?.id || null);
      if (snap && snap.realStreakDays > 0) return snap.realStreakDays;
    }
    return streak;
  }, [kitIdsKey, currentUser, navStatsVersion]);
  const modes: { id: StudyMode; label: string; icon: React.ReactNode }[] = [
    { id: 'smart-study', label: 'Smart Study', icon: <Brain className="w-4 h-4" /> },
    { id: 'study-guide', label: 'Guía de Estudio', icon: <BookOpen className="w-4 h-4" /> },
    { id: 'images', label: 'Imágenes', icon: <ImageIcon className="w-4 h-4" /> },
    { id: 'podcast', label: 'Review Podcast', icon: <Headphones className="w-4 h-4" /> },
    { id: 'ask-thea', label: 'Chat Tutor', icon: <MessageSquareText className="w-4 h-4" /> },
    { id: 'oral-lesson', label: 'Lección Oral', icon: <Mic className="w-4 h-4" /> },
    { id: 'tests', label: 'Exámenes & Tests', icon: <FileCheck2 className="w-4 h-4" /> },
    { id: 'flashcards', label: 'Flashcards', icon: <Layers className="w-4 h-4" /> },
    { id: 'analytics', label: 'Analíticas', icon: <BarChart3 className="w-4 h-4" /> },
  ];

  const { theme, setTheme } = useTheme();
  const navTabsDragScroll = useDragScroll<HTMLElement>();

  return (
    <header className="sticky top-0 z-50 w-full max-w-full overflow-hidden bg-thea-surface/95 border-b border-thea-border/60 shadow-sm backdrop-blur-md thea-glass-chrome safe-area-header-pt">
      {/* Top Brand & Status Bar */}
      <div className="w-full max-w-[1680px] mx-auto px-2.5 sm:px-4 lg:px-6 xl:px-10 h-14 flex items-center justify-between gap-2 xl:gap-4 min-w-0">
        {/* Left Side: Logo & Minimal Wordmark + 3-Button Theme Switcher */}
        <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => onSelectMode('home')}
            aria-label="Ir al inicio de ContraReloj Study"
            className="flex items-center gap-1.5 sm:gap-2.5 cursor-pointer shrink-0 text-left bg-transparent border-0 p-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 rounded-lg"
          >
            {theme === 'kitty' ? (
              <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg sm:rounded-[10px] flex items-center justify-center shrink-0 tracking-tight shadow-sm transition-transform active:scale-95 bg-gradient-to-br from-pink-500 to-rose-400 p-0.5 shadow-pink-500/30 overflow-hidden">
                <img
                  src={HELLO_KITTY_PNG_DATA_URL}
                  alt="Hello Kitty Logo"
                  width={28}
                  height={28}
                  className="w-full h-full object-contain select-none pointer-events-none drop-shadow-xs"
                  draggable={false}
                />
              </div>
            ) : (
              <div className={`w-7 h-7 sm:w-8 sm:h-8 rounded-lg sm:rounded-[10px] flex items-center justify-center font-bold text-xs sm:text-sm shrink-0 tracking-tight transition-transform active:scale-95 ${
                theme === 'light'
                  ? 'bg-gradient-to-br from-[#e11d48] to-[#be123c] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_2px_10px_rgba(190,18,60,0.28)]'
                  : 'bg-gradient-to-br from-[#e11d48] to-[#be123c] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_2px_10px_rgba(225,29,72,0.40)]'
              }`}>
                C
              </div>
            )}
            <div className="inline-grid items-center whitespace-nowrap min-w-0">
              {/* Ancla de ancho fijo para que ContraReloj <-> Kitty no mueva el ThemeSwitcher */}
              <span
                aria-hidden="true"
                className="col-start-1 row-start-1 invisible pointer-events-none select-none flex items-center"
              >
                <span className="text-sm sm:text-base font-semibold tracking-tight">ContraReloj</span>
                <span className="hidden lg:inline ml-1 text-xs font-normal">Study</span>
              </span>
              <span className="col-start-1 row-start-1 flex items-center">
                <span className={`text-sm sm:text-base font-semibold tracking-tight ${
                  theme === 'dark' ? 'text-white' : 'text-zinc-950'
                }`}>
                  {theme === 'kitty' ? 'Kitty' : 'ContraReloj'}
                </span>
                <span className={`hidden lg:inline ml-1 text-xs font-normal ${
                  theme === 'kitty' ? 'text-pink-600 font-medium' : theme === 'light' ? 'text-slate-500' : 'text-slate-400'
                }`}>Study</span>
              </span>
            </div>
          </button>

          {/* Interruptor de 3 botones (Luna, Sol, Kitty) al lado del nombre */}
          <ThemeSwitcher currentTheme={theme} onSelectTheme={setTheme} />
        </div>

        {/* Right Badges & Controls */}
        <div className="flex items-center gap-1 sm:gap-1.5 lg:gap-2 shrink-0">
          {/* Navigation Actions */}
          <div className="hidden md:flex items-center gap-1.5">
            {/* Create Kit Button */}
            <button
              onClick={() => onSelectMode('create')}
              title="Crear nuevo Study Kit"
              className={`active-press flex items-center gap-1.5 px-2.5 lg:px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-[transform,filter,background-color,box-shadow] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] cursor-pointer border ${
                theme === 'kitty'
                  ? currentMode === 'create'
                    ? 'bg-pink-600 text-white border-pink-600 shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_2px_10px_rgba(236,72,153,0.35)]'
                    : 'bg-gradient-to-b from-pink-500 to-pink-600 text-white border-pink-400/50 shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_2px_10px_rgba(236,72,153,0.30)] hover:brightness-105'
                  : theme === 'dark'
                  ? 'bg-gradient-to-b from-[#e11d48] to-[#be123c] text-white border-white/10 shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_2px_10px_rgba(190,18,60,0.45)] hover:brightness-110'
                  : 'bg-gradient-to-b from-[#e11d48] to-[#be123c] text-white border-[#be123c]/20 shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_2px_10px_rgba(190,18,60,0.30)] hover:brightness-110'
              }`}
            >
              <Plus className="w-3.5 h-3.5 stroke-[2.25] shrink-0" />
              <span>Crear</span>
              <span className="hidden lg:inline">Kit</span>
            </button>

            {/* Home Button */}
            <button
              onClick={() => onSelectMode('home')}
              title="Inicio"
              className={`active-press p-1.5 rounded-lg border transition-colors cursor-pointer ${
                currentMode === 'home'
                  ? theme === 'dark'
                    ? 'bg-white/[0.12] text-white border-white/20'
                    : theme === 'kitty'
                    ? 'bg-pink-100/80 text-pink-900 border-pink-300 shadow-xs'
                    : 'bg-slate-200/75 text-slate-900 border-slate-300/80 shadow-xs'
                  : theme === 'dark'
                  ? 'bg-transparent text-slate-400 hover:text-white hover:bg-white/[0.04] border-transparent'
                  : 'bg-transparent text-slate-600 hover:text-zinc-950 hover:bg-white/60 border-transparent'
              }`}
            >
              <Home className="w-4 h-4" />
            </button>
          </div>

          {/* Subtle Divider */}
          <div className={`hidden lg:block h-4 w-px mx-1 ${theme === 'dark' ? 'bg-white/[0.08]' : theme === 'kitty' ? 'bg-pink-200/80' : 'bg-[#eae3df]'}`} />

          {/* Streak Indicator */}
          <div
            title={`Racha de estudio: ${realStreak} ${realStreak === 1 ? 'día consecutivo' : 'días consecutivos'}`}
            className={`flex items-center gap-1.5 px-2 py-1 rounded-lg text-xs font-semibold tabular-nums border ${
              theme === 'dark'
                ? 'bg-transparent border-transparent text-slate-400'
                : theme === 'kitty'
                ? 'thea-glass-pill text-pink-900'
                : 'thea-glass-pill text-slate-800'
            }`}
          >
            <FlameIcon className="w-3.5 h-3.5 text-amber-500 shrink-0" />
            <span className={theme === 'dark' ? 'text-slate-200' : 'text-zinc-950'}>{realStreak}</span>
          </div>

          {/* Google Drive Cloud Sync Status Pill */}
          <button
            onClick={onOpenGoogleDrive}
            title={
              driveState.status === 'needs_reauth'
                ? 'Sesión de Google Drive expirada - Clic para reconectar en 1 clic'
                : driveState.status === 'error'
                ? (driveState.errorMessage || 'Error de sincronización con Google Drive - Clic para reintentar')
                : driveState.status === 'syncing'
                ? 'Sincronizando cambios con Google Drive...'
                : driveState.userEmail
                ? `Google Drive sincronizado (${driveState.userEmail})${driveState.lastSyncTime ? ` · ${new Date(driveState.lastSyncTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}`
                : 'Conectar Google Drive para respaldo en la nube'
            }
            className={`active:scale-[0.97] flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] cursor-pointer shrink-0 tabular-nums ${
              theme === 'dark'
                ? driveState.status === 'needs_reauth' || driveState.status === 'error'
                  ? 'bg-amber-500/10 hover:bg-amber-500/20 border-amber-500/30 text-amber-200'
                  : driveState.userEmail
                  ? 'bg-white/[0.04] hover:bg-white/[0.08] border-white/[0.08] text-slate-300 hover:text-white'
                  : 'bg-transparent hover:bg-white/[0.04] border-transparent text-slate-400 hover:text-white'
                : theme === 'kitty'
                ? 'thea-glass-pill thea-glass-pill-hover text-pink-900'
                : 'thea-glass-pill thea-glass-pill-hover text-slate-800'
            }`}
          >
            {driveState.status === 'syncing' ? (
              <RefreshCw className="w-3.5 h-3.5 text-sky-400 animate-spin shrink-0" />
            ) : (
              <Cloud
                className={`w-3.5 h-3.5 shrink-0 ${
                  driveState.status === 'needs_reauth' || driveState.status === 'error'
                    ? 'text-amber-400'
                    : theme === 'dark'
                    ? 'text-slate-400'
                    : 'text-slate-500'
                }`}
              />
            )}
            <span className="hidden lg:inline whitespace-nowrap">
              {driveState.status === 'syncing'
                ? 'Sincronizando'
                : driveState.status === 'needs_reauth'
                ? 'Reconectar'
                : driveState.status === 'error'
                ? 'Reintentar'
                : driveState.userEmail
                ? 'Sincronizado'
                : 'Drive'}
            </span>
            {driveState.userEmail && (
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 transition-colors duration-150 ${
                  driveState.status === 'syncing'
                    ? 'bg-sky-400 animate-pulse'
                    : driveState.status === 'needs_reauth'
                    ? 'bg-amber-400'
                    : driveState.status === 'error'
                    ? 'bg-rose-500'
                    : 'bg-emerald-500'
                }`}
              />
            )}
          </button>

          {/* AI Engine */}
          <button
            onClick={onOpenAISettings}
            title="Configuración de IA (Ollama Cloud / API)"
            className={`active-press hidden md:flex items-center gap-1.5 px-2 lg:px-2.5 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
              theme === 'dark'
                ? 'bg-white/[0.04] hover:bg-white/[0.08] border-white/[0.08] text-slate-300 hover:text-white'
                : theme === 'kitty'
                ? 'thea-glass-pill thea-glass-pill-hover text-pink-900'
                : 'thea-glass-pill thea-glass-pill-hover text-slate-800'
            }`}
          >
            <Bot className={`w-3.5 h-3.5 shrink-0 ${theme === 'dark' ? 'text-slate-400' : 'text-slate-500'}`} />
            <span className="hidden lg:inline">IA Engine</span>
            <span
              className={`w-1.5 h-1.5 rounded-full shadow-sm transition-colors duration-150 ${
                aiConfigured ? 'bg-emerald-500' : 'bg-amber-400'
              }`}
            />
          </button>

          {/* User Profile */}
          <div className="hidden md:flex items-center gap-1.5 ml-0.5 lg:ml-1">
            <div className={`hidden lg:block h-4 w-px mr-1 ${theme === 'dark' ? 'bg-white/[0.08]' : 'bg-slate-200'}`} />
            {currentUser ? (
              <div className="flex items-center gap-1">
                <div
                  title={`Conectado como @${currentUser.username}`}
                  className={`flex items-center gap-2 px-1.5 lg:px-2 py-1 rounded-lg border text-xs font-medium ${
                    theme === 'dark'
                      ? 'bg-white/[0.04] border-white/[0.08] text-slate-300'
                      : theme === 'kitty'
                      ? 'thea-glass-pill text-pink-900'
                      : 'thea-glass-pill text-slate-800'
                  }`}
                >
                  <div className={`w-5 h-5 rounded-full border flex items-center justify-center text-[10px] font-semibold ${
                    theme === 'dark'
                      ? 'bg-white/[0.12] border-white/10 text-white'
                      : theme === 'kitty'
                      ? 'bg-pink-100 border-pink-200 text-pink-700'
                      : 'bg-slate-100 border-slate-200 text-slate-800'
                  }`}>
                    {currentUser.displayName.charAt(0).toUpperCase()}
                  </div>
                  <span className="hidden lg:inline max-w-[78px] xl:max-w-[110px] truncate">{currentUser.displayName}</span>
                </div>
                <button
                  type="button"
                  onClick={onLogout}
                  title="Cerrar Sesión"
                  aria-label="Cerrar sesión"
                  className={`active-press p-1.5 rounded-lg transition-colors cursor-pointer ${
                    theme === 'dark'
                      ? 'text-slate-400 hover:text-white hover:bg-white/[0.06]'
                      : theme === 'kitty'
                      ? 'text-pink-600 hover:text-pink-900 hover:bg-pink-100/60'
                      : 'text-slate-500 hover:text-zinc-950 hover:bg-slate-100'
                  }`}
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <button
                onClick={onOpenAuth}
                title="Iniciar Sesión o Crear Cuenta"
                className={`active-press flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium text-xs transition-colors shadow-sm cursor-pointer ${
                  theme === 'dark'
                    ? 'bg-white text-zinc-950 hover:bg-zinc-200'
                    : theme === 'kitty'
                    ? 'bg-pink-500 text-white hover:bg-pink-600 shadow-pink-500/20'
                    : 'bg-zinc-900 text-white hover:bg-zinc-800'
                }`}
              >
                <UserIcon className="w-3.5 h-3.5" />
                <span>Ingresar</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Navigation Tabs — only visible in study modes */}
      {showModeTabs && (
        <nav
          {...navTabsDragScroll.dragProps}
          aria-label="Modos de estudio"
          className={`w-full max-w-[1680px] mx-auto px-2.5 sm:px-6 lg:px-8 xl:px-10 flex items-center gap-1.5 sm:gap-2 overflow-x-auto py-2 sm:py-2.5 scrollbar-none border-t border-thea-border/40 text-xs sm:text-sm font-medium touch-pan-x min-w-0 select-none ${
            navTabsDragScroll.isDragging ? 'cursor-grabbing [&_*]:cursor-grabbing' : 'cursor-grab'
          }`}
        >
          {modes.map(mode => {
            const active = currentMode === mode.id;
            return (
              <button
                key={mode.id}
                onClick={() => onSelectMode(mode.id)}
                className={`active-press flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-1.5 sm:py-2 rounded-xl transition-[transform,background-color,color] whitespace-nowrap text-xs sm:text-sm cursor-pointer ${
                  active
                    ? theme === 'kitty'
                      ? 'bg-pink-500 text-white font-semibold shadow-md shadow-pink-500/30'
                      : theme === 'light'
                      ? 'bg-rose-600 text-white font-semibold shadow-md shadow-rose-600/25'
                      : 'bg-violet-600 text-white font-semibold shadow-md shadow-violet-900/30'
                    : theme === 'kitty'
                    ? 'text-pink-900 hover:text-pink-950 hover:bg-pink-100/70 font-medium'
                    : theme === 'light'
                    ? 'text-slate-700 hover:text-zinc-950 hover:bg-slate-100 font-medium'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-thea-surface'
                }`}
              >
                {mode.icon}
                <span>{mode.label}</span>
                {mode.id === 'images' && currentKit?.assets && currentKit.assets.length > 0 && (
                  <span
                    className={`text-[10px] px-2 py-0.5 rounded-full font-bold tabular-nums ${
                      active
                        ? 'bg-white/30 text-white shadow-xs'
                        : theme === 'kitty'
                        ? 'bg-pink-100 text-pink-800 border border-pink-200 font-extrabold'
                        : theme === 'light'
                        ? 'bg-rose-100 text-rose-800 border border-rose-200 font-extrabold'
                        : 'bg-violet-500/20 text-violet-300 border border-violet-500/30'
                    }`}
                  >
                    {currentKit.assets.length}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      )}
    </header>
  );
};
