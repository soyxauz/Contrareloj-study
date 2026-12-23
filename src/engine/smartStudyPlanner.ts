import type { Question, SmartStudyTypeFilters } from '../types';
import { normalizeTopicKey } from './socraticEngine';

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
  if (evalResult.isCorrect || evalResult.similarity >= 80) return 'correct';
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
  if (currentLevel >= 3) return 'hard';
  if (currentLevel === 2) {
    return socraticComplexityLevel >= 3 ? 'hard' : 'medium';
  }
  return socraticComplexityLevel >= 2 ? 'medium' : 'easy';
}

/**
 * Selecciona la pregunta menos recientemente vista usando un historial ordenado
 * del más reciente al más antiguo (`newestFirstHistoryIds[0]` = última respondida).
 * Evita el bucle de repetir justo la pregunta recién respondida.
 */
export function pickLeastRecentlySeenQuestion<T extends { id: string }>(
  candidates: T[],
  newestFirstHistoryIds: string[],
  excludeId?: string,
  seenIds?: Set<string>
): T | null {
  if (!candidates || candidates.length === 0) return null;
  const filtered = excludeId ? candidates.filter(c => c.id !== excludeId) : candidates;
  const pool = filtered.length > 0 ? filtered : candidates;

  const unseenPool = seenIds ? pool.filter(c => !seenIds.has(c.id)) : [];
  const evalPool = unseenPool.length > 0 ? unseenPool : pool;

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

export interface PrefetchDecisionInput {
  unseenInPoolCount: number;
  isPoolCompletelyExhausted: boolean;
  msSinceLastPrefetchAttempt: number;
  allRoutesInCooldown: boolean;
  isManualAction: boolean;
  autoBlocksGeneratedThisSession: number;
  maxAutoBlocksPerSession?: number; // default 12
  minBackgroundSpacingMs?: number;  // default 25000
  exhaustedRetryFloorMs?: number;   // default 8000
  isAlreadyInFlight?: boolean;
  lastAttemptFailedWith429?: boolean;
}

/**
 * Compuerta pura estilo Thea para decidir cuándo disparar un lote de prefetch en Smart Study.
 * Protege contra tormentas de llamadas al abrir kits frescos, ráfagas en estado agotado y
 * solicitudes automáticas mientras todas las rutas de cuota están en enfriamiento.
 */
export function shouldTriggerSmartStudyPrefetch(input: PrefetchDecisionInput): boolean {
  if (input.isAlreadyInFlight) return false;
  if (input.allRoutesInCooldown && !input.isManualAction) return false;
  if (input.isManualAction) return true;

  const maxAutoBlocks = input.maxAutoBlocksPerSession ?? 12;
  const minBackgroundSpacingMs = input.minBackgroundSpacingMs ?? 25000;
  const exhaustedRetryFloorMs = input.exhaustedRetryFloorMs ?? 8000;

  if (input.autoBlocksGeneratedThisSession >= maxAutoBlocks) return false;
  if (!input.isPoolCompletelyExhausted && input.unseenInPoolCount > 2) return false;

  if (input.isPoolCompletelyExhausted) {
    if (input.lastAttemptFailedWith429) {
      return input.msSinceLastPrefetchAttempt >= exhaustedRetryFloorMs;
    }
    return input.msSinceLastPrefetchAttempt >= exhaustedRetryFloorMs;
  }

  return input.msSinceLastPrefetchAttempt >= minBackgroundSpacingMs;
}
