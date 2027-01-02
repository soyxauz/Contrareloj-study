import type { Question } from '../types';

/**
 * Normaliza una etiqueta de tema eliminando tildes, signos de puntuación y espacios redundantes.
 */
export function normalizeTopicKey(topic?: string): string {
  if (!topic) return '';
  return topic
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // Quitar diacríticos/acentos
    .replace(/[^a-z0-9]/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

const TOPIC_STOPWORDS = new Set([
  'de', 'del', 'la', 'el', 'los', 'las', 'un', 'una', 'unos', 'unas',
  'en', 'por', 'para', 'con', 'sin', 'sobre', 'entre', 'hacia', 'desde',
  'y', 'e', 'o', 'u', 'a', 'al', 'se', 'su', 'sus', 'como', 'que',
]);

const CONFLICTING_TOPIC_QUALIFIER_GROUPS: RegExp[][] = [
  [/\bagud[oa]s?\b/, /\bcronic[oa]s?\b/],
  [/\bprimari[oa]s?\b/, /\bsecundari[oa]s?\b/, /\bterciari[oa]s?\b/],
  [/\bluminos[oa]s?\b|\bluminic[oa]s?\b/, /\boscur[oa]s?\b|\bcalvin\b/],
  [/\bizquierd[oa]s?\b/, /\bderech[oa]s?\b/],
  [/\bsuperior(?:es)?\b/, /\binferior(?:es)?\b/],
  [/\banterior(?:es)?\b/, /\bposterior(?:es)?\b/],
  [/\bintern[oa]s?\b|\bintracelular(?:es)?\b|\bendogen[oa]s?\b/, /\bextern[oa]s?\b|\bextracelular(?:es)?\b|\bexogen[oa]s?\b/],
  [/\bpositiv[oa]s?\b/, /\bnegativ[oa]s?\b/],
  [/\bdirect[oa]s?\b/, /\binvers[oa]s?\b|\bindirect[oa]s?\b/],
  [/\baerobi[oa]s?\b|\baerobic[oa]s?\b/, /\banaerobi[oa]s?\b|\banaerobic[oa]s?\b/],
  [/\bsistolic[oa]s?\b|\bsistole\b/, /\bdiastolic[oa]s?\b|\bdiastole\b/],
  [/\bactiv[oa]s?\b/, /\bpasiv[oa]s?\b/],
  [/\bventajas?\b|\bbeneficios?\b/, /\bdesventajas?\b|\blimitaciones?\b|\briesgos?\b/],
  [/\belementos?\b|\brequisitos?\b|\bcaracteristicas?\b|\bdefinicion\b/, /\bobligaciones?\b|\befectos?\b|\bconsecuencias?\b|\bextincion\b/],
  [
    /\bcausas?\b|\betiologia\b|\bfactores?\s+de\s+riesgo\b/,
    /\bdiagnostico\w*\b|\bcriterios?\b/,
    /\btratamiento\w*\b|\bterapia\w*\b|\bmanejo\b|\bfarmacolog\w*\b/,
    /\bcomplicaciones?\b|\bpronostico\b|\bprevencion\b|\bcontraindicaciones?\b/,
  ],
];

function extractTopicPartMarkers(normTopic: string): Set<string> {
  const markers = new Set<string>();
  const explicitPartRe = /\b(?:parte|tipo|fase|etapa|nivel|grado|ley|regla|capitulo|modulo|unidad|seccion|paso|estadio|clase)\s+([0-9]+|[ivx]+)\b/g;
  let m: RegExpExecArray | null;
  while ((m = explicitPartRe.exec(normTopic)) !== null) {
    markers.add(m[1]);
  }
  if (markers.size === 0) {
    const numMatches = normTopic.match(/\b\d+\b/g) || [];
    for (const n of numMatches) markers.add(n);
  }
  return markers;
}

function hasConflictingTopicQualifier(normA: string, normB: string): boolean {
  const partsA = extractTopicPartMarkers(normA);
  const partsB = extractTopicPartMarkers(normB);
  if (partsA.size > 0 && partsB.size > 0) {
    let anyShared = false;
    for (const p of partsA) {
      if (partsB.has(p)) anyShared = true;
    }
    if (!anyShared) return true;
  }

  for (const group of CONFLICTING_TOPIC_QUALIFIER_GROUPS) {
    let hitA = -1;
    let hitB = -1;
    for (let i = 0; i < group.length; i++) {
      if (group[i].test(normA)) hitA = hitA === -1 ? i : -2;
      if (group[i].test(normB)) hitB = hitB === -1 ? i : -2;
    }
    if (hitA >= 0 && hitB >= 0 && hitA !== hitB) {
      return true;
    }
  }
  return false;
}

/**
 * Determina si dos temas son idénticos o están estrechamente relacionados (mismo subtema/concepto),
 * evitando fusionar subtemas hermanos distintos (p. ej. "Parte 1" vs "Parte 2", "aguda" vs "crónica").
 */
export function isSameOrRelatedTopic(topicA?: string, topicB?: string): boolean {
  const normA = normalizeTopicKey(topicA);
  const normB = normalizeTopicKey(topicB);
  if (!normA || !normB) return false;
  if (normA === normB) return true;
  if (hasConflictingTopicQualifier(normA, normB)) return false;

  const tokensA = normA.split(' ').filter(w => w.length >= 3 && !TOPIC_STOPWORDS.has(w));
  const tokensB = normB.split(' ').filter(w => w.length >= 3 && !TOPIC_STOPWORDS.has(w));
  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  if (setA.size === 0 || setB.size === 0) return false;

  let shared = 0;
  for (const w of setA) {
    if (setB.has(w)) shared++;
  }
  const unionSize = setA.size + setB.size - shared;
  if (shared === setA.size && shared === setB.size) return true;

  // Subconjunto estricto (ej. "Teorema de Stokes" vs "Teorema de Stokes en superficies") con margen acotado
  const minSize = Math.min(setA.size, setB.size);
  const maxSize = Math.max(setA.size, setB.size);
  if (shared === minSize && minSize >= 2 && maxSize - minSize <= 2) {
    return true;
  }
  if (shared === 1 && minSize === 1 && maxSize === 2) {
    const onlyTok = minSize === setA.size ? tokensA[0] : tokensB[0];
    if (onlyTok.length >= 7) return true;
  }

  // Alta similitud simétrica (Jaccard >= 0.68 con al menos 2 tokens clave compartidos)
  const jaccard = unionSize > 0 ? shared / unionSize : 0;
  return shared >= 2 && jaccard >= 0.68;
}

/**
 * Comprueba si un tema candidato coincide con alguno de los temas recientemente vistos.
 */
export function isTopicInRecent(candidateTopic?: string, recentTopics: string[] = []): boolean {
  if (!candidateTopic || recentTopics.length === 0) return false;
  const normCand = normalizeTopicKey(candidateTopic);
  if (!normCand) return false;
  return recentTopics.some(rt => isSameOrRelatedTopic(normCand, rt));
}

/**
 * Motor Socrático y Algoritmo de Recuperación Activa (Active Recall)
 * Basado en la arquitectura adaptativa de Thea.study.
 *
 * Características:
 * 1. Medición de partida y calibración basal.
 * 2. Elevación en tiempo real de la complejidad (Bloom 1-2 -> 3-4 -> 5-6).
 * 3. Detección y registro de debilidades conceptuales inmediatas ante fallos.
 * 4. Espaciado dinámico intercalado (Interleaving) con reformulación desde otro ángulo cognitivo.
 */

export interface ConceptMastery {
  concept: string;
  mastery: number; // 0.0 (nulo) a 1.0 (dominio total)
  attempts: number;
  correctCount: number;
  errorCount: number;
  status: 'baseline' | 'learning' | 'weakness' | 'mastered';
  lastAttemptAt: number;
  historyOfAngles: string[];
}

export interface SocraticIntervention {
  id: string;
  concept: string;
  originalQuestionId: string;
  originalQuestionText: string;
  originalUserAnswer: string;
  scheduledAtQuestionIndex: number;
  reformulatedQuestion?: Question;
  status: 'pending' | 'ready' | 'completed';
}

export interface SocraticSessionProfile {
  kitId: string;
  conceptMastery: Record<string, ConceptMastery>;
  interventions: SocraticIntervention[];
  activeComplexityLevel: 1 | 2 | 3;
  baselineCompleted: boolean;
  consecutiveCorrect: number;
  totalQuestionsAnswered: number;
  totalErrorsEncountered: number;
  totalErrorsRecovered: number;
}

/**
 * Inicializa el perfil socrático a partir del kit y sus preguntas
 */
export function createInitialSocraticProfile(
  kitId: string,
  initialQuestions: Question[] = []
): SocraticSessionProfile {
  const conceptMastery: Record<string, ConceptMastery> = {};

  for (const q of initialQuestions) {
    const topic = q.topic || 'Conceptos Fundamentales';
    if (!conceptMastery[topic]) {
      conceptMastery[topic] = {
        concept: topic,
        mastery: 0.2, // Nivel inicial basal
        attempts: 0,
        correctCount: 0,
        errorCount: 0,
        status: 'baseline',
        lastAttemptAt: Date.now(),
        historyOfAngles: [],
      };
    }
  }

  return {
    kitId,
    conceptMastery,
    interventions: [],
    activeComplexityLevel: 1,
    baselineCompleted: false,
    consecutiveCorrect: 0,
    totalQuestionsAnswered: 0,
    totalErrorsEncountered: 0,
    totalErrorsRecovered: 0,
  };
}

/**
 * Procesa la respuesta del estudiante, actualiza el perfil de dominio y programa
 * intervenciones socráticas intercaladas cuando se comete un error.
 */
export function updateSocraticProfileOnAnswer(
  profile: SocraticSessionProfile,
  question: Question,
  isCorrect: boolean,
  userAnswer: string,
  currentIndex: number,
  poolSize?: number,
  options?: {
    score?: number;
    timeSpentSeconds?: number;
    actionType?: 'answer' | 'give-up';
    scheduleReformulation?: boolean;
  }
): {
  updatedProfile: SocraticSessionProfile;
  interventionScheduled?: SocraticIntervention;
  levelPromoted?: 1 | 2 | 3;
} {
  const nextProfile: SocraticSessionProfile = {
    ...profile,
    conceptMastery: { ...profile.conceptMastery },
    interventions: [...profile.interventions],
    totalQuestionsAnswered: profile.totalQuestionsAnswered + 1,
  };

  const topicKey = question.topic || 'Conceptos Fundamentales';
  const currentMastery = nextProfile.conceptMastery[topicKey] || {
    concept: topicKey,
    mastery: 0.2,
    attempts: 0,
    correctCount: 0,
    errorCount: 0,
    status: 'baseline',
    lastAttemptAt: Date.now(),
    historyOfAngles: [],
  };

  const attempts = currentMastery.attempts + 1;
  let newMasteryScore = currentMastery.mastery;
  let newStatus: ConceptMastery['status'] = currentMastery.status;
  let scheduled: SocraticIntervention | undefined = undefined;
  let levelPromoted: (1 | 2 | 3) | undefined = undefined;
  const numericScore = typeof options?.score === 'number' ? options.score : (isCorrect ? 1 : 0);
  const isPartialAttempt = !isCorrect && numericScore >= 0.35 && numericScore < 0.9;
  const isFastFluency = isCorrect && typeof options?.timeSpentSeconds === 'number' && options.timeSpentSeconds <= 10;

  // Si la pregunta respondida era una reformulación socrática, marcarla como completada
  // Filtrando únicamente intervenciones pendientes para que la 2ª repetición del mismo tema también se complete
  if (question.isSocraticReformulation) {
    if (isCorrect) {
      nextProfile.totalErrorsRecovered = profile.totalErrorsRecovered + 1;
    }
    let intIdx = nextProfile.interventions.findIndex(
      i => i.status !== 'completed' && Boolean(i.reformulatedQuestion && i.reformulatedQuestion.id === question.id)
    );
    if (intIdx === -1 && question.originalFailedQuestionId) {
      intIdx = nextProfile.interventions.findIndex(
        i => i.status !== 'completed' && i.originalQuestionId === question.originalFailedQuestionId
      );
    }
    if (intIdx === -1) {
      intIdx = nextProfile.interventions.findIndex(
        i => i.status !== 'completed' && isSameOrRelatedTopic(i.concept, question.topic)
      );
    }
    if (intIdx !== -1) {
      nextProfile.interventions[intIdx] = {
        ...nextProfile.interventions[intIdx],
        status: 'completed',
      };
    }
  }

  if (isCorrect) {
    nextProfile.consecutiveCorrect = profile.consecutiveCorrect + 1;
    newMasteryScore = Math.min(1.0, currentMastery.mastery + (isFastFluency ? 0.30 : 0.25));
    if (question.isSocraticReformulation || newMasteryScore >= 0.75) {
      newStatus = 'mastered';
    } else {
      newStatus = 'learning';
    }

    // Una respuesta correcta a la pregunta original también resuelve su repaso pendiente.
    nextProfile.interventions = nextProfile.interventions.map(item =>
      item.originalQuestionId === question.id && item.status !== 'completed'
        ? { ...item, status: 'completed' } : item);

    // La racha se mide entre conceptos. El dominio de cada tema guía su repaso,
    // sin exigir que la última pregunta de la racha sea de un tema ya visto.
    if (
      nextProfile.consecutiveCorrect >= 3 &&
      nextProfile.activeComplexityLevel < 3
    ) {
      const nextLevel = (nextProfile.activeComplexityLevel + 1) as 2 | 3;
      nextProfile.activeComplexityLevel = nextLevel;
      levelPromoted = nextLevel;
      nextProfile.consecutiveCorrect = 0; // Reiniciar racha para calibrar nuevo nivel
    }
  } else {
    // Manejo de Error (o acierto parcial): Se registra debilidad y se activa el protocolo socrático
    nextProfile.consecutiveCorrect = 0;
    nextProfile.totalErrorsEncountered = profile.totalErrorsEncountered + 1;
    const penaltyDelta = isPartialAttempt ? 0.15 : 0.35;
    newMasteryScore = Math.max(0.05, currentMastery.mastery - penaltyDelta);
    newStatus = isPartialAttempt ? 'learning' : 'weakness';

    // Sin presupuesto de IA, la cola local ya conserva la pregunta fallada.
    if (options?.scheduleReformulation !== false) {
      // A1: Programar reaparición intercalada con espaciado dinámico inteligente
      // Kits muy pequeños (< 8 preguntas): 4 a 5 preguntas de separación
      // Kits estándar (>= 8 preguntas): 8 a 10 preguntas de separación (curva pedagógica socrática solicitada)
      const isVerySmallKit = poolSize !== undefined && poolSize > 0 && poolSize < 8;
      const baseSpacing = isVerySmallKit ? Math.max(4, poolSize - 1) : 8;
      const jitter = isVerySmallKit ? (Math.random() < 0.5 ? 0 : 1) : Math.floor(Math.random() * 3); // 0, 1 o 2 -> 8, 9 u 10
      const targetSpacing = baseSpacing + jitter;

      // A3: Escalonamiento con amortiguador (buffer):
      // Dejar un mínimo de 3 preguntas normales entre intervenciones socráticas consecutivas
      // para evitar ráfagas de preguntas socráticas seguidas si el alumno comete varios fallos.
      const pendingInterventions = nextProfile.interventions.filter(
        i => i.status === 'pending' || i.status === 'ready'
      );
      const maxExistingScheduledIndex = pendingInterventions.length > 0
        ? Math.max(...pendingInterventions.map(i => i.scheduledAtQuestionIndex))
        : currentIndex;

      const scheduledIndex = Math.max(currentIndex + targetSpacing, maxExistingScheduledIndex + 3);
      const interventionId = `socr-int-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

      scheduled = {
        id: interventionId,
        concept: topicKey,
        originalQuestionId: question.id,
        originalQuestionText: question.question,
        originalUserAnswer: userAnswer,
        scheduledAtQuestionIndex: scheduledIndex,
        status: 'pending',
      };

      nextProfile.interventions.push(scheduled);
    }
  }

  nextProfile.conceptMastery[topicKey] = {
    ...currentMastery,
    mastery: parseFloat(newMasteryScore.toFixed(2)),
    attempts,
    correctCount: currentMastery.correctCount + (isCorrect ? 1 : 0),
    errorCount: currentMastery.errorCount + (isCorrect ? 0 : 1),
    status: newStatus,
    lastAttemptAt: Date.now(),
    historyOfAngles: question.socraticAngle
      ? [...currentMastery.historyOfAngles, question.socraticAngle]
      : currentMastery.historyOfAngles,
  };

  return {
    updatedProfile: nextProfile,
    interventionScheduled: scheduled,
    levelPromoted,
  };
}

/**
 * Obtiene la siguiente intervención socrática lista, respetando:
 * 1. scheduledAtQuestionIndex <= currentIndex
 * 2. Si se especifica excludeTopic, evitar presentar una intervención del mismo tema
 *    que la pregunta recién vista (garantiza variedad temática inmediata).
 */
export function resolveNextSocraticTarget(
  profile: SocraticSessionProfile,
  currentIndex: number,
  excludeTopic?: string
): SocraticIntervention | null {
  const readyInterventions = profile.interventions.filter(
    i => i.status === 'ready' && Boolean(i.reformulatedQuestion) && i.scheduledAtQuestionIndex <= currentIndex
  );

  if (readyInterventions.length === 0) return null;

  if (excludeTopic) {
    const nonMatching = readyInterventions.find(i => !isSameOrRelatedTopic(i.concept, excludeTopic));
    if (nonMatching) return nonMatching;
    // Si la única intervención lista coincide exactamente con el tema recién contestado,
    // postergarla para no repetir tema consecutivamente.
    return null;
  }

  return readyInterventions[0] || null;
}
