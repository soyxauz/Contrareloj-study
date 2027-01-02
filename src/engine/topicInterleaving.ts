import type { Question } from '../types';
import { normalizeTopicKey } from './socraticEngine';
import { splitTextAndMathSegments, repairJsonMangledLatex } from '../utils/mathDomainDetector';

// Conjunto exhaustivo de palabras vacías (stopwords) en español y términos genéricos de preguntas
const SPANISH_STOPWORDS = new Set([
  'de', 'la', 'que', 'el', 'en', 'y', 'a', 'los', 'del', 'se', 'las', 'por', 'un', 'para',
  'con', 'no', 'una', 'su', 'al', 'lo', 'como', 'mas', 'pero', 'sus', 'le', 'ya', 'o',
  'este', 'si', 'porque', 'esta', 'entre', 'cuando', 'muy', 'sin', 'sobre', 'tambien',
  'me', 'hasta', 'hay', 'donde', 'quien', 'desde', 'todo', 'nos', 'durante', 'todos',
  'uno', 'les', 'ni', 'contra', 'otros', 'ese', 'eso', 'ante', 'ellos', 'e', 'esto',
  'mi', 'antes', 'algunos', 'unos', 'yo', 'otro', 'otras', 'otra', 'tanto',
  'esa', 'estos', 'mucho', 'quienes', 'nada', 'muchos', 'cual', 'sea', 'poco', 'ella',
  'estar', 'estas', 'algunas', 'algo', 'nosotros', 'mis', 'tu', 'te', 'ti',
  'tus', 'ellas', 'nosotras', 'vosotros', 'vosotras', 'os', 'mio', 'mia', 'mios',
  'mias', 'tuyo', 'tuya', 'tuyos', 'tuyas', 'suyo', 'suya', 'suyos', 'suyas', 'nuestro',
  'nuestra', 'nuestros', 'nuestras', 'vuestro', 'vuestra', 'vuestros', 'vuestras',
  // Palabras genéricas de exámenes y preguntas:
  'cuales', 'siguiente', 'siguientes', 'afirmacion', 'afirmaciones', 'correcta',
  'incorrecta', 'correctas', 'incorrectas', 'correcto', 'incorrecto', 'enunciado', 'enunciados',
  'indica', 'indique', 'senala', 'senale', 'marca', 'marque', 'selecciona', 'seleccione',
  'identifica', 'identifique', 'menciona', 'mencione', 'describe', 'describa',
  'respecto', 'acerca', 'funcion', 'proceso', 'principal', 'principales', 'explica', 'explique',
  'establece', 'corresponde', 'produce', 'representa', 'denomina', 'caracteriza', 'consiste',
  'permite', 'exige', 'requiere', 'garantizar', 'garantiza', 'asegurar', 'asegura', 'sucede', 'varia',
  'paciente', 'presenta', 'cuadro', 'caso', 'clinico', 'opcion', 'opciones', 'alternativa', 'alternativas',
  'falso', 'verdadero', 'excepto', 'mejor', 'cada', 'segun', 'muestra', 'debido', 'asociado',
  'completa', 'espacios', 'blanco', 'termino', 'definicion', 'relacionado', 'relacion', 'consecuencia',
  'pregunta', 'preguntas', 'respuesta', 'respuestas'
]);

/**
 * Stemmer ligero de sufijos españoles para unificar variantes morfológicas
 * (ej. "inhibición"/"inhibir", "competitiva"/"competitivamente", "enzimática"/"enzima")
 * sin fusionar términos técnicos distintos.
 */
function stemSpanishConceptToken(word: string): string {
  if (word.length < 6 || /^\d+$/.test(word)) return word;
  const suffixRe =
    /(?:amientos|amiento|imientos|imiento|aciones|acion|iciones|icion|idades|idad|ivamente|amente|mente|aticos|aticas|atico|atica|ativos|ativas|ativo|ativa|itorios|itorias|itorio|itoria|adores|adoras|ador|adora|ancias|ancia|encias|encia|ismos|ismo|istas|ista|antes|ante|entes|ente|ibles|ible|ables|able|icos|icas|ico|ica|ivos|ivas|ivo|iva|ando|iendo|ados|adas|ado|ada|idos|idas|ido|ida|aron|ieron|aban|ian|ar|er|ir|es)$/;
  let stemmed = word.replace(suffixRe, '');
  if (stemmed.length < 4) stemmed = word;
  if (stemmed.length >= 6 && /[ao]s?$/.test(stemmed)) {
    const trimmedGender = stemmed.replace(/[ao]s?$/, '');
    if (trimmedGender.length >= 5) stemmed = trimmedGender;
  }
  return stemmed;
}

export interface QuestionSignature {
  id: string;
  topic: string;
  subtopic: string;
  stemTokens: Set<string>;
  allTokens: Set<string>;
  sourceChunkId?: string;
  sectionIndex?: number;
  pageOrSlide?: number;
}

/**
 * Normaliza y tokeniza un texto eliminando acentos, puntuación y stopwords.
 */
export function extractCleanTokens(text?: string, extraStopwords: Set<string> = new Set()): Set<string> {
  if (!text) return new Set();
  const normalized = normalizeTopicKey(text);
  const rawWords = normalized.split(/\s+/);
  const result = new Set<string>();

  for (const w of rawWords) {
    if (w.length < 3) continue; // Descartar palabras muy cortas
    if (SPANISH_STOPWORDS.has(w)) continue;
    if (extraStopwords.has(w)) continue;
    const stemmed = stemSpanishConceptToken(w);
    if (SPANISH_STOPWORDS.has(stemmed) || extraStopwords.has(stemmed)) continue;
    result.add(stemmed);
  }

  return result;
}

