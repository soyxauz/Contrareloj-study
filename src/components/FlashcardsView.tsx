import React, { useState, useRef, useCallback, useEffect } from 'react';
import type { StudyKit, Flashcard } from '../types';
import { authService } from '../services/authService';
import { Loader2, CheckCircle2, Plus } from 'lucide-react';
import { generateAIFlashcards, generateAdditionalAIFlashcards } from '../services/aiService';
import { useTheme } from '../services/themeService';
import { SegmentedControl } from './ui/SegmentedControl';

// Subcomponents
import { FlashcardsListView } from './flashcards/FlashcardsListView';
import { FlashcardsDeckView } from './flashcards/FlashcardsDeckView';
import { FlashcardsGamesHub, type GameId } from './flashcards/FlashcardsGamesHub';
import { MatchingGame } from './flashcards/games/MatchingGame';
import { StackerGame } from './flashcards/games/StackerGame';
import { DefinitionBuilderGame } from './flashcards/games/DefinitionBuilderGame';
import { TermBuilderGame } from './flashcards/games/TermBuilderGame';
import { GuessTheTermGame } from './flashcards/games/GuessTheTermGame';
import { gameAudio } from './flashcards/games/gameAudio';
import { cleanConceptDefinition, cleanConceptTerm } from './flashcards/flashcardSanitizer';
import { filterCompliantQuestions } from '../utils/questionValidator';

interface FlashcardsViewProps {
  kit: StudyKit;
  userId?: string | null;
  onUpdateKit?: (updatedKit: StudyKit) => void;
}

type MainTab = 'lista' | 'mazo' | 'juegos';

const getCardTerm = (c: Flashcard): string =>
  cleanConceptTerm(c.term || (c as any).frontText || '', c.type === 'question');
const getCardDef = (c: Flashcard): string => cleanConceptDefinition(c.definition || (c as any).backText || '');

export function appendUniqueFlashcards(current: Flashcard[], generated: Flashcard[]): Flashcard[] {
  const normalize = (card: Flashcard) => getCardTerm(card).trim().toLowerCase().replace(/\s+/g, ' ');
  const terms = new Set(current.map(normalize));
  const ids = new Set(current.map(card => card.id));
  const added = generated.filter(card => {
    const term = normalize(card);
    if (!term || !card.definition.trim() || terms.has(term) || ids.has(card.id)) return false;
    terms.add(term);
    ids.add(card.id);
    return true;
  });
  return [...current, ...added];
}

