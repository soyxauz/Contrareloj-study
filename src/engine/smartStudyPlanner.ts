import type { Question, SmartStudyTypeFilters } from '../types';
import { normalizeTopicKey } from './socraticEngine';
import { areQuestionsNearIdentical, areQuestionsSemanticallyDuplicate, deduplicateAndDiversifyQuestions } from './topicInterleaving';

// El historial llega del intento más reciente al más antiguo. No enviar al
// proveedor respuestas del alumno ni datos personales de sesiones anteriores.
export function reviewAngleHint(history: readonly {
  topic: string;
  isCorrect: boolean;
  actionType?: 'answer' | 'give-up' | 'skip';
  questionSnapshot?: Pick<Question, 'cognitiveAngle'>;
}[]): string | undefined {
  const seen = new Set<string>();
  for (const attempt of history.slice(0, 12)) {
    if (attempt.actionType === 'skip') continue;
    const topic = normalizeTopicKey(attempt.topic || '');
    if (!topic || seen.has(topic)) continue;
    seen.add(topic);
    if (attempt.isCorrect) continue;
    switch (attempt.questionSnapshot?.cognitiveAngle) {
      case 'definicion':
      case 'dato_exacto':
        return 'En un concepto nuevo, contrasta dos términos cercanos y explica el rasgo que los distingue.';
      case 'mecanismo':
      case 'secuencia':
        return 'Incluye una relación entre pasos y explica por qué importa su orden.';
      case 'caso_practico':
      case 'comparacion':
      case 'excepcion':
        return 'En una pregunta, distingue regla y excepción. Explica qué dato cambia la decisión.';
    }
  }
  return undefined;
}

export const DEFAULT_SMART_STUDY_TYPE_FILTERS: SmartStudyTypeFilters = {
  multipleChoice: true,
  trueFalse: true,
  practical: true,
  shortAnswer: false,
};

export function getQuestionFilterCategory(q: Pick<Question, 'type'>): keyof SmartStudyTypeFilters {
  const t = q?.type || 'multiple-choice';
  if (t === 'short-answer') return 'shortAnswer';
  if (t === 'true-false') return 'trueFalse';
  if (
    t === 'matching' ||
    t === 'ordering' ||
    t === 'drag-drop' ||
    t === 'multi-select' ||
    t === 'image-labeling'
  ) {
    return 'practical';
  }
  return 'multipleChoice';
}

export function isQuestionAllowedByFilters(
  q: Pick<Question, 'type'>,
  filters?: Partial<SmartStudyTypeFilters>
): boolean {
  if (!filters) return true;
  const cat = getQuestionFilterCategory(q);
  return filters[cat] !== false;
}

export function filterQuestionsByTypeFilters(
  questions: Question[],
  filters?: Partial<SmartStudyTypeFilters>
): Question[] {
  if (!filters || !Array.isArray(questions)) return questions || [];
  return questions.filter(q => isQuestionAllowedByFilters(q, filters));
}

