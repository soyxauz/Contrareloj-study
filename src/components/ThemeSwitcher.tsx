import React from 'react';
import { Moon, Sun } from 'lucide-react';
import type { ThemeMode } from '../services/themeService';

// Adorable SVG Icon for Kitty Mode (Hello Kitty classic hair bow)
const KittyBowIcon: React.FC<{ className?: string }> = ({ className = 'w-3 h-3 sm:w-3.5 sm:h-3.5' }) => (
  <svg
    viewBox="0 0 24 24"
    fill="currentColor"
    className={className}
    aria-hidden="true"
  >
    {/* Hello Kitty Iconic Bow */}
    <circle cx="12" cy="12" r="3" />
    <path d="M12 12 C9.5 8 4 6.5 4 11 C4 15 9.5 13.5 12 12 Z" />
    <path d="M12 12 C14.5 8 20 6.5 20 11 C20 15 14.5 13.5 12 12 Z" />
  </svg>
);

interface ThemeSwitcherProps {
  currentTheme: ThemeMode;
  onSelectTheme: (theme: ThemeMode) => void;
  className?: string;
}

const THEME_OPTIONS: {
  id: ThemeMode;
  label: string;
  title: string;
  renderIcon: () => React.ReactNode;
}[] = [
  {
    id: 'dark',
    label: 'Oscuro',
    title: 'Modo Oscuro (Fondo profundo & Bordeaux)',
    renderIcon: () => <Moon className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0 stroke-[1.85]" />,
  },
  {
    id: 'light',
    label: 'Claro',
    title: 'Modo Claro (Cristal perlado y texto oscuro de alto contraste)',
    renderIcon: () => <Sun className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0 stroke-[1.85]" />,
  },
  {
    id: 'kitty',
    label: 'Kitty',
    title: 'Modo Kitty (Cristal rosa pastel y Kitty Study)',
    renderIcon: () => <KittyBowIcon className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />,
  },
];

const SLIDE_OFFSETS = ['translate-x-0', 'translate-x-full', 'translate-x-[200%]'] as const;

export const ThemeSwitcher: React.FC<ThemeSwitcherProps> = ({
  currentTheme,
  onSelectTheme,
  className = '',
}) => {
  const activeIndex = Math.max(
    0,
    THEME_OPTIONS.findIndex((opt) => opt.id === currentTheme),
  );

  const trackStyles =
    currentTheme === 'dark'
      ? 'bg-white/[0.045] border-white/[0.08] shadow-[inset_0_1px_2px_rgba(0,0,0,0.45)]'
      : currentTheme === 'kitty'
      ? 'bg-pink-500/[0.07] border-pink-300/60 shadow-[inset_0_1px_2px_rgba(236,72,153,0.08)]'
      : 'bg-slate-900/[0.05] border-slate-900/[0.07] shadow-[inset_0_1px_2px_rgba(15,23,42,0.06)]';

  const thumbStyles =
    currentTheme === 'dark'
      ? 'bg-white/[0.11] border-white/[0.14] shadow-[0_1px_3px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.16)]'
      : currentTheme === 'kitty'
      ? 'bg-white/95 border-pink-200/90 shadow-[0_1px_4px_rgba(236,72,153,0.16),inset_0_1px_0_rgba(255,255,255,1)]'
      : 'bg-white border-black/[0.06] shadow-[0_1px_3px_rgba(15,23,42,0.10),0_1px_1px_rgba(15,23,42,0.04),inset_0_1px_0_rgba(255,255,255,1)]';

  const inactiveTextStyles =
    currentTheme === 'dark'
      ? 'text-white/50 hover:text-white/85 focus-visible:ring-white/30'
      : currentTheme === 'kitty'
      ? 'text-pink-900/50 hover:text-pink-900 focus-visible:ring-pink-400/50'
      : 'text-slate-500 hover:text-zinc-800 focus-visible:ring-slate-400/50';

  const activeTextStyles =
    currentTheme === 'dark'
      ? 'text-white focus-visible:ring-white/30'
      : currentTheme === 'kitty'
      ? 'text-pink-600 focus-visible:ring-pink-400/50'
      : 'text-zinc-900 focus-visible:ring-slate-400/50';

  return (
    <div
      role="radiogroup"
      aria-label="Selector de Tema de Interfaz"
      className={`relative inline-grid grid-cols-3 items-center p-[3px] rounded-full border shrink-0 select-none transition-[background-color,border-color,box-shadow] duration-200 ${trackStyles} ${className}`}
    >
      {/* Indicador deslizante liviano GPU-accelerated */}
      <span
        aria-hidden="true"
        className={`absolute top-[3px] bottom-[3px] left-[3px] w-[calc((100%-6px)/3)] rounded-full border pointer-events-none transform-gpu transition-[transform,background-color,border-color,box-shadow] duration-[220ms] ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none ${thumbStyles} ${SLIDE_OFFSETS[activeIndex]}`}
      />

      {THEME_OPTIONS.map((option) => {
        const isActive = currentTheme === option.id;
        return (
          <button
            key={option.id}
            type="button"
            role="radio"
            aria-checked={isActive}
            onClick={() => onSelectTheme(option.id)}
            title={option.title}
            className={`relative z-10 flex items-center justify-center gap-1.5 px-2 py-1 xl:px-2.5 rounded-full text-[11px] font-medium tracking-[-0.01em] cursor-pointer select-none transform-gpu transition-[color,transform] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.95] focus-visible:outline-none focus-visible:ring-2 ${
              isActive ? activeTextStyles : inactiveTextStyles
            }`}
          >
            {option.renderIcon()}
            <span className="hidden xl:inline leading-none">{option.label}</span>
          </button>
        );
      })}
    </div>
  );
};
