import React, { useMemo, useRef } from 'react';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import { useTheme } from '../services/themeService';
import type { GlossaryConcept } from '../utils/glossaryExtractor';
import { buildGlossaryMatcherRegex } from '../utils/glossaryExtractor';
import { escapeHtml, safeExternalHref } from '../utils/urlSafety';
import { cleanHeadingDisplayText, sanitizeMarkdownHeadings } from '../utils/markdownHeadingSanitizer';
import {
  repairJsonMangledLatex,
  splitTextAndMathSegments,
  autoWrapBareLatexIfNeeded,
} from '../utils/mathDomainDetector';

export type { GlossaryConcept };

export interface FormattedTextProps {
  text: string;
  className?: string;
  inlineOnly?: boolean;
  glossary?: GlossaryConcept[];
  onConceptClick?: (concept: GlossaryConcept, rect: DOMRect) => void;
}

/**
 * Balancea llaves { } faltantes o sobrantes en expresiones matemáticas incompletas o corruptas.
 * Elimina llaves de cierre '}' huérfanas al inicio o final y añade las llaves de cierre que falten.
 */
const balanceCurlyBraces = (str: string): string => {
  if (!str) return '';
  let openCount = 0;
  let clean = '';

  // Primera pasada: omitir llaves de cierre '}' huérfanas cuando openCount === 0
  for (let i = 0; i < str.length; i++) {
    const char = str[i];
    const prevChar = i > 0 ? str[i - 1] : '';
    const isEscaped = prevChar === '\\';

    if (char === '}' && !isEscaped && openCount === 0) {
      continue; // Omitir cierre huérfano sin apertura previa
    }
    if (char === '{' && !isEscaped) {
      openCount++;
    } else if (char === '}' && !isEscaped) {
      openCount--;
    }
    clean += char;
  }

  // Segunda pasada: limpiar llaves de cierre excedentes al final
  while (openCount < 0 && clean.endsWith('}')) {
    clean = clean.slice(0, -1);
    openCount++;
  }

  // Añadir llaves de cierre faltantes
  if (openCount > 0) {
    clean += '}'.repeat(openCount);
  }

  return clean;
};

/**
 * Convierte código LaTeX roto en un flujo visual limpio y elegante con flechas UTF-8 si KaTeX no lo puede compilar.
 */
const latexToCleanVisualFlow = (latex: string): string => {
  return (latex || '')
    .replace(/\${1,2}/g, ' ')
    .replace(/\\xrightarrow\s*\{\s*(?:\\text\s*\{)?([^}]+)\}?\}/g, ' → [$1] → ')
    .replace(/\\xrightarrow\b/g, ' → ')
    .replace(/\\(?:rightarrow|to)\b/g, ' → ')
    .replace(/\\leftarrow\b/g, ' ← ')
    .replace(/\\leftrightarrow\b/g, ' ⟷ ')
    .replace(/\\implies\b/g, ' ⇒ ')
    .replace(/\\iff\b/g, ' ⇔ ')
    .replace(/\\pm\b/g, ' ± ')
    .replace(/\\times\b/g, ' × ')
    .replace(/\\le(?:q)?\b/g, ' ≤ ')
    .replace(/\\ge(?:q)?\b/g, ' ≥ ')
    .replace(/\\text(?:bf|it)?\s*\{([^}]+)\}/g, '$1')
    .replace(/\\[a-zA-Z]+/g, ' ')
    .replace(/[{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
};

/**
 * Repara cadenas LaTeX generadas por IA que contengan tokens abortados, delimitadores $$ anidados o llaves rotas.
 */
const repairMathString = (raw: string): string => {
  let str = (raw || '').trim();
  if (!str) return '';

  // Si contiene delimitadores $$ o $ internos (ej: fórmula abortada y reiniciada en la misma línea)
  if (str.includes('$$')) {
    const segments = str.split('$$').map(s => s.trim()).filter(Boolean);
    // Buscar si el segmento final o alguno intermedio compila limpiamente por sí solo
    let bestSegment = '';
    for (let i = segments.length - 1; i >= 0; i--) {
      const seg = segments[i];
      try {
        const balanced = balanceCurlyBraces(seg);
        katex.renderToString(balanced, { throwOnError: true, strict: false });
        bestSegment = balanced;
        break;
      } catch {}
    }

    if (bestSegment) {
      str = bestSegment;
    } else {
      str = segments.reduce((a, b) => (b.length > a.length ? b : a), '');
    }
  }

  // Eliminar delimitadores $ sueltos sin escapar dentro de la fórmula
  str = str.replace(/(?<!\\)\$/g, '');

  // Limpiar comandos cortados o sin completar al final de la expresión (ej: \xrightarrow{\text{H o \text{)
  str = str.replace(/\\(?:xrightarrow|rightarrow|to|text|textbf|mathbf)\s*\{[^}]*$/g, '');
  str = str.replace(/\\(?:xrightarrow|rightarrow|to|text|textbf|mathbf)\s*$/g, '');

  // Balancear llaves
  str = balanceCurlyBraces(str);

  return str.trim();
};

/**
 * Renderiza de forma segura una expresión matemática o lógica con KaTeX.
 * CERO errores rojos en pantalla: ante cualquier fallo de sintaxis, se repara automáticamente
 * o se degrada a un flujo visual con tipografía impecable y flechas limpias.
 */
const katexRenderCache = new Map<string, string>();
const MAX_KATEX_CACHE = 500;

const renderKatexSafe = (math: string, displayMode: boolean = false): string => {
  const repairedInput = repairJsonMangledLatex(math);
  const cacheKey = `${displayMode ? 'D' : 'I'}:${repairedInput}`;
  const cached = katexRenderCache.get(cacheKey);
  if (cached !== undefined) return cached;
  const repaired = repairMathString(repairedInput);
  let out: string;
  try {
    out = katex.renderToString(repaired, {
      displayMode,
      throwOnError: true, // Impedir que KaTeX inserte código crudo rojo con clase 'katex-error'
      output: 'htmlAndMathml',
      strict: false,
    });
  } catch (err) {
    console.warn('[KaTeX Render Recovered with Visual Flow]', err);
    const flow = escapeHtml(latexToCleanVisualFlow(repairedInput));
    out = `<span class="katex-visual-flow inline-flex flex-wrap items-center gap-1.5 px-3 py-1 my-1 rounded-xl border text-xs font-semibold tracking-wide">${flow}</span>`;
  }
  if (katexRenderCache.size >= MAX_KATEX_CACHE) {
    const firstKey = katexRenderCache.keys().next().value;
    if (firstKey !== undefined) katexRenderCache.delete(firstKey);
  }
  katexRenderCache.set(cacheKey, out);
  return out;
};

interface ConceptualFlowStep {
  node: string;
  label?: string;
}

const parseConceptualArrowFlow = (rawMath: string): ConceptualFlowStep[] | null => {
  const s = (rawMath || '').trim();
  if (!/\\text\s*\{/.test(s)) return null;
  if (!/\\(?:xrightarrow|rightarrow|longrightarrow|to|implies|Rightarrow)/.test(s)) return null;
  if (/\\(?:frac|dfrac|tfrac|sum|prod|int|sqrt|lim|begin|end|matrix|aligned|cases)\b/.test(s)) return null;

  const arrowRegex = /\\(?:xrightarrow|longrightarrow|rightarrow|Rightarrow|implies|to)(?:\s*\[[^\]]*\])?(?:\s*\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\})?/g;
  const cleanNode = (val: string) =>
    val
      .replace(/\\text\s*\{([^{}]*)\}/g, '$1')
      .replace(/\\(?:mathbf|textbf|textit|mathrm|emph)\s*\{([^{}]*)\}/g, '$1')
      .replace(/[{}]/g, '')
      .replace(/\s+/g, ' ')
      .trim();

  const parts: ConceptualFlowStep[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = arrowRegex.exec(s)) !== null) {
    const nodeText = cleanNode(s.slice(lastIndex, match.index));
    const rawLabel = match[1] ? cleanNode(match[1]) : undefined;
    if (nodeText) {
      parts.push({ node: nodeText, label: rawLabel || undefined });
    }
    lastIndex = match.index + match[0].length;
  }
  const tailText = cleanNode(s.slice(lastIndex));
  if (tailText) {
    parts.push({ node: tailText });
  }
  return parts.length >= 2 ? parts : null;
};