export function cleanSectionTitleLabel(title?: string): string {
  let clean = (title || '')
    .replace(/===\s*MATERIAL\s+DE\s+ESTUDIO[^=\n]*===/gi, ' ')
    .replace(/^#+\s*/, '')
    .replace(/^[•●▪▫‣\-–—*]+\s*/, '')
    .replace(/\s+/g, ' ')
    .trim();

  // Quitar prefijos repetitivos tipo "Diapositiva 1:", "[Página 4]", "Slide 5 -", "Lámina 2:", "Sección 3:"
  clean = clean
    .replace(
      /^(?:\[?\s*(?:diapositiva|slide|p[aá]gina|page|p[aá]g\.?|l[aá]mina|ficha|hoja|secci[oó]n|bloque|parte)\s*\d+\s*\]?\s*[:\-–—.|/]?\s*)+/i,
      ''
    )
    .replace(/^["'«»“”]+|["'«»“”]+$/g, '')
    .replace(/\s*[:\-–—|,;/]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (clean.length > 0) {
    clean = clean.charAt(0).toUpperCase() + clean.slice(1);
  }
  return clean;
}

export function isNoisyOrGenericSectionTitle(title?: string): boolean {
  const raw = (title || '').replace(/\s+/g, ' ').trim();
  if (raw.length < 3) return true;
  if (/===/i.test(raw) || /\bMATERIAL\s+DE\s+ESTUDIO\b/i.test(raw)) return true;
  if (/\.(pdf|pptx?|docx?|txt)\b/i.test(raw)) return true;
  if (/\b(?:diapositiva|slide|p[aá]gina|page|p[aá]g\.?|l[aá]mina)\s*\d+\b/i.test(raw)) {
    return true;
  }
  if (/^[•●▪▫‣\-–—*]+\s*/.test(raw)) return true;

  const cleaned = cleanSectionTitleLabel(raw);
  if (cleaned.length < 3) return true;
  if (/^\[?\s*(?:secci[oó]n|bloque|parte|tema)\s*\d+\s*\]?$/i.test(cleaned)) {
    return true;
  }
  const normCleaned = normalizeTopicKey(cleaned);
  if (
    /\b(?:informacion\s+bibliografica|datos\s+(?:del\s+curso|generales|bibliograficos|informativos)|ficha\s+tecnica|portada|caratula|bibliografia|referencias|indice|tabla\s+de\s+contenido|silabo|agradecimientos|muchas\s+gracias|contenido|creditos)\b/i.test(
      normCleaned
    )
  ) {
    return true;
  }
  return false;
}

export function hasDuplicateOrGenericSectionTitles(
  sections: Array<{ index: number; title: string }>,
  persistedTitles?: Record<number, string>
): boolean {
  if (!Array.isArray(sections) || sections.length <= 1) return false;
  if (!persistedTitles) return true;

  const seen = new Set<string>();
  for (const sec of sections) {
    const raw = persistedTitles[sec.index];
    if (!raw || typeof raw !== 'string' || isNoisyOrGenericSectionTitle(raw)) {
      return true;
    }
    const norm = normalizeTopicKey(raw);
    if (!norm || seen.has(norm)) {
      return true;
    }
    seen.add(norm);
  }
  return false;
}

export type AnswerGradeStatus = 'correct' | 'partial' | 'incorrect';

export interface PartialScoreResult {
  score: number;
  correctCount: number;
  total: number;
  status: AnswerGradeStatus;
}

export interface MultiSelectScoreResult {
  score: number;
  matchedCorrect: number;
  wrongPicked: number;
  totalCorrect: number;
  status: AnswerGradeStatus;
}

export interface OrderingScoreResult {
  score: number;
  correctPositions: number;
  total: number;
  status: AnswerGradeStatus;
}

export interface LevelProgressSummary {
  completedLevel: number;
  questionsAnswered: number;
  averageAccuracyPercent: number;
  strengths: string[];
  developingSkills: string[];
}

/**
 * Calcula el máximo de preguntas permitidas por fragmento dentro de un lote:
 * - Documentos amplios (>= 12 chunks o chunks >= desiredCount): 1 pregunta por chunk.
 * - Documentos cortos (1-3 chunks): escala proporcionalmente (`ceil(desiredCount / chunkCount)`)
 *   para no truncar silenciosamente el lote a 2 preguntas.
 */
export function computeMaxPerChunkForBatch(
  chunkCount: number,
  desiredCount: number
): number {
  const safeDesired = Math.max(1, desiredCount);
  if (chunkCount <= 0) return Math.max(2, safeDesired);
  if (chunkCount >= 12 || chunkCount >= safeDesired) return 1;
  return Math.max(2, Math.ceil(safeDesired / chunkCount));
}

/**
 * Calcula el cupo dinámico de preguntas por fragmento:
 * - En creación inicial (`isInitialCreation = true`): escala para cubrir el bloque inicial completo sin recortar docs cortos.
 * - En estudio continuo (prefetch): garantiza que ningún chunk avance de ronda mientras falte
 *   algún fragmento elegible sin cubrir (`minCount + ceil(desiredBatchSize / chunks)`), permitiendo
 *   que documentos cortos acepten todo el bloque generado sin quedar limitados a 1 pregunta por llamada.
 */
export function computeDynamicChunkCap(
  questions: Question[],
  eligibleChunkIds: string[],
  isInitialCreation: boolean = false,
  desiredBatchSize: number = 1
): number {
  const uniqueEligible = Array.from(new Set(eligibleChunkIds.filter(Boolean)));
  if (isInitialCreation) {
    return computeMaxPerChunkForBatch(
      uniqueEligible.length,
      Math.max(desiredBatchSize, uniqueEligible.length >= 12 ? 1 : 6)
    );
  }
  if (uniqueEligible.length === 0) return Math.max(2, desiredBatchSize);

  const counts = new Map<string, number>();
  for (const id of uniqueEligible) {
    counts.set(id, 0);
  }
  for (const q of questions || []) {
    if (q.sourceChunkId && counts.has(q.sourceChunkId)) {
      counts.set(q.sourceChunkId, (counts.get(q.sourceChunkId) || 0) + 1);
    }
  }

  let minCount = Infinity;
  for (const cnt of counts.values()) {
    if (cnt < minCount) minCount = cnt;
  }
  if (!Number.isFinite(minCount)) return Math.max(2, desiredBatchSize);
  const batchIncrement = Math.max(1, Math.ceil(Math.max(1, desiredBatchSize) / uniqueEligible.length));
  return Math.max(1, minCount + batchIncrement);
}

/**
 * Puntúa emparejamientos (Matching) con soporte de acierto parcial estilo Thea (mean(scores)).
 */
export function scoreMatchingAttempt(
  pairs: { term: string; definition: string }[],
  userMap: Record<string, string>
): PartialScoreResult {
  const total = Array.isArray(pairs) ? pairs.length : 0;
  if (total === 0) {
    return { score: 0, correctCount: 0, total: 0, status: 'incorrect' };
  }
  let correctCount = 0;
  for (const p of pairs) {
    if (userMap && userMap[p.term] === p.definition) {
      correctCount++;
    }
  }
  const score = Number((correctCount / total).toFixed(3));
  const status: AnswerGradeStatus =
    score >= 0.99 ? 'correct' : score >= 0.35 ? 'partial' : 'incorrect';
  return { score, correctCount, total, status };
}

/**
 * Puntúa selección múltiple (Multi-Select) diferenciando aciertos parciales vs selección errónea.
 */
export function scoreMultiSelectAttempt(
  correctIndices: number[],
  selectedIndices: number[]
): MultiSelectScoreResult {
  const targetSet = new Set((correctIndices || []).filter(n => typeof n === 'number' && n >= 0));
  const chosenSet = new Set((selectedIndices || []).filter(n => typeof n === 'number' && n >= 0));
  const totalCorrect = targetSet.size;
  if (totalCorrect === 0) {
    return { score: 0, matchedCorrect: 0, wrongPicked: chosenSet.size, totalCorrect: 0, status: 'incorrect' };
  }

  let matchedCorrect = 0;
  let wrongPicked = 0;
  for (const idx of chosenSet) {
    if (targetSet.has(idx)) matchedCorrect++;
    else wrongPicked++;
  }

  const rawScore = Math.max(0, (matchedCorrect - wrongPicked * 0.5) / totalCorrect);
  const score = Number(Math.min(1, rawScore).toFixed(3));

  if (matchedCorrect === totalCorrect && wrongPicked === 0) {
    return { score: 1, matchedCorrect, wrongPicked, totalCorrect, status: 'correct' };
  }
  if (score >= 0.35 && matchedCorrect > 0) {
    return { score, matchedCorrect, wrongPicked, totalCorrect, status: 'partial' };
  }
  return { score, matchedCorrect, wrongPicked, totalCorrect, status: 'incorrect' };
}

/**
 * Puntúa preguntas de ordenamiento (Ordering) comparando cada posición actual contra el orden real [0..n-1].
 */
export function scoreOrderingAttempt(
  items: string[],
  userOrder: number[]
): OrderingScoreResult {
  const total = Array.isArray(items) ? items.length : 0;
  if (total === 0 || !Array.isArray(userOrder) || userOrder.length !== total) {
    return { score: 0, correctPositions: 0, total, status: 'incorrect' };
  }

  let correctPositions = 0;
  for (let pos = 0; pos < total; pos++) {
    if (userOrder[pos] === pos) {
      correctPositions++;
    }
  }
  const score = Number((correctPositions / total).toFixed(3));
  const status: AnswerGradeStatus =
    correctPositions === total ? 'correct' : score >= 0.35 ? 'partial' : 'incorrect';
  return { score, correctPositions, total, status };
}

/**
 * Clasifica respuestas abiertas en 3 estados (correct >= 80% / isCorrect, partial >= 40%, incorrect < 40%).
 */
export function classifyShortAnswerStatus(evalResult: {
  similarity: number;
  isCorrect: boolean;
}): AnswerGradeStatus {
  if (evalResult.isCorrect && evalResult.similarity >= 65 && evalResult.similarity <= 100) return 'correct';
  if (evalResult.similarity >= 40) return 'partial';
  return 'incorrect';
}

/**
 * Genera una permutación inicial determinista garantizando que el orden mostrado
 * NO sea igual al orden correcto [0, 1, ..., n-1] (desordenamiento garantizado).
 */
export function createDeterministicDerangedOrder(items: string[], seed: string): number[] {
  const n = Array.isArray(items) ? items.length : 0;
  if (n <= 1) return n === 1 ? [0] : [];

  const indices = Array.from({ length: n }, (_, i) => i);
  let hash = 2166136261;
  const key = `${seed}_${items.join('|')}`;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }

  const nextRand = () => {
    hash = (Math.imul(hash, 1664525) + 1013904223) | 0;
    return (hash >>> 0) / 4294967296;
  };

  for (let attempt = 0; attempt < 24; attempt++) {
    const candidate = [...indices];
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(nextRand() * (i + 1));
      [candidate[i], candidate[j]] = [candidate[j], candidate[i]];
    }
    const isSorted = candidate.every((val, pos) => val === pos);
    const hasNoFixedPoints = candidate.every((val, pos) => val !== pos);
    if (!isSorted && (n <= 2 || hasNoFixedPoints || attempt >= 16)) {
      return candidate;
    }
  }

  // Fallback matemático infalible: rotación cíclica de al menos 1 posición
  return indices.map((_, pos) => (pos + 1) % n);
}

/**
 * Calcula las métricas reales de resumen al completar un nivel (excluyendo saltos reales `skip`),
 * extrayendo fortalezas y habilidades en desarrollo estilo Thea ProgressSummary.
 */
export function computeLevelProgressSummary(params: {
  history: Array<{
    questionId: string;
    topic: string;
    level: number;
    isCorrect: boolean;
    score?: number;
    actionType?: 'answer' | 'give-up' | 'skip';
  }>;
  completedLevel: number;
  socraticMastery?: Record<string, { mastery: number; correctCount: number; errorCount: number }>;
}): LevelProgressSummary {
  const { history, completedLevel, socraticMastery } = params;
  const relevant = (history || []).filter(
    item => item && item.level === completedLevel && item.actionType !== 'skip'
  );

  let totalScore = 0;
  const topicAgg = new Map<string, { label: string; scoreSum: number; count: number; errors: number }>();

  for (const item of relevant) {
    const s =
      typeof item.score === 'number' && Number.isFinite(item.score)
        ? Math.min(1, Math.max(0, item.score))
        : item.isCorrect
        ? 1
        : 0;
    totalScore += s;

    const label = (item.topic || 'Conceptos Clave').trim();
    const key = normalizeTopicKey(label) || 'conceptos';
    const curr = topicAgg.get(key) || { label, scoreSum: 0, count: 0, errors: 0 };
    curr.scoreSum += s;
    curr.count += 1;
    if (!item.isCorrect || s < 0.75) {
      curr.errors += 1;
    }
    topicAgg.set(key, curr);
  }

  const strengthsList: Array<{ label: string; avg: number; count: number }> = [];
  const developingList: Array<{ label: string; avg: number; count: number }> = [];

  for (const entry of topicAgg.values()) {
    const avg = entry.count > 0 ? entry.scoreSum / entry.count : 0;
    if (avg >= 0.8 && entry.errors === 0) {
      strengthsList.push({ label: entry.label, avg, count: entry.count });
    } else if (avg < 0.75 || entry.errors > 0) {
      developingList.push({ label: entry.label, avg, count: entry.count });
    }
  }

  // Completar con señales acumuladas del motor socrático si no están ya listadas
  if (socraticMastery) {
    const listedKeys = new Set([
      ...strengthsList.map(x => normalizeTopicKey(x.label)),
      ...developingList.map(x => normalizeTopicKey(x.label)),
    ]);
    for (const [concept, data] of Object.entries(socraticMastery)) {
      const k = normalizeTopicKey(concept);
      if (!k || listedKeys.has(k)) continue;
      if (data.errorCount > 0 && data.mastery < 0.7) {
        developingList.push({ label: concept, avg: data.mastery, count: data.errorCount });
        listedKeys.add(k);
      } else if (data.correctCount >= 2 && data.mastery >= 0.75) {
        strengthsList.push({ label: concept, avg: data.mastery, count: data.correctCount });
        listedKeys.add(k);
      }
    }
  }

  strengthsList.sort((a, b) => b.avg - a.avg || b.count - a.count);
  developingList.sort((a, b) => a.avg - b.avg || b.count - a.count);

  const questionsAnswered = relevant.length;
  const averageAccuracyPercent =
    questionsAnswered > 0 ? Math.round((totalScore / questionsAnswered) * 100) : 100;

  return {
    completedLevel,
    questionsAnswered,
    averageAccuracyPercent,
    strengths: strengthsList.slice(0, 6).map(s => s.label),
    developingSkills: developingList.slice(0, 6).map(d => d.label),
  };
}

/**
 * Resuelve la dificultad objetivo combinando el modo elegido (`auto` o explícito),
 * el nivel actual (incluyendo Niveles 4+ en modo `hard`) y la progresión socrática.
 */
export function resolveAdaptiveDifficultyForMode(
  mode: 'auto' | 'easy' | 'medium' | 'hard',
  currentLevel: number,
  socraticComplexityLevel: 1 | 2 | 3
): 'easy' | 'medium' | 'hard' {
  if (mode !== 'auto') return mode;
  const target = adaptivePracticeLevel(currentLevel, socraticComplexityLevel);
  return target === 3 ? 'hard' : target === 2 ? 'medium' : 'easy';
}

export function adaptivePracticeLevel(level: number, complexity: 1 | 2 | 3): 1 | 2 | 3 {
  const target = Math.max(level, complexity || 1);
  return target >= 3 ? 3 : target >= 2 ? 2 : 1;
}

/**
 * Selecciona la pregunta menos recientemente vista usando un historial ordenado
 * del más reciente al más antiguo (`newestFirstHistoryIds[0]` = última respondida),
 * desempatando contra el anillo `recentShownIds` para no repetir preguntas recientes.
 */
export function pickLeastRecentlySeenQuestion<T extends { id: string }>(
  candidates: T[],
  newestFirstHistoryIds: string[],
  excludeId?: string,
  seenIds?: Set<string>,
  recentShownIds?: ReadonlySet<string> | string[]
): T | null {
  if (!candidates || candidates.length === 0) return null;
  const filtered = excludeId ? candidates.filter(c => c.id !== excludeId) : candidates;
  const pool = filtered.length > 0 ? filtered : candidates;

  const recentSet =
    recentShownIds instanceof Set
      ? recentShownIds
      : Array.isArray(recentShownIds)
      ? new Set(recentShownIds)
      : null;

  const notInRecent =
    recentSet && recentSet.size > 0
      ? pool.filter(c => !recentSet.has(c.id))
      : pool;
  const afterRecent = notInRecent.length > 0 ? notInRecent : pool;

  const unseenPool = seenIds ? afterRecent.filter(c => !seenIds.has(c.id)) : [];
  const evalPool = unseenPool.length > 0 ? unseenPool : afterRecent;

  let best = evalPool[0];
  let maxDistance = -1;
  for (const candidate of evalPool) {
    const idx = newestFirstHistoryIds.indexOf(candidate.id);
    // -1 significa que nunca aparece en el historial reciente -> máxima prioridad
    const distance = idx === -1 ? Number.MAX_SAFE_INTEGER : idx;
    if (distance > maxDistance) {
      maxDistance = distance;
      best = candidate;
    }
  }
  return best;
}

export interface QuestionPlayabilityParams {
  targetDifficulty: 'easy' | 'medium' | 'hard';
  requireExactDifficulty?: boolean;
  typeFilters?: Partial<SmartStudyTypeFilters>;
  selectedSectionIndices?: number[];
  getQuestionSectionIndex?: (q: Question) => number;
  isAnswered: (id: string) => boolean;
  isCorrectlyAnswered: (id: string) => boolean;
  isSkipped?: (id: string) => boolean;
}

/**
 * Predicado único de elegibilidad compartido entre `countEligibleUnseenQuestions`
 * y `resolveNextQuestion`. Jamás oculta preguntas no respondidas por `conceptMastery`.
 */
export function isQuestionPlayableInSession(
  q: Question | null | undefined,
  params: QuestionPlayabilityParams
): boolean {
  if (!q || !q.id || q.id === 'thea-placeholder-loading') return false;
  if (params.requireExactDifficulty !== false && (q.difficulty || 'easy') !== params.targetDifficulty) {
    return false;
  }
  if (params.typeFilters && !isQuestionAllowedByFilters(q, params.typeFilters)) return false;
  if (
    Array.isArray(params.selectedSectionIndices) &&
    params.selectedSectionIndices.length > 0 &&
    typeof params.getQuestionSectionIndex === 'function' &&
    !params.selectedSectionIndices.includes(params.getQuestionSectionIndex(q))
  ) {
    return false;
  }
  if (params.isAnswered(q.id) || params.isCorrectlyAnswered(q.id)) return false;
  if (params.isSkipped && params.isSkipped(q.id)) return false;
  return true;
}

/**
 * Degrada `conceptMastery >= 0.75` a una penalización suave de ordenamiento (+18)
 * en vez de un bloqueo duro que escondía preguntas inéditas al 84%-96% del nivel.
 */
export function computeConceptMasterySoftPenalty(
  topic: string | undefined,
  conceptMastery: Record<string, { mastery: number; status?: string }> | undefined,
  isRelatedFn: (a: string, b: string) => boolean
): number {
  return createMasteryPenalty(conceptMastery, isRelatedFn)(topic);
}

// Una sola lista por ronda. Sólo los temas dominados pueden afectar al orden.
export function createMasteryPenalty(
  conceptMastery: Record<string, { mastery: number; status?: string }> | undefined,
  isRelatedFn: (a: string, b: string) => boolean
) {
  const mastered = Object.keys(conceptMastery ?? {}).filter(key => {
    const value = conceptMastery?.[key];
    return value?.status === 'mastered' || (value?.mastery ?? 0) >= 0.75;
  });
  const penalties = new Map<string, number>();
  return (topic?: string): number => {
    if (!topic || !mastered.length) return 0;
    const cached = penalties.get(topic);
    if (cached !== undefined) return cached;
    const penalty = mastered.some(key => isRelatedFn(key, topic)) ? 18 : 0;
    penalties.set(topic, penalty);
    return penalty;
  };
}

/**
 * Hidrata el anillo anti-repetición y el mapa de último turno respondido/saltado
 * a partir del historial persistido (ordenado de más reciente a más antiguo) al recargar la app.
 */
export function hydrateAntiRepeatStateFromHistory(
  history: Array<{ questionId?: string }> | null | undefined,
  currentIndex: number,
  currentQuestionId?: string | null
): { lastShownIds: string[]; lastAnsweredTurnById: Map<string, number> } {
  const lastAnsweredTurnById = new Map<string, number>();
  const ringChrono: string[] = [];
  const safeCurrentIdx = Math.max(0, Math.floor(Number(currentIndex) || 0));

  if (Array.isArray(history) && history.length > 0) {
    history.forEach((item, idx) => {
      const qId = item?.questionId;
      if (!qId || qId === 'thea-placeholder-loading') return;
      if (!lastAnsweredTurnById.has(qId)) {
        lastAnsweredTurnById.set(qId, Math.max(0, safeCurrentIdx - 1 - idx));
      }
    });

    // Construir anillo cronológico (más antiguo -> más reciente) con hasta 7 previos + pregunta actual
    const recentUnique: string[] = [];
    for (const item of history) {
      const qId = item?.questionId;
      if (!qId || qId === 'thea-placeholder-loading' || qId === currentQuestionId) continue;
      if (!recentUnique.includes(qId)) {
        recentUnique.push(qId);
      }
      if (recentUnique.length >= 7) break;
    }
    for (let i = recentUnique.length - 1; i >= 0; i--) {
      ringChrono.push(recentUnique[i]);
    }
  }

  if (currentQuestionId && currentQuestionId !== 'thea-placeholder-loading') {
    const filtered = ringChrono.filter(id => id !== currentQuestionId);
    filtered.push(currentQuestionId);
    return { lastShownIds: filtered.slice(-8), lastAnsweredTurnById };
  }

  return { lastShownIds: ringChrono.slice(-8), lastAnsweredTurnById };
}

/**
 * Invariante dura anti-bucle para reapariciones de preguntas falladas:
 * exige estar fuera del anillo reciente y haber cumplido >= `minTurnGap` turnos.
 */
export function canServeFailedReviewNow(
  questionId: string,
  params: {
    currentTurn: number;
    lastShownIds: string[];
    lastAnsweredTurnById: ReadonlyMap<string, number>;
    minTurnGap?: number;
  }
): boolean {
  if (!questionId) return false;
  if (params.lastShownIds.includes(questionId)) return false;
  const minTurnGap = params.minTurnGap ?? 5;
  const lastTurn = params.lastAnsweredTurnById.get(questionId);
  if (lastTurn === undefined) return true;
  return params.currentTurn - lastTurn >= minTurnGap;
}

/**
 * Impide salir automáticamente de `thea-placeholder-loading` mostrando una pregunta ya respondida o saltada.
 */
export function canExitLoadingPlaceholderWithQuestion(
  candidate: Question | null | undefined,
  params: {
    isAnswered: (id: string) => boolean;
    isCorrectlyAnswered: (id: string) => boolean;
    isSkipped?: (id: string) => boolean;
  }
): boolean {
  if (!candidate || !candidate.id || candidate.id === 'thea-placeholder-loading') return false;
  if (params.isAnswered(candidate.id) || params.isCorrectlyAnswered(candidate.id)) return false;
  if (params.isSkipped && params.isSkipped(candidate.id)) return false;
  return true;
}

/**
 * Evita el bucle espalda con espalda cuando `errorQueue` tiene 1 solo elemento y el usuario falla:
 * si solo hay 1 ítem, sale del modo refuerzo y lo aplaza para reaparecer varios turnos después.
 */
export function rotateReinforcementQueueOnMiss(queue: Question[]): {
  nextQueue: Question[];
  stayInReinforcement: boolean;
  deferredQuestion: Question | null;
} {
  if (!Array.isArray(queue) || queue.length === 0) {
    return { nextQueue: [], stayInReinforcement: false, deferredQuestion: null };
  }
  if (queue.length === 1) {
    return {
      nextQueue: [],
      stayInReinforcement: false,
      deferredQuestion: queue[0],
    };
  }
  return {
    nextQueue: [...queue.slice(1), queue[0]],
    stayInReinforcement: true,
    deferredQuestion: null,
  };
}

function hasNormalizedQuestionId(idSet: Set<string> | undefined, id: string): boolean {
  if (!idSet || idSet.size === 0 || !id) return false;
  if (idSet.has(id)) return true;
  const normalized = id.replace(/^(?:tf-|sa-|mc-|dd-|drag-drop-)/, '');
  return normalized !== id && idSet.has(normalized);
}

/**
 * Determina si Smart Study debe esperar a que la IA genere un nuevo lote en lugar de
 * repetir en bucle preguntas ya respondidas o saltadas del pool disponible.
 */
export function shouldDeferToPrefetchInsteadOfRepeating<T extends { id: string }>(
  fallbackPool: T[],
  excludeQuestionId?: string,
  answeredIds?: Set<string>,
  skippedIds?: Set<string>
): boolean {
  if (!fallbackPool || fallbackPool.length === 0) return true;
  if (excludeQuestionId && fallbackPool.every(q => q.id === excludeQuestionId)) return true;
  const hasAnswered = Boolean(answeredIds && answeredIds.size > 0);
  const hasSkipped = Boolean(skippedIds && skippedIds.size > 0);
  if (hasAnswered || hasSkipped) {
    const allConsumed = fallbackPool.every(
      q => hasNormalizedQuestionId(answeredIds, q.id) || hasNormalizedQuestionId(skippedIds, q.id)
    );
    if (allConsumed) return true;
  }
  return false;
}

export interface MergeFreshGeneratedOptions {
  kitTitle?: string;
  targetDifficulty?: 'easy' | 'medium' | 'hard';
  eligibleAcademicChunkIds?: string[];
  desiredBatchSize?: number;
}

/**
 * Fusiona preguntas recién generadas con el banco existente SIN el recorte agresivo
 * que amputaba lotes de 8-10 a 2 preguntas cuando quedaban 1-2 fragmentos sin cubrir
 * o al cambiar de dificultad en la tuerca:
 * 1. Deduplicación semántica global contra TODO el kit (cero paráfrasis/duplicados).
 * 2. Diversidad intra-lote por fragmento (`computeMaxPerChunkForBatch`) respetada.
 * 3. Prioriza primero los fragmentos menos cubiertos en la dificultad activa (excluyendo portada/sílabo),
 *    sin descartar el resto del lote válido si son semánticamente distintos.
 */
export function mergeFreshGeneratedQuestions(
  candidates: Question[],
  existingQuestions: Question[],
  options: MergeFreshGeneratedOptions = {}
): Question[] {
  if (!Array.isArray(candidates) || candidates.length === 0) return [];

  // 1. Filtro semántico consciente de proposición/respuesta contra todo el banco previo
  const semanticallyUnique = deduplicateAndDiversifyQuestions(candidates, existingQuestions || [], {
    kitTitle: options.kitTitle,
  });
  // Red de seguridad de Nivel 2 (solo bancos grandes >= 20 preguntas): evita lotes 0% vacíos
  // cuando existen preguntas distintas de otro ángulo que no son paráfrasis ni comparten la misma respuesta.
  if (
    semanticallyUnique.length < Math.min(2, candidates.length) &&
    Array.isArray(existingQuestions) &&
    existingQuestions.length >= 20
  ) {
    const acceptedIds = new Set(semanticallyUnique.map(q => q.id));
    for (const cand of candidates) {
      if (!cand || acceptedIds.has(cand.id)) continue;
      const duplicatesExisting = existingQuestions.some(prev =>
        areQuestionsNearIdentical(cand, prev, options.kitTitle)
      );
      if (duplicatesExisting) continue;
      const duplicatesInBatch = semanticallyUnique.some(
        inBatch =>
          areQuestionsSemanticallyDuplicate(cand, inBatch, options.kitTitle) ||
          areQuestionsNearIdentical(cand, inBatch, options.kitTitle)
      );
      if (!duplicatesInBatch) {
        semanticallyUnique.push(cand);
        acceptedIds.add(cand.id);
      }
    }
  }
  if (semanticallyUnique.length === 0) return [];

  // 2. Ordenar priorizando fragmentos menos cubiertos en la dificultad objetivo (uncovered primero)
  const relevantExisting = options.targetDifficulty
    ? (existingQuestions || []).filter(q => (q.difficulty || 'easy') === options.targetDifficulty)
    : (existingQuestions || []);

  const existingChunkHits = new Map<string, number>();
  for (const q of relevantExisting) {
    if (q.sourceChunkId) {
      existingChunkHits.set(q.sourceChunkId, (existingChunkHits.get(q.sourceChunkId) || 0) + 1);
    }
  }

  const prioritized = semanticallyUnique
    .map((q, idx) => ({
      q,
      idx,
      hits: q.sourceChunkId ? (existingChunkHits.get(q.sourceChunkId) || 0) : 0,
    }))
    .sort((a, b) => a.hits - b.hits || a.idx - b.idx)
    .map(entry => entry.q);

  // 3. Tope intra-lote por fragmento (sobre chunks académicos elegibles, nunca sobre preguntas de otras dificultades)
  const academicChunkCount = Array.isArray(options.eligibleAcademicChunkIds) && options.eligibleAcademicChunkIds.length > 0
    ? new Set(options.eligibleAcademicChunkIds.filter(Boolean)).size
    : new Set(prioritized.map(q => q.sourceChunkId).filter((id): id is string => Boolean(id))).size;
  const desiredBatch = Math.max(1, options.desiredBatchSize || prioritized.length);
  const maxPerChunkInThisBatch = computeMaxPerChunkForBatch(academicChunkCount, desiredBatch);

  const intraBatchCounts = new Map<string, number>();
  const accepted: Question[] = [];
  const overflow: Question[] = [];

  for (const q of prioritized) {
    if (!q.sourceChunkId) {
      accepted.push(q);
      continue;
    }
    const usedInBatch = intraBatchCounts.get(q.sourceChunkId) || 0;
    if (usedInBatch < maxPerChunkInThisBatch) {
      intraBatchCounts.set(q.sourceChunkId, usedInBatch + 1);
      accepted.push(q);
    } else {
      overflow.push(q);
    }
  }

  // Si la mayoría vino del mismo chunk (ej. documento ultra corto o 1 sección pequeña) pero son semánticamente únicas,
  // no truncar por debajo de un lote saludable cuando había más preguntas válidas.
  const minHealthyFromCandidates = Math.min(semanticallyUnique.length, Math.min(6, desiredBatch));
  if (accepted.length < minHealthyFromCandidates && overflow.length > 0) {
    for (const extra of overflow) {
      if (accepted.length >= minHealthyFromCandidates) break;
      accepted.push(extra);
    }
  }

  return accepted;
}

export interface CountEligibleUnseenParams {
  questions: Question[];
  targetDifficulty: 'easy' | 'medium' | 'hard';
  typeFilters?: Partial<SmartStudyTypeFilters>;
  selectedSectionIndices?: number[];
  getQuestionSectionIndex?: (q: Question) => number;
  isAnswered: (id: string) => boolean;
  isCorrectlyAnswered: (id: string) => boolean;
  isSkipped?: (id: string) => boolean;
}

/**
 * Cuenta únicamente las preguntas realmente jugables y aún sin responder/saltar
 * que coinciden con la dificultad activa, los filtros de formato y las secciones seleccionadas.
 */
export function countEligibleUnseenQuestions(params: CountEligibleUnseenParams): number {
  const { questions } = params;
  if (!Array.isArray(questions) || questions.length === 0) return 0;

  let count = 0;
  for (const q of questions) {
    if (
      isQuestionPlayableInSession(q, {
        targetDifficulty: params.targetDifficulty,
        requireExactDifficulty: true,
        typeFilters: params.typeFilters,
        selectedSectionIndices: params.selectedSectionIndices,
        getQuestionSectionIndex: params.getQuestionSectionIndex,
        isAnswered: params.isAnswered,
        isCorrectlyAnswered: params.isCorrectlyAnswered,
        isSkipped: params.isSkipped,
      })
    ) {
      count++;
    }
  }
  return count;
}

export interface CalibrationDrawerDraft {
  difficultyMode: 'auto' | 'easy' | 'medium' | 'hard';
  targetLevel: 1 | 2 | 3;
  selectedSectionIndices: number[];
  customDirections: string;
  typeFilters: SmartStudyTypeFilters;
}

/**
 * Crea una copia aislada (borrador) de la configuración de Calibración Pedagógica
 * para impedir que editar opciones dentro del panel mute la sesión activa antes de pulsar "Generar".
 */
export function createCalibrationDraft(source: CalibrationDrawerDraft): CalibrationDrawerDraft {
  return {
    difficultyMode: source.difficultyMode,
    targetLevel: source.targetLevel,
    selectedSectionIndices: [...source.selectedSectionIndices],
    customDirections: source.customDirections,
    typeFilters: { ...source.typeFilters },
  };
}

/**
 * Alterna un formato de pregunta sobre un borrador inmutable asegurando que siempre quede al menos 1 activo.
 */
export function toggleTypeFilterInDraft(
  prev: SmartStudyTypeFilters,
  key: keyof SmartStudyTypeFilters
): SmartStudyTypeFilters {
  const candidate: SmartStudyTypeFilters = {
    ...prev,
    [key]: !prev[key],
  };
  const anyEnabled =
    candidate.multipleChoice ||
    candidate.trueFalse ||
    candidate.practical ||
    candidate.shortAnswer;
  return anyEnabled ? candidate : prev;
}

/**
 * Detecta si existen cambios pendientes en el borrador respecto a la configuración activa aplicada.
 */
export function hasCalibrationDraftChanges(
  live: CalibrationDrawerDraft,
  draft: CalibrationDrawerDraft
): boolean {
  if (live.difficultyMode !== draft.difficultyMode) return true;
  if (live.targetLevel !== draft.targetLevel) return true;
  if (live.customDirections.trim() !== draft.customDirections.trim()) return true;
  if (
    live.typeFilters.multipleChoice !== draft.typeFilters.multipleChoice ||
    live.typeFilters.trueFalse !== draft.typeFilters.trueFalse ||
    live.typeFilters.practical !== draft.typeFilters.practical ||
    live.typeFilters.shortAnswer !== draft.typeFilters.shortAnswer
  ) {
    return true;
  }
  const liveSecs = [...live.selectedSectionIndices].sort((a, b) => a - b);
  const draftSecs = [...draft.selectedSectionIndices].sort((a, b) => a - b);
  if (liveSecs.length !== draftSecs.length) return true;
  for (let i = 0; i < liveSecs.length; i++) {
    if (liveSecs[i] !== draftSecs[i]) return true;
  }
  return false;
}

export interface PrefetchDecisionInput {
  unseenInPoolCount: number;
  isPoolCompletelyExhausted: boolean;
  msSinceLastPrefetchAttempt: number;
  allRoutesInCooldown: boolean;
  isManualAction: boolean;
  autoBlocksGeneratedThisSession: number;
  maxAutoBlocksPerSession?: number; // default Infinity (continuo mientras el usuario siga estudiando)
  minUnseenBuffer?: number;         // default 5 (dispara el siguiente bloque al quedar <= 5 sin responder)
  minBackgroundSpacingMs?: number;  // default 3000
  exhaustedRetryFloorMs?: number;   // default 1500 (8000 si el intento previo fue 429)
  bypassSpacing?: boolean;          // true en cambio instantáneo de tuerca para arrancar precarga en 0ms
  bypassBuffer?: boolean;           // true tras confirmar "Generar" con cambio instantáneo para seguir generando en segundo plano
  isAlreadyInFlight?: boolean;
  lastAttemptFailedWith429?: boolean;
}

/**
 * Calcula cuántos ms faltan para poder disparar el siguiente prefetch automático.
 * Devuelve:
 * - `0` si puede ejecutarse inmediatamente.
 * - `> 0` si debe programarse un temporizador diferido al vencer el espaciado.
 * - `null` si NO corresponde precargar ahora (en vuelo, pausa por cuota, colchón suficiente o tope explícito).
 */
export function computePrefetchRetryDelayMs(input: PrefetchDecisionInput): number | null {
  if (input.isAlreadyInFlight) return null;
  if (input.allRoutesInCooldown && !input.isManualAction) return null;
  if (input.isManualAction) return 0;

  const maxAutoBlocks = input.maxAutoBlocksPerSession ?? Number.POSITIVE_INFINITY;
  const minUnseenBuffer = input.minUnseenBuffer ?? 5;
  const minBackgroundSpacingMs = input.minBackgroundSpacingMs ?? 3000;
  const exhaustedRetryFloorMs =
    input.exhaustedRetryFloorMs ?? (input.lastAttemptFailedWith429 ? 8000 : 1500);

  if (input.autoBlocksGeneratedThisSession >= maxAutoBlocks) return null;
  if (!input.bypassBuffer && !input.isPoolCompletelyExhausted && input.unseenInPoolCount > minUnseenBuffer) {
    return null;
  }

  if (input.bypassSpacing && !input.lastAttemptFailedWith429) {
    return 0;
  }

  const requiredSpacing = input.isPoolCompletelyExhausted
    ? exhaustedRetryFloorMs
    : minBackgroundSpacingMs;
  const elapsed = Number.isFinite(input.msSinceLastPrefetchAttempt)
    ? Math.max(0, input.msSinceLastPrefetchAttempt)
    : Number.POSITIVE_INFINITY;

  if (elapsed >= requiredSpacing) return 0;
  return Math.max(100, Math.ceil(requiredSpacing - elapsed));
}

/**
 * Compuerta pura estilo Thea para decidir cuándo disparar un lote de prefetch en Smart Study.
 * Mantiene un colchón continuo (dispara al quedar <= 5 sin responder), permite precarga inmediata
 * tras cambios en la tuerca y protege contra tormentas de llamadas o rutas en enfriamiento 429.
 */
export function shouldTriggerSmartStudyPrefetch(input: PrefetchDecisionInput): boolean {
  return computePrefetchRetryDelayMs(input) === 0;
}
