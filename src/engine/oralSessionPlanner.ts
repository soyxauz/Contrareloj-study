import type { DocumentSection } from '../services/aiService';

export interface OralSectionTargetResult {
  section: DocumentSection | null;
  sectionIdx: number;
  jumpedByUser: boolean;
  rotatedAutomatically: boolean;
}

interface PreferenceRule {
  group: string;
  label: string;
  pattern: RegExp;
}

const PREFERENCE_RULES: PreferenceRule[] = [
  {
    group: 'depth',
    label: 'Explicaciones amplias, detalladas y claras (5 a 8 frases bien estructuradas sin cortar ideas)',
    pattern: /(?:expl[ií]ca(?:me)?\s+(?:m[aá]s\s+)?(?:a\s+fondo|en\s+detalle|mejor|bien|ampliamente)|m[aá]s\s+(?:extenso|extensa|detallado|detallada|profundo|profunda|amplio|amplia|largo|larga)|habla\s+m[aá]s|profundiza(?:r)?|no\s+seas\s+(?:tan\s+)?breve|sin\s+resumir\s+tanto)/i,
  },
  {
    group: 'depth',
    label: 'Respuestas breves, directas y al grano (2 a 3 frases concisas)',
    pattern: /(?:s[eé]\s+m[aá]s\s+breve|m[aá]s\s+(?:breve|corto|corta|conciso|concisa|resumido|r[aá]pido)|ve\s+al\s+grano|en\s+pocas\s+palabras|menos\s+largo|no\s+te\s+extiendas)/i,
  },
  {
    group: 'examples',
    label: 'Incluir siempre ejemplos concretos o analogías cotidianas para aclarar cada concepto',
    pattern: /(?:dame\s+(?:un\s+)?ejemplos?|con\s+ejemplos?|pon(?:me)?\s+(?:un\s+)?ejemplo|analog[ií]as?|como\s+si\s+tuviera|expl[ií]calo\s+sencillo|en\s+palabras\s+simples|con\s+t[eé]rminos\s+sencillos)/i,
  },
  {
    group: 'cases',
    label: 'Enfocar preguntas y explicaciones mediante casos prácticos o escenarios clínicos aplicados',
    pattern: /(?:casos?\s+cl[ií]nicos?|casos?\s+pr[aá]cticos?|con\s+casos|supuestos?\s+de\s+hecho|escenarios?\s+reales?|simula(?:ci[oó]n)?\s+(?:de\s+)?casos?)/i,
  },
  {
    group: 'difficulty',
    label: 'Elevar la exigencia al máximo (preguntas complejas, matices finos y discriminación difícil)',
    pattern: /(?:hazlo\s+m[aá]s\s+dif[ií]cil|sube\s+(?:el\s+)?nivel|m[aá]s\s+(?:dif[ií]cil|exigente|complejo|avanzado|duro|riguroso)|preguntas?\s+(?:m[aá]s\s+)?dif[ií]ciles|nivel\s+(?:examen|avanzado))/i,
  },
  {
    group: 'difficulty',
    label: 'Mantener nivel accesible y guiado, consolidando bases antes de avanzar a detalles complejos',
    pattern: /(?:hazlo\s+m[aá]s\s+f[aá]cil|baja\s+(?:el\s+)?nivel|m[aá]s\s+(?:f[aá]cil|sencillo|b[aá]sico)|desde\s+cero|empecemos\s+por\s+lo\s+b[aá]sico)/i,
  },
  {
    group: 'exact_data',
    label: 'Preguntar y reforzar cifras exactas, umbrales, dosis, criterios clasificatorios y datos puntuales',
    pattern: /(?:cifras?\s+exactas?|datos?\s+(?:exactos|puntuales)|valores?\s+normales|criterios?\s+(?:diagn[oó]sticos|exactos)|dosis|clasificaci[oó]n|porcentajes?|fechas?|art[ií]culos?)/i,
  },
  {
    group: 'comparisons',
    label: 'Resaltar comparaciones, contrastes y diferencias clave entre conceptos cercanos',
    pattern: /(?:compara(?:ci[oó]n|ciones)?|diferencias?\s+entre|contrasta|diagn[oó]stico\s+diferencial|distingue\s+entre)/i,
  },
  {
    group: 'step_by_step',
    label: 'Explicar mecanismos y secuencias paso a paso en orden lógico',
    pattern: /(?:paso\s+a\s+paso|por\s+pasos|en\s+orden|paso\s+por\s+paso)/i,
  },
  {
    group: 'debate',
    label: 'Estilo socrático de debate: cuestionar argumentos y pedir justificación razonada',
    pattern: /(?:cuesti[oó]name|r[eé]tame|debate\s+conmigo|desaf[ií]ame|hazme\s+pensar)/i,
  },
];

