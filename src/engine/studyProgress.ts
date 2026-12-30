import type { SmartStudySessionState, StudyTotals } from '../types';

interface Attempt {
  id?: string;
  actionType?: 'answer' | 'give-up' | 'skip';
  questionId?: string;
  userAnswer?: string;
  isCorrect?: boolean;
  selfAssessed?: boolean;
}

// Las copias compactas antiguas sólo guardaban el texto de sistema.
export function attemptAction(item: Attempt) {
  if (item.actionType) return item.actionType;
  if (item.userAnswer === 'Pregunta saltada (sin penalización)') return 'skip';
  if (item.userAnswer === 'Respuesta revelada') return 'give-up';
  return 'answer';
}

export function summarizeHistory(history: Attempt[]) {
  let correct = 0;
  let answered = 0;
  for (const item of history) {
    const action = attemptAction(item);
    if (action === 'skip') continue;
    answered++;
    if (action === 'answer' && item.isCorrect) correct++;
  }
  return { answered, correct, skipped: history.length - answered, incorrect: answered - correct };
}

export function canSelfAssess(item?: Attempt) {
  return Boolean(item?.id && attemptAction(item) === 'answer' && !item.isCorrect &&
    !item.selfAssessed && item.userAnswer?.trim());
}

export function selfAssessAttempt<T extends Attempt>(history: T[], id: string): T[] {
  const index = history.findIndex(item => item.id === id);
  if (!canSelfAssess(history[index])) return history;
  return history.map((item, i) => i === index ? { ...item, selfAssessed: true } : item);
}

export function readStudyTotals(session?: Partial<SmartStudySessionState> | null): StudyTotals {
  const stored = session?.studyTotals;
  if (stored && Number.isSafeInteger(stored.answered) && stored.answered >= 0 &&
      Number.isSafeInteger(stored.correct) && stored.correct >= 0 &&
      stored.correct <= stored.answered && Array.isArray(stored.questionIds) &&
      stored.questionIds.every(id => typeof id === 'string')) {
    if (!stored.sources) return stored;
    let count = 0;
    let correct = 0;
    for (const value of Object.values(stored.sources)) {
      if (!Array.isArray(value) || value.length !== 2 || !value.every(Number.isSafeInteger) ||
          value[1] < 0 || value[0] < value[1]) {
        count = -1;
        break;
      }
      count += value[0];
      correct += value[1];
    }
    if (count === stored.answered && correct === stored.correct) return stored;
    // Preservar el total válido si una copia dañada incluye contadores incompletos.
    return { answered: stored.answered, correct: stored.correct, questionIds: stored.questionIds, partial: true };
  }

  const cutoff = session?.resetAt || 0;
  const history = Array.isArray(session?.history)
    ? session.history.filter(item => item && (!cutoff || (item.timestampEpoch || 0) > cutoff))
    : [];
  const { answered, correct } = summarizeHistory(history);
  const questionIds = new Set<string>();
  for (const item of history) {
    if (item.questionId && attemptAction(item) !== 'skip') questionIds.add(item.questionId);
  }
  // Al migrar, el historial recortado no permite inferir los aciertos que faltan.
  const partial = (session?.questionsAnsweredTotal || 0) > history.length;
  if (partial) {
    const skipped = new Set(history.filter(h => attemptAction(h) === 'skip').map(h => h.questionId));
    for (const id of session?.answeredQuestionIds || []) {
      if (id && !skipped.has(id)) questionIds.add(id);
    }
  }
  return { answered, correct, questionIds: [...questionIds], partial };
}

type Counts = [answered: number, correct: number];
const writerId = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);

function countsBySource(totals: StudyTotals): Record<string, Counts> {
  return totals.sources ?? { legacy: [totals.answered, totals.correct] };
}

export function recordStudyAttempt(totals: StudyTotals, item: Attempt, source = writerId): StudyTotals {
  const action = attemptAction(item);
  if (action === 'skip') return totals;
  const credit = action === 'answer' && item.isCorrect ? 1 : 0;
  const sources = countsBySource(totals);
  const [answered, correct] = sources[source] || [0, 0];
  const questionIds = item.questionId && !totals.questionIds.includes(item.questionId)
    ? [...totals.questionIds, item.questionId] : totals.questionIds;
  return {
    ...totals,
    answered: totals.answered + 1,
    correct: totals.correct + credit,
    questionIds,
    sources: { ...sources, [source]: [answered + 1, correct + credit] },
  };
}

// Una pestaña sólo incrementa su propio contador. Fusionar dos veces es idempotente.
export function mergeStudyTotals(a: StudyTotals, b: StudyTotals): StudyTotals {
  const sources = { ...countsBySource(a) };
  for (const [source, counts] of Object.entries(countsBySource(b))) {
    const previous = sources[source];
    if (!previous || counts[0] > previous[0] ||
        (counts[0] === previous[0] && counts[1] > previous[1])) sources[source] = counts;
  }
  let answered = 0;
  let correct = 0;
  for (const [attempts, hits] of Object.values(sources)) {
    answered += attempts;
    correct += hits;
  }
  return { answered, correct, sources, partial: a.partial || b.partial,
    questionIds: [...new Set([...a.questionIds, ...b.questionIds])].sort() };
}

export function coveredBankIds(ids: string[], bank: { id: string }[]): Set<string> {
  const bankIds = new Set(bank.map(q => q.id));
  const covered = new Set<string>();
  for (const id of ids) {
    if (typeof id !== 'string') continue;
    const original = bankIds.has(id) ? id : id.replace(/^(?:tf-|sa-|mc-|dd-|drag-drop-)/, '');
    if (bankIds.has(original)) covered.add(original);
  }
  return covered;
}
