import React from 'react';
import { Check, X } from 'lucide-react';
import { useTheme } from '../../services/themeService';

export interface TrueFalseRendererProps {
  selectedOption: number | null;
  safeCorrectIndex: number;
  isAnswered: boolean;
  onSelectOption: (idx: number) => void;
}

export const TrueFalseRenderer: React.FC<TrueFalseRendererProps> = ({
  selectedOption,
  safeCorrectIndex,
  isAnswered,
  onSelectOption,
}) => {
  const { theme } = useTheme();

  return (
    <div className="grid grid-cols-2 gap-2.5 sm:gap-3 mb-4 sm:mb-5 w-full max-w-full min-w-0">
      {['Verdadero', 'Falso'].map((label, idx) => {
        const isSelected = selectedOption === idx;
        const isCorrect = idx === safeCorrectIndex;
        const isVerdadero = idx === 0;

        let cardClasses = theme === 'light'
          ? 'bg-white hover:bg-[#fff8f8] border border-[#ddd0ca] hover:border-[#be123c]/50 text-[#181215] shadow-[inset_0_1px_0_#ffffff,0_2px_0_rgba(24,18,21,0.05),0_6px_14px_-6px_rgba(24,18,21,0.10)] hover:-translate-y-0.5'
          : theme === 'kitty'
          ? 'bg-white hover:bg-pink-50/70 border border-pink-200 hover:border-pink-400 text-pink-950 shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_2px_0_rgba(236,72,153,0.08),0_6px_14px_-6px_rgba(236,72,153,0.12)] hover:-translate-y-0.5'
          : 'bg-[#1f171e] hover:bg-[#2a1e28] border border-[rgba(255,228,234,0.16)] hover:border-[#fb7185]/55 text-[#f6f2f4] shadow-[inset_0_1px_0_rgba(255,255,255,0.11),0_2px_0_rgba(0,0,0,0.45),0_8px_20px_-6px_rgba(0,0,0,0.55)] hover:-translate-y-0.5';

        let iconClasses = isVerdadero
          ? (theme === 'dark' ? 'text-emerald-400' : 'text-emerald-600')
          : (theme === 'dark' ? 'text-[#fda4af]' : theme === 'kitty' ? 'text-pink-600' : 'text-[#be123c]');

        let iconBgClasses = isVerdadero
          ? (theme === 'dark' ? 'bg-emerald-500/15 border-emerald-500/35' : 'bg-emerald-50 border-emerald-200')
          : (theme === 'dark' ? 'bg-[#e11d48]/18 border-[#fb7185]/35' : theme === 'kitty' ? 'bg-pink-100/80 border-pink-200' : 'bg-rose-50 border-rose-200');

        if (isAnswered) {
          if (isCorrect) {
            cardClasses = theme === 'dark'
              ? 'border border-emerald-500/60 bg-emerald-500/10 text-white shadow-lg shadow-emerald-950/30 ring-1 ring-emerald-500/30 animate-cardCorrect'
              : 'border border-emerald-500 bg-emerald-50 text-emerald-950 shadow-md ring-1 ring-emerald-500/30 animate-cardCorrect';
            iconClasses = theme === 'dark' ? 'text-emerald-300' : 'text-emerald-700';
            iconBgClasses = 'bg-emerald-500 text-zinc-950 font-bold border-emerald-400 scale-105';
          } else if (isSelected) {
            cardClasses = theme === 'dark'
              ? 'border border-rose-500/60 bg-rose-500/10 text-rose-100 shadow-lg shadow-rose-950/30 ring-1 ring-rose-500/30 animate-cardError'
              : 'border border-rose-500 bg-rose-50 text-rose-950 shadow-md ring-1 ring-rose-500/30 animate-cardError';
            iconClasses = 'text-white';
            iconBgClasses = 'bg-rose-500 text-white font-bold border-rose-400 scale-105';
          } else {
            cardClasses = theme === 'light'
              ? 'border border-[#eae3df]/70 bg-[#f6f1ef]/60 text-[#64595e]/60 opacity-45'
              : theme === 'kitty'
              ? 'border border-pink-100 bg-pink-50/40 text-pink-300 opacity-45'
              : 'border border-white/[0.05] bg-white/[0.02] text-[#a89ca4]/60 opacity-40';
            iconClasses = 'text-slate-400';
            iconBgClasses = 'bg-transparent border-transparent';
          }
        }

        return (
          <button
            key={idx}
            type="button"
            disabled={isAnswered}
            style={{ animationDelay: `${idx * 40}ms` }}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onSelectOption(idx);
            }}
            className={`animate-stagger-item active-press w-full py-4 sm:py-5 px-3 sm:px-4 rounded-2xl min-w-0 overflow-hidden transition-[transform,background-color,border-color,box-shadow,opacity] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] flex flex-col items-center justify-center gap-2 cursor-pointer ${cardClasses}`}
          >
            <div className={`w-9 h-9 rounded-full border flex items-center justify-center transition-[transform,background-color,border-color] duration-[150ms] ease-[cubic-bezier(0.23,1,0.32,1)] ${iconBgClasses}`}>
              {isVerdadero ? (
                <Check className={`w-4 h-4 stroke-[2] ${iconClasses}`} />
              ) : (
                <X className={`w-4 h-4 stroke-[2] ${iconClasses}`} />
              )}
            </div>
            <span className={`font-semibold text-base sm:text-lg tracking-[-0.015em] ${
              theme === 'dark' ? 'text-[#f6f2f4]' : theme === 'kitty' ? 'text-pink-950' : 'text-[#181215]'
            }`}>
              {label}
            </span>
          </button>
        );
      })}
    </div>
  );
};
