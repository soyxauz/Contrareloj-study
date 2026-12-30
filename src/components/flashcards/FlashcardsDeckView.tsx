import React, { useState, useEffect, useCallback, useMemo } from 'react';
import type { Flashcard } from '../../types';
import {
  ChevronLeft,
  ChevronRight,
  Shuffle,
  CheckCircle2,
} from 'lucide-react';
import { gameAudio } from './games/gameAudio';
import { cleanConceptDefinition, cleanConceptTerm } from './flashcardSanitizer';
import { FormattedText } from '../FormattedText';
import { useTheme } from '../../services/themeService';
import { SegmentedControl } from '../ui/SegmentedControl';

interface FlashcardsDeckViewProps {
  cards: Flashcard[];
  onUpdateMastery: (cardId: string, mastery: 'to-learn' | 'known' | 'mastered') => void;
}

const getCardTerm = (c: Flashcard): string => cleanConceptTerm(c.term || (c as any).frontText || '');
const getCardDef = (c: Flashcard): string => cleanConceptDefinition(c.definition || (c as any).backText || '');

export const FlashcardsDeckView: React.FC<FlashcardsDeckViewProps> = ({
  cards,
  onUpdateMastery,
}) => {
  const { theme } = useTheme();
  const [deck, setDeck] = useState<Flashcard[]>(cards);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [isFlipped, setIsFlipped] = useState(false);
  const autoAdvanceTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (autoAdvanceTimerRef.current) {
        clearTimeout(autoAdvanceTimerRef.current);
        autoAdvanceTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    setDeck(prevDeck => {
      if (prevDeck.length === 0) return cards;
      const incomingById = new Map(cards.map(c => [c.id, c]));
      const updatedExisting: Flashcard[] = [];
      const seenIds = new Set<string>();
      for (const item of prevDeck) {
        const match = incomingById.get(item.id);
        if (match) {
          updatedExisting.push(match);
          seenIds.add(item.id);
        }
      }
      for (const c of cards) {
        if (!seenIds.has(c.id)) {
          updatedExisting.push(c);
        }
      }
      return updatedExisting;
    });
    setCurrentIdx(prev => (cards.length === 0 ? 0 : Math.min(prev, cards.length - 1)));
  }, [cards]);

  const currentCard = deck[currentIdx] || null;
  const currentTerm = useMemo(
    () => (currentCard ? getCardTerm(currentCard) : ''),
    [currentCard]
  );
  const currentDef = useMemo(
    () => (currentCard ? getCardDef(currentCard) : ''),
    [currentCard]
  );
  const renderedTerm = useMemo(
    () => <FormattedText text={currentTerm} inlineOnly />,
    [currentTerm]
  );
  const renderedDef = useMemo(
    () => <FormattedText text={currentDef} inlineOnly />,
    [currentDef]
  );

  const handleFlip = useCallback(() => {
    setIsFlipped(prev => !prev);
    gameAudio.playTap();
  }, []);

  const handlePrev = useCallback(() => {
    if (autoAdvanceTimerRef.current) {
      clearTimeout(autoAdvanceTimerRef.current);
      autoAdvanceTimerRef.current = null;
    }
    if (currentIdx > 0) {
      gameAudio.playTap();
      setIsFlipped(false);
      setCurrentIdx(prev => prev - 1);
    }
  }, [currentIdx]);

  const handleNext = useCallback(() => {
    if (autoAdvanceTimerRef.current) {
      clearTimeout(autoAdvanceTimerRef.current);
      autoAdvanceTimerRef.current = null;
    }
    if (currentIdx < deck.length - 1) {
      gameAudio.playTap();
      setIsFlipped(false);
      setCurrentIdx(prev => prev + 1);
    }
  }, [currentIdx, deck.length]);

  const handleShuffle = () => {
    if (autoAdvanceTimerRef.current) {
      clearTimeout(autoAdvanceTimerRef.current);
      autoAdvanceTimerRef.current = null;
    }
    gameAudio.playTap();
    const shuffled = [...deck].sort(() => Math.random() - 0.5);
    setDeck(shuffled);
    setCurrentIdx(0);
    setIsFlipped(false);
  };

  const handleSetMastery = (level: 'to-learn' | 'known' | 'mastered') => {
    if (!currentCard) return;
    if (level === 'mastered') gameAudio.playSuccess();
    else gameAudio.playTap();

    onUpdateMastery(currentCard.id, level);

    // Auto advance to next card after brief moment
    if (autoAdvanceTimerRef.current) {
      clearTimeout(autoAdvanceTimerRef.current);
      autoAdvanceTimerRef.current = null;
    }
    if (currentIdx < deck.length - 1) {
      autoAdvanceTimerRef.current = setTimeout(() => {
        autoAdvanceTimerRef.current = null;
        handleNext();
      }, 250);
    }
  };

  // Keyboard navigation
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

      if (e.code === 'Space') {
        e.preventDefault();
        handleFlip();
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        handleNext();
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        handlePrev();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleFlip, handleNext, handlePrev]);

  if (deck.length === 0) {
    return (
      <div className="text-center py-16 text-slate-400">
        No hay tarjetas disponibles en este mazo.
      </div>
    );
  }

  const masteredCount = deck.filter(c => c.mastery === 'mastered').length;

  return (
    <div className={`w-full max-w-3xl mx-auto py-1 sm:py-2 px-2 sm:px-4 flex-1 flex flex-col items-center justify-center animate-fadeIn ${
      theme === 'kitty' ? 'text-pink-950' : theme === 'light' ? 'text-slate-900' : 'text-slate-100'
    }`}>
      {/* Top Stats & Progress Bar */}
      <div className={`w-full max-w-2xl flex items-center justify-between mb-2 text-xs font-medium tabular-nums ${
        theme === 'kitty' ? 'text-pink-800' : theme === 'light' ? 'text-[#64595e]' : 'text-[#a89ca4]'
      }`}>
        <div>
          Tarjeta <strong className={`text-sm font-semibold ${
            theme === 'kitty' ? 'text-pink-950' : theme === 'light' ? 'text-[#181215]' : 'text-[#f6f2f4]'
          }`}>{currentIdx + 1}</strong> de {deck.length}
        </div>

        <div className="flex items-center gap-3">
          <span className="flex items-center gap-1 text-emerald-500 font-semibold">
            <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={1.5} />
            <span>{masteredCount} dominadas</span>
          </span>
          <button
            type="button"
            onClick={handleShuffle}
            title="Rebarajar tarjetas"
            aria-label="Rebarajar tarjetas"
            className={`w-7 h-7 rounded-full border flex items-center justify-center transition-[background-color,border-color,color,transform] duration-[150ms] ease-[cubic-bezier(0.23,1,0.32,1)] cursor-pointer active:scale-95 ${
              theme === 'kitty'
                ? 'bg-white hover:bg-pink-50 border-pink-200 text-pink-700'
                : theme === 'light'
                ? 'bg-white hover:bg-[#f3ece8] border-[#eae3df] text-[#64595e] hover:text-[#181215]'
                : 'bg-white/[0.06] hover:bg-white/[0.11] border-white/[0.10] text-[#a89ca4] hover:text-[#f6f2f4]'
            }`}
          >
            <Shuffle className="w-3.5 h-3.5" strokeWidth={1.5} />
          </button>
        </div>
      </div>

      {/* Progress Line sólida (GPU scaleX, cero degradado) */}
      <div className={`w-full max-w-2xl h-1.5 rounded-full overflow-hidden mb-4 ${
        theme === 'kitty' ? 'bg-pink-200/70' : theme === 'light' ? 'bg-[#181215]/[0.08]' : 'bg-white/[0.10]'
      }`}>
        <div
          className={`h-full w-full origin-left rounded-full transition-transform duration-[220ms] ease-[cubic-bezier(0.23,1,0.32,1)] ${
            theme === 'kitty'
              ? 'bg-pink-500'
              : theme === 'light'
              ? 'bg-[#be123c]'
              : 'bg-[#e11d48]'
          }`}
          style={{ transform: `scaleX(${(currentIdx + 1) / deck.length})` }}
        />
      </div>

      {/* ── MAZO APILADO SUTIL + PERSPECTIVA 3D APPLE EDITORIAL GLASS ── */}
      <div className="relative w-full max-w-2xl pb-3">
        {deck.length > 2 && (
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute inset-x-6 top-3 -bottom-1 rounded-3xl border z-0 opacity-45 ${
              theme === 'kitty'
                ? 'bg-pink-50 border-pink-200'
                : theme === 'light'
                ? 'bg-[#f6f1ef] border-[#eae3df]'
                : 'bg-[#140e13] border-white/[0.07]'
            }`}
          />
        )}
        {deck.length > 1 && (
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute inset-x-3 top-1.5 bottom-1 rounded-3xl border z-0 opacity-75 ${
              theme === 'kitty'
                ? 'bg-pink-50/90 border-pink-200'
                : theme === 'light'
                ? 'bg-[#fbf8f6] border-[#eae3df]'
                : 'bg-[#171016] border-white/[0.09]'
            }`}
          />
        )}

      <div className="relative z-10 perspective-card w-full h-[250px] sm:h-[280px] md:h-[300px] max-h-[46vh]">
        <div
          onClick={handleFlip}
          className={`card-inner ${isFlipped ? 'is-flipped' : ''} cursor-pointer select-none group h-full rounded-3xl relative`}
        >
          {/* CARA FRONTAL (TÉRMINO O CONCEPTO) */}
          <div
            className={`card-face card-front rounded-3xl border p-5 sm:p-8 flex flex-col justify-between select-none ${
              isFlipped ? 'pointer-events-none' : ''
            } ${
              theme === 'kitty'
                ? 'bg-white border-pink-200 text-pink-950'
                : theme === 'light'
                ? 'bg-white border-[#eae3df] text-[#181215]'
                : 'bg-[#1a1219] border-[rgba(255,228,234,0.12)] text-[#f6f2f4]'
            }`}
            style={{
              boxShadow:
                theme === 'kitty'
                  ? '0 10px 28px -8px rgba(236, 72, 153, 0.14), inset 0 1px 0 rgba(255, 255, 255, 0.96)'
                  : theme === 'light'
                  ? '0 10px 24px -8px rgba(24, 18, 21, 0.08), inset 0 1px 0 rgba(255, 255, 255, 0.98)'
                  : '0 12px 30px -8px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.11)',
            }}
          >
            {/* Top hint tag */}
            <div className="flex items-center justify-between gap-2">
              <span className={`text-[11px] font-medium tracking-wide ${
                theme === 'kitty' ? 'text-pink-600' : theme === 'light' ? 'text-[#64595e]' : 'text-[#a89ca4]'
              }`}>
                Concepto
              </span>
              <span className={`text-[10.5px] font-medium px-2.5 py-0.5 rounded-full border ${
                currentCard?.mastery === 'mastered'
                  ? 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30'
                  : currentCard?.mastery === 'known'
                  ? 'bg-amber-500/15 text-amber-500 border-amber-500/30'
                  : theme === 'kitty'
                  ? 'bg-pink-50 text-pink-700 border-pink-200'
                  : theme === 'light'
                  ? 'bg-[#f3ece8] text-[#64595e] border-[#eae3df]'
                  : 'bg-white/[0.06] text-[#a89ca4] border-white/[0.10]'
              }`}>
                {currentCard?.mastery === 'mastered'
                  ? 'Dominada'
                  : currentCard?.mastery === 'known'
                  ? 'En repaso'
                  : 'Por aprender'}
              </span>
            </div>

            {/* Card Main Term */}
            <div className="my-auto text-center py-3 overflow-y-auto max-h-[28vh]">
              <div className={`text-xl sm:text-2xl md:text-3xl font-bold tracking-[-0.02em] leading-snug ${
                theme === 'kitty' ? 'text-pink-950' : theme === 'light' ? 'text-[#181215]' : 'text-[#f6f2f4]'
              }`}>
                {renderedTerm}
              </div>
            </div>

            {/* Subtle flip hint with real keyboard shortcut on desktop */}
            <div className={`flex items-center justify-center gap-1.5 text-[11px] ${
              theme === 'kitty' ? 'text-pink-500/80' : theme === 'light' ? 'text-[#64595e]/75' : 'text-[#a89ca4]/80'
            }`}>
              <span className="sm:hidden">toca para voltear</span>
              <span className="hidden sm:inline-flex items-center gap-1.5">
                <span>clic o</span>
                <kbd className={`px-1.5 py-0.5 rounded-md border text-[10px] font-mono leading-none ${
                  theme === 'kitty'
                    ? 'bg-pink-50 border-pink-200 text-pink-700'
                    : theme === 'light'
                    ? 'bg-[#f3ece8] border-[#eae3df] text-[#181215]'
                    : 'bg-white/[0.06] border-white/[0.12] text-[#f6f2f4]'
                }`}>
                  Espacio
                </kbd>
                <span>para voltear</span>
              </span>
            </div>
          </div>

          {/* CARA TRASERA (DEFINICIÓN) */}
          <div
            className={`card-face card-back rounded-3xl border p-5 sm:p-8 flex flex-col justify-between select-none ${
              !isFlipped ? 'pointer-events-none' : ''
            } ${
              theme === 'kitty'
                ? 'bg-white border-pink-200 text-pink-950'
                : theme === 'light'
                ? 'bg-white border-[#eae3df] text-[#181215]'
                : 'bg-[#1d141c] border-[rgba(255,228,234,0.12)] text-[#f6f2f4]'
            }`}
            style={{
              boxShadow:
                theme === 'kitty'
                  ? '0 10px 28px -8px rgba(236, 72, 153, 0.14), inset 0 1px 0 rgba(255, 255, 255, 0.96)'
                  : theme === 'light'
                  ? '0 10px 24px -8px rgba(24, 18, 21, 0.08), inset 0 1px 0 rgba(255, 255, 255, 0.98)'
                  : '0 12px 30px -8px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.11)',
            }}
          >
            {/* Top hint tag */}
            <div className="flex items-center justify-between gap-2">
              <span className={`text-[11px] font-medium tracking-wide ${
                theme === 'kitty' ? 'text-pink-600' : theme === 'light' ? 'text-[#64595e]' : 'text-[#a89ca4]'
              }`}>
                Definición
              </span>
              <span className={`text-[10.5px] font-medium px-2.5 py-0.5 rounded-full border ${
                currentCard?.mastery === 'mastered'
                  ? 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30'
                  : currentCard?.mastery === 'known'
                  ? 'bg-amber-500/15 text-amber-500 border-amber-500/30'
                  : theme === 'kitty'
                  ? 'bg-pink-50 text-pink-700 border-pink-200'
                  : theme === 'light'
                  ? 'bg-[#f3ece8] text-[#64595e] border-[#eae3df]'
                  : 'bg-white/[0.06] text-[#a89ca4] border-white/[0.10]'
              }`}>
                {currentCard?.mastery === 'mastered'
                  ? 'Dominada'
                  : currentCard?.mastery === 'known'
                  ? 'En repaso'
                  : 'Por aprender'}
              </span>
            </div>

            {/* Card Main Definition */}
            <div className="my-auto text-center py-4 overflow-y-auto max-h-[28vh]">
              <div className={`text-sm sm:text-base md:text-lg font-normal leading-relaxed ${
                theme === 'kitty' ? 'text-pink-950 font-medium' : theme === 'light' ? 'text-[#181215]/90' : 'text-[#d8ced4]'
              }`}>
                {renderedDef}
              </div>
            </div>

            {/* Subtle flip hint */}
            <div className={`flex items-center justify-center gap-1.5 text-[11px] ${
              theme === 'kitty' ? 'text-pink-500/80' : theme === 'light' ? 'text-[#64595e]/75' : 'text-[#a89ca4]/80'
            }`}>
              <span className="sm:hidden">toca para voltear</span>
              <span className="hidden sm:inline-flex items-center gap-1.5">
                <span>clic o</span>
                <kbd className={`px-1.5 py-0.5 rounded-md border text-[10px] font-mono leading-none ${
                  theme === 'kitty'
                    ? 'bg-pink-50 border-pink-200 text-pink-700'
                    : theme === 'light'
                    ? 'bg-[#f3ece8] border-[#eae3df] text-[#181215]'
                    : 'bg-white/[0.06] border-white/[0.12] text-[#f6f2f4]'
                }`}>
                  Espacio
                </kbd>
                <span>para voltear</span>
              </span>
            </div>
          </div>
        </div>
      </div>
      </div>

      {/* Navigation & Mastery Controls */}
      <div className="w-full max-w-2xl mt-3 sm:mt-4 flex flex-col sm:flex-row items-center justify-between gap-3">
        {/* Prev Card */}
        <button
          type="button"
          onClick={handlePrev}
          disabled={currentIdx === 0}
          title="Tarjeta anterior (←)"
          aria-label="Tarjeta anterior"
          className={`w-10 h-10 rounded-full disabled:opacity-30 border flex items-center justify-center transition-[background-color,border-color,color,transform] duration-[150ms] ease-[cubic-bezier(0.23,1,0.32,1)] cursor-pointer disabled:cursor-not-allowed active:scale-95 ${
            theme === 'kitty'
              ? 'bg-white hover:bg-pink-50 border-pink-200 text-pink-700 hover:text-pink-950'
              : theme === 'light'
              ? 'bg-white hover:bg-[#f3ece8] border-[#eae3df] text-[#64595e] hover:text-[#181215]'
              : 'bg-white/[0.06] hover:bg-white/[0.12] border-white/[0.10] text-[#a89ca4] hover:text-[#f6f2f4]'
          }`}
        >
          <ChevronLeft className="w-4 h-4" strokeWidth={1.5} />
        </button>

        {/* 3 Spaced Repetition States — Segmented Control animado */}
        <SegmentedControl<'to-learn' | 'known' | 'mastered'>
          ariaLabel="Nivel de dominio de la tarjeta"
          size="md"
          value={currentCard?.mastery || 'to-learn'}
          onChange={(lvl) => handleSetMastery(lvl)}
          options={[
            { value: 'to-learn', label: 'Por Aprender' },
            { value: 'known', label: 'Lo Sé' },
            { value: 'mastered', label: 'Dominado' },
          ]}
        />

        {/* Next Card */}
        <button
          type="button"
          onClick={handleNext}
          disabled={currentIdx === deck.length - 1}
          title="Tarjeta siguiente (→)"
          aria-label="Tarjeta siguiente"
          className={`w-10 h-10 rounded-full disabled:opacity-30 border flex items-center justify-center transition-[background-color,border-color,color,transform] duration-[150ms] ease-[cubic-bezier(0.23,1,0.32,1)] cursor-pointer disabled:cursor-not-allowed active:scale-95 ${
            theme === 'kitty'
              ? 'bg-white hover:bg-pink-50 border-pink-200 text-pink-700 hover:text-pink-950'
              : theme === 'light'
              ? 'bg-white hover:bg-[#f3ece8] border-[#eae3df] text-[#64595e] hover:text-[#181215]'
              : 'bg-white/[0.06] hover:bg-white/[0.12] border-white/[0.10] text-[#a89ca4] hover:text-[#f6f2f4]'
          }`}
        >
          <ChevronRight className="w-4 h-4" strokeWidth={1.5} />
        </button>
      </div>

      {/* Discrete desktop navigation hint (real shortcuts) */}
      <div className={`hidden sm:flex items-center justify-center gap-1.5 mt-3 text-[11px] ${
        theme === 'kitty' ? 'text-pink-600/65' : theme === 'light' ? 'text-[#64595e]/70' : 'text-[#a89ca4]/65'
      }`}>
        <kbd className={`px-1.5 py-0.5 rounded-md border text-[10px] font-mono leading-none ${
          theme === 'kitty'
            ? 'bg-pink-50 border-pink-200 text-pink-700'
            : theme === 'light'
            ? 'bg-[#f3ece8] border-[#eae3df] text-[#181215]'
            : 'bg-white/[0.05] border-white/[0.10] text-[#a89ca4]'
        }`}>←</kbd>
        <kbd className={`px-1.5 py-0.5 rounded-md border text-[10px] font-mono leading-none ${
          theme === 'kitty'
            ? 'bg-pink-50 border-pink-200 text-pink-700'
            : theme === 'light'
            ? 'bg-[#f3ece8] border-[#eae3df] text-[#181215]'
            : 'bg-white/[0.05] border-white/[0.10] text-[#a89ca4]'
        }`}>→</kbd>
        <span>navegar entre tarjetas</span>
      </div>
    </div>
  );
};
