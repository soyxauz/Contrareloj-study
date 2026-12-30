// Check generated content against the actual source before saving. A lexical
// match is evidence of overlap, not a substitute for a semantic entailment test.
function normalize(text: string): string {
  return text.replace(/(?<![\p{L}\d])[-−﹣－](?=\d)/gu, 'menos')
    .replace(/(\d)[,.](?=\d)/g, '$1decimal')
    .replace(/(\d)\s*Mg\b/g, '$1megagramo')
    .normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

const stopWords = new Set('para como este esta estos estas desde hasta entre bajo sobre cada tambien tiene tienen cuando entre puede pueden solo segun mediante porque donde'.split(' '));

function terms(text: string): string[] {
  return normalize(text).split(' ').filter(word => word && !stopWords.has(word) && (word.length >= 4 || /\d/.test(word)));
}

function tableCells(line: string): string[] {
  return line.trim().replace(/^\||\|$/g, '').split('|').map(cell => cell.trim());
}

function sourcePassages(text: string): string[] {
  return text.split(/\n+|(?<=[.!?;])\s+/).flatMap(sentence =>
    sentence.match(/.{1,550}(?:\s+|$)|.{1,550}/gu) || []
  ).map(normalize).filter(Boolean);
}

function supportedTable(rows: string[], source: string, passages: string[]): boolean {
  if (rows.length < 3 || !tableCells(rows[1]).every(col => /^:?-{2,}:?$/.test(col))) return false;
  const headers = tableCells(rows[0]);
  if (headers.length < 2 || tableCells(rows[1]).length !== headers.length) return false;
  const data = rows.slice(2).map(tableCells);
  if (data.some(row => row.length !== headers.length || row.some(value => !value))) return false;
  // A source table is safe to reproduce, including its exact header and cell order.
  const contains = (passage: string, phrase: string) => (' ' + passage + ' ').includes(' ' + phrase + ' ');
  if (contains(source, normalize(rows.join(' ')))) return true;
  // Otherwise require the entity, attribute and value in the same source passage.
  return data.every(row => {
    const entity = normalize(row[0]);
    return entity && row.slice(1).every((value, index) => {
      if (/^no (?:consta|se (?:indica|especifica|menciona))\b/i.test(value)) return true;
      const attribute = terms(headers[index + 1]);
      const normalizedValue = normalize(value);
      return normalizedValue && passages.some(passage => contains(passage, entity)
        && contains(passage, normalizedValue) && attribute.some(word => contains(passage, word)));
    });
  });
}

export function groundStudyGuide(markdown: string, material: string, title: string, translated: boolean): string {
  const source = normalize(material);
  if (!source || !markdown.trim()) throw new Error('Falta texto para comprobar la guía con el material original.');
  const passages = sourcePassages(material);
  const vocabulary = new Set(source.split(' '));
  const digits = new Set(material.match(/\d+(?:[.,]\d+)?/g) ?? []);
  const lines = markdown.split('\n');
  const output: string[] = [];
  const pending: string[] = [];
  let rejected = false;
  const supported = (sentence: string): boolean => {
    const plain = sentence.replace(/^[*>\s]*(?:-\s+)?(?:\d+[.)]\s+)?/, '').replace(/\*+/g, '');
    if (/^no (?:consta|se (?:indica|especifica|menciona))\b/i.test(plain)) return true;
    if ((plain.match(/\d+(?:[.,]\d+)?/g) ?? []).some(number => !digits.has(number))) return false;
    const words = terms(plain);
    if (!words.length) return true;
    if (translated) return true; // Spanish wording need not occur verbatim in a foreign source.
    if (words.filter(word => vocabulary.has(word)).length < words.length * 0.6) return false;
    // Names and restrictive rules need local support, even in a paragraph with high overall overlap.
    const names = plain.match(/\b\p{Lu}\p{L}+(?:\s+\p{Lu}\p{L}+)+/gu) ?? [];
    if (names.some(name => !source.includes(normalize(name)))) return false;
    const polarity = (phrase: string) => /\b(?:no|nunca|tampoco|sin|prohibido|prohibida|ningun|ninguna)\b/.test(phrase);
    const normalized = normalize(plain);
    const hasNumber = /\d/.test(plain);
    const restricted = /\b(solo|unic\w+|prohibid\w*|restringid\w*|exclusiv\w*|permitid\w*|obligatori\w*|debe\w*|excepto|requiere\w*|acceso)\b/.test(normalized);
    if (hasNumber || restricted || polarity(normalized)) {
      return passages.some(passage => {
        if (polarity(passage) !== polarity(normalized)) return false;
        const tokens = new Set(passage.split(' '));
        return words.every(word => tokens.has(word));
      });
    }
    // Detectar también omisiones de «no» en una frase copiada casi literalmente.
    if (words.length >= 3 && passages.some(p => polarity(p) && words.every(w => p.includes(w)))) {
      return passages.some(p=>!polarity(p) && words.every(w=>p.includes(w)));
    }
    return true;
  };

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index].trim();
    if (!line || /^#{1,6}\s|^---$/.test(line)) {
      pending.push(line);
      continue;
    }
    if (line.includes('|') && lines[index + 1]?.includes('|')) {
      const table = [line];
      while (lines[index + 1]?.includes('|')) table.push(lines[++index].trim());
      if (supportedTable(table, source, passages)) {
        output.push(...pending, ...table);
      } else {
        rejected = true;
      }
      pending.length = 0;
      continue;
    }
    const sentences = line.split(/(?<=[.!?])\s+/);
    const verified = sentences.filter(supported);
    if (verified.length !== sentences.length) rejected = true;
    if (verified.length) {
      output.push(...pending, verified.join(' '));
      pending.length = 0;
    }
  }
  if (!rejected) return markdown;
  const kept = output.join('\n').trim();
  const fallback = '# ' + title + '\n\n## Pasajes del material original\n\n' + material.trim();
  return (kept.length >= 150 && kept.length >= markdown.length * 0.4 ? kept : fallback)
    + '\n\n> Se omitieron datos que no se pudieron confirmar en el material original.';
}

