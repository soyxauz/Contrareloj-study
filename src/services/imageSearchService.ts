import { safeImageSrc } from '../utils/urlSafety';
import { getAssetById } from './storageService';
import type { DocumentAsset } from '../types';

import { stripLatexToPlainText } from '../utils/mathDomainDetector';

const PURE_FORMULA_NOISE_REGEX =
  /^(?:frac|dfrac|partial|sqrt|mathcal|mathbb|mathrm|circ|delta|alpha|beta|gamma|theta|lambda|sigma|omega|dx|dy|dz|dt)$/i;

function isSearchableWikiConcept(raw: string): boolean {
  const s = (raw || '').trim();
  if (s.length < 3) return false;
  if (/[$\\{}^_=<>]/.test(s)) return false;
  const words = s.split(/\s+/).filter(Boolean);
  if (words.length === 0) return false;
  if (words.every(w => /^[\d.,+\-*/()%]+$/.test(w) || PURE_FORMULA_NOISE_REGEX.test(w))) return false;
  return true;
}

export interface WebImageResult {
  imageUrl: string;
  sourceUrl: string;
  caption?: string;
  title?: string;
  sourceName?: string;
}

export interface IllustrationSearchContext {
  query?: string;
  imageSearchTerm?: string;
  topic?: string;
  topicDiscipline?: string;
  questionText?: string;
  correctAnswer?: string;
  bullets?: string[];
  kitAssets?: DocumentAsset[];
  assetIds?: string[];
  page?: number;
  materialIndex?: number;
  savedImage?: {url:string; caption:string};
}

// Caché en memoria + persistencia de sesión para velocidad instantánea (0ms)
const memoryCache = new Map<string, WebImageResult | null>();
const SESSION_CACHE_PREFIX = 'thea_v3_img_';

// Evitar que una sesión larga retenga todas las ilustraciones en memoria.
function rememberImage(key: string, result: WebImageResult | null) {
  if (!memoryCache.has(key) && memoryCache.size >= 60) {
    const oldest = memoryCache.keys().next().value;
    if (oldest !== undefined) memoryCache.delete(oldest);
  }
  memoryCache.set(key, result);
}

function getCachedResult(key: string): WebImageResult | null | undefined {
  if (memoryCache.has(key)) {
    return memoryCache.get(key);
  }
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      const stored = sessionStorage.getItem(SESSION_CACHE_PREFIX + key);
      if (stored) {
        const parsed = JSON.parse(stored);
        rememberImage(key, parsed);
        return parsed;
      }
    }
  } catch {
    // Ignorar fallos de cuota o parseo
  }
  return undefined;
}

function setCachedResult(key: string, result: WebImageResult | null): void {
  rememberImage(key, result);
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      sessionStorage.setItem(SESSION_CACHE_PREFIX + key, JSON.stringify(result));
    }
  } catch {
    // Modo privado o cuota excedida
  }
}

/**
 * Fetch con timeout estricto mediante AbortController para prevenir cuelgues o lentitud
 */
async function fetchWithTimeout(
  url: string,
  headers: Record<string, string> = {},
  timeoutMs = 2500,
  signal?: AbortSignal
): Promise<Response | null> {
  if (signal?.aborted) return null;
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timeoutId = setTimeout(abort, timeoutMs);
  signal?.addEventListener('abort', abort, { once: true });
  try {
    return await fetch(url, { headers, signal: controller.signal });
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
    signal?.removeEventListener('abort', abort);
  }
}

/**
 * Excluye material decorativo y páginas de desambiguación.
 */
const IRRELEVANT_PATTERNS = /\b(?:disambig\w*|desambiguacion|logo|logotipo|icon|icono|avatar|escudo|bandera|flag|poster|portada|locator map|location map|wikipedia|stub|padlock|placeholder|ambox)\b/i;

/**
 * Normaliza texto eliminando acentos y puntuación
 */
