import type { Question } from '../types';
import { compareQuantities, normalizeSymbols } from './answerEvidence';

function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\d]+/gu, ' ')
    .trim();
}

function contains(text: string, phrase: string): boolean {
  return !!phrase && (' ' + text + ' ').includes(' ' + phrase + ' ');
}

export function asksForException(stem: string): boolean {
  const prompt = fold(stem.slice(stem.lastIndexOf('¿') + 1));
  if (/^(?:por que|como|cuando|que ocurre si|que sucede si)\b/.test(prompt)) return false;
  return (
    /\b(?:fals[oa]s?|incorrect[oa]s?|equivocad[oa]s?|errone[oa]s?|impostor|excepto|salvo)\b/.test(prompt) ||
    /\bno (?:es|son|corresponde[n]?|pertenece[n]?|cumple[n]?|se asocia[n]?|forma[n]? parte|se incluye[n]?|se encuentra[n]?)\b/.test(
      prompt,
    )
  );
}

interface Relation {
  attribute: string;
  subject: string;
  value: string;
}

// Solo extraer relaciones explícitas. No inferir el valor por cercanía léxica.
// Agrupar hechos paralelos permite distinguir el atributo correcto de un vecino.
function relations(source: string): Relation[] {
  const rows: Relation[] = [];
  const clauses = source.split(
    /[;:,.!?\n]|(?:\s+(?:y|mientras que|pero)\s+)(?=(?:la|el|los|las)\s+[\p{L}]+\s+de)/iu,
  );
  for (const clause of clauses) {
    const text = fold(clause);
    const pair = text.match(
      /(?:^| )([a-z]{3,}) (?:de|del) ((?:[a-z0-9]+ ){1,5})(?:es|son|fue|era|equivale a|se llama|se denomina) (.+)$/,
    );
    const inverse = pair
      ? null
      : text.match(/^(.{2,60}?) (?:es|son|fue|era) (?:el|la|los|las) ([a-z]{3,}) (?:de|del) (.+)$/);
    if (!pair && !inverse) continue;
    const attribute = pair ? pair[1] : inverse![2];
    const subject = (pair ? pair[2] : inverse![3]).trim();
    const value = (pair ? pair[3] : inverse![1]).replace(/^(?:el|la|los|las) /, '');
    if (
      subject.length < 2 ||
      value.length < 2 ||
      value.split(' ').length > 7 ||
      /\b(?:no|ni|nunca|excepto)\b/.test(subject + ' ' + value)
    )
      continue;
    rows.push({ attribute, subject, value });
  }
  return rows;
}

function matchesAttribute(text: string, attribute: string): boolean {
  return contains(text, attribute) || contains(text, attribute + 's') || contains(text, attribute + 'es');
}

// Devolver undefined si no hay una proposición verificable, en lugar de
// confundir ausencia de información con falsedad.
function statementTruth(statement: string, rows: Relation[]): boolean | undefined {
  const text = fold(statement);
  const negative = /\bno (?:es|son|fue|era)\b/.test(text);
  const clean = text.replace(/\bno (?=es |son |fue |era )/, '');
  for (const row of rows) {
    const anchor =
      row.attribute +
      (contains(clean, row.attribute + ' del ' + row.subject) ? ' del ' : ' de ') +
      row.subject;
    if (!contains(clean, anchor)) continue;
    const predicate = clean.split(anchor)[1].trim();
    const right = predicate.match(/^(?:es|son|fue|era) (?:el |la |los |las )?(.+)$/)?.[1];
    const left = clean
      .split(anchor)[0]
      .trim()
      .match(/^(.+?) (?:es|son|fue|era)(?: el| la| los| las)?$/)?.[1];
    const value = right || left;
    if (!value) continue;
    const facts = rows.filter(
      (r) => r.attribute === row.attribute && (value === r.value || value.startsWith(r.value + ' y ')),
    );
    if (facts.some((r) => r.subject === row.subject)) return !negative;
    if (facts.length) return negative;
  }
  return undefined;
}

function orderingConflict(items: string[], source: string): boolean {
  const steps = source
    .split(/(?<=[.;!?])\s+|\n+/)
    .map(fold)
    .filter((s) =>
      /^(?:primero|primer paso|en primer lugar|segundo|tercero|despues|luego|a continuacion|por ultimo|finalmente|\d+ )\b/.test(
        s,
      ),
    );
  if (steps.length < items.length || items.length < 2) return false;
  const roots = (s: string) => new Set((s.match(/[a-z]{5,}/g) || []).map((w) => w.slice(0, 5)));
  const tokens = steps.map(roots);
  const positions: number[] = [];
  for (const item of items) {
    const words = [...roots(fold(item))];
    const scores = tokens.map((t) => words.filter((w) => t.has(w)).length);
    const best = Math.max(...scores);
    if (!best || best < words.length / 2 || scores.indexOf(best) !== scores.lastIndexOf(best)) return false;
    positions.push(scores.indexOf(best));
  }
  return (
    new Set(positions).size === items.length && positions.some((pos, i) => i > 0 && pos < positions[i - 1])
  );
}

