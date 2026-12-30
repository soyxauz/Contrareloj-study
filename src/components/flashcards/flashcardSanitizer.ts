/**
 * Sanitizador de conceptos y definiciones de Flashcards
 * Garantiza que las definiciones sean SOLO EL CONCEPTO PURO, sin viñetas (•, -, *),
 * sin listas enumeradas ni fragmentos truncados, preservando íntegras las fórmulas
 * matemáticas y comandos LaTeX delimitados por $...$ / $$...$$ para KaTeX.
 */
import type { Flashcard } from '../../types';
import { repairJsonMangledLatex, splitTextAndMathSegments } from '../../utils/mathDomainDetector';

function cleanPlainTextSymbols(str: string): string {
  if (!str) return '';
  let res = str;

  // 1. Quitar comandos de texto LaTeX envolventes fuera de bloques matemáticos
  res = res.replace(/\\+(text|mathrm|mathbf|mathit)\{([^}]+)\}/g, '$2');

  // 2. Iones y fórmulas químicas/fisiológicas frecuentes
  res = res.replace(/\\*text\{K\}\^\{?\+?\}?/gi, 'K⁺')
           .replace(/\bK\^\{?\+?\}?/g, 'K⁺')
           .replace(/\\*text\{Na\}\^\{?\+?\}?/gi, 'Na⁺')
           .replace(/\bNa\^\{?\+?\}?/g, 'Na⁺')
           .replace(/\\*text\{Ca\}\^\{?2\+\}?/gi, 'Ca²⁺')
           .replace(/\bCa\^\{?2\+\}?/g, 'Ca²⁺')
           .replace(/\\*text\{Mg\}\^\{?2\+\}?/gi, 'Mg²⁺')
           .replace(/\bMg\^\{?2\+\}?/g, 'Mg²⁺')
           .replace(/\\*text\{Cl\}\^\{?-?\}?/gi, 'Cl⁻')
           .replace(/\bCl\^\{?-?\}?/g, 'Cl⁻')
           .replace(/\\*text\{H\}\^\{?\+?\}?/gi, 'H⁺')
           .replace(/\bH\^\{?\+?\}?/g, 'H⁺')
           .replace(/\\*text\{HCO\}_3\^\{?-?\}?/gi, 'HCO₃⁻')
           .replace(/\bHCO_3\^\{?-?\}?/g, 'HCO₃⁻')
           .replace(/\bO_2\b/g, 'O₂')
           .replace(/\bCO_2\b/g, 'CO₂');

  // 3. Letras griegas frecuentes (soporta barras simples o múltiples \\)
  res = res.replace(/\\+alpha\b/gi, 'α')
           .replace(/\\+beta\b/gi, 'β')
           .replace(/\\+gamma\b/g, 'γ')
           .replace(/\\+Gamma\b/g, 'Γ')
           .replace(/\\+delta\b/g, 'δ')
           .replace(/\\+Delta\b/g, 'Δ')
           .replace(/\\+epsilon\b/gi, 'ε')
           .replace(/\\+zeta\b/gi, 'ζ')
           .replace(/\\+eta\b/gi, 'η')
           .replace(/\\+theta\b/gi, 'θ')
           .replace(/\\+lambda\b/g, 'λ')
           .replace(/\\+Lambda\b/g, 'Λ')
           .replace(/\\+mu\b/g, 'µ')
           .replace(/\\+pi\b/g, 'π')
           .replace(/\\+sigma\b/g, 'σ')
           .replace(/\\+Sigma\b/g, 'Σ')
           .replace(/\\+omega\b/g, 'ω')
           .replace(/\\+Omega\b/g, 'Ω');

  // 4. Símbolos matemáticos y flechas
  res = res.replace(/\\+uparrow\b/g, '↑')
           .replace(/\\+downarrow\b/g, '↓')
           .replace(/\\+rightarrow\b/g, '→')
           .replace(/\\+to\b/g, '→')
           .replace(/\\+leftarrow\b/g, '←')
           .replace(/\\+leftrightarrow\b/g, '↔')
           .replace(/\\+le(q)?\b/g, '≤')
           .replace(/\\+ge(q)?\b/g, '≥')
           .replace(/\\+pm\b/g, '±')
           .replace(/\\+neq\b/g, '≠')
           .replace(/\\+approx\b/g, '≈')
           .replace(/\\+times\b/g, '×')
           .replace(/\\+cdot\b/g, '·');

  // 5. Superíndices y subíndices numéricos simples
  res = res.replace(/\^\{\+?\}/g, '⁺')
           .replace(/\^\{-?\}/g, '⁻')
           .replace(/\^2\b/g, '²')
           .replace(/\^3\b/g, '³')
           .replace(/_1\b/g, '₁')
           .replace(/_2\b/g, '₂')
           .replace(/_3\b/g, '₃')
           .replace(/_4\b/g, '₄');

  return res;
}