/**
 * Reemplaza comandos LaTeX sueltos frecuentes si aparecen fuera de delimitadores matemáticos.
 */
const replaceLooseSymbols = (str: string): string => {
  return str
    .replace(/\\rightarrow\b/g, '→')
    .replace(/\\leftarrow\b/g, '←')
    .replace(/\\leftrightarrow\b/g, '↔')
    .replace(/\\implies\b/g, '⇒')
    .replace(/\\iff\b/g, '⇔')
    .replace(/\\le\b/g, '≤')
    .replace(/\\ge\b/g, '≥')
    .replace(/\\pm\b/g, '±')
    .replace(/\\neq\b/g, '≠')
    .replace(/\\approx\b/g, '≈')
    .replace(/\\times\b/g, '×')
    .replace(/\\cdot\b/g, '·')
    .replace(/\\in\b/g, '∈');
};

const cleanPlainGapText = (str: string): string =>
  replaceLooseSymbols(
    str.replace(/(^|\s)\*\*(?=[^\s*])|(?<=[^\s*])\*\*(?=\s|[.,;:!?)]|$)/g, '$1')
  );

const isPlainProseLine = (trimmed: string): boolean =>
  trimmed.length > 0 &&
  !trimmed.includes('|') &&
  !/^(#{1,6}\s|>|```|\$\$|\\\[|[-*•+]\s|\d+\.\s|[-*_]{3,}$)/.test(trimmed);

function balanceMultilineEmphasis(str: string): string {
  const lines = str.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!isPlainProseLine(trimmed)) continue;
    const countI = (trimmed.match(/\*\*/g) || []).length;
    if (countI % 2 === 0) continue;

    // Buscar únicamente la siguiente línea de prosa (permitiendo a lo sumo 1 línea en blanco entre párrafo partido)
    for (let k = i + 1, blanks = 0; k < lines.length; k++) {
      const candTrim = lines[k].trim();
      if (!candTrim) {
        blanks++;
        if (blanks > 1) break;
        continue;
      }
      if (!isPlainProseLine(candTrim)) break;
      const countK = (candTrim.match(/\*\*/g) || []).length;
      if (countK % 2 === 1) {
        lines[i] = `${lines[i].trimEnd()}**`;
        lines[k] = `**${lines[k].trimStart()}`;
        i = k;
        break;
      }
      break;
    }
  }
  return lines.join('\n');
}

/**
 * Parsea y renderiza texto con formato enriquecido eliminando la sintaxis cruda de Markdown (** y #)
 * y renderizando expresiones LaTeX/KaTeX completas (fórmulas, flujos lógicos con flechas y definiciones).
 */