/**
 * Extrae las palabras clave del título del kit para evitar que el tema global
 * contamine la distinción entre subtemas específicos.
 */
export function extractKitContextStopwords(kitTitle?: string): Set<string> {
  if (!kitTitle) return new Set();
  const tokens = extractCleanTokens(kitTitle);
  return tokens;
}

/**
 * Extrae los tokens nucleares del enunciado (stem) de la pregunta.
 * Estos tokens definen directamente la intención cognitiva y el subtema específico evaluado.
 */
export function extractQuestionStemTokens(q: Question, kitTitle?: string): Set<string> {
  const kitStopwords = extractKitContextStopwords(kitTitle);
  const stemText = `${q.topic || ''} ${q.question || ''}`;
  return extractCleanTokens(stemText, kitStopwords);
}

/**
 * Extrae la huella conceptual semántica completa de una pregunta.
 */
export function extractQuestionSemanticTokens(q: Question, kitTitle?: string): Set<string> {
  const kitStopwords = extractKitContextStopwords(kitTitle);
  const tokens = new Set<string>();

  // 1. Extraer del tema y enunciado
  const stemTokens = extractQuestionStemTokens(q, kitTitle);
  stemTokens.forEach(t => tokens.add(t));

  // 2. Extraer de las opciones
  if (Array.isArray(q.options)) {
    for (const opt of q.options) {
      if (typeof opt === 'string') {
        const optTokens = extractCleanTokens(opt, kitStopwords);
        optTokens.forEach(t => tokens.add(t));
      }
    }
  }

  // 3. Extraer de la justificación / explicación
  if (q.explanation) {
    const expTokens = extractCleanTokens(q.explanation, kitStopwords);
    expTokens.forEach(t => tokens.add(t));
  }

  return tokens;
}

/**
 * Deduce un subtema granular limpio, elegante y representativo para la pregunta.
 * Si q.topic es genérico o replica el título del kit, extrae el núcleo conceptual del enunciado.
 */
export function deriveGranularSubtopic(q: Question, kitTitle?: string): string {
  const rawTopic = (q.topic || '').trim();
  const normKit = normalizeTopicKey(kitTitle);
  const normTopic = normalizeTopicKey(rawTopic);

  // Comprobar coincidencia léxica: solo considerar redundante si el 100% de las palabras
  // de `rawTopic` ya están contenidas en el título del kit (no borra subtemas diferenciadores
  // como "Primer Teorema Fundamental" dentro de "Teorema fundamental del cálculo").
  let isKitTitleSubset = false;
  if (normKit && normTopic) {
    const kitWords = new Set(normKit.split(/\s+/).filter(w => w.length > 2));
    const topicWords = normTopic.split(/\s+/).filter(w => w.length > 2);
    if (topicWords.length > 0 && topicWords.length <= kitWords.size) {
      const matchCount = topicWords.filter(w => kitWords.has(w)).length;
      if (matchCount === topicWords.length) {
        isKitTitleSubset = true;
      }
    }
  }

  const isGeneric = !rawTopic ||
    isKitTitleSubset ||
    normTopic === normKit ||
    normTopic === 'general' ||
    normTopic === 'conceptos clave' ||
    normTopic === 'conceptos fundamentales' ||
    normTopic === 'fundamentos';

  if (!isGeneric && rawTopic.length >= 4) {
    // Si viene con formato "2.3 Subtema", limpiar prefijos numéricos y viñetas
    const cleaned = rawTopic.replace(/^\d+(\.\d+)*\s*[-–—:]*\s*/, '').replace(/^[•●▪\s*-]+/, '').replace(/[•●▪]/g, '').trim();
    if (cleaned.length >= 4) {
      return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
    }
    return rawTopic;
  }

  // Fallback disciplinar neutral: usar consulta temática si aporta señal distinta al título
  const overviewQuery = (q.googleOverview?.query || '').trim();
  const normOverview = normalizeTopicKey(overviewQuery);
  if (
    overviewQuery.length >= 4 &&
    overviewQuery.length <= 48 &&
    normOverview &&
    normOverview !== normKit &&
    !/^(?:general|conceptos clave|conceptos fundamentales|fundamentos)$/.test(normOverview)
  ) {
    return overviewQuery.charAt(0).toUpperCase() + overviewQuery.slice(1);
  }

  const IMPERATIVE_NOISE = new Set([
    'calcula', 'calcular', 'resuelve', 'resolver', 'determina', 'determinar', 'halla', 'hallar',
    'deriva', 'derivar', 'integra', 'integrar', 'simplifica', 'evalua', 'factoriza', 'encuentra',
    'demuestra', 'convierte', 'balancea', 'identifica', 'selecciona', 'indica', 'senala', 'elige',
    'cual', 'cuales', 'valor', 'donde', 'resultado', 'siguiente', 'siguientes', 'enunciado',
  ]);
  const stemTokens = Array.from(extractQuestionStemTokens(q, kitTitle)).filter(
    tok => tok.length >= 4 && !IMPERATIVE_NOISE.has(tok)
  );
  if (stemTokens.length >= 2) {
    const w1 = stemTokens[0].charAt(0).toUpperCase() + stemTokens[0].slice(1);
    const w2 = stemTokens[1].charAt(0).toUpperCase() + stemTokens[1].slice(1);
    return `${w1} · ${w2}`;
  } else if (stemTokens.length === 1) {
    return stemTokens[0].charAt(0).toUpperCase() + stemTokens[0].slice(1);
  }

  return kitTitle ? kitTitle.trim() : 'Conceptos Clave';
}