export function cleanLatexSymbols(str: string): string {
  if (!str) return '';
  const repaired = repairJsonMangledLatex(str);
  const segments = splitTextAndMathSegments(repaired);
  if (segments.some(seg => seg.type === 'math')) {
    return segments
      .map(seg => (seg.type === 'math' ? seg.raw : cleanPlainTextSymbols(seg.value)))
      .join('')
      .trim();
  }
  return cleanPlainTextSymbols(repaired).trim();
}

export function cleanConceptTerm(raw: string, preserveQuestionMarks: boolean = false): string {
  if (!raw) return '';
  let clean = raw.trim();
  clean = cleanLatexSymbols(clean);
  // Quitar viñetas iniciales
  clean = clean.replace(/^[•●▪▫◦\s*-]+/, '').trim();
  // Quitar dos puntos o puntos finales
  clean = clean.replace(/[:.]+$/, '').trim();
  // Solo quitar signos de pregunta si NO es una flashcard de tipo pregunta
  if (!preserveQuestionMarks) {
    clean = clean.replace(/^[¿¡]/, '').replace(/[?!]$/, '').trim();
  }
  return clean;
}

export function cleanConceptDefinition(raw: string): string {
  if (!raw) return '';
  let clean = raw.trim();

  // 1. Convertir LaTeX no delimitado preservando bloques KaTeX ($...$ / $$...$$)
  clean = cleanLatexSymbols(clean);

  // 2. Quitar viñetas iniciales (•, ●, ▪, -, *, etc.)
  clean = clean.replace(/^[•●▪▫◦\s*-]+/, '').trim();

  // 3. Si contiene viñetas fuera de bloques matemáticos, cortar en la primera viñeta
  const mathCheckSegs = splitTextAndMathSegments(clean);
  const hasBulletOutsideMath = mathCheckSegs.some(
    seg => seg.type === 'text' && /[•●▪▫◦]/.test(seg.value)
  );
  if (hasBulletOutsideMath) {
    let beforeFirstBullet = '';
    for (const seg of mathCheckSegs) {
      if (seg.type === 'text') {
        const bIdx = seg.value.search(/[•●▪▫◦]/);
        if (bIdx !== -1) {
          beforeFirstBullet += seg.value.slice(0, bIdx);
          break;
        }
        beforeFirstBullet += seg.value;
      } else {
        beforeFirstBullet += seg.raw;
      }
    }
    if (beforeFirstBullet.trim().length >= 15) {
      clean = beforeFirstBullet.trim();
    } else {
      clean = clean.replace(/[•●▪▫◦]/g, ' ').replace(/\s+/g, ' ').trim();
    }
  }

  // 4. Eliminar viñetas de nueva línea tipo markdown (\n- o \n*) fuera de bloques matemáticos
  if (/\n\s*[-*•]/.test(clean)) {
    const lines = clean.split(/\n\s*[-*•]/);
    if (lines[0] && lines[0].trim().length >= 15 && !lines[0].includes('$$') && (lines[0].match(/\$/g)?.length || 0) % 2 === 0) {
      clean = lines[0].trim();
    } else {
      clean = clean.replace(/\n\s*[-*•]\s+/g, '. ').replace(/\s+/g, ' ').trim();
    }
  }

  // 5. Limpiar espacios redundantes y saltos de línea múltiples
  clean = clean.replace(/\s+/g, ' ').trim();

  // 6. Quitar puntos suspensivos cortados residuales al final (ej: "beta. • L...")
  clean = clean.replace(/(\s*[.]{2,}|…)+$/, '').trim();

  // 7. Si termina en una preposición/conjunción cortada (ej: "secreción de"), quitar la palabra cortada
  if (!clean.endsWith('$')) {
    clean = clean.replace(/\b(de|y|o|en|a|con|por|para|del|que|al)\s*$/i, '').trim();
  }

  // 8. Asegurar punto final limpio si termina en carácter alfanumérico o cierre matemático
  if (clean && !/[.!?]$/.test(clean)) {
    clean += '.';
  }

  return clean;
}