function normalizeText(text: string): string {
  return (text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

const BROAD_STOPWORDS = new Set([
  'de', 'la', 'el', 'los', 'las', 'en', 'para', 'por', 'con', 'sobre', 'que', 'del', 'un', 'una',
  'unos', 'unas', 'al', 'es', 'son', 'se', 'su', 'sus', 'como', 'cual', 'cuales', 'donde', 'tiene',
  'esta', 'estan', 'este', 'estos', 'estas', 'entre', 'hacia', 'hasta', 'desde', 'segun', 'sin',
  'funcion', 'efecto', 'afirmacion', 'proposicion', 'opcion', 'opciones', 'selecciona', 'indica',
  'senala', 'evalua', 'evaluar', 'veracidad', 'siguiente', 'siguientes', 'respecto', 'general',
  'correcta', 'correcto', 'correctas', 'correctos', 'incorrecta', 'incorrecto', 'incorrectas', 'incorrectos',
  'falsa', 'falso', 'falsas', 'falsos', 'falsedad', 'verdadera', 'verdadero', 'verdaderas', 'verdaderos', 'verdad',
  'inciso', 'incisos', 'letra', 'letras', 'ambas', 'ninguna', 'todas', 'anterior', 'anteriores',
  'the', 'and', 'for', 'with', 'that', 'from', 'this', 'these', 'which', 'where', 'when', 'what', 'how', 'about', 'effect', 'study', 'question',
  // Palabras metodológicas, procedimentales y médicas abstractas que no definen una entidad anatómica/fisiológica/farmacológica por sí solas:
  'contraindicaciones', 'contraindicacion', 'contraindicada', 'contraindicadas', 'contraindicado', 'contraindicados',
  'indicaciones', 'indicacion', 'indicada', 'indicadas', 'indicado', 'indicados',
  'criterio', 'criterios', 'regla', 'reglas', 'sistema', 'sistemas', 'sistemico', 'sistemica',
  'clasificacion', 'clasificaciones', 'diagnostico', 'diagnosticos', 'signos', 'sintomas', 'sintoma', 'signo',
  'efectos', 'efecto', 'tratamiento', 'tratamientos', 'iniciar', 'inicio', 'definicion', 'definiciones',
  'manejo', 'recomendaciones', 'recomendacion', 'guia', 'guias', 'factor', 'factores',
  'indice', 'indices', 'mayor', 'menor', 'grado', 'grados',
  'afectada', 'afectado', 'afectadas', 'afectados', 'extension', 'gravedad', 'calidad', 'vida',
  'nivel', 'niveles', 'tipo', 'tipos', 'forma', 'formas', 'fase', 'fases', 'caso', 'casos',
  'paciente', 'pacientes', 'proceso', 'procesos', 'estructura', 'estructuras', 'organo', 'organos',
  'estudio', 'estudios', 'analisis', 'principio', 'principios', 'definir', 'requiere',
  'blanco', 'espacio', 'espacios', 'completa', 'completar', 'valor', 'valores', 'tabla', 'figura',
  'esquema', 'diagrama', 'imagen', 'humano', 'medico', 'medica', 'clinico', 'clinica', 'salud',
  'termino', 'terminos', 'concepto', 'conceptos', 'respuesta', 'respuestas', 'pregunta', 'preguntas',
  'oracion', 'oraciones', 'palabra', 'palabras', 'banco', 'fichas', 'ficha', 'drag', 'drop',
  'primer', 'primera', 'segundo', 'segunda', 'tercer', 'tercera', 'central', 'secundario', 'secundaria',
  'fundamento', 'fundamentos', 'evidencia', 'mecanismo', 'mecanismos', 'accion', 'via', 'vias'
]);

/**
 * Extrae entidades y palabras clave nucleares de alta especificidad (longitud >= 4 o siglas técnicas)
 */
export function extractCoreEntityTerms(ctx: IllustrationSearchContext): string[] {
  // Ignorar correctAnswer si es únicamente un valor de opción booleana o múltiple (Verdadero/Falso/A/B/C/D)
  const safeCorrectAnswer =
    ctx.correctAnswer && !/^(verdadero|falso|verdad|falsa|[a-d]\)?)$/i.test(ctx.correctAnswer.trim())
      ? ctx.correctAnswer.replace(/^[a-d]\)\s*/i, '').trim()
      : '';

  // Extraer tokens prioritarios de la respuesta correcta de la pregunta
  const answerTokens: string[] = [];
  if (safeCorrectAnswer) {
    const normAns = normalizeText(safeCorrectAnswer);
    const ansWords = normAns
      .replace(/[^a-z0-9-\s]/g, ' ')
      .split(/\s+/)
      .filter(w => w.length >= 3 && !BROAD_STOPWORDS.has(w) && !/^\d+$/.test(w));
    answerTokens.push(...ansWords);
  }

  const sources = [
    ctx.imageSearchTerm,
    ctx.topic,
    safeCorrectAnswer,
    ctx.questionText,
    ctx.query,
  ].filter(Boolean).join(' ');

  const normalized = normalizeText(sources);

  // 1. Siglas técnicas (ej: PASI, DLQI, BSA, ATP, ECG, ADN, ARN)
  const acronyms = (sources.match(/\b[A-Z0-9-]{2,}\b/g) || [])
    .map(a => normalizeText(a))
    .filter(a => a.length >= 2 && !BROAD_STOPWORDS.has(a));

  // 2. Tokens nucleares no genéricos
  const tokens = normalized
    .replace(/[^a-z0-9-\s]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length >= 4 && !BROAD_STOPWORDS.has(w) && !/^\d+$/.test(w));

  return [...new Set([...answerTokens, ...acronyms, ...tokens])];
}