/**
 * Calcula la similitud semántica (coeficiente de Jaccard) entre dos conjuntos de tokens conceptuales.
 */
export function computeSemanticSimilarity(tokensA: Set<string>, tokensB: Set<string>): number {
  if (tokensA.size === 0 || tokensB.size === 0) return 0;
  let shared = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) shared++;
  }
  const total = tokensA.size + tokensB.size - shared;
  return total > 0 ? shared / total : 0;
}

/**
 * Cuenta cuántos tokens conceptuales clave comparten dos preguntas.
 */
export function countSharedTokens(tokensA: Set<string>, tokensB: Set<string>): number {
  if (tokensA.size === 0 || tokensB.size === 0) return 0;
  let shared = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) shared++;
  }
  return shared;
}

/**
 * Calcula la penalización de intercalado (Interleaving Penalty) para una pregunta candidata
 * evaluada contra la ventana deslizante reciente de preguntas.
 * 
 * Reglas:
 * 1. Coincidencia de subtema: Penalización muy alta (25 pts * factor de cercanía temporal).
 * 2. Similitud semántica en el Stem (enunciado): Penalización fuerte (tokens nucleares).
 * 3. Factor de decaimiento temporal:
 *    - Pregunta inmediata anterior (distancia 1): peso 1.0 (máxima penalización).
 *    - Distancia 2: peso 0.8
 *    - Distancia 3: peso 0.6
 *    - Distancia 4: peso 0.4
 *    - Distancia 5: peso 0.2
 * 
 * Un puntaje de 0 significa que la pregunta candidata pertenece a un subtema y concepto 100% fresco.
 */
export interface CandidateInterleavingMeta {
  sourceChunkId?: string;
  sectionIndex?: number;
  pageOrSlide?: number;
}

type QuestionFeatures = Pick<QuestionSignature, 'stemTokens' | 'allTokens' | 'subtopic'>;

function readQuestionFeatures(q: Question, kitTitle: string): QuestionFeatures {
  return {
    stemTokens: extractQuestionStemTokens(q, kitTitle),
    allTokens: extractQuestionSemanticTokens(q, kitTitle),
    subtopic: deriveGranularSubtopic(q, kitTitle),
  };
}

// Una caché por banco validado y título. Nunca guardar puntuaciones, historial
// ni desempates, que dependen del turno. Una pregunta nueva usa su propia entrada.
export function createQuestionFeatureReader(kitTitle: string) {
  const cache = new WeakMap<Question, QuestionFeatures>();
  return (question: Question): QuestionFeatures => {
    let value = cache.get(question);
    if (!value) {
      value = readQuestionFeatures(question, kitTitle);
      cache.set(question, value);
    }
    return value;
  };
}

export function rankStudyQuestions(
  candidates: Question[],
  kitTitle: string,
  history: QuestionSignature[],
  getSection: (q: Question) => number,
  options: {
    windowSize?: number;
    priority?: (q: Question) => number;
    adjustment?: (q: Question, section: number) => number;
    randomizeTies?: boolean;
    readFeatures?: (q: Question) => QuestionFeatures;
  } = {}
): Question[] {
  const ranked = candidates.map(question => {
    const section = getSection(question);
    const features = history.length ? (options.readFeatures?.(question) ?? readQuestionFeatures(question, kitTitle)) : null;
    const penalty = !features ? 0 : calculateInterleavingPenalty(
      question, features.stemTokens, features.allTokens, features.subtopic,
      history, options.windowSize ?? 5, {
        sourceChunkId: question.sourceChunkId,
        sectionIndex: section,
        pageOrSlide: question.sourcePageOrSlide,
      }
    );
    return {
      question,
      priority: options.priority?.(question) ?? 0,
      penalty: penalty + (options.adjustment?.(question, section) ?? 0),
      tie: options.randomizeTies ? Math.random() : 0,
    };
  });
  ranked.sort((a, b) => a.priority - b.priority || a.penalty - b.penalty || a.tie - b.tie);
  return ranked.map(item => item.question);
}

