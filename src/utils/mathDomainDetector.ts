/**
 * Motor utilitario puro para detección de dominio matemático/cuantitativo,
 * escaneo y reparación segura de expresiones LaTeX/KaTeX, y evaluación
 * determinista de equivalencia numérica/simbólica (cero eval / new Function).
 */

export interface MathTextSegment {
  type: 'text' | 'math';
  value: string;
  raw: string;
  display: boolean;
  start: number;
  end: number;
}

export interface MathDomainProfile {
  isMathSuggested: boolean;
  intensity: 'pure-math' | 'applied-quantitative' | 'none';
  detectedSubdomains: string[];
  exerciseTargetRatio: number;
  explicitUserMathRequest: boolean;
  reasons: string[];
}

export interface MathEquivalenceResult {
  isEquivalent: boolean;
  method: 'exact' | 'numeric' | 'symbolic-sample' | 'none';
}

// ── 1. Reparación de escapes LaTeX corrompidos por JSON.parse ─────────────────

const DOUBLE_ESCAPED_LATEX_CMD_REGEX =
  /\\\\(?=(?:d|t|c)?frac\b|partial\b|sqrt\b|sum\b|prod\b|i*nt\b|oint\b|lim\b|infty\b|alpha\b|beta\b|gamma\b|delta\b|epsilon\b|varepsilon\b|zeta\b|eta\b|theta\b|vartheta\b|iota\b|kappa\b|lambda\b|mu\b|nu\b|xi\b|pi\b|rho\b|sigma\b|tau\b|upsilon\b|phi\b|varphi\b|chi\b|psi\b|omega\b|Gamma\b|Delta\b|Theta\b|Lambda\b|Xi\b|Pi\b|Sigma\b|Phi\b|Psi\b|Omega\b|times\b|cdot\b|div\b|pm\b|mp\b|leq?\b|geq?\b|neq?\b|approx\b|equiv\b|sim\b|propto\b|rightarrow\b|leftarrow\b|leftrightarrow\b|Rightarrow\b|Leftarrow\b|Leftrightarrow\b|xrightarrow\b|to\b|implies\b|iff\b|circ\b|notin\b|in\b|subset\b|subseteq\b|cup\b|cap\b|emptyset\b|forall\b|exists\b|nabla\b|sin\b|cos\b|tan\b|cot\b|sec\b|csc\b|arcsin\b|arccos\b|arctan\b|sinh\b|cosh\b|tanh\b|ln\b|log\b|exp\b|det\b|deg\b|mod\b|bmod\b|pmod\b|binom\b|vec\b|hat\b|bar\b|tilde\b|dot\b|ddot\b|overline\b|underline\b|text(?:bf|it|rm|sf|tt)?\b|mathrm\b|mathbf\b|mathit\b|mathbb\b|mathcal\b|left\b|right\b|begin\b|end\b|[,;:!])/g;

/**
 * Repara secuencias de control producidas cuando una IA emite un solo backslash
 * en JSON (p. ej. `\frac` -> `\f` + `rac`, `\theta` -> `\t` + `heta`, `\beta` -> `\b` + `eta`),
 * colapsa dobles barras sobrantes (`\\frac` -> `\frac`, `\\,` -> `\,`) que KaTeX interpreta
 * como saltos de línea, y elimina saltos de línea espurios tras `$` antes de `\comando`.
 */