// Los términos sugeridos por el modelo sirven para buscar, nunca como prueba
// independiente de que la imagen esté relacionada con lo que se preguntó.
type ImageFocus = { required: string[]; context: string[]; query: string };

function imageTerms(text?: string): string[] {
  return extractCoreEntityTerms({correctAnswer:stripLatexToPlainText(text || '')})
    .filter(t => t.length>=3 && /[a-z]/.test(t) && !PURE_FORMULA_NOISE_REGEX.test(t) &&
      !/^(?:diagram|image|foto|ilustracion|tiempo|durante|una|antes|despues|principal|cada|parte|clave|excepcion|corresponde|puede|debe|tienen|material|documento|hace|correctamente|excepto)$/.test(t));
}

function focusFor(ctx: IllustrationSearchContext): ImageFocus | null {
  const answer = imageTerms(ctx.correctAnswer);
  const question = imageTerms(ctx.questionText);
  const topic = imageTerms(ctx.topic);
  const suggested = imageTerms(ctx.imageSearchTerm);
  const explicit = !ctx.questionText && !ctx.correctAnswer ? imageTerms(ctx.query) : [];
  const grounded = new Set([...answer,...question,...explicit]);
  const related = suggested.filter(t=>grounded.has(t));
  const shared = topic.filter(t=>grounded.has(t));
  const short = !/^[+−-]?\d/.test(ctx.correctAnswer?.trim() || '') && answer.length && answer.length<=3 && (ctx.correctAnswer?.split(/\s+/).length || 0)<=5;
  const required = short ? answer : explicit.length ? explicit.slice(0,3)
    : related.length >= 2 ? related.slice(0,3) : shared.slice(0,3);
  if (!required.length) return null;
  const context = [...new Set([...shared,...related,...question,...topic])].filter(t=>!required.includes(t));
  // Una pista aislada en un enunciado largo, una cifra o un V/F es demasiado ambigua.
  if (!short && !explicit.length && required.length<2) return null;
  const query = short ? stripLatexToPlainText(ctx.correctAnswer || '').trim() : required.join(' ');
  if (!isSearchableWikiConcept(query) || query.length>90) return null;
  return {required,context,query};
}

function isImageStrictlyRelevant(
  title:string, caption:string, imageUrl:string, description:string, focus: ImageFocus
):boolean {
  if (imageUrl && !safeImageSrc(imageUrl)) return false;
  let filename = '';
  if (/^https?:/i.test(imageUrl)) {
    try { filename = decodeURIComponent(new URL(imageUrl).pathname.split('/').pop() || ''); } catch { return false; }
  }
  const label = normalizeText(title + ' ' + filename).replace(/_/g,' ');
  if (IRRELEVANT_PATTERNS.test(label)) return false;
  const tokens = (text:string) => new Set(normalizeText(text).match(/[a-z0-9-]+/g) || []);
  const identifiers = tokens(label);
  if (!focus.required.every(term=>identifiers.has(term))) return false;
  // Evitar homónimos y menciones incidentales, por ejemplo Mercurio planeta
  // frente a mercurio metal. El extracto solo puede corroborar el contexto.
  if (focus.required.length===1 && focus.context.length) {
    const details = tokens(label+' '+caption+' '+description);
    if (!focus.context.some(term=>details.has(term))) return false;
  }
  return true;
}