export function calculateInterleavingPenalty(
  _candidate: Question,
  candidateStemTokens: Set<string>,
  candidateAllTokens: Set<string>,
  candidateSubtopic: string,
  recentHistory: QuestionSignature[],
  windowSize: number = 5,
  candidateMeta?: CandidateInterleavingMeta
): number {
  if (!recentHistory || recentHistory.length === 0) return 0;

  let totalPenalty = 0;
  const recentWindow = recentHistory.slice(-windowSize).reverse(); // Orden: [última pregunta, penúltima, ...]
  const normCandidateSubtopic = normalizeTopicKey(candidateSubtopic);
  const candChunkId = candidateMeta?.sourceChunkId ?? _candidate.sourceChunkId;
  const candSectionIdx = candidateMeta?.sectionIndex;
  const candPage = candidateMeta?.pageOrSlide ?? _candidate.sourcePageOrSlide;

  recentWindow.forEach((recent, index) => {
    const distance = index + 1; // 1 = pregunta anterior, 2 = hace dos preguntas, etc.
    const recencyWeight = Math.max(0.2, 1.2 - (distance * 0.2));

    // 0. Penalización fuerte por repetir fragmento (chunk), sección o página reciente
    if (candChunkId && recent.sourceChunkId && candChunkId === recent.sourceChunkId) {
      totalPenalty += 35.0 * recencyWeight;
    } else if (typeof candPage === 'number' && candPage > 0 && recent.pageOrSlide === candPage) {
      totalPenalty += 10.0 * recencyWeight;
    }
    if (typeof candSectionIdx === 'number' && candSectionIdx > 0 && recent.sectionIndex === candSectionIdx) {
      totalPenalty += 16.0 * recencyWeight;
    }

    // Un mismo mecanismo puede estar formulado como fisiopatología o patogénesis.
    // Exigir también conceptos compartidos evita agrupar patologías distintas.
    const sharedAllCount = countSharedTokens(candidateAllTokens, recent.allTokens);
    const relatedMechanisms = sharedAllCount >= 3 && (
      (candidateStemTokens.has('patogenesis') && recent.stemTokens.has('fisiopatolog')) ||
      (candidateStemTokens.has('fisiopatolog') && recent.stemTokens.has('patogenesis'))
    );

    // 1. Penalización estricta por mismo subtema derivado
    const normRecentSubtopic = normalizeTopicKey(recent.subtopic || recent.topic);
    if (normCandidateSubtopic && normRecentSubtopic) {
      if (normCandidateSubtopic === normRecentSubtopic || relatedMechanisms) {
        totalPenalty += 25.0 * recencyWeight;
      } else if (
        (normCandidateSubtopic.length >= 6 && normRecentSubtopic.includes(normCandidateSubtopic)) ||
        (normRecentSubtopic.length >= 6 && normCandidateSubtopic.includes(normRecentSubtopic))
      ) {
        totalPenalty += 15.0 * recencyWeight;
      }
    }

    // 2. Penalización por tokens nucleares del enunciado (Stem tokens)
    const sharedStemCount = countSharedTokens(candidateStemTokens, recent.stemTokens);
    if (sharedStemCount >= 2) {
      totalPenalty += (sharedStemCount * 6.0) * recencyWeight;
    } else if (sharedStemCount === 1) {
      totalPenalty += 3.0 * recencyWeight;
    }

    // 3. Penalización secundaria por tokens globales (opciones/explicación)
    const unionSize = candidateAllTokens.size + recent.allTokens.size - sharedAllCount;
    const jaccard = unionSize > 0 ? sharedAllCount / unionSize : 0;
    if (jaccard >= 0.35) {
      totalPenalty += (sharedAllCount * 1.5 + jaccard * 5.0) * recencyWeight;
    }
  });

  return totalPenalty;
}

/**
 * Comprueba si una pregunta está en "enfriamiento temático" (Cooldown Window)
 * respecto a las últimas `minDistance` preguntas.
 */
export function isQuestionThematicallyRecent(
  candidate: Question,
  candidateStemTokens: Set<string>,
  candidateAllTokens: Set<string>,
  candidateSubtopic: string,
  recentHistory: QuestionSignature[],
  minDistance: number = 4,
  candidateMeta?: CandidateInterleavingMeta
): boolean {
  if (!recentHistory || recentHistory.length === 0) return false;
  const penalty = calculateInterleavingPenalty(
    candidate,
    candidateStemTokens,
    candidateAllTokens,
    candidateSubtopic,
    recentHistory,
    minDistance,
    candidateMeta
  );
  // Un penalty >= 10.0 indica que pertenece al mismo subtema o tiene alta concentración temática
  return penalty >= 10.0;
}

function getEffectiveQuestionTextForDedup(q: Question): string {
  if (q.type === 'drag-drop' && q.templateSentence) {
    return `${q.templateSentence.replace(/\{\d+\}/g, ' ')} ${(q.blanksCorrect || []).join(' ')}`.trim();
  }
  if (q.type === 'matching' && Array.isArray(q.matchingPairs) && q.matchingPairs.length > 0) {
    return q.matchingPairs.map(p => `${p.term} ${p.definition}`).join(' ').trim();
  }
  if (q.type === 'ordering' && Array.isArray(q.orderingItems) && q.orderingItems.length > 0) {
    return `${q.question || ''} ${q.orderingItems.join(' ')}`.trim();
  }
  return (q.question || '').trim();
}

function extractCoreAndAnswerTokens(q: Question, kitTitle?: string): Set<string> {
  const kitStopwords = extractKitContextStopwords(kitTitle);
  const parts: string[] = [getEffectiveQuestionTextForDedup(q)];

  if (q.type === 'multiple-choice' && Array.isArray(q.options) && typeof q.correctIndex === 'number') {
    const correctOpt = q.options[q.correctIndex];
    if (correctOpt) parts.push(correctOpt);
  } else if (q.type === 'multi-select' && Array.isArray(q.options) && Array.isArray(q.correctIndices)) {
    for (const idx of q.correctIndices) {
      if (q.options[idx]) parts.push(q.options[idx]);
    }
  } else if (q.type === 'ordering' && Array.isArray(q.orderingItems)) {
    parts.push(q.orderingItems.join(' '));
  } else if (q.type === 'short-answer') {
    if (q.idealAnswer) parts.push(q.idealAnswer);
    if (Array.isArray(q.keyPoints)) parts.push(q.keyPoints.join(' '));
  }

  return extractCleanTokens(parts.join(' '), kitStopwords);
}

function normalizeMathExprForComparison(raw: string): string {
  return repairJsonMangledLatex(raw)
    .replace(/\$\$|\$|\\\(|\\\)|\\\[|\\\]/g, '')
    .replace(/\\(?:left|right|displaystyle|textstyle|quad|qquad|,|;|:|!)\b/g, '')
    .replace(/\\cdot\b/g, '*')
    .replace(/\\times\b/g, '*')
    .replace(/\s+/g, '')
    .replace(/\{([^{}]+)\}/g, '$1')
    .toLowerCase();
}

