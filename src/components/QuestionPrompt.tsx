import React, { useMemo } from 'react';
import { FormattedText } from './FormattedText';
import { useTheme } from '../services/themeService';
import {
  replaceBlankPlaceholdersOutsideMath,
  maskMathSpansWithPUA,
} from '../utils/mathDomainDetector';

export interface QuestionPromptProps {
  text: string;
  topic?: string;
  className?: string;
  inlineOnly?: boolean;
  as?: 'div' | 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6' | 'span' | 'p';
}

/**
 * Detecta y elimina cualquier lista residual de opciones (ej. A) ..., B) ..., C) ..., D) ...)
 * que haya sido concatenada al final del enunciado de la pregunta, evitando la duplicación
 * visual cuando las opciones interactivas ya se muestran en sus tarjetas o botones dedicados.
 */
export function stripEmbeddedOptionsFromStem(stem: string): string {
  if (!stem) return '';
  // 1. Recortar únicamente bloques alfabéticos de opciones (A) ... B) ... [C) ...])
  const alphaOptStart = /(?:(?:\r?\n)+|(?<=[?.!:])\s+)(?:\*\*)?(?:\([Aa]\)|\[[Aa]\]|[Aa][\).:\-])(?:\*\*)?\s+/;
  const alphaMatch = stem.search(alphaOptStart);
  if (alphaMatch !== -1) {
    const candidateTail = stem.slice(alphaMatch);
    const hasSecondAlpha = /(?:(?:\r?\n)+|\s+)(?:\*\*)?(?:\([Bb]\)|\[[Bb]\]|[Bb][\).:\-])(?:\*\*)?\s+/.test(candidateTail);
    if (hasSecondAlpha) {
      return stem.slice(0, alphaMatch).trim();
    }
  }
  // 2. Bloques numéricos (1) ... 2) ...) SOLO si están estrictamente al final sin pregunta posterior (`¿` o `?`)
  const numOptStart = /(?:(?:\r?\n)+|(?<=[?.!:])\s+)(?:\*\*)?(?:\(1\)|\[1\]|1[\).:\-])(?:\*\*)?\s+/;
  const numMatch = stem.search(numOptStart);
  if (numMatch !== -1) {
    const candidateTail = stem.slice(numMatch);
    const hasSecondNum = /(?:(?:\r?\n)+|\s+)(?:\*\*)?(?:\(2\)|\[2\]|2[\).:\-])(?:\*\*)?\s+/.test(candidateTail);
    const hasTrailingQuestion = /[¿?]/.test(candidateTail) || /\b(?:cu[aá]l|qu[eé]|ordena|seleccione|indique|identifica)\b/i.test(candidateTail.split('\n').slice(-1)[0] || '');
    if (hasSecondNum && !hasTrailingQuestion) {
      return stem.slice(0, numMatch).trim();
    }
  }
  return stem.trim();
}

/**
 * Aplica formato Markdown de énfasis a la parte nuclear o clave del enunciado,
 * garantizando que la parte importante sea negrita (font-extrabold / text-white)
 * y la contextual sea legible pero no negrita ni delgada (font-medium / text-slate-200).
 */
function wrapMultilineBold(fragment: string): string {
  return fragment
    .split('\n')
    .map((line) => {
      const t = line.trim();
      if (!t) return '';
      if (/^\*\*[\s\S]+\*\*$/.test(t)) return t;
      return `**${t}**`;
    })
    .join('\n');
}

function getEmphasizedQuestionMarkdown(text: string, topic?: string): string {
  if (!text) return '';
  // 0. Eliminar opciones residuales incrustadas en el tallo para que no se dupliquen con los botones de respuesta
  const cleanStem = stripEmbeddedOptionsFromStem(text);
  // Sanitizar marcadores de plantilla residuales ({0}, {1}) SOLO fuera de fórmulas LaTeX
  const sanitized = replaceBlankPlaceholdersOutsideMath(cleanStem, (num) => `[Espacio ${num + 1}]`);
  const trimmed = sanitized.trim();

  // 1. Si el texto ya tiene negritas explícitas en Markdown (**...** o __...__), balancearlas por línea si cruzan saltos de línea
  if (/\*\*[\s\S]+?\*\*|__[\s\S]+?__/.test(trimmed)) {
    const { masked, restore } = maskMathSpansWithPUA(trimmed);
    const processed = masked.replace(/\*\*([\s\S]+?)\*\*/g, (_m, inner) => wrapMultilineBold(inner));
    return restore(processed);
  }

  // Enmascarar segmentos LaTeX antes de aplicar heurísticas de énfasis Markdown
  const { masked, restore } = maskMathSpansWithPUA(trimmed);
  const emphasized = applyEmphasisHeuristics(masked, topic);
  return restore(emphasized);
}

