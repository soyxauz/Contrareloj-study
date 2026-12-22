/**
 * Sanea encabezados Markdown malformados generados por IA (ej. `## 2.### Clasificación`,
 * `2.### Título`, `### ### Subtema ###` o `##2.###Título`) sin alterar tokens válidos
 * con un único `#` como `C#`, `F#`, `#1` o `Figura #2`.
 */
export function cleanHeadingDisplayText(raw: string): string {
  if (!raw) return '';
  let text = String(raw);

  // 1. Quitar hashes iniciales sueltos si quedaron tras el prefijo ATX principal
  text = text.replace(/^\s*#{1,6}\s*/, '');

  // 2. Reparar numeración pegada o separada a hashes repetidos (ej. "2.### Clasificación" -> "2. Clasificación")
  text = text.replace(/(\d+(?:\.\d+)*\.?)\s*#{2,6}\s*/g, '$1 ');

  // 3. Quitar hashes ATX de cierre opcionales (ej. "Título ###" -> "Título")
  text = text.replace(/\s+#{1,6}\s*$/, '');

  // 4. Quitar cualquier secuencia residual de 2–6 hashes embebida dentro del título
  text = text.replace(/#{2,6}\s*/g, ' ');

  // 5. Normalizar espacios repetidos
  return text.replace(/\s{2,}/g, ' ').trim();
}

/**
 * Recorre un documento Markdown línea a línea (ignorando bloques de código cercados ```)
 * y normaliza encabezados con hashes anidados o duplicados.
 */
export function sanitizeMarkdownHeadings(markdown: string): string {
  if (!markdown) return '';

  const lines = markdown.split('\n');
  let inCodeBlock = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (/^```/.test(trimmed)) {
      inCodeBlock = !inCodeBlock;
      continue;
    }
    if (inCodeBlock) continue;

    // Caso 1: Línea ATX válida o pegada (`## Título`, `##2.###Título`, `### ### Subtema ###`)
    // Solo se trata como encabezado si lleva espacio tras `#` o si son 2–6 `#` consecutivos (preserva `#1` o `#tag`).
    const atxMatch = trimmed.match(/^(#{1,6})(\s+|(?=[^#\s]))(.*)$/);
    if (atxMatch) {
      const hashes = atxMatch[1];
      const spacing = atxMatch[2];
      const rawBody = atxMatch[3] || '';
      const isHeading = spacing.length > 0 || hashes.length >= 2;
      if (isHeading) {
        const cleanedBody = cleanHeadingDisplayText(rawBody);
        if (cleanedBody) {
          lines[i] = `${hashes} ${cleanedBody}`;
        }
        continue;
      }
    }

    // Caso 2: Encabezado numerado malformado sin hashes iniciales (ej. `2.### Clasificación...`)
    const numHashMatch = trimmed.match(/^(\d+(?:\.\d+)*\.?)\s*#{2,6}\s*(.+)$/);
    if (numHashMatch) {
      const numPrefix = numHashMatch[1];
      const rest = cleanHeadingDisplayText(numHashMatch[2]);
      if (rest) {
        lines[i] = `### ${numPrefix} ${rest}`;
      }
    }
  }

  return lines.join('\n');
}