function getCorrectAnswerTextForMathSig(q: Question): string {
  if (q.type === 'multiple-choice' && Array.isArray(q.options) && typeof q.correctIndex === 'number') {
    return q.options[q.correctIndex] || '';
  }
  if (q.type === 'multi-select' && Array.isArray(q.options) && Array.isArray(q.correctIndices)) {
    return q.correctIndices.map(idx => q.options?.[idx] || '').filter(Boolean).join(' ');
  }
  if (q.type === 'short-answer') {
    return q.idealAnswer || '';
  }
  if (q.type === 'drag-drop' && Array.isArray(q.blanksCorrect)) {
    return q.blanksCorrect.join(' ');
  }
  return '';
}

function extractNormalizedMathExpressions(q: Question): string[] {
  const combined = `${getEffectiveQuestionTextForDedup(q)} ${getCorrectAnswerTextForMathSig(q)}`;
  const segs = splitTextAndMathSegments(repairJsonMangledLatex(combined));
  const out: string[] = [];
  for (const seg of segs) {
    if (seg.type === 'math') {
      const norm = normalizeMathExprForComparison(seg.value);
      if (norm.length >= 1) out.push(norm);
    }
  }
  return out;
}

function extractQuantitativeSignatureTokens(q: Question): Set<string> {
  const tokens = new Set<string>();
  const combined = repairJsonMangledLatex(
    `${getEffectiveQuestionTextForDedup(q)} ${getCorrectAnswerTextForMathSig(q)}`
  );

  for (const expr of extractNormalizedMathExpressions(q)) {
    tokens.add(`expr:${expr}`);
    const nums = expr.match(/\d+(?:[.,/]\d+)?/g);
    if (nums) nums.forEach(n => tokens.add(`n:${n}`));
    const alg = expr.match(/[a-z]\^\{?-?\d+\}?|[a-z]\([a-z]\)|[+-]?\d+[a-z]/gi);
    if (alg) alg.forEach(a => tokens.add(`a:${a.toLowerCase()}`));
  }

  const rawNums = combined.match(/\d+(?:[.,/]\d+)?/g);
  if (rawNums) rawNums.forEach(n => tokens.add(`n:${n}`));
  const rawAlg = combined.match(/[a-z]\s*\^\s*\{?-?\d+\}?|[a-z]\([a-z]\)|[+-]?\d+[a-z]/gi);
  if (rawAlg) rawAlg.forEach(a => tokens.add(`a:${a.replace(/\s+/g, '').toLowerCase()}`));

  return tokens;
}

function isConcreteMathExerciseQuestion(q: Question): boolean {
  const raw = repairJsonMangledLatex(
    `${getEffectiveQuestionTextForDedup(q)} ${getCorrectAnswerTextForMathSig(q)}`
  );
  const segs = splitTextAndMathSegments(raw);
  if (segs.some(s => s.type === 'math')) return true;
  const hasMathOp = /(?:\\(?:frac|dfrac|tfrac|sqrt|int|sum|lim|cdot|times)|[=^√∫∑])/.test(raw);
  return hasMathOp && /(?:\d|[a-z]\([a-z]\))/i.test(raw);
}

function extractAnswerOnlyTokens(q: Question, kitTitle?: string): Set<string> {
  const kitStopwords = extractKitContextStopwords(kitTitle);
  const type = q.type || 'multiple-choice';

  if (type === 'true-false') {
    const out = extractCleanTokens(q.question || '', kitStopwords);
    if (q.correctIndex === 0) out.add('pol_verdadero');
    else if (q.correctIndex === 1) out.add('pol_falso');
    return out;
  }
  if (type === 'multiple-choice' && Array.isArray(q.options) && typeof q.correctIndex === 'number') {
    return extractCleanTokens(q.options[q.correctIndex] || '', kitStopwords);
  }
  if (type === 'multi-select' && Array.isArray(q.options) && Array.isArray(q.correctIndices)) {
    const chosen = q.correctIndices.map(idx => q.options?.[idx] || '').filter(Boolean).join(' ');
    return extractCleanTokens(chosen, kitStopwords);
  }
  if (type === 'drag-drop' && Array.isArray(q.blanksCorrect)) {
    return extractCleanTokens(q.blanksCorrect.join(' '), kitStopwords);
  }
  if (type === 'matching' && Array.isArray(q.matchingPairs)) {
    return extractCleanTokens(
      q.matchingPairs.map(p => `${p.term} ${p.definition}`).join(' '),
      kitStopwords
    );
  }
  if (type === 'ordering' && Array.isArray(q.orderingItems) && q.orderingItems.length > 0) {
    const first = q.orderingItems[0] || '';
    const last = q.orderingItems[q.orderingItems.length - 1] || '';
    return extractCleanTokens(`${first} ${last}`, kitStopwords);
  }
  if (type === 'short-answer') {
    const text = `${q.idealAnswer || ''} ${Array.isArray(q.keyPoints) ? q.keyPoints.join(' ') : ''}`.trim();
    return extractCleanTokens(text, kitStopwords);
  }
  return new Set<string>();
}

function alphaCanonicalizeMathExpr(expr: string): string {
  // Reemplazar variables simbólicas de 1 letra fuera de comandos LaTeX por 'V'
  // para detectar equivalencia estructural de teoremas renombrados ($f'(c)=0$ == $g'(t)=0$)
  // preservando intactos comandos LaTeX, operadores y literales numéricos.
  return expr
    .replace(/\\([a-z]+)/g, '§$1§')
    .replace(/(?<![a-z§])[a-z](?![a-z§])/g, 'V')
    .replace(/§([a-z]+)§/g, '\\$1');
}