function escapeRegExp(string: string): string {
  return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Extrae variantes morfológicas y siglas de un término para asegurar
 * que ninguna mención directa o indirecta del concepto aparezca dentro
 * de la definición en los juegos interactivos.
 */
export function extractTermVariants(term: string): string[] {
  if (!term) return [];
  const clean = term.trim();
  const set = new Set<string>();
  set.add(clean);

  // 1. Extraer siglas o aclaraciones entre paréntesis: "Anticoagulante lúpico (LA)" -> "Anticoagulante lúpico", "LA"
  const parenMatch = clean.match(/^([^(]+)\s*\(([^)]+)\)$/);
  if (parenMatch) {
    const main = parenMatch[1].trim();
    const inside = parenMatch[2].trim();
    if (main.length >= 3) set.add(main);
    if (inside.length >= 2) set.add(inside);
  }

  // 2. Singular y plural en español: "Sulfonilureas" -> "Sulfonilurea"
  const lower = clean.toLowerCase();
  if (lower.endsWith('as')) {
    set.add(clean.slice(0, -1));
  } else if (lower.endsWith('es')) {
    set.add(clean.slice(0, -2));
  } else if (lower.endsWith('os')) {
    set.add(clean.slice(0, -1));
  } else if (lower.endsWith('s') && !lower.endsWith('ss')) {
    set.add(clean.slice(0, -1));
  }

  // 3. Guiones en receptores y fármacos: "SUR-1" -> "SUR 1", "SUR1"
  if (clean.includes('-')) {
    set.add(clean.replace(/-/g, ' '));
    set.add(clean.replace(/-/g, ''));
  }

  // Ordenar por longitud descendente para que las frases compuestas se reemplacen antes que subpalabras
  return Array.from(set)
    .filter(v => v.length >= 2)
    .sort((a, b) => b.length - a.length);
}

/**
 * Ocultamiento gramatical natural del término dentro de la definición
 * para juegos interactivos (Coincidencias, Apilador, Constructor, etc.).
 * Evita que el juego "regale" la respuesta diciendo el nombre del concepto.
 */
export function maskTermInDefinition(term: string, definition: string): string {
  if (!term || !definition) return definition || '';
  const trimmedTerm = term.trim();
  // No enmascarar términos matemáticos, fórmulas ni variables/números cortos dentro de definiciones matemáticas
  if (
    /[$\\^=√∫∑]|(?:\b[a-zA-Z]\s*'\s*\()/.test(trimmedTerm) ||
    (trimmedTerm.length <= 3 && !/^[a-zA-ZáéíóúüñÁÉÍÓÚÜÑ]{3}$/.test(trimmedTerm))
  ) {
    return definition;
  }
  let res = definition.trim();
  const variants = extractTermVariants(term);

  for (const variant of variants) {
    if (!variant || variant.length < 2) continue;
    const esc = escapeRegExp(variant);

    // 1. La definición empieza con "Término: " o "Término - "
    const titleRegex = new RegExp('^(?:el|la|los|las|un|una|unos|unas)?\\s*' + esc + '\\s*[:\\-–—|]\\s*', 'i');
    if (titleRegex.test(res)) {
      res = res.replace(titleRegex, '');
    }

    // 2. La definición empieza con: [Artículo] [Término] [es un / son unos ...]
    const copulaRegex = new RegExp('^(?:el|la|los|las|un|una|unos|unas|este|esta|estos|estas)?\\s*' + esc + '\\s+(?:es\\s+(?:un|una|el|la)|son\\s+(?:unos|unas|los|las|el|la))\\s+', 'i');
    if (copulaRegex.test(res)) {
      res = res.replace(copulaRegex, '');
    }

    // 3. La definición empieza directamente con el término y el verbo: "Las sulfonilureas se unen a..." -> "Se unen a..."
    const startVerbRegex = new RegExp('^(?:el|la|los|las|un|una|unos|unas|este|esta|estos|estas)?\\s*' + esc + '\\s+', 'i');
    if (startVerbRegex.test(res)) {
      res = res.replace(startVerbRegex, '');
    }

    // 4. El término aparece en el interior o final precedido de preposición: "mediante la metformina" -> "mediante este componente"
    const middlePrepRegex = new RegExp('\\b(?:del?|al|en|por|con|para|sobre|mediante)\\s+(?:el|la|los|las)?\\s*' + esc + '\\b', 'gi');
    res = res.replace(middlePrepRegex, ' de este componente');

    // 5. El término aparece en el interior sin preposición previa
    const bareMiddleRegex = new RegExp('\\b(?:el|la|los|las)?\\s*' + esc + '\\b', 'gi');
    res = res.replace(bareMiddleRegex, 'este componente');
  }

  // Limpieza inicial: quitar signos residuales si quedaron al inicio
  res = res.replace(/^[:\-–—,;\s]+/, '').trim();

  // Asegurar mayúscula inicial limpia
  if (res.length > 0) {
    res = res.charAt(0).toUpperCase() + res.slice(1);
  }

  return res || definition;
}

export const getCardTerm = (c: Flashcard): string =>
  cleanConceptTerm(c.term || (c as any).frontText || '', c.type === 'question');
export const getCardDef = (c: Flashcard): string => cleanConceptDefinition(c.definition || (c as any).backText || '');

export function appendUniqueFlashcards(current: Flashcard[], generated: Flashcard[]): Flashcard[] {
  const normalize = (card: Flashcard) => getCardTerm(card).trim().toLowerCase().replace(/\s+/g, ' ');
  const terms = new Set(current.map(normalize));
  const ids = new Set(current.map(card => card.id));
  const added = generated.filter(card => {
    const term = normalize(card);
    if (!term || !card.definition.trim() || terms.has(term) || ids.has(card.id)) return false;
    terms.add(term);
    ids.add(card.id);
    return true;
  });
  return [...current, ...added];
}
