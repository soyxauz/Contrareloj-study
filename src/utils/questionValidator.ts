import type { Question, QuestionType } from '../types';

/**
 * Expresiones regulares para detectar opciones de relleno, tautológicas o vacías
 * como "Opción A", "Opción B", "Literal C", "Alternativa 1", "Option A", "a)", etc.
 */
const PLACEHOLDER_OPTION_REGEX =
  /^(opci[oó]n|option|literal|alternativa|inciso|respuesta|choice)(\s+adicional)?\s*([a-e0-9\.\)\:\-])*$/i;

const SINGLE_LETTER_REGEX = /^[a-e][\.\)\:\-]?$/i;

const PLACEHOLDER_MATCHING_VALUE_REGEX =
  /^(?:elemento|concepto|termino|t[eé]rmino|item|[ií]tem|definici[oó]n|descripci[oó]n|fase|etapa|fase\s+o\s+(?:etapa|componente)|propiedad|respuesta|significado|match|clave|valor|n\/a|ningun[oa]?|undefined|null)(?:\s*(?:#?\d+|[a-e]))?$/i;

/**
 * Determina si un término o definición dentro de un par de emparejamiento es vacío o texto de relleno.
 */
export function isPlaceholderMatchingValue(
  text: string | null | undefined,
  role: 'term' | 'definition'
): boolean {
  if (typeof text !== 'string') return true;
  const trimmed = text.trim();
  const minLen = role === 'term' ? 2 : 4;
  if (trimmed.length < minLen) return true;
  if (PLACEHOLDER_MATCHING_VALUE_REGEX.test(trimmed)) return true;
  if (/^(?:sin|falta)\s+(?:definici[oó]n|concepto|descripci[oó]n)$/i.test(trimmed)) return true;
  return false;
}

/**
 * Determina si el texto de una opción es un comodín o marcador de posición sin contenido sustantivo.
 */
export function isPlaceholderOption(text: string | null | undefined): boolean {
  if (typeof text !== 'string') return true;
  const trimmed = text.trim();
  if (trimmed.length < 2) return true;

  if (SINGLE_LETTER_REGEX.test(trimmed)) return true;
  if (PLACEHOLDER_OPTION_REGEX.test(trimmed)) return true;

  // Fragmentos huérfanos que terminan en dos puntos o frases como "las siguientes:"
  if (/^(?:las|los)\s+siguientes:?$/i.test(trimmed)) return true;
  if (/^(?:las|los)\s+anteriores:?$/i.test(trimmed)) return true;
  if (/^las siguientes$/i.test(trimmed)) return true;
  if (trimmed.endsWith(':') && trimmed.length < 35) return true;

  const lower = trimmed.toLowerCase();
  if (
    lower === 'texto de la opción' ||
    lower === 'texto de la opcion' ||
    lower === 'default option' ||
    lower === 'opción por defecto' ||
    lower === 'opcion por defecto' ||
    lower === 'respuesta aquí' ||
    lower === 'respuesta aqui' ||
    lower === 'distractor' ||
    lower === 'distractor 1' ||
    lower === 'distractor 2' ||
    lower === 'distractor 3' ||
    lower === 'opción' ||
    lower === 'opcion' ||
    lower === 'undefined' ||
    lower === 'null'
  ) {
    return true;
  }

  return false;
}

/**
 * Valida si el enunciado de la pregunta tiene suficiente sustancia académica y no está truncado.
 */
export function isValidQuestionStem(stem: string | null | undefined): boolean {
  if (typeof stem !== 'string') return false;
  const trimmed = stem.trim();
  if (trimmed.length < 12) return false;

  // Enunciados puramente genéricos o preámbulos vacíos sin contenido real
  const lower = trimmed.toLowerCase();
  if (
    lower === 'selecciona la opción correcta:' ||
    lower === 'selecciona la opcion correcta:' ||
    lower === 'selecciona la opción correcta' ||
    lower === 'selecciona la respuesta correcta:' ||
    lower === 'elige la opción correcta:' ||
    lower === 'pregunta 1:' ||
    lower === 'pregunta:' ||
    /^(?:análisis crítico:\s*)?evalúa la rigurosidad conceptual de la siguiente proposición:?\s*$/i.test(lower) ||
    /^(?:análisis crítico:\s*)?evalúa si la siguiente proposición es fidedigna o incurre en error conceptual:?\s*$/i.test(lower)
  ) {
    return false;
  }

  // Verificación de enunciado amputado o truncado al final
  if (/[(\[{/]\s*$/.test(trimmed)) return false;
  if (/\b(?:debido a que|porque|puesto que|dado que|es decir)\s*[:?]?$/i.test(trimmed)) return false;

  // Si hace alusión a "este paciente" o "el caso clínico", debe contener un escenario mínimo de al menos 45 caracteres
  if (
    /\b(?:este paciente|el paciente descrito|dicho paciente|el caso anterior|la paciente de|el cuadro expuesto)\b/i.test(
      trimmed
    ) &&
    trimmed.length < 45
  ) {
    return false;
  }

  return true;
}

/**
 * Retorna la razón por la que una pregunta NO cumple el estándar de calidad, o null si es válida.
 */
export function explainQuestionNonCompliance(q: any): string | null {
  if (!q || typeof q !== 'object') return 'Objeto de pregunta nulo o inválido';
  if (!q.id) return 'La pregunta carece de identificador (id)';
  if (!isValidQuestionStem(q.question)) return 'El enunciado de la pregunta es demasiado corto, genérico o está incompleto';

  const type: QuestionType = q.type || 'multiple-choice';

  if (type === 'multiple-choice') {
    if (!Array.isArray(q.options) || q.options.length < 2) {
      return `Tipo multiple-choice requiere al menos 2 opciones (tiene ${q.options?.length || 0})`;
    }
    for (let i = 0; i < q.options.length; i++) {
      if (isPlaceholderOption(q.options[i])) {
        return `La opción ${i + 1} ("${q.options[i]}") es un marcador de posición no admisible`;
      }
    }
    // Verificar duplicados exactos
    const unique = new Set(q.options.map((o: string) => (typeof o === 'string' ? o.trim().toLowerCase() : '')));
    if (unique.size !== q.options.length) {
      return 'Existen opciones duplicadas en la pregunta';
    }
    if (typeof q.correctIndex !== 'number' || q.correctIndex < 0 || q.correctIndex >= q.options.length) {
      return `Índice de respuesta correcta inválido (${q.correctIndex})`;
    }
    return null;
  }

  if (type === 'multi-select') {
    const opts = q.options || q.options_multiples;
    if (!Array.isArray(opts) || opts.length < 3) {
      return `Tipo multi-select requiere al menos 3 opciones (tiene ${opts?.length || 0})`;
    }
    for (let i = 0; i < opts.length; i++) {
      if (isPlaceholderOption(opts[i])) {
        return `La opción multi-select ${i + 1} ("${opts[i]}") es un marcador de posición ('Opción A/B', etc.) no admisible`;
      }
    }
    const unique = new Set(opts.map((o: string) => (typeof o === 'string' ? o.trim().toLowerCase() : '')));
    if (unique.size !== opts.length) {
      return 'Existen opciones multi-select duplicadas';
    }
    const correct = Array.isArray(q.correctIndices)
      ? q.correctIndices
      : Array.isArray(q.indices_correctos)
      ? q.indices_correctos
      : [];
    if (correct.length === 0) {
      return 'Pregunta multi-select sin ningún índice correcto configurado';
    }
    return null;
  }

  if (type === 'true-false') {
    const trimmed = (q.question || '').trim();
    if (trimmed.length < 15) return 'Enunciado de Verdadero/Falso demasiado corto';
    if (/^(?:¿cu[aá]l|selecciona|qu[eé] opci[oó]n|indica la opci[oó]n)\b/i.test(trimmed)) {
      return 'Pregunta marcada como Verdadero/Falso pero redactada como selección múltiple';
    }
    return null;
  }

  if (type === 'matching') {
    const pairs = q.matchingPairs || q.pares_emparejamiento;
    if (!Array.isArray(pairs) || pairs.length < 2) {
      return `Tipo matching requiere al menos 2 pares de conceptos (tiene ${pairs?.length || 0})`;
    }
    const seenTerms = new Set<string>();
    for (let i = 0; i < pairs.length; i++) {
      const p = pairs[i];
      const term = String(p?.term || p?.termino || '').trim();
      const def = String(p?.definition || p?.definicion || '').trim();
      if (isPlaceholderMatchingValue(term, 'term')) {
        return `Par ${i + 1} tiene término inválido o de relleno ("${term}")`;
      }
      if (isPlaceholderMatchingValue(def, 'definition')) {
        return `Par ${i + 1} tiene definición inválida o de relleno ("${def}")`;
      }
      const normTerm = term.toLowerCase();
      if (seenTerms.has(normTerm)) {
        return `Par ${i + 1} repite el término "${term}"`;
      }
      seenTerms.add(normTerm);
    }
    return null;
  }

  if (type === 'drag-drop') {
    const template = q.templateSentence || q.oracion_plantilla || '';
    if (!template.includes('{0}') && !template.includes('____')) {
      return 'Pregunta drag-drop sin marcador de hueco {0} en la oración plantilla';
    }
    const blanks = q.blanksCorrect || q.huecos_correctos;
    if (!Array.isArray(blanks) || blanks.length === 0) {
      return 'Pregunta drag-drop sin palabras correctas para los huecos';
    }
    const bank = q.wordBank || q.banco_palabras;
    if (!Array.isArray(bank) || bank.length < blanks.length) {
      return 'Banco de palabras insuficiente para drag-drop';
    }
    return null;
  }

  if (type === 'image-labeling') {
    const hotspots = q.imageHotspots;
    if (!Array.isArray(hotspots) || hotspots.length < 2) {
      return 'Pregunta de diagrama/imagen con menos de 2 puntos interactivos';
    }
    return null;
  }

  if (type === 'short-answer') {
    const ideal = (q.idealAnswer || '').trim();
    const keys = Array.isArray(q.keyPoints) ? q.keyPoints : [];
    if (ideal.length < 5 && keys.length === 0) {
      return 'Pregunta de respuesta corta sin respuesta modelo ni puntos clave';
    }
    return null;
  }

  return null;
}

/**
 * Validador estricto: ¿Cumple esta pregunta el estándar de calidad pedagógica para salir al usuario?
 */
export function isQuestionCompliantWithStandard(q: unknown): q is Question {
  return explainQuestionNonCompliance(q) === null;
}

/**
 * Limpia y normaliza el texto de una opción eliminando prefijos de numeración/letras,
 * viñetas y marcadores espurios ("Literal C)", "Opción A:", "• B.", etc.).
 */
export function sanitizeOptionText(raw: string | null | undefined): string {
  if (!raw || typeof raw !== 'string') return '';
  let t = raw.trim();
  // Eliminar viñetas
  t = t.replace(/^[•●▪-]\s*/, '');
  // Reemplazar comillas tipográficas angulares
  t = t.replace(/\u00AB/g, '"').replace(/\u00BB/g, '"');
  // Eliminar prefijos tipo "Literal A)", "Opción B:", "Alternativa 1)", "Inciso C -"
  t = t.replace(/^(?:Literal|Opción|Opcion|Alternativa|Inciso|Respuesta)\s+[A-Ea-e0-9][:.\s-)\/]\s*/i, '');
  // Eliminar marcadores directos "(A)", "[A]", "A)", "A.", "A -", "**A)**", etc.
  t = t.replace(/^(?:\*\*)?(?:\([A-Ea-e0-9]\)|\[[A-Ea-e0-9]\]|[A-Ea-e0-9][\).:\-])(?:\*\*)?\s+/, '');
  // Segunda pasada por si había combinaciones como "Opción A) Texto"
  t = t.replace(/^(?:Literal|Opción|Opcion|Alternativa|Inciso|Respuesta)\s+[A-Ea-e0-9][:.\s-)\/]\s*/i, '');
  return t.trim();
}

/**
 * Repara y normaliza la estructura completa de una pregunta pedagógica.
 * Corrige enunciados huérfanos, rescata afirmaciones directas de Verdadero/Falso,
 * limpia opciones de distractores espurios, invierte pares de emparejamiento desbalanceados
 * y garantiza congruencia entre tipo y opciones.
 */
/**
 * Elimina cláusulas meta-documentales que aluden al texto, material, documento,
 * lectura, diapositivas o apuntes (p. ej. "citadas en el texto", "descritas en el material",
 * "según el documento"), preservando autoridades científicas o clínicas reales
 * como "Según la OMS", "De acuerdo con la ADA", etc.
 */
export function stripMetaDocumentReferences(text: string): string {
  if (!text || typeof text !== 'string') return '';
  let out = text.trim();
  if (!out) return '';

  const hadInitialUpper = /^[¿¡"'\u00AB(\s]*[A-ZÁÉÍÓÚÜÑ]/.test(out);

  const META_PARTICIPLE =
    '(?:citad|descrit|expuest|mencionad|señalad|indicad|detallad|resumid|explicad|presentad|referid|recogid|establecid|definid|plantead|documentad|desarrollad|revisad|abordad|analizad|especificad|incluid|contemplad|tratad|enseñad|provist|proporcionad|suministrad)[oa]s?';
  const META_VERB_ACTIVE =
    '(?:cita(?:n)?|describe(?:n)?|expone(?:n)?|menciona(?:n)?|señala(?:n)?|indica(?:n)?|detalla(?:n)?|resume(?:n)?|explica(?:n)?|presenta(?:n)?|refiere(?:n)?|establece(?:n)?|define(?:n)?|plantea(?:n)?|documenta(?:n)?|desarrolla(?:n)?|revisa(?:n)?|aborda(?:n)?|analiza(?:n)?|incluye(?:n)?|observa(?:n)?|encuentra(?:n)?|muestra(?:n)?|figura(?:n)?|aparece(?:n)?|consta(?:n)?)';
  const META_DET = '(?:el|la|los|las|este|esta|estos|estas|dicho|dicha|estos|tu|nuestro)\\s+';
  const NON_CLINICAL_MATERIAL_GUARD =
    '(?!\\s+(?:genétic[oa]|caseos[oa]|purulent[oa]|necrótic[oa]|fecal(?:oide)?|quirúrgic[oa]|biológic[oa]|protésic[oa]|dental|óse[oa]|radiopac[oa]|radioactiv[oa]|lipídic[oa]|celular|orgánic[oa]|inorgánic[oa]|particulad[oa]|hereditari[oa]|de\\s+(?:sutura|curación|contraste|osteosíntesis|desecho)))';

  const META_DOC_STRICT =
    `(?:texto(?:\\s+(?:base|fuente|adjunto|proporcionado|analizado|de\\s+estudio|anterior|revisado|original))?` +
    `|documento(?:\\s+(?:base|fuente|adjunto|proporcionado|analizado|de\\s+estudio|anterior|revisado))?` +
    `|material(?:\\s+(?:de\\s+(?:estudio|apoyo|referencia|lectura)|didáctico|docente|adjunto|proporcionado|analizado|teórico|base|bibliográfico))?${NON_CLINICAL_MATERIAL_GUARD}` +
    `|apuntes?(?:\\s+(?:de\\s+clase|adjuntos|del\\s+curso))?` +
    `|diapositivas?(?:\\s+(?:de\\s+clase|adjuntas|del\\s+tema))?` +
    `|fragmento(?:\\s+(?:de\\s+origen|del\\s+texto|proporcionado|analizado))?` +
    `|archivo(?:\\s+(?:adjunto|subido|cargado))?` +
    `|contenido\\s+(?:analizado|estudiado|del\\s+(?:documento|texto|material|curso))` +
    `|contexto\\s+(?:estudiado|analizado|del\\s+(?:documento|texto|material)))`;

  const META_DOC_WITH_LECTURA =
    `(?:${META_DOC_STRICT}` +
    `|lectura(?:\\s+(?:base|asignada|proporcionada|de\\s+estudio))?` +
    `|fuente(?:\\s+(?:documental|proporcionada|de\\s+estudio))?` +
    `|presentación\\s+(?:adjunta|de\\s+clase|revisada|analizada))`;

  // 1. Preámbulos completos al inicio o tras signo de apertura/puntuación (no borra "Según la OMS...")
  const leadingIntroRegex = new RegExp(
    `(^|[¿¡"'\\u00AB(.!?]\\s*|,\\s*)` +
    `(?:según|de\\s+acuerdo\\s+(?:con|a)|conforme\\s+a(?:l)?|basad[oa]\\s+en|basándose\\s+en|a\\s+partir\\s+de|en\\s+base\\s+a|atendiendo\\s+a|siguiendo)\\s+` +
    `(?:(?:(?:todo\\s+)?lo\\s+(?:(?:que\\s+(?:se\\s+)?${META_VERB_ACTIVE}|${META_PARTICIPLE})\\s+(?:en|dentro\\s+de|de)\\s+)?)|(?:la\\s+información|el\\s+contenido)\\s+(?:(?:${META_PARTICIPLE})\\s+(?:en|de)\\s+)?)?` +
    `(?:${META_DET})?${META_DOC_WITH_LECTURA}\\b\\s*[,:]?\\s*`,
    'gi'
  );
  out = out.replace(leadingIntroRegex, '$1');

  // 1b. Construcciones impersonales iniciales ("En el material se indica que...", "En este texto se describe que...")
  const leadingImpersonalRegex = new RegExp(
    `(^|[¿¡"'\\u00AB(.!?]\\s*)` +
    `(?:en|dentro\\s+de)\\s+${META_DET}${META_DOC_WITH_LECTURA}\\s+se\\s+${META_VERB_ACTIVE}\\s+que\\s+`,
    'gi'
  );
  out = out.replace(leadingImpersonalRegex, '$1');

  // 2. Cláusulas participiales o relativas ("citadas en el texto", "descritas en el material", "que se exponen en el documento")
  const participialClauseRegex = new RegExp(
    `,?\\s*(?:que\\s+(?:se\\s+)?${META_VERB_ACTIVE}|${META_PARTICIPLE})\\s+` +
    `(?:en|dentro\\s+de|a\\s+lo\\s+largo\\s+de|por)\\s+${META_DET}${META_DOC_WITH_LECTURA}\\b`,
    'gi'
  );
  out = out.replace(participialClauseRegex, '');

  // 3. Menciones preposicionales embebidas ("según el texto", "conforme al documento", "en el material", "del material de estudio")
  const embeddedPrepRegex = new RegExp(
    `,?\\s*\\b(?:según|conforme\\s+a(?:l)?|de\\s+acuerdo\\s+(?:con|a)|en\\s+base\\s+a)\\s+(?:${META_DET})?${META_DOC_WITH_LECTURA}\\b`,
    'gi'
  );
  out = out.replace(embeddedPrepRegex, '');

  const embeddedInDocRegex = new RegExp(
    `,?\\s*\\b(?:en|dentro\\s+de)\\s+${META_DET}${META_DOC_STRICT}\\b`,
    'gi'
  );
  out = out.replace(embeddedInDocRegex, '');

  const embeddedDelDocRegex = new RegExp(
    `,?\\s*\\bdel\\s+${META_DOC_STRICT}\\b`,
    'gi'
  );
  out = out.replace(embeddedDelDocRegex, '');

  // 4. Muletillas residuales al final de cláusula ("sobre el tema expuesto", "expuesto aquí")
  out = out
    .replace(/\s+sobre\s+el\s+tema\s+(?:expuesto|tratado|analizado)\b(?=\s*[:.,;?)"'\u00BB]|$)/gi, '')
    .replace(/\s+(?:citad|descrit|expuest|mencionad)[oa]s?\s+(?:anteriormente|aquí|en\s+clase)\b(?=\s*[,.;:?)"'\u00BB]|$)/gi, '');

  // 5. Normalización de espacios, puntuación y mayúscula inicial
  out = out
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+([,.;:?!])/g, '$1')
    .replace(/([¿¡"'(\u00AB])\s+/g, '$1')
    .replace(/^([¿¡"'\u00AB(\s]*)[,;:]+\s*/g, '$1')
    .replace(/,\s*,+/g, ',')
    .replace(/,\s*([.?!:])/g, '$1')
    .trim();

  if (hadInitialUpper) {
    out = out.replace(/^([¿¡"'\u00AB(\s]*)([a-záéíóúüñ])/, (_, prefix, ch) => `${prefix}${ch.toUpperCase()}`);
  }

  return out;
}

/**
 * Limpia referencias meta-documentales en preguntas recién generadas antes de validarlas
 * y resolver su evidencia RAG, dejando intactas las preguntas guardadas en kits previos.
 */
export function sanitizeGeneratedQuestionDirectness(q: Question): Question {
  if (!q || typeof q !== 'object') return q;

  const cleanQuestion = stripMetaDocumentReferences(String(q.question || '')) || String(q.question || '').trim();
  const cleanOptions = Array.isArray(q.options)
    ? q.options.map(opt => stripMetaDocumentReferences(String(opt || '')) || String(opt || '').trim())
    : q.options;
  const cleanPairs = Array.isArray(q.matchingPairs)
    ? q.matchingPairs.map(pair => ({
        term: stripMetaDocumentReferences(String(pair.term || '')) || String(pair.term || '').trim(),
        definition: stripMetaDocumentReferences(String(pair.definition || '')) || String(pair.definition || '').trim(),
      }))
    : q.matchingPairs;
  const cleanTemplate = typeof q.templateSentence === 'string'
    ? (stripMetaDocumentReferences(q.templateSentence) || q.templateSentence)
    : q.templateSentence;
  const cleanIdealAnswer = typeof q.idealAnswer === 'string'
    ? (stripMetaDocumentReferences(q.idealAnswer) || q.idealAnswer)
    : q.idealAnswer;
  const cleanAcceptable = Array.isArray(q.acceptableAnswers)
    ? q.acceptableAnswers.map(a => stripMetaDocumentReferences(String(a || '')) || String(a || '').trim())
    : q.acceptableAnswers;

  return {
    ...q,
    question: cleanQuestion,
    options: cleanOptions,
    matchingPairs: cleanPairs,
    templateSentence: cleanTemplate,
    idealAnswer: cleanIdealAnswer,
    acceptableAnswers: cleanAcceptable,
  };
}

export function repairQuestionStructure(q: Question): Question {
  if (!q || typeof q !== 'object') return q;

  let currentType: QuestionType = q.type || 'multiple-choice';
  let promptText = String(q.question || '').trim();

  // 1. Limpieza de preámbulos, metatexto y fórmulas redundantes
  promptText = promptText
    .replace(/[•●▪]/g, '')
    .replace(/\u00AB/g, '"')
    .replace(/\u00BB/g, '"')
    .replace(/^Análisis Crítico:\s*Evalúa la rigurosidad conceptual de la siguiente proposición:?\s*/i, '')
    .replace(/^Análisis Crítico:\s*Evalúa si la siguiente proposición es fidedigna o incurre en error conceptual:?\s*/i, '')
    .replace(/^Evalúa la veracidad de la siguiente afirmación fundamental según el texto:?\s*/i, '')
    .replace(/^Evalúa la veracidad de la siguiente afirmación:?\s*/i, '')
    .replace(/\s*según el (?:texto|documento|material)\??/gi, '')
    .replace(/\s*conforme al (?:texto|documento)\??/gi, '')
    .trim();

  // 2. Normalización y limpieza de opciones
  let cleanOptions: string[] = [];
  if (Array.isArray(q.options)) {
    cleanOptions = q.options
      .map(sanitizeOptionText)
      .filter(o => o.length > 0 && !isPlaceholderOption(o));
  }

  // Detección de si es Verdadero / Falso
  const isTFOptions = cleanOptions.length === 2 &&
    cleanOptions.some(o => /^verdadero$/i.test(o)) &&
    cleanOptions.some(o => /^falso$/i.test(o));

  if (currentType === 'true-false' || isTFOptions) {
    currentType = 'true-false';
    let assertion = '';
    const quotedMatch = promptText.match(/(?:describe con mayor precisión a|sobre|respecto a|acerca de)\s*["“«](.+?)["”»]\??/i) ||
      promptText.match(/^¿(?:cuál de las siguientes opciones|es verdadero o falso que)\s+["“«](.+?)["”»]\??/i) ||
      promptText.match(/["“«](.+?)["”»]/);

    if (quotedMatch && quotedMatch[1] && quotedMatch[1].trim().length > 10) {
      assertion = quotedMatch[1].trim();
    } else {
      // Limpiar prefijos de pregunta retórica para dejar la afirmación directa
      assertion = promptText
        .replace(/^¿(?:es\s+verdadero\s+o\s+falso\s+que|es\s+correcto\s+afirmar\s+que)\s+/i, '')
        .replace(/\?$/, '')
        .trim();
    }

    if (!assertion || assertion.length < 10) {
      if (q.idealAnswer && q.idealAnswer.trim().length > 10 && !/\bcu[aá]l\b/i.test(q.idealAnswer)) {
        assertion = q.idealAnswer.trim();
      } else if (q.explanation) {
        const cleanExpl = q.explanation
          .replace(/### Búsqueda en Google:[\s\S]*?(?=\*\*Fundamentación|\n\n[A-Z]|\n\n$|$)/i, '')
          .replace(/^[*\s]*(Verdadero|Falso|Opción [A-D]|Justificación|Fundamentación):?\s*/i, '')
          .trim();
        const firstSentence = cleanExpl.split(/\.\s+/)[0]?.trim();
        if (firstSentence && firstSentence.length > 15) {
          assertion = firstSentence.endsWith('.') ? firstSentence : `${firstSentence}.`;
        }
      }
    }

    let finalAssertion = assertion || promptText;
    finalAssertion = finalAssertion.replace(/^["'“«]+|["'”»]+$/g, '').trim();
    const formattedAssertion = `"${finalAssertion}"`;

    let cIndex = typeof q.correctIndex === 'number' ? q.correctIndex : 0;
    if (cIndex !== 0 && cIndex !== 1) cIndex = 0;

    return {
      ...q,
      type: 'true-false',
      question: formattedAssertion,
      options: ['Verdadero', 'Falso'],
      correctIndex: cIndex,
    };
  }

  // 3. Si tiene opciones de multiple-choice (al menos 2 opciones sustantivas)
  if (cleanOptions.length >= 2) {
    if (!promptText.includes('?') && !/^(identifica|selecciona|indica|señala|determina|empareja|ordena|completa|cuál|qué|cómo|dónde|por qué|cuándo|en qué|de qué|a qué)\b/i.test(promptText)) {
      if (promptText.length > 0) {
        promptText = `¿Cuál de las siguientes opciones describe con mayor precisión a ${promptText}?`;
      } else {
        promptText = q.topic ? `¿Cuáles son las características principales de ${q.topic}?` : '¿Cuál de las siguientes opciones es la correcta?';
      }
    }

    let cIndex = typeof q.correctIndex === 'number' ? q.correctIndex : 0;
    if (cIndex < 0 || cIndex >= cleanOptions.length) {
      cIndex = 0;
    }

    return {
      ...q,
      type: currentType,
      question: promptText,
      options: cleanOptions,
      correctIndex: cIndex,
    };
  }

  // 4. Normalización de emparejamiento (matching)
  if (currentType === 'matching' || Array.isArray(q.matchingPairs)) {
    const rawPairs = q.matchingPairs || (q as any).pares_emparejamiento;
    if (Array.isArray(rawPairs)) {
      const seenTerms = new Set<string>();
      const sanitizedPairs = rawPairs
        .map((p: any) => {
          let term = String(p?.term ?? p?.termino ?? p?.concepto ?? p?.concept ?? p?.izquierda ?? '').trim();
          let def = String(
            p?.definition ??
              p?.definicion ??
              p?.def ??
              p?.descripcion ??
              p?.description ??
              p?.rol ??
              p?.significado ??
              p?.explicacion ??
              p?.propiedad ??
              p?.valor ??
              p?.match ??
              p?.derecha ??
              ''
          ).trim();
          // Inversión semántica: si el término es largo (definición) y la definición es corta (término/concepto), invertirlos
          if (
            term.split(/\s+/).length > 5 &&
            def.split(/\s+/).length <= 4 &&
            !isPlaceholderMatchingValue(def, 'term') &&
            !isPlaceholderMatchingValue(term, 'definition')
          ) {
            const temp = term;
            term = def;
            def = temp;
          }
          return { term, definition: def };
        })
        .filter(p => {
          if (isPlaceholderMatchingValue(p.term, 'term') || isPlaceholderMatchingValue(p.definition, 'definition')) {
            return false;
          }
          const key = p.term.toLowerCase();
          if (seenTerms.has(key)) return false;
          seenTerms.add(key);
          return true;
        });

      return {
        ...q,
        type: 'matching',
        question: promptText.includes('?') || promptText.length >= 15 ? promptText : 'Empareja cada concepto clave con su definición o propiedad correspondiente:',
        matchingPairs: sanitizedPairs,
      };
    }
  }

  // 5. Normalización de arrastrar y soltar (drag-drop)
  if (currentType === 'drag-drop') {
    let template = q.templateSentence || (q as any).oracion_plantilla || '';
    if (!template && /\{\d+\}/.test(promptText)) {
      template = promptText;
      promptText = 'Arrastra y coloca los conceptos en los espacios correspondientes para completar el enunciado:';
    }
    return {
      ...q,
      type: 'drag-drop',
      question: promptText.length >= 15 ? promptText : 'Completa los espacios en blanco del siguiente enunciado:',
      templateSentence: template,
    };
  }

  return {
    ...q,
    question: promptText,
    options: cleanOptions.length > 0 ? cleanOptions : q.options,
  };
}

/**
 * Filtra una lista de preguntas excluyendo terminantemente cualquier pregunta
 * que contenga "Opción A/B/C/D", enunciados incompletos o estructuras defectuosas.
 * Aplica previamente la reparación estructural para salvar preguntas válidas con defectos menores.
 */
export function filterCompliantQuestions(questions: Question[] | null | undefined): Question[] {
  if (!Array.isArray(questions) || questions.length === 0) return [];
  return questions
    .map(q => repairQuestionStructure(q))
    .filter((q): q is Question => {
      const qCandidate = q as unknown;
      const isValid = isQuestionCompliantWithStandard(qCandidate);
      if (!isValid) {
        const qAny = q as any;
        const reason = explainQuestionNonCompliance(qAny);
        console.warn(`[QuestionStandard] Pregunta descartada (${qAny?.id || 'sin-id'}): ${reason}`);
      }
      return isValid;
    });
}