/**
 * Consulta la API de resumen REST de Wikipedia
 */
async function queryWikipediaSummaryApi(
  lang: 'es' | 'en',
  term: string,
  anchors: ImageFocus,
  signal?: AbortSignal
): Promise<WebImageResult | null> {
  const cleanTerm = term.replace(/[#?]/g, '').trim();
  const url = `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(cleanTerm)}`;

  const res = await fetchWithTimeout(url, {
    'Accept': 'application/json',
    'User-Agent': 'ContrarelojStudy/1.0',
  }, 2200, signal);

  if (!res || !res.ok) return null;

  try {
    const data = await res.json();
    const img = data.thumbnail?.source || data.originalimage?.source;
    if (img && typeof img === 'string') {
      const title = data.title || '';
      const extract = data.extract || '';
      const caption = data.description || extract.slice(0, 150) || title;

      if (isImageStrictlyRelevant(title, caption, img, extract, anchors)) {
        return {
          imageUrl: img,
          sourceUrl: data.content_urls?.desktop?.page || `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title)}`,
          title,
          caption,
          sourceName: `Wikipedia (${lang.toUpperCase()})`,
        };
      }
    }
  } catch {
    // Ignorar errores de parseo
  }
  return null;
}

/**
 * Consulta la API de búsqueda de generador de Wikipedia (CORS origin=*)
 */
async function queryWikipediaSearchApi(
  lang: 'es' | 'en',
  term: string,
  anchors: ImageFocus,
  signal?: AbortSignal
): Promise<WebImageResult | null> {
  const url = `https://${lang}.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
    term
  )}&gsrlimit=3&prop=pageimages|info|extracts&exintro=1&explaintext=1&exchars=240&inprop=url&piprop=original|thumbnail&pithumbsize=800&format=json&origin=*`;

  const res = await fetchWithTimeout(url, {
    'User-Agent': 'ContrarelojStudy/1.0',
  }, 2500, signal);

  if (!res || !res.ok) return null;

  try {
    const data = await res.json();
    if (data.query && data.query.pages) {
      const pages = (Object.values(data.query.pages) as any[]).sort((a, b) => (a.index || 99) - (b.index || 99));

      for (const p of pages) {
        const img = p.thumbnail?.source || p.original?.source;
        if (img && typeof img === 'string') {
          const title = p.title || '';
          const extract = p.extract || '';
          const caption = extract.slice(0, 150) || title;

          if (isImageStrictlyRelevant(title, caption, img, extract, anchors)) {
            return {
              imageUrl: img,
              sourceUrl: p.fullurl || `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title)}`,
              title,
              caption,
              sourceName: `Wikipedia (${lang.toUpperCase()})`,
            };
          }
        }
      }
    }
  } catch {
    // Silencioso
  }
  return null;
}

/**
 * Consulta Wikimedia Commons agrupando términos y ordenando por relevancia
 */
async function queryWikimediaCommonsApi(
  term: string,
  anchors: ImageFocus,
  signal?: AbortSignal
): Promise<WebImageResult | null> {
  const cleanTerm = term.replace(/"/g, '').trim();
  const searchQuery = `"${cleanTerm}" (diagram OR esquema OR structure OR pathway OR mechanism)`;

  const url = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
    searchQuery
  )}&gsrlimit=3&prop=pageimages|info&inprop=url&piprop=original|thumbnail&pithumbsize=800&format=json&origin=*`;

  const res = await fetchWithTimeout(url, {
    'User-Agent': 'ContrarelojStudy/1.0',
  }, 2500, signal);

  if (!res || !res.ok) return null;

  try {
    const data = await res.json();
    if (data.query && data.query.pages) {
      const pages = (Object.values(data.query.pages) as any[]).sort((a, b) => (a.index || 99) - (b.index || 99));

      for (const p of pages) {
        const img = p.thumbnail?.source || p.original?.source;
        if (img && typeof img === 'string') {
          const title = p.title || '';
          if (isImageStrictlyRelevant(title, title, img, '', anchors)) {
            return {
              imageUrl: img,
              sourceUrl: p.fullurl || `https://commons.wikimedia.org/wiki/${encodeURIComponent(title)}`,
              title,
              caption: title.replace(/^File:/i, '').replace(/\.[a-z0-9]+$/i, '').replace(/_/g, ' '),
              sourceName: 'Wikimedia Commons',
            };
          }
        }
      }
    }
  } catch {
    // Silencioso
  }
  return null;
}

