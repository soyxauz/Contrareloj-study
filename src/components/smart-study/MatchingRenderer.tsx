import React from 'react';
import { Check, X } from 'lucide-react';
import { FormattedText } from '../FormattedText';
import { maskTermInDefinition } from '../flashcards/flashcardSanitizer';
import { useTheme } from '../../services/themeService';

export interface MatchingPairItem {
  term: string;
  definition: string;
}

export interface MatchingRendererProps {
  matchingPairs: MatchingPairItem[];
  shuffledDefinitions: string[];
  matchingPairsMap: Record<string, string>;
  matchingChecked: boolean;
  activeMatchingTerm: string | null;
  correctMatchingFormula: string;
  isAnswered: boolean;
  onTermClick: (term: string) => void;
  onDefClick: (def: string) => void;
  onCheckMatching: () => void;
}

export const MatchingRenderer: React.FC<MatchingRendererProps> = ({
  matchingPairs,
  shuffledDefinitions,
  matchingPairsMap,
  matchingChecked,
  activeMatchingTerm,
  correctMatchingFormula,
  isAnswered,
  onTermClick,
  onDefClick,
  onCheckMatching,
}) => {
  const { theme } = useTheme();

  return (
    <div className="space-y-3 mb-3 sm:mb-4 w-full max-w-full min-w-0">
      <div className="flex items-center justify-between flex-wrap gap-2 w-full max-w-full min-w-0">
        <p className={`text-xs font-medium ${
          theme === 'kitty' ? 'text-pink-900' : theme === 'light' ? 'text-slate-600' : 'text-slate-300'
        }`}>
          Haz clic en un concepto numerado de la izquierda y luego en su definición correspondiente a la derecha:
        </p>
        {matchingChecked && (
          <span className={`text-xs font-semibold px-3 py-1 rounded-full border ${
            theme === 'kitty'
              ? 'bg-pink-100 text-pink-700 border-pink-300'
              : theme === 'light'
              ? 'bg-[#f3ece8] text-[#181215] border-[#eae3df]'
              : 'text-[#f6f2f4] bg-white/[0.06] border-white/[0.10]'
          }`}>
            Solución: {correctMatchingFormula}
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 w-full max-w-full min-w-0">
        {/* Left Column: Terms */}
        <div className="space-y-2 w-full max-w-full min-w-0">
          <div className="flex items-center justify-between px-1">
            <span className={`text-xs font-semibold uppercase tracking-wider block ${
              theme === 'kitty' ? 'text-pink-700' : theme === 'light' ? 'text-[#64595e]' : 'text-[#a89ca4]'
            }`}>
              Conceptos ({matchingPairs.length})
            </span>
            <span className={`text-[11px] ${
              theme === 'kitty' ? 'text-pink-600/80' : theme === 'light' ? 'text-slate-500' : 'text-slate-400'
            }`}>
              Paso 1: Selecciona concepto
            </span>
          </div>
          {matchingPairs.map((pair, leftIdx) => {
            const leftNum = leftIdx + 1;
            const isPaired = Boolean(matchingPairsMap[pair.term]);
            const isActive = activeMatchingTerm === pair.term;
            const pairedDef = matchingPairsMap[pair.term];
            const pairedRightIdx = shuffledDefinitions.findIndex(d => d === pairedDef);
            const pairedRightNum = pairedRightIdx >= 0 ? pairedRightIdx + 1 : null;

            const correctRightIdx = shuffledDefinitions.findIndex(d => d === pair.definition);
            const correctRightNum = correctRightIdx >= 0 ? correctRightIdx + 1 : null;
            const isMatchCorrect = matchingChecked && isPaired && matchingPairsMap[pair.term] === pair.definition;

            let borderStyles = '';
            if (theme === 'kitty') {
              borderStyles = 'border-pink-200 bg-white hover:border-pink-300 hover:bg-pink-50/40 text-pink-950 shadow-xs';
              if (isActive) borderStyles = 'border-2 border-pink-500 bg-pink-100/70 ring-2 ring-pink-300 shadow-md text-pink-950';
              if (isPaired && !matchingChecked) borderStyles = 'border-2 border-pink-300 bg-pink-50/80 text-pink-950 shadow-xs';
              if (matchingChecked) {
                borderStyles = isMatchCorrect
                  ? 'border-2 border-emerald-400 bg-emerald-50 text-emerald-950 shadow-xs animate-cardCorrect'
                  : 'border-2 border-rose-400 bg-rose-50 text-rose-950 shadow-xs animate-cardError';
              }
            } else if (theme === 'light') {
              borderStyles = 'border-[#ddd0ca] bg-white hover:border-[#be123c]/50 hover:bg-[#fff8f8] text-[#181215] shadow-[inset_0_1px_0_#ffffff,0_2px_0_rgba(24,18,21,0.05)]';
              if (isActive) borderStyles = 'border-[#be123c] bg-rose-50/60 ring-1 ring-[#be123c]/30 shadow-sm text-[#181215]';
              if (isPaired && !matchingChecked) borderStyles = 'border-[#be123c]/45 bg-rose-50/45 text-[#181215] shadow-xs';
              if (matchingChecked) {
                borderStyles = isMatchCorrect
                  ? 'border-2 border-emerald-400 bg-emerald-50 text-emerald-950 shadow-xs animate-cardCorrect'
                  : 'border-2 border-rose-400 bg-rose-50 text-rose-950 shadow-xs animate-cardError';
              }
            } else {
              borderStyles = 'border-[rgba(255,228,234,0.16)] bg-[#1f171e] hover:border-[#fb7185]/55 hover:bg-[#2a1e28] text-[#f6f2f4] shadow-[inset_0_1px_0_rgba(255,255,255,0.11),0_2px_0_rgba(0,0,0,0.45)]';
              if (isActive) borderStyles = 'border-[#fb7185]/70 bg-[#2d1c26] ring-1 ring-[#e11d48]/35 shadow-md text-[#f6f2f4]';
              if (isPaired && !matchingChecked) borderStyles = 'border-[#e11d48]/45 bg-[#271822] text-[#f6f2f4]';
              if (matchingChecked) {
                borderStyles = isMatchCorrect
                  ? 'border-emerald-500 bg-emerald-950/30 text-emerald-200 animate-cardCorrect'
                  : 'border-rose-500 bg-rose-950/30 text-rose-200 animate-cardError';
              }
            }

            return (
              <button
                key={leftIdx}
                type="button"
                disabled={isAnswered}
                onClick={() => onTermClick(pair.term)}
                className={`w-full text-left p-3.5 rounded-2xl border transition-[transform,colors,box-shadow] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.985] flex items-center justify-between gap-3 cursor-pointer ${borderStyles}`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className={`w-7 h-7 rounded-full font-bold text-xs tabular-nums flex items-center justify-center shrink-0 border ${
                    theme === 'kitty'
                      ? 'bg-pink-100/80 text-pink-700 border-pink-200'
                      : theme === 'light'
                      ? 'bg-rose-50 text-[#be123c] border-rose-200/90'
                      : 'bg-[#e11d48]/18 border-[#fb7185]/35 text-[#fda4af]'
                  }`}>
                    {leftNum}
                  </span>
                  <span className={`font-semibold text-[14px] truncate sm:text-wrap leading-snug ${
                    theme === 'kitty' ? 'text-pink-950' : theme === 'light' ? 'text-[#181215]' : 'text-[#f6f2f4]'
                  }`}>
                    <FormattedText text={pair.term} inlineOnly={true} />
                  </span>
                </div>

                <div className="shrink-0 flex items-center gap-1.5">
                  {!matchingChecked && isPaired && pairedRightNum && (
                    <span className={`text-[11px] font-medium px-2.5 py-0.5 rounded-full border tabular-nums ${
                      theme === 'kitty'
                        ? 'bg-pink-100 text-pink-800 border-pink-300'
                        : theme === 'light'
                        ? 'bg-[#f3ece8] text-[#181215] border-[#eae3df]'
                        : 'bg-white/[0.08] text-[#f6f2f4] border-white/[0.12]'
                    }`}>
                      Unido con [{pairedRightNum}]
                    </span>
                  )}

                  {matchingChecked && (
                    isMatchCorrect ? (
                      <span className={`text-[11px] font-extrabold px-2.5 py-1 rounded-full border flex items-center gap-1 shadow-xs ${
                        theme === 'dark'
                          ? 'bg-emerald-500/30 text-emerald-300 border-emerald-400/40'
                          : 'bg-emerald-100 text-emerald-800 border-emerald-300'
                      }`}>
                        <Check className="w-3.5 h-3.5 stroke-[3]" />
                        {leftNum}:{correctRightNum} (Correcto)
                      </span>
                    ) : (
                      <span className={`text-[10px] font-bold px-2.5 py-1 rounded-full border flex items-center gap-1 shadow-xs ${
                        theme === 'dark'
                          ? 'bg-rose-500/30 text-rose-300 border-rose-400/40'
                          : 'bg-rose-100 text-rose-800 border-rose-300'
                      }`}>
                        <X className="w-3.5 h-3.5 stroke-[3]" />
                        Tu: {pairedRightNum ? `${leftNum}:${pairedRightNum}` : 'Sin unión'} • Iba con {leftNum}:{correctRightNum}
                      </span>
                    )
                  )}
                </div>
              </button>
            );
          })}
        </div>

        {/* Right Column: Definitions */}
        <div className="space-y-3 w-full max-w-full min-w-0">
          <div className="flex items-center justify-between px-1">
            <span className={`text-xs font-semibold uppercase tracking-wider block ${
              theme === 'kitty' ? 'text-pink-700' : theme === 'light' ? 'text-[#64595e]' : 'text-[#a89ca4]'
            }`}>
              Definiciones / Roles ({shuffledDefinitions.length})
            </span>
            <span className={`text-[11px] ${
              theme === 'kitty' ? 'text-pink-600/80' : theme === 'light' ? 'text-slate-500' : 'text-slate-400'
            }`}>
              Paso 2: Empareja con definición
            </span>
          </div>
          {shuffledDefinitions.map((def, rightIdx) => {
            const rightNum = rightIdx + 1;
            const pairedTerm = Object.keys(matchingPairsMap).find(t => matchingPairsMap[t] === def);
            const pairedLeftIdx = pairedTerm
              ? matchingPairs.findIndex(p => p.term === pairedTerm) ?? -1
              : -1;
            const pairedLeftNum = pairedLeftIdx >= 0 ? pairedLeftIdx + 1 : null;

            const correctPair = matchingPairs.find(p => p.definition === def);
            const correctLeftIdx = correctPair
              ? matchingPairs.findIndex(p => p.term === correctPair.term) ?? -1
              : -1;
            const correctLeftNum = correctLeftIdx >= 0 ? correctLeftIdx + 1 : null;

            const isMatchCorrect = matchingChecked && pairedTerm && correctPair?.term === pairedTerm;
            const displayDef = correctPair ? maskTermInDefinition(correctPair.term, def) : def;

            let borderStyles = '';
            if (theme === 'kitty') {
              borderStyles = 'border-pink-200 bg-white hover:border-pink-300 hover:bg-pink-50/40 text-pink-950 shadow-xs';
              if (pairedTerm && !matchingChecked) borderStyles = 'border-2 border-pink-300 bg-pink-50/80 text-pink-950 shadow-xs';
              if (matchingChecked) {
                borderStyles = isMatchCorrect
                  ? 'border-2 border-emerald-400 bg-emerald-50 text-emerald-950 shadow-xs animate-cardCorrect'
                  : 'border-2 border-rose-400 bg-rose-50 text-rose-950 shadow-xs animate-cardError';
              }
            } else if (theme === 'light') {
              borderStyles = 'border-[#ddd0ca] bg-white hover:border-[#be123c]/50 hover:bg-[#fff8f8] text-[#181215] shadow-[inset_0_1px_0_#ffffff,0_2px_0_rgba(24,18,21,0.05)]';
              if (pairedTerm && !matchingChecked) borderStyles = 'border-[#be123c]/45 bg-rose-50/45 text-[#181215] shadow-xs';
              if (matchingChecked) {
                borderStyles = isMatchCorrect
                  ? 'border-2 border-emerald-400 bg-emerald-50 text-emerald-950 shadow-xs animate-cardCorrect'
                  : 'border-2 border-rose-400 bg-rose-50 text-rose-950 shadow-xs animate-cardError';
              }
            } else {
              borderStyles = 'border-[rgba(255,228,234,0.16)] bg-[#1f171e] hover:border-[#fb7185]/55 hover:bg-[#2a1e28] text-[#f6f2f4] shadow-[inset_0_1px_0_rgba(255,255,255,0.11),0_2px_0_rgba(0,0,0,0.45)]';
              if (pairedTerm && !matchingChecked) borderStyles = 'border-[#e11d48]/45 bg-[#271822] text-[#f6f2f4]';
              if (matchingChecked) {
                borderStyles = isMatchCorrect
                  ? 'border-emerald-500 bg-emerald-950/30 text-emerald-200 animate-cardCorrect'
                  : 'border-rose-500 bg-rose-950/30 text-rose-200 animate-cardError';
              }
            }

            return (
              <button
                key={rightIdx}
                type="button"
                disabled={isAnswered}
                onClick={() => onDefClick(def)}
                className={`w-full text-left p-3.5 rounded-2xl border transition-[transform,colors,box-shadow] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.985] flex items-start justify-between gap-3 cursor-pointer ${borderStyles}`}
              >
                <div className="flex items-start gap-3 min-w-0">
                  <span className={`w-7 h-7 rounded-full font-bold text-xs tabular-nums flex items-center justify-center shrink-0 mt-0.5 border ${
                    theme === 'kitty'
                      ? 'bg-pink-100/80 text-pink-700 border-pink-200'
                      : theme === 'light'
                      ? 'bg-rose-50 text-[#be123c] border-rose-200/90'
                      : 'bg-[#e11d48]/18 border-[#fb7185]/35 text-[#fda4af]'
                  }`}>
                    {rightNum}
                  </span>
                  <span className={`text-[13px] sm:text-sm leading-relaxed ${
                    theme === 'kitty' ? 'text-pink-950 font-medium' : theme === 'light' ? 'text-[#181215]/85' : 'text-[#f6f2f4]/90'
                  }`}>
                    <FormattedText text={displayDef} inlineOnly={true} />
                  </span>
                </div>

                <div className="shrink-0 flex items-center gap-1.5">
                  {!matchingChecked && pairedLeftNum && (
                    <span className={`text-[10px] font-medium px-2 py-0.5 rounded-full border shrink-0 tabular-nums ${
                      theme === 'kitty'
                        ? 'bg-pink-100 text-pink-800 border-pink-300'
                        : theme === 'light'
                        ? 'bg-[#f3ece8] text-[#181215] border-[#eae3df]'
                        : 'bg-white/[0.08] text-[#f6f2f4] border-white/[0.12]'
                    }`}>
                      Unido a [{pairedLeftNum}]
                    </span>
                  )}

                  {matchingChecked && (
                    isMatchCorrect ? (
                      <span className={`text-[10px] font-extrabold px-2.5 py-1 rounded-full border shrink-0 flex items-center gap-1 shadow-xs ${
                        theme === 'dark'
                          ? 'bg-emerald-500/30 text-emerald-300 border-emerald-400/40'
                          : 'bg-emerald-100 text-emerald-800 border-emerald-300'
                      }`}>
                        <Check className="w-3.5 h-3.5 stroke-[3]" />
                        {pairedLeftNum}:{rightNum}
                      </span>
                    ) : (
                      <span className={`text-[10px] font-bold px-2.5 py-1 rounded-full border shrink-0 flex items-center gap-1 shadow-xs ${
                        theme === 'dark'
                          ? 'bg-rose-500/30 text-rose-300 border-rose-400/40'
                          : 'bg-rose-100 text-rose-800 border-rose-300'
                      }`}>
                        Iba con [{correctLeftNum}]
                      </span>
                    )
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {!isAnswered && (
        <button
          type="button"
          disabled={Object.keys(matchingPairsMap).length < (matchingPairs.length || 4)}
          onClick={onCheckMatching}
          className={`w-full py-2.5 sm:py-3 rounded-full disabled:opacity-40 font-semibold text-xs sm:text-sm transition-[transform,background-color,opacity] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.985] cursor-pointer tabular-nums ${
            theme === 'kitty'
              ? 'bg-pink-500 hover:bg-pink-600 text-white shadow-[0_4px_14px_rgba(236,72,153,0.25)]'
              : theme === 'light'
              ? 'bg-[#181215] hover:bg-[#2b2026] text-white shadow-sm'
              : 'bg-[#f6f2f4] hover:bg-white text-[#150f15] shadow-[inset_0_1px_0_rgba(255,255,255,0.65),0_4px_14px_rgba(0,0,0,0.35)]'
          }`}
        >
          Comprobar Emparejamientos ({Object.keys(matchingPairsMap).length}/{matchingPairs.length || 4})
        </button>
      )}
    </div>
  );
};