function extractNonTrivialMathNumbers(q: Question): Set<string> {
  const combined = repairJsonMangledLatex(
    `${getEffectiveQuestionTextForDedup(q)} ${getCorrectAnswerTextForMathSig(q)}`
  );
  const nums = combined.match(/\d+(?:[.,/]\d+)?/g) || [];
  const out = new Set<string>();
  for (const n of nums) {
    // '0' aislado en teoremas simbólicos ($f'(c)=0$) no distingue instancias numéricas por sí solo
    if (n !== '0') out.add(n);
  }
  return out;
}

function distinctNamedFacts(a: Question, b: Question): boolean {
  if (a.type !== 'multiple-choice' || b.type !== 'multiple-choice') return false;
  const names = (q: Question) => new Set((q.question.match(/\p{L}+/gu) || []).slice(1)
    .filter(w => /^\p{Lu}\p{Ll}{2,}$/u.test(w)).map(w => normalizeTopicKey(w)));
  const left = names(a);
  const right = names(b);
  if (![...left].some(n => !right.has(n)) || ![...right].some(n => !left.has(n))) return false;
  const answerA = normalizeTopicKey(getCorrectAnswerTextForMathSig(a));
  const answerB = normalizeTopicKey(getCorrectAnswerTextForMathSig(b));
  return !!answerA && !!answerB && answerA !== answerB &&
    !!a.options?.some(o => normalizeTopicKey(o) === answerB) &&
    !!b.options?.some(o => normalizeTopicKey(o) === answerA);
}

/**
 * Red de seguridad de Nivel 2 (bancos de >= 20 preguntas):
 * detecta únicamente preguntas casi idénticas o paráfrasis reales con el mismo objetivo de respuesta,
 * evitando descartar preguntas válidas de ángulos distintos sobre el mismo fragmento.
 */
export function areQuestionsNearIdentical(
  a: Question,
  b: Question,
  kitTitle?: string
): boolean {
  if (a.id && b.id && a.id === b.id) return true;

  const normStemA = normalizeTopicKey(getEffectiveQuestionTextForDedup(a));
  const normStemB = normalizeTopicKey(getEffectiveQuestionTextForDedup(b));
  if (normStemA.length >= 14 && normStemB.length >= 14) {
    if (normStemA === normStemB) return true;
    const minLen = Math.min(normStemA.length, normStemB.length);
    const maxLen = Math.max(normStemA.length, normStemB.length);
    if (minLen / maxLen >= 0.76 && (normStemA.includes(normStemB) || normStemB.includes(normStemA))) {
      return true;
    }
  }

  if (isConcreteMathExerciseQuestion(a) && isConcreteMathExerciseQuestion(b)) {
    const exprsA = extractNormalizedMathExpressions(a);
    const exprsB = extractNormalizedMathExpressions(b);
    const ansA = normalizeMathExprForComparison(getCorrectAnswerTextForMathSig(a));
    const ansB = normalizeMathExprForComparison(getCorrectAnswerTextForMathSig(b));
    const sameMathAns = ansA.length >= 1 && ansA === ansB;
    const mainExprA = exprsA.find(e => e.length >= 3);
    const exprSetB = new Set(exprsB);
    if (sameMathAns && ((mainExprA && exprSetB.has(mainExprA)) || exprsA.some(e => e.length >= 5 && exprSetB.has(e)))) {
      return true;
    }
  }

  if (distinctNamedFacts(a, b)) return false;

  const kitStopwords = extractKitContextStopwords(kitTitle);
  const stemTokensA = extractCleanTokens(`${a.topic || ''} ${getEffectiveQuestionTextForDedup(a)}`, kitStopwords);
  const stemTokensB = extractCleanTokens(`${b.topic || ''} ${getEffectiveQuestionTextForDedup(b)}`, kitStopwords);
  const stemJaccard = computeSemanticSimilarity(stemTokensA, stemTokensB);
  if (stemJaccard >= 0.58) return true;

  const ansTokensA = extractAnswerOnlyTokens(a, kitTitle);
  const ansTokensB = extractAnswerOnlyTokens(b, kitTitle);
  const ansJaccard = computeSemanticSimilarity(ansTokensA, ansTokensB);
  if (stemJaccard >= 0.42 && ansJaccard >= 0.55) return true;

  const typeA = a.type || 'multiple-choice';
  const typeB = b.type || 'multiple-choice';
  const isCrossTf = (typeA === 'true-false') !== (typeB === 'true-false');
  const sharedAns = countSharedTokens(ansTokensA, ansTokensB);
  const minAns = Math.min(ansTokensA.size, ansTokensB.size);
  if (isCrossTf && minAns >= 1 && sharedAns / minAns >= 0.85 && stemJaccard >= 0.40) {
    return true;
  }

  return false;
}

/**
 * Detecta si dos preguntas evalúan esencialmente el mismo concepto o hecho,
 * incluso cuando cambian de formato (p. ej. opción múltiple vs verdadero/falso vs completar huecos).
 */