const RESET_PREFS_PATTERN = /(?:restablece(?:r)?\s+(?:el\s+)?estilo|olvida\s+(?:mis\s+)?preferencias|vuelve\s+al\s+estilo\s+normal)/i;

/**
 * Extrae y actualiza preferencias conversacionales persistentes expresadas por el estudiante,
 * reemplazando directivas contradictorias del mismo grupo (ej. extenso vs breve, difícil vs fácil).
 */
export function extractSessionPreferences(userText: string, currentPrefs: string[] = []): string[] {
  const clean = (userText || '').trim();
  if (!clean) return [...currentPrefs];

  if (RESET_PREFS_PATTERN.test(clean)) {
    return [];
  }

  let updated = [...currentPrefs];

  for (const rule of PREFERENCE_RULES) {
    if (rule.pattern.test(clean)) {
      const sameGroupLabels = PREFERENCE_RULES.filter(r => r.group === rule.group).map(r => r.label);
      updated = updated.filter(p => !sameGroupLabels.includes(p));
      updated.push(rule.label);
    }
  }

  return Array.from(new Set(updated)).slice(-6);
}

function normalizeForMatch(text: string): string {
  return (text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Resuelve la sección activa del documento para Lección Oral / Conversatorio:
 * - Detecta saltos explícitos por número de sección, ubicación (inicio/mitad/final) o tema coincidente.
 * - Rota automáticamente por secciones aún no cubiertas cada ~2 turnos o al pedir cambio de tema.
 */
export function resolveOralTargetSection(
  sections: DocumentSection[],
  userText: string,
  currentIndex: number,
  coveredIndices: number[],
  turnsOnCurrentSection: number,
  isExplicitTopicChange: boolean
): OralSectionTargetResult {
  if (!sections || sections.length === 0) {
    return { section: null, sectionIdx: 0, jumpedByUser: false, rotatedAutomatically: false };
  }

  const safeCurrentIdx = Math.max(0, Math.min(sections.length - 1, currentIndex));
  const normUser = normalizeForMatch(userText);

  // 1. Salto explícito por número de sección ("sección 3", "parte 4", "capítulo 2")
  const explicitNumberMatch = normUser.match(/(?:seccion|parte|capitulo|bloque|modulo)\s+(\d+)/i);
  if (explicitNumberMatch) {
    const requestedIdx = Math.max(0, Math.min(sections.length - 1, parseInt(explicitNumberMatch[1], 10) - 1));
    return {
      section: sections[requestedIdx],
      sectionIdx: requestedIdx,
      jumpedByUser: true,
      rotatedAutomatically: false,
    };
  }

  // 2. Salto explícito por posición relativa ("inicio", "mitad", "final / última parte")
  const wantsNavigation = /(?:pasemos|vamos|ve\s+a|cambia|salt|hablemos|empecemos|ir\s+al|revisemos|explica)/.test(normUser);
  if (wantsNavigation) {
    if (/\b(ultima|ultimo|final|cierre|conclusiones)\b/.test(normUser)) {
      const targetIdx = sections.length - 1;
      return { section: sections[targetIdx], sectionIdx: targetIdx, jumpedByUser: true, rotatedAutomatically: false };
    }
    if (/\b(mitad|medio|desarrollo|centro)\b/.test(normUser)) {
      const targetIdx = Math.floor(sections.length / 2);
      return { section: sections[targetIdx], sectionIdx: targetIdx, jumpedByUser: true, rotatedAutomatically: false };
    }
    if (/\b(inicio|principio|primera|introduccion)\b/.test(normUser)) {
      return { section: sections[0], sectionIdx: 0, jumpedByUser: true, rotatedAutomatically: false };
    }
  }

  // 3. Salto por coincidencia léxica fuerte contra títulos y palabras clave de alguna sección
  const userTokens = normUser.split(' ').filter(w => w.length >= 4);
  if (userTokens.length > 0) {
    let bestIdx = -1;
    let bestScore = 0;

    sections.forEach((sec, idx) => {
      const titleNorm = normalizeForMatch(sec.title);
      const kwNorms = sec.keywords.map(k => normalizeForMatch(k));
      let score = 0;

      for (const tok of userTokens) {
        if (titleNorm.includes(tok)) score += 3;
        if (kwNorms.some(k => k === tok || (k.length >= 4 && (k.includes(tok) || tok.includes(k))))) {
          score += 2;
        }
      }

      if (score > bestScore) {
        bestScore = score;
        bestIdx = idx;
      }
    });

    if (bestIdx >= 0 && bestScore >= 3 && bestIdx !== safeCurrentIdx) {
      return {
        section: sections[bestIdx],
        sectionIdx: bestIdx,
        jumpedByUser: true,
        rotatedAutomatically: false,
      };
    }
  }

  // 4. Rotación automática cada 2 turnos en la misma sección o tras pedir cambio de tema
  if (isExplicitTopicChange || turnsOnCurrentSection >= 2) {
    const coveredSet = new Set(coveredIndices);
    for (let offset = 1; offset <= sections.length; offset++) {
      const candidateIdx = (safeCurrentIdx + offset) % sections.length;
      if (!coveredSet.has(candidateIdx)) {
        return {
          section: sections[candidateIdx],
          sectionIdx: candidateIdx,
          jumpedByUser: false,
          rotatedAutomatically: true,
        };
      }
    }
    const nextIdx = (safeCurrentIdx + 1) % sections.length;
    return {
      section: sections[nextIdx],
      sectionIdx: nextIdx,
      jumpedByUser: false,
      rotatedAutomatically: true,
    };
  }

  return {
    section: sections[safeCurrentIdx],
    sectionIdx: safeCurrentIdx,
    jumpedByUser: false,
    rotatedAutomatically: false,
  };
}

/**
 * Divide el texto del tutor oral en bloques de voz óptimos para streaming inmediato:
 * - Mantiene la primera frase aislada (chunk 0) para comenzar a hablar en <1 segundo.
 * - Conserva TODA la explicación completa (sin recortar a 6 chunks), agrupando el resto en fragmentos manejables (~260 chars).
 */
export function splitForSpeechAdaptive(text: string): string[] {
  const clean = (text || '')
    .replace(/[*_#`~>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return [];

  const rawSentences = clean
    .split(/(?<=[.!?])\s+/)
    .map(s => s.trim())
    .filter(s => s.length > 0);

  if (rawSentences.length === 0) return [];

  // Si una única oración supera 300 chars sin signos .!?, dividir suavemente por comas o punto y coma
  const expandedSentences: string[] = [];
  for (const s of rawSentences) {
    if (s.length <= 300) {
      expandedSentences.push(s);
    } else {
      const subParts = s.split(/(?<=[,;:])\s+/).filter(Boolean);
      let acc = '';
      for (const part of subParts) {
        if ((acc + ' ' + part).trim().length > 260 && acc) {
          expandedSentences.push(acc.trim());
          acc = part;
        } else {
          acc = (acc + ' ' + part).trim();
        }
      }
      if (acc) expandedSentences.push(acc.trim());
    }
  }

  if (expandedSentences.length <= 1) return expandedSentences;

  const firstSentence = expandedSentences[0];
  const restSentences = expandedSentences.slice(1);
  const restChunks: string[] = [];
  let current = '';

  for (const s of restSentences) {
    if ((current + ' ' + s).trim().length > 260 && current) {
      restChunks.push(current.trim());
      current = s;
    } else {
      current = (current + ' ' + s).trim();
    }
  }
  if (current) restChunks.push(current.trim());

  return [firstSentence, ...restChunks];
}
