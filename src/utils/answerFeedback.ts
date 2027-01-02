import type { Question } from '../types';
import { cleanExplanationBullet, isGenericBoilerplateBullet } from '../services/aiService';
import { fillTemplateBlanksOutsideMath } from './mathDomainDetector';
import { asksForException, answerTextEqual } from './questionEvidence';

export interface FeedbackAttempt {
  chosen?: string;
  multiple?: number[];
  pairs?: Record<string, string>;
  blanks?: (string | null)[];
  order?: number[];
  missed?: string[];
}

export function explanationAnswer(q: Question): string {
  switch (q.type) {
    case 'multi-select':
      return (q.correctIndices || [])
        .map((i) => q.options?.[i])
        .filter(Boolean)
        .join(' · ');
    case 'matching':
      return (q.matchingPairs || []).map((p) => p.term + ' → ' + p.definition).join(' • ');
    case 'ordering':
      return (q.orderingItems || []).join(' → ');
    case 'drag-drop':
      return fillTemplateBlanksOutsideMath(q.templateSentence || '', q.blanksCorrect || []);
    case 'short-answer':
      return q.idealAnswer || '';
    case 'true-false':
      return q.correctIndex === 0 ? 'Verdadero' : q.correctIndex === 1 ? 'Falso' : '';
    default:
      return q.correctIndex == null ? q.idealAnswer || '' : q.options?.[q.correctIndex] || '';
  }
}

const normalize = (s: string) => s.normalize('NFC').replace(/\s+/g, ' ').trim();
const fold = (s: string) => normalize(s).toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
const terms = (s: string) =>
  new Set(
    (fold(s).match(/[\p{L}\d]{3,}/gu) || []).filter(
      (w) =>
        !/^(?:los|las|una|que|del|con|por|para|como|cual|cuando|donde|respuesta|correcta|siguiente|opcion|esta|este|son|sus|sobre|tiene|segun|texto|material|entre|puede|debe|ese|esa|cada|mas|solo|porque)$/.test(
          w,
        ),
    ),
  );
const overlap = (a: Set<string>, b: Set<string>) => [...a].filter((word) => b.has(word)).length;

// No presentar como cita el texto libre del modelo. Usar solo el pasaje
// asociado y exigir coincidencia con la pregunta o la solución.
function evidence(q: Question, solution: string, chosen?: string): string | undefined {
  const source = normalize(q.sourceChunkText || '');
  if (!source) return;
  const quote = normalize(q.sourceExcerpt || '');
  const stem = terms(q.question);
  const answer = terms(q.type === 'true-false' || asksForException(q.question) ? '' : solution);
  let best = '';
  let score = 0;
  const sentences = source.split(/(?<=[.!?;])\s+/);
  if (quote && source.includes(quote)) sentences.unshift(quote);
  for (const sentence of sentences) {
    if (sentence.length < 12 || sentence.length > 420) continue;
    const tokens = terms(sentence);
    const stemHits = overlap(stem, tokens);
    const hits = overlap(answer, tokens);
    if (chosen) {
      if (chosen.length < 3 || chosen.length > 70 || !terms(chosen).size) continue;
      const normalized = (s: string) =>
        ' ' +
        fold(s)
          .replace(/[^\p{L}\d]+/gu, ' ')
          .trim() +
        ' ';
      if (!normalized(sentence).includes(normalized(chosen)) || !stemHits || hits) continue;
    } else if (!hits && (stemHits < 2 || (answer.size === 1 && q.type === 'multiple-choice'))) continue;
    const rank = hits * 3 + stemHits + Number(sentence === quote);
    if (rank > score) {
      best = sentence;
      score = rank;
    }
  }
  return best || undefined;
}

