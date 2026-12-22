import type { PodcastDuration, PodcastEpisode, PodcastFormat } from '../types';
import { PODCAST_SPOKEN_SCRIPT_RULES } from './podcastTextSanitizer';

export interface PodcastLengthPlan {
  durationMode: PodcastDuration;
  minMinutes: number;
  targetMinutes: number;
  maxMinutes: number;
  minWords: number;
  targetWords: number;
  maxWords: number;
  actsCount: number;
  turnsPerActRange: [number, number];
  wordsPerTurnRange: [number, number];
  maxTokensPerAct: number;
  defaultDurationLabel: string;
  explicitMinutesRequested: number | null;
  explicitRangeLabel: string | null;
}

export interface PodcastPromptBuildContext {
  title: string;
  category: string;
  fullMaterial: string;
  selectedFormat: PodcastFormat;
  plan: PodcastLengthPlan;
  customOrientation: string;
  translationDirective: string;
  previousPodcast?: PodcastEpisode;
  openingStyle: string;
}

export interface DialogueTurnDraft {
  speaker: string;
  text: string;
}

export interface ParsedDurationRequest {
  minMinutes: number;
  targetMinutes: number;
  maxMinutes: number;
  label: string;
}

/** Tasa efectiva calibrada para voces Azure Neural en español a 1.0x (~155–160 palabras/min con pausas naturales). */
export const EFFECTIVE_SPANISH_TTS_WPM = 155;