export function isTitleEdit(instruction: string): boolean {
  return /\b(?:t[ií]tulo|encabezado)\b/i.test(instruction)
    && !/\b(?:subt[ií]tulo|secci[oó]n|apartado|p[aá]rrafo|tabla|cap[ií]tulo)\b/i.test(instruction);
}

export function applyGuideChanges(original: string, changes: unknown, titleOnly: boolean): string {
  if (!Array.isArray(changes) || !changes.length) throw new Error('La IA no devolvió cambios aplicables a la guía.');
  const edits = changes.map(change => {
    const { before, after } = change ?? {};
    if (typeof before !== 'string' || !before.trim() || typeof after !== 'string' || !after.trim()) {
      throw new Error('El cambio recibido está incompleto. La guía se conserva.');
    }
    const start = original.indexOf(before);
    if (start < 0 || original.indexOf(before, start + 1) !== -1) {
      throw new Error('No se pudo identificar la sección exacta que debía modificarse.');
    }
    if (titleOnly && (start !== 0 || before !== original.split(/\r?\n/, 1)[0] || /[\r\n]/.test(after))) {
      throw new Error('La edición excede el título solicitado. La guía se conserva.');
    }
    if (!titleOnly && (after.length < before.length * 0.6 ||
      (before.match(/^#{1,6} /gm)?.length ?? 0) > (after.match(/^#{1,6} /gm)?.length ?? 0))) {
      throw new Error('La propuesta omite secciones o reduce demasiado el texto. Prueba con un cambio más específico.');
    }
    return { start, end: start + before.length, replacement: after };
  }).sort((a, b) => b.start - a.start);

  let result = original;
  let limit = original.length;
  for (const edit of edits) {
    if (edit.end > limit) throw new Error('La propuesta contiene cambios superpuestos.');
    result = result.slice(0, edit.start) + edit.replacement + result.slice(edit.end);
    limit = edit.start;
  }
  return result;
}
