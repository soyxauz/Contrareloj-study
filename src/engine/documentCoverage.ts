import type { DocumentChunk, Question } from '../types';

export interface CoverageUnit {
  id: string;
  source: DocumentChunk;
  text: string;
}

const limit = 1150;
// Dividir primero por tema y luego por frases. Los cortes sucesivos avanzan
// desde el último carácter consumido, sin muestrear ni omitir el centro.
function splitPassages(text: string): string[] {
  const result: string[] = [];
  // Títulos Markdown, epígrafes numerados, temas en mayúsculas y glosarios.
  const headings =
    /(?=^(?:#{1,6}[ \t]+|(?:[Tt]ema|[Cc]apítulo|[Uu]nidad|[Mm]ódulo|[Ll]ección|[Ss]ección)[ \t]+\d+\b|\d+(?:\.\d+)*[.)]?[ \t]+\p{Lu}|\*\*[^*\n]{3,70}\*\*|\p{Lu}[\p{Lu} \t-]{5,65}$|\p{Lu}[\p{L} -]{2,48}:[ \t]+\p{L}))/gmu;
  let prefix = '';
  for (const section of text.split(headings)) {
    const body = (prefix + section).trim();
    if (!body) continue;
    // Una etiqueta de página aislada acompaña al primer tema.
    if (
      /^\[(?:Página|Diapositiva) \d+\]$/i.test(body) ||
      (/^#{1,6}[ \t]+[^\n]+$/.test(body) && !/[.:!?]$/.test(body))
    ) {
      prefix = body + '\n';
      continue;
    }
    prefix = '';
    let offset = 0;
    while (body.length - offset > limit) {
      const remaining = body.length - offset;
      const size = remaining < limit + 240 ? Math.ceil(remaining / 2) : limit;
      const part = body.slice(offset, offset + size);
      const ends = [...part.matchAll(/[.!?;]\s+|\n+/g)];
      const boundary = ends.at(-1);
      let length =
        boundary && boundary.index > size * 0.55
          ? boundary.index + boundary[0].length
          : part.lastIndexOf(' ');
      if (length < size * 0.5) length = size;
      const slice = body.slice(offset, offset + length).trim();
      if (slice) result.push(slice);
      offset += length;
    }
    const last = body.slice(offset).trim();
    if (last) result.push(last);
  }
  if (prefix.trim()) result.push(prefix.trim());
  return result;
}

export function indexDocument(chunks: DocumentChunk[], exclude: (chunk: DocumentChunk) => boolean) {
  const units: CoverageUnit[] = [];
  const all: CoverageUnit[] = [];
  for (const source of chunks) {
    if (!source.text?.trim()) continue;
    const passages = splitPassages(source.text);
    for (const [i, text] of passages.entries()) {
      const unit = { source, text, id: source.id + '~' + i };
      all.push(unit);
      const title = text.match(/^#{1,6}[ \t]+([^\n]+)/m)?.[1];
      if (!exclude({ ...source, text, heading: title || source.heading })) units.push(unit);
    }
  }
  return { all, units };
}

export function coverageUnits(chunks: DocumentChunk[], exclude: (chunk: DocumentChunk) => boolean) {
  return indexDocument(chunks, exclude).units;
}

// El progreso procede de las preguntas que realmente sobrevivieron a la
// validación y al guardado. Una asignación de la IA nunca basta por sí sola.
export function pendingCoverage(units: CoverageUnit[], questions: Question[]): CoverageUnit[] {
  const bySource = new Map<string, CoverageUnit[]>();
  for (const unit of units) {
    const siblings = bySource.get(unit.source.id) || [];
    siblings.push(unit);
    bySource.set(unit.source.id, siblings);
  }
  const covered = new Set<string>();
  for (const q of questions) {
    if (!q.sourceChunkId || q.isSocraticReformulation) continue;
    const siblings = bySource.get(q.sourceChunkId);
    if (!siblings) continue;
    if (q.coverageUnitId && q.coverageUnitId.startsWith(q.sourceChunkId + '~')) {
      covered.add(q.coverageUnitId);
    } else if (siblings.length === 1 && siblings[0].text === siblings[0].source.text.trim()) {
      covered.add(siblings[0].id);
    } else if (q.sourceExcerpt && q.sourceExcerpt.trim().length >= 12) {
      const quote = q.sourceExcerpt.trim().replace(/\s+/g, ' ');
      const matches = siblings.filter((u) => u.text.replace(/\s+/g, ' ').includes(quote));
      if (matches.length === 1) covered.add(matches[0].id);
    }
  }
  return units.filter((u) => !covered.has(u.id));
}

// Presupuesto compartido con el generador. Reservar espacio para cada
// cabecera, separadores y la respuesta del modelo, sin cortar los pasajes.
export const coverageChars = 6600;
export const coverageCount = 8;
export const readingChars = 8150;

export function nextCoverageBatch(
  pending: CoverageUnit[],
  attempted: ReadonlySet<string>,
  maxCount = coverageCount,
): CoverageUnit[] {
  const available = pending.filter((unit) => !attempted.has(unit.id));
  const count = Math.min(maxCount, coverageCount, available.length);
  const batch: CoverageUnit[] = [];
  let used = 0;
  const add = (unit: CoverageUnit) => {
    const size = unit.text.length + 90;
    if (used + size > coverageChars || batch.includes(unit)) return;
    batch.push(unit);
    used += size;
  };
  // Repartir los primeros lotes entre inicio, centro y final. Aprovechar
  // cualquier espacio sobrante con pasajes más cortos.
  for (let i = 0; i < count; i++) {
    add(available[Math.round((i * (available.length - 1)) / Math.max(1, count - 1))]);
  }
  for (const unit of available) {
    if (batch.length >= count || coverageChars - used < 91) break;
    add(unit);
  }
  return batch;
}

// La lectura incluye también las secciones breves y el contexto de los
// pasajes. Solo los objetivos académicos reciben una pregunta. Una lectura
// de contexto nunca sustituye a una pregunta validada en pendingCoverage.
export function readingWindow(
  units: CoverageUnit[],
  pending: CoverageUnit[],
  sent: readonly string[],
  maxCount: number,
  budget = readingChars,
) {
  const seen = new Set(sent);
  const candidates = new Set(pending.map((u) => u.id));
  let context: CoverageUnit[] = [];
  let chars = 0;
  let hasTarget = false;
  for (const unit of units) {
    if (seen.has(unit.id)) continue;
    const size = unit.text.length + 8 + String(unit.source.pageOrSlide || 1).length;
    // Cada objetivo añade "uN | " a la etiqueta de página.
    if (chars + size + maxCount * 5 > budget && context.length) {
      if (hasTarget) break;
      // No gastar una llamada en un bloque que ya tiene preguntas o solo
      // contiene títulos, portada o bibliografía.
      context = [];
      chars = 0;
    }
    context.push(unit);
    if (candidates.has(unit.id)) hasTarget = true;
    chars += size;
  }
  const available = context.filter((u) => candidates.has(u.id));
  const targets = nextCoverageBatch(available, new Set(), maxCount);
  return { context, targets };
}

export function formatReadingWindow(context: CoverageUnit[], targets: CoverageUnit[]) {
  const keys = new Map(targets.map((u, i) => [u.id, 'u' + (i + 1)]));
  return context
    .map((u) => {
      const label = keys.get(u.id);
      const page = 'p' + (u.source.pageOrSlide || 1);
      return (label ? '[' + label + ' | ' + page + ']' : '[' + page + ']') + '\n' + u.text;
    })
    .join('\n\n');
}

// Reintentar solo las omisiones, en lotes menores y tras cubrir el resto.
export function coverageBatch(
  pending: CoverageUnit[],
  failures: Record<string, number> = {},
  maxCount = coverageCount,
): CoverageUnit[] {
  const unseen = nextCoverageBatch(pending, new Set(Object.keys(failures)), maxCount);
  if (unseen.length) return unseen;
  return pending.filter((unit) => failures[unit.id] === 1).slice(0, Math.min(4, maxCount));
}

export function remainingFailures(
  previous: Record<string, number> | undefined,
  batch: CoverageUnit[],
  fresh: Question[],
  pending: CoverageUnit[],
): Record<string, number> {
  const failed: Record<string, number> = {};
  const accepted = new Set(fresh.map((q) => q.coverageUnitId));
  for (const { id } of pending) {
    if (previous?.[id] && !accepted.has(id)) failed[id] = previous[id];
  }
  for (const { id } of batch) {
    if (!accepted.has(id)) failed[id] = (failed[id] || 0) + 1;
  }
  return failed;
}
