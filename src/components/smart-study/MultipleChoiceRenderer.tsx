import React from 'react';
import { Check, X } from 'lucide-react';
import { FormattedText } from '../FormattedText';
import { useTheme } from '../../services/themeService';

export interface MultipleChoiceRendererProps {
  safeOptions: string[];
  safeCorrectIndex: number;
  selectedOption: number | null;
  isAnswered: boolean;
  onSelectOption: (idx: number) => void;
}

export const MultipleChoiceRenderer: React.FC<MultipleChoiceRendererProps> = ({
  safeOptions,
  safeCorrectIndex,
  selectedOption,
  isAnswered,
  onSelectOption,
}) => {
  const { theme } = useTheme();

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 sm:gap-3 mb-4 sm:mb-5 w-full max-w-full min-w-0">
      {safeOptions.map((option, idx) => {
        const isSelected = selectedOption === idx;
        const isCorrect = idx === safeCorrectIndex;

        let cardClasses = theme === 'light'
          ? 'bg-white hover:bg-[#fff8f8] border border-[#ddd0ca] hover:border-[#be123c]/50 text-[#181215] shadow-[inset_0_1px_0_#ffffff,0_2px_0_rgba(24,18,21,0.05),0_6px_14px_-6px_rgba(24,18,21,0.10)] hover:-translate-y-0.5'
          : theme === 'kitty'
          ? 'bg-white hover:bg-pink-50/70 border border-pink-200 hover:border-pink-400 text-pink-950 shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_2px_0_rgba(236,72,153,0.08),0_6px_14px_-6px_rgba(236,72,153,0.12)] hover:-translate-y-0.5'
          : 'bg-[#1f171e] hover:bg-[#2a1e28] border border-[rgba(255,228,234,0.16)] hover:border-[#fb7185]/55 text-[#f6f2f4] hover:-translate-y-0.5';

        let badgeClasses = theme === 'light'
          ? 'bg-rose-50 text-[#be123c] border border-rose-200/90 group-hover:bg-[#be123c] group-hover:text-white group-hover:border-[#be123c]'
          : theme === 'kitty'
          ? 'bg-pink-100/80 text-pink-700 border border-pink-200 group-hover:bg-pink-500 group-hover:text-white group-hover:border-pink-500'
          : 'bg-[#e11d48]/18 text-[#fda4af] border border-[#fb7185]/35 group-hover:bg-[#e11d48] group-hover:text-white group-hover:border-[#e11d48]';

        let textClasses = theme === 'dark' ? 'text-[#f6f2f4]' : theme === 'kitty' ? 'text-pink-950' : 'text-[#181215]';

        if (isAnswered) {
          if (isCorrect) {
            cardClasses = theme === 'dark'
              ? 'border border-emerald-500/60 bg-emerald-500/10 text-white shadow-lg shadow-emerald-950/30 ring-1 ring-emerald-500/30 animate-cardCorrect'
              : 'border border-emerald-500 bg-emerald-50 text-emerald-950 shadow-md ring-1 ring-emerald-500/30 animate-cardCorrect';
            badgeClasses = 'bg-emerald-500 text-zinc-950 font-bold border border-emerald-400';
            textClasses = theme === 'dark' ? 'text-white' : 'text-emerald-950 font-semibold';
          } else if (isSelected) {
            cardClasses = theme === 'dark'
              ? 'border border-rose-500/60 bg-rose-500/10 text-white shadow-lg shadow-rose-950/30 ring-1 ring-rose-500/30 animate-cardError'
              : 'border border-rose-500 bg-rose-50 text-rose-950 shadow-md ring-1 ring-rose-500/30 animate-cardError';
            badgeClasses = 'bg-rose-500 text-white font-bold border border-rose-400';
            textClasses = theme === 'dark' ? 'text-white' : 'text-rose-950 font-semibold';
          } else {
            cardClasses = theme === 'light'
              ? 'border border-[#eae3df]/70 bg-[#f6f1ef]/60 text-[#64595e]/60 opacity-45'
              : theme === 'kitty'
              ? 'border border-pink-100 bg-pink-50/40 text-pink-300 opacity-45'
              : 'border border-white/[0.05] bg-white/[0.02] text-[#a89ca4]/60 opacity-40';
            badgeClasses = 'bg-transparent text-slate-400 border border-white/[0.08]';
            textClasses = theme === 'dark' ? 'text-[#a89ca4]' : 'text-slate-500';
          }
        }

        return (
          <button
            key={idx}
            type="button"
            disabled={isAnswered}
            style={{
              animationDelay: `${idx * 30}ms`,
              boxShadow: theme === 'dark' && !isAnswered
                ? 'inset 0 1px 0 rgba(255, 255, 255, 0.11), 0 2px 0 rgba(0, 0, 0, 0.45), 0 8px 20px -6px rgba(0, 0, 0, 0.55)'
                : undefined
            }}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onSelectOption(idx);
            }}
            className={`animate-stagger-item active-press w-full text-left p-3.5 sm:p-4 rounded-2xl min-w-0 overflow-hidden transition-[transform,background-color,border-color,box-shadow,opacity] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] flex items-center gap-3 group cursor-pointer ${cardClasses}`}
          >
            <div className={`w-7 h-7 rounded-full flex items-center justify-center font-bold text-xs shrink-0 tabular-nums transition-[transform,background-color,border-color,color] duration-[150ms] ease-[cubic-bezier(0.23,1,0.32,1)] ${badgeClasses}`}>
              {isAnswered && isCorrect ? (
                <Check className="w-3.5 h-3.5 stroke-[2.5]" />
              ) : isAnswered && isSelected ? (
                <X className="w-3.5 h-3.5 stroke-[2.5]" />
              ) : (
                <span>{idx + 1}</span>
              )}
            </div>
            <span className={`font-medium text-[13px] sm:text-sm leading-snug flex-1 min-w-0 transition-colors break-words ${textClasses}`}>
              <FormattedText text={option} inlineOnly={true} />
            </span>
          </button>
        );
      })}
    </div>
  );
};