export function repairJsonMangledLatex(input: string): string {
  if (!input || typeof input !== 'string') return '';
  let out = input;

  // 1. Colapsar doble backslash pegado directamente a un comando LaTeX o espacio fino (\,, \;, \:, \!)
  //    (No afecta saltos de fila reales de matrices/aligned seguidos de espacio o salto de línea)
  if (out.includes('\\\\')) {
    out = out.replace(DOUBLE_ESCAPED_LATEX_CMD_REGEX, '\\');
  }

  // 2. Eliminar salto de línea espurio inmediatamente tras '$' simple de apertura antes de comando LaTeX
  //    (p. ej. "$\n\delta(g\circ F)$" -> "$\delta(g\circ F)$"), preservando display math "$$"
  if (out.includes('$') && out.includes('\n')) {
    out = out.replace(/(?<!\\|\$)\$(?!\$)[ \t]*\r?\n[ \t]*(?=\\[a-zA-Z])/g, '$');
  }

  // Form feed (\x0c): \frac, \forall, \flat, \frown, ...
  out = out.replace(/\x0c(?=[a-zA-Z])/g, '\\f');

  // Backspace (\x08): \beta, \binom, \bar, \begin, \big, \bm, \bmod, \bot, \bullet, ...
  out = out.replace(/\x08(?=[a-zA-Z])/g, '\\b');

  // Tab (\x09): comandos LaTeX reales que inician con \t (soporta subíndices como \tau_1, \tan_0, \top_1)
  out = out.replace(
    /\x09(?=(?:heta|imes|ext(?:bf|it|rm|sf|tt)?|frac|au|an(?:h)?|ilde|o|op|riangle|herefore|iny|wohead)(?![a-zA-Z]))/g,
    '\\t'
  );

  // Carriage return (\x0d) NO seguido de \n: \rho, \right*, \rm, \rangle, \rceil, \rfloor, \Re
  out = out.replace(
    /\x0d(?!\n)(?=(?:ho|ight(?:arrow|arrowtail|leftharpoons|squigarrow|harpoonup|harpoondown)?|m|angle|ceil|floor|Vert|vert|times|isingdotseq|e)(?![a-zA-Z]))/g,
    '\\r'
  );

  // Newline (\n) dentro de delimitadores matemáticos $...$, $$...$$, \(...\), \[...\]
  // o precedido de un token matemático sin cerrar
  const repairNewlineCommands = (s: string) =>
    s.replace(
      /\n(?=(?:eq|abla|eg|u|i|ot(?:in)?|orm|atural|ewcommand|subseteq|supseteq|leqslant|geqslant|warrow|earrow|less|gtr|sim|mid|parallel)(?![a-zA-Z]))/g,
      '\\n'
    );

  // Reparar `\n` -> `\n` de comandos LaTeX y colapsar saltos accidentales dentro de `$...$` inline
  out = out.replace(/(\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\))/g, match =>
    repairNewlineCommands(match)
  );
  out = out.replace(/(?<!\\|\$)\$(?!\$)([^$]{1,260}?)(?<!\\|\$)\$(?!\$)/g, (match, inner: string) => {
    if (!inner.includes('\n') || /\n[ \t]*\n/.test(inner)) return match;
    const fixedCmds = repairNewlineCommands(inner);
    if (LATEX_COMMAND_HINT_REGEX.test(fixedCmds) || /\\[a-zA-Z]+/.test(fixedCmds)) {
      const collapsed = fixedCmds.replace(/[ \t]*\r?\n[ \t]*/g, ' ').replace(/[ \t]{2,}/g, ' ').trim();
      return `$${collapsed}$`;
    }
    return `$${fixedCmds}$`;
  });
  // También capturar casos sueltos como "x \neq 0" donde \n partió la línea justo antes de "eq " entre símbolos matemáticos
  out = out.replace(/([0-9a-zA-Z)\]}]\s*)\n(?=(?:eq|abla)(?![a-zA-Z])\s*[0-9a-zA-Z(\\[{+-])/g, '$1\\n');

  // Restaurar `\partial` cuando la IA omitió la barra invertida dentro de delimitadores matemáticos
  // (p. ej. "$\frac{partial f}{partial x}$" -> "$\frac{\partial f}{\partial x}$"), sin afectar prosa.
  if (out.includes('partial')) {
    out = out.replace(
      /(\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)|(?<!\\)\$(?!\$)[^$\n]+?(?<!\\)\$)/g,
      match => match.replace(/(?<!\\)\bpartial(?=\s*[a-zA-Z0-9^_({\\])/g, '\\partial')
    );
  }

  return out;
}

// ── 2. Escáner de delimitadores consciente de llaves {} y protección de moneda ─

const LATEX_COMMAND_HINT_REGEX =
  /\\(?:frac|dfrac|tfrac|cfrac|sqrt|sum|prod|int|iint|oint|lim|infty|alpha|beta|gamma|delta|epsilon|varepsilon|zeta|eta|theta|vartheta|iota|kappa|lambda|mu|nu|xi|pi|rho|sigma|tau|upsilon|phi|varphi|chi|psi|omega|Gamma|Delta|Theta|Lambda|Xi|Pi|Sigma|Phi|Psi|Omega|times|cdot|div|pm|mp|le|leq|ge|geq|neq|ne|approx|equiv|sim|propto|rightarrow|leftarrow|leftrightarrow|Rightarrow|Leftarrow|Leftrightarrow|xrightarrow|to|implies|iff|in|notin|subset|subseteq|cup|cap|emptyset|forall|exists|partial|nabla|sin|cos|tan|cot|sec|csc|arcsin|arccos|arctan|sinh|cosh|tanh|ln|log|exp|det|deg|mod|bmod|pmod|binom|vec|hat|bar|tilde|dot|ddot|overline|underline|text|mathrm|mathbf|mathit|mathbb|mathcal|left|right|begin|end)\b/;

const BARE_CURRENCY_WORD_REGEX =
  /\b(?:y|o|e|u|de|del|al|en|por|para|con|sin|más|mas|menos|hasta|desde|entre|mil|mill[oó]n(?:es)?|bill[oó]n(?:es)?|d[oó]lar(?:es)?|pesos?|euros?|usd|eur|mxn|cop|pen|clp|ars|por\s+ciento|cada|mes|a[ñn]o|d[ií]a|hora|and|or|to|per|million|billion|thousand|dollars?|each|month|year|day|the|of|in|for|is|are|was|were|cost|costs|price)\b/i;

/**
 * Determina si un rango delimitado por '$' simples corresponde probablemente a montos monetarios
 * (p. ej. "$100 y $250", "$49.99", "$1,200 al mes") en lugar de una expresión matemática LaTeX.
 */
export function isLikelyCurrencyRange(str: string, openIdx: number, closeIdx: number): boolean {
  const inner = str.slice(openIdx + 1, closeIdx);
  if (!inner) return true;

  // Si contiene comandos LaTeX reales o operadores algebraicos claros (^, _, \), nunca es moneda
  if (/\\[a-zA-Z]+|[\^_{}]/.test(inner)) return false;

  // Si el primer carácter tras '$' de apertura es un espacio o el último antes del cierre es espacio
  if (/^\s/.test(inner) || /\s$/.test(inner)) {
    // "$ 100 ... $" suele ser texto monetario o mal cierre
    if (/^\s*\d/.test(inner) || /\d\s*$/.test(inner)) return true;
  }

  // Si empieza por dígito y tras el '$' de cierre hay inmediatamente otro dígito (ej. "$100 y $250")
  const charAfterClose = str[closeIdx + 1] ?? '';
  if (/^\d/.test(inner) && /\d/.test(charAfterClose)) return true;

  // Si empieza por dígito y el interior contiene palabras comunes de prosa ("100 y ", "50 millones", "20 por")
  if (/^\d/.test(inner) && BARE_CURRENCY_WORD_REGEX.test(inner)) return true;

  // "$100, $200" o "$100-$200" (dos cifras separadas por coma/punto/guión y espacio antes del segundo $)
  if (/^\d[\d.,]*\s*(?:,|;|-|–|—)\s*$/.test(inner) && /\d/.test(charAfterClose)) return true;

  // Si el contenido entero es un número monetario con separador de miles seguido de texto en la misma línea
  if (/^\d{1,3}(?:,\d{3})*(?:\.\d+)?\s+[a-záéíóúñ]/i.test(inner) && !/[=+\-*/<>≤≥±×·]/.test(inner)) {
    return true;
  }

  return false;
}

/**
 * Busca el delimitador de cierre respetando escapes `\` y anidación de llaves `{}` (patrón W4 de Thea).
 */
function findClosingDelimiter(str: string, delim: string, startIndex: number, stopAtNewline: boolean): number {
  let i = startIndex;
  let braceDepth = 0;

  while (i < str.length) {
    const ch = str[i];
    if (stopAtNewline && ch === '\n' && braceDepth <= 0) {
      return -1;
    }
    if (ch === '\\') {
      // Comprobar si el propio delimitador comienza con '\' (ej. \] o \))
      if (delim.startsWith('\\') && braceDepth <= 0 && str.slice(i, i + delim.length) === delim) {
        return i;
      }
      // Saltar carácter escapado (como \$ o \{ o \})
      i += 2;
      continue;
    }
    if (ch === '{') {
      braceDepth++;
      i++;
      continue;
    }
    if (ch === '}') {
      if (braceDepth > 0) braceDepth--;
      i++;
      continue;
    }
    if (braceDepth <= 0 && str.slice(i, i + delim.length) === delim) {
      return i;
    }
    i++;
  }

  return -1;
}

/**
 * Divide un texto en segmentos alternos `text` y `math`, reconociendo:
 * `$$...$$`, `\[...\]`, `\(...\)` y `$...$` (con protección de `\$` y montos monetarios).
 */
export function splitTextAndMathSegments(input: string): MathTextSegment[] {
  if (!input) return [];
  const segments: MathTextSegment[] = [];
  let textStart = 0;
  let i = 0;

  const pushText = (endIdx: number) => {
    if (endIdx > textStart) {
      const raw = input.slice(textStart, endIdx);
      segments.push({
        type: 'text',
        value: raw,
        raw,
        display: false,
        start: textStart,
        end: endIdx,
      });
    }
  };

  while (i < input.length) {
    const ch = input[i];

    // Carácter escapado \$ o \\ antes de delimitador
    if (ch === '\\') {
      const next = input[i + 1];
      if (next === '$') {
        i += 2;
        continue;
      }
      if (next === '[') {
        const closeIdx = findClosingDelimiter(input, '\\]', i + 2, false);
        if (closeIdx !== -1) {
          pushText(i);
          const raw = input.slice(i, closeIdx + 2);
          const value = input.slice(i + 2, closeIdx);
          segments.push({
            type: 'math',
            value,
            raw,
            display: true,
            start: i,
            end: closeIdx + 2,
          });
          i = closeIdx + 2;
          textStart = i;
          continue;
        }
      }
      if (next === '(') {
        const closeIdx = findClosingDelimiter(input, '\\)', i + 2, false);
        if (closeIdx !== -1) {
          pushText(i);
          const raw = input.slice(i, closeIdx + 2);
          const value = input.slice(i + 2, closeIdx);
          segments.push({
            type: 'math',
            value,
            raw,
            display: false,
            start: i,
            end: closeIdx + 2,
          });
          i = closeIdx + 2;
          textStart = i;
          continue;
        }
      }
      i += 2;
      continue;
    }

    if (ch === '$') {
      // Display math: $$...$$
      if (input[i + 1] === '$') {
        const closeIdx = findClosingDelimiter(input, '$$', i + 2, false);
        if (closeIdx !== -1 && closeIdx > i + 2) {
          pushText(i);
          const raw = input.slice(i, closeIdx + 2);
          const value = input.slice(i + 2, closeIdx);
          segments.push({
            type: 'math',
            value,
            raw,
            display: true,
            start: i,
            end: closeIdx + 2,
          });
          i = closeIdx + 2;
          textStart = i;
          continue;
        }
        i += 2;
        continue;
      }

      // Inline math: $...$
      const closeIdx = findClosingDelimiter(input, '$', i + 1, true);
      if (closeIdx !== -1 && closeIdx > i + 1 && !isLikelyCurrencyRange(input, i, closeIdx)) {
        pushText(i);
        const raw = input.slice(i, closeIdx + 1);
        const value = input.slice(i + 1, closeIdx);
        segments.push({
          type: 'math',
          value,
          raw,
          display: false,
          start: i,
          end: closeIdx + 1,
        });
        i = closeIdx + 1;
        textStart = i;
        continue;
      }
    }

    i++;
  }

  pushText(input.length);
  return segments;
}

/**
 * Indica si existen huecos tipo `{0}`, `{1}` o `____` FUERA de segmentos matemáticos.
 * Evita confundir `\frac{1}{2}`, `x^{2}`, `\sqrt{16}` o `a_{0}` con marcadores de drag-drop.
 */
export function hasBlankPlaceholderOutsideMath(text: string): boolean {
  if (!text) return false;
  const segs = splitTextAndMathSegments(text);
  for (const seg of segs) {
    if (seg.type === 'text' && (/\{\d+\}/.test(seg.value) || /_{3,}/.test(seg.value))) {
      return true;
    }
  }
  return false;
}

/**
 * Rellena marcadores `{0}`, `{1}`, ... ÚNICAMENTE fuera de segmentos matemáticos LaTeX.
 * Protege subíndices como `$a_{0}$` y evita que `$` dentro del valor reemplazado sea interpretado
 * como patrón especial (`$&`, `$$`) por `String.prototype.replace`.
 */
export function fillTemplateBlanksOutsideMath(
  template: string,
  values: Array<string | null | undefined>
): string {
  if (!template) return '';
  if (!Array.isArray(values) || values.length === 0) return template;
  const segs = splitTextAndMathSegments(template);
  return segs
    .map(seg => {
      if (seg.type === 'math') return seg.raw;
      return seg.value.replace(/\{(\d+)\}/g, (match, digitStr: string) => {
        const idx = Number(digitStr);
        if (!Number.isInteger(idx) || idx < 0 || idx >= values.length) return match;
        const val = values[idx];
        return val === null || val === undefined ? match : String(val);
      });
    })
    .join('');
}

/**
 * Reemplaza marcadores `{0}`, `{1}`, ... únicamente en segmentos de texto plano (fuera de LaTeX).
 */
export function replaceBlankPlaceholdersOutsideMath(
  text: string,
  replacer: (slotNum: number) => string
): string {
  if (!text) return '';
  const segs = splitTextAndMathSegments(text);
  return segs
    .map(seg => {
      if (seg.type === 'math') return seg.raw;
      return seg.value.replace(/\{(\d+)\}/g, (_m, num) => replacer(Number(num)));
    })
    .join('');
}

/**
 * Divide una oración plantilla de Drag & Drop solo en marcadores `{0}`, `{1}` fuera de matemáticas.
 */
export function splitTemplateByBlanksOutsideMath(
  template: string
): Array<{ type: 'text'; text: string } | { type: 'blank'; slotIdx: number }> {
  if (!template) return [];
  const segs = splitTextAndMathSegments(template);
  const out: Array<{ type: 'text'; text: string } | { type: 'blank'; slotIdx: number }> = [];

  const appendText = (chunk: string) => {
    if (!chunk) return;
    const prev = out[out.length - 1];
    if (prev && prev.type === 'text') {
      prev.text += chunk;
    } else {
      out.push({ type: 'text', text: chunk });
    }
  };

  for (const seg of segs) {
    if (seg.type === 'math') {
      appendText(seg.raw);
      continue;
    }
    const parts = seg.value.split(/(\{\d+\})/);
    for (const part of parts) {
      const m = part.match(/^\{(\d+)\}$/);
      if (m) {
        out.push({ type: 'blank', slotIdx: parseInt(m[1], 10) });
      } else {
        appendText(part);
      }
    }
  }

  return out;
}

/**
 * Enmascara segmentos matemáticos con caracteres del Área de Uso Privado Unicode (PUA)
 * —técnica observada en `LaTeXContent` de Thea (`\uE000-\uE00A`)— antes de aplicar
 * transformaciones Markdown o glosario, y los restaura intactos al final.
 */
export function maskMathSpansWithPUA(text: string): { masked: string; restore: (s: string) => string } {
  const segs = splitTextAndMathSegments(text);
  const mathMap = new Map<string, string>();
  const DIGITS = '\uE000\uE001\uE002\uE003\uE004\uE005\uE006\uE007\uE008\uE009';
  const END = '\uE00A';

  if (segs.every(s => s.type === 'text') || /[\uE000-\uE00A]/.test(text)) {
    return { masked: text, restore: (s: string) => s };
  }

  const encode = (idx: number): string =>
    [...String(idx)].map(d => DIGITS[Number(d)]).join('') + END;

  let masked = '';
  for (const seg of segs) {
    if (seg.type === 'math') {
      const token = encode(mathMap.size);
      mathMap.set(token, seg.raw);
      masked += token;
    } else {
      masked += seg.value;
    }
  }

  const puaRegex = /[\uE000-\uE009]+\uE00A/g;
  return {
    masked,
    restore: (s: string) => s.replace(puaRegex, tok => mathMap.get(tok) ?? tok),
  };
}

/**
 * Si un texto corto (opción, ficha, paso o vista previa) NO contiene delimitadores explícitos
 * pero SÍ contiene comandos LaTeX inequívocos o potencias/subíndices con llaves, envuelve la
 * expresión en `$...$` para que KaTeX la renderice limpiamente.
 */
export function autoWrapBareLatexIfNeeded(text: string): string {
  if (!text) return '';
  const trimmed = text.trim();
  if (!trimmed) return text;

  // Ya tiene delimitadores matemáticos válidos
  if (/(?:\$\$|\$|\\\(|\\\[)/.test(trimmed)) return text;

  const hasBareCommand = LATEX_COMMAND_HINT_REGEX.test(trimmed);
  const hasBracedSupSub = /[a-zA-Z0-9)\]}][\^_]\{[^{}]+\}/.test(trimmed);

  if (!hasBareCommand && !hasBracedSupSub) {
    return text;
  }

  // Caso 1: La cadena completa es esencialmente una expresión matemática (pocas palabras en prosa)
  const strippedCmds = trimmed
    .replace(/\\[a-zA-Z]+/g, ' ')
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/[^a-zA-ZáéíóúüñÁÉÍÓÚÜÑ\s]/g, ' ');
  const proseWords = strippedCmds
    .split(/\s+/)
    .filter(w => w.length >= 4 && !/^(?:sqrt|frac|dfrac|tfrac|text|sin|cos|tan|log|exp|lim|sum|int|vec|left|right|theta|alpha|beta|gamma|delta|lambda|sigma|omega|infty|approx|times|cdot|leq|geq|neq)$/.test(w.toLowerCase()));

  if (proseWords.length === 0 || (proseWords.length === 1 && trimmed.length <= 42)) {
    return `$${trimmed}$`;
  }

  // Caso 2: Prosa mixta con fragmentos LaTeX sueltos (ej. "El resultado es \frac{1}{2} unidades")
  // Envuelve secuencias que comienzan con un comando LaTeX o token^/_{...}
  const bareFragmentRegex =
    /(?:(?:\b[a-zA-Z0-9]+(?:\s*=\s*))?\\(?:dfrac|tfrac|cfrac|frac|binom)\s*\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}\s*\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}|\\sqrt(?:\[[^\]]*\])?\s*\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}|\\(?:vec|hat|bar|tilde|overline|underline)\s*\{[^{}]*\}|[a-zA-Z0-9)]+[\^_]\{[^{}]+\}|\\(?:alpha|beta|gamma|delta|epsilon|varepsilon|zeta|eta|theta|vartheta|iota|kappa|lambda|mu|nu|xi|pi|rho|sigma|tau|upsilon|phi|varphi|chi|psi|omega|Gamma|Delta|Theta|Lambda|Xi|Pi|Sigma|Phi|Psi|Omega|infty|pm|mp|times|cdot|div|leq|geq|le|ge|neq|ne|approx|equiv|propto|forall|exists|partial|nabla)\b)/g;

  return text.replace(bareFragmentRegex, frag => `$${frag}$`);
}

