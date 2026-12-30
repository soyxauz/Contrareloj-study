/**
 * Utilidad compartida de limpieza y normalización de texto para guiones y síntesis de voz de Podcast.
 * Evita que los motores TTS (Azure Edge Neural / Web Speech API) pronuncien nombres de símbolos en inglés
 * como "right arrow" / "it arrow", entidades HTML, comandos LaTeX o marcas Markdown.
 */

const RIGHT_ARROW_PATTERN = /(?:&[rR]arr;|&rightarrow;|&Rightarrow;|\\(?:longrightarrow|Longrightarrow|rightarrow|Rightarrow|implies|mapsto)\b|\\to\b|(?:--|==|-|=)>|[→➔➜➝➞➡⟶⟹⇒↦⇢⇨⇝↣])/g;
const LEFT_ARROW_PATTERN = /(?:&[lL]arr;|&leftarrow;|&Leftarrow;|\\(?:longleftarrow|Longleftarrow|leftarrow|Leftarrow)\b|<(?:--|-)|[←⇐⟵⟸⇠])/g;
const BIDI_ARROW_PATTERN = /(?:&[hH]arr;|&leftrightarrow;|&Leftrightarrow;|\\(?:longleftrightarrow|Longleftrightarrow|leftrightarrow|Leftrightarrow)\b|<->|<-->|<=>|[↔⇔⟷⟺⇄⇆])/g;
const ENGLISH_ARROW_NAME_PATTERN = /\b(?:rightwards?|leftwards?|upwards?|downwards?|bidirectional|left-right|right|left|up|down)\s+arrow(?!\s+function)\b/gi;
const ANY_UNICODE_ARROW_PATTERN = /[\u2190-\u21FF\u2794-\u27BF\u2B00-\u2B7F]/g;

/** Reglas reutilizables para que los prompts de IA redacten guiones de audio libres de flechas y símbolos. */
export const PODCAST_SPOKEN_SCRIPT_RULES = `REGLAS ESTRICTAS DE LOCUCIÓN (GUION HABLADO 100% NATURAL):
- PROHIBIDO usar flechas de cualquier tipo ("→", "<-", "->", "=>", "↔", "↑", "↓", "\\rightarrow", etc.), emojis, viñetas ni formato Markdown ("**", "__", "#", backticks).
- Expresa siempre relaciones causales, direcciones y variaciones con conectores naturales en español hablado (ej. "lo que lleva a", "produce", "hacia", "aumenta", "disminuye", "mayor o igual que") en lugar de abreviaturas simbólicas.`;

/**
 * Convierte expresiones matemáticas LaTeX a lenguaje natural hablado en español para síntesis TTS.
 */