export function areQuestionsSemanticallyDuplicate(
  a: Question,
  b: Question,
  kitTitle?: string
): boolean {
  if (a.id && b.id && a.id === b.id) return true;

  const normStemA = normalizeTopicKey(getEffectiveQuestionTextForDedup(a));
  const normStemB = normalizeTopicKey(getEffectiveQuestionTextForDedup(b));
  if (normStemA.length >= 14 && normStemB.length >= 14) {
    if (normStemA === normStemB) return true;
    const minLen = Math.min(normStemA.length, normStemB.length);
    const maxLen = Math.max(normStemA.length, normStemB.length);
    if (minLen / maxLen >= 0.78 && (normStemA.includes(normStemB) || normStemB.includes(normStemA))) {
      return true;
    }
  }

  // En ejercicios matemáticos concretos, comparar fórmulas y literales numéricos
  // antes de los tokens verbales para no descartar ejercicios distintos del mismo tema,
  // pero SIN dejar pasar preguntas conceptuales del mismo teorema solo por renombrar variables ($f(a)=f(b)$ vs $g(p)=g(q)$).
  if (isConcreteMathExerciseQuestion(a) && isConcreteMathExerciseQuestion(b)) {
    const exprsA = extractNormalizedMathExpressions(a);
    const exprsB = extractNormalizedMathExpressions(b);
    const quantA = extractQuantitativeSignatureTokens(a);
    const quantB = extractQuantitativeSignatureTokens(b);
    const quantSim = computeSemanticSimilarity(quantA, quantB);

    const ansA = normalizeMathExprForComparison(getCorrectAnswerTextForMathSig(a));
    const ansB = normalizeMathExprForComparison(getCorrectAnswerTextForMathSig(b));
    const sameAnswer = ansA.length >= 1 && ansA === ansB;

    const mainExprA = exprsA.find(e => e.length >= 3);
    const exprSetB = new Set(exprsB);
    const sharesMainFormula = Boolean(
      (mainExprA && exprSetB.has(mainExprA)) ||
      exprsA.some(e => e.length >= 5 && exprSetB.has(e))
    );

    if (sharesMainFormula && (sameAnswer || quantSim >= 0.72)) {
      return true;
    }

    const alphaSetA = new Set(exprsA.filter(e => e.length >= 3).map(alphaCanonicalizeMathExpr));
    const alphaSetB = new Set(exprsB.filter(e => e.length >= 3).map(alphaCanonicalizeMathExpr));
    const alphaSim = computeSemanticSimilarity(alphaSetA, alphaSetB);
    const nonTrivialNumsA = extractNonTrivialMathNumbers(a);
    const nonTrivialNumsB = extractNonTrivialMathNumbers(b);
    const hasDistinctConcreteCalculation =
      nonTrivialNumsA.size > 0 &&
      nonTrivialNumsB.size > 0 &&
      alphaSim < 0.75;

    // Solo omitir dedup verbal si son cálculos numéricos con estructura matemática distinta (no teoremas simbólicos renombrados)
    if (hasDistinctConcreteCalculation && quantA.size > 0 && quantB.size > 0 && quantSim < 0.50) {
      return false;
    }
  }

  const kitStopwords = extractKitContextStopwords(kitTitle);
  const stemTokensA = extractCleanTokens(`${a.topic || ''} ${getEffectiveQuestionTextForDedup(a)}`, kitStopwords);
  const stemTokensB = extractCleanTokens(`${b.topic || ''} ${getEffectiveQuestionTextForDedup(b)}`, kitStopwords);
  const sharedStem = countSharedTokens(stemTokensA, stemTokensB);
  const stemJaccard = computeSemanticSimilarity(stemTokensA, stemTokensB);
  const minStem = Math.min(stemTokensA.size, stemTokensB.size);
  const stemOverlapMin = minStem > 0 ? sharedStem / minStem : 0;

  if (distinctNamedFacts(a, b)) return false;
  if (stemJaccard >= 0.52) return true;
  if (sharedStem >= 4 && stemOverlapMin >= 0.68) return true;

  const ansA = extractAnswerOnlyTokens(a, kitTitle);
  const ansB = extractAnswerOnlyTokens(b, kitTitle);
  const sharedAns = countSharedTokens(ansA, ansB);
  const ansJaccard = computeSemanticSimilarity(ansA, ansB);
  const minAns = Math.min(ansA.size, ansB.size);
  const typeA = a.type || 'multiple-choice';
  const typeB = b.type || 'multiple-choice';
  const isCrossTf = (typeA === 'true-false') !== (typeB === 'true-false');
  const sameTargetAnswer =
    ansJaccard >= 0.50 ||
    (sharedAns >= 2 && minAns > 0 && sharedAns / minAns >= 0.60) ||
    (isCrossTf && minAns >= 1 && sharedAns / minAns >= 0.85);

  const coreA = extractCoreAndAnswerTokens(a, kitTitle);
  const coreB = extractCoreAndAnswerTokens(b, kitTitle);
  const coreJaccard = computeSemanticSimilarity(coreA, coreB);

  if (coreJaccard >= 0.54) return true;
  if (sameTargetAnswer && (stemJaccard >= 0.36 || (sharedStem >= 3 && stemOverlapMin >= 0.55))) {
    return true;
  }

  // Regla consciente de proposición/respuesta en el mismo fragmento (chunk):
  // evita la guillotina de 2 sustantivos del tema que destruía lotes enteros a las ~42 preguntas
  if (a.sourceChunkId && b.sourceChunkId && a.sourceChunkId === b.sourceChunkId) {
    if (sameTargetAnswer && (stemJaccard >= 0.30 || (sharedStem >= 2 && stemOverlapMin >= 0.50))) {
      return true;
    }
    const typeA = a.type || 'multiple-choice';
    const typeB = b.type || 'multiple-choice';
    if (typeA === 'true-false' && typeB === 'true-false' && a.correctIndex === b.correctIndex && stemJaccard >= 0.40) {
      return true;
    }
    if (coreJaccard >= 0.48 && sameTargetAnswer) {
      return true;
    }
  }

  return false;
}