const refersToPosition = (text: string) =>
  /\b(?:[Oo]pci[oó]n|[Aa]lternativa|[Ii]nciso|[Ll]iteral|[Rr]espuesta)\s+["«(]?[A-E]\b/.test(text);

function correction(q: Question, attempt: FeedbackAttempt, solution: string): string | undefined {
  if (q.type === 'multi-select' && attempt.multiple && q.correctIndices) {
    const extra = attempt.multiple.filter((i) => !q.correctIndices!.includes(i)).map((i) => q.options?.[i]);
    const missing = q.correctIndices.filter((i) => !attempt.multiple!.includes(i)).map((i) => q.options?.[i]);
    return [
      extra.length ? 'Retira «' + extra.join('», «') + '».' : '',
      missing.length ? 'Te faltó incluir «' + missing.join('», «') + '».' : '',
    ]
      .filter(Boolean)
      .join(' ');
  }
  if (q.type === 'matching' && attempt.pairs) {
    const pair = q.matchingPairs?.find((p) => attempt.pairs?.[p.term] !== p.definition);
    if (pair) return 'Revisa la relación de «' + pair.term + '» con «' + pair.definition + '».';
  }
  if (q.type === 'ordering' && attempt.order?.length) {
    const i = attempt.order.findIndex((n, index) => n !== index);
    const step = q.orderingItems?.[i];
    if (step)
      return i
        ? 'Después de «' + q.orderingItems?.[i - 1] + '» viene «' + step + '».'
        : 'El primer paso es «' + step + '».';
  }
  if (q.type === 'drag-drop' && attempt.blanks) {
    const i =
      q.blanksCorrect?.findIndex((v, index) => !answerTextEqual(v, attempt.blanks?.[index] || '')) ?? -1;
    if (i >= 0) return 'En el hueco ' + (i + 1) + ' corresponde «' + q.blanksCorrect?.[i] + '».';
  }
  if (q.type === 'short-answer' && attempt.missed?.length)
    return 'Completa tu explicación con ' + attempt.missed.join(' y ') + '.';
  if (q.type && q.type !== 'multiple-choice') return;
  const chosen = attempt.chosen;
  const negative = asksForException(q.question);
  if (!chosen || !q.options?.includes(chosen) || chosen === solution) {
    if (negative && solution) return 'La pregunta pide la excepción. Identifícala en «' + solution + '».';
    return;
  }
  const choice = 'Elegiste «' + chosen.replace(/\.$/, '') + '». ';
  const reason = q.distractorFeedback?.find((item) => item.option === chosen)?.reason;
  if (reason && !refersToPosition(reason) && !isGenericBoilerplateBullet(reason))
    return choice + reason;
  if (negative) return choice + 'La excepción que se pide es «' + solution.replace(/\.$/, '') + '».';
  const contrast = evidence(q, solution, chosen);
  if (contrast)
    return 'Para distinguir «' + chosen + '», fíjate en este dato del material. «' + contrast + '»';
}

export function buildAnswerFeedback(q: Question, attempt: FeedbackAttempt = {}): string[] {
  const solution = explanationAnswer(q);
  const result: string[] = [];
  const add = (text?: string) => {
    if (!text || !text.trim()) return;
    const key = (s: string) =>
      normalize(s)
        .replace(/[«»"•]/g, '')
        .replace(/\.$/, '')
        .toLowerCase()
        .trim();
    if (result.some((r) => key(r) === key(text) || (key(text).length > 28 && key(r).includes(key(text)))))
      return;
    result.push(text.trim());
  };
  const candidates = [...(q.googleOverview?.bullets || []), ...(q.explanation || '').split(/\n+|•/)];
  const focus = terms([q.question, solution, q.topic, q.sourceExcerpt].filter(Boolean).join(' '));
  for (const raw of candidates) {
    if (typeof raw !== 'string') continue;
    const text = cleanExplanationBullet(raw.replace(/^\s*(?:>\s*|[-*]\s+|\d+[.)]\s+)/, ''));
    if (
      isGenericBoilerplateBullet(text) ||
      /^(?:fundamento documental|fundamento textual|búsqueda en google)\s*:/i.test(text)
    )
      continue;
    // Las letras dejan de identificar una alternativa tras el barajado.
    if (refersToPosition(text)) continue;
    if (focus.size && !overlap(focus, terms(text)) && !/[=√∫]/.test(text)) continue;
    add(text);
    if (result.length === 3) break;
  }
  const difference = correction(q, attempt, solution);
  if (difference) {
    if (result.length === 3) result.pop();
    add(difference);
  }
  if (result.length < 3) {
    const citation = evidence(q, solution);
    if (citation && !result.some((r) => fold(r).includes(fold(citation).replace(/\.$/, ''))))
      add('«' + citation + '»');
  }
  if (!result.length || (result.length === 1 && difference)) {
    if (solution && !difference?.includes(solution)) add(solution);
    if (!result.length) add('No hay una explicación verificable para esta pregunta.');
  }
  return result;
}
