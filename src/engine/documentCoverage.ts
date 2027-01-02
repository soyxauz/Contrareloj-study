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

export function coverageUnits(
  chunks: DocumentChunk[],
  exclude: (chunk: DocumentChunk) => boolean,
): CoverageUnit[] {
  const units: CoverageUnit[] = [];
  for (const source of chunks) {
    if (!source.text?.trim()) continue;
    const passages = splitPassages(source.text);
    for (const [i, text] of passages.entries()) {
      const title = text.match(/^#{1,6}[ \t]+([^\n]+)/m)?.[1];
      if (exclude({ ...source, text, heading: title || source.heading })) continue;
      units.push({ source, text, id: source.id + '~' + i });
    }
  }
  return units;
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

// Repartir los lotes entre principio, centro y final. El presupuesto incluye
// cabeceras y separadores, incluso para el perfil matemático (4000 caracteres).
export function nextCoverageBatch(pending: CoverageUnit[], attempted: ReadonlySet<string>): CoverageUnit[] {
  const available = pending.filter((unit) => !attempted.has(unit.id));
  const count = Math.min(4, available.length);
  const batch: CoverageUnit[] = [];
  let used = 0;
  for (let i = 0; i < count; i++) {
    const unit = available[Math.round((i * (available.length - 1)) / Math.max(1, count - 1))];
    const size = unit.text.length + 110;
    if (used + size <= 4000) {
      batch.push(unit);
      used += size;
    }
  }
  return batch;
}

// Permitir un segundo intento en grupos menores solo después de recorrer los
// pasajes nuevos. Guardar exclusivamente fallos pendientes, no el texto fuente.
export function coverageBatch(
  pending: CoverageUnit[],
  failures: Record<string, number> = {},
): CoverageUnit[] {
  const unseen = nextCoverageBatch(pending, new Set(Object.keys(failures)));
  if (unseen.length) return unseen;
  return pending.filter((unit) => failures[unit.id] === 1).slice(0, 2);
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