/**
 * Filtra candidatos eliminando duplicados semánticos (contra `existing` y entre sí)
 * y aplicando cupo estricto por fragmento (`maxPerChunk`) y por subtema (`maxPerSubtopic`).
 */
export function deduplicateAndDiversifyQuestions(
  candidates: Question[],
  existing: Question[] = [],
  options?: {
    kitTitle?: string;
    maxPerChunk?: number;
    maxPerSubtopic?: number;
  }
): Question[] {
  if (!candidates || candidates.length === 0) return [];

  const chunkCounts = new Map<string, number>();
  const subtopicCounts = new Map<string, number>();
  const comparisonPool: Question[] = [...existing];

  for (const q of existing) {
    if (q.sourceChunkId) {
      chunkCounts.set(q.sourceChunkId, (chunkCounts.get(q.sourceChunkId) || 0) + 1);
    }
    const subKey = normalizeTopicKey(deriveGranularSubtopic(q, options?.kitTitle));
    if (subKey.length >= 4) {
      subtopicCounts.set(subKey, (subtopicCounts.get(subKey) || 0) + 1);
    }
  }

  const accepted: Question[] = [];
  for (const candidate of candidates) {
    if (comparisonPool.some(prev => areQuestionsSemanticallyDuplicate(candidate, prev, options?.kitTitle))) {
      continue;
    }

    if (options?.maxPerChunk && options.maxPerChunk > 0 && candidate.sourceChunkId) {
      if ((chunkCounts.get(candidate.sourceChunkId) || 0) >= options.maxPerChunk) {
        continue;
      }
    }

    const subKey = normalizeTopicKey(deriveGranularSubtopic(candidate, options?.kitTitle));
    if (options?.maxPerSubtopic && options.maxPerSubtopic > 0 && subKey.length >= 4) {
      if ((subtopicCounts.get(subKey) || 0) >= options.maxPerSubtopic) {
        continue;
      }
    }

    accepted.push(candidate);
    comparisonPool.push(candidate);

    if (candidate.sourceChunkId) {
      chunkCounts.set(candidate.sourceChunkId, (chunkCounts.get(candidate.sourceChunkId) || 0) + 1);
    }
    if (subKey.length >= 4) {
      subtopicCounts.set(subKey, (subtopicCounts.get(subKey) || 0) + 1);
    }
  }

  return accepted;
}

/**
 * Intercala preguntas mediante round-robin determinista por sección y fragmento,
 * evitando preguntas consecutivas del mismo segmento o chunk siempre que existan alternativas.
 */
export function interleaveQuestionsBySectionAndChunk(
  questions: Question[],
  getSectionKey?: (q: Question) => string | number,
  options?: { randomizeBucketOrder?: boolean }
): Question[] {
  if (!questions || questions.length <= 2) return questions ? [...questions] : [];

  const bucketsMap = new Map<string, Question[]>();
  for (const q of questions) {
    const rawKey = getSectionKey
      ? getSectionKey(q)
      : (q.sourcePageOrSlide ?? q.sourceChunkId ?? q.topic ?? 'default');
    const key = String(rawKey);
    const arr = bucketsMap.get(key);
    if (arr) {
      arr.push(q);
    } else {
      bucketsMap.set(key, [q]);
    }
  }

  const buckets = Array.from(bucketsMap.entries()).map(([key, items]) => {
    const ordered = [...items];
    if (options?.randomizeBucketOrder && ordered.length > 1) {
      const shift = Math.floor(Math.random() * ordered.length);
      ordered.push(...ordered.splice(0, shift));
    }
    return { key, items: ordered };
  });

  if (options?.randomizeBucketOrder && buckets.length > 1) {
    const shift = Math.floor(Math.random() * buckets.length);
    buckets.push(...buckets.splice(0, shift));
  }

  const result: Question[] = [];
  let lastBucketKey = '';
  let lastChunkId = '';
  let secondLastChunkId = '';
  let lastDifficulty = '';

  while (result.length < questions.length) {
    const nonEmpty = buckets.filter(b => b.items.length > 0);
    if (nonEmpty.length === 0) break;

    let bestBucket = nonEmpty[0];
    let bestPickIdx = 0;
    let bestScore = -Infinity;

    for (const bucket of nonEmpty) {
      // Evaluar hasta las primeras 3 preguntas pendientes dentro del bucket para evitar repetir chunk o dificultad
      const lookahead = Math.min(bucket.items.length, 3);
      for (let idx = 0; idx < lookahead; idx++) {
        const cand = bucket.items[idx];
        const candChunk = cand.sourceChunkId || '';
        const candDiff = cand.difficulty || 'easy';
        let score = bucket.items.length * 10;

        if (bucket.key !== lastBucketKey) score += 1000;
        if (!candChunk || candChunk !== lastChunkId) score += 500;
        if (!candChunk || candChunk !== secondLastChunkId) score += 120;
        if (candDiff !== lastDifficulty) score += 40;
        score -= idx * 2;

        if (score > bestScore) {
          bestScore = score;
          bestBucket = bucket;
          bestPickIdx = idx;
        }
      }
    }

    const [picked] = bestBucket.items.splice(bestPickIdx, 1);
    result.push(picked);
    lastBucketKey = bestBucket.key;
    secondLastChunkId = lastChunkId;
    lastChunkId = picked.sourceChunkId || '';
    lastDifficulty = picked.difficulty || 'easy';
  }

  return result;
}
