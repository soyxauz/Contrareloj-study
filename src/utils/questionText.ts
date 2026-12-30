/**
 * Detecta y elimina cualquier lista residual de opciones (ej. A) ..., B) ..., C) ..., D) ...)
 * que haya sido concatenada al final del enunciado de la pregunta, evitando la duplicación
 * visual cuando las opciones interactivas ya se muestran en sus tarjetas o botones dedicados.
 */
export function stripEmbeddedOptionsFromStem(stem: string): string {
  if (!stem) return '';
  // 1. Recortar únicamente bloques alfabéticos de opciones (A) ... B) ... [C) ...])
  const alphaOptStart = /(?:(?:\r?\n)+|(?<=[?.!:])\s+)(?:\*\*)?(?:\([Aa]\)|\[[Aa]\]|[Aa][).:-])(?:\*\*)?\s+/;
  const alphaMatch = stem.search(alphaOptStart);
  if (alphaMatch !== -1) {
    const candidateTail = stem.slice(alphaMatch);
    const hasSecondAlpha = /(?:(?:\r?\n)+|\s+)(?:\*\*)?(?:\([Bb]\)|\[[Bb]\]|[Bb][).:-])(?:\*\*)?\s+/.test(candidateTail);
    if (hasSecondAlpha) {
      return stem.slice(0, alphaMatch).trim();
    }
  }
  // 2. Bloques numéricos (1) ... 2) ...) SOLO si están estrictamente al final sin pregunta posterior (`¿` o `?`)
  const numOptStart = /(?:(?:\r?\n)+|(?<=[?.!:])\s+)(?:\*\*)?(?:\(1\)|\[1\]|1[).:-])(?:\*\*)?\s+/;
  const numMatch = stem.search(numOptStart);
  if (numMatch !== -1) {
    const candidateTail = stem.slice(numMatch);
    const hasSecondNum = /(?:(?:\r?\n)+|\s+)(?:\*\*)?(?:\(2\)|\[2\]|2[).:-])(?:\*\*)?\s+/.test(candidateTail);
    const hasTrailingQuestion = /[¿?]/.test(candidateTail) || /\b(?:cu[aá]l|qu[eé]|ordena|seleccione|indique|identifica)\b/i.test(candidateTail.split('\n').slice(-1)[0] || '');
    if (hasSecondNum && !hasTrailingQuestion) {
      return stem.slice(0, numMatch).trim();
    }
  }
  return stem.trim();
}