function applyEmphasisHeuristics(trimmed: string, topic?: string): string {
  // 2. Prefijos con dos puntos (ej: "Caso Clínico:", "Aplicación Intermedia:", "Análisis Relacional:")
  const prefixMatch = trimmed.match(/^([A-Za-zÁÉÍÓÚáéíóúñ\s]{3,30}:)\s+(.+)$/);
  if (prefixMatch) {
    const prefix = prefixMatch[1];
    const rest = prefixMatch[2];
    return `${prefix} ${applyEmphasisHeuristics(rest, topic)}`;
  }

  // 3. Conceptos en comillas (ej: ¿Qué función desempeña "hemoglobina" en el contexto...?)
  if (/["«][^"»]{2,60}["»]/.test(trimmed)) {
    return trimmed.replace(/(["«][^"»]{2,60}["»])/g, '**$1**');
  }

  // 4. Viñeta clínica o contexto previo antes de la pregunta directa (más de 15 caracteres de contexto)
  const qMarkIndex = trimmed.indexOf('¿');
  if (qMarkIndex > 15) {
    const rawContext = trimmed.slice(0, qMarkIndex);
    const questionPart = trimmed.slice(qMarkIndex).trim();
    const separator = rawContext.includes('\n') ? '\n\n' : ' ';
    const context = rawContext.trim();
    return `${context}${separator}${wrapMultilineBold(questionPart)}`;
  }

  // 5. Coincidencia con el tema o concepto evaluado si fue provisto
  if (topic && topic.trim().length >= 3) {
    const cleanTopic = topic.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const topicRegex = new RegExp(`(\\b(?:el|la|los|las|un|una|del|de la)?\\s*)(${cleanTopic})\\b`, 'i');
    if (topicRegex.test(trimmed)) {
      return trimmed.replace(topicRegex, (_m, prefix, matchedTopic) => {
        return `${prefix}**${matchedTopic}**`;
      });
    }
  }

  // 6. Preguntas directas que inician con signo de interrogación "¿"
  if (trimmed.startsWith('¿')) {
    const framePatterns = [
      /^(¿(?:de acuerdo con|según|conforme a|en base a)\s+[^,]+,\s*)(.+)(\?)$/i,
      /^(¿(?:cuál de las siguientes opciones|cuál de los siguientes|cuáles de los siguientes)\s+(?:describe|es|corresponde|define|representa)?\s*)(.+)(\?)$/i,
      /^(¿(?:cuál|cuáles)\s+(?:es|son)\s+)(.+)(\?)$/i,
      /^(¿(?:qué|en qué)\s+(?:función|rol|mecanismo|organelo|estructura|proceso|fase|etapa)\s+(?:cumple|desempeña|tiene|se localiza|participa)?\s*)(.+)(\?)$/i,
      /^(¿(?:cómo|dónde|por qué|cuándo)\s+(?:se define|se lleva a cabo|se produce|actúa|opera|funciona)?\s*)(.+)(\?)$/i,
      /^(¿(?:qué|cómo|por qué|cuál|dónde)\s+(?:es|son|pasa|ocurre)\s+)(.+)(\?)$/i,
      /^(¿[^\s]+\s+[^\s]+\s+)(.+)(\?)$/i,
    ];

    for (const pat of framePatterns) {
      const m = trimmed.match(pat);
      if (m && m[2] && m[2].trim().length >= 3) {
        return `${m[1]}**${m[2]}**${m[3] || ''}`;
      }
    }
  }

  // 7. Enunciados imperativos o de selección
  const imperativeMatch = trimmed.match(/^(Selecciona|Identifica|Determina|Empareja|Indica|Señala|Elige|Ordena|Calcula|Resuelve|Deriva|Integra|Halla|Simplifica|Evalúa|Evalua|Factoriza|Encuentra|Demuestra|Convierte|Balancea)\s+([^:]+)(:?)$/i);
  if (imperativeMatch) {
    const verb = imperativeMatch[1];
    const rest = imperativeMatch[2];
    const colon = imperativeMatch[3] || '';
    const sobreMatch = rest.match(/^(.+?\b(?:sobre|respecto a|en relación con|con|para)\s+)(.+)$/i);
    if (sobreMatch) {
      return `${verb} ${sobreMatch[1]}**${sobreMatch[2]}**${colon}`;
    }
    return `${verb} **${rest}**${colon}`;
  }

  // 8. Respaldo general: resaltar el núcleo predicativo tras conectores comunes
  const connectorMatch = trimmed.match(/^(.+?\b(?:de|del|en|sobre|para|con)\s+)(.+)$/i);
  if (connectorMatch && connectorMatch[1].length >= 12 && connectorMatch[2].length >= 6) {
    return `${connectorMatch[1]}**${connectorMatch[2]}**`;
  }

  return trimmed;
}

function splitClinicalContextAndQuestion(text: string): { context: string; question: string } | null {
  if (!text) return null;
  const cleanStem = stripEmbeddedOptionsFromStem(text);
  const sanitized = replaceBlankPlaceholdersOutsideMath(cleanStem, (num) => `[Espacio ${num + 1}]`).trim();
  const qMarkIndex = sanitized.indexOf('¿');
  if (qMarkIndex > 15) {
    const rawContext = sanitized.slice(0, qMarkIndex).trim();
    const directQuestion = sanitized.slice(qMarkIndex).trim();
    if (rawContext && directQuestion) {
      return { context: rawContext, question: directQuestion };
    }
  }

  // Soporte para enunciados matemáticos de 2+ líneas sin signo "¿" (ej. "Sea $f(x) = x^3 - 3x$.\nDetermina $f'(2)$.")
  const nlIdx = sanitized.lastIndexOf('\n');
  if (nlIdx > 15) {
    const rawContext = sanitized.slice(0, nlIdx).trim();
    const directiveLine = sanitized.slice(nlIdx + 1).trim();
    const mathDirectiveRegex =
      /^(?:calcula|resuelve|determina|halla|deriva|integra|simplifica|eval[uú]a|encuentra|demuestra|factoriza|convierte|balancea|¿)/i;
    if (rawContext && directiveLine && mathDirectiveRegex.test(directiveLine)) {
      return { context: rawContext, question: directiveLine };
    }
  }

  return null;
}

export const QuestionPrompt: React.FC<QuestionPromptProps> = ({
  text,
  topic,
  className = '',
  inlineOnly = false,
  as: Component = 'div',
}) => {
  const { theme } = useTheme();
  const splitPrompt = useMemo(() => {
    if (inlineOnly) return null;
    return splitClinicalContextAndQuestion(text);
  }, [text, inlineOnly]);

  const formattedMarkdown = useMemo(() => {
    if (splitPrompt) return '';
    return getEmphasizedQuestionMarkdown(text, topic);
  }, [text, topic, splitPrompt]);

  const strongColorClass =
    theme === 'kitty'
      ? '[&_strong]:text-[#be185d] [&_b]:text-[#be185d]'
      : theme === 'light'
      ? '[&_strong]:text-[#181215] [&_b]:text-[#181215]'
      : '[&_strong]:text-[#f6f2f4] [&_b]:text-[#f6f2f4]';

  const baseTextColor =
    theme === 'kitty'
      ? 'text-pink-950'
      : theme === 'light'
      ? 'text-[#181215]'
      : 'text-[#f6f2f4]';

  const contextTextColor =
    theme === 'kitty'
      ? 'text-pink-900/90'
      : theme === 'light'
      ? 'text-[#4a3f45]'
      : 'text-[#cfc5cb]';

  if (splitPrompt) {
    const contextHasBlock = /\$\$|\\\[|\n/.test(splitPrompt.context);
    const questionHasBlock = /\$\$|\\\[|\n/.test(splitPrompt.question);
    return (
      <Component
        data-question-prompt
        className={`question-prompt select-text break-words max-w-full overflow-hidden tracking-[-0.015em] ${baseTextColor} ${className}`}
      >
        <span className={`block text-[15px] sm:text-[16px] font-medium leading-[1.45] mb-2 ${contextTextColor}`}>
          <FormattedText text={splitPrompt.context} inlineOnly={!contextHasBlock} />
        </span>
        <span className={`block text-[17px] sm:text-[19px] font-semibold leading-[1.35] tracking-[-0.02em] ${baseTextColor}`}>
          <FormattedText text={splitPrompt.question} inlineOnly={!questionHasBlock} />
        </span>
      </Component>
    );
  }

  const promptHasBlock = /\$\$|\\\[|\n/.test(formattedMarkdown);
  return (
    <Component
      data-question-prompt
      className={`question-prompt font-semibold ${baseTextColor} tracking-[-0.015em] select-text leading-[1.38] break-words max-w-full overflow-hidden [&_strong]:font-bold [&_strong]:tracking-[-0.015em] [&_b]:font-bold ${strongColorClass} ${className}`}
    >
      <FormattedText text={formattedMarkdown} inlineOnly={inlineOnly || !promptHasBlock} />
    </Component>
  );
};