const normalizeSpeakerKey = (name?: string): string =>
  (name || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();

export function getNextPodcastSpeaker(lastSpeaker?: string): 'Sofía' | 'Mateo' {
  return normalizeSpeakerKey(lastSpeaker).startsWith('sof') ? 'Mateo' : 'Sofía';
}

/**
 * Fórmula ÚNICA y calibrada de duración real hablada para voces Azure Edge Neural en español.
 * Usada de forma idéntica en el planificador, el generador IA y el reproductor PodcastView.
 */
export function estimateTurnDurationSecs(text: string): number {
  const trimmed = (text || '').trim();
  if (!trimmed) return 0;
  const words = trimmed.split(/\s+/).filter(Boolean).length;
  if (words === 0) return 0;
  const pauseCount = (trimmed.match(/[,.;:!?—–]/g) || []).length;
  return Math.max(1.8, Number((words * 0.375 + pauseCount * 0.18 + 0.18).toFixed(2)));
}

export function computeDialogueDurationSecs(dialogue: Array<{ text: string }>): number {
  let total = 0;
  for (const item of dialogue) {
    total += estimateTurnDurationSecs(item.text || '');
  }
  return Math.round(total);
}

export function countDialogueWords(dialogue: Array<{ text: string }>): number {
  let words = 0;
  for (const item of dialogue) {
    words += (item.text || '').trim().split(/\s+/).filter(Boolean).length;
  }
  return words;
}

const SPANISH_WORD_MINUTES: Record<string, number> = {
  un: 1,
  uno: 1,
  una: 1,
  dos: 2,
  tres: 3,
  cuatro: 4,
  cinco: 5,
  seis: 6,
  siete: 7,
  ocho: 8,
  nueve: 9,
  diez: 10,
  doce: 12,
  quince: 15,
  veinte: 20,
  veinticinco: 25,
  treinta: 30,
  cuarenta: 40,
};

/**
 * Extrae una duración o rango explícito (en minutos) si el usuario lo escribió en el cuadro de orientación.
 * Soporta decimales ("2.5 min", "1,5 minutos"), guiones largos ("10–15 min"), segundos ("90 segundos")
 * y números escritos en español ("ocho minutos", "media hora").
 */
export function parseRequestedMinutesFromOrientation(orientation: string): ParsedDurationRequest | null {
  const clean = (orientation || '').trim();
  if (!clean) return null;

  // Rango explícito: "10–15 min", "4 a 6 minutos", "1.5-2.5 min"
  const rangeMatch = clean.match(
    /\b(\d{1,2}(?:[.,]\d)?)\s*(?:a|[-–—]|y|hasta)\s*(\d{1,2}(?:[.,]\d)?)\s*(?:min(?:uto)?s?)\b/i
  );
  if (rangeMatch) {
    const a = Number(rangeMatch[1].replace(',', '.'));
    const b = Number(rangeMatch[2].replace(',', '.'));
    if (Number.isFinite(a) && Number.isFinite(b) && b >= a && a >= 0.5 && b <= 60) {
      const minM = Math.max(0.5, Math.min(40, a));
      const maxM = Math.max(minM, Math.min(43, b));
      const targetM = Number(((minM + maxM) / 2).toFixed(2));
      return { minMinutes: minM, targetMinutes: targetM, maxMinutes: maxM, label: `${minM}-${maxM} min` };
    }
  }

  // Segundos explícitos: "90 segundos", "60 seg"
  const secondsMatch = clean.match(/\b(\d{2,4})\s*(?:seg(?:undo)?s?)\b/i);
  if (secondsMatch) {
    const secs = Number(secondsMatch[1]);
    if (Number.isFinite(secs) && secs >= 30 && secs <= 3600) {
      const mins = Number((secs / 60).toFixed(2));
      const minM = Math.max(0.5, Number((mins * 0.82).toFixed(2)));
      const maxM = Number((mins * 1.12).toFixed(2));
      return { minMinutes: minM, targetMinutes: mins, maxMinutes: maxM, label: `${secs} s` };
    }
  }

  // Minutos explícitos (incluye decimales): "2.5 min", "1,5 minutos", "8 min"
  const singleMatch = clean.match(/\b(\d{1,2}(?:[.,]\d)?)\s*(?:min(?:uto)?s?)\b/i);
  if (singleMatch) {
    const mins = Number(singleMatch[1].replace(',', '.'));
    if (Number.isFinite(mins) && mins >= 0.5 && mins <= 60) {
      const clamped = Math.min(43, mins);
      const minM = Math.max(0.5, Number((clamped * 0.84).toFixed(2)));
      const maxM = Math.min(45, Number((clamped * 1.12).toFixed(2)));
      return { minMinutes: minM, targetMinutes: clamped, maxMinutes: maxM, label: `${clamped} min` };
    }
  }

  if (/\bmedia\s+hora\b/i.test(clean)) return { minMinutes: 27, targetMinutes: 30, maxMinutes: 32, label: '30 min' };
  if (/\bcuarto\s+de\s+hora\b/i.test(clean)) return { minMinutes: 13.5, targetMinutes: 15, maxMinutes: 16.5, label: '15 min' };
  if (/\buna?\s+hora\b/i.test(clean)) return { minMinutes: 38, targetMinutes: 42, maxMinutes: 45, label: '42 min' };

  const wordMatch = clean.match(/\b(un|uno|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|doce|quince|veinte|veinticinco|treinta|cuarenta)\s+minutos?\b/i);
  if (wordMatch) {
    const mins = SPANISH_WORD_MINUTES[wordMatch[1].toLowerCase()];
    if (mins) {
      const minM = Math.max(0.75, Number((mins * 0.84).toFixed(2)));
      const maxM = Math.min(45, Number((mins * 1.12).toFixed(2)));
      return { minMinutes: minM, targetMinutes: mins, maxMinutes: maxM, label: `${mins} min` };
    }
  }

  return null;
}

/**
 * Construye un plan de extensión matemáticamente consistente con `[minMinutes, maxMinutes]`
 * usando la tasa real calibrada (`EFFECTIVE_SPANISH_TTS_WPM = 155`).
 */
export function computePodcastLengthPlan(
  selectedDuration: PodcastDuration,
  customOrientation: string,
  materialLength: number,
  selectedFormat: PodcastFormat
): PodcastLengthPlan {
  const cleanOrientation = (customOrientation || '').trim();
  const explicitReq = parseRequestedMinutesFromOrientation(cleanOrientation);
  const asksExhaustive =
    selectedFormat === 'detailed' ||
    /(todo|literalmente|detallado|exhaustivo|a fondo|completo|profundo|minucioso|cada punto|sin resumir|extenso|largo|amplio)/i.test(
      cleanOrientation
    );
  const asksShort =
    /(muy corto|super corto|súper corto|ultracorto|express|relámpago|relampago|en\s*1\s*min|en\s*2\s*min)/i.test(
      cleanOrientation
    );

  const buildDynamicPlanFromRange = (
    mode: PodcastDuration,
    minMinutes: number,
    targetMinutes: number,
    maxMinutes: number,
    explicitMinutesRequested: number | null,
    explicitRangeLabel: string | null,
    overrideActsCount?: number,
    overrideTurnsRange?: [number, number],
    overrideWordsRange?: [number, number],
    overrideMaxTokens?: number
  ): PodcastLengthPlan => {
    const minWords = Math.max(90, Math.round(minMinutes * EFFECTIVE_SPANISH_TTS_WPM));
    const targetWords = Math.max(minWords + 20, Math.round(targetMinutes * EFFECTIVE_SPANISH_TTS_WPM));
    const maxWords = Math.max(targetWords + 20, Math.round(maxMinutes * EFFECTIVE_SPANISH_TTS_WPM));
    const actsCount = overrideActsCount !== undefined
      ? overrideActsCount
      : targetWords <= 1100
      ? 1
      : Math.min(4, Math.max(2, Math.ceil(targetWords / 1050)));
    const wordsPerAct = Math.round(targetWords / actsCount);

    const avgWordsPerTurn = mode === 'short' ? 30 : mode === 'normal' ? 46 : 68;
    const midTurns = Math.max(5, Math.min(18, Math.round(wordsPerAct / avgWordsPerTurn)));
    const turnsPerActRange: [number, number] = overrideTurnsRange || [
      Math.max(4, midTurns - 2),
      Math.min(20, midTurns + 2),
    ];
    const minTurnW = overrideWordsRange
      ? overrideWordsRange[0]
      : Math.max(18, Math.round((minWords / actsCount) / turnsPerActRange[1]));
    const maxTurnW = overrideWordsRange
      ? overrideWordsRange[1]
      : Math.min(105, Math.max(minTurnW + 14, Math.round((maxWords / actsCount) / turnsPerActRange[0])));
    // Presupuesto generoso para modelos con razonamiento (ej. gpt-oss-120b con reasoning_effort='low') + JSON
    const maxTokensPerAct = overrideMaxTokens !== undefined
      ? overrideMaxTokens
      : Math.min(4096, Math.max(1600, Math.round(wordsPerAct * 3.0 + 700)));

    const wholeMins = Math.floor(targetMinutes);
    const remSecs = Math.round((targetMinutes - wholeMins) * 60);
    const defaultDurationLabel = `${wholeMins}:${remSecs < 10 ? '0' : ''}${remSecs} min`;

    return {
      durationMode: mode,
      minMinutes,
      targetMinutes,
      maxMinutes,
      minWords,
      targetWords,
      maxWords,
      actsCount,
      turnsPerActRange,
      wordsPerTurnRange: [minTurnW, maxTurnW],
      maxTokensPerAct,
      defaultDurationLabel,
      explicitMinutesRequested,
      explicitRangeLabel,
    };
  };

  if (explicitReq !== null) {
    const mode: PodcastDuration =
      explicitReq.targetMinutes <= 3 ? 'short' : explicitReq.targetMinutes <= 7.5 ? 'normal' : 'long';
    return buildDynamicPlanFromRange(
      mode,
      explicitReq.minMinutes,
      explicitReq.targetMinutes,
      explicitReq.maxMinutes,
      explicitReq.targetMinutes,
      explicitReq.label
    );
  }

  if (selectedDuration === 'short' || (asksShort && selectedDuration !== 'long')) {
    return buildDynamicPlanFromRange('short', 1.0, 1.45, 1.92, null, null, 1, [5, 8], [22, 38], 1600);
  }

  if (selectedDuration === 'long') {
    if (materialLength > 24000 || (materialLength > 14000 && asksExhaustive)) {
      return buildDynamicPlanFromRange('long', 14.0, 19.0, 29.0, null, null, 3, [12, 16], [55, 85], 4096);
    }
    return buildDynamicPlanFromRange('long', 11.0, 14.0, 23.0, null, null, 2, [13, 18], [55, 88], 4096);
  }

  // Normal (4–6 min estricto, objetivo centrado en 4:45 para no chocar con el techo)
  return buildDynamicPlanFromRange('normal', 4.1, 4.75, 5.85, null, null, 1, [13, 16], [34, 56], 3000);
}

/**
 * Recorta determinísticamente cualquier exceso de turnos si el guion supera `plan.maxMinutes * 60`,
 * conservando una despedida breve coherente para respetar estrictamente el intervalo seleccionado.
 */
export function enforcePodcastUpperBound(
  turns: DialogueTurnDraft[],
  plan: PodcastLengthPlan
): DialogueTurnDraft[] {
  if (!Array.isArray(turns) || turns.length <= 2) return turns || [];
  const maxSecs = Math.max(45, Math.round(plan.maxMinutes * 60));
  const currentSecs = computeDialogueDurationSecs(turns);
  if (currentSecs <= maxSecs) return turns;

  const closingTurn = turns[turns.length - 1];
  const closingSecs = estimateTurnDurationSecs(closingTurn.text);
  const budgetWithoutClosing = Math.max(30, maxSecs - Math.min(closingSecs, 18));

  const kept: DialogueTurnDraft[] = [];
  let acc = 0;
  for (let i = 0; i < turns.length - 1; i++) {
    const dur = estimateTurnDurationSecs(turns[i].text);
    if (acc + dur <= budgetWithoutClosing || kept.length < 2) {
      kept.push(turns[i]);
      acc += dur;
    } else {
      break;
    }
  }

  // Si el último turno original es demasiado largo o se excede el tope exacto, recortar sin superar nunca maxSecs
  if (acc + closingSecs <= maxSecs) {
    kept.push(closingTurn);
  } else {
    const closingSentences = closingTurn.text.match(/[^.!?]+[.!?]+/g);
    let shortClosing = closingSentences?.[closingSentences.length - 1]?.trim() ||
      'Con esto cerramos este repaso esencial.';
    if (acc + estimateTurnDurationSecs(shortClosing) > maxSecs) {
      shortClosing = 'Con esto cerramos este repaso.';
    }
    while (kept.length > 2 && acc + estimateTurnDurationSecs(shortClosing) > maxSecs) {
      const removed = kept.pop()!;
      acc -= estimateTurnDurationSecs(removed.text);
    }
    kept.push({ speaker: getNextPodcastSpeaker(kept[kept.length - 1]?.speaker), text: shortClosing });
  }
  return kept;
}

/**
 * Recorta el material del acto asegurando cobertura estratificada (inicio, centro y final)
 * en episodios de un solo acto y cobertura continua sin huecos en episodios multi-acto.
 */
export function sliceMaterialForAct(fullMaterial: string, actIndex: number, actsCount: number): string {
  const clean = (fullMaterial || '').trim();
  if (!clean) return '';
  const maxSliceChars = actsCount >= 4 ? 5600 : actsCount >= 2 ? 7500 : 12000;
  if (clean.length <= maxSliceChars) return clean;

  if (actsCount <= 1) {
    const head = Math.floor(maxSliceChars * 0.4);
    const mid = Math.floor(maxSliceChars * 0.3);
    const tail = maxSliceChars - head - mid;
    const midStart = Math.max(head, Math.floor((clean.length - mid) / 2));
    return [
      clean.slice(0, head).trim(),
      clean.slice(midStart, midStart + mid).trim(),
      clean.slice(clean.length - tail).trim(),
    ].join('\n\n[...]\n\n');
  }

  const chunkSpan = Math.ceil(clean.length / actsCount);
  const overlap = Math.min(500, Math.round(chunkSpan * 0.12));
  const rawStart = Math.max(0, actIndex * chunkSpan - (actIndex > 0 ? overlap : 0));
  const rawEnd = Math.min(clean.length, (actIndex + 1) * chunkSpan + (actIndex < actsCount - 1 ? overlap : 0));
  const section = clean.slice(rawStart, rawEnd);
  if (section.length <= maxSliceChars) return section;

  const partA = Math.floor(maxSliceChars * 0.52);
  const partB = maxSliceChars - partA;
  return `${section.slice(0, partA).trim()}\n\n[...]\n\n${section.slice(section.length - partB).trim()}`;
}

function buildFormatDirective(selectedFormat: PodcastFormat, durationMode: PodcastDuration): string {
  const depthHint =
    durationMode === 'long'
      ? 'Desarrollo profundo multi-acto con ejemplos aplicados, analogías claras, mecanismos paso a paso y conexión de subtemas.'
      : durationMode === 'short'
      ? 'Síntesis condensada, ágil y directa al núcleo.'
      : 'Conversación pedagógica equilibrada con ejemplos concretos.';

  switch (selectedFormat) {
    case 'brief':
      return `FORMATO: BREVE (SÍNTESIS DIRECTA) — ${depthHint}
- Foco: Definiciones fundamentales, ideas nucleares y conclusiones prácticas sin relleno.`;
    case 'critique':
      return `FORMATO: CRÍTICA Y EVALUACIÓN EXPERTA — ${depthHint}
- Foco: Puntos fuertes del material, trampas conceptuales habituales en exámenes, sesgos y dominio práctico.`;
    case 'debate':
      return `FORMATO: DEBATE REFLEXIVO — ${depthHint}
- Foco: Sofía y Mateo contrastan enfoques (teoría vs práctica, ventajas vs limitaciones), se cuestionan con rigor cordial y sintetizan conclusiones.`;
    case 'detailed':
    default:
      return `FORMATO: INFORMACIÓN DETALLADA — ${depthHint}
- Cobertura: Desglosa mecanismos, causas, consecuencias, fórmulas y relaciones del material con rigor pedagógico en español hablado natural.`;
  }
}

function buildOrientationBlock(customOrientation: string): string {
  if (!customOrientation) return '';
  return `MANDATO PRIORITARIO DEL USUARIO (OBLIGATORIO):
"""
${customOrientation}
"""
Obedece literalmente el tono, enfoque temático, ejemplos o exclusiones solicitadas.`;
}

function buildPreviousEpisodeDirective(previousPodcast?: PodcastEpisode): string {
  if (!previousPodcast) return '';
  const prevTitle = previousPodcast.title || '';
  const prevFirstSpeaker = previousPodcast.dialogue?.[0]?.speaker || 'Sofía';
  const nextOpener = getNextPodcastSpeaker(prevFirstSpeaker);
  const prevFirstLine = previousPodcast.dialogue?.[0]?.text || '';

  return `NO REPETICIÓN RESPECTO AL EPISODIO PREVIO ("${prevTitle}"):
- Antes comenzó ${prevFirstSpeaker} diciendo: "${prevFirstLine.slice(0, 140)}".
- Empieza ahora con ${nextOpener} usando una apertura, ejemplo y secuencia diferentes.`;
}

export function buildPodcastActPrompts(
  ctx: PodcastPromptBuildContext,
  actIndex: number,
  priorTurns: DialogueTurnDraft[],
  budgetOverride?: { remainingWords?: number; remainingActs?: number }
): { systemPrompt: string; userPrompt: string } {
  const { title, category, fullMaterial, selectedFormat, plan, customOrientation, translationDirective, previousPodcast, openingStyle } = ctx;
  const actsCount = plan.actsCount;
  const isFirstAct = actIndex === 0;
  const isFinalAct = actIndex === actsCount - 1;
  const remainingActs = budgetOverride?.remainingActs ?? Math.max(1, actsCount - actIndex);
  const defaultActWords = Math.round(plan.targetWords / actsCount);
  const targetActWords = budgetOverride?.remainingWords
    ? Math.max(120, Math.round(budgetOverride.remainingWords / remainingActs))
    : defaultActWords;

  const [minTurns, maxTurns] = plan.turnsPerActRange;
  const [minTurnWords, maxTurnWords] = plan.wordsPerTurnRange;

  const lastTurn = priorTurns[priorTurns.length - 1];
  const prevFirst = previousPodcast?.dialogue?.[0]?.speaker;
  const firstSpeaker: 'Sofía' | 'Mateo' = isFirstAct
    ? (prevFirst ? getNextPodcastSpeaker(prevFirst) : 'Sofía')
    : getNextPodcastSpeaker(lastTurn?.speaker);

  const recentTranscript = priorTurns
    .slice(-4)
    .map((t) => `${t.speaker}: "${t.text}"`)
    .join('\n');

  const formatDirective = buildFormatDirective(selectedFormat, plan.durationMode);
  const orientationBlock = buildOrientationBlock(customOrientation);
  const prevDirective = isFirstAct ? buildPreviousEpisodeDirective(previousPodcast) : '';

  const actMission =
    actsCount === 1
      ? plan.durationMode === 'short'
        ? `MISIÓN DEL EPISODIO COMPLETO (CORTO — MÁXIMO 2 MINUTOS):
- Duración real ESTRICTA: entre ${plan.minMinutes} y ${plan.maxMinutes} minutos (objetivo ${plan.targetWords} palabras, PROHIBIDO superar ${plan.maxWords} palabras).
- Genera entre ${minTurns} y ${maxTurns} turnos breves y ágiles (${minTurnWords}–${maxTurnWords} palabras por turno).
- Apertura sugerida: ${openingStyle}
- Cierra con una frase breve y directa.`
        : `MISIÓN DEL EPISODIO COMPLETO (NORMAL — 4 A 6 MINUTOS):
- Duración real ESTRICTA: entre ${plan.minMinutes} y ${plan.maxMinutes} minutos (mínimo ${plan.minWords} palabras, objetivo ${plan.targetWords} palabras, MÁXIMO ${plan.maxWords} palabras).
- Genera entre ${minTurns} y ${maxTurns} turnos equilibrados (${minTurnWords}–${maxTurnWords} palabras en promedio, variando réplicas cortas y explicaciones medias).
- Apertura sugerida: ${openingStyle}
- Cierra con una síntesis breve y memorable.`
      : isFirstAct
      ? `MISIÓN DEL ACTO 1 DE ${actsCount} (APERTURA EXTENSA — OBJETIVO TOTAL ${plan.targetMinutes} MIN):
- Genera entre ${minTurns} y ${maxTurns} intervenciones ricas y detalladas (~${targetActWords} palabras en este acto, promedio ${minTurnWords}–${maxTurnWords} palabras por turno).
- Apertura sugerida: ${openingStyle}
- PROHIBIDO despedirse o cerrar el episodio en este acto: termina abriendo un puente natural hacia el siguiente bloque temático.`
      : isFinalAct
      ? `MISIÓN DEL ACTO ${actIndex + 1} DE ${actsCount} (CIERRE EXTENSO — OBJETIVO RESTANTE ~${targetActWords} PALABRAS):
- Continúa directamente hablando ${firstSpeaker}, SIN volver a saludar ni repetir lo ya explicado.
- Genera ~${targetActWords} palabras (${minTurns}–${maxTurns} intervenciones profundas) cubriendo los últimos conceptos, errores frecuentes y una despedida breve y natural.`
      : `MISIÓN DEL ACTO ${actIndex + 1} DE ${actsCount} (DESARROLLO PROFUNDO — OBJETIVO ~${targetActWords} PALABRAS):
- Continúa directamente hablando ${firstSpeaker}, SIN saludar ni resumir el inicio.
- Genera entre ${minTurns} y ${maxTurns} intervenciones extensas (~${targetActWords} palabras) profundizando los conceptos de esta sección.
- PROHIBIDO despedirse aquí: deja el hilo abierto al Acto ${actIndex + 2}.`;

  const actMaterial = sliceMaterialForAct(fullMaterial, actIndex, actsCount);

  const systemPrompt = `Eres el guionista principal del podcast educativo ContraReloj Review.
Locutores con roles complementarios:
- Sofía: conduce el ritmo, hace preguntas inteligentes y traduce ideas complejas en ejemplos claros.
- Mateo: aporta rigor técnico, precisa mecanismos, cifras y contrasta matices o trampas de examen.

FIDELIDAD Y NATURALIDAD:
- Basa todos los hechos, cifras, definiciones y mecanismos ESTRICTAMENTE en el material proporcionado; no inventes datos ajenos.
- PROHIBIDO incluir metadatos administrativos (portadas, docentes, créditos, códigos de asignatura, bibliografía, números de diapositiva/página).
- PROHIBIDO usar muletillas artificiales ("¡Qué excelente pregunta!", "¡Totalmente de acuerdo!", "¡Exacto, Sofía!", "Es fascinante...").
- Mantén un ritmo conversacional humano: combina réplicas breves con explicaciones profundas.

${orientationBlock ? orientationBlock + '\n\n' : ''}${actMission}

${formatDirective}

${prevDirective ? prevDirective + '\n\n' : ''}${translationDirective}

${PODCAST_SPOKEN_SCRIPT_RULES}

RESPONDE ÚNICAMENTE con JSON válido:
{
  "podcast": {
    "title": "Repaso: ${title}",
    "duration": "${plan.defaultDurationLabel}",
    "dialogue": [
      { "speaker": "${firstSpeaker}", "text": "..." }
    ]
  }
}`;

  const continuationContext = !isFirstAct && recentTranscript
    ? `\nÚLTIMAS INTERVENCIONES (continúa desde aquí con ${firstSpeaker}):\n${recentTranscript}\n`
    : '';

  const userPrompt = `Tema: "${title}" (${category}) | Rango estricto: ${plan.minMinutes}–${plan.maxMinutes} min (${plan.minWords}–${plan.maxWords} palabras totales) | Parte ${actIndex + 1}/${actsCount}.${continuationContext}
MATERIAL DE ESTUDIO (${actMaterial.length} caracteres):
${actMaterial}

Redacta la parte ${actIndex + 1}/${actsCount} en JSON apuntando a ~${targetActWords} palabras:`;

  return { systemPrompt, userPrompt };
}

export function buildDeficitContinuationPrompts(
  ctx: PodcastPromptBuildContext,
  currentDialogue: DialogueTurnDraft[],
  currentWords: number,
  currentSecs: number,
  continuationIndex: number
): { systemPrompt: string; userPrompt: string } {
  const { title, category, fullMaterial, selectedFormat, plan, customOrientation, translationDirective } = ctx;
  const maxAddableWords = Math.max(60, plan.maxWords - currentWords);
  const desiredDeficit = Math.max(60, plan.targetWords - currentWords);
  const remainingWords = Math.min(maxAddableWords, Math.min(1100, desiredDeficit));
  const avgTurnWords = plan.durationMode === 'short' ? 30 : plan.durationMode === 'normal' ? 48 : 65;
  const targetTurns = Math.max(3, Math.min(12, Math.round(remainingWords / avgTurnWords)));
  const minTurnW = Math.max(18, Math.round((remainingWords / (targetTurns + 1)) * 0.78));
  const maxTurnW = Math.min(95, Math.max(minTurnW + 12, Math.round((remainingWords / targetTurns) * 1.18)));

  const lastTurn = currentDialogue[currentDialogue.length - 1];
  const nextSpeaker = getNextPodcastSpeaker(lastTurn?.speaker);
  const recentTranscript = currentDialogue
    .slice(-4)
    .map((t) => `${t.speaker}: "${t.text}"`)
    .join('\n');

  const sliceOffset = Math.min(
    Math.max(0, fullMaterial.length - 6200),
    Math.round((fullMaterial.length * ((continuationIndex % 3) + 1)) / 4)
  );
  const focusSlice = fullMaterial.slice(sliceOffset, sliceOffset + 6200);
  const orientationBlock = buildOrientationBlock(customOrientation);

  const systemPrompt = `Eres el guionista principal del podcast ContraReloj Review (locutores: Sofía y Mateo).
El borrador actual suma ${Math.round(currentSecs)} s (${currentWords} palabras), por debajo del mínimo pedido de ${plan.minMinutes} min (${plan.minWords} palabras).
Redacta una CONTINUACIÓN INMEDIATA SIN pasarte del máximo de ${plan.maxMinutes} min (${plan.maxWords} palabras totales).

${orientationBlock ? orientationBlock + '\n\n' : ''}REGLAS DE CONTINUACIÓN:
- Empieza hablando ${nextSpeaker}, retomando el hilo sin saludos ni re-presentaciones.
- Genera exactamente entre ${targetTurns} y ${targetTurns + 1} intervenciones (${minTurnW} a ${maxTurnW} palabras cada una, aportando ~${remainingWords} palabras nuevas).
- NO repitas lo ya explicado ni uses muletillas robóticas. Cierra con una despedida breve y natural al final.
- Formato activo: ${selectedFormat}.

${translationDirective}

${PODCAST_SPOKEN_SCRIPT_RULES}

Responde ÚNICAMENTE con JSON válido:
{
  "podcast": {
    "title": "Repaso: ${title}",
    "dialogue": [
      { "speaker": "${nextSpeaker}", "text": "..." }
    ]
  }
}`;

  const userPrompt = `Tema: "${title}" (${category}).
ÚLTIMAS LÍNEAS YA GRABADAS (continúa justo después sin repetir nada):
${recentTranscript}

MATERIAL PENDIENTE:
${focusSlice}

Genera ${targetTurns}–${targetTurns + 1} nuevas intervenciones (~${remainingWords} palabras nuevas) en JSON:`;

  return { systemPrompt, userPrompt };
}