/**
 * Priorizar el material del kit antes de consultar las fuentes externas.
 */
export async function searchIllustrationForQuestion(
  queryOrContext: string | IllustrationSearchContext,
  fallbackTopic?: string | IllustrationSearchContext,
  kitAssets?: DocumentAsset[],
  signal?: AbortSignal
): Promise<WebImageResult | null> {
  if (signal?.aborted) return null;
  const ctx: IllustrationSearchContext =
    typeof queryOrContext === 'object' && queryOrContext !== null
      ? queryOrContext
      : typeof fallbackTopic === 'object' && fallbackTopic !== null
      ? { ...fallbackTopic, query: String(queryOrContext) }
      : {
          query: String(queryOrContext || ''),
          topic: typeof fallbackTopic === 'string' ? fallbackTopic : undefined,
          kitAssets,
        };

  const anchors = focusFor(ctx);
  if (!anchors) return null;

  // Las imágenes locales nunca entran en la caché web ni se reutilizan entre kits.
  const available = ctx.kitAssets || kitAssets || [];
  const matches = available.filter(asset=>{
    if (asset.type!=='image' || asset.isDecorative) return false;
    if (ctx.assetIds && !ctx.assetIds.includes(asset.id)) return false;
    if (ctx.page && asset.pageOrSlide && asset.pageOrSlide!==ctx.page) return false;
    if (ctx.materialIndex != null && asset.materialIndex !== ctx.materialIndex) return false;
    const caption=(asset.caption || '').replace(/^\[[^\]]+\]\s*/,'');
    return isImageStrictlyRelevant(caption,'',asset.dataUrl || '',asset.contextNearby || '',anchors);
  });
  for(const asset of matches.slice(0,2)){
    const url=asset.dataUrl || (await getAssetById(asset.id).catch(()=>null))?.dataUrl;
    if (signal?.aborted) return null;
    if (url && safeImageSrc(url)) return {
      imageUrl:url, sourceUrl:'', title:asset.caption, caption:asset.caption,
      sourceName:asset.pageOrSlide ? 'Material del kit · pág. '+asset.pageOrSlide : 'Material del kit',
    };
  }

  if (ctx.savedImage?.url && isImageStrictlyRelevant(ctx.savedImage.caption,'',ctx.savedImage.url,'',anchors)) {
    return { imageUrl:ctx.savedImage.url, sourceUrl:'', caption:ctx.savedImage.caption, sourceName:'Ilustración guardada' };
  }
  const cacheKey=JSON.stringify([anchors.required,anchors.context,ctx.topicDiscipline]);
  const cached=getCachedResult(cacheKey);
  if (cached!==undefined) return cached;

  const term = anchors.query;
  const summaries = await Promise.all([
    queryWikipediaSummaryApi('es',term,anchors,signal),
    queryWikipediaSummaryApi('en',term,anchors,signal),
  ]);
  if (signal?.aborted) return null;
  const summary=summaries.find(r=>r?.imageUrl);
  if(summary){
    setCachedResult(cacheKey,summary);
    return summary;
  }
  const results = await Promise.all([
    queryWikipediaSearchApi('es',term,anchors,signal),
    queryWikimediaCommonsApi(term,anchors,signal),
  ]);
  if (signal?.aborted) return null;
  const result=results.find(r=>r?.imageUrl) || null;
  setCachedResult(cacheKey,result);
  return result;
}