export const FlashcardsView: React.FC<FlashcardsViewProps> = ({
  kit,
  userId = null,
  onUpdateKit,
}) => {
  // Load persisted progress
  const savedProgress = authService.getFlashcardProgress(userId, kit.id);
  const { theme } = useTheme();

  const getCardMastery = (card: Flashcard, map?: Record<string, 'to-learn' | 'known' | 'mastered'> | null): 'to-learn' | 'known' | 'mastered' => {
    if (!map) return card.mastery || 'to-learn';
    const cleanTerm = (card.term || '').trim();
    const cleanLower = cleanTerm.toLowerCase();
    return (
      (card.id && map[card.id]) ||
      (card.term && map[card.term]) ||
      (cleanTerm && map[cleanTerm]) ||
      (cleanLower && map[cleanLower]) ||
      card.mastery ||
      'to-learn'
    );
  };

  const extractTemporaryFallbackCards = useCallback((sourceKit: StudyKit): Flashcard[] => {
    if (!sourceKit.questions || sourceKit.questions.length === 0) return [];
    const extracted: Flashcard[] = [];
    const seen = new Set<string>();
    filterCompliantQuestions(sourceKit.questions).forEach(q => {
      if (q.matchingPairs && Array.isArray(q.matchingPairs)) {
        q.matchingPairs.forEach(p => {
          const t = cleanConceptTerm(p.term || '');
          const d = cleanConceptDefinition(p.definition || '');
          if (t && d && t.length >= 3 && d.length >= 5 && !seen.has(t.toLowerCase())) {
            seen.add(t.toLowerCase());
            extracted.push({
              id: `card-tmp-${extracted.length}-${Math.random().toString(36).substring(2, 6)}`,
              term: t,
              definition: d,
              mastery: 'to-learn',
              type: 'concept',
            });
          }
        });
      }
      if (q.topic && q.explanation && !seen.has(q.topic.toLowerCase()) && q.topic.length >= 3 && q.topic.length <= 45) {
        const t = cleanConceptTerm(q.topic);
        const d = cleanConceptDefinition(q.explanation);
        if (t && d && d.length >= 15) {
          seen.add(t.toLowerCase());
          extracted.push({
            id: `card-tmp-${extracted.length}-${Math.random().toString(36).substring(2, 6)}`,
            term: t,
            definition: d,
            mastery: 'to-learn',
            type: 'concept',
          });
        }
      }
    });
    return extracted.slice(0, 16);
  }, []);

  const [cards, setCards] = useState<Flashcard[]>(() => {
    const rawCards = kit.flashcardsClearedAt ? [] : (kit.flashcards && Array.isArray(kit.flashcards) && kit.flashcards.length > 0)
      ? kit.flashcards
      : (savedProgress?.cards && savedProgress.cards.length > 0 ? savedProgress.cards : []);

    const map = savedProgress?.masteryMap;
    return rawCards.map(c => ({
      ...c,
      term: getCardTerm(c),
      definition: cleanConceptDefinition(getCardDef(c)),
      mastery: getCardMastery(c, map),
    }));
  });

  const [archivedCards, setArchivedCards] = useState<Flashcard[]>(() => {
    if (savedProgress?.archivedCards && savedProgress.archivedCards.length > 0) {
      return savedProgress.archivedCards;
    }
    if (kit.archivedFlashcards && Array.isArray(kit.archivedFlashcards) && kit.archivedFlashcards.length > 0) {
      return kit.archivedFlashcards;
    }
    return [];
  });

  // Active top tab: 'lista' | 'mazo' | 'juegos'
  const [activeTab, setActiveTab] = useState<MainTab>('lista');
  const [activeGame, setActiveGame] = useState<GameId | null>(null);

  // AI Generation states
  const [isGeneratingMore, setIsGeneratingMore] = useState(false);
  const [isGeneratingInitialDeck, setIsGeneratingInitialDeck] = useState(false);
  const [isUsingTemporaryFallback, setIsUsingTemporaryFallback] = useState(false);
  const [statusNotification, setStatusNotification] = useState<string | null>(null);
  const isTemporaryFallbackCardsRef = useRef<boolean>(false);
  const initialGenAttemptedKitIdRef = useRef<string | null>(null);

  const masteryMapRef = useRef<Record<string, 'to-learn' | 'known' | 'mastered'>>(
    savedProgress?.masteryMap ? { ...savedProgress.masteryMap } : {}
  );

  const mountedRef = useRef(false);
  const clearRevisionRef = useRef(0);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const cardsRef = useRef(cards);
  cardsRef.current = cards;

  const kitRef = useRef(kit);
  kitRef.current = kit;

  const onUpdateKitRef = useRef(onUpdateKit);
  onUpdateKitRef.current = onUpdateKit;

  const showNotification = (msg: string) => {
    setStatusNotification(msg);
    setTimeout(() => {
      setStatusNotification(null);
    }, 4000);
  };

  // Sync helper
  const persistChanges = useCallback((nextCards: Flashcard[], masteryOnly = false) => {
    cardsRef.current = nextCards;
    if (isTemporaryFallbackCardsRef.current) {
      return;
    }
    const map: Record<string, 'to-learn' | 'known' | 'mastered'> = {};
    nextCards.forEach(c => {
      if (c.id) map[c.id] = c.mastery || 'to-learn';
      if (c.term) {
        map[c.term] = c.mastery || 'to-learn';
        map[c.term.trim().toLowerCase()] = c.mastery || 'to-learn';
      }
    });

    masteryMapRef.current = map;
    authService.saveFlashcardProgress(userId, kit.id, {
      version: 1,
      updatedAt: Date.now(),
      kitId: kit.id,
      ...(masteryOnly ? {} : { cards: nextCards, archivedCards }),
      masteryMap: map,
      currentIdx: 0,
    });

    if (!masteryOnly && onUpdateKitRef.current) {
      onUpdateKitRef.current({
        ...kitRef.current,
        flashcards: nextCards,
        archivedFlashcards: archivedCards,
        flashcardsClearedAt: nextCards.length ? undefined : Date.now(),
      });
    }
  }, [archivedCards, kit.id, userId]);

  const generateInitialAIDeck = useCallback(async (forceRetry: boolean = false) => {
    const activeKit = kitRef.current;
    if (!forceRetry && initialGenAttemptedKitIdRef.current === activeKit.id) return;
    initialGenAttemptedKitIdRef.current = activeKit.id;
    const reqKitId = activeKit.id;
    const revision = clearRevisionRef.current;
    setIsGeneratingInitialDeck(true);
    try {
      const generated = await generateAIFlashcards(
        activeKit.sourceText || activeKit.description || '',
        activeKit.title,
        activeKit.category
      );
      if (!mountedRef.current || kitRef.current.id !== reqKitId || revision !== clearRevisionRef.current) return;
      const currentCards = isTemporaryFallbackCardsRef.current ? [] : cardsRef.current;
      if (generated.length > 0) {
        const cleaned = generated.map(c => ({
          ...c,
          term: getCardTerm(c),
          definition: cleanConceptDefinition(getCardDef(c)),
          mastery: getCardMastery(c, masteryMapRef.current),
        }));
        isTemporaryFallbackCardsRef.current = false;
        setIsUsingTemporaryFallback(false);
        const nextCards = appendUniqueFlashcards(currentCards, cleaned);
        setCards(nextCards);
        persistChanges(nextCards);
        showNotification(`Se añadieron ${nextCards.length - currentCards.length} tarjetas con IA.`);
      } else {
        if (currentCards.length > 0) return;
        const tempCards = extractTemporaryFallbackCards(activeKit);
        if (tempCards.length > 0) {
          isTemporaryFallbackCardsRef.current = true;
          setIsUsingTemporaryFallback(true);
          setCards(tempCards);
        }
      }
    } catch {
      if (!mountedRef.current || kitRef.current.id !== reqKitId || revision !== clearRevisionRef.current) return;
      if (!isTemporaryFallbackCardsRef.current && cardsRef.current.length > 0) return;
      const tempCards = extractTemporaryFallbackCards(activeKit);
      if (tempCards.length > 0) {
        isTemporaryFallbackCardsRef.current = true;
        setIsUsingTemporaryFallback(true);
        setCards(tempCards);
      }
    } finally {
      if (kitRef.current.id === reqKitId) {
        setIsGeneratingInitialDeck(false);
      }
    }
  }, [extractTemporaryFallbackCards, persistChanges]);

  // 0. Resincronización limpia al cambiar de kit
  useEffect(() => {
    const progress = authService.getFlashcardProgress(userId, kit.id);
    masteryMapRef.current = progress?.masteryMap ? { ...progress.masteryMap } : {};
    const rawCards = kit.flashcardsClearedAt ? [] : (kit.flashcards && Array.isArray(kit.flashcards) && kit.flashcards.length > 0)
      ? kit.flashcards
      : (progress?.cards && progress.cards.length > 0 ? progress.cards : []);
    const hydrated = rawCards.map(c => ({
      ...c,
      term: getCardTerm(c),
      definition: cleanConceptDefinition(getCardDef(c)),
      mastery: getCardMastery(c, masteryMapRef.current),
    }));
    isTemporaryFallbackCardsRef.current = false;
    setIsUsingTemporaryFallback(false);
    setActiveGame(null);
    setCards(hydrated);
    setArchivedCards(
      progress?.archivedCards && progress.archivedCards.length > 0
        ? progress.archivedCards
        : (kit.archivedFlashcards && Array.isArray(kit.archivedFlashcards) ? kit.archivedFlashcards : [])
    );
    if (hydrated.length === 0 && !kit.flashcardsClearedAt) {
      void generateInitialAIDeck(false);
    }
  }, [kit.id, userId]);

  // 2. Hidratación asíncrona desde IndexedDB si LocalStorage aún no la tenía
  useEffect(() => {
    let cancelled = false;
    authService.restoreFlashcardProgressAsync(userId || null, kit.id).then(idbProgress => {
      if (cancelled || !idbProgress?.masteryMap) return;
      masteryMapRef.current = { ...masteryMapRef.current, ...idbProgress.masteryMap };
      setCards(prevCards =>
        prevCards.map(c => ({
          ...c,
          mastery: getCardMastery(c, masteryMapRef.current),
        }))
      );
    });
    return () => {
      cancelled = true;
    };
  }, [kit.id, userId]);

  // 3. Sincronización en tiempo real ante eventos remotos de Google Drive o guardado de sesión
  useEffect(() => {
    const handleSync = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (detail && detail.kitId && detail.kitId !== kit.id) return;
      const progress = authService.getFlashcardProgress(userId || null, kit.id);
      if (progress?.masteryMap) {
        masteryMapRef.current = { ...masteryMapRef.current, ...progress.masteryMap };
        setCards(prevCards =>
          prevCards.map(c => ({
            ...c,
            mastery: getCardMastery(c, masteryMapRef.current),
          }))
        );
      }
    };

    window.addEventListener('thea_progress_synced', handleSync);
    window.addEventListener('thea_flashcard_saved', handleSync);
    return () => {
      window.removeEventListener('thea_progress_synced', handleSync);
      window.removeEventListener('thea_flashcard_saved', handleSync);
    };
  }, [kit.id, userId]);

  // Handle Add Card from List View
  const handleAddCard = (term: string, definition: string) => {
    const wasTemp = isTemporaryFallbackCardsRef.current;
    if (wasTemp) {
      isTemporaryFallbackCardsRef.current = false;
      setIsUsingTemporaryFallback(false);
    }
    const newCard: Flashcard = {
      id: `card-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      term: cleanConceptTerm(term),
      definition: cleanConceptDefinition(definition),
      mastery: 'to-learn',
      type: 'concept',
    };

    const baseCards = wasTemp ? [] : cards;
    const nextCards = [newCard, ...baseCards];
    setCards(nextCards);
    persistChanges(nextCards);
    showNotification(`Se agregó "${newCard.term}" al mazo.`);
  };

  // Handle Edit Card from List View
  const handleEditCard = (cardId: string, term: string, definition: string) => {
    const cleanT = cleanConceptTerm(term);
    const cleanD = cleanConceptDefinition(definition);
    const nextCards = cards.map(c => {
      if (c.id === cardId) {
        return { ...c, term: cleanT, definition: cleanD };
      }
      return c;
    });

    setCards(nextCards);
    persistChanges(nextCards);
    showNotification(`Tarjeta actualizada.`);
  };

  // Handle Delete Card from List View
  const handleDeleteCard = (cardId: string) => {
    const nextCards = cards.filter(c => c.id !== cardId);
    if (!nextCards.length) clearRevisionRef.current++;
    setCards(nextCards);
    persistChanges(nextCards);
    showNotification(`Tarjeta eliminada.`);
  };

  // Handle Mastery Update from Deck View
  const handleUpdateMastery = (cardId: string, mastery: 'to-learn' | 'known' | 'mastered') => {
    masteryMapRef.current[cardId] = mastery;
    const nextCards = cards.map(c => {
      if (c.id === cardId) {
        masteryMapRef.current[c.term] = mastery;
        return { ...c, mastery };
      }
      return c;
    });

    setCards(nextCards);
    persistChanges(nextCards, true);
  };

  // Handle Game Victory / Mastery Bonus
  const handleGameVictory = (score: number, termsMastered: string[]) => {
    if (termsMastered.length === 0) return;

    const normalizeTerm = (str: string) =>
      str.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

    const termSet = new Set(termsMastered.map(normalizeTerm));

    const nextCards = cardsRef.current.map(c => {
      const termNorm = normalizeTerm(getCardTerm(c));
      const rawTermNorm = normalizeTerm(c.term || '');
      const idNorm = normalizeTerm(c.id || '');
      if (termSet.has(termNorm) || termSet.has(rawTermNorm) || termSet.has(idNorm)) {
        masteryMapRef.current[c.id] = 'mastered';
        masteryMapRef.current[c.term] = 'mastered';
        if (c.term) masteryMapRef.current[c.term.toLowerCase().trim()] = 'mastered';
        return { ...c, mastery: 'mastered' as const };
      }
      return c;
    });

    setCards(nextCards);
    persistChanges(nextCards, true);
    showNotification(`¡Partida finalizada! +${score} pts y ${termsMastered.length} términos dominados.`);
  };

  // Generate more AI Flashcards button
  const handleAddMoreFlashcards = async () => {
    const requestKitId = kitRef.current.id;
    const revision = clearRevisionRef.current;
    setIsGeneratingMore(true);
    try {
      const currentKitSnap = kitRef.current;
      const existingTerms = [...cardsRef.current.map(getCardTerm), ...archivedCards.map(getCardTerm)];
      const source = currentKitSnap.sourceText || currentKitSnap.description;
      const additional = await generateAdditionalAIFlashcards(
        source,
        currentKitSnap.title,
        currentKitSnap.category,
        existingTerms,
        10
      );

      if (!mountedRef.current || kitRef.current.id !== requestKitId || revision !== clearRevisionRef.current) return;

      const currentCards = isTemporaryFallbackCardsRef.current ? [] : cardsRef.current;
      const cleaned = additional.map(c => ({
        ...c,
        term: getCardTerm(c),
        definition: getCardDef(c),
      }));
      const nextCards = appendUniqueFlashcards(currentCards, cleaned);
      const added = nextCards.slice(currentCards.length);
      if (!added.length) {
        showNotification('No se encontraron tarjetas nuevas. Puedes volver a intentarlo.');
        return;
      }
      isTemporaryFallbackCardsRef.current = false;
      setIsUsingTemporaryFallback(false);
      setCards(nextCards);
      persistChanges(nextCards);
      const origin = added.some(c => c.id.startsWith('fc-fallback-')) ? 'del texto local' : 'con IA';
      showNotification(`Se añadieron ${added.length} tarjetas ${origin}.`);
    } catch (e) {
      if (!mountedRef.current || kitRef.current.id !== requestKitId || revision !== clearRevisionRef.current) return;
      console.error(e);
      showNotification('Error al generar más flashcards con IA.');
    } finally {
      if (kitRef.current.id === requestKitId) {
        setIsGeneratingMore(false);
      }
    }
  };

  // If currently playing a game, render only the active game (with its own top back button)
  if (activeTab === 'juegos' && activeGame) {
    if (activeGame === 'matching') {
      return (
        <MatchingGame
          flashcards={cards}
          onBack={() => setActiveGame(null)}
          onGameComplete={handleGameVictory}
        />
      );
    }
    if (activeGame === 'stacker') {
      return (
        <StackerGame
          flashcards={cards}
          onBack={() => setActiveGame(null)}
          onGameComplete={handleGameVictory}
        />
      );
    }
    if (activeGame === 'definition-builder') {
      return (
        <DefinitionBuilderGame
          flashcards={cards}
          onBack={() => setActiveGame(null)}
          onGameComplete={handleGameVictory}
        />
      );
    }
    if (activeGame === 'term-builder') {
      return (
        <TermBuilderGame
          flashcards={cards}
          onBack={() => setActiveGame(null)}
          onGameComplete={handleGameVictory}
        />
      );
    }
    if (activeGame === 'guess-the-term') {
      return (
        <GuessTheTermGame
          flashcards={cards}
          category={kit.category}
          kitTitle={kit.title}
          onBack={() => setActiveGame(null)}
          onGameComplete={handleGameVictory}
        />
      );
    }
  }

  return (
    <div className="w-full max-w-5xl mx-auto px-3 sm:px-6 py-2 sm:py-3 pb-8 md:pb-6 flex-1 flex flex-col animate-fadeIn">
      <h1 className="sr-only">{kit.title} — Flashcards y Repaso Activo</h1>
      {/* Top Navigation Tabs Header */}
      <div className={`flex items-center justify-between gap-3 mb-4 pb-3 border-b ${
        theme === 'kitty'
          ? 'border-pink-200/70'
          : theme === 'light'
          ? 'border-[#eae3df]'
          : 'border-white/[0.08]'
      }`}>
        {/* Segmented Control animado: Lista | Mazo | Juegos */}
        <SegmentedControl<MainTab>
          ariaLabel="Vistas de flashcards"
          size="sm"
          value={activeTab}
          onChange={(tab) => {
            gameAudio.playTap();
            setActiveTab(tab);
            setActiveGame(null);
          }}
          options={[
            { value: 'lista', label: 'Lista' },
            { value: 'mazo', label: 'Mazo' },
            { value: 'juegos', label: 'Juegos' },
          ]}
        />

        {/* Generate more with IA button — cápsula Apple glass sobria (sin chispas degradadas ni glow) */}
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={handleAddMoreFlashcards}
            disabled={isGeneratingMore || isGeneratingInitialDeck}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border text-xs font-medium transition-[background-color,border-color,color,transform] duration-[160ms] ease-[cubic-bezier(0.23,1,0.32,1)] cursor-pointer active:scale-[0.97] disabled:opacity-50 ${
              theme === 'kitty'
                ? 'bg-pink-100/90 hover:bg-pink-200/80 border-pink-300 text-pink-800 hover:text-pink-950'
                : theme === 'light'
                ? 'bg-white hover:bg-[#f3ece8] border-[#eae3df] text-[#181215]'
                : 'bg-white/[0.07] hover:bg-white/[0.12] border-white/[0.11] text-[#f6f2f4]'
            }`}
          >
            {isGeneratingMore ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.5} />
                <span>Generando...</span>
              </>
            ) : (
              <>
                <Plus className="w-3.5 h-3.5 opacity-80" strokeWidth={1.5} />
                <span>+ 10 con IA</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Aviso de generación inicial con IA o fallback temporal */}
      {isGeneratingInitialDeck && (
        <div className="mb-3 px-4 py-2.5 rounded-2xl border border-white/[0.1] bg-white/[0.04] text-xs flex items-center gap-2">
          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
          <span>Generando mazo inicial de flashcards con IA (sin recortar fórmulas)...</span>
        </div>
      )}
      {isUsingTemporaryFallback && !isGeneratingInitialDeck && (
        <div className="mb-3 px-4 py-2.5 rounded-2xl border border-amber-500/30 bg-amber-500/10 text-amber-200 text-xs flex items-center justify-between gap-3">
          <span>Vista temporal mientras la IA recupera cuota. Este borrador no sobrescribirá tu mazo guardado.</span>
          <button
            type="button"
            disabled={isGeneratingMore}
            onClick={() => void generateInitialAIDeck(true)}
            className="px-3 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 font-semibold whitespace-nowrap cursor-pointer"
          >
            Reintentar con IA
          </button>
        </div>
      )}

      {/* Floating Status Notification */}
      {statusNotification && (
        <div className="fixed bottom-6 right-6 z-50 animate-fadeIn">
          <div className={`px-4 py-3 rounded-2xl border shadow-2xl text-xs font-semibold flex items-center gap-2 ${
            theme === 'kitty'
              ? 'bg-white border-pink-300 text-pink-950 shadow-pink-200/50'
              : theme === 'light'
              ? 'bg-white border-[#eae3df] text-[#181215]'
              : 'bg-[#1d141c]/95 border-white/[0.12] text-[#f6f2f4]'
          }`}>
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            <span>{statusNotification}</span>
          </div>
        </div>
      )}

      {/* View Content based on activeTab */}
      {activeTab === 'lista' && (
        <FlashcardsListView
          cards={cards}
          onAddCard={handleAddCard}
          onEditCard={handleEditCard}
          onDeleteCard={handleDeleteCard}
        />
      )}

      {activeTab === 'mazo' && (
        <FlashcardsDeckView
          cards={cards}
          onUpdateMastery={handleUpdateMastery}
        />
      )}

      {activeTab === 'juegos' && (
        <FlashcardsGamesHub
          onSelectGame={(gameId) => setActiveGame(gameId)}
          cardCount={cards.length}
        />
      )}
    </div>
  );
};