export const FormattedText: React.FC<FormattedTextProps> = React.memo(({
  text,
  className = '',
  inlineOnly = false,
  glossary,
  onConceptClick,
}) => {
  const { theme } = useTheme();

  // Reemplazar "Perla Clave:" por "Nota:", suprimir "diapositiva" y normalizar fórmulas KaTeX
  const safeText = useMemo(() => {
    if (!text) return '';
    let out = repairJsonMangledLatex(text).replace(/\bPerlas?\s+Claves?\b\s*:/gi, 'Nota:');

    // No mencionar la palabra diapositiva en la guía de estudio
    out = out
      .replace(/\bdiapositiva\s+por\s+diapositiva\b/gi, 'sección por sección')
      .replace(/\bsecci[oó]n\s+por\s+secci[oó]n\s*\/\s*diapositiva\s+por\s+diapositiva\b/gi, 'sección por sección')
      .replace(/\bdiapositiva\s*[\/\-]\s*secci[oó]n\b/gi, 'sección')
      .replace(/\bsecci[oó]n\s*[\/\-]\s*diapositiva\b/gi, 'sección')
      .replace(/\b(?:en|de|la|esta|cada)\s+diapositivas?\b/gi, (match) => {
        return match.replace(/diapositivas?/i, (m) => m.toLowerCase().endsWith('s') ? 'secciones' : 'sección');
      })
      .replace(/\bDiapositivas?\s+(\d+)\b/g, 'Sección $1')
      .replace(/\bdiapositivas?\s+(\d+)\b/g, 'sección $1')
      .replace(/\bDiapositivas\b/g, 'Secciones')
      .replace(/\bDiapositiva\b/g, 'Sección')
      .replace(/\bdiapositivas\b/g, 'secciones')
      .replace(/\bdiapositiva\b/g, 'sección');

    // Reparar bloques KaTeX multilínea o en línea que tengan $$ duplicados o partidos internamente
    out = out.replace(/\$\$([\s\S]+?)\$\$/g, (match, inner) => {
      if (inner.includes('$$')) {
        const repaired = repairMathString(inner);
        return `$$${repaired}$$`;
      }
      return match;
    });

    // Limpiar marcas Markdown de encabezado sueltas (#, ##, ###) dentro de negritas y normalizar encabezados anidados (ej. 2.###)
    out = out.replace(/(\*{1,2}|_{1,2})#{1,6}\s*/g, (_m, p1) => p1);
    out = sanitizeMarkdownHeadings(out);

    // En textos cortos inline (opciones, fichas, pasos, vista previa), envolver comandos LaTeX sueltos
    if (inlineOnly) {
      out = autoWrapBareLatexIfNeeded(out);
    }

    return out;
  }, [text, inlineOnly]);

  // Mapa de conceptos en minúsculas para resolución O(1)
  const glossaryMap = useMemo(() => {
    if (!glossary || glossary.length === 0) return null;
    const map = new Map<string, GlossaryConcept>();
    for (const g of glossary) {
      map.set(g.term.toLowerCase(), g);
    }
    return map;
  }, [glossary]);

  // Expresión regular precompilada con fronteras Unicode para términos exactos
  const glossaryRegex = useMemo(() => {
    if (!glossary || glossary.length === 0) return null;
    return buildGlossaryMatcherRegex(glossary);
  }, [glossary]);

  // Contador de subrayados por término para balance estético (máximo 2 por concepto en el documento)
  const occurrenceCountMap = useRef<Map<string, number>>(new Map());
  occurrenceCountMap.current = new Map();

  if (!text) return null;

  // Helper para dividir un fragmento de texto plano e inyectar el subrayado punteado interactivo
  const renderPlainGlossaryNodes = (plainStr: string, keyPrefix: string): React.ReactNode[] => {
    if (!glossaryRegex || !glossaryMap || !onConceptClick || plainStr.length < 3) {
      return [plainStr];
    }

    glossaryRegex.lastIndex = 0;
    const nodes: React.ReactNode[] = [];
    let lastIdx = 0;
    let match: RegExpExecArray | null;

    while ((match = glossaryRegex.exec(plainStr)) !== null) {
      const matchIndex = match.index;
      const matchText = match[0];
      const lower = matchText.toLowerCase();
      const concept = glossaryMap.get(lower);

      if (!concept) continue;

      const currentCount = occurrenceCountMap.current.get(lower) || 0;
      // Permitir hasta 2 subrayados interactivos por término en el documento
      if (currentCount >= 2) {
        continue;
      }

      if (matchIndex > lastIdx) {
        nodes.push(plainStr.substring(lastIdx, matchIndex));
      }

      occurrenceCountMap.current.set(lower, currentCount + 1);

      nodes.push(
        <span
          key={`concept-${keyPrefix}-${matchIndex}`}
          role="button"
          tabIndex={0}
          onClick={(e) => {
            e.stopPropagation();
            onConceptClick(concept, e.currentTarget.getBoundingClientRect());
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onConceptClick(concept, e.currentTarget.getBoundingClientRect());
            }
          }}
          className={`border-b-2 border-dotted cursor-pointer select-text transition-[border-color,color] duration-150 inline font-inherit ${
            theme === 'dark'
              ? 'border-[#fb7185]/65 hover:border-[#fb7185] text-inherit hover:text-[#f6f2f4]'
              : theme === 'kitty'
              ? 'border-pink-500/80 hover:border-pink-600 text-inherit hover:text-pink-950'
              : 'border-[#be123c]/65 hover:border-[#be123c] text-inherit hover:text-[#181215]'
          }`}
          title={`Definición de "${concept.term}" (clic para ver)`}
        >
          {matchText}
        </span>
      );

      lastIdx = glossaryRegex.lastIndex;
    }

    if (lastIdx < plainStr.length) {
      nodes.push(plainStr.substring(lastIdx));
    }

    return nodes.length > 0 ? nodes : [plainStr];
  };

  // Renderizado inline de matemáticas enmascaradas primero con PUA (permite **...** sobre fórmulas KaTeX),
  // negrita, cursiva, código y enlaces, limpiando marcadores ** huérfanos de la IA.
  const renderInline = (
    str: string,
    keyPrefix: string = 'inline',
    allowGlossary: boolean = true
  ): React.ReactNode[] => {
    const mathSegments = splitTextAndMathSegments(str);
    const parts: React.ReactNode[] = [];
    const mathTokenMap = new Map<string, { value: string; display: boolean; start: number }>();
    const PUA_DIGITS = '\uE000\uE001\uE002\uE003\uE004\uE005\uE006\uE007\uE008\uE009';
    const PUA_END = '\uE00A';
    const canMaskWithPUA = !/[\uE000-\uE00A]/.test(str);

    const makeMathNode = (
      entry: { value: string; display: boolean; start: number },
      nodeKey: string
    ): React.ReactNode => {
      const html = renderKatexSafe(entry.value, entry.display);
      if (entry.display) {
        return (
          <span
            key={nodeKey}
            className={`katex-display-inline max-w-full overflow-x-auto overflow-y-hidden py-1 align-middle text-inherit ${
              inlineOnly ? 'my-0.5 mx-1 inline-block' : 'my-1.5 block text-center'
            }`}
            dangerouslySetInnerHTML={{ __html: html }}
          />
        );
      }
      return (
        <span
          key={nodeKey}
          className="katex-inline mx-0.5 text-inherit"
          dangerouslySetInnerHTML={{ __html: html }}
        />
      );
    };

    const pushPlain = (rawText: string, idxKey: string | number) => {
      if (!rawText) return;
      const chunks = canMaskWithPUA && mathTokenMap.size > 0
        ? rawText.split(/([\uE000-\uE009]+\uE00A)/g)
        : [rawText];
      chunks.forEach((chunk, cIdx) => {
        if (!chunk) return;
        const mathEntry = mathTokenMap.get(chunk);
        if (mathEntry) {
          parts.push(makeMathNode(mathEntry, `${keyPrefix}-katex-${idxKey}-${cIdx}-${mathEntry.start}`));
          return;
        }
        const cleaned = cleanPlainGapText(chunk).replace(/\*{2,}/g, '');
        if (!cleaned) return;
        if (allowGlossary && glossaryRegex && glossaryMap && onConceptClick) {
          parts.push(...renderPlainGlossaryNodes(cleaned, `${keyPrefix}-${idxKey}-${cIdx}`));
        } else {
          parts.push(cleaned);
        }
      });
    };

    const renderMarkdownTextSegment = (textSeg: string, segIdx: number, segAllowGlossary: boolean = allowGlossary) => {
      const mdRegex = /(\*\*[\s\S]+?\*\*|__[\s\S]+?__|`[^`]+`|\*[^*]+?\*|(?<![A-Za-z0-9_])_([^_\n]+)_(?![A-Za-z0-9_])|\[([^\]]+)\]\(([^)]+)\))/g;
      let lastIndex = 0;
      let match: RegExpExecArray | null;

      while ((match = mdRegex.exec(textSeg)) !== null) {
        if (match.index > lastIndex) {
          pushPlain(textSeg.substring(lastIndex, match.index), `${segIdx}-pre-${match.index}`);
        }

        const token = match[0];
        if (token.startsWith('**') && token.endsWith('**')) {
          const content = token.slice(2, -2);
          const isBoldDefinitionLabel = content.trim().endsWith(':');
          parts.push(
            <strong key={`${keyPrefix}-${segIdx}-b-${match.index}`} className={`font-bold tracking-normal ${
              theme === 'kitty' ? 'text-[#be185d]' : theme === 'dark' ? 'text-white' : 'text-zinc-950 font-black'
            }`}>
              {renderMarkdownInlineNodes(content, `${keyPrefix}-${segIdx}-b-${match.index}`, segAllowGlossary && !isBoldDefinitionLabel)}
            </strong>
          );
        } else if (token.startsWith('__') && token.endsWith('__')) {
          const content = token.slice(2, -2);
          const isBoldDefinitionLabel = content.trim().endsWith(':');
          parts.push(
            <strong key={`${keyPrefix}-${segIdx}-b-${match.index}`} className={`font-bold tracking-normal ${
              theme === 'kitty' ? 'text-[#be185d]' : theme === 'dark' ? 'text-white' : 'text-zinc-950 font-black'
            }`}>
              {renderMarkdownInlineNodes(content, `${keyPrefix}-${segIdx}-b-${match.index}`, segAllowGlossary && !isBoldDefinitionLabel)}
            </strong>
          );
        } else if (token.startsWith('`') && token.endsWith('`')) {
          const content = token.slice(1, -1);
          parts.push(
            <code
              key={`${keyPrefix}-${segIdx}-c-${match.index}`}
              className={`px-1.5 py-0.5 rounded-md border font-mono text-[11px] sm:text-xs ${
                theme === 'light'
                  ? 'bg-slate-100 border-slate-300 text-indigo-700 font-semibold'
                  : theme === 'kitty'
                  ? 'bg-pink-100 border-pink-200 text-pink-900 font-semibold'
                  : 'bg-thea-surfaceLight border-thea-border/80 text-amber-300'
              }`}
            >
              {content}
            </code>
          );
        } else if (token.startsWith('*') && token.endsWith('*')) {
          const content = token.slice(1, -1);
          parts.push(
            <em key={`${keyPrefix}-${segIdx}-i-${match.index}`} className={`italic ${
              theme === 'dark' ? 'text-slate-200' : 'text-zinc-800'
            }`}>
              {renderMarkdownInlineNodes(content, `${keyPrefix}-${segIdx}-i-${match.index}`, segAllowGlossary)}
            </em>
          );
        } else if (token.startsWith('_') && token.endsWith('_')) {
          const content = token.slice(1, -1);
          parts.push(
            <em key={`${keyPrefix}-${segIdx}-i-${match.index}`} className={`italic ${
              theme === 'dark' ? 'text-slate-200' : 'text-zinc-800'
            }`}>
              {renderMarkdownInlineNodes(content, `${keyPrefix}-${segIdx}-i-${match.index}`, segAllowGlossary)}
            </em>
          );
        } else if (token.startsWith('[') && token.includes('](')) {
          const linkMatch = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
          const validatedHref = linkMatch ? safeExternalHref(linkMatch[2]) : undefined;
          if (linkMatch && validatedHref) {
            parts.push(
              <a
                key={`${keyPrefix}-${segIdx}-a-${match.index}`}
                href={validatedHref}
                target="_blank"
                rel="noopener noreferrer"
                className={`underline underline-offset-2 transition-colors ${
                  theme === 'kitty'
                    ? 'text-pink-600 hover:text-pink-700'
                    : theme === 'light'
                    ? 'text-[#be123c] hover:text-[#e11d48]'
                    : 'text-[#fb7185] hover:text-[#fda4af]'
                }`}
              >
                {renderMarkdownInlineNodes(linkMatch[1], `${keyPrefix}-${segIdx}-al-${match.index}`, false)}
              </a>
            );
          } else {
            parts.push(linkMatch ? linkMatch[1] : token);
          }
        } else {
          parts.push(token);
        }

        lastIndex = mdRegex.lastIndex;
      }

      if (lastIndex < textSeg.length) {
        pushPlain(textSeg.substring(lastIndex), `${segIdx}-tail-${lastIndex}`);
      }
    };

    const renderMarkdownInlineNodes = (
      innerStr: string,
      innerKey: string,
      innerAllowGlossary: boolean
    ): React.ReactNode[] => {
      const savedLen = parts.length;
      const chunks = canMaskWithPUA && mathTokenMap.size > 0
        ? innerStr.split(/([\uE000-\uE009]+\uE00A)/g)
        : [innerStr];
      chunks.forEach((chunk, idx) => {
        if (!chunk) return;
        const entry = mathTokenMap.get(chunk);
        if (entry) {
          parts.push(makeMathNode(entry, `${innerKey}-mk-${idx}-${entry.start}`));
          return;
        }
        const cleaned = cleanPlainGapText(chunk).replace(/\*{2,}/g, '');
        if (!cleaned) return;
        if (innerAllowGlossary && glossaryRegex && glossaryMap && onConceptClick) {
          parts.push(...renderPlainGlossaryNodes(cleaned, `${innerKey}-g-${idx}`));
        } else {
          parts.push(cleaned);
        }
      });
      return parts.splice(savedLen);
    };

    if (canMaskWithPUA && mathSegments.some(s => s.type === 'math')) {
      let masked = '';
      for (const seg of mathSegments) {
        if (seg.type === 'math') {
          const tok = [...String(mathTokenMap.size)].map(d => PUA_DIGITS[Number(d)]).join('') + PUA_END;
          mathTokenMap.set(tok, { value: seg.value, display: seg.display, start: seg.start });
          masked += tok;
        } else {
          masked += seg.value;
        }
      }
      renderMarkdownTextSegment(masked, 0, allowGlossary);
    } else {
      mathSegments.forEach((seg, segIdx) => {
        if (seg.type === 'math') {
          parts.push(makeMathNode({ value: seg.value, display: seg.display, start: seg.start }, `${keyPrefix}-katex-${segIdx}-${seg.start}`));
        } else {
          renderMarkdownTextSegment(seg.value, segIdx, allowGlossary);
        }
      });
    }

    if (parts.length === 0) {
      pushPlain(str, 'empty');
    }

    return parts;
  };

  if (inlineOnly) {
    return <span className={className}>{renderInline(safeText)}</span>;
  }

  // Normalizar bloques ```markdown / ```md / ```latex y distribuir énfasis multi-línea (**...\n...**) por línea
  const normalizedInputText = balanceMultilineEmphasis(
    safeText.replace(/```(?:markdown|md|latex)\s*\n([\s\S]*?)```/gi, '$1')
  );

  // Parseo estructurado por bloques (código, tablas, matemáticas multi-línea, encabezados, citas, listas, párrafos)
  const lines = normalizedInputText.split('\n');
  const blocks: React.ReactNode[] = [];
  let currentList: { type: 'ul' | 'ol'; items: string[] } | null = null;
  const tableDelimiterRegex = /^\|?(?:\s*:?[-–—]{2,}:?\s*\|)+\s*(?:\s*:?[-–—]{2,}:?\s*)?\|?$/;

  const splitTableCells = (rowLine: string): string[] => {
    const stripped = rowLine.trim().replace(/^\|/, '').replace(/\|$/, '');
    const cells: string[] = [];
    let current = '';
    let inMath = false;
    for (let idx = 0; idx < stripped.length; idx++) {
      const ch = stripped[idx];
      if (ch === '\\' && idx + 1 < stripped.length && stripped[idx + 1] === '|') {
        current += '|';
        idx++;
        continue;
      }
      if (ch === '$') {
        inMath = !inMath;
      }
      if (ch === '|' && !inMath) {
        cells.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    cells.push(current.trim());
    return cells;
  };

  const flushList = (key: string) => {
    if (!currentList) return;
    if (currentList.type === 'ul') {
      blocks.push(
        <ul key={key} className="space-y-1.5 my-3 pl-1">
          {currentList.items.map((item, idx) => (
            <li key={idx} className={`flex items-start gap-2.5 text-xs sm:text-sm leading-relaxed ${
              theme === 'dark' ? 'text-slate-300' : 'text-zinc-800'
            }`}>
              <span className={`w-1.5 h-1.5 rounded-full mt-2 shrink-0 ${
                theme === 'light' ? 'bg-[#be123c]/75' : theme === 'kitty' ? 'bg-pink-500' : 'bg-[#e11d48]/80'
              }`} />
              <span className="flex-1 min-w-0">{renderInline(item)}</span>
            </li>
          ))}
        </ul>
      );
    } else {
      blocks.push(
        <ol key={key} className="space-y-1.5 my-3 pl-1">
          {currentList.items.map((item, idx) => (
            <li key={idx} className={`flex items-start gap-2.5 text-xs sm:text-sm leading-relaxed ${
              theme === 'dark' ? 'text-slate-300' : 'text-zinc-800'
            }`}>
              <span className={`text-xs font-bold font-mono mt-0.5 shrink-0 ${
                theme === 'light' ? 'text-indigo-600' : theme === 'kitty' ? 'text-pink-600' : 'text-amber-400'
              }`}>{idx + 1}.</span>
              <span className="flex-1 min-w-0">{renderInline(item)}</span>
            </li>
          ))}
        </ol>
      );
    }
    currentList = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    // Líneas vacías
    if (!trimmed) {
      if (currentList) flushList(`list-${i}`);
      continue;
    }

    // Bloques de código / pseudocódigo cercados (```)
    if (trimmed.startsWith('```')) {
      if (currentList) flushList(`list-${i}`);
      const codeLines: string[] = [];
      let j = i + 1;
      while (j < lines.length && !lines[j].trim().startsWith('```')) {
        codeLines.push(lines[j]);
        j++;
      }
      blocks.push(
        <pre
          key={`code-${i}`}
          className={`my-3 p-3.5 rounded-xl border overflow-x-auto font-mono text-xs leading-relaxed ${
            theme === 'light'
              ? 'bg-slate-100 border-slate-300 text-slate-900'
              : theme === 'kitty'
              ? 'bg-pink-50 border-pink-200 text-pink-950'
              : 'bg-slate-950/90 border-thea-border/70 text-slate-200'
          }`}
        >
          <code>{codeLines.join('\n')}</code>
        </pre>
      );
      i = j;
      continue;
    }

    // Regla horizontal
    if (/^(\-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      if (currentList) flushList(`list-${i}`);
      blocks.push(
        <hr
          key={`hr-${i}`}
          className={`my-4 ${
            theme === 'light' ? 'border-slate-200' : theme === 'kitty' ? 'border-pink-200' : 'border-thea-border/80'
          }`}
        />
      );
      continue;
    }

    // Tablas estructuradas en Markdown (con barras laterales o sin barras en los extremos si la siguiente línea es delimitadora)
    const startsWithPipedTable = trimmed.startsWith('|') && trimmed.endsWith('|') && trimmed.length > 2;
    const startsUnpipedTable =
      trimmed.includes('|') &&
      !trimmed.startsWith('>') &&
      !trimmed.startsWith('#') &&
      i + 1 < lines.length &&
      tableDelimiterRegex.test(lines[i + 1].trim());

    if (startsWithPipedTable || startsUnpipedTable) {
      if (currentList) flushList(`list-${i}`);

      const tableLines: string[] = [trimmed];
      let j = i + 1;
      while (j < lines.length) {
        const nextTrimmed = lines[j].trim();
        if (
          nextTrimmed &&
          nextTrimmed.includes('|') &&
          !nextTrimmed.startsWith('>') &&
          !nextTrimmed.startsWith('#') &&
          !nextTrimmed.startsWith('```')
        ) {
          tableLines.push(nextTrimmed);
          j++;
        } else if (
          !nextTrimmed &&
          j + 1 < lines.length &&
          lines[j + 1].trim().includes('|') &&
          !lines[j + 1].trim().startsWith('>') &&
          !lines[j + 1].trim().startsWith('#') &&
          !(
            tableLines.some(l => tableDelimiterRegex.test(l)) &&
            j + 2 < lines.length &&
            tableDelimiterRegex.test(lines[j + 2].trim())
          )
        ) {
          j++;
        } else {
          break;
        }
      }

      // Buscar la fila delimitadora (ej: | :--- | :--- | :--- | o --- | --- | ---)
      const delimiterIndex = tableLines.findIndex(l => tableDelimiterRegex.test(l));

      if (delimiterIndex !== -1 && tableLines.length >= 2) {
        const headerLines = tableLines.slice(0, delimiterIndex);
        const delimiterLine = tableLines[delimiterIndex];
        const bodyLines = tableLines.slice(delimiterIndex + 1);

        const alignments = splitTableCells(delimiterLine).map(c => {
          const col = c.trim();
          const left = col.startsWith(':');
          const right = col.endsWith(':');
          if (left && right) return 'text-center';
          if (right) return 'text-right';
          return 'text-left';
        });

        const headers = headerLines.length > 0 ? splitTableCells(headerLines[0]) : [];
        const colCount = Math.max(headers.length, alignments.length);
        const rows = bodyLines.map((rowLine) => {
          const parsed = splitTableCells(rowLine);
          while (parsed.length < colCount) parsed.push('');
          return parsed.slice(0, colCount);
        });

        blocks.push(
          <div
            key={`table-block-${i}`}
            className={`my-5 overflow-hidden rounded-2xl border transition-colors ${
              theme === 'light'
                ? 'bg-white border-[#eae3df] shadow-[0_2px_10px_-4px_rgba(24,18,21,0.06)]'
                : theme === 'kitty'
                ? 'bg-white border-pink-200 shadow-[0_2px_10px_-4px_rgba(236,72,153,0.08)]'
                : 'bg-[#150f15] border-white/[0.08] shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_6px_20px_-8px_rgba(0,0,0,0.45)]'
            }`}
          >
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs sm:text-sm">
                {headers.length > 0 && (
                  <thead className={`border-b transition-colors ${
                    theme === 'light'
                      ? 'bg-[#f6f1ef] border-[#eae3df] text-[#181215]'
                      : theme === 'kitty'
                      ? 'bg-pink-50 border-pink-200 text-pink-950'
                      : 'bg-[#1d141c] border-white/[0.08] text-[#f6f2f4]'
                  }`}>
                    <tr>
                      {headers.map((h, colIdx) => (
                        <th
                          key={`th-${i}-${colIdx}`}
                          className={`px-4 py-3 font-semibold uppercase tracking-wider text-[11px] border-r last:border-r-0 ${
                            theme === 'light'
                              ? 'border-[#eae3df] text-[#181215]'
                              : theme === 'kitty'
                              ? 'border-pink-200 text-pink-950'
                              : 'border-white/[0.06] text-[#f6f2f4]'
                          } ${alignments[colIdx] || 'text-left'}`}
                        >
                          {renderInline(h, `th-${i}-${colIdx}`, false)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                )}
                <tbody className={`divide-y transition-colors ${
                  theme === 'light'
                    ? 'divide-[#eae3df]/80'
                    : theme === 'kitty'
                    ? 'divide-pink-100'
                    : 'divide-white/[0.06]'
                }`}>
                  {rows.map((row, rIdx) => (
                    <tr
                      key={`tr-${i}-${rIdx}`}
                      className={`transition-colors ${
                        theme === 'light'
                          ? 'odd:bg-[#fbf8f6]/70 hover:bg-[#f6f1ef]'
                          : theme === 'kitty'
                          ? 'odd:bg-pink-50/40 hover:bg-pink-50/80'
                          : 'odd:bg-white/[0.015] hover:bg-white/[0.04]'
                      }`}
                    >
                      {row.map((cell, cIdx) => (
                        <td
                          key={`td-${i}-${rIdx}-${cIdx}`}
                          className={`px-4 py-3 leading-relaxed border-r last:border-r-0 ${
                            theme === 'light'
                              ? 'text-[#181215]/90 border-[#eae3df]/70'
                              : theme === 'kitty'
                              ? 'text-pink-950/90 border-pink-100'
                              : 'text-[#d8ced4] border-white/[0.05]'
                          } ${alignments[cIdx] || 'text-left'}`}
                        >
                          {renderInline(cell)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        );

        i = j - 1;
        continue;
      }
    }

    // Bloque matemático multi-línea ($$\n...\n$$ o \[\n...\n\])
    if (trimmed === '$$' || trimmed === '\\[' || ((trimmed.startsWith('$$') && !trimmed.endsWith('$$')) || (trimmed.startsWith('\\[') && !trimmed.endsWith('\\]')))) {
      if (currentList) flushList(`list-${i}`);
      const closingToken = trimmed.startsWith('$$') ? '$$' : '\\]';
      const firstPart = trimmed.slice(2).trim();
      const mathLines: string[] = firstPart ? [firstPart] : [];
      let j = i + 1;
      while (j < lines.length) {
        const nextT = lines[j].trim();
        if (nextT.endsWith(closingToken)) {
          const tailPart = nextT.slice(0, -2).trim();
          if (tailPart) mathLines.push(tailPart);
          break;
        }
        mathLines.push(lines[j]);
        j++;
      }
      const html = renderKatexSafe(mathLines.join('\n'), true);
      blocks.push(
        <div
          key={`math-multiline-${i}`}
          className={`my-3 p-3.5 sm:p-4 rounded-2xl border overflow-x-auto text-center transition-colors ${
            theme === 'light'
              ? 'bg-[#fbf8f6] border-[#eae3df] text-[#181215]'
              : theme === 'kitty'
              ? 'bg-pink-50/70 border-pink-200 text-pink-950'
              : 'bg-[#1a1219] border-white/[0.09] text-[#f6f2f4] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
          }`}
        >
          <div
            className={`katex-display-wrapper text-sm sm:text-base inline-block max-w-full ${
              theme === 'light' || theme === 'kitty' ? 'text-zinc-900 font-semibold' : 'text-slate-100'
            }`}
            dangerouslySetInnerHTML={{ __html: html }}
          />
        </div>
      );
      i = j;
      continue;
    }

    // Bloque matemático independiente / Flujo Lógico en línea propia (ej: $$\text{...}$$ o $\text{...}$)
    const isStandaloneMath =
      (trimmed.startsWith('$$') && trimmed.endsWith('$$') && trimmed.length > 4) ||
      (trimmed.startsWith('\\[') && trimmed.endsWith('\\]') && trimmed.length > 4) ||
      (trimmed.startsWith('$') && trimmed.endsWith('$') && trimmed.length > 2 && !trimmed.slice(1, -1).includes('$'));

    if (isStandaloneMath) {
      if (currentList) flushList(`list-${i}`);
      const mathContent = trimmed.startsWith('$$')
        ? trimmed.slice(2, -2)
        : trimmed.startsWith('\\[')
        ? trimmed.slice(2, -2)
        : trimmed.slice(1, -1);

      const flowSteps = parseConceptualArrowFlow(mathContent);
      if (flowSteps) {
        blocks.push(
          <div
            key={`flow-block-${i}`}
            className={`my-3.5 p-3.5 sm:p-4 rounded-2xl border transition-colors ${
              theme === 'light'
                ? 'bg-[#fbf8f6] border-[#eae3df] text-[#181215]'
                : theme === 'kitty'
                ? 'bg-pink-50/70 border-pink-200 text-pink-950'
                : 'bg-[#1a1219] border-white/[0.09] text-[#f6f2f4] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
            }`}
          >
            <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-2.5">
              {flowSteps.map((step, sIdx) => (
                <React.Fragment key={sIdx}>
                  <span
                    className={`px-3 py-1.5 rounded-xl text-xs sm:text-[13px] font-semibold leading-snug text-center border max-w-full ${
                      theme === 'light'
                        ? 'bg-white border-[#eae3df] text-[#181215] shadow-xs'
                        : theme === 'kitty'
                        ? 'bg-white/95 border-pink-200 text-pink-950 shadow-xs'
                        : 'bg-white/[0.06] border-white/[0.10] text-[#f6f2f4]'
                    }`}
                  >
                    {step.node}
                  </span>
                  {sIdx < flowSteps.length - 1 && (
                    <span className="inline-flex flex-col items-center justify-center px-0.5 shrink-0">
                      {step.label && (
                        <span
                          className={`text-[10px] font-medium leading-none mb-0.5 text-center max-w-[140px] ${
                            theme === 'light'
                              ? 'text-[#64595e]'
                              : theme === 'kitty'
                              ? 'text-pink-600'
                              : 'text-[#a89ca4]'
                          }`}
                        >
                          {step.label}
                        </span>
                      )}
                      <span
                        aria-hidden="true"
                        className={`text-sm font-bold leading-none ${
                          theme === 'light'
                            ? 'text-slate-400'
                            : theme === 'kitty'
                            ? 'text-pink-400'
                            : 'text-slate-400'
                        }`}
                      >
                        →
                      </span>
                    </span>
                  )}
                </React.Fragment>
              ))}
            </div>
          </div>
        );
        continue;
      }

      const html = renderKatexSafe(mathContent, true);
      blocks.push(
        <div
          key={`math-block-${i}`}
          className={`my-3 p-3.5 sm:p-4 rounded-2xl border overflow-x-auto text-center transition-colors ${
            theme === 'light'
              ? 'bg-[#fbf8f6] border-[#eae3df] text-[#181215]'
              : theme === 'kitty'
              ? 'bg-pink-50/70 border-pink-200 text-pink-950'
              : 'bg-[#1a1219] border-white/[0.09] text-[#f6f2f4] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
          }`}
        >
          <div
            className={`katex-display-wrapper text-sm sm:text-base inline-block max-w-full ${
              theme === 'light' || theme === 'kitty' ? 'text-zinc-900 font-semibold' : 'text-slate-100'
            }`}
            dangerouslySetInnerHTML={{ __html: html }}
          />
        </div>
      );
      continue;
    }

    // Encabezados H1 a H4 sin sintaxis # (Apple Books editorial — desactivando glosario para mantener títulos limpios)
    if (trimmed.startsWith('# ')) {
      if (currentList) flushList(`list-${i}`);
      blocks.push(
        <h1
          key={`h1-${i}`}
          className={`block text-xl sm:text-2xl font-bold mt-6 mb-2.5 tracking-[-0.025em] leading-[1.25] ${
            theme === 'light' ? 'text-[#181215]' : theme === 'kitty' ? 'text-pink-950' : 'text-[#f6f2f4]'
          }`}
        >
          {renderInline(cleanHeadingDisplayText(trimmed.replace(/^#\s+/, '')), `h1-${i}`, false)}
        </h1>
      );
      continue;
    }

    if (trimmed.startsWith('## ')) {
      if (currentList) flushList(`list-${i}`);
      blocks.push(
        <h2
          key={`h2-${i}`}
          className={`block text-lg sm:text-xl font-semibold mt-5 mb-2 tracking-[-0.02em] border-b pb-1.5 ${
            theme === 'light'
              ? 'text-[#181215] border-[#eae3df]'
              : theme === 'kitty'
              ? 'text-pink-900 border-pink-200'
              : 'text-[#f6f2f4]/95 border-white/[0.08]'
          }`}
        >
          {renderInline(cleanHeadingDisplayText(trimmed.replace(/^##\s+/, '')), `h2-${i}`, false)}
        </h2>
      );
      continue;
    }

    if (trimmed.startsWith('### ')) {
      if (currentList) flushList(`list-${i}`);
      blocks.push(
        <h3
          key={`h3-${i}`}
          className={`block text-base sm:text-[17px] font-semibold mt-4 mb-1.5 tracking-[-0.015em] ${
            theme === 'dark' ? 'text-[#d8ced4]' : theme === 'kitty' ? 'text-pink-800' : 'text-[#3b2f35]'
          }`}
        >
          {renderInline(cleanHeadingDisplayText(trimmed.replace(/^###\s+/, '')), `h3-${i}`, false)}
        </h3>
      );
      continue;
    }

    if (trimmed.startsWith('#### ')) {
      if (currentList) flushList(`list-${i}`);
      blocks.push(
        <h4
          key={`h4-${i}`}
          className={`block text-sm sm:text-[15px] font-semibold mt-3 mb-1 ${
            theme === 'dark' ? 'text-[#c4b8c0]' : theme === 'kitty' ? 'text-pink-800/90' : 'text-[#4e4047]'
          }`}
        >
          {renderInline(cleanHeadingDisplayText(trimmed.replace(/^####\s+/, '')), `h4-${i}`, false)}
        </h4>
      );
      continue;
    }

    if (trimmed.startsWith('##### ')) {
      if (currentList) flushList(`list-${i}`);
      blocks.push(
        <h5
          key={`h5-${i}`}
          className={`block text-xs sm:text-sm font-semibold mt-2.5 mb-1 ${
            theme === 'dark' ? 'text-slate-200' : 'text-zinc-800 font-bold'
          }`}
        >
          {renderInline(cleanHeadingDisplayText(trimmed.replace(/^#####\s+/, '')), `h5-${i}`, false)}
        </h5>
      );
      continue;
    }

    if (trimmed.startsWith('###### ')) {
      if (currentList) flushList(`list-${i}`);
      blocks.push(
        <h6
          key={`h6-${i}`}
          className={`block text-xs font-semibold uppercase tracking-wide mt-2 mb-1 ${
            theme === 'dark' ? 'text-slate-300' : 'text-zinc-700'
          }`}
        >
          {renderInline(cleanHeadingDisplayText(trimmed.replace(/^######\s+/, '')), `h6-${i}`, false)}
        </h6>
      );
      continue;
    }

    // Citas agrupadas (Blockquote multi-línea)
    if (trimmed.startsWith('> ') || trimmed === '>') {
      if (currentList) flushList(`list-${i}`);
      const quoteLines: string[] = [];
      let j = i;
      while (j < lines.length) {
        const qTrim = lines[j].trim();
        if (qTrim.startsWith('> ') || qTrim === '>') {
          const textPart = qTrim.replace(/^>\s?/, '');
          if (textPart) quoteLines.push(textPart);
          j++;
        } else {
          break;
        }
      }
      blocks.push(
        <blockquote
          key={`bq-${i}`}
          className={`border-l-3 pl-4 pr-3 py-2.5 my-3 rounded-r-xl text-xs sm:text-sm italic leading-relaxed space-y-1 transition-colors ${
            theme === 'light'
              ? 'border-amber-500 bg-amber-50 text-amber-950'
              : theme === 'kitty'
              ? 'border-pink-500 bg-pink-50 text-pink-950'
              : 'border-amber-400 bg-amber-500/10 text-amber-200'
          }`}
        >
          {quoteLines.map((ql, qIdx) => (
            <p key={qIdx}>{renderInline(ql)}</p>
          ))}
        </blockquote>
      );
      i = j - 1;
      continue;
    }

    // Listas desordenadas (- item, * item, • item, + item)
    if (/^[-*•+]\s+/.test(trimmed)) {
      const itemText = trimmed.replace(/^[-*•+]\s+/, '');
      if (!currentList || currentList.type !== 'ul') {
        if (currentList) flushList(`list-${i}`);
        currentList = { type: 'ul', items: [itemText] };
      } else {
        currentList.items.push(itemText);
      }
      continue;
    }

    // Listas ordenadas (1. item)
    if (/^\d+\.\s+/.test(trimmed)) {
      const itemText = trimmed.replace(/^\d+\.\s+/, '');
      if (!currentList || currentList.type !== 'ol') {
        if (currentList) flushList(`list-${i}`);
        currentList = { type: 'ol', items: [itemText] };
      } else {
        currentList.items.push(itemText);
      }
      continue;
    }

    // Si había una lista acumulada y encontramos un párrafo normal, cerrarla
    if (currentList) flushList(`list-${i}`);

    // Párrafo normal
    blocks.push(
      <p key={`p-${i}`} className={`my-1.5 text-xs sm:text-sm leading-relaxed ${
        theme === 'dark' ? 'text-slate-300' : 'text-zinc-800'
      }`}>
        {renderInline(trimmed)}
      </p>
    );
  }

  if (currentList) {
    flushList(`list-final`);
  }

  return <div className={`formatted-content ${className}`}>{blocks}</div>;
});
