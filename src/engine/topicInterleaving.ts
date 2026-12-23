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
  'incorrecta', 'correctas', 'incorrectas', 'enunciado', 'enunciados', 'indica', 'senala',
  'marca', 'selecciona', 'respecto', 'acerca', 'funcion', 'proceso', 'principal', 'explica',
  'paciente', 'presenta', 'cuadro', 'caso', 'clinico', 'opcion', 'alternativa', 'falso',
  'verdadero', 'excepto', 'mejor', 'cada', 'segun', 'muestra', 'debido', 'asociado',
  'completa', 'espacios', 'blanco', 'termino', 'definicion', 'relacionado', 'pregunta'
]);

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
    result.add(w);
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

  // Comprobar coincidencia léxica entre el tema y el título global del kit
  let isKitTitleSubset = false;
  if (normKit && normTopic) {
    const kitWords = new Set(normKit.split(/\s+/).filter(w => w.length > 2));
    const topicWords = normTopic.split(/\s+/).filter(w => w.length > 2);
    if (topicWords.length > 0) {
      const matchCount = topicWords.filter(w => kitWords.has(w)).length;
      if (matchCount / topicWords.length >= 0.5) {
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
    // Si viene con formato "Tema: Subtema" o "2.3 Subtema", limpiar prefijos numéricos y viñetas
    const cleaned = rawTopic.replace(/^\d+(\.\d+)*\s*[-–—:]*\s*/, '').replace(/^[•●▪\s*-]+/, '').replace(/[•●▪]/g, '').trim();
    if (cleaned.length >= 4) {
      return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
    }
    return rawTopic;
  }

  // Si es genérico, clasificar mediante patrones académicos en el enunciado:
  const fullText = `${q.question || ''} ${q.explanation || ''}`.toLowerCase();

  if (/fisiopatol|patogen|hipergluc|resistencia\s+a\s+la\s+insulina|secrecion\s+pancreatica|celulas\s+beta/.test(fullText)) {
    return 'Fisiopatología & Patogénesis';
  }
  if (/metformin|biguanid|ampk|gluconeogenesis|lactica/.test(fullText)) {
    return 'Farmacología: Metformina (Biguanidas)';
  }
  if (/sulfonilurea|glibenclamid|glimepirid|glinida|sur-1|secretagogo/.test(fullText)) {
    return 'Farmacología: Secretagogos de Insulina';
  }
  if (/sglt-2|sglt2|glucosuria|empagliflozina|dapagliflozina/.test(fullText)) {
    return 'Farmacología: Inhibidores SGLT-2';
  }
  if (/glp-1|glp1|incretin|liraglutida|semaglutida|dpp-4|dpp4/.test(fullText)) {
    return 'Farmacología: Vía de Incretinas';
  }
  if (/prevencion|factores\s+de\s+riesgo|sedentarismo|obesidad|estilo\s+de\s+vida|dieta/.test(fullText)) {
    return 'Prevención & Factores de Riesgo';
  }
  if (/diagnostico|criterios|hba1c|hemoglobina\s+glicosilada|curva\s+de\s+tolerancia|glucosa\s+en\s+ayunas/.test(fullText)) {
    return 'Criterios Diagnósticos & Laboratorio';
  }
  if (/complicacion|retinopat|nefropat|neuropat|pie\s+diabetico|microangiopat|macroangiopat/.test(fullText)) {
    return 'Complicaciones Crónicas';
  }
  if (/cetoacidosis|estado\s+hiperosmolar|crisis\s+hiperglucemica/.test(fullText)) {
    return 'Complicaciones Agudas';
  }

  // Si ningún patrón predefinido coincide, inferir a partir de los tokens nucleares del enunciado
  const stemTokens = Array.from(extractQuestionStemTokens(q, kitTitle));
  if (stemTokens.length >= 2) {
    const w1 = stemTokens[0].charAt(0).toUpperCase() + stemTokens[0].slice(1);
    const w2 = stemTokens[1].charAt(0).toUpperCase() + stemTokens[1].slice(1);
    return `${w1} & ${w2}`;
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

    // 1. Penalización estricta por mismo subtema derivado
    const normRecentSubtopic = normalizeTopicKey(recent.subtopic || recent.topic);
    if (normCandidateSubtopic && normRecentSubtopic) {
      if (normCandidateSubtopic === normRecentSubtopic) {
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
    const sharedAllCount = countSharedTokens(candidateAllTokens, recent.allTokens);
    const jaccard = computeSemanticSimilarity(candidateAllTokens, recent.allTokens);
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
  // antes de los tokens verbales para no descartar ejercicios distintos del mismo tema.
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
    if (quantA.size > 0 && quantB.size > 0 && quantSim < 0.50) {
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

  if (stemJaccard >= 0.50) return true;
  if (sharedStem >= 3 && stemOverlapMin >= 0.62) return true;

  const coreA = extractCoreAndAnswerTokens(a, kitTitle);
  const coreB = extractCoreAndAnswerTokens(b, kitTitle);
  const sharedCore = countSharedTokens(coreA, coreB);
  const coreJaccard = computeSemanticSimilarity(coreA, coreB);
  const minCore = Math.min(coreA.size, coreB.size);
  const coreOverlapMin = minCore > 0 ? sharedCore / minCore : 0;

  if (coreJaccard >= 0.48) return true;
  if (sharedCore >= 4 && coreOverlapMin >= 0.65) return true;

  // Regla reforzada cuando ambas preguntas provienen del mismo fragmento (chunk)
  if (a.sourceChunkId && b.sourceChunkId && a.sourceChunkId === b.sourceChunkId) {
    const subA = normalizeTopicKey(deriveGranularSubtopic(a, kitTitle));
    const subB = normalizeTopicKey(deriveGranularSubtopic(b, kitTitle));
    if (subA.length >= 4 && subA === subB && sharedCore >= 2) return true;
    if (coreJaccard >= 0.34) return true;
    if (sharedStem >= 2 && stemOverlapMin >= 0.50) return true;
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
