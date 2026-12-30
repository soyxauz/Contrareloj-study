import React, { useState } from 'react';
import { ChevronDown, Loader2, Plus, Sparkles } from 'lucide-react';
import { generateFollowUpLearningQuestions, type FollowUpQA } from '../../services/aiService';
import { useTheme } from '../../services/themeService';
import type { Question } from '../../types';
import { FormattedText } from '../FormattedText';

const MAX_FOLLOWUP_CACHE = 60;
const followUpCache = new Map<string, FollowUpQA[]>();

function cacheFollowUps(questionId: string, items: FollowUpQA[]) {
  if (followUpCache.size >= MAX_FOLLOWUP_CACHE) {
    const oldestKey = followUpCache.keys().next().value;
    if (oldestKey) followUpCache.delete(oldestKey);
  }
  followUpCache.set(questionId, items);
}

export interface LearnMoreAccordionProps {
  question: Question;
  sourceContext?: string;
  kitTitle?: string;
  kitCategory?: string;
}

export const LearnMoreAccordion: React.FC<LearnMoreAccordionProps> = (props) => {
  const { question, kitTitle } = props;
  const cacheKey = JSON.stringify([kitTitle, question.id, question.question]);
  return <FollowUpPanel {...props} key={cacheKey} cacheKey={cacheKey} />;
};

const FollowUpPanel: React.FC<LearnMoreAccordionProps & { cacheKey: string }> = ({
  cacheKey,
  question,
  sourceContext,
  kitTitle,
  kitCategory,
}) => {
  const { theme } = useTheme();
  const [isOpen, setIsOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [items, setItems] = useState<FollowUpQA[]>(() => followUpCache.get(cacheKey) || []);
  const [expandedIdx, setExpandedIdx] = useState<number | null>(0);

  const handleToggle = async () => {
    if (isOpen) {
      setIsOpen(false);
      return;
    }
    setIsOpen(true);
    if (items.length > 0 || isLoading) return;

    const cached = followUpCache.get(cacheKey);
    if (cached && cached.length > 0) {
      setItems(cached);
      return;
    }

    setIsLoading(true);
    try {
      const result = await generateFollowUpLearningQuestions({
        question,
        sourceContext,
        kitTitle,
        kitCategory,
      });
      cacheFollowUps(cacheKey, result);
      setItems(result);
      setExpandedIdx(0);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="pt-1">
      <button
        type="button"
        onClick={handleToggle}
        aria-expanded={isOpen}
        className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold border transition-[transform,background-color,border-color,color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] cursor-pointer ${
          theme === 'kitty'
            ? 'bg-pink-50/90 hover:bg-pink-100 border-pink-200 text-pink-800'
            : theme === 'light'
            ? 'bg-slate-100/80 hover:bg-slate-200/70 border-slate-200 text-slate-800'
            : 'bg-white/[0.04] hover:bg-white/[0.08] border-white/10 text-rose-200'
        }`}
      >
        {isLoading ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
        ) : (
          <Plus
            className={`w-3.5 h-3.5 shrink-0 transition-transform duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] ${
              isOpen ? 'rotate-45' : 'rotate-0'
            }`}
          />
        )}
        <span>{isLoading ? 'Preparando profundización...' : 'Profundizar más'}</span>
      </button>

      {isOpen && (
        <div
          className={`mt-2.5 rounded-2xl border p-3.5 sm:p-4 space-y-2 animate-fadeIn ${
            theme === 'kitty'
              ? 'bg-white/95 border-pink-200/80 shadow-xs'
              : theme === 'light'
              ? 'bg-white border-slate-200 shadow-xs'
              : 'bg-[#17050c]/85 border-[#881337]/40 glass-specular'
          }`}
        >
          <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider pb-1">
            <Sparkles
              className={`w-3.5 h-3.5 ${
                theme === 'kitty'
                  ? 'text-pink-500'
                  : theme === 'light'
                  ? 'text-indigo-500'
                  : 'text-rose-400'
              }`}
            />
            <span
              className={
                theme === 'kitty'
                  ? 'text-pink-800'
                  : theme === 'light'
                  ? 'text-slate-700'
                  : 'text-rose-200'
              }
            >
              Preguntas de Profundización Socrática
            </span>
          </div>

          {isLoading ? (
            <div className="space-y-2 py-2">
              {[0, 1, 2].map(row => (
                <div
                  key={row}
                  className={`h-10 rounded-xl animate-pulse ${
                    theme === 'dark' ? 'bg-white/[0.05]' : 'bg-slate-100'
                  }`}
                />
              ))}
            </div>
          ) : items.length === 0 ? (
            <p className="text-xs text-slate-400 py-1">
              No se generaron ampliaciones adicionales para esta pregunta.
            </p>
          ) : (
            <div className="space-y-1.5">
              {items.map((item, idx) => {
                const expanded = expandedIdx === idx;
                return (
                  <div
                    key={idx}
                    style={{ animationDelay: `${idx * 35}ms` }}
                    className={`rounded-xl border overflow-hidden transition-[border-color,background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] animate-fadeIn ${
                      theme === 'kitty'
                        ? expanded
                          ? 'bg-pink-50/60 border-pink-300'
                          : 'bg-pink-50/20 border-pink-200/70'
                        : theme === 'light'
                        ? expanded
                          ? 'bg-indigo-50/40 border-indigo-200'
                          : 'bg-slate-50/70 border-slate-200'
                        : expanded
                        ? 'bg-white/[0.04] border-rose-500/35'
                        : 'bg-white/[0.015] border-white/[0.07]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setExpandedIdx(expanded ? null : idx)}
                      className="w-full flex items-center justify-between gap-2.5 px-3 py-2.5 text-left cursor-pointer"
                    >
                      <span
                        className={`text-xs sm:text-[13px] font-semibold leading-snug ${
                          theme === 'kitty'
                            ? 'text-pink-950'
                            : theme === 'light'
                            ? 'text-slate-900'
                            : 'text-slate-100'
                        }`}
                      >
                        <FormattedText text={item.question} inlineOnly={true} />
                      </span>
                      <ChevronDown
                        className={`w-4 h-4 shrink-0 transition-transform duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] ${
                          expanded ? 'rotate-180' : 'rotate-0'
                        } ${theme === 'dark' ? 'text-slate-400' : 'text-slate-500'}`}
                      />
                    </button>

                    {expanded && (
                      <div
                        className={`px-3 pb-3 pt-1 text-xs sm:text-[13px] leading-relaxed border-t space-y-2 ${
                          theme === 'kitty'
                            ? 'border-pink-200/70 text-pink-900'
                            : theme === 'light'
                            ? 'border-slate-200/80 text-slate-700'
                            : 'border-white/[0.06] text-slate-300'
                        }`}
                      >
                        <FormattedText text={item.answer} />
                        {item.keyTakeaway && (
                          <div className="pt-0.5">
                            <span
                              className={`inline-block text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                                theme === 'kitty'
                                  ? 'bg-pink-100 border-pink-300 text-pink-800'
                                  : theme === 'light'
                                  ? 'bg-indigo-100/80 border-indigo-200 text-indigo-800'
                                  : 'bg-[#881337]/35 border-[#be123c]/40 text-rose-200'
                              }`}
                            >
                              {item.keyTakeaway}
                            </span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