export function sanitizeMathForSpeech(rawText: string): string {
  if (!rawText) return '';
  return String(rawText)
    .replace(/\\d?frac\{([^}]*)\}\{([^}]*)\}/g, ' $1 entre $2 ')
    .replace(/\\sqrt\{([^}]*)\}/g, ' raíz de $1 ')
    .replace(/\\(?:text|textbf|textit|mathrm|mathbf|mathcal|mathbb)\{([^}]*)\}/g, '$1')
    .replace(/\\partial\b/g, ' derivada parcial ')
    .replace(/\\nabla\b/g, ' nabla ')
    .replace(/\\infty\b/g, ' infinito ')
    .replace(/\\iint\b/g, ' integral doble ')
    .replace(/\\iiint\b/g, ' integral triple ')
    .replace(/\\int\b/g, ' integral ')
    .replace(/\\sum\b/g, ' sumatoria ')
    .replace(/\\prod\b/g, ' productoria ')
    .replace(/\\lim\b/g, ' límite ')
    .replace(/\\alpha\b/g, ' alfa ')
    .replace(/\\beta\b/g, ' beta ')
    .replace(/\\gamma\b/g, ' gamma ')
    .replace(/\\Gamma\b/g, ' gamma ')
    .replace(/\\delta\b/g, ' delta ')
    .replace(/\\Delta\b/g, ' delta ')
    .replace(/\\epsilon\b|\\varepsilon\b/g, ' épsilon ')
    .replace(/\\theta\b/g, ' zeta ')
    .replace(/\\lambda\b/g, ' lambda ')
    .replace(/\\mu\b/g, ' mu ')
    .replace(/\\pi\b/g, ' pi ')
    .replace(/\\rho\b/g, ' ro ')
    .replace(/\\sigma\b/g, ' sigma ')
    .replace(/\\omega\b/g, ' omega ')
    .replace(/\\Omega\b/g, ' omega ')
    .replace(/\\circ\b/g, ' compuesta con ')
    .replace(/\\cdot\b/g, ' por ')
    .replace(/\\times\b/g, ' por ')
    .replace(/\\div\b/g, ' dividido entre ')
    .replace(/\\pm\b/g, ' más o menos ')
    .replace(/\\neq\b|\\ne\b/g, ' diferente de ')
    .replace(/\\approx\b/g, ' aproximadamente ')
    .replace(/\\leq\b|\\le\b/g, ' menor o igual que ')
    .replace(/\\geq\b|\\ge\b/g, ' mayor o igual que ')
    .replace(/\\in\b/g, ' pertenece a ')
    .replace(/\\notin\b/g, ' no pertenece a ')
    .replace(/\\forall\b/g, ' para todo ')
    .replace(/\\exists\b/g, ' existe ')
    .replace(/\\rightarrow\b|\\to\b/g, ' tiende a ')
    .replace(/\^\{?2\}?/g, ' al cuadrado')
    .replace(/\^\{?3\}?/g, ' al cubo')
    .replace(/\\[,;:!]/g, ' ')
    .replace(/\\(?:\(|\)|\[|\])/g, ' ')
    .replace(/\$\$/g, ' ')
    .replace(/\$/g, '')
    .replace(/\\+([a-zA-Z]+)/g, ' $1 ')
    .replace(/[{}]/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Convierte flechas, símbolos matemáticos, entidades y marcas de formato en texto limpio y natural
 * listo tanto para mostrarse en la transcripción como para leerse en voz alta en español sin artefactos.
 */
export function sanitizePodcastText(rawText: string): string {
  if (!rawText) return '';

  let clean = sanitizeMathForSpeech(
    String(rawText)
      .replace(/https?:\/\/\S+/g, '')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, ' y ')
  )
    // Eliminar delimitadores Markdown (incluyendo pipes de tablas)
    .replace(/\|+/g, ', ')
    .replace(/[*_#`~[\]$]/g, '')
    // Verbalizar letras griegas, subíndices/superíndices y unidades frecuentes para Azure TTS en español
    .replace(/α/g, ' alfa ')
    .replace(/β/g, ' beta ')
    .replace(/γ/g, ' gamma ')
    .replace(/Δ|δ/g, ' delta ')
    .replace(/μ/g, ' micro ')
    .replace(/°C\b/g, ' grados Celsius ')
    .replace(/°F\b/g, ' grados Fahrenheit ')
    .replace(/CO₂|CO2/g, 'ce o dos')
    .replace(/H₂O|H2O/g, 'hache dos o')
    .replace(/O₂/g, 'oxígeno molecular')
    .replace(/Ca²⁺/g, 'calcio iónico')
    .replace(/×/g, ' por ')
    .replace(/÷/g, ' dividido entre ')
    .replace(/\b(\w+)\^2\b/g, '$1 al cuadrado')
    .replace(/\b(\w+)\^3\b/g, '$1 al cubo')
    .replace(/\bp\.?\s*ej\.?/gi, 'por ejemplo')
    .replace(/\bej\./gi, 'ejemplo')
    .replace(/\bvs\./gi, 'frente a')
    .replace(/\bmg\/dL\b/gi, 'miligramos por decilitro')
    .replace(/\bmmHg\b/g, 'milímetros de mercurio')
    // Viñetas, checkmarks y emojis decorativos
    .replace(/[•●◦▪▫▸▹►❖✓✔✕✗✖★☆◆◇■□🔹🔸📌💡✅❌⚠🎯📖🎧🔊]\uFE0F?/gu, ' ');

  // Flechas bidireccionales entre términos ("A ↔ B" -> "A y B")
  clean = clean.replace(BIDI_ARROW_PATTERN, ' y ');

  // Flechas de subida/bajada antes de limpiar el resto de flechas Unicode:
  // Si precede un sustantivo real (no conjunciones ni preposiciones como "y", "o", "en", "con"), usar "aumento de / disminución de".
  clean = clean
    .replace(
      /\s*(?:↑|⇑|\\uparrow\b|&uarr;)\s*(?=(?!(?:y|e|o|u|ni|que|pero|con|sin|por|para|en|a|de|al|del)\b)[A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9]{2,})/gi,
      ' aumento de '
    )
    .replace(/\s*(?:↑|⇑|\\uparrow\b|&uarr;)/g, ' en aumento')
    .replace(
      /\s*(?:↓|⇓|\\downarrow\b|&darr;)\s*(?=(?!(?:y|e|o|u|ni|que|pero|con|sin|por|para|en|a|de|al|del)\b)[A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9]{2,})/gi,
      ' disminución de '
    )
    .replace(/\s*(?:↓|⇓|\\downarrow\b|&darr;)/g, ' en descenso');

  // Flechas derechas e izquierdas contextuales:
  // Si ya hay verbo causal o preposición justo antes (ej. "lleva a → necrosis"), no duplicar conector ni coma.
  clean = clean.replace(
    new RegExp(
      `(^|[({\\[:;"'«¿¡]|\\b(?:a|al|hacia|en|para|por|con|de|del|sin|y|o|e|u|hasta|como|produc(?:e|en|ir|iendo)|caus(?:a|an|ar|ando)|gener(?:a|an|ar|ando)|provoc(?:a|an|ar|ando)|induc(?:e|en|ir|iendo)|estimul(?:a|an)|activ(?:a|an)|inhib(?:e|en)|conduc(?:e|en|iendo)\\s+a|llev(?:a|an|ando)\\s+a|result(?:a|an)\\s+en|da(?:n)?\\s+lugar\\s+a|origin(?:a|an)|desencaden(?:a|an)|implic(?:a|an)|signific(?:a|an)))\\s*(?:${RIGHT_ARROW_PATTERN.source}|${LEFT_ARROW_PATTERN.source})\\s*`,
      'gi'
    ),
    (_, prefix) => (prefix ? `${prefix} ` : '')
  );

  // Flechas remanentes entre conceptos ("obstrucción → isquemia" -> "obstrucción, isquemia")
  clean = clean
    .replace(new RegExp(`\\s*(?:${RIGHT_ARROW_PATTERN.source}|${LEFT_ARROW_PATTERN.source})\\s*`, 'g'), ', ')
    // Si el texto traía nombres literales heredados en inglés ("right arrow" / "left arrow")
    .replace(ENGLISH_ARROW_NAME_PATTERN, ', ')
    // Barrido final garantizado sobre cualquier glifo Unicode de flecha restante
    .replace(ANY_UNICODE_ARROW_PATTERN, ', ')
    // Operadores comunes que los motores TTS españoles pueden leer en inglés
    .replace(/≥|>=/g, ' mayor o igual que ')
    .replace(/≤|<=/g, ' menor o igual que ')
    .replace(/≠/g, ' diferente de ')
    .replace(/≈/g, ' aproximadamente ')
    .replace(/±/g, ' más o menos ')
    // Verbalizar <, > y & sueltos para evitar que rompan SSML en Edge TTS
    .replace(/(?<!<)<(?!=)/g, ' menor que ')
    .replace(/(?<!>)>(?!=)/g, ' mayor que ')
    .replace(/&/g, ' y ')
    // Normalizar puntuación y espacios tras sustituciones
    .replace(/\s+([,;:.!?])/g, '$1')
    .replace(/([,;:])\s*,+/g, '$1')
    .replace(/([.!?¿¡])\s*,+/g, '$1 ')
    .replace(/\s*,\s+(?=(?:y|e|o|u|hacia)\b)/gi, ' ')
    .replace(/^\s*[,;:\-–—]+\s*/, '')
    .replace(/\s*[,;]+\s*$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  return clean;
}