export function hasEvidenceConflict(q: Question, source: string): boolean {
  const stem = fold(q.question);
  if (q.type === 'ordering') {
    return (
      !/\b(?:inverso|inversa|descendente|ultimo al primero)\b/.test(stem) &&
      orderingConflict(q.orderingItems || [], source)
    );
  }
  const rows = relations(source);
  const options = q.options || [];
  if (q.type === 'true-false') {
    const truth = statementTruth(q.question, rows);
    return truth !== undefined && truth !== (q.correctIndex === 0);
  }
  if (q.type === 'drag-drop') {
    const filled = (q.templateSentence || '').replace(
      /\{(\d+)\}/g,
      (_, n) => q.blanksCorrect?.[Number(n)] || '',
    );
    return filled.split(/\s+(?:y|pero)\s+|[;,]/i).some((s) => statementTruth(s, rows) === false);
  }
  if (q.type === 'matching') {
    return (q.matchingPairs || []).some(({ term, definition }) => {
      const key = fold(term);
      const value = fold(definition.split(/[,;:]/)[0]);
      return rows.some(
        (row) =>
          row.subject === key &&
          !contains(value, row.value) &&
          rows.some((r) => r.attribute === row.attribute && r.subject !== key && r.value === value),
      );
    });
  }
  const negative = asksForException(q.question);
  const multi = q.type === 'multi-select';
  const chosen = new Set(multi ? q.correctIndices : [q.correctIndex]);
  if (
    q.type !== 'short-answer' &&
    options.some((item, i) => options.some((other, j) => j < i && compareQuantities(item, other) === 'equal'))
  )
    return true;

  if (rows.length === 0) return false;
  if (q.type === 'short-answer' && statementTruth(q.idealAnswer || '', rows) === false) return true;
  const applicable = rows.filter((r) => matchesAttribute(stem, r.attribute));
  for (const [i, option] of options.entries()) {
    const truth = statementTruth(option, applicable);
    if (truth !== undefined && truth !== (chosen.has(i) !== negative)) return true;
  }
  const answers = q.type === 'short-answer' ? [fold(q.idealAnswer || '')] : options.map(fold);
  for (const attr of new Set(applicable.map((r) => r.attribute))) {
    const family = applicable.filter((r) => r.attribute === attr);
    const specific = family.filter((r) => contains(stem, r.subject));
    const relevant = specific.length ? specific : family;
    const valid = answers.map((a) => relevant.some((r) => a === r.value));
    if (q.type === 'short-answer') {
      if (
        specific.length &&
        !specific.some((r) => contains(answers[0], r.value)) &&
        family.some((r) => contains(answers[0], r.value))
      )
        return true;
      continue;
    }
    // Evitar exigir un conjunto cerrado ante una fuente parcial o una
    // pregunta con condiciones adicionales que distinguen opciones.
    if (!specific.length) {
      if (
        !multi &&
        !negative &&
        valid.length > 1 &&
        valid.every(Boolean) &&
        /\b(?:de un|de una|de algun|de alguna)\b/.test(stem)
      )
        return true;
      continue;
    }
    if (!valid.some(Boolean)) continue;
    const allKnown = answers.every((a) => family.some((r) => a === r.value));
    if (allKnown || (specific.length === 1 && !multi && !negative)) {
      if (valid.some((supported, i) => supported !== (chosen.has(i) !== negative))) return true;
    }
  }
  return false;
}

// Un nivel describe la operación solicitada, no la longitud ni la etiqueta del modelo.
export function isDirectRecall(q: Question): boolean {
  const text = fold(q.question);
  if (
    /\b(?:calcula|deduce|infiere|resuelve|predice|compara|justifica|analiza|aplica|consecuencia|porque|por que|hipotesis|si|caso|paciente)\b/.test(
      text,
    ) ||
    /[=√∫^$]/.test(q.question) ||
    asksForException(q.question)
  )
    return false;
  return (
    q.cognitiveAngle === 'definicion' ||
    q.cognitiveAngle === 'dato_exacto' ||
    (text.split(' ').length < 18 &&
      /^(?:que es|quien|cuando|cual es|como se llama|como se denomina|donde se|que nombre|que \w+ (?:es|fue|alberga|recibe|tiene))\b/.test(
        text,
      ))
  );
}

export function answerTextEqual(a: string, b: string): boolean {
  const numeric = compareQuantities(a, b);
  if (numeric !== 'unknown') return numeric === 'equal';
  const normalize = (s: string) => normalizeSymbols(s).toLowerCase().replace(/[.!]$/, '');
  return normalize(a) === normalize(b);
}
