import React from 'react';
import { Check, CheckCircle2, XCircle } from 'lucide-react';
import { FormattedText } from '../FormattedText';
import { useTheme } from '../../services/themeService';

export interface MultiSelectRendererProps {
  safeOptions: string[];
  safeCorrectIndices: number[];
  selectedMultiIndices: number[];
  isAnswered: boolean;
  onToggleIndex: (idx: number) => void;
  onCheckSelection: () => void;
}

export const MultiSelectRenderer: React.FC<MultiSelectRendererProps> = ({
  safeOptions,
  safeCorrectIndices,
  selectedMultiIndices,
  isAnswered,
  onToggleIndex,
  onCheckSelection,
}) => {
  const { theme } = useTheme();

  return (
    <div className="space-y-2.5 mb-3 sm:mb-4 w-full max-w-full min-w-0">
      <p className={`text-xs sm:text-[13px] font-medium ${theme === 'dark' ? 'text-slate-400' : 'text-slate-600'}`}>
        Selecciona una o más respuestas válidas y presiona &quot;Comprobar Selección&quot;:
      </p>
      <div className="space-y-2 sm:space-y-2.5 w-full max-w-full min-w-0">
        {safeOptions.map((option, idx) => {
          const isSelected = selectedMultiIndices.includes(idx);
          const isCorrect = safeCorrectIndices.includes(idx);

          let optionStyles = theme === 'light'
            ? 'bg-white hover:bg-[#fff8f8] border-[#ddd0ca] hover:border-[#be123c]/50 text-[#181215] shadow-[inset_0_1px_0_#ffffff,0_2px_0_rgba(24,18,21,0.05),0_6px_14px_-6px_rgba(24,18,21,0.10)] hover:-translate-y-0.5'
            : theme === 'kitty'
            ? 'bg-white hover:bg-pink-50/70 border-pink-200 hover:border-pink-400 text-pink-950 shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_2px_0_rgba(236,72,153,0.08),0_6px_14px_-6px_rgba(236,72,153,0.12)] hover:-translate-y-0.5'
            : 'border-[rgba(255,228,234,0.16)] bg-[#1f171e] hover:bg-[#2a1e28] hover:border-[#fb7185]/55 text-[#f6f2f4] shadow-[inset_0_1px_0_rgba(255,255,255,0.11),0_2px_0_rgba(0,0,0,0.45),0_8px_20px_-6px_rgba(0,0,0,0.55)] hover:-translate-y-0.5';

          if (isSelected && !isAnswered) {
            optionStyles = theme === 'light'
              ? 'border-[#be123c] bg-rose-50/60 text-[#181215] ring-1 ring-[#be123c]/30 shadow-sm'
              : theme === 'kitty'
              ? 'border-pink-500 bg-pink-50/90 text-pink-950 ring-1 ring-pink-400/50 shadow-sm'
              : 'border-[#fb7185]/70 bg-[#2d1c26] text-[#f6f2f4] ring-1 ring-[#e11d48]/35 shadow-[inset_0_1px_0_rgba(255,255,255,0.14),0_6px_18px_-4px_rgba(0,0,0,0.5)]';
          }
          if (isAnswered) {
            if (isCorrect && isSelected) {
              optionStyles = theme === 'dark'
                ? 'border-emerald-500/60 bg-emerald-500/10 text-emerald-200 ring-1 ring-emerald-500/30 animate-cardCorrect'
                : 'border-emerald-500 bg-emerald-50 text-emerald-950 ring-1 ring-emerald-500/30 animate-cardCorrect shadow-sm';
            } else if (!isCorrect && isSelected) {
              optionStyles = theme === 'dark'
                ? 'border-rose-500/60 bg-rose-500/10 text-rose-200 ring-1 ring-rose-500/30 animate-cardError'
                : 'border-rose-500 bg-rose-50 text-rose-950 ring-1 ring-rose-500/30 animate-cardError shadow-sm';
            } else if (isCorrect && !isSelected) {
              optionStyles = theme === 'dark'
                ? 'border-amber-500/50 bg-amber-500/10 text-amber-200 ring-1 ring-amber-500/30'
                : 'border-amber-500 bg-amber-50 text-amber-950 ring-1 ring-amber-500/30';
            } else {
              optionStyles = theme === 'light'
                ? 'border-[#eae3df]/70 bg-[#f6f1ef]/60 text-[#64595e]/60 opacity-45'
                : theme === 'kitty'
                ? 'border-pink-100 bg-pink-50/30 text-pink-300 opacity-45'
                : 'border-white/[0.05] bg-white/[0.02] text-[#a89ca4]/60 opacity-40';
            }
          }

          return (
            <button
              key={idx}
              type="button"
              disabled={isAnswered}
              style={{ animationDelay: `${idx * 30}ms` }}
              onClick={() => onToggleIndex(idx)}
              className={`animate-stagger-item active-press w-full text-left p-3 sm:p-3.5 rounded-2xl border min-w-0 overflow-hidden transition-[transform,background-color,border-color,box-shadow,opacity] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] flex items-center justify-between cursor-pointer ${optionStyles}`}
            >
              <div className="flex items-center gap-2.5 sm:gap-3 flex-1 min-w-0">
                <div className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                  isSelected
                    ? (theme === 'dark' ? 'bg-[#e11d48] border-[#e11d48] text-white font-bold shadow-sm' : theme === 'kitty' ? 'bg-pink-500 border-pink-500 text-white font-bold' : 'bg-[#be123c] border-[#be123c] text-white font-bold')
                    : (theme === 'dark' ? 'border-[#fb7185]/40 bg-[#e11d48]/12' : theme === 'kitty' ? 'border-pink-300 bg-pink-50/50' : 'border-rose-300 bg-rose-50/70')
                }`}>
                  {isSelected && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                </div>
                <span className="text-[13px] sm:text-sm font-medium leading-snug flex-1 min-w-0 break-words">
                  <FormattedText text={option} inlineOnly={true} />
                </span>
              </div>

              {isAnswered && isCorrect && isSelected && (
                <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
              )}
              {isAnswered && !isCorrect && isSelected && (
                <XCircle className="w-4 h-4 text-rose-500 shrink-0" />
              )}
            </button>
          );
        })}
      </div>

      {!isAnswered && (
        <button
          type="button"
          disabled={selectedMultiIndices.length === 0}
          onClick={onCheckSelection}
          className={`active-press w-full py-2.5 sm:py-3 rounded-full font-semibold text-xs sm:text-sm transition-[transform,background-color,opacity] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] cursor-pointer tabular-nums disabled:opacity-40 ${
            theme === 'dark'
              ? 'bg-[#f6f2f4] hover:bg-white text-[#150f15] shadow-[inset_0_1px_0_rgba(255,255,255,0.65),0_4px_14px_rgba(0,0,0,0.35)]'
              : theme === 'kitty'
              ? 'bg-pink-500 hover:bg-pink-600 text-white shadow-[0_4px_14px_rgba(236,72,153,0.25)]'
              : 'bg-[#181215] hover:bg-[#2b2026] text-white shadow-sm'
          }`}
        >
          Comprobar Selección ({selectedMultiIndices.length} seleccionada{selectedMultiIndices.length !== 1 ? 's' : ''})
        </button>
      )}
    </div>
  );
};
