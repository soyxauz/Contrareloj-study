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
      ? 'bg-[#1a1119] border-white/[0.10] shadow-[inset_0_1px_2px_rgba(0,0,0,0.45)]'
      : currentTheme === 'kitty'
      ? 'bg-pink-500/[0.07] border-pink-300/60 shadow-[inset_0_1px_2px_rgba(236,72,153,0.08)]'
      : 'bg-[#f3ece8] border-[#eae3df] shadow-[inset_0_1px_2px_rgba(24,18,21,0.05)]';

  const thumbStyles =
    currentTheme === 'dark'
      ? 'bg-[#2a1b27] border-white/[0.12] shadow-[0_1px_3px_rgba(0,0,0,0.5),inset_0_1px_0_rgba(255,255,255,0.14)]'
      : currentTheme === 'kitty'
      ? 'bg-white/95 border-pink-200/90 shadow-[0_1px_4px_rgba(236,72,153,0.16),inset_0_1px_0_rgba(255,255,255,1)]'
      : 'bg-white border-[#eae3df] shadow-[0_1px_3px_rgba(24,18,21,0.08),inset_0_1px_0_rgba(255,255,255,1)]';

  const inactiveTextStyles =
    currentTheme === 'dark'
      ? 'text-[#a89ca4] hover:text-[#f6f2f4] focus-visible:ring-white/30'
      : currentTheme === 'kitty'
      ? 'text-pink-900/50 hover:text-pink-900 focus-visible:ring-pink-400/50'
      : 'text-[#64595e] hover:text-[#181215] focus-visible:ring-rose-400/40';

  const activeTextStyles =
    currentTheme === 'dark'
      ? 'text-[#f6f2f4] focus-visible:ring-white/30'
      : currentTheme === 'kitty'
      ? 'text-pink-600 focus-visible:ring-pink-400/50'
      : 'text-[#181215] focus-visible:ring-rose-400/40';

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
