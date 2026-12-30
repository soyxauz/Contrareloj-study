import type { Question, QuestionType } from '../types';
import {
  repairJsonMangledLatex,
  hasBlankPlaceholderOutsideMath,
  parseSafeNumericExpression,
  splitTextAndMathSegments,
  splitTemplateByBlanksOutsideMath,
} from './mathDomainDetector';

/**
 * Detecta si una cadena es un valor numérico, variable/símbolo matemático o expresión LaTeX válida
 * (p. ej. "0", "1", "-3.5", "3/4", "$2x$", "\\frac{1}{2}", "5 m/s", "90°", "π", "∞").
 */
export function isMathOrNumericValue(text: string | null | undefined): boolean {
  if (typeof text !== 'string') return false;
  const trimmed = repairJsonMangledLatex(text).trim();
  if (!trimmed) return false;
  // Delimitadores matemáticos explícitos o comandos LaTeX
  if (/(?:\$\$|\$|\\\(|\\\[)/.test(trimmed)) return true;
  if (/\\[a-zA-Z]+/.test(trimmed)) return true;
  // Número puro, decimal, fracción o porcentaje (opcional unidad corta)
  if (/^[+-]?\d+(?:[.,/]\d+)?(?:\s*%|\s*[a-zA-Z°Ωµμ]{1,5}(?:\/[a-zA-Z0-9²³^]{1,4})?)?$/.test(trimmed)) return true;
  // Símbolos/constantes matemáticas puras
  if (/^[π∞√±ΔθλμσΩαβγ]|^[xyztkn]\^[\d{+-]|^[a-z]\s*=\s*[+-]?\d/i.test(trimmed)) return true;
  // Variable matemática simple o expresión algebraica corta (evitar confundir con 'A', 'B', 'C', 'D', 'E' opción)
  if (/^[fghxyztnk](?:\([a-z]\))?$/i.test(trimmed) && !/^[a-e]$/i.test(trimmed)) return true;
  return false;
}

/**
 * Expresiones regulares para detectar opciones de relleno, tautológicas o vacías
 * como "Opción A", "Opción B", "Literal C", "Alternativa 1", "Option A", "a)", etc.
 */
const PLACEHOLDER_OPTION_REGEX =
  /^(opci[oó]n|option|literal|alternativa|inciso|respuesta|choice)(\s+adicional)?\s*([a-e0-9\.\)\:\-])*$/i;

const SINGLE_LETTER_REGEX = /^[a-e][\.\)\:\-]?$/i;

const PLACEHOLDER_MATCHING_VALUE_REGEX =
  /^(?:elemento|concepto|termino|t[eé]rmino|item|[ií]tem|definici[oó]n|descripci[oó]n|fase|etapa|fase\s+o\s+(?:etapa|componente)|propiedad|respuesta|significado|match|clave|valor|n\/a|ningun[oa]?|undefined|null)(?:\s*(?:#?\d+|[a-e]))?$/i;

const FORBIDDEN_POSITIONAL_OPTION_REGEX =
  /^(?:(?:todas|ninguna|ninguno)\s+(?:las|los|de\s+las|de\s+los)?\s*(?:anteriores|opciones|alternativas|afirmaciones|enunciados)(?:\s+son\s+(?:correct[oa]s?|verdader[oa]s?|fals[oa]s?|v[aá]lid[oa]s?))?|(?:todas|ninguna)\s+son\s+(?:correctas|verdaderas|falsas|v[aá]lidas)|(?:solo|[uú]nicamente|solamente|tanto)?\s*(?:las?\s+)?(?:opciones?\s+|alternativas?\s+|literales?\s+|incisos?\s+)?[a-e]\s*(?:,|\s+y\s+|\s+e\s+|\s+o\s+)\s*(?:la\s+)?[a-e](?:\s+y\s+[a-e])?(?:\s+son\s+(?:correct[oa]s?|verdader[oa]s?|fals[oa]s?))?|ambas\s+(?:opciones|alternativas|afirmaciones|respuestas)?\s*(?:son\s+(?:correctas|verdaderas|falsas))?)[.!]*$/i;

const FORBIDDEN_DRAG_DROP_FILLER_REGEX =
  /^(?:ninguno de los anteriores|ninguna de las anteriores|caso especial|excepci[oó]n te[oó]rica|condici[oó]n previa)$/i;

export function isForbiddenPositionalOrAllNoneOption(text: string | null | undefined): boolean {
  if (typeof text !== 'string') return false;
  const trimmed = text.trim();
  if (!trimmed) return false;
  return FORBIDDEN_POSITIONAL_OPTION_REGEX.test(trimmed);
}

function normalizeOptionDupKey(opt: string): string {
  const trimmed = String(opt || '').trim();
  if (!trimmed) return '';
  if (isMathOrNumericValue(trimmed)) {
    return trimmed.replace(/\s+/g, ' ').toLowerCase();
  }
  return trimmed
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/^[.,;:!?"'()\[\]]+|[.,;:!?"'()\[\]]+$/g, '')
    .replace(/^(?:el|la|los|las|un|una|unos|unas)\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Determina si un término o definición dentro de un par de emparejamiento es vacío o texto de relleno.
 */
export function isPlaceholderMatchingValue(
  text: string | null | undefined,
  role: 'term' | 'definition'
): boolean {
  if (typeof text !== 'string') return true;
  const trimmed = text.trim();
  if (trimmed.length === 0) return true;
  if (PLACEHOLDER_MATCHING_VALUE_REGEX.test(trimmed)) return true;
  if (/^(?:sin|falta)\s+(?:definici[oó]n|concepto|descripci[oó]n)$/i.test(trimmed)) return true;
  if (isMathOrNumericValue(trimmed)) return false;
  const minLen = role === 'term' ? 2 : 4;
  if (trimmed.length < minLen) return true;
  return false;
}

/**
 * Determina si el texto de una opción es un comodín o marcador de posición sin contenido sustantivo.
 */
export function isPlaceholderOption(text: string | null | undefined): boolean {
  if (typeof text !== 'string') return true;
  const trimmed = text.trim();
  if (trimmed.length === 0) return true;

  if (SINGLE_LETTER_REGEX.test(trimmed)) return true;
  if (PLACEHOLDER_OPTION_REGEX.test(trimmed)) return true;
  if (isForbiddenPositionalOrAllNoneOption(trimmed)) return true;

  // Permitir respuestas numéricas, símbolos y expresiones LaTeX cortas (ej. "0", "1", "5", "$x$", "$e$")
  if (isMathOrNumericValue(trimmed)) return false;

  if (trimmed.length < 2) return true;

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
 * Normaliza un texto para comparaciones estructurales y filtros de ruido editorial.
 */
function normalizeValidatorText(text: string | null | undefined): string {
  if (typeof text !== 'string') return '';
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const META_TRIVIA_SLIDE_REGEX =
  /(?:\b(?:diapositiva\s+de\s+agradecimiento|diapositiva\s+(?:final|de\s+cierre|inicial|de\s+titulo|de\s+portada|de\s+despedida|de\s+preguntas|de\s+referencias|de\s+bibliografia)|naturaleza\s+del\s+contenido\s+de\s+la\s+(?:diapositiva|seccion|lamina|pagina)|identificacion\s+de\s+contenido\s+visual|contenido\s+(?:central|principal|visual)\s+(?:de\s+la\s+(?:seccion|diapositiva|lamina|pagina)|en\s+(?:la\s+)?diapositiva|\d+\b)|segun\s+la\s+descripcion\s+de\s+su\s+estructura|un\s+esquema\s+o\s+grafico\s+visual|representacion\s+grafica\s+predomina|(?:funcion|proposito|objetivo|finalidad|rol)\s+(?:comunicativa|principal)?\s*de\s+la\s+(?:diapositiva|seccion\s+(?:final|de\s+cierre)|portada|caratula)|palabra\s+["'“«]?(?:muchas\s+)?gracias\b["'”»]?|(?:al\s+)?final\s+de\s+una\s+(?:presentacion|exposicion|charla|ponencia)|(?:presentacion|exposicion)\s+(?:academica|oral|de\s+diapositivas|en\s+powerpoint)|fin\s+de\s+la\s+(?:exposicion|presentacion|charla)|agradecer\s+la\s+atencion|(?:(?:la|una)\s+)?seccion\s+que\s+contiene\s+(?:unicamente|solo|solamente)\s+la\s+palabra|agradecimientos?|muchas\s+gracias|gracias\s+por\s+su\s+atencion|portada\s+de\s+la|caratula|bibliografia|referencias\s+bibliograficas|tabla\s+de\s+contenido|indice\s+(?:general|del\s+documento|de\s+contenidos?)|pie\s+de\s+pagina|encabezado\s+de\s+pagina|posicion\s+secuencial\s+de\s+la\s+diapositiva|en\s+que\s+(?:diapositiva|pagina|lamina)\s+(?:aparece|se\s+encuentra|esta)|numero\s+de\s+(?:diapositiva|pagina|lamina)|(?:la\s+)?seccion\s+titulada|(?:el\s+)?apartado\s+titulado|titulo\s+de\s+la\s+(?:diapositiva|presentacion|lamina)|orden\s+de\s+las\s+diapositivas|autores?\s+de\s+la\s+presentacion)\b)/i;

const NUMBERED_DOC_SECTION_REF_REGEX =
  /\b(?:seccion|diapositiva|lamina|pagina|apartado)\s+(?:numero\s+|n[°º.]?\s*)?\d+\b/i;

const BLIND_VISUAL_REF_REGEX =
  /\b(?:(?:esquemas?\s+y\s+)?grafic[oa]s?\s+visual(?:es)?|(?:los|las|el|la)\s+grafic[oa]s?\s+de\s+la\s+(?:seccion|diapositiva|pagina|lamina)|(?:segun|como\s+(?:se\s+)?(?:muestra|indica|ilustra|representa|observa|ve)|en)\s+(?:el|la|los|las)\s+(?:grafic[oa]s?|imagen(?:es)?\b(?!\s+(?:corporal|clinica|publica|de\s+marca))|figuras?|tablas?(?!\s+periodica)|diagramas?|esquemas?|ilustracion(?:es)?)|(?:un|una|el|la|los|las|este|esta)\s+(?:grafic[oa]s?|diagrama|esquema|figura|tablas?(?!\s+periodica)|ilustracion(?:es)?)(?:\s+(?:clinico|visual(?:es)?|explicativo|comparativo|temporal|de\s+evolucion|adjunto|mostrado|anterior))?\s+(?:de\s+la\s+(?:seccion|diapositiva|pagina|lamina)|muestra[n]?|indica[n]?|representa[n]?|ilustra[n]?|describe[n]?|presenta[n]?)|(?:figura|tabla(?!\s+periodica)|grafic[oa]s?|esquemas?|diagramas?|imagen(?:es)?|ilustracion(?:es)?)\s+(?:visual(?:es)?\s+)?(?:numero\s+|n[°º.]?\s*)?\d+|en\s+el\s+eje\s+[xy]|trayectoria\s+grafica|interpretacion\s+de\s+graficos?)\b/i;

const META_TRIVIA_ADMIN_SYLLABUS_REGEX =
  /(?:\b(?:informacion\s+bibliografic[ao]|datos\s+(?:bibliograficos|del\s+curso|generales|informativos)|ficha\s+tecnica|silabo|syllabus|malla\s+curricular|plan\s+de\s+estudios|programa\s+analitico|guia\s+didactica|carga\s+horaria|periodo\s+academico|ano\s+lectivo|codigo\s+de\s+(?:la\s+)?asignatura|isbn|issn|doi|derechos\s+de\s+autor|copyright|portada|caratula|contraportada|tabla\s+de\s+contenido|quien\s+(?:es|fue)\s+(?:el|la)\s+(?:docente|profesor(?:a)?|catedratic[oa]|tutor(?:a)?|instructor(?:a)?|autor(?:a)?|compilador(?:a)?|coordinador(?:a)?|responsable)|(?:docente|profesor(?:a)?|catedratic[oa]|tutor(?:a)?|compilador(?:a)?)\s+(?:responsable|a\s+cargo|encargad[oa]|titular|del\s+(?:curso|compendio|modulo|silabo|material|documento|guia|asignatura|materia))|(?:cuantos|numero\s+de|cantidad\s+de|con\s+\d+)\s+creditos|(?:asignatura|materia|curso|modulo)\s+de\s+[^?]{2,60}\s+con\s+\d+\s+creditos|(?:a\s+que|cual\s+es\s+la)\s+(?:facultad|universidad|carrera|escuela|semestre|ciclo|modalidad|sede|campus)|en\s+que\s+(?:ano|fecha|edicion|editorial)\s+se\s+(?:publico|edito|elaboro)\s+(?:el|la|este|esta)\s+(?:compendio|documento|manual|guia|silabo|presentacion)|bibliografi[ao])\b)/i;

const ACADEMIC_TITLE_OPTION_REGEX =
  /(?:^(?:ab\.?|abg\.?|dr\.?|dra\.?|ing\.?|lic\.?|mg\.?|mgs\.?|msc\.?|ph\.?d\.?|prof\.?)\s+|,\s*(?:mg\.?|mgs\.?|msc\.?|ph\.?d\.?|espe?c\.?)\.?$)/i;

const INTERNAL_CHUNK_ID_REGEX = /\bchk-\d+(?:-[a-z0-9]+)?\b/i;

const INTERNAL_FRAGMENT_LEAK_REGEX =
  /(?:\bchk-\d+(?:-[a-z0-9]+)?\b|\b(?:fragmento|chunk|extracto|bloque|segmento|pasaje)\s+(?:id|asignado|prioritario|numero|num\.?|n[°º.]?|#)?\s*(?:chk[\w-]*|\d+)\b|\b(?:el|la|este|esta|dicho|dicha|un|una)\s+(?:fragmento|extracto|chunk|segmento|pasaje|bloque\s+de\s+texto)\s+(?:id\b|chk-|asignado|prioritario|de\s+la\s+(?:pagina|diapositiva|seccion|lamina)|del\s+(?:documento|texto|archivo|pdf|material|compendio|libro)|contiene|no\s+contiene|trata|aborda|habla|menciona|incluye|presenta|describe|expone|corresponde|pertenece|se\s+enfoca|carece|aporta)\b|\b(?:en\s+el|del|al|segun\s+el)\s+(?:fragmento|extracto|chunk)\s+(?:id\b|asignado|prioritario|anterior|siguiente|de\s+la\s+(?:pagina|diapositiva|seccion)|del\s+(?:documento|texto|archivo|pdf)|chk-|\d+)\b|\bfragmento\s+de\s+la\s+(?:pagina|diapositiva|seccion|lamina)\b|\b(?:chunk_id_origen|chunk_id|sourcechunkid|id\s+del\s+fragmento|identificador\s+del\s+fragmento)\b|\b(?:la\s+)?(?:pagina|diapositiva|lamina|hoja)\s+(?:\d+|actual|anterior|siguiente|inicial|final)\s+(?:contiene|no\s+contiene|trata|aborda|menciona|describe|habla|incluye|expone|carece)\b|\b(?:este|el)\s+(?:documento|archivo|pdf|texto|compendio|material)\s+(?:contiene|no\s+contiene|carece\s+de)\s+informacion\b|\bcontiene\s+informacion\s+(?:clinica|academica|medica|juridica|cientifica|relevante|especifica)?\s*sobre\b)/i;

const DOCUMENT_AUTHOR_META_REGEX =
  /(?:\b(?:autor(?:es|as|a)?|coautor(?:es|as|a)?|redactor(?:es|as|a)?|editor(?:es|as|a)?|coordinador(?:es|as|a)?|compilador(?:es|as|a)?|traductor(?:es|as|a)?|elaborador(?:es|as|a)?|responsable(?:s)?|expositor(?:es|as|a)?|ponente(?:s)?|integrantes?|estudiantes?|alumnos?)\s+(?:de\s+(?:este|esta|el|la)\s+|del\s+|de\s+la\s+)(?:documento|archivo|pdf|texto|material|guia|compendio|manual|libro|capitulo|articulo|presentacion|diapositiva(?:s)?|informe|trabajo|ensayo|monografia|tesis|modulo|unidad|curso|clase|apuntes?|estudio|publicacion|obra|tema)\b|\bquien(?:es)?\s+(?:es|son|fue|fueron|escribio|escribieron|redacto|redactaron|elaboro|elaboraron|publico|publicaron|edito|editaron|compilo|coordino|tradujo|dirigio|presento|impartio|creo|diseno|firmo|suscribio)\s+(?:el\s+autor|la\s+autora|los\s+autores|las\s+autoras|el|la|este|esta)\s+(?:documento|archivo|pdf|material|compendio|manual|capitulo|guia|presentacion|diapositiva(?:s)?|trabajo|informe|silabo|modulo|texto|articulo|libro)\b|\b(?:datos?\s+(?:del|de\s+los|de\s+la|de)\s+(?:autor(?:es|a)?|coautor(?:es|a)?|publicacion|edicion|editorial|impresion|portada|documento|archivo|curso|docente)|autoria\s+del\s+(?:documento|material|capitulo|articulo|texto|libro)|(?:a?filiacion)\s+(?:institucional|academica)\s+del\s+autor|correo\s+(?:electronico\s+)?del\s+autor|biografia\s+del\s+autor|editorial\s+(?:(?:que\s+)?publico|del\s+(?:libro|manual|documento|texto|compendio))|casa\s+editorial|numero\s+de\s+(?:edicion|paginas?\s+del\s+(?:documento|libro|archivo|pdf))|fecha\s+de\s+(?:publicacion|impresion|elaboracion|entrega|creacion)\s+del\s+(?:documento|archivo|material|trabajo|manual|libro|compendio)|lugar\s+de\s+(?:publicacion|impresion|edicion)|ciudad\s+donde\s+se\s+(?:publico|imprimio|edito)|cita\s+bibliografica|formato\s+(?:apa|vancouver|ieee)\s+de)\b|\b(?:se\s+encuentra\s+en\s+la\s+(?:pagina|diapositiva|seccion|lamina|hoja)|en\s+que\s+(?:pagina|diapositiva|seccion|capitulo|fragmento|apartado)\b|que\s+(?:pagina|diapositiva|seccion|fragmento)\s+(?:contiene|aborda|trata|presenta|describe|expone|menciona))\b)/i;

const DANGLING_STEM_END_REGEX =
  /\b(?:titulad[oa]s?|llamad[oa]s?|denominad[oa]s?|conocid[oa]s?\s+como|definid[oa]s?\s+como|se\s+refiere\s+a|consiste\s+en|debido\s+a\s+que|porque|puesto\s+que|dado\s+que|es\s+decir|de|del|al|en|con|por|para|sobre|entre|hacia|desde|segun|que|el|la|los|las|un|una|unos|unas|y|e|o|u)\s*[:?,.]*$/i;

const SYNTHETIC_FALLBACK_ID_REGEX =
  /^(?:q-(?:e|m|h)-(?:def|term|match|tf|tf-t|tf-f|cyc|drag|ms|caus)-|q-fc-(?:term|def|tf|match)-|spec-exam-fallback-)/i;

const SYNTHETIC_OPTION_PHRASE_REGEX =
  /(?:^inversion conceptual contradictoria sobre\b|^interpretacion tangencial sin respaldo cientifico o doctrinal\b|^afirmacion generica que altera el orden de causalidad\b|^propiedad secundaria o principio complementario en\b|^este principio carece de relevancia biologica o conceptual en el funcionamiento de\b|^actua exclusivamente inhibiendo o destruyendo todos los procesos del sistema\b|^ambos fenomenos ocurren sin consumir ni transferir energia en el sistema\b|^opera exactamente de manera inversa cancelando a\b)/i;

const GENERIC_DOMAIN_PLACEHOLDER_SET = new Set([
  'analisis cuantitativo',
  'hipotesis de trabajo',
  'estructura sistematica',
  'evaluacion critica',
  'marco conceptual',
  'parametro de referencia',
]);

/**
 * Detecta preguntas mecánicas o sintéticas heredadas (generadas sin IA por plantillas
 * de respaldo o con distractores genéricos como "parámetro de referencia", "marco conceptual",
 * "principio fundamental de estudio en..." o "Repaso de Fundamentos").
 */
export function isSyntheticMechanicalQuestion(q: any): boolean {
  if (!q || typeof q !== 'object') return false;
  if (typeof q.id === 'string' && SYNTHETIC_FALLBACK_ID_REGEX.test(q.id.trim())) {
    return true;
  }

  const normQ = normalizeValidatorText(q.question);
  if (
    /principio fundamental de estudio en\b/i.test(normQ) ||
    /repaso de fundamentos:\s*¿?\s*a que elemento hace referencia/i.test(normQ) ||
    /^explica y fundamenta el siguiente postulado de\s+/i.test(normQ)
  ) {
    return true;
  }

  if (typeof q.templateSentence === 'string' && /principio fundamental de estudio en\b/i.test(normalizeValidatorText(q.templateSentence))) {
    return true;
  }

  if (Array.isArray(q.matchingPairs)) {
    for (const pair of q.matchingPairs) {
      const normDef = normalizeValidatorText(pair?.definition || pair?.definicion);
      if (/principio fundamental de estudio en\b/i.test(normDef)) return true;
    }
  }

  if (Array.isArray(q.options)) {
    let genericPlaceholderCount = 0;
    for (const rawOpt of q.options) {
      if (typeof rawOpt !== 'string') continue;
      const normOpt = normalizeValidatorText(rawOpt);
      if (SYNTHETIC_OPTION_PHRASE_REGEX.test(normOpt) || /principio fundamental de estudio en\b/i.test(normOpt)) {
        return true;
      }
      if (GENERIC_DOMAIN_PLACEHOLDER_SET.has(normOpt)) {
        genericPlaceholderCount++;
      }
    }
    if (genericPlaceholderCount >= 2) {
      return true;
    }
  }

  return false;
}

/**
 * Detecta preguntas o subtemas triviales sobre estructura formal de diapositivas,
 * secciones numeradas, gráficos visuales no adjuntos, metadatos administrativos/sílabo, portadas, índices o bibliografía.
 */
export function isNonAcademicMetaTrivia(
  questionText?: string | null,
  topic?: string | null,
  hasAttachedVisual: boolean = false
): boolean {
  const normQ = normalizeValidatorText(questionText);
  const normTopic = normalizeValidatorText(topic);
  const hasExplicitMathExpr = /(?:\$|\\\(|\\\[|\\(?:frac|dfrac|tfrac|sqrt|int|sum|lim)|[=^√∫∑])/.test(
    String(questionText || '')
  );
  const matchesMeta = (txt: string): boolean =>
    META_TRIVIA_SLIDE_REGEX.test(txt) ||
    NUMBERED_DOC_SECTION_REF_REGEX.test(txt) ||
    META_TRIVIA_ADMIN_SYLLABUS_REGEX.test(txt) ||
    INTERNAL_FRAGMENT_LEAK_REGEX.test(txt) ||
    DOCUMENT_AUTHOR_META_REGEX.test(txt);
  if (
    (normQ.length > 0 && matchesMeta(normQ)) ||
    (normTopic.length > 0 && matchesMeta(normTopic))
  ) {
    return true;
  }
  if (!hasAttachedVisual) {
    const blindRefMatches = (txt: string): boolean => {
      if (!BLIND_VISUAL_REF_REGEX.test(txt)) return false;
      if (hasExplicitMathExpr) {
        const withoutAxis = txt.replace(/\ben\s+el\s+eje\s+[xy]\b/gi, '');
        return BLIND_VISUAL_REF_REGEX.test(withoutAxis);
      }
      return true;
    };
    if (
      (normQ.length > 0 && blindRefMatches(normQ)) ||
      (normTopic.length > 0 && BLIND_VISUAL_REF_REGEX.test(normTopic))
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Valida si el enunciado de la pregunta tiene suficiente sustancia académica y no está truncado.
 */
export function isValidQuestionStem(
  stem: string | null | undefined,
  topic?: string | null,
  hasAttachedVisual: boolean = false
): boolean {
  if (typeof stem !== 'string') return false;
  const trimmed = stem.trim();
  const unquoted = trimmed.replace(/^["'“«\s]+|["'”»\s]+$/g, '').trim();
  const hasMathSyntax = /(?:\$|\\\(|\\\[|\\(?:frac|dfrac|tfrac|sqrt|int|sum|lim|pi|theta|alpha|beta)|[=^√∫∑πθ±≤≥≠])/.test(
    unquoted
  );
  const isMathExerciseStem =
    (hasMathSyntax || /\b(?:valor\s+de\s+[xyztkn]|despeja\s+[xyztkn]|inc[oó]gnita\s+[xyztkn])\b/i.test(unquoted)) &&
    /\b(?:calcula|resuelve|deriva|integra|halla|determina|simplifica|eval[uú]a|factoriza|encuentra|demuestra|convierte|balancea|despeja|cu[aá]l|qu[eé])\b/i.test(
      unquoted
    );
  const words = unquoted.split(/\s+/).filter(Boolean);
  if (isMathExerciseStem) {
    if (unquoted.length < 12 || words.length < 2) return false;
  } else {
    if (unquoted.length < 18) return false;
    if (words.length < 4) return false;
  }

  if (isNonAcademicMetaTrivia(unquoted, topic, hasAttachedVisual)) return false;

  // Enunciados puramente genéricos o preámbulos vacíos sin contenido real
  const lower = unquoted.toLowerCase();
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
  if (/[(\[{/]\s*$/.test(unquoted)) return false;
  const endsWithMathVariable =
    isMathExerciseStem &&
    /(?:(?:valor\s+de|despeja|para|inc[oó]gnita|=)\s+[xyztkneo]|[xyztkneo]\$|\$[a-z0-9\\{}^_+\-*/\s]+\$)\s*[:?,.]*$/i.test(
      unquoted
    );
  if (!endsWithMathVariable && DANGLING_STEM_END_REGEX.test(normalizeValidatorText(unquoted))) return false;

  // Si hace alusión a "este paciente" o "el caso clínico", debe contener un escenario mínimo de al menos 45 caracteres
  if (
    /\b(?:este paciente|el paciente descrito|dicho paciente|el caso anterior|la paciente de|el cuadro expuesto)\b/i.test(
      unquoted
    ) &&
    unquoted.length < 45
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
  if (isSyntheticMechanicalQuestion(q)) {
    return 'Pregunta sintética o mecánica de respaldo sin fundamento real de IA';
  }
  const hasAttachedVisual = Boolean(q.imageUrl || q.imageAssetId || q.diagramImageUrl);
  if (isNonAcademicMetaTrivia(q.question, q.topic, hasAttachedVisual)) {
    return 'Pregunta trivial o dependiente de secciones numeradas, gráficos visuales no adjuntos o estructura formal del documento';
  }
  if (typeof q.explanation === 'string' && INTERNAL_CHUNK_ID_REGEX.test(normalizeValidatorText(q.explanation))) {
    return 'Pregunta con fuga de identificador interno de fragmento';
  }
  if (
    Array.isArray(q.options) &&
    q.options.some((opt: unknown) => typeof opt === 'string' && isNonAcademicMetaTrivia(opt, null, hasAttachedVisual))
  ) {
    return 'Pregunta trivial o dependiente de secciones numeradas, gráficos visuales no adjuntos o estructura formal del documento';
  }
  if (Array.isArray(q.options) && q.options.length >= 3) {
    const titleOptCount = q.options.filter(
      (opt: unknown) => typeof opt === 'string' && ACADEMIC_TITLE_OPTION_REGEX.test(opt.trim())
    ).length;
    const normStemAdmin = normalizeValidatorText(q.question);
    if (
      titleOptCount >= 3 &&
      /\b(?:quien|docente|profesor|catedratico|autor|compilador|tutor|responsable|asignatura|curso|compendio|creditos|silabo|materia)\b/i.test(normStemAdmin)
    ) {
      return 'Pregunta administrativa sobre docentes, autores o metadatos de curso';
    }
  }
  const tpl = q.templateSentence || q.oracion_plantilla;
  if (typeof tpl === 'string' && isNonAcademicMetaTrivia(tpl, null, hasAttachedVisual)) {
    return 'Pregunta trivial o dependiente de secciones numeradas, gráficos visuales no adjuntos o estructura formal del documento';
  }
  const rawPairsCheck = q.matchingPairs || q.pares_emparejamiento;
  if (
    Array.isArray(rawPairsCheck) &&
    rawPairsCheck.some(
      (p: any) =>
        isNonAcademicMetaTrivia(String(p?.term || p?.termino || ''), null, hasAttachedVisual) ||
        isNonAcademicMetaTrivia(String(p?.definition || p?.definicion || ''), null, hasAttachedVisual)
    )
  ) {
    return 'Pregunta trivial o dependiente de secciones numeradas, gráficos visuales no adjuntos o estructura formal del documento';
  }
  if (typeof q.idealAnswer === 'string' && isNonAcademicMetaTrivia(q.idealAnswer, null, hasAttachedVisual)) {
    return 'Pregunta trivial o dependiente de secciones numeradas, gráficos visuales no adjuntos o estructura formal del documento';
  }
  const rawOrderCheck = q.orderingItems || q.elementos_ordenados;
  if (
    Array.isArray(rawOrderCheck) &&
    rawOrderCheck.some((it: unknown) => typeof it === 'string' && isNonAcademicMetaTrivia(it, null, hasAttachedVisual))
  ) {
    return 'Pregunta trivial o dependiente de secciones numeradas, gráficos visuales no adjuntos o estructura formal del documento';
  }
  if (!isValidQuestionStem(q.question, q.topic, hasAttachedVisual)) {
    return 'El enunciado de la pregunta es demasiado corto, genérico o está incompleto';
  }

  const type: QuestionType = q.type || 'multiple-choice';

  if (type === 'multiple-choice') {
    if (!Array.isArray(q.options) || q.options.length < 3) {
      return `Tipo multiple-choice requiere al menos 3 opciones sustantivas (tiene ${q.options?.length || 0})`;
    }
    for (let i = 0; i < q.options.length; i++) {
      if (isPlaceholderOption(q.options[i])) {
        return `La opción ${i + 1} ("${q.options[i]}") es un marcador o alternativa posicional no admisible`;
      }
    }
    // Verificar duplicados exactos o cuasi-idénticos (artículo inicial / puntuación final)
    const unique = new Set(
      q.options.map((o: string) => (typeof o === 'string' ? normalizeOptionDupKey(o) : ''))
    );
    if (unique.size !== q.options.length) {
      return 'Existen opciones duplicadas o cuasi-idénticas en la pregunta';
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
    const unique = new Set(opts.map((o: string) => (typeof o === 'string' ? normalizeOptionDupKey(o) : '')));
    if (unique.size !== opts.length) {
      return 'Existen opciones multi-select duplicadas o cuasi-idénticas';
    }
    const correct = Array.isArray(q.correctIndices)
      ? q.correctIndices
      : Array.isArray(q.indices_correctos)
      ? q.indices_correctos
      : [];
    if (correct.length === 0) {
      return 'Pregunta multi-select sin ningún índice correcto configurado';
    }
    const invalidIdx = correct.some(
      (idx: unknown) => typeof idx !== 'number' || !Number.isInteger(idx) || idx < 0 || idx >= opts.length
    );
    if (invalidIdx) {
      return 'Pregunta multi-select con índices correctos fuera de rango';
    }
    if (new Set(correct).size !== correct.length) {
      return 'Pregunta multi-select con índices correctos duplicados';
    }
    if (correct.length >= opts.length) {
      return 'Pregunta multi-select inválida: todas las opciones están marcadas como correctas';
    }
    const isPluralMulti = /\b(?:cu[aá]les|selecciona\s+las|marca\s+las|elige\s+las|indica\s+las|dos\s+afirmaciones|opciones\s+correctas|afirmaciones\s+correctas)\b/i.test(
      String(q.question || '')
    );
    if (isPluralMulti && correct.length < 2) {
      return 'Pregunta multi-select plural con menos de 2 respuestas correctas';
    }
    return null;
  }

  if (type === 'true-false') {
    const unquoted = (q.question || '').replace(/^["'“«\s]+|["'”»\s]+$/g, '').trim();
    const words = unquoted.split(/\s+/).filter(Boolean);
    if (unquoted.length < 24 || words.length < 5) {
      return 'Enunciado de Verdadero/Falso demasiado corto o amputado';
    }
    if (/^(?:¿cu[aá]l|selecciona|qu[eé] opci[oó]n|indica la opci[oó]n)\b/i.test(unquoted)) {
      return 'Pregunta marcada como Verdadero/Falso pero redactada como selección múltiple';
    }
    if (q.correctIndex !== 0 && q.correctIndex !== 1) {
      return `Pregunta Verdadero/Falso con índice correcto inválido (${String(q.correctIndex)})`;
    }
    return null;
  }

  if (type === 'matching') {
    const pairs = q.matchingPairs || q.pares_emparejamiento;
    if (!Array.isArray(pairs) || pairs.length < 2) {
      return `Tipo matching requiere al menos 2 pares de conceptos (tiene ${pairs?.length || 0})`;
    }
    const seenTerms = new Set<string>();
    const seenDefs = new Set<string>();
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
      const normDef = normalizeOptionDupKey(def);
      if (normDef && seenDefs.has(normDef)) {
        return `Par ${i + 1} repite la misma definición en múltiples conceptos`;
      }
      if (normDef) seenDefs.add(normDef);
    }
    return null;
  }

  if (type === 'drag-drop') {
    const template = q.templateSentence || q.oracion_plantilla || '';
    if (!hasBlankPlaceholderOutsideMath(template)) {
      return 'Pregunta drag-drop sin marcador de hueco {0} fuera de fórmulas en la oración plantilla';
    }
    const blankParts = splitTemplateByBlanksOutsideMath(template).filter(
      (seg): seg is { type: 'blank'; slotIdx: number } => seg.type === 'blank'
    );
    const slotIndices = Array.from(new Set(blankParts.map(seg => seg.slotIdx)))
      .filter(idx => idx >= 0)
      .sort((a, b) => a - b);
    const blanks = q.blanksCorrect || q.huecos_correctos;
    if (!Array.isArray(blanks) || blanks.length === 0) {
      return 'Pregunta drag-drop sin palabras correctas para los huecos';
    }
    if (slotIndices.length > 0) {
      const isContiguous = slotIndices.every((idx, pos) => idx === pos);
      if (!isContiguous || blanks.length !== slotIndices.length) {
        return `Pregunta drag-drop con paridad inválida entre huecos (${slotIndices.join(',')}) y respuestas (${blanks.length})`;
      }
    }
    if (blanks.some((b: unknown) => typeof b !== 'string' || !b.trim() || isPlaceholderOption(b))) {
      return 'Pregunta drag-drop con huecos vacíos o marcadores de posición';
    }
    const bank = q.wordBank || q.banco_palabras;
    if (!Array.isArray(bank) || bank.length < blanks.length + 1) {
      return 'Banco de palabras sin distractores reales suficientes para drag-drop';
    }
    if (bank.some((w: unknown) => typeof w === 'string' && (isForbiddenPositionalOrAllNoneOption(w) || FORBIDDEN_DRAG_DROP_FILLER_REGEX.test(w.trim())))) {
      return 'Banco de palabras de drag-drop contiene distractores sintéticos prohibidos';
    }
    const bankCounts = new Map<string, number>();
    for (const w of bank) {
      const k = String(w || '').trim().toLowerCase();
      if (k) bankCounts.set(k, (bankCounts.get(k) || 0) + 1);
    }
    const neededCounts = new Map<string, number>();
    for (const b of blanks) {
      const k = String(b || '').trim().toLowerCase();
      if (k) neededCounts.set(k, (neededCounts.get(k) || 0) + 1);
    }
    for (const [key, need] of neededCounts.entries()) {
      if ((bankCounts.get(key) || 0) < need) {
        return 'Pregunta drag-drop con respuesta correcta ausente o insuficiente en el banco de palabras';
      }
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
    const validIdeal = ideal.length >= 5 || (ideal.length >= 1 && isMathOrNumericValue(ideal));
    if (!validIdeal && keys.length === 0) {
      return 'Pregunta de respuesta corta sin respuesta modelo ni puntos clave';
    }
    return null;
  }

  if (type === 'ordering') {
    const items = q.orderingItems || q.elementos_ordenados;
    if (!Array.isArray(items) || items.length < 3 || items.length > 6) {
      return `Tipo ordering requiere entre 3 y 6 pasos secuenciales (tiene ${items?.length || 0})`;
    }
    const seen = new Set<string>();
    for (let i = 0; i < items.length; i++) {
      const itemStr = typeof items[i] === 'string' ? items[i].trim() : '';
      const validItemLen = itemStr.length >= 3 || (itemStr.length >= 1 && isMathOrNumericValue(itemStr));
      if (!validItemLen || isPlaceholderOption(itemStr)) {
        return `Elemento de secuencia ${i + 1} vacío o marcador inválido`;
      }
      const key = itemStr.toLowerCase();
      if (seen.has(key)) {
        return `Elemento de secuencia ${i + 1} duplicado ("${items[i]}")`;
      }
      seen.add(key);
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
    `|compendio(?:\\s+(?:base|fuente|acad[eé]mico|de\\s+estudio|del\\s+curso))?` +
    `|s[ií]labo(?:\\s+(?:del\\s+curso|de\\s+la\\s+asignatura))?` +
    `|gu[ií]a\\s+did[aá]ctica` +
    `|m[oó]dulo(?:\\s+(?:de\\s+estudio|del\\s+curso))?` +
    `|manual(?:\\s+(?:del\\s+curso|de\\s+estudio|adjunto))?` +
    `|folleto(?:\\s+(?:del\\s+curso|adjunto))?` +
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

  // Reparar comandos LaTeX corrompidos por escapes JSON (\frac -> \f, \theta -> \t, \beta -> \b, etc.)
  const fixLatex = (s: unknown): string => (typeof s === 'string' ? repairJsonMangledLatex(s) : '');
  const patchedBase: Question = {
    ...q,
    question: fixLatex(q.question),
    options: Array.isArray(q.options) ? q.options.map(fixLatex) : q.options,
    matchingPairs: Array.isArray(q.matchingPairs)
      ? q.matchingPairs.map(p => ({ term: fixLatex(p?.term), definition: fixLatex(p?.definition) }))
      : q.matchingPairs,
    templateSentence: typeof q.templateSentence === 'string' ? repairJsonMangledLatex(q.templateSentence) : q.templateSentence,
    blanksCorrect: Array.isArray(q.blanksCorrect) ? q.blanksCorrect.map(fixLatex) : q.blanksCorrect,
    wordBank: Array.isArray(q.wordBank) ? q.wordBank.map(fixLatex) : q.wordBank,
    orderingItems: Array.isArray(q.orderingItems) ? q.orderingItems.map(fixLatex) : q.orderingItems,
    idealAnswer: typeof q.idealAnswer === 'string' ? repairJsonMangledLatex(q.idealAnswer) : q.idealAnswer,
    explanation: typeof q.explanation === 'string' ? repairJsonMangledLatex(q.explanation) : q.explanation,
    googleOverview: q.googleOverview
      ? {
          ...q.googleOverview,
          bullets: Array.isArray(q.googleOverview.bullets)
            ? q.googleOverview.bullets.map(fixLatex)
            : q.googleOverview.bullets,
        }
      : q.googleOverview,
  };

  let currentType: QuestionType = patchedBase.type || 'multiple-choice';
  let promptText = String(patchedBase.question || '').trim();
  q = patchedBase;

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

  // 2. Normalización y limpieza de opciones preservando mapeo exacto de índices
  const cleanOptions: string[] = [];
  const optionIndexMap = new Map<number, number>();
  if (Array.isArray(q.options)) {
    q.options.forEach((rawOpt, origIdx) => {
      const sanitized = sanitizeOptionText(rawOpt);
      if (sanitized.length > 0 && !isPlaceholderOption(sanitized)) {
        optionIndexMap.set(origIdx, cleanOptions.length);
        cleanOptions.push(sanitized);
      }
    });
  }

  // Detección de si es Verdadero / Falso
  const isTFOptions = cleanOptions.length === 2 &&
    cleanOptions.some(o => /^verdadero$/i.test(o)) &&
    cleanOptions.some(o => /^falso$/i.test(o));

  if (currentType === 'true-false' || isTFOptions) {
    currentType = 'true-false';
    let assertion = '';
    const wrapperMatch = promptText.match(
      /^(?:¿\s*)?(?:cu[aá]l de las siguientes opciones\s+describe con mayor precisi[oó]n a|es verdadero o falso que|es correcto afirmar que)\s*["“«](.+?)["”»]\s*\??$/i
    );

    const extractedCandidate = wrapperMatch?.[1]?.trim() || '';
    if (
      extractedCandidate.length >= 24 &&
      extractedCandidate.split(/\s+/).filter(Boolean).length >= 5 &&
      isValidQuestionStem(extractedCandidate, q.topic)
    ) {
      assertion = extractedCandidate;
    } else {
      // Limpiar únicamente prefijos de pregunta retórica preservando intactas todas las comillas internas
      assertion = promptText
        .replace(/^¿\s*(?:es\s+verdadero\s+o\s+falso\s+que|es\s+correcto\s+afirmar\s+que)\s+/i, '')
        .replace(/^¿/, '')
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

    // Preservar -1 cuando el índice falta o es inválido para que el validador descarte la pregunta en lugar de voltearla a Verdadero (0)
    const cIndex = typeof q.correctIndex === 'number' && (q.correctIndex === 0 || q.correctIndex === 1)
      ? q.correctIndex
      : -1;

    return {
      ...q,
      type: 'true-false',
      question: formattedAssertion,
      options: ['Verdadero', 'Falso'],
      correctIndex: cIndex,
    };
  }

  // 3. Si tiene opciones de multiple-choice / multi-select (al menos 3 opciones sustantivas)
  if (cleanOptions.length >= 3) {
    const stemWords = promptText.split(/\s+/).filter(Boolean);
    const endsWithSentencePunctuation = /[.!?:]\s*$/.test(promptText);
    const startsWithDirectiveOrQuestion =
      /^(identifica|identifique|selecciona|seleccione|indica|indique|señala|señale|determina|determine|marca|marque|elige|elija|empareja|ordena|completa|explica|explique|menciona|mencione|describe|describa|compara|compare|analiza|analice|evalúa|evalua|cuál|cual|qué|que|cómo|como|dónde|donde|por qué|por que|cuándo|cuando|en qué|de qué|a qué|respecto|acerca|sobre|en relación|con relación)\b/i.test(
        promptText
      );
    if (!promptText.includes('?')) {
      if (promptText.length === 0) {
        promptText = q.topic ? `¿Cuáles son las características principales de ${q.topic}?` : '¿Cuál de las siguientes opciones es la correcta?';
      } else if (stemWords.length <= 9 && !endsWithSentencePunctuation && !startsWithDirectiveOrQuestion) {
        promptText = `¿Cuál de las siguientes opciones describe con mayor precisión a ${promptText}?`;
      }
    }

    if (currentType === 'multi-select') {
      const rawCorrectIndices = Array.isArray(q.correctIndices)
        ? q.correctIndices
        : Array.isArray((q as any).indices_correctos)
        ? (q as any).indices_correctos
        : [];
      const remappedIndices: number[] = [];
      let lostCorrectIndex = false;
      for (const origIdx of rawCorrectIndices) {
        if (typeof origIdx === 'number' && optionIndexMap.has(origIdx)) {
          remappedIndices.push(optionIndexMap.get(origIdx)!);
        } else {
          lostCorrectIndex = true;
        }
      }
      const uniqueRemapped = Array.from(new Set(remappedIndices));
      return {
        ...q,
        type: 'multi-select',
        question: promptText,
        options: cleanOptions,
        correctIndices: lostCorrectIndex || uniqueRemapped.length === 0 ? [-1] : uniqueRemapped,
      };
    }

    let cIndex: number;
    if (typeof q.correctIndex !== 'number') {
      cIndex = -1;
    } else if (optionIndexMap.has(q.correctIndex)) {
      cIndex = optionIndexMap.get(q.correctIndex)!;
    } else {
      // Si la opción originalmente correcta fue descartada como comodín o era inválida, invalidar el índice
      cIndex = -1;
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
          // Inversión semántica: solo si el término es una oración descriptiva larga (>= 6 palabras)
          // y la definición es un concepto nominal corto no matemático ni sigla/valor con unidades
          const defLooksCodeOrFormula =
            isMathOrNumericValue(def) ||
            /^[A-Z0-9\-/+%°µμ]{2,12}$/.test(def) ||
            /\d/.test(def) ||
            def.replace(/[^a-zA-ZáéíóúüñÁÉÍÓÚÜÑ]/g, '').length < 4;
          if (
            term.split(/\s+/).length >= 6 &&
            def.split(/\s+/).length <= 3 &&
            !defLooksCodeOrFormula &&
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
    if (!template && hasBlankPlaceholderOutsideMath(promptText)) {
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

  // 6. Normalización de ordenamiento (ordering)
  if (currentType === 'ordering' || Array.isArray(q.orderingItems)) {
    const rawItems = q.orderingItems || (q as any).elementos_ordenados || [];
    if (Array.isArray(rawItems) && rawItems.length >= 3) {
      const cleanedItems = rawItems
        .map((it: any) =>
          sanitizeOptionText(String(it || ''))
            .replace(/^(?:Paso|Etapa|Fase)\s+\d+\s*[:.\-]\s*/i, '')
            .trim()
        )
        .filter((it: string) => (it.length >= 3 || (it.length >= 1 && isMathOrNumericValue(it))) && !isPlaceholderOption(it));
      return {
        ...q,
        type: 'ordering',
        question:
          promptText.length >= 15
            ? promptText
            : 'Ordena cronológica o secuencialmente los siguientes pasos:',
        orderingItems: cleanedItems,
        orderingHint: q.orderingHint,
      };
    }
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
      const reason = explainStrictGeneratedQuestionLogicalDefect(qCandidate);
      const isValid = reason === null;
      if (!isValid) {
        const qAny = q as any;
        console.warn(`[QuestionStandard] Pregunta descartada (${qAny?.id || 'sin-id'}): ${reason}`);
      }
      return isValid;
    });
}

// ── Validación Estricta Lógica y Matemática (Solo Preguntas Recién Generadas) ──────────────────

const LOGIC_STOPWORDS = new Set([
  'el', 'la', 'los', 'las', 'un', 'una', 'unos', 'unas', 'de', 'del', 'al', 'en', 'con', 'por',
  'para', 'sobre', 'entre', 'hacia', 'desde', 'hasta', 'segun', 'sin', 'como', 'que', 'cual',
  'cuales', 'se', 'su', 'sus', 'es', 'son', 'fue', 'eran', 'sera', 'este', 'esta', 'estos',
  'estas', 'ese', 'esa', 'dicho', 'dicha', 'y', 'e', 'o', 'u', 'ni', 'no', 'si', 'mas', 'muy',
  'alguno', 'alguna', 'todo', 'toda', 'cada', 'puede', 'pueden', 'presenta', 'observa',
  'describe', 'caracteriza', 'define', 'denomina', 'llama', 'considera', 'clasifica',
]);

const TAUTOLOGY_FILLER_NOUNS = new Set([
  'tipo', 'forma', 'clase', 'modo', 'manera', 'condicion', 'estado', 'cuadro', 'sindrome',
  'trastorno', 'enfermedad', 'patologia', 'afeccion', 'proceso', 'fenomeno', 'concepto',
  'termino', 'elemento', 'categoria', 'entidad',
]);

const GENERIC_FRAME_DESCRIPTORS = new Set([
  'patron', 'hallazgo', 'signo', 'imagen', 'aspecto', 'manifestacion', 'caracteristica',
  'definicion', 'descripcion', 'radiologico', 'radiologica', 'radiografico',
  'radiografica', 'clinico', 'clinica', 'diagnostico', 'diagnostica', 'general', 'tipico',
  'tipica', 'caracteristico', 'especifico', 'especifica', 'presentacion',
]);

function normalizeLogicText(text: string): string {
  return (text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function extractLogicTokens(text: string, includeFiller = false, includeGenericFrames = true): string[] {
  const norm = normalizeLogicText(text).replace(/[^a-z0-9\s]/g, ' ');
  const tokens: string[] = [];
  for (const raw of norm.split(/\s+/)) {
    const w = raw.trim();
    if (!w || w.length < 4) continue;
    if (LOGIC_STOPWORDS.has(w)) continue;
    if (!includeFiller && TAUTOLOGY_FILLER_NOUNS.has(w)) continue;
    if (!includeGenericFrames && GENERIC_FRAME_DESCRIPTORS.has(w)) continue;
    tokens.push(w);
  }
  return tokens;
}

function tokensStemMatch(a: string, b: string): boolean {
  if (a === b) return true;
  const trimPlural = (s: string) => s.replace(/(?:es|s)$/, '');
  const sa = trimPlural(a);
  const sb = trimPlural(b);
  if (sa === sb) return true;
  if (sa.length >= 6 && sb.length >= 6 && (sa.startsWith(sb.slice(0, 6)) || sb.startsWith(sa.slice(0, 6)))) {
    return true;
  }
  return false;
}

/**
 * Detecta tautologías o definiciones circulares donde el predicado o la respuesta
 * repite las mismas palabras clave del sujeto sin aportar atributo, causa o cifra nueva.
 */
export function detectCircularTautology(q: any): string | null {
  if (!q || typeof q !== 'object') return null;
  const type: QuestionType = q.type || 'multiple-choice';
  const rawStem = String(q.question || '').replace(/^["'“«]+|["'”»]+$/g, '').trim();
  const hasMathContent = (s: string) => /(?:\$|\\\(|\\\[|\\(?:frac|sqrt|int|sum|lim|cdot|times)|[=^√∫∑])/.test(s);
  if (hasMathContent(rawStem)) return null;

  if (type === 'true-false') {
    const copulaMatch = rawStem.match(
      /^(.+?)\s+(?:se\s+describe\s+como|se\s+caracteriza\s+por\s+(?:ser|presentar)|se\s+define\s+como|se\s+denomina|recibe\s+el\s+nombre\s+de|consiste\s+en|equivale\s+a|se\s+manifiesta\s+como|se\s+presenta\s+como|corresponde\s+a|se\s+identifica\s+como|constituye|representa|significa|presenta|muestra|exhibe|es|son)\s+(.+)$/i
    );
    if (!copulaMatch) return null;

    const lhs = copulaMatch[1].trim();
    const rhs = copulaMatch[2].trim();
    if (/\d/.test(rhs)) return null;

    const leftTokens = extractLogicTokens(lhs, true, true);
    const rightTokens = extractLogicTokens(rhs, false, false);
    const rightAllTokens = extractLogicTokens(rhs, false, true);
    if (leftTokens.length === 0) return null;

    if (rightTokens.length === 0 && extractLogicTokens(rhs, true, true).length > 0) {
      return `Afirmación Verdadero/Falso vacía o circular ("${rhs}" no aporta criterio técnico específico)`;
    }

    const overlapAll = rightAllTokens.filter(rt => leftTokens.some(lt => tokensStemMatch(rt, lt))).length;
    const novelConcrete = rightTokens.filter(rt => !leftTokens.some(lt => tokensStemMatch(rt, lt))).length;

    if (overlapAll >= 1 && novelConcrete === 0) {
      return `Tautología circular en Verdadero/Falso: el predicado ("${rhs}") repite el sujeto ("${lhs}") sin aportar nueva información clínica o conceptual`;
    }
    if (rightTokens.length >= 3 && novelConcrete <= 0) {
      return `Tautología circular en Verdadero/Falso: alta redundancia sujeto-predicado ("${rhs}")`;
    }
    return null;
  }

  if (type === 'matching' && Array.isArray(q.matchingPairs)) {
    for (let i = 0; i < q.matchingPairs.length; i++) {
      const pair = q.matchingPairs[i];
      const term = String(pair?.term || '').trim();
      const def = String(pair?.definition || '').trim();
      if (/\d/.test(def) || hasMathContent(term) || hasMathContent(def)) continue;

      const termTokens = extractLogicTokens(term, true, true);
      const defConcrete = extractLogicTokens(def, false, false);
      const defAll = extractLogicTokens(def, false, true);
      if (termTokens.length === 0) continue;

      if (defConcrete.length === 0) {
        return `Par de emparejamiento ${i + 1} tautológico o vacío ("${term}" -> "${def}")`;
      }
      const normTermFull = normalizeLogicText(term).replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
      const normDefFull = normalizeLogicText(def).replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
      if (normTermFull.length >= 5) {
        const escapedTerm = normTermFull.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (new RegExp(`(?:^|\\s)${escapedTerm}(?:\\s|$)`).test(normDefFull)) {
          return `Par de emparejamiento ${i + 1} filtra el término literal "${term}" dentro de su propia definición`;
        }
      }
      const overlapCount = defAll.filter(dt => termTokens.some(tt => tokensStemMatch(dt, tt))).length;
      const novelConcrete = defConcrete.filter(dt => !termTokens.some(tt => tokensStemMatch(dt, tt))).length;
      if (overlapCount > 0 && (novelConcrete === 0 || (overlapCount >= 2 && novelConcrete <= 1))) {
        return `Par de emparejamiento ${i + 1} circular ("${term}" repite "${def}" sin aportar explicación suficiente)`;
      }
    }
    return null;
  }

  if (type === 'ordering' && Array.isArray(q.orderingItems)) {
    const explicitSeqCueRegex =
      /^(?:primero|en\s+primer\s+lugar|segundo|en\s+segundo\s+lugar|tercero|en\s+tercer\s+lugar|cuarto|en\s+cuarto\s+lugar|quinto|inicialmente|finalmente|por\s+[uú]ltimo|a\s+continuaci[oó]n|posteriormente|despu[eé]s|luego)\b[\s,:-]*/i;
    const explicitOrdinalRankRegex =
      /^(?:primero|en\s+primer\s+lugar|en\s+segundo\s+lugar|en\s+tercer\s+lugar|finalmente|por\s+[uú]ltimo)\b[\s,:-]*/i;
    let cueHits = 0;
    let rankHits = 0;
    for (const item of q.orderingItems) {
      const s = String(item || '').trim();
      if (explicitSeqCueRegex.test(s)) cueHits++;
      if (explicitOrdinalRankRegex.test(s)) rankHits++;
    }
    if (cueHits >= 2 || rankHits >= 2) {
      return 'Elementos de ordenamiento revelan explícitamente su posición secuencial ("Primero", "En segundo lugar", "Finalmente")';
    }
    return null;
  }

  if (type === 'multiple-choice' && Array.isArray(q.options) && typeof q.correctIndex === 'number') {
    const correctOpt = String(q.options[q.correctIndex] || '').trim();
    if (!correctOpt || /\d/.test(correctOpt) || hasMathContent(correctOpt) || correctOpt.split(/\s+/).length > 12) return null;

    const stemTokens = extractLogicTokens(rawStem, true, true);
    const optConcrete = extractLogicTokens(correctOpt, false, false);
    const optAll = extractLogicTokens(correctOpt, false, true);
    if (stemTokens.length >= 2 && optAll.length >= 1) {
      const overlapCount = optAll.filter(ot => stemTokens.some(st => tokensStemMatch(ot, st))).length;
      const novelConcrete = optConcrete.filter(ot => !stemTokens.some(st => tokensStemMatch(ot, st))).length;
      if (overlapCount >= 1 && novelConcrete === 0) {
        return `Respuesta circular en opción múltiple: la alternativa correcta ("${correctOpt}") repite términos del enunciado sin añadir atributo nuevo`;
      }
    }
  }

  return null;
}

function parseNumericLiteral(raw: string | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.replace(',', '.').trim();
  const n = Number.parseFloat(cleaned);
  return Number.isFinite(n) ? n : null;
}

function isNegativeQuestionStem(stem: string): boolean {
  const norm = normalizeLogicText(stem);
  return (
    /\b(?:fals[oa]s?|incorrect[oa]s?|equivocad[oa]s?|err[oó]ne[oa]s?|impostor|excepto)\b/.test(norm) ||
    /\bcual\b[^?]{0,60}\bno\s+(?:es|corresponde|pertenece|cumple|se\s+asocia|forma\s+parte)\b/.test(norm)
  );
}

function checkInequalityAgainstValue(
  text: string,
  subjectPattern: RegExp,
  actualValue: number,
  isPercentageScale = false
): string | null {
  const normText = normalizeLogicText(text);
  const matcher = new RegExp(
    `${subjectPattern.source}(?:(?![.;,\\n](?:\\s|$)|[;\\n]).){0,45}?\\b(menor|inferior|por\\s+debajo|bajo|<|<=|mayor|superior|por\\s+encima|supera|excede|sobrepasa|>|>=)\\s*(?:al?|del?|que)?\\s*(\\d+(?:[.,]\\d+)?)\\s*(%)?`,
    'gi'
  );
  let match: RegExpExecArray | null;
  while ((match = matcher.exec(normText)) !== null) {
    const opPosInMatch = match[0].indexOf(match[1]);
    const prefixBeforeOp = normText.slice(Math.max(0, match.index + opPosInMatch - 18), match.index + opPosInMatch);
    const isNegated = /\b(?:no|tampoco|nunca|jamas|sin)\s+(?:es\s+|esta\s+|resulta\s+)?$/.test(prefixBeforeOp);

    const op = match[1].trim();
    let threshold = parseNumericLiteral(match[2]);
    if (threshold === null) continue;
    const hasPercent = Boolean(match[3]);
    if (isPercentageScale && !hasPercent && threshold <= 1.5 && actualValue > 5) {
      threshold *= 100;
    } else if (isPercentageScale && hasPercent && actualValue <= 1.5 && threshold > 5) {
      threshold /= 100;
    }

    const rawIsLess =
      op === '<' || op === '<=' || op.startsWith('menor') || op.startsWith('inferior') || op.includes('debajo') || op === 'bajo';
    const rawIsStrictLess =
      op === '<' || op.startsWith('menor') || op.startsWith('inferior') || op.includes('debajo');
    const rawIsGreater =
      op === '>' || op === '>=' || op.startsWith('mayor') || op.startsWith('superior') || op.includes('encima') || op === 'supera' || op === 'excede' || op === 'sobrepasa';
    const rawIsStrictGreater =
      op === '>' || op.startsWith('mayor') || op.startsWith('superior') || op.includes('encima') || op === 'supera' || op === 'excede' || op === 'sobrepasa';

    if (rawIsLess) {
      if (!isNegated) {
        if (rawIsStrictLess ? actualValue >= threshold - 1e-9 : actualValue > threshold + 1e-9) {
          return `Contradicción matemática: se afirma "${op} ${match[2]}" cuando el valor real calculado es ${Number(actualValue.toFixed(3))}`;
        }
      } else {
        // Negated "< T" implies ">= T" (or negated "<= T" implies "> T")
        if (rawIsStrictLess ? actualValue < threshold - 1e-9 : actualValue <= threshold + 1e-9) {
          return `Contradicción matemática: se niega "${op} ${match[2]}" cuando el valor real calculado es ${Number(actualValue.toFixed(3))}`;
        }
      }
    } else if (rawIsGreater) {
      if (!isNegated) {
        if (rawIsStrictGreater ? actualValue <= threshold + 1e-9 : actualValue < threshold - 1e-9) {
          return `Contradicción matemática: se afirma "${op} ${match[2]}" cuando el valor real calculado es ${Number(actualValue.toFixed(3))}`;
        }
      } else {
        // Negated "> T" ("no supera 0.5") implies "<= T"
        if (rawIsStrictGreater ? actualValue > threshold + 1e-9 : actualValue >= threshold - 1e-9) {
          return `Contradicción matemática: se niega "${op} ${match[2]}" cuando el valor real calculado es ${Number(actualValue.toFixed(3))}`;
        }
      }
    }
  }
  return null;
}

/**
 * Valida aritmética clínica, cocientes (Criterios de Light), márgenes estrictos fuera de la
 * frontera del umbral y desigualdades numéricas entre el enunciado y la respuesta marcada correcta.
 */
export function detectClinicalMathDefect(q: any): string | null {
  if (!q || typeof q !== 'object') return null;
  const type: QuestionType = q.type || 'multiple-choice';
  const stem = normalizeLogicText(String(q.question || ''));
  if (!/\d/.test(stem)) return null;

  const isNegativeStem = isNegativeQuestionStem(stem);

  const answerTexts: string[] = [];
  if (type === 'multiple-choice' && Array.isArray(q.options) && typeof q.correctIndex === 'number') {
    answerTexts.push(normalizeLogicText(String(q.options[q.correctIndex] || '')));
  } else if (type === 'multi-select' && Array.isArray(q.options) && Array.isArray(q.correctIndices)) {
    for (const idx of q.correctIndices) {
      if (typeof idx === 'number' && q.options[idx]) {
        answerTexts.push(normalizeLogicText(String(q.options[idx])));
      }
    }
  } else if (type === 'true-false') {
    if (q.correctIndex === 0) {
      answerTexts.push(stem);
    }
  } else if (type === 'short-answer') {
    answerTexts.push(normalizeLogicText(String(q.idealAnswer || '')));
  } else {
    return null;
  }

  // 1. Auditoría de Criterios de Light (proteínas y LDH pleural vs suero, incluso con sustantivo compartido y decimales)
  const sep = `(?:(?:es\\s+)?de|[:=(]|\\bes\\b|\\s)+`;
  const clauseSeg = `(?:(?![.;\\n](?:\\s|$)|[;\\n]).)`;
  const protPleuralMatch =
    stem.match(new RegExp(`proteinas?\\s+(?:totales?\\s+)?(?:(?:del|en)\\s+)?(?:liquido\\s+)?pleural(?:es)?\\s*${sep}(\\d+(?:[.,]\\d+)?)`, 'i')) ||
    stem.match(new RegExp(`(?:liquido\\s+pleural|pleural)${clauseSeg}{0,25}?proteinas?\\s*${sep}(\\d+(?:[.,]\\d+)?)`, 'i'));
  const protSerumMatch =
    stem.match(new RegExp(`proteinas?\\s+(?:totales?\\s+)?(?:(?:del|en)\\s+)?(?:suero|sericas?|plasma(?:ticas?)?)\\s*${sep}(\\d+(?:[.,]\\d+)?)`, 'i')) ||
    stem.match(new RegExp(`(?:suero|sericas?|plasma(?:ticas?)?)${clauseSeg}{0,25}?proteinas?\\s*${sep}(\\d+(?:[.,]\\d+)?)`, 'i')) ||
    stem.match(new RegExp(`proteinas?\\s+(?:totales?\\s+)?(?:(?:del|en)\\s+)?(?:liquido\\s+)?pleural(?:es)?${clauseSeg}{1,45}?\\b(?:y|\\/|vs\\.?)\\s*(?:las?\\s+)?(?:del?\\s+)?(?:suero|sericas?|plasma(?:ticas?)?)\\s*${sep}(\\d+(?:[.,]\\d+)?)`, 'i')) ||
    stem.match(new RegExp(`proteinas?\\s+(?:totales?\\s+)?(?:(?:del|en)\\s+)?(?:liquido\\s+)?pleural(?:es)?${clauseSeg}{1,45}?,\\s*(?:las?\\s+)?(?:del?\\s+)?(?:suero|sericas?|plasma(?:ticas?)?)\\s*${sep}(\\d+(?:[.,]\\d+)?)`, 'i'));
  const ldhPleuralMatch =
    stem.match(new RegExp(`\\bldh\\s+(?:(?:del|en)\\s+)?(?:liquido\\s+)?pleural\\s*${sep}(\\d+(?:[.,]\\d+)?)`, 'i')) ||
    stem.match(new RegExp(`(?:liquido\\s+pleural|pleural)${clauseSeg}{0,25}?\\bldh\\s*${sep}(\\d+(?:[.,]\\d+)?)`, 'i'));
  const ldhSerumMatch =
    stem.match(new RegExp(`\\bldh\\s+(?:(?:del|en)\\s+)?(?:suero|seric[ao]|plasma(?:tic[ao])?)\\s*${sep}(\\d+(?:[.,]\\d+)?)`, 'i')) ||
    stem.match(new RegExp(`(?:suero|seric[ao]|plasma(?:tic[ao])?)${clauseSeg}{0,25}?\\bldh\\s*${sep}(\\d+(?:[.,]\\d+)?)`, 'i')) ||
    stem.match(new RegExp(`\\bldh\\s+(?:(?:del|en)\\s+)?(?:liquido\\s+)?pleural${clauseSeg}{1,45}?\\b(?:y|\\/|vs\\.?)\\s*(?:la\\s+)?(?:del?\\s+)?(?:suero|seric[ao]|plasma(?:tic[ao])?)\\s*${sep}(\\d+(?:[.,]\\d+)?)`, 'i')) ||
    stem.match(new RegExp(`\\bldh\\s+(?:(?:del|en)\\s+)?(?:liquido\\s+)?pleural${clauseSeg}{1,45}?,\\s*(?:la\\s+)?(?:del?\\s+)?(?:suero|seric[ao]|plasma(?:tic[ao])?)\\s*${sep}(\\d+(?:[.,]\\d+)?)`, 'i'));

  const pPleural = parseNumericLiteral(protPleuralMatch?.[1]);
  const pSerum = parseNumericLiteral(protSerumMatch?.[1]);
  const lPleural = parseNumericLiteral(ldhPleuralMatch?.[1]);
  const lSerum = parseNumericLiteral(ldhSerumMatch?.[1]);

  const protRatio = pPleural !== null && pSerum !== null && pSerum > 0 ? pPleural / pSerum : null;
  const ldhRatio = lPleural !== null && lSerum !== null && lSerum > 0 ? lPleural / lSerum : null;

  if (protRatio !== null || ldhRatio !== null) {
    // Regla estricta A2: prohibir cifras en el umbral límite exacto (±0.025 de 0.50 o 0.60) en cualquier formato
    if (protRatio !== null && Math.abs(protRatio - 0.5) <= 0.025) {
      return `Valor límite ambiguo en Criterios de Light: proteínas ${pPleural}/${pSerum} = ${protRatio.toFixed(2)} cae justo en el umbral 0.50`;
    }
    if (ldhRatio !== null && Math.abs(ldhRatio - 0.6) <= 0.025) {
      return `Valor límite ambiguo en Criterios de Light: LDH ${lPleural}/${lSerum} = ${ldhRatio.toFixed(2)} cae justo en el umbral 0.60`;
    }
  }

  if (!isNegativeStem) {
    for (const correctText of answerTexts) {
      if (protRatio !== null || ldhRatio !== null) {
        if (protRatio !== null) {
          const protIneqErr = checkInequalityAgainstValue(
            correctText,
            /(?:(?:relaci[oó]n|cociente|raz[oó]n|indice)\s+(?:de\s+)?proteinas?|(?:relaci[oó]n|cociente)\s+proteic[oa]|proteinas?\s+pleural(?:es)?\s*\/\s*s(?:uero|eric[ao]s?))/,
            protRatio
          );
          if (protIneqErr) return `Criterio proteico de Light inválido — ${protIneqErr}`;
        }

        if (ldhRatio !== null) {
          const ldhIneqErr = checkInequalityAgainstValue(
            correctText,
            /(?:(?:relaci[oó]n|cociente|raz[oó]n|indice)\s+(?:de\s+)?ldh|ldh\s+pleural\s*\/\s*s(?:uero|eric[ao]))/,
            ldhRatio
          );
          if (ldhIneqErr) return `Criterio de LDH de Light inválido — ${ldhIneqErr}`;
        }

        if (lPleural !== null) {
          const absLdhErr = checkInequalityAgainstValue(
            correctText,
            /\bldh\s+(?:pleural|absolut[ao])/,
            lPleural
          );
          if (absLdhErr) return `LDH absoluta inválida — ${absLdhErr}`;
        }

        // Coherencia diagnóstica exudado vs trasudado/transudado (con y sin 'n', y formas adjetivas)
        const negClassPrefix = '(?:no\\s+(?:es|son|cumple|corresponde(?:\\s+a)?)|descarta(?:ndo)?|sin(?:\\s+criterios?\\s+de)?|excluye(?:ndo)?|diferencia\\s+de(?:l)?)\\s+(?:un[oa]?\\s+)?';
        const transTerm = '(?:tran?sudad[oa]s?|tran?sudativ[oa]s?)';
        const exTerm = '(?:exudad[oa]s?|exudativ[oa]s?)';
        const hasPosClassification = (termPattern: string) => {
          const allMatches = Array.from(correctText.matchAll(new RegExp(`\\b${termPattern}\\b`, 'gi')));
          return allMatches.some(m => {
            const idx = m.index ?? 0;
            const before = correctText.slice(Math.max(0, idx - 32), idx);
            return !new RegExp(`${negClassPrefix}$`, 'i').test(before);
          });
        };
        const claimsTransudate = hasPosClassification(transTerm);
        const claimsExudate = hasPosClassification(exTerm);

        const clearlyExudateByRatio = (protRatio !== null && protRatio > 0.525) || (ldhRatio !== null && ldhRatio > 0.625);
        const clearlyTransudateByRatios =
          (protRatio === null || protRatio < 0.475) &&
          (ldhRatio === null || ldhRatio < 0.575) &&
          (lPleural === null || lPleural < 190);

        if (claimsTransudate && clearlyExudateByRatio) {
          return `Error clínico en Light: se clasifica como trasudado pese a cumplir criterio claro de exudado (prot=${protRatio?.toFixed(2) ?? 'n/a'}, ldh=${ldhRatio?.toFixed(2) ?? 'n/a'})`;
        }
        if (claimsExudate && protRatio !== null && ldhRatio !== null && clearlyTransudateByRatios) {
          return `Error clínico en Light: se clasifica como exudado cuando los cocientes (${protRatio.toFixed(2)} y ${ldhRatio.toFixed(2)}) y LDH son trasudativos`;
        }
      }

      // 2. Verificación aritmética genérica de comparaciones métricas (< / >) entre enunciado y respuesta
      const metricPairs: Array<{ stemRegex: RegExp; optSubject: RegExp; isPct?: boolean; label: string }> = [
        {
          stemRegex: /(?:relaci[oó]n\s+)?(?:fev1\s*\/\s*fvc|indice\s+de\s+tiffeneau)\s*(?:es\s+de|de|:|=|es)?\s*(\d+(?:[.,]\d+)?)/i,
          optSubject: /(?:relaci[oó]n\s+)?(?:fev1\s*\/\s*fvc|indice\s+de\s+tiffeneau)/,
          isPct: true,
          label: 'FEV1/FVC',
        },
        {
          stemRegex: /\bph(?:\s+arterial)?\s*(?:es\s+de|de|:|=|es)?\s*(\d+(?:[.,]\d+)?)/i,
          optSubject: /\bph(?:\s+arterial)?/,
          label: 'pH arterial',
        },
        {
          stemRegex: /\b(?:hba1c|hemoglobina\s+glucosilada)\s*(?:es\s+de|de|:|=|es)?\s*(\d+(?:[.,]\d+)?)/i,
          optSubject: /\b(?:hba1c|hemoglobina\s+glucosilada)/,
          label: 'HbA1c',
        },
        {
          stemRegex: /\b(?:glucemia|glucosa(?:\s+en\s+ayunas)?)\s*(?:es\s+de|de|:|=|es)?\s*(\d+(?:[.,]\d+)?)/i,
          optSubject: /\b(?:glucemia|glucosa)/,
          label: 'Glucemia',
        },
      ];

      for (const metric of metricPairs) {
        const m = stem.match(metric.stemRegex);
        const val = parseNumericLiteral(m?.[1]);
        if (val === null) continue;
        const err = checkInequalityAgainstValue(correctText, metric.optSubject, val, Boolean(metric.isPct));
        if (err) return `${metric.label} — ${err}`;
      }
    }
  }

  // 3. Validar divisiones explícitas declaradas ("A / B = C") en pregunta, respuesta y explicación
  // Ignorar subexpresiones dentro de operaciones compuestas de 3+ operandos (ej. "3 * 4 / 2 = 6" o "1 + 4 / 2 = 3")
  const combinedMath = `${stem} ${isNegativeStem ? '' : answerTexts.join(' ')} ${normalizeLogicText(String(q.explanation || ''))}`;
  const divEqRegex = /\b(\d+(?:[.,]\d+)?)\s*\/\s*(\d+(?:[.,]\d+)?)\s*=\s*(-?\d+(?:[.,]\d+)?)\b/g;
  let eqMatch: RegExpExecArray | null;
  while ((eqMatch = divEqRegex.exec(combinedMath)) !== null) {
    const prefixStart = Math.max(0, eqMatch.index - 24);
    const prefix = combinedMath.slice(prefixStart, eqMatch.index).trimEnd();
    if (/[+\-*/×÷^(\\]$/.test(prefix)) continue;
    const num = parseNumericLiteral(eqMatch[1]);
    const den = parseNumericLiteral(eqMatch[2]);
    const stated = parseNumericLiteral(eqMatch[3]);
    if (num !== null && den !== null && den > 0 && stated !== null) {
      const real = num / den;
      const diff = Math.abs(real - stated);
      if (diff > Math.max(0.03, Math.abs(real) * 0.05)) {
        return `Error aritmético explícito (${eqMatch[1]}/${eqMatch[2]} = ${stated}, pero el resultado real es ${real.toFixed(2)})`;
      }
    }
  }

  return null;
}

const POLARITY_EXCLUDED_TOKENS = new Set([
  'nunca', 'jamas', 'ninguno', 'ninguna', 'ausencia', 'carece', 'siempre',
  'exclusivamente', 'unicamente', 'obligatoriamente', 'ocasionalmente', 'parcialmente', 'esporadicamente',
  'aumenta', 'aumentan', 'incrementa', 'incrementan', 'eleva', 'elevan', 'ascenso', 'acelera', 'aceleran',
  'disminuye', 'disminuyen', 'reduce', 'reducen', 'baja', 'bajan', 'descenso', 'ralentiza', 'frena',
  'indicado', 'indicada', 'indicados', 'indicadas', 'primera', 'linea', 'eleccion',
  'recomendado', 'recomendada', 'contraindicado', 'contraindicada', 'proscrito',
  'proscrita', 'evitar', 'inadecuado', 'inadecuada', 'positivo', 'positiva',
  'negativo', 'negativa', 'presente', 'ausente', 'activo', 'activa', 'inactivo',
  'inactiva', 'estimula', 'inhibe', 'bloquea', 'suprime', 'impide', 'previene', 'protege', 'evita',
  'induce', 'provoca', 'desencadena', 'promueve', 'facilita',
  'benigno', 'benigna', 'maligno', 'maligna', 'favorable', 'desfavorable',
  'reversible', 'irreversible', 'directamente', 'directo', 'directa', 'inversamente', 'inverso', 'inversa', 'indirectamente', 'indirecto', 'indirecta',
  'agudo', 'aguda', 'agudos', 'agudas', 'subito', 'subita', 'inmediato', 'inmediata',
  'cronico', 'cronica', 'cronicos', 'cronicas', 'prolongado', 'prolongada', 'tardio', 'tardia',
  'necesario', 'necesaria', 'indispensable', 'obligatorio', 'obligatoria',
  'innecesario', 'innecesaria', 'prescindible', 'opcional',
  'interno', 'interna', 'intracelular', 'endogeno', 'endogena',
  'externo', 'externa', 'extracelular', 'exogeno', 'exogena',
  'mayor', 'mayores', 'superior', 'superiores', 'maximo', 'maxima',
  'menor', 'menores', 'inferior', 'inferiores', 'minimo', 'minima',
  'converge', 'convergente', 'diverge', 'divergente', 'creciente', 'decreciente',
  'continuo', 'continua', 'discontinuo', 'discontinua',
  'permeable', 'soluble', 'impermeable', 'insoluble',
  'aerobio', 'aerobia', 'aerobico', 'aerobica', 'anaerobio', 'anaerobia', 'anaerobico', 'anaerobica',
  'simetrico', 'simetrica', 'asimetrico', 'asimetrica',
  'acido', 'acida', 'acidosis', 'alcalino', 'alcalina', 'alcalosis',
]);

const POLARITY_ANTONYM_PAIRS: Array<[RegExp, RegExp]> = [
  [/\b(?:aumenta[n]?|incrementa[n]?|eleva[n]?|ascenso|acelera[n]?)\b/, /\b(?:disminuye[n]?|reduce[n]?|baja[n]?|descenso|ralentiza[n]?|frena[n]?)\b/],
  [/\b(?:indicad[oa]s?|primera\s+linea|de\s+eleccion|recomendad[oa]s?)\b/, /\b(?:contraindicad[oa]s?|proscrit[oa]s?|inadecuad[oa]s?)\b/],
  [/\b(?:positiv[oa]s?|presente[s]?|activ[oa]s?|estimula[n]?)\b/, /\b(?:negativ[oa]s?|ausente[s]?|inactiv[oa]s?|inhibe[n]?)\b/],
  [/\b(?:benign[oa]s?|favorable[s]?|reversible[s]?)\b/, /\b(?:malign[oa]s?|desfavorable[s]?|irreversible[s]?)\b/],
  [/\b(?:directamente|direct[oa]s?)\b/, /\b(?:inversamente|invers[oa]s?|indirectamente|indirect[oa]s?)\b/],
  [/\b(?:previene[n]?|protege[n]?|evita[n]?|bloquea[n]?|suprime[n]?|impide[n]?)\b/, /\b(?:induce[n]?|provoca[n]?|desencadena[n]?|promueve[n]?|facilita[n]?)\b/],
  [/\b(?:agud[oa]s?|subit[oa]s?|inmediat[oa]s?)\b/, /\b(?:cronic[oa]s?|prolongad[oa]s?|tardi[oa]s?)\b/],
  [/\b(?:necesari[oa]s?|indispensables?|obligatori[oa]s?)\b/, /\b(?:innecesari[oa]s?|prescindibles?|opcionales?)\b/],
  [/\b(?:intern[oa]s?|intracelular(?:es)?|endogen[oa]s?)\b/, /\b(?:extern[oa]s?|extracelular(?:es)?|exogen[oa]s?)\b/],
  [/\b(?:mayor(?:es)?|superior(?:es)?|maxim[oa]s?)\b/, /\b(?:menor(?:es)?|inferior(?:es)?|minim[oa]s?)\b/],
  [/\b(?:siempre|exclusivamente|unicamente|obligatoriamente)\b/, /\b(?:ocasionalmente|parcialmente|rara\s+vez|esporadicamente)\b/],
  [/\b(?:converge[n]?|convergente[s]?)\b/, /\b(?:diverge[n]?|divergente[s]?)\b/],
  [/\b(?:creciente[s]?)\b/, /\b(?:decreciente[s]?)\b/],
  [/\b(?:continu[oa]s?)\b/, /\b(?:discontinu[oa]s?)\b/],
  [/\b(?:permeable[s]?|soluble[s]?)\b/, /\b(?:impermeable[s]?|insoluble[s]?)\b/],
  [/\b(?:aerobi[oa]s?|aerobic[oa]s?)\b/, /\b(?:anaerobi[oa]s?|anaerobic[oa]s?)\b/],
  [/\b(?:simetric[oa]s?)\b/, /\b(?:asimetric[oa]s?)\b/],
  [/\b(?:acid[oa]s?|acidosis)\b/, /\b(?:alcalin[oa]s?|alcalosis)\b/],
];

function extractPolarityCompareTokens(text: string): Set<string> {
  const norm = normalizeLogicText(text).replace(/[^a-z0-9\s]/g, ' ');
  const tokens = new Set<string>();
  for (const w of norm.split(/\s+/)) {
    if (w.length >= 4 && !LOGIC_STOPWORDS.has(w) && !POLARITY_EXCLUDED_TOKENS.has(w)) {
      tokens.add(w);
    }
  }
  return tokens;
}

/**
 * Detecta contradicciones directas entre la clave correcta marcada, la explicación
 * generada y la cita textual del documento (por ejemplo, invertir Verdadero/Falso o
 * marcar como correcta una afirmación que la propia explicación o cita contradicen).
 */
export function detectAnswerExplanationContradiction(q: any): string | null {
  if (!q || typeof q !== 'object') return null;
  const type: QuestionType = q.type || 'multiple-choice';
  const rawStem = String(q.question || '').replace(/^["'“«\s]+|["'”»\s]+$/g, '').trim();
  const stem = normalizeLogicText(rawStem);
  const explHead = normalizeLogicText(
    `${String(q.explanation || '').slice(0, 280)} ${String(q.googleOverview?.bullets?.[0] || '').slice(0, 220)}`
  );

  if (type === 'true-false') {
    const claimsFalse =
      /\b(?:la\s+afirmacion|el\s+enunciado|la\s+proposicion|esta\s+afirmacion|esta\s+premisa)\s+(?:es|resulta)\s+(?:falsa|incorrecta|erronea|equivocada)\b|\b(?:en\s+realidad\s+es\s+fals[oa]|es\s+falso\s+(?:que|afirmar)|es\s+incorrecto\s+afirmar|incurre\s+en\s+error)\b|^\s*(?:falso|falsa|incorrecto|incorrecta|error\s+conceptual)\b(?:\s*[:.\-,])/i.test(
        explHead
      );
    const claimsTrue =
      /\b(?:la\s+afirmacion|el\s+enunciado|la\s+proposicion|esta\s+afirmacion|esta\s+premisa)\s+(?:es|resulta)\s+(?:verdadera|correcta|cierta|veridica|exacta)\b|\b(?:aseveracion\s+veridica|es\s+correcto\s+(?:que|afirmar)|es\s+cierto\s+que|afirmacion\s+veridica|resulta\s+verdadero\s+que)\b|^\s*(?:verdadero|verdadera|correcto|correcta)\b(?:\s*[:.\-,])/i.test(
        explHead
      );

    if (q.correctIndex === 0 && claimsFalse && !claimsTrue) {
      return 'Contradicción de polaridad en Verdadero/Falso: la clave marca Verdadero pero la explicación indica que la afirmación es Falsa';
    }
    if (q.correctIndex === 1 && claimsTrue && !claimsFalse) {
      return 'Contradicción de polaridad en Verdadero/Falso: la clave marca Falso pero la explicación indica que la afirmación es Verdadera';
    }

    if (typeof q.sourceExcerpt === 'string' && q.sourceExcerpt.trim().length >= 25) {
      const excerpt = normalizeLogicText(q.sourceExcerpt);
      const stemTokens = extractPolarityCompareTokens(stem);
      const excerptTokens = extractPolarityCompareTokens(excerpt);
      if (stemTokens.size >= 4 && excerptTokens.size >= 4) {
        let sharedCount = 0;
        for (const t of stemTokens) {
          if (excerptTokens.has(t)) sharedCount++;
        }
        const sharedRatio = sharedCount / Math.min(stemTokens.size, excerptTokens.size);
        if (sharedCount >= 4 && sharedRatio >= 0.6) {
          const countNeg = (s: string) =>
            (s.match(/\b(?:no|nunca|jamas|ningun[oa]?|ausencia\s+de|carece\s+de|sin\s+efecto)\b/g) || []).length;
          const negFlipped = countNeg(stem) % 2 !== countNeg(excerpt) % 2;

          let antonymFlipCount = 0;
          for (const [sideA, sideB] of POLARITY_ANTONYM_PAIRS) {
            const stemA = sideA.test(stem);
            const stemB = sideB.test(stem);
            const excA = sideA.test(excerpt);
            const excB = sideB.test(excerpt);
            if ((stemA && !stemB && excB && !excA) || (stemB && !stemA && excA && !excB)) {
              antonymFlipCount++;
            }
          }

          const polarityInverted = negFlipped !== (antonymFlipCount % 2 === 1);
          if (q.correctIndex === 0 && polarityInverted) {
            return 'Contradicción directa con la cita del documento: el enunciado invierte la afirmación de la fuente pero está marcado como Verdadero';
          }

          if (q.correctIndex === 1 && !polarityInverted && sharedRatio >= 0.85) {
            const stemNums = (stem.match(/\d+(?:[.,]\d+)?/g) || []).join('|');
            const excNums = (excerpt.match(/\d+(?:[.,]\d+)?/g) || []).join('|');
            if (stemNums === excNums) {
              return 'Contradicción directa con la cita del documento: el enunciado coincide fielmente con la fuente pero está marcado como Falso';
            }
          }
        }
      }
    }
  }

  if (type === 'multiple-choice' && isNegativeQuestionStem(stem)) {
    const claimsSelectedIsTrue =
      /\b(?:la\s+unica\s+opcion\s+verdadera|afirmacion\s+verdadera\s+y\s+correcta|opcion\s+correcta\s+y\s+veridica)\b/i.test(
        explHead
      ) && !/\b(?:falsa|incorrecta|erronea|equivocada|excepcion)\b/i.test(explHead);
    if (claimsSelectedIsTrue) {
      return 'Posible inversión en pregunta negativa: la explicación trata la alternativa marcada como verdadera en lugar de identificar el enunciado falso';
    }
  }

  // Contradicción clave vs explicación en opción múltiple positiva (shuffle-safe: compara texto sustantivo, no letras)
  if (
    type === 'multiple-choice' &&
    !isNegativeQuestionStem(stem) &&
    Array.isArray(q.options) &&
    typeof q.correctIndex === 'number' &&
    q.correctIndex >= 0 &&
    q.correctIndex < q.options.length
  ) {
    const fullExplNorm = normalizeLogicText(
      `${String(q.explanation || '').slice(0, 420)} ${String(q.googleOverview?.bullets?.[0] || '').slice(0, 260)}`
    );
    const claimMatch = fullExplNorm.match(
      /\b(?:la\s+respuesta\s+correcta\s+es|la\s+opcion\s+correcta\s+es|la\s+alternativa\s+correcta\s+es|el\s+mecanismo\s+correcto\s+es|la\s+solucion\s+correcta\s+es)\s+([^.;\n]{10,180})/i
    );
    if (claimMatch && claimMatch[1]) {
      const toContentSet = (s: string) =>
        new Set(
          normalizeLogicText(s)
            .replace(/[^a-z0-9\s]/g, ' ')
            .split(/\s+/)
            .filter(w => w.length >= 4 && !LOGIC_STOPWORDS.has(w))
        );
      const claimedSet = toContentSet(claimMatch[1]);
      const markedSet = toContentSet(String(q.options[q.correctIndex] || ''));
      if (claimedSet.size >= 2 && markedSet.size >= 2) {
        let markedShared = 0;
        for (const t of markedSet) {
          if (claimedSet.has(t)) markedShared++;
        }
        const markedRatio = markedShared / markedSet.size;

        let bestDistShared = 0;
        let bestDistRatio = 0;
        for (let i = 0; i < q.options.length; i++) {
          if (i === q.correctIndex) continue;
          const distSet = toContentSet(String(q.options[i] || ''));
          if (distSet.size < 2) continue;
          let s = 0;
          for (const t of distSet) {
            if (claimedSet.has(t)) s++;
          }
          const r = s / distSet.size;
          if (s > bestDistShared || (s === bestDistShared && r > bestDistRatio)) {
            bestDistShared = s;
            bestDistRatio = r;
          }
        }

        if (bestDistShared >= 3 && bestDistRatio >= 0.55 && markedShared <= 1 && markedRatio < 0.25) {
          return 'Contradicción en opción múltiple: la explicación identifica otra alternativa como respuesta correcta en lugar de la clave marcada';
        }
      }
    }
  }

  return null;
}

/**
 * Detecta defectos específicos en ejercicios matemáticos:
 * - Opciones numéricamente equivalentes duplicadas (ej. "$0.5$" y "$\\frac{1}{2}$").
 * - Delimitadores LaTeX sin cerrar (`$$`, `\[`, `\(`) o fórmulas vacías (`$$`, `$ $`).
 */
export function detectMathExerciseDefect(q: any): string | null {
  if (!q || typeof q !== 'object') return null;
  const textsToCheck: Array<{ label: string; value: string }> = [];
  if (typeof q.question === 'string') textsToCheck.push({ label: 'enunciado', value: q.question });
  if (typeof q.templateSentence === 'string') textsToCheck.push({ label: 'oración plantilla', value: q.templateSentence });
  if (typeof q.idealAnswer === 'string') textsToCheck.push({ label: 'respuesta modelo', value: q.idealAnswer });
  if (Array.isArray(q.options)) {
    q.options.forEach((opt: unknown, i: number) => {
      if (typeof opt === 'string') textsToCheck.push({ label: `opción ${i + 1}`, value: opt });
    });
  }
  if (Array.isArray(q.orderingItems)) {
    q.orderingItems.forEach((it: unknown, i: number) => {
      if (typeof it === 'string') textsToCheck.push({ label: `paso ${i + 1}`, value: it });
    });
  }
  if (Array.isArray(q.matchingPairs)) {
    q.matchingPairs.forEach((pair: any, i: number) => {
      if (typeof pair?.term === 'string') textsToCheck.push({ label: `término ${i + 1}`, value: pair.term });
      if (typeof pair?.definition === 'string') textsToCheck.push({ label: `definición ${i + 1}`, value: pair.definition });
    });
  }

  for (const item of textsToCheck) {
    const s = repairJsonMangledLatex(item.value);
    if (/\$\$\s*\$\$|\$\s+\$/.test(s)) {
      return `Fórmula LaTeX vacía en ${item.label}`;
    }
    const openBlockDollar = (s.match(/\$\$/g) || []).length;
    if (openBlockDollar % 2 !== 0) {
      return `Delimitador matemático "$$" sin cerrar en ${item.label}`;
    }
    const openBracket = (s.match(/\\\[/g) || []).length;
    const closeBracket = (s.match(/\\\]/g) || []).length;
    if (openBracket !== closeBracket) {
      return `Delimitador matemático "\\[...\\]" desbalanceado en ${item.label}`;
    }
    const openParen = (s.match(/\\\(/g) || []).length;
    const closeParen = (s.match(/\\\)/g) || []).length;
    if (openParen !== closeParen) {
      return `Delimitador matemático "\\(...\\)" desbalanceado en ${item.label}`;
    }
    // Verificar si una fórmula contiene un cierre corrupto o '$' simple sin cerrar (excluyendo moneda)
    const segs = splitTextAndMathSegments(s);
    if (/\\[a-zA-Z]+\s*\{[^}]*$/.test(s) && segs.some(seg => seg.type === 'math')) {
      return `Comando LaTeX truncado con llave sin cerrar en ${item.label}`;
    }
    for (const seg of segs) {
      if (seg.type !== 'text' || !seg.value.includes('$')) continue;
      const withoutCurrency = seg.value.replace(
        /(?<!\\)\$\s*\d+(?:[.,]\d+)*(?:\s*(?:mil|millones|usd|eur|mxn|cop|pen|clp|ars|%))?(?![a-zA-Z\\^_{}=])/gi,
        ''
      );
      if (/(?<!\\)\$/.test(withoutCurrency)) {
        return `Delimitador matemático "$" sin cerrar o desbalanceado en ${item.label}`;
      }
    }
  }

  const type: QuestionType = q.type || 'multiple-choice';
  if ((type === 'multiple-choice' || type === 'multi-select') && Array.isArray(q.options) && q.options.length >= 2) {
    const evaluated: Array<{ idx: number; raw: string; val: number }> = [];
    for (let i = 0; i < q.options.length; i++) {
      const rawOpt = String(q.options[i] || '').trim();
      if (!rawOpt || rawOpt.length > 60) continue;
      // Solo comparar opciones que sean puramente numéricas / matemáticas sin prosa extensa
      const proseCheck = rawOpt
        .replace(/\$\$|\$|\\\(|\\\)|\\\[|\\\]|\\[a-zA-Z]+/g, ' ')
        .replace(/[0-9.,+\-*/^(){}\s%π√]/g, '');
      if (proseCheck.length > 0) continue;
      const val = parseSafeNumericExpression(rawOpt);
      if (val !== null) {
        evaluated.push({ idx: i, raw: rawOpt, val });
      }
    }

    for (let i = 0; i < evaluated.length; i++) {
      for (let j = i + 1; j < evaluated.length; j++) {
        if (Math.abs(evaluated[i].val - evaluated[j].val) <= 1e-6) {
          return `Opciones matemáticamente equivalentes duplicadas: "${evaluated[i].raw}" y "${evaluated[j].raw}" (ambas valen ${Number(evaluated[i].val.toFixed(6))})`;
        }
      }
    }
  }

  // Validaciones transversales de sanidad matemática/física (probabilidades, magnitudes no negativas y aritmética elemental explícita)
  const rawStemForMath = String(q.question || '');
  const isNegStemForMath = isNegativeQuestionStem(rawStemForMath);
  const markedTexts: string[] = [];
  if (!isNegStemForMath) {
    if (type === 'multiple-choice' && Array.isArray(q.options) && typeof q.correctIndex === 'number' && q.options[q.correctIndex]) {
      markedTexts.push(String(q.options[q.correctIndex]));
    } else if (type === 'multi-select' && Array.isArray(q.options) && Array.isArray(q.correctIndices)) {
      for (const idx of q.correctIndices) {
        if (q.options[idx]) markedTexts.push(String(q.options[idx]));
      }
    } else if (type === 'short-answer' && typeof q.idealAnswer === 'string') {
      markedTexts.push(q.idealAnswer);
    }
  }
  const stemNormMath = normalizeLogicText(rawStemForMath);
  const markedCombined = markedTexts.join(' ');
  const markedNormMath = normalizeLogicText(markedCombined);

  // 1. Probabilidad fuera de [0, 1] o [0%, 100%] (excluyendo función de densidad de probabilidad)
  const isDensityContext = /\b(?:funcion\s+de\s+densidad|densidad\s+de\s+probabilidad|f\s*\(\s*x\s*\)|pdf)\b/i.test(
    `${stemNormMath} ${markedNormMath}`
  );
  if (!isNegStemForMath && !isDensityContext && /\bprobabilidad\b/i.test(`${stemNormMath} ${markedNormMath}`)) {
    const probInlineMatch = markedCombined.match(
      /\bprobabilidad\b[^.\n]{0,35}?(?:es(?:\s+de)?|vale|igual\s+a|=|:)\s*\$?\s*([+-]?\d+(?:[.,]\d+)?)\s*(%)?/i
    );
    if (probInlineMatch) {
      const pVal = parseNumericLiteral(probInlineMatch[1]);
      const isPct = Boolean(probInlineMatch[2]);
      if (pVal !== null && ((isPct && (pVal < 0 || pVal > 100.01)) || (!isPct && (pVal < 0 || pVal > 1.0001)))) {
        return `Valor de probabilidad imposible en la respuesta correcta (${probInlineMatch[1]}${isPct ? '%' : ''})`;
      }
    }
  }

  // 2. Magnitudes geométricas/físicas/estadísticas estrictamente no negativas declaradas con signo negativo
  const nonNegativeCheckBlob = `${markedCombined} ${String(q.explanation || '')}`;
  const negMagnitudeRegex =
    /\b(?:el\s+[aá]rea|la\s+superficie|el\s+volumen|el\s+per[ií]metro|la\s+distancia|la\s+longitud|la\s+masa|la\s+varianza|la\s+desviaci[oó]n\s+(?:est[aá]ndar|t[ií]pica)|la\s+temperatura\s+(?:absoluta|en\s+kelvin))\b[^.\n]{0,35}?(?:es(?:\s+de)?|vale|resulta|equivale\s+a|=|:)\s*\$?\s*-\s*(\d+(?:[.,]\d+)?)/i;
  const negMagMatch = nonNegativeCheckBlob.match(negMagnitudeRegex);
  if (negMagMatch && parseNumericLiteral(negMagMatch[1])! > 0) {
    return `Magnitud estrictamente no negativa expresada con valor negativo ("-${negMagMatch[1]}")`;
  }

  // 3. Aritmética binaria explícita contradictoria en explicación o respuesta marcada (ej. "6 * 4 = 20", "3 + 5 = 12")
  // Ignorar subexpresiones dentro de ecuaciones de 3+ operandos (ej. "1 + 2 + 3 = 6", "2 + 3 * 4 = 14", "10 - 3 - 2 = 5")
  const arithBlob = `${markedCombined} ${String(q.explanation || '')}`;
  const arithEqRegex =
    /(?<![a-zA-Z0-9^/*+\-\\])(\d+(?:[.,]\d+)?)\s*([+*×\-])\s*(\d+(?:[.,]\d+)?)\s*=\s*(-?\d+(?:[.,]\d+)?)(?![a-zA-Z0-9^/*+\-\\])/g;
  let arithMatch: RegExpExecArray | null;
  while ((arithMatch = arithEqRegex.exec(arithBlob)) !== null) {
    const prefixStart = Math.max(0, arithMatch.index - 24);
    const prefix = arithBlob.slice(prefixStart, arithMatch.index).trimEnd();
    if (/[+\-*/×÷^(\\]$/.test(prefix)) continue;
    const a = parseNumericLiteral(arithMatch[1]);
    const op = arithMatch[2];
    const b = parseNumericLiteral(arithMatch[3]);
    const stated = parseNumericLiteral(arithMatch[4]);
    if (a === null || b === null || stated === null) continue;
    const expected =
      op === '+' ? a + b : op === '-' ? a - b : a * b;
    const tol = Math.max(0.02, Math.abs(expected) * 0.02);
    if (Math.abs(expected - stated) > tol) {
      return `Error aritmético explícito (${arithMatch[1]} ${op} ${arithMatch[3]} = ${stated}, pero el resultado real es ${Number(expected.toFixed(4))})`;
    }
  }

  return null;
}

export function detectOptionLengthGiveaway(q: any): string | null {
  if (!q || typeof q !== 'object') return null;
  if ((q.type || 'multiple-choice') !== 'multiple-choice') return null;
  if (!Array.isArray(q.options) || q.options.length < 3) return null;
  if (typeof q.correctIndex !== 'number' || q.correctIndex < 0 || q.correctIndex >= q.options.length) return null;
  if (q.options.some((o: unknown) => typeof o !== 'string' || isMathOrNumericValue(o) || /\$|\\[a-zA-Z]+/.test(o))) {
    return null;
  }
  const wordCount = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;
  const correctWords = wordCount(String(q.options[q.correctIndex] || ''));
  const distCounts = q.options
    .filter((_: unknown, idx: number) => idx !== q.correctIndex)
    .map((o: string) => wordCount(o))
    .sort((a: number, b: number) => a - b);
  if (distCounts.length < 2) return null;
  const mid = Math.floor(distCounts.length / 2);
  const medianDistWords = distCounts.length % 2 === 0 ? (distCounts[mid - 1] + distCounts[mid]) / 2 : distCounts[mid];
  const maxDistWords = distCounts[distCounts.length - 1];
  if (
    correctWords >= 18 &&
    correctWords - medianDistWords >= 13 &&
    correctWords / Math.max(1, medianDistWords) > 2.8 &&
    correctWords > maxDistWords * 1.9
  ) {
    return `Sesgo extremo de longitud: la opción correcta (${correctWords} palabras) es desproporcionadamente más extensa que los distractores (mediana ${medianDistWords})`;
  }
  return null;
}

const ROBOTIC_TEMPLATE_EXPLANATION_REGEX =
  /mecanismo\s+y\s+v[ií]a\s+explicativa:\s*los\s+procesos\s+y\s+principios\s+propios\s+de|diferenciaci[oó]n\s+conceptual:\s*se\s+descartan\s+las\s+alternativas\s+err[oó]neas|diferenciaci[oó]n\s+conceptual:\s*en\s+el\s+an[aá]lisis\s+de[\s\S]{0,80}es\s+fundamental\s+distinguir\s+esta\s+entidad|el\s+postulado\s+central\s+confirma\s+el\s+criterio\s+espec[ií]fico\s+correspondiente\s+a|fundamentado\s+en\s+la\s+evidencia\s+disciplinar\s+del\s+tema/i;

export function detectMissingOrRoboticExplanation(q: any): string | null {
  if (!q || typeof q !== 'object') return null;
  const expl = String(q.explanation || '').trim();
  if (expl.length === 0) {
    return 'Pregunta recién generada sin explicación o fundamento real';
  }
  if (ROBOTIC_TEMPLATE_EXPLANATION_REGEX.test(expl)) {
    return 'Explicación fabricada mediante plantilla genérica sin fundamento real del documento';
  }
  return null;
}

/**
 * Audita de forma estricta la calidad lógica, anti-tautología y coherencia matemática
 * de una pregunta RECIÉN GENERADA (sin alterar bancos guardados previos).
 */
export function explainStrictGeneratedQuestionLogicalDefect(q: any): string | null {
  const baseErr = explainQuestionNonCompliance(q);
  if (baseErr) return baseErr;

  const explErr = detectMissingOrRoboticExplanation(q);
  if (explErr) return explErr;

  const lengthErr = detectOptionLengthGiveaway(q);
  if (lengthErr) return lengthErr;

  const tautErr = detectCircularTautology(q);
  if (tautErr) return tautErr;

  const mathExerciseErr = detectMathExerciseDefect(q);
  if (mathExerciseErr) return mathExerciseErr;

  const mathErr = detectClinicalMathDefect(q);
  if (mathErr) return mathErr;

  const polarityErr = detectAnswerExplanationContradiction(q);
  if (polarityErr) return polarityErr;

  return null;
}

export interface AuditedGeneratedQuestionsResult {
  valid: Question[];
  rejected: Array<{ question: Question; reason: string }>;
}

/**
 * Separa preguntas recién generadas válidas vs defectuosas (por estructura, tautología o matemática)
 * para permitir una segunda pasada de autocorrección con IA o descarte seguro.
 */
export function auditAndFilterGeneratedQuestions(
  questions: Question[] | null | undefined
): AuditedGeneratedQuestionsResult {
  if (!Array.isArray(questions) || questions.length === 0) {
    return { valid: [], rejected: [] };
  }

  const valid: Question[] = [];
  const rejected: Array<{ question: Question; reason: string }> = [];

  for (const rawQ of questions) {
    const repaired = sanitizeGeneratedQuestionDirectness(repairQuestionStructure(rawQ));
    const defect = explainStrictGeneratedQuestionLogicalDefect(repaired);
    if (defect) {
      console.warn(`[GeneratedQuestionAudit] Defectuosa (${repaired?.id || 'sin-id'}): ${defect}`);
      rejected.push({ question: repaired, reason: defect });
    } else {
      valid.push(repaired);
    }
  }

  return { valid, rejected };
}