/**
 * Convierte texto con delimitadores y comandos LaTeX en texto plano legible
 * (útil para barras de búsqueda, URLs de Google/Wikipedia y logs).
 */
export function stripLatexToPlainText(text: string): string {
  if (!text) return '';
  return repairJsonMangledLatex(text)
    .replace(/\$\$|\$|\\\(|\\\)|\\\[|\\\]/g, ' ')
    .replace(/\\(?:d|t|c)?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '$1/$2')
    .replace(/\\sqrt\s*\{([^{}]*)\}/g, '√($1)')
    .replace(/\\text(?:bf|it|rm)?\s*\{([^{}]*)\}/g, '$1')
    .replace(/\\(?:mathbf|mathrm|mathit|mathbb|mathcal)\s*\{([^{}]*)\}/g, '$1')
    .replace(/\\times\b/g, '×')
    .replace(/\\cdot\b/g, '·')
    .replace(/\\div\b/g, '÷')
    .replace(/\\pm\b/g, '±')
    .replace(/\\le(?:q)?\b/g, '≤')
    .replace(/\\ge(?:q)?\b/g, '≥')
    .replace(/\\neq?\b/g, '≠')
    .replace(/\\approx\b/g, '≈')
    .replace(/\\infty\b/g, '∞')
    .replace(/\\pi\b/g, 'π')
    .replace(/\\theta\b/g, 'θ')
    .replace(/\\alpha\b/g, 'α')
    .replace(/\\beta\b/g, 'β')
    .replace(/\\gamma\b/g, 'γ')
    .replace(/\\delta\b/g, 'δ')
    .replace(/\\lambda\b/g, 'λ')
    .replace(/\\mu\b/g, 'μ')
    .replace(/\\sigma\b/g, 'σ')
    .replace(/\\omega\b/g, 'ω')
    .replace(/\\(?:left|right)\b/g, '')
    .replace(/\\[a-zA-Z]+/g, ' ')
    .replace(/[{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// ── 3. Detección automática de dominio matemático / cuantitativo ──────────────

const EXPLICIT_MATH_REQUEST_REGEX =
  /\b(?:c[aá]lculos?|ejercicios?\s+(?:pr[aá]cticos?|num[eé]ricos?|matem[aá]ticos?|de\s+c[aá]lculo)|problemas?\s+(?:num[eé]ricos?|pr[aá]cticos?|de\s+c[aá]lculo|matem[aá]ticos?)|f[oó]rmulas?\s+aplicadas?|resolver\s+ecuaciones?|matem[aá]ticas?|math(?:ematics)?|calculations?|step[\s-]by[\s-]step\s+problems?|numerical\s+problems?|algebra|calculus)\b/i;

const PURE_MATH_PATTERNS: Array<{ label: string; regex: RegExp; weight: number }> = [
  { label: 'Álgebra', regex: /\b(?:[aá]lgebra|ecuaci[oó]n(?:es)?\s+(?:lineal|cuadr[aá]tica|diferencial|exponencial|logar[ií]tmica|polin[oó]mica)|polinomios?|factorizaci[oó]n|despejar?|inecuaci[oó]n(?:es)?|sistemas?\s+de\s+ecuaciones|ra[ií]ces?\s+(?:cuadradas?|c[uú]bicas?|reales?|complejas?)|exponentes?|logaritmos?)\b/gi, weight: 2 },
  { label: 'Cálculo', regex: /\b(?:c[aá]lculo(?:\s+(?:diferencial|integral|vectorial|multivariable))?|derivadas?|antiderivadas?|integrales?(?:\s+(?:definid|indefinid|impropi|doble|triple))?|l[ií]mites?\s+(?:al\s+infinito|laterales?|de\s+una\s+funci[oó]n|indeterminad)|regla\s+de\s+la\s+cadena|l['’]h[oô]pital|taylor|maclaurin|gradiente|jacobian[oa]|divergencia|rotacional|laplacian[oa]|serie\s+de\s+fourier)\b/gi, weight: 2 },
  { label: 'Álgebra Lineal', regex: /\b(?:[aá]lgebra\s+lineal|matrices?|matriz|determinantes?|autovalores?|eigenvalores?|autovectores?|eigenvectores?|producto\s+(?:punto|escalar|cruz|vectorial)|espacio\s+vectorial|transformaci[oó]n\s+lineal|rango\s+de\s+una\s+matriz|inversa\s+de\s+una\s+matriz)\b/gi, weight: 2 },
  { label: 'Geometría y Trigonometría', regex: /\b(?:geometr[ií]a|trigonometr[ií]a|pit[aá]goras|seno|coseno|tangente|hipotenusa|catetos?|radianes?|circunferencia|par[aá]bola|elipse|hip[eé]rbola|[aá]rea\s+(?:del?|de\s+la)|volumen\s+(?:del?|de\s+la)|per[ií]metro|pol[ií]gonos?|pendiente\s+de\s+la\s+recta)\b/gi, weight: 2 },
  { label: 'Geometría Diferencial y Topología', regex: /\b(?:geometr[ií]a\s+diferencial|variedad(?:es)?\s+(?:diferenciables?|suaves?|riemannianas?)|espacio\s+tangente|espacio\s+cotangente|push[\s-]?forward|pull[\s-]?back|difeomorfismo|1[\s-]forma|k[\s-]forma|formas?\s+diferenciales?|campo\s+vectorial|tensor(?:es)?|curvatura|geod[eé]sica|fibrado\s+tangente|diferencial\s+total|derivaci[oó]n)\b/gi, weight: 2 },
  { label: 'Probabilidad y Estadística Matemática', regex: /\b(?:probabilidad(?:es)?|combinatoria|permutaci[oó]n(?:es)?|variaci[oó]n(?:es)?|teorema\s+de\s+bayes|distribuci[oó]n\s+(?:normal|binomial|poisson|gaussiana|t[\s-]student|chi[\s-]cuadrado)|varianza|desviaci[oó]n\s+est[aá]ndar|esperanza\s+matem[aá]tica|variable\s+aleatoria|regresi[oó]n\s+lineal|correlaci[oó]n\s+de\s+pearson|anova)\b/gi, weight: 2 },
  { label: 'Matemática Discreta y Números', regex: /\b(?:matem[aá]ticas?(?:\s+discreta|\s+aplicada|\s+b[aá]sica|\s+avanzada)?|aritm[eé]tica|n[uú]meros?\s+complejos?|sucesi[oó]n(?:es)?|series?\s+(?:geom[eé]trica|aritm[eé]tica|convergente|divergente)|progresi[oó]n(?:es)?|teor[ií]a\s+de\s+n[uú]meros|congruencia\s+m[oó]dulo|mcd|mcm)\b/gi, weight: 2 },
  { label: 'Cálculo Simbólico', regex: /\b(?:f\(x\)|g\(x\)|dy\/dx|d\/dx|f'\(x\)|f''\(x\)|dx\b|dt\b|teorema\s+fundamental\s+del\s+c[aá]lculo|m[aá]ximos?\s+y\s+m[ií]nimos?|puntos?\s+cr[ií]ticos?|concavidad|dominio\s+y\s+rango)\b/gi, weight: 2 },
];

const APPLIED_QUANT_PATTERNS: Array<{ label: string; regex: RegExp; weight: number }> = [
  { label: 'Física', regex: /\b(?:f[ií]sica|cinem[aá]tica|din[aá]mica|leyes?\s+de\s+newton|velocidad\s+(?:media|inicial|final|angular)|aceleraci[oó]n|movimiento\s+(?:rectil[ií]neo|parab[oó]lico|arm[oó]nico)|fuerza\s+neta|trabajo\s+y\s+energ[ií]a|energ[ií]a\s+(?:cin[eé]tica|potencial|mec[aá]nica)|ley\s+de\s+ohm|circuitos?\s+(?:en\s+serie|en\s+paralelo|el[eé]ctricos?)|resistencia\s+equivalente|termodin[aá]mica|[oó]ptica|frecuencia\s+y\s+longitud\s+de\s+onda|campo\s+(?:el[eé]ctrico|magn[eé]tico)|impulso\s+y\s+momento|presi[oó]n\s+hidrost[aá]tica|bernoulli)\b/gi, weight: 2 },
  { label: 'Química Cuantitativa', regex: /\b(?:estequiometr[ií]a|molaridad|molalidad|normalidad|moles?|masa\s+molar|peso\s+molecular|balanceo\s+de\s+ecuaciones?|reactivo\s+limitante|rendimiento\s+porcentual|gas(?:es)?\s+ideal(?:es)?|pv\s*=\s*nrt|ph\b|poh\b|pka\b|henderson[\s-]hasselbalch|entalp[ií]a|entrop[ií]a|energ[ií]a\s+libre\s+de\s+gibbs|constante\s+de\s+equilibrio|diluci[oó]n|c1v1)\b/gi, weight: 2 },
  { label: 'Finanzas y Economía Cuantitativa', regex: /\b(?:finanzas|matem[aá]tica\s+financiera|inter[eé]s\s+(?:simple|compuesto)|valor\s+actual\s+neto|van\b|tir\b|tasa\s+interna\s+de\s+retorno|anualidad(?:es)?|amortizaci[oó]n|elasticidad\s+precio|costo\s+marginal|ingreso\s+marginal|utilidad\s+marginal|punto\s+de\s+equilibrio|flujo\s+de\s+caja\s+descontado|wacc\b|roi\b|vpn\b)\b/gi, weight: 2 },
  { label: 'Bioestadística y Farmacocinética', regex: /\b(?:bioestad[ií]stica|epidemiolog[ií]a\s+cuantitativa|sensibilidad\s+y\s+especificidad|vpp\b|vpn\b|odds\s+ratio|riesgo\s+relativo|nnt\b|intervalo\s+de\s+confianza|valor[\s-]p\b|p[\s-]value|prueba\s+t|hip[oó]tesis\s+nula|farmacocin[eé]tica|aclaramiento|clearance|vida\s+media|volumen\s+de\s+distribuci[oó]n|dosis\s+(?:mg\/kg|pedi[aá]trica|de\s+carga|de\s+mantenimiento)|velocidad\s+de\s+infusi[oó]n|gotas\/min|cockcroft[\s-]gault|tasa\s+de\s+filtraci[oó]n\s+glomerular|anion\s+gap|osmolaridad|saag\b|criterios?\s+de\s+light)\b/gi, weight: 2 },
];

const MATH_SYMBOL_REGEX =
  /\\(?:frac|dfrac|tfrac|sqrt|int|sum|prod|lim|infty|pm|times|cdot|div|leq|geq|neq|approx|alpha|beta|gamma|theta|lambda|pi|sigma|omega)|[∫∑∏√∞±×÷≤≥≠≈πθΔ∂∇]|(?:\b[a-zA-Z]\s*'\s*\([a-zA-Z]\))|(?:\d+\s*[\^]\s*[\d{+-])|(?:\b[xyz]\s*\^\s*[\d{+-])/g;

const EQUATION_LINE_REGEX = /[a-zA-Z0-9)]\s*=\s*[a-zA-Z0-9(+-\\√]/g;

/**
 * Analiza título, categoría, tema objetivo, instrucciones y muestra documental
 * para determinar si la generación debe incluir ejercicios prácticos matemáticos y en qué proporción.
 */
export function detectMathDomain(input: {
  title?: string;
  category?: string;
  targetTopic?: string;
  customDirections?: string;
  sampleText?: string;
}): MathDomainProfile {
  const title = (input.title || '').trim();
  const category = (input.category || '').trim();
  const targetTopic = (input.targetTopic || '').trim();
  const customDirections = (input.customDirections || '').trim();
  const sampleText = (input.sampleText || '').slice(0, 6000);

  const metaText = `${title} ${category} ${targetTopic} ${customDirections}`;
  const fullText = `${metaText}\n${sampleText}`;

  const explicitUserMathRequest = EXPLICIT_MATH_REQUEST_REGEX.test(`${customDirections} ${targetTopic}`);
  const detectedSubdomains: string[] = [];
  const reasons: string[] = [];

  let pureScore = 0;
  let appliedScore = 0;

  // Coincidencias en metadatos pesan doble (título / categoría / tema objetivo)
  for (const pat of PURE_MATH_PATTERNS) {
    pat.regex.lastIndex = 0;
    const metaMatches = metaText.match(pat.regex) || [];
    pat.regex.lastIndex = 0;
    const bodyMatches = sampleText.match(pat.regex) || [];
    const score = metaMatches.length * (pat.weight * 2) + Math.min(bodyMatches.length, 4) * pat.weight;
    if (score > 0) {
      pureScore += score;
      if (!detectedSubdomains.includes(pat.label)) detectedSubdomains.push(pat.label);
    }
  }

  for (const pat of APPLIED_QUANT_PATTERNS) {
    pat.regex.lastIndex = 0;
    const metaMatches = metaText.match(pat.regex) || [];
    pat.regex.lastIndex = 0;
    const bodyMatches = sampleText.match(pat.regex) || [];
    const score = metaMatches.length * (pat.weight * 2) + Math.min(bodyMatches.length, 4) * pat.weight;
    if (score > 0) {
      appliedScore += score;
      if (!detectedSubdomains.includes(pat.label)) detectedSubdomains.push(pat.label);
    }
  }

  // Categoría directa de matemáticas
  const isPureMathCategory = /\b(?:matem[aá]t|c[aá]lculo|[aá]lgebra|geometr|trigonometr|estad[ií]stica\s+matem|math)/i.test(category);
  if (isPureMathCategory) {
    pureScore += 6;
    reasons.push(`Categoría matemática (${category})`);
  }

  // Densidad de notación simbólica y ecuaciones en la muestra
  MATH_SYMBOL_REGEX.lastIndex = 0;
  const symbolHits = (fullText.match(MATH_SYMBOL_REGEX) || []).length;
  EQUATION_LINE_REGEX.lastIndex = 0;
  const eqHits = (sampleText.match(EQUATION_LINE_REGEX) || []).length;

  if (symbolHits >= 6) {
    pureScore += Math.min(6, Math.floor(symbolHits / 3));
    reasons.push(`Alta densidad simbólica (${symbolHits} símbolos/comandos)`);
  } else if (symbolHits >= 3) {
    appliedScore += 2;
    reasons.push(`Notación matemática presente (${symbolHits} símbolos)`);
  }

  if (eqHits >= 4) {
    pureScore += 3;
    reasons.push(`Ecuaciones detectadas (${eqHits})`);
  } else if (eqHits >= 2) {
    appliedScore += 2;
    reasons.push(`Fórmulas detectadas (${eqHits})`);
  }

  if (explicitUserMathRequest) {
    reasons.push('Solicitud explícita de cálculos/ejercicios del usuario');
  }

  // Decisión de intensidad y proporción
  if (pureScore >= 4 && pureScore >= appliedScore) {
    return {
      isMathSuggested: true,
      intensity: 'pure-math',
      detectedSubdomains: detectedSubdomains.length > 0 ? detectedSubdomains : ['Matemáticas'],
      exerciseTargetRatio: 0.7,
      explicitUserMathRequest,
      reasons: reasons.length > 0 ? reasons : [`Subdominios detectados: ${detectedSubdomains.join(', ')}`],
    };
  }

  if (appliedScore >= 4 || (pureScore >= 2 && appliedScore >= 2) || explicitUserMathRequest) {
    const isExplicitPure =
      explicitUserMathRequest &&
      /\b(?:matem[aá]ticas?|c[aá]lculo|[aá]lgebra|ecuaci[oó]n|derivada|integral|geometr|trigonometr)\b/i.test(
        `${customDirections} ${targetTopic} ${category}`
      );
    return {
      isMathSuggested: true,
      intensity: isExplicitPure ? 'pure-math' : 'applied-quantitative',
      detectedSubdomains:
        detectedSubdomains.length > 0
          ? detectedSubdomains
          : [isExplicitPure ? 'Matemáticas' : 'Cálculo Aplicado'],
      exerciseTargetRatio: isExplicitPure ? 0.7 : 0.45,
      explicitUserMathRequest,
      reasons: reasons.length > 0 ? reasons : [`Subdominios cuantitativos: ${detectedSubdomains.join(', ')}`],
    };
  }

  return {
    isMathSuggested: false,
    intensity: 'none',
    detectedSubdomains: [],
    exerciseTargetRatio: 0,
    explicitUserMathRequest: false,
    reasons: [],
  };
}

// ── 4. Directiva estructurada de prompts para ejercicios matemáticos ──────────

export function buildMathPromptDirective(
  profile: MathDomainProfile,
  mode: 'smart-study' | 'targeted' | 'exam' | 'socratic' | 'followup'
): string {
  if (!profile.isMathSuggested || profile.intensity === 'none') {
    return '';
  }

  const pct = Math.round(profile.exerciseTargetRatio * 100);
  const domainsLabel = profile.detectedSubdomains.join(', ');

  if (mode === 'followup') {
    return `\n- FORMATO MATEMÁTICO (KaTeX): Si incluyes fórmulas, variables, derivadas, fracciones o cálculos, escríbelos siempre con LaTeX limpio entre delimitadores \`$...$\` (inline) o \`$$...$$\` (ecuación destacada), escapando barras en JSON (\`\\\\frac{a}{b}\`, \`\\\\sqrt{x}\`, \`\\\\times\`). Incluye un mini ejemplo numérico resuelto cuando aclare mejor el concepto.`;
  }

  if (mode === 'socratic') {
    return `\n- REFORMULACIÓN MATEMÁTICA ISOMÓRFICA (${domainsLabel}):
  1) Formula un **ejercicio nuevo con valores/coeficientes distintos** pero que evalúe el mismo procedimiento o teorema fallado.
  2) Resuelve el cálculo internamente ANTES de redactar la pregunta y sus opciones para garantizar exactitud total.
  3) Formatea TODA expresión matemática en enunciado, opciones y explicación con LaTeX/KaTeX limpio (\`$...$\` inline, \`$$...$$\` bloque), escapando doble barra en JSON (\`\\\\frac{a}{b}\`, \`\\\\sqrt{x}\`, \`\\\\theta\`, \`\\\\times\`).
  4) Verifica que ninguna opción sea matemáticamente equivalente a otra (ej. NUNCA pongas \`$0.5$\` y \`$\\\\frac{1}{2}$\` como opciones distintas).`;
  }

  const modeExtra =
    mode === 'exam'
      ? '- En examen universitario, exige ejercicios con desarrollo verificable y respuestas en su forma simplificada exacta (fracción irreducible, raíz simplificada o decimal redondeado claramente indicado).'
      : mode === 'targeted'
      ? '- Respeta el nivel elegido: Nivel 1 (cálculos directos de 1 paso), Nivel 2 (aplicación de 2 pasos o despeje con contexto), Nivel 3 (problemas combinados, casos límite o errores sutiles de signo/unidad/cadena).'
      : '- Combina ejercicios prácticos de resolución con formatos interactivos (emparejar expresión ↔ resultado, ordenar pasos de resolución, completar un término clave con drag-drop fuera de `$...$`, V/F sobre una igualdad o propiedad calculada).';

  return `
DIRECTIVA DE EJERCICIOS MATEMÁTICOS Y FORMATO LaTeX/KaTeX (${profile.intensity === 'pure-math' ? 'MATEMÁTICAS PURAS' : 'CIENCIAS CUANTITATIVAS'} · ${domainsLabel}):
- PROPORCIÓN OBLIGATORIA DE EJERCICIOS PRÁCTICOS (~${pct}% DEL LOTE):
  * Al menos el ${pct}% de las preguntas DEBEN ser **ejercicios prácticos resolubles** (cálculo numérico, despeje, simplificación, derivación, integración, conversión de unidades, balanceo o aplicación concreta de las fórmulas/métodos del documento), NO simples definiciones verbales de qué significa cada símbolo.
  * Usa datos numéricos y coeficientes limpios que produzcan resultados exactos o redondeos inequívocos; puedes crear variantes numéricas frescas fieles a los métodos y fórmulas del material base.
- VERIFICACIÓN INTERNA OBLIGATORIA:
  * Antes de escribir las opciones, resuelve el problema paso a paso y regístralo brevemente en el campo \`"verificacion_calculo"\` del JSON. Comprueba signos, exponentes, unidades y sustituciones.
- FORMATO LaTeX/KaTeX OBLIGATORIO EN TODO CAMPO:
  * Envuelve toda fórmula, ecuación, fracción, raíz, potencia, integral, matriz, vector, letra griega o unidad compuesta en \`$...$\` (inline) o \`$$...$$\` (ecuación destacada).
  * Escribe LaTeX estándar escapado una sola vez para JSON (\`"\\\\frac{1}{2}"\`, \`"\\\\partial z"\`, \`"\\\\delta(g\\\\circ F)"\`, \`"\\\\sqrt{16}"\`, \`"\\\\int_{0}^{2}"\`, \`"\\\\theta"\`, \`"\\\\pi"\`, \`"\\\\infty"\`); NO dupliques barras a cuádruple escape.
  * Mantén CADA fórmula inline \`$...$\` en UNA sola línea, SIN saltos de línea ni espacios pegados tras \`$\` de apertura ni antes de \`$\` de cierre (correcto: \`"$\\\\delta(g\\\\circ F)$"\`; prohibido: \`"$\\n\\\\delta(g\\\\circ F)$"\`).
  * Aplica formato KaTeX en: \`pregunta\`, TODAS las \`opciones\`/\`opciones_multiples\`, \`pares_emparejamiento\`, \`elementos_ordenados\`, \`banco_palabras\`, \`huecos_correctos\`, \`respuesta_modelo\` y \`retroalimentacion\`/\`explicacion\`.
  * En \`drag-drop\`, coloca SIEMPRE los huecos \`{0}\`, \`{1}\` **FUERA** de \`$...$\` (CORRECTO: \`"Al derivar $f(x)=x^{3}$, el coeficiente principal es {0}."\`; PROHIBIDO: \`"$f'(x) = {0}$"\`).
- DISTRACTORES SIN EQUIVALENCIAS DUPLICADAS:
  * En \`multiple-choice\` y \`multi-select\`, queda TERMINANTEMENTE PROHIBIDO incluir dos opciones matemáticamente equivalentes (ej. \`$0.5$\` y \`"$\\\\frac{1}{2}$"\`, o \`$2x+4$\` y \`$4+2x$\`).
  * Construye cada distractor a partir de un error típico real (error de signo, olvidar la regla de la cadena, sumar exponentes en lugar de multiplicarlos, olvidar el factor constante o equivocar la conversión de unidades).
- EXPLICACIONES PASO A PASO (\`tres_vinetas\` / \`explicacion\`):
  * Viñeta 1: Fórmula o teorema aplicable y sustitución de los datos dados (en KaTeX).
  * Viñeta 2: Desarrollo algebraico/numérico paso a paso hasta llegar al resultado exacto (en KaTeX).
  * Viñeta 3: Comprobación rápida o descripción del error típico que origina los distractores.
${modeExtra}`;
}

// ── 5. Parser numérico/simbólico seguro (sin eval / Function) ────────────────

function replaceLatexCommandWithCall(input: string, cmd: string, argsCount: number, replacer: (args: string[]) => string): string {
  const token = `\\${cmd}`;
  let out = input;
  let searchFrom = 0;

  while (searchFrom < out.length) {
    const idx = out.indexOf(token, searchFrom);
    if (idx === -1) break;
    // Asegurar límite de comando (que no sea prefijo de otro comando más largo)
    const afterCmd = out[idx + token.length] ?? '';
    if (/[a-zA-Z]/.test(afterCmd)) {
      searchFrom = idx + token.length;
      continue;
    }

    let cursor = idx + token.length;
    const args: string[] = [];
    let ok = true;

    for (let a = 0; a < argsCount; a++) {
      while (cursor < out.length && /\s/.test(out[cursor])) cursor++;
      if (out[cursor] === '{') {
        let depth = 0;
        const start = cursor + 1;
        while (cursor < out.length) {
          if (out[cursor] === '{') depth++;
          else if (out[cursor] === '}') {
            depth--;
            if (depth === 0) break;
          }
          cursor++;
        }
        if (depth !== 0) {
          ok = false;
          break;
        }
        args.push(out.slice(start, cursor));
        cursor++;
      } else if (cursor < out.length && /[a-zA-Z0-9]/.test(out[cursor])) {
        args.push(out[cursor]);
        cursor++;
      } else {
        ok = false;
        break;
      }
    }

    if (!ok) {
      searchFrom = idx + token.length;
      continue;
    }

    const replacement = replacer(args);
    out = out.slice(0, idx) + replacement + out.slice(cursor);
    searchFrom = idx + replacement.length;
  }

  return out;
}

function normalizeMathExprToAscii(raw: string): string {
  let s = repairJsonMangledLatex(String(raw || '')).trim();
  if (!s) return '';

  // Quitar delimitadores LaTeX externos e internos
  s = s.replace(/\$\$|\$|\\\(|\\\)|\\\[|\\\]/g, '');
  // Quitar \left, \right, \displaystyle, \text{...} de unidades si quedan vacías o comandos decorativos
  s = s.replace(/\\(?:left|right|displaystyle|textstyle|scriptstyle|quad|qquad|,|;|:|!)\b/g, ' ');
  s = s.replace(/\\(?:mathrm|mathbf|mathit|text|textbf|textit)\s*\{\s*\}/g, '');

  // Reemplazar \frac, \dfrac, \tfrac, \cfrac
  for (const cmd of ['dfrac', 'tfrac', 'cfrac', 'frac']) {
    s = replaceLatexCommandWithCall(s, cmd, 2, ([num, den]) => `((${num})/(${den}))`);
  }

  // Reemplazar \sqrt[n]{x} y \sqrt{x}
  s = s.replace(/\\sqrt\s*\[([^\]]+)\]\s*\{([^}]+)\}/g, '(($2)^(1/($1)))');
  s = replaceLatexCommandWithCall(s, 'sqrt', 1, ([arg]) => `sqrt(${arg})`);

  // Comandos de funciones y constantes
  s = s
    .replace(/\\(?:cdot|times)\b/g, '*')
    .replace(/\\div\b/g, '/')
    .replace(/\\pi\b/g, 'pi')
    .replace(/\\ln\b/g, 'ln')
    .replace(/\\log\b/g, 'log')
    .replace(/\\exp\b/g, 'exp')
    .replace(/\\sin\b|\\sen\b/g, 'sin')
    .replace(/\\cos\b/g, 'cos')
    .replace(/\\tan\b/g, 'tan')
    .replace(/\\abs\b/g, 'abs')
    .replace(/\\mathrm\{e\}/g, 'e')
    .replace(/\\mathrm\{pi\}/g, 'pi');

  // Caracteres Unicode matemáticos
  s = s
    .replace(/[−–—]/g, '-')
    .replace(/[×·]/g, '*')
    .replace(/÷/g, '/')
    .replace(/π/g, 'pi')
    .replace(/√\s*\(([^)]+)\)/g, 'sqrt($1)')
    .replace(/√\s*(\d+(?:[.,]\d+)?|[a-zA-Z])/g, 'sqrt($1)')
    .replace(/⁰/g, '^0')
    .replace(/¹/g, '^1')
    .replace(/²/g, '^2')
    .replace(/³/g, '^3')
    .replace(/⁴/g, '^4')
    .replace(/⁵/g, '^5')
    .replace(/⁶/g, '^6')
    .replace(/⁷/g, '^7')
    .replace(/⁸/g, '^8')
    .replace(/⁹/g, '^9');

  // Coma decimal (0,5 -> 0.5) sin romper separadores de miles evidentes (1,000 -> 1000)
  s = s.replace(/\b(\d{1,3}),(\d{3})(?!\d)\b/g, '$1$2');
  s = s.replace(/(\d),(\d+)/g, '$1.$2');

  // Porcentaje simple: 50% -> (50/100)
  s = s.replace(/(\d+(?:\.\d+)?)\s*\\%/g, '(($1)/100)');
  s = s.replace(/(\d+(?:\.\d+)?)\s*%/g, '(($1)/100)');

  // Llaves LaTeX restantes -> paréntesis
  s = s.replace(/\{/g, '(').replace(/\}/g, ')');

  // Eliminar espacios
  s = s.replace(/\s+/g, '');

  // Multiplicación implícita segura:
  // 2x -> 2*x, 2(x) -> 2*(x), )( -> )*(, x(y) -> x*(y) (sin romper funciones conocidas)
  const fnNames = new Set(['sqrt', 'abs', 'sin', 'cos', 'tan', 'ln', 'log', 'exp']);
  s = s.replace(/(\d)([a-zA-Z(])/g, (_m, d, next) => `${d}*${next}`);
  s = s.replace(/(\))(\d|[a-zA-Z(])/g, '$1*$2');
  s = s.replace(/([a-zA-Z]+)(\()/g, (m, word, paren) => {
    if (fnNames.has(word.toLowerCase())) return m;
    // "pi(" -> "pi*(" ; "x(" -> "x*("
    return `${word}*${paren}`;
  });
  // "pix" o "xpi" -> mantener pi como constante
  s = s.replace(/(?<![a-zA-Z])(pi)([a-zA-Z])(?![a-zA-Z])/g, '$1*$2');
  s = s.replace(/(?<![a-zA-Z])([a-zA-Z])(pi)(?![a-zA-Z])/g, '$1*$2');

  return s.toLowerCase();
}

type Token =
  | { type: 'num'; value: number }
  | { type: 'id'; value: string }
  | { type: 'op'; value: string }
  | { type: 'lparen' }
  | { type: 'rparen' };

function tokenizeMathExpr(expr: string): Token[] | null {
  const tokens: Token[] = [];
  let i = 0;

  while (i < expr.length) {
    const ch = expr[i];
    if (/\d|\./.test(ch)) {
      let numStr = '';
      let dotCount = 0;
      while (i < expr.length && /[\d.]/.test(expr[i])) {
        if (expr[i] === '.') dotCount++;
        if (dotCount > 1) return null;
        numStr += expr[i];
        i++;
      }
      const val = Number(numStr);
      if (!Number.isFinite(val)) return null;
      tokens.push({ type: 'num', value: val });
      continue;
    }
    if (/[a-z]/.test(ch)) {
      let id = '';
      while (i < expr.length && /[a-z]/.test(expr[i])) {
        id += expr[i];
        i++;
      }
      tokens.push({ type: 'id', value: id });
      continue;
    }
    if (ch === '+' || ch === '-' || ch === '*' || ch === '/' || ch === '^') {
      tokens.push({ type: 'op', value: ch });
      i++;
      continue;
    }
    if (ch === '(') {
      tokens.push({ type: 'lparen' });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'rparen' });
      i++;
      continue;
    }
    return null;
  }

  return tokens.length > 0 ? tokens : null;
}

function evalTokensRecursive(tokens: Token[], vars: Record<string, number>): number | null {
  let pos = 0;

  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  const parseExpr = (): number | null => {
    let left = parseTerm();
    if (left === null) return null;
    while (peek()?.type === 'op' && (peek() as { type: 'op'; value: string }).value.match(/^[+-]$/)) {
      const op = (consume() as { type: 'op'; value: string }).value;
      const right = parseTerm();
      if (right === null) return null;
      left = op === '+' ? left + right : left - right;
    }
    return left;
  };

  const parseTerm = (): number | null => {
    let left = parsePower();
    if (left === null) return null;
    while (peek()?.type === 'op' && (peek() as { type: 'op'; value: string }).value.match(/^[*/]$/)) {
      const op = (consume() as { type: 'op'; value: string }).value;
      const right = parsePower();
      if (right === null) return null;
      if (op === '/') {
        if (Math.abs(right) < 1e-12) return null;
        left = left / right;
      } else {
        left = left * right;
      }
    }
    return left;
  };

  const parsePower = (): number | null => {
    const base = parseUnary();
    if (base === null) return null;
    if (peek()?.type === 'op' && (peek() as { type: 'op'; value: string }).value === '^') {
      consume();
      const exp = parsePower();
      if (exp === null) return null;
      const res = Math.pow(base, exp);
      return Number.isFinite(res) ? res : null;
    }
    return base;
  };

  const parseUnary = (): number | null => {
    if (peek()?.type === 'op') {
      const op = (peek() as { type: 'op'; value: string }).value;
      if (op === '+' || op === '-') {
        consume();
        const val = parseUnary();
        if (val === null) return null;
        return op === '-' ? -val : val;
      }
    }
    return parsePrimary();
  };

  const parsePrimary = (): number | null => {
    const tok = peek();
    if (!tok) return null;

    if (tok.type === 'num') {
      consume();
      return tok.value;
    }

    if (tok.type === 'lparen') {
      consume();
      const inner = parseExpr();
      if (inner === null || peek()?.type !== 'rparen') return null;
      consume();
      return inner;
    }

    if (tok.type === 'id') {
      consume();
      const name = tok.value;
      if (name === 'pi') return Math.PI;
      if (name === 'e') return Math.E;

      if (peek()?.type === 'lparen') {
        consume();
        const arg = parseExpr();
        if (arg === null || peek()?.type !== 'rparen') return null;
        consume();
        switch (name) {
          case 'sqrt':
            return arg < 0 ? null : Math.sqrt(arg);
          case 'abs':
            return Math.abs(arg);
          case 'sin':
            return Math.sin(arg);
          case 'cos':
            return Math.cos(arg);
          case 'tan':
            return Math.tan(arg);
          case 'ln':
            return arg <= 0 ? null : Math.log(arg);
          case 'log':
            return arg <= 0 ? null : Math.log10(arg);
          case 'exp': {
            const val = Math.exp(arg);
            return Number.isFinite(val) ? val : null;
          }
          default:
            return null;
        }
      }

      if (Object.prototype.hasOwnProperty.call(vars, name)) {
        return vars[name];
      }
      return null;
    }

    return null;
  };

  const result = parseExpr();
  if (result === null || pos !== tokens.length || !Number.isFinite(result)) {
    return null;
  }
  return result;
}

/**
 * Evalúa de forma segura una expresión numérica pura (incluyendo fracciones, raíces, potencias,
 * porcentajes, `pi`, `e`, trig y logaritmos) sin utilizar `eval` ni `new Function`.
 */
export function parseSafeNumericExpression(raw: string): number | null {
  if (!raw || typeof raw !== 'string') return null;
  const ascii = normalizeMathExprToAscii(raw);
  if (!ascii || ascii.length > 160) return null;
  // Rechazar cualquier cadena con '=' o letras distintas de constantes/funciones conocidas
  if (ascii.includes('=')) return null;
  const tokens = tokenizeMathExpr(ascii);
  if (!tokens) return null;
  return evalTokensRecursive(tokens, {});
}

function stripLeadingVariableAssignment(expr: string): string {
  // Permite comparar "x = 5" con "5" o "f'(x) = 2x" con "2x"
  const eqIdx = expr.indexOf('=');
  if (eqIdx > 0 && eqIdx < expr.length - 1 && expr.indexOf('=', eqIdx + 1) === -1) {
    const lhs = expr.slice(0, eqIdx).trim();
    const rhs = expr.slice(eqIdx + 1).trim();
    if (/^[a-z](?:'*\([a-z]\))?$/i.test(lhs)) {
      return rhs;
    }
  }
  return expr;
}

/**
 * Compara dos respuestas matemáticas para determinar equivalencia exacta, numérica
 * (ej. `1/2`, `0.5`, `0,5`, `\frac{1}{2}`, `50%`) o simbólica de 1 variable en 4 puntos seguros.
 */
export function evaluateMathEquivalence(userRaw: string, targetRaw: string): MathEquivalenceResult {
  const rawU = repairJsonMangledLatex(String(userRaw || '')).trim();
  const rawT = repairJsonMangledLatex(String(targetRaw || '')).trim();
  if (!rawU || !rawT) return { isEquivalent: false, method: 'none' };

  const asciiU = normalizeMathExprToAscii(rawU);
  const asciiT = normalizeMathExprToAscii(rawT);
  if (!asciiU || !asciiT) return { isEquivalent: false, method: 'none' };

  if (asciiU === asciiT) {
    return { isEquivalent: true, method: 'exact' };
  }

  const cmpU = stripLeadingVariableAssignment(asciiU);
  const cmpT = stripLeadingVariableAssignment(asciiT);
  if (cmpU === cmpT) {
    return { isEquivalent: true, method: 'exact' };
  }

  // Equivalencia numérica con tolerancia relativa/absoluta
  const numU = parseSafeNumericExpression(cmpU);
  const numT = parseSafeNumericExpression(cmpT);
  if (numU !== null && numT !== null) {
    const diff = Math.abs(numU - numT);
    const tol = Math.max(1e-4, Math.abs(numT) * 1e-3);
    if (diff <= tol) {
      return { isEquivalent: true, method: 'numeric' };
    }
    return { isEquivalent: false, method: 'none' };
  }

  // Equivalencia simbólica para 1 variable (p. ej. x, t, n, y) evaluada en 4 puntos deterministas
  if (cmpU.includes('=') || cmpT.includes('=')) {
    return { isEquivalent: false, method: 'none' };
  }

  const tokensU = tokenizeMathExpr(cmpU);
  const tokensT = tokenizeMathExpr(cmpT);
  if (!tokensU || !tokensT) {
    return { isEquivalent: false, method: 'none' };
  }

  const reserved = new Set(['pi', 'e', 'sqrt', 'abs', 'sin', 'cos', 'tan', 'ln', 'log', 'exp']);
  const varsSet = new Set<string>();
  for (const tok of [...tokensU, ...tokensT]) {
    if (tok.type === 'id' && !reserved.has(tok.value)) {
      if (tok.value.length > 1) return { isEquivalent: false, method: 'none' };
      varsSet.add(tok.value);
    }
  }

  if (varsSet.size === 1) {
    const varName = Array.from(varsSet)[0];
    const samplePoints = [1.73, 2.41, -1.37, 0.63];
    let validSamples = 0;

    for (const pt of samplePoints) {
      const valU = evalTokensRecursive(tokensU, { [varName]: pt });
      const valT = evalTokensRecursive(tokensT, { [varName]: pt });
      if (valU === null || valT === null) continue;
      validSamples++;
      const diff = Math.abs(valU - valT);
      const tol = Math.max(1e-4, Math.abs(valT) * 1e-3);
      if (diff > tol) {
        return { isEquivalent: false, method: 'none' };
      }
    }

    if (validSamples >= 3) {
      return { isEquivalent: true, method: 'symbolic-sample' };
    }
  }

  return { isEquivalent: false, method: 'none' };
}
