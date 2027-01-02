import assert from 'node:assert/strict';

import { isProtectedStorageKey } from '../src/utils/storageKeys';
import {
  isQuestionCompliantWithStandard,
  explainQuestionNonCompliance,
  filterCompliantQuestions,
  repairQuestionStructure,
  isSyntheticMechanicalQuestion,
} from '../src/utils/questionValidator';
import { sanitizeExtractedText, generateKitQuestions } from '../src/engine/contentProcessor';
import {
  isNoisyOrGenericSectionTitle,
  pickLeastRecentlySeenQuestion,
  shouldDeferToPrefetchInsteadOfRepeating,
  shouldTriggerSmartStudyPrefetch,
} from '../src/engine/smartStudyPlanner';
import { chunkDocument } from '../src/engine/chunker';
import {
  safeParseAIJSON,
  parseCorrectIndex,
  parseCorrectIndices,
  isQuestionGroundedInSourceText,
  normalizeStudyGuideBullets,
  stripExecutiveSummaryPreamble,
  selectDiverseChunksForProgressiveBlock,
  applySemanticAuditVerdicts,
  partitionDocumentIntoSections,
  buildGroqCascadeRoutes,
  fitMessagesToGroqTpmBudget,
  buildCompactAuditReferenceText,
  isNonAcademicBoilerplateChunk,
  normalizeRawAIQuestionItem,
  getGroqQuotaGateStatus,
  GROQ_PRIMARY_MODEL,
  GROQ_SECONDARY_MODEL,
} from '../src/services/aiService';
import { cleanConceptTerm } from '../src/components/flashcards/flashcardSanitizer';
import { extractGlossaryConcepts } from '../src/utils/glossaryExtractor';
import { getCachedAccurateDefinitionSync } from '../src/services/conceptDefinitionService';
import { sanitizeImportedKit } from '../src/utils/urlSafety';
import {
  buildCleanBaseKitPayload,
  packAssetsIntoZipParts,
  unpackAssetZipParts,
  buildOfflineCrkitBlob,
  parseOfflineCrkitFile,
  reconstructBaseKitForRecipient,
} from '../src/utils/kitSharePackage';
import { buildStudyGuidePrintHtml, buildPdfFilename } from '../src/utils/studyGuidePdfExporter';
import { cleanHeadingDisplayText, sanitizeMarkdownHeadings } from '../src/utils/markdownHeadingSanitizer';
import {
  estimateTurnDurationSecs,
  computeDialogueDurationSecs,
  parseRequestedMinutesFromOrientation,
  computePodcastLengthPlan,
  enforcePodcastUpperBound,
  getNextPodcastSpeaker,
} from '../src/utils/podcastPromptBuilder';
import { sanitizePodcastText } from '../src/utils/podcastTextSanitizer';
import type { Question, StudyKit, DocumentChunk } from '../src/types';

function run(name: string, fn: () => void) {
  try {
    fn();
    console.log(`PASS: ${name}`);
  } catch (err) {
    console.error(`FAIL: ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

// 1. Theme persistence protection
run('storageKeys protects thea_theme_mode and thea_theme_mode_updated_at', () => {
  assert.equal(isProtectedStorageKey('thea_theme_mode'), true);
  assert.equal(isProtectedStorageKey('thea_theme_mode_updated_at'), true);
  assert.equal(isProtectedStorageKey('thea_theme'), true);
});

// 2. Reject exact leaked administrative/syllabus trivia question
run('questionValidator rejects exact leaked docente/creditos/compendio question', () => {
  const leaked: Question = {
    id: 'leaked-1',
    type: 'multiple-choice',
    question:
      '¿Quién es el docente responsable de la asignatura de Ciencia Penal con 3 créditos descrita en el compendio?',
    options: [
      'Ab. Daniel Castañeda, Mg.',
      'Ab. Carlos Aguirre, Mg.',
      'Ab. Enrique García Arteaga, Mg.',
      'Ab. Roberto Ávila, Mg.',
    ],
    correctIndex: 2,
    explanation: 'Según la portada del compendio.',
    topic: 'Información bibliográfica y de curso',
    difficulty: 'easy',
  };
  assert.equal(isQuestionCompliantWithStandard(leaked), false);
  assert.equal(filterCompliantQuestions([leaked]).length, 0);
});

run('questionValidator rejects true-false with invalid correctIndex', () => {
  const badTf: Question = {
    id: 'tf-bad',
    type: 'true-false',
    question: 'El principio de legalidad exige que el delito y la pena estén definidos en ley previa.',
    options: ['Verdadero', 'Falso'],
    correctIndex: 2,
    explanation: 'Principio constitucional penal.',
    topic: 'Principio de Legalidad',
    difficulty: 'easy',
  };
  assert.equal(isQuestionCompliantWithStandard(badTf), false);
});

run('repairQuestionStructure preserves -1 when correctIndex is missing/invalid', () => {
  const missingIdx = {
    id: 'mc-missing-idx',
    type: 'multiple-choice' as const,
    question: '¿Cuál es el efecto principal de la supremacía constitucional sobre las leyes ordinarias?',
    options: [
      'Prevalece sobre toda norma inferior y exige interpretación conforme.',
      'Permite derogar tratados internacionales de derechos humanos.',
      'Convierte al poder ejecutivo en legislador supremo.',
      'Elimina el control judicial de constitucionalidad.',
    ],
    correctIndex: -1,
    explanation: 'La Constitución es la norma suprema.',
    topic: 'Supremacía Constitucional',
    difficulty: 'medium' as const,
  };
  const repaired = repairQuestionStructure(missingIdx);
  assert.equal(repaired.correctIndex, -1);
});

run('smartStudyPlanner rejects noisy administrative/syllabus section titles', () => {
  assert.equal(isNoisyOrGenericSectionTitle('Información bibliográfica y de curso'), true);
  assert.equal(isNoisyOrGenericSectionTitle('Datos del curso'), true);
  assert.equal(isNoisyOrGenericSectionTitle('Sílabo'), true);
  assert.equal(isNoisyOrGenericSectionTitle('Ficha técnica'), true);
  assert.equal(isNoisyOrGenericSectionTitle('Principio de Legalidad Estricta'), false);
});

// 3. contentProcessor preservation of clinical/legal strings
run('sanitizeExtractedText preserves FEV1/FVC, mg/L, RESPONSABILIDAD and legal faculty phrase', () => {
  const sample = [
    'En espirometría la relación FEV1/FVC menor a 0.70 define obstrucción y la dosis es 5 mg/L.',
    'La RESPONSABILIDAD penal exige tipicidad, antijuridicidad y culpabilidad.',
    'El Estado ejerce la facultad de sancionar dentro de los límites constitucionales.',
  ].join('\n');
  const cleaned = sanitizeExtractedText(sample);
  assert.match(cleaned, /FEV1\/FVC/);
  assert.match(cleaned, /mg\/L/);
  assert.match(cleaned, /RESPONSABILIDAD/);
  assert.match(cleaned, /la facultad de sancionar/i);
});

// 4. AI parsing & grounding
run('safeParseAIJSON handles multi-line JSON, <think> blocks, and unescaped newlines inside strings', () => {
  const raw = `<think>reasoning here\nmore thinking</think>
{
  "question": "¿Qué establece
el principio de legalidad?",
  "options": ["Ley previa", "Costumbre", "Analogía", "Decreto"],
  "correctIndex": 0
}`;
  const parsed = safeParseAIJSON<{ question: string; correctIndex: number }>(raw);
  assert.ok(parsed);
  assert.equal(parsed.correctIndex, 0);
  assert.match(parsed.question, /principio de legalidad/);
});

run('parseCorrectIndex handles Falso./Verdadero prefixes and rejects bad matches', () => {
  const tfOpts = ['Verdadero', 'Falso'];
  assert.equal(parseCorrectIndex('Falso.', tfOpts), 1);
  assert.equal(parseCorrectIndex('VERDADERO', tfOpts), 0);
  assert.equal(parseCorrectIndex('Verdadero, es correcto', tfOpts), 0);
});

run('parseCorrectIndices returns [] on invalid or empty input', () => {
  const opts = ['Opción 1', 'Opción 2', 'Opción 3', 'Opción 4'];
  assert.deepEqual(parseCorrectIndices([], opts), []);
  assert.deepEqual(parseCorrectIndices('', opts), []);
  assert.deepEqual(parseCorrectIndices('respuesta inexistente xyz', opts), []);
});

run('isQuestionGroundedInSourceText does NOT bypass via self-matching sourceExcerpt', () => {
  const sourceText =
    'El neoconstitucionalismo sitúa la Constitución como norma jurídica suprema vinculante y protege los derechos fundamentales frente al poder estatal.';
  const hallucinated: Question = {
    id: 'hall-1',
    type: 'multiple-choice',
    question: '¿Cuál es el mecanismo cuántico de la fotosíntesis mitocondrial en plantas carnívoras árticas?',
    options: [
      'Acoplamiento fotónico de neutrinos verdes',
      'Fisión enzimática de cloroplastos criogénicos',
      'Oxidación inversa del xenón atmosférico',
      'Resonancia magnética de ribosomas solares',
    ],
    correctIndex: 0,
    explanation: 'Inventado.',
    sourceExcerpt:
      'El mecanismo cuántico de la fotosíntesis mitocondrial en plantas carnívoras árticas utiliza acoplamiento fotónico de neutrinos verdes.',
    topic: 'Alucinación',
    difficulty: 'hard',
  };
  assert.equal(isQuestionGroundedInSourceText(hallucinated, sourceText), false);
});

// 5. Flashcards sanitizer
run('cleanConceptTerm preserves ¿...? for question flashcards only', () => {
  assert.equal(cleanConceptTerm('¿Qué es la tipicidad?', true), '¿Qué es la tipicidad?');
  assert.equal(cleanConceptTerm('¿Qué es la tipicidad?', false), 'Qué es la tipicidad');
});

// 6. Study Guide prose/bullets & glossary extractor & popover cache
run('normalizeStudyGuideBullets does NOT convert normal prose containing ":" into bullets', () => {
  const prose =
    'El neoconstitucionalismo transforma el derecho penal de forma estructural: subordina todas las leyes ordinarias a los principios constitucionales.';
  const out = normalizeStudyGuideBullets(prose);
  assert.equal(out.trim().startsWith('*'), false);
  assert.equal(out.trim().startsWith('-'), false);
});

run('extractGlossaryConcepts rejects "necesidad", "importancia", and "* **Necesidad** de..."', () => {
  const fakeKit: StudyKit = {
    id: 'kit-test',
    title: 'Neoconstitucionalismo',
    category: 'Derecho',
    description: '',
    icon: 'scale',
    color: '#7c3aed',
    questions: [],
    flashcards: [
      {
        id: 'fc-1',
        term: 'Necesidad',
        definition: 'Palabra genérica cotidiana que no debe subrayarse.',
        type: 'concept',
        mastery: 0,
      },
      {
        id: 'fc-2',
        term: 'Control de constitucionalidad',
        definition: 'Mecanismo jurídico que verifica la conformidad de las leyes con la Constitución.',
        type: 'concept',
        mastery: 0,
      },
    ],
    studyGuideMarkdown: [
      '* **Necesidad** de aplicar los derechos fundamentales en todo el ordenamiento.',
      '* **Importancia:** Este término genérico no debe entrar al glosario.',
      '* **Bloque de constitucionalidad:** Conjunto de normas y tratados internacionales de derechos humanos con jerarquía constitucional.',
    ].join('\n'),
    podcast: null,
  };
  const concepts = extractGlossaryConcepts(fakeKit);
  const terms = concepts.map((c) => c.term.toLowerCase());
  assert.equal(terms.includes('necesidad'), false);
  assert.equal(terms.includes('importancia'), false);
  assert.equal(terms.includes('control de constitucionalidad'), true);
  assert.equal(terms.includes('bloque de constitucionalidad'), true);
});

run('getCachedAccurateDefinitionSync returns null on cache miss', () => {
  assert.equal(
    getCachedAccurateDefinitionSync('término_completamente_inexistente_xyz_998877'),
    null
  );
});

// 7. Podcast duration accuracy, upper bound & TTS sanitizer
run('podcastPromptBuilder duration parser handles decimals, ranges, and seconds', () => {
  const dec = parseRequestedMinutesFromOrientation('hazlo de 2.5 min con ejemplos');
  assert.ok(dec);
  assert.equal(dec.targetMinutes, 2.5);

  const range = parseRequestedMinutesFromOrientation('duración 10–15 min');
  assert.ok(range);
  assert.equal(range.minMinutes, 10);
  assert.equal(range.maxMinutes, 15);

  const secs = parseRequestedMinutesFromOrientation('repaso rápido de 90 segundos');
  assert.ok(secs);
  assert.equal(secs.targetMinutes, 1.5);
});

run('computePodcastLengthPlan respects short/normal/long bounds', () => {
  const shortPlan = computePodcastLengthPlan('short', '', 12000, 'brief');
  assert.ok(shortPlan.minMinutes >= 0.9 && shortPlan.maxMinutes <= 2.0);

  const normalPlan = computePodcastLengthPlan('normal', '', 12000, 'detailed');
  assert.ok(normalPlan.minMinutes >= 4.0 && normalPlan.maxMinutes <= 6.0);

  const longPlan = computePodcastLengthPlan('long', '', 30000, 'detailed');
  assert.ok(longPlan.minMinutes >= 10.0 && longPlan.maxMinutes <= 30.0);
});

run('enforcePodcastUpperBound trims turns to <= maxMinutes * 60', () => {
  const shortPlan = computePodcastLengthPlan('short', '', 5000, 'brief');
  const bloatedTurns = Array.from({ length: 20 }, (_, i) => ({
    speaker: i % 2 === 0 ? 'Sofía' : 'Mateo',
    text: 'Esta es una explicación académica bastante extensa sobre el principio de proporcionalidad y la ponderación de derechos fundamentales dentro del Estado constitucional moderno con varios matices importantes.',
  }));
  const trimmed = enforcePodcastUpperBound(bloatedTurns, shortPlan);
  const secs = computeDialogueDurationSecs(trimmed);
  assert.ok(
    secs <= Math.round(shortPlan.maxMinutes * 60) + 5,
    `Expected <= ${Math.round(shortPlan.maxMinutes * 60) + 5}s, got ${secs}s`
  );
  assert.ok(estimateTurnDurationSecs(trimmed[0].text) > 0);
  assert.equal(getNextPodcastSpeaker('Sofía'), 'Mateo');
  assert.equal(getNextPodcastSpeaker('Sofia'), 'Mateo');
  assert.equal(getNextPodcastSpeaker('Mateo'), 'Sofía');
});

run('sanitizePodcastText verbalizes LaTeX fractions, CO2, degrees, and pipes', () => {
  const raw = 'Fórmula: \\frac{P}{r} | Temp: 37°C | Gas: CO₂.';
  const cleaned = sanitizePodcastText(raw);
  assert.equal(cleaned.includes('\\frac'), false);
  assert.equal(cleaned.includes('|'), false);
  assert.match(cleaned, /(?:sobre|entre)/i);
  assert.match(cleaned, /grados Celsius/i);
  assert.match(cleaned, /ce o dos/i);
});

run('sanitizePodcastText verbalizes bare XML chars (<, >, &) to protect Edge TTS SSML', () => {
  const raw = 'El pH < 7.35 y K+ > 5.5 con A & B, HbA1c < 7%.';
  const cleaned = sanitizePodcastText(raw);
  assert.equal(cleaned.includes('<'), false, `Leftover < in: ${cleaned}`);
  assert.equal(cleaned.includes('>'), false, `Leftover > in: ${cleaned}`);
  assert.equal(cleaned.includes('&'), false, `Leftover & in: ${cleaned}`);
  assert.match(cleaned, /menor que/i);
  assert.match(cleaned, /mayor que/i);
});

run('computePodcastLengthPlan uses distinct bounds, 2-3 acts for long, and >=1600/3600 reasoning token budgets', () => {
  const shortPlan = computePodcastLengthPlan('short', '', 12000, 'brief');
  assert.equal(shortPlan.actsCount, 1);
  assert.ok(shortPlan.maxMinutes <= 2.0);
  assert.ok(shortPlan.maxTokensPerAct >= 1600);

  const normalPlan = computePodcastLengthPlan('normal', '', 12000, 'detailed');
  assert.equal(normalPlan.actsCount, 1);
  assert.ok(normalPlan.minMinutes >= 4.0 && normalPlan.maxMinutes <= 6.0);
  assert.ok(normalPlan.targetMinutes < 4.9);
  assert.ok(normalPlan.maxTokensPerAct >= 2800);

  const longMedium = computePodcastLengthPlan('long', '', 12000, 'detailed');
  assert.ok(longMedium.actsCount >= 2 && longMedium.actsCount <= 3);
  assert.ok(longMedium.minMinutes >= 10.5 && longMedium.maxMinutes <= 30.0);
  assert.ok(longMedium.maxTokensPerAct >= 3600);

  const longLarge = computePodcastLengthPlan('long', '', 30000, 'detailed');
  assert.ok(longLarge.actsCount >= 2 && longLarge.actsCount <= 3);
  assert.ok(longLarge.minMinutes >= 13.0 && longLarge.maxMinutes <= 30.0);
  assert.ok(longLarge.maxTokensPerAct >= 3600);
});

run('selectDiverseChunksForProgressiveBlock picks 10 diverse chunks across sections with 6/2/2 auto split', () => {
  const sampleChunks: DocumentChunk[] = Array.from({ length: 16 }, (_, i) => ({
    id: `chk-prog-${i}`,
    chunkIndex: i,
    heading: `Sección Temática ${Math.floor(i / 4) + 1} - Concepto ${i}`,
    text: `El mecanismo fisiopatológico número ${i} regula el equilibrio ácido-base y la respuesta celular frente a la hipoxia tisular mediante enzimas mitocondriales específicas.`,
    pageOrSlide: i + 1,
    keywords: [`mecanismo_${i}`, 'equilibrio', 'enzimas'],
  }));
  const sections = partitionDocumentIntoSections(sampleChunks, '');
  const existing: Question[] = [
    {
      id: 'q-prev-0',
      type: 'multiple-choice',
      difficulty: 'easy',
      topic: 'Concepto 0',
      question: '¿Qué regula el mecanismo fisiopatológico número 0 sobre el equilibrio ácido-base?',
      options: ['Equilibrio celular', 'Función ósea', 'Reflejo tendinoso', 'Síntesis cutánea'],
      correctIndex: 0,
      explanation: 'Regula el equilibrio ácido-base.',
      sourceChunkId: 'chk-prog-0',
    },
  ];

  const autoSel = selectDiverseChunksForProgressiveBlock(sections, existing, 'easy', 'auto', 10, []);
  assert.equal(autoSel.selectedChunks.length, 10);
  assert.ok(autoSel.touchedSectionIndices.length >= 3, `Expected >= 3 sections, got ${autoSel.touchedSectionIndices.length}`);
  // Debe priorizar fragmentos aún no cubiertos (chk-prog-0 ya estaba cubierto)
  assert.equal(autoSel.selectedChunks.some((c) => c.id === 'chk-prog-0'), false);
  // Distribución 6 / 2 / 2 en modo auto
  assert.equal(autoSel.difficultySchedule.length, 10);
  assert.equal(autoSel.difficultySchedule.filter((d) => d === 'easy').length, 6);
  assert.equal(autoSel.difficultySchedule.filter((d) => d === 'medium').length, 2);
  assert.equal(autoSel.difficultySchedule.filter((d) => d === 'hard').length, 2);

  // En modo de dificultad fija deben ser 10/0/0
  const fixedSel = selectDiverseChunksForProgressiveBlock(sections, existing, 'hard', 'hard', 10, []);
  assert.equal(fixedSel.difficultySchedule.filter((d) => d === 'hard').length, 10);
});

run('applySemanticAuditVerdicts preserves ok RAG, repairs corregir, drops descartar, and falls back safely', () => {
  const candidates: Question[] = [
    {
      id: 'q-ok',
      type: 'multiple-choice',
      difficulty: 'easy',
      topic: 'Principio de legalidad',
      question: '¿Qué exige el principio de legalidad penal para imponer una sanción?',
      options: ['Ley previa, escrita y estricta', 'Costumbre judicial', 'Decreto verbal', 'Analogía extensiva'],
      correctIndex: 0,
      explanation: 'Garantía constitucional penal.',
      sourceChunkId: 'chk-legal-1',
      sourcePageOrSlide: 4,
    },
    {
      id: 'q-fix',
      type: 'multiple-choice',
      difficulty: 'medium',
      topic: 'Supremacía constitucional',
      question: '¿Cuál enunciado expresa el efecto de la supremacía constitucional?',
      options: ['Las leyes se subordinan a la Constitución', 'Opción A', 'Opción B', 'Opción C'],
      correctIndex: 0,
      explanation: 'Prevalencia normativa.',
      sourceChunkId: 'chk-legal-2',
    },
    {
      id: 'q-drop',
      type: 'true-false',
      difficulty: 'easy',
      topic: 'Ruido ilógico',
      question: 'Afirmación contradictoria imposible de reparar.',
      options: ['Verdadero', 'Falso'],
      correctIndex: 0,
      explanation: 'Defectuosa.',
      sourceChunkId: 'chk-legal-3',
    },
  ];

  const out = applySemanticAuditVerdicts(
    candidates,
    [
      { indice: 0, estado: 'ok' },
      {
        indice: 1,
        estado: 'corregir',
        motivo: 'Distractores placeholder',
        correccion: {
          tipo: 'multiple-choice',
          concepto_evaluado: 'Supremacía constitucional',
          pregunta: '¿Qué consecuencia jurídica genera la supremacía constitucional sobre una ley ordinaria contraria?',
          opciones: [
            'La norma inferior cede y debe interpretarse conforme a la Constitución.',
            'La Constitución queda suspendida hasta la siguiente legislatura.',
            'El reglamento municipal prevalece sobre la Carta Magna.',
            'El tratado de derechos humanos pierde toda validez interna.',
          ],
          respuesta_correcta: 'A',
          explicacion: 'La Constitución es la cúspide del ordenamiento.',
        },
      },
      { indice: 2, estado: 'descartar', motivo: 'Contradictoria' },
    ],
    'medium',
    [],
    [candidates[0]]
  );

  assert.equal(out.length, 2);
  assert.equal(out[0].id, 'q-ok');
  assert.equal(out[0].sourceChunkId, 'chk-legal-1');
  assert.equal(out[0].sourcePageOrSlide, 4);
  assert.equal(out[1].id, 'q-fix');
  assert.equal(out[1].options.includes('Opción A'), false);

  // Un descarte explícito es definitivo. Solo conservar las válidas si el servicio no respondió.
  const allDropped = applySemanticAuditVerdicts(
    [candidates[0]],
    [{ indice: 0, estado: 'descartar', motivo: 'Excesivo' }],
    'easy',
    [],
    [candidates[0]]
  );
  assert.deepEqual(allDropped, []);
  assert.deepEqual(applySemanticAuditVerdicts(candidates, null, 'easy', [], [candidates[0]]), [candidates[0]]);
});

run('pickLeastRecentlySeenQuestion uses newest-first history and avoids immediate repeat loops', () => {
  const mk = (id: string) => ({ id });
  const pool = [mk('q-just-answered'), mk('q-prev'), mk('q-oldest')];
  // historyRef is stored newest-first: index 0 = just answered!
  const newestFirstHistory = ['q-just-answered', 'q-prev', 'q-oldest'];

  const picked = pickLeastRecentlySeenQuestion(pool, newestFirstHistory, 'q-just-answered');
  assert.equal(picked?.id, 'q-oldest');

  // Even without excludeId, never pick index 0 over index 2
  const pickedNoExclude = pickLeastRecentlySeenQuestion(pool, newestFirstHistory);
  assert.equal(pickedNoExclude?.id, 'q-oldest');

  // Unseen question gets top priority over all history entries
  const poolWithUnseen = [...pool, mk('q-fresh')];
  const pickedUnseen = pickLeastRecentlySeenQuestion(poolWithUnseen, newestFirstHistory, 'q-just-answered');
  assert.equal(pickedUnseen?.id, 'q-fresh');
});

run('chunkDocument splits oversized continuous text without double newlines into >= 6 chunks', () => {
  const baseSentence =
    'La fisiopatología cardiovascular involucra la regulación endotelial, la presión arterial sistémica y el gasto cardíaco adaptativo.';
  // ~4,000 palabras en prosa continua sin \n\n
  const singleGiantParagraph = Array.from({ length: 270 }, (_, i) => `${baseSentence} Caso clínico ${i + 1}.`).join(' ');
  const chunks = chunkDocument(singleGiantParagraph);
  assert.ok(chunks.length >= 6, `Expected >= 6 chunks for large text without \\n\\n, got ${chunks.length}`);
  const uniqueIds = new Set(chunks.map(c => c.id));
  assert.equal(uniqueIds.size, chunks.length);
});

run('buildGroqCascadeRoutes prioritizes Qwen first across Groq cascade', () => {
  const defaultRoutes = buildGroqCascadeRoutes('general', GROQ_PRIMARY_MODEL, 'gsk_testkey_1234567890abcdef', false);
  const highOutputRoutes = buildGroqCascadeRoutes('general', GROQ_PRIMARY_MODEL, 'gsk_testkey_1234567890abcdef', true);
  assert.ok(defaultRoutes.length >= 2);
  assert.ok(highOutputRoutes.length >= 2);
  assert.equal(defaultRoutes[0].model, GROQ_PRIMARY_MODEL);
  assert.equal(highOutputRoutes[0].model, GROQ_PRIMARY_MODEL);
  assert.ok(highOutputRoutes.some(r => r.model === GROQ_SECONDARY_MODEL));
});

run('fitMessagesToGroqTpmBudget clamps oversized gpt-oss-120b payload under 7300 total tokens', () => {
  const giantUserContent = 'Contenido clínico detallado sobre diagnóstico diferencial y farmacología. '.repeat(220); // > 15,000 chars
  const messages = [
    { role: 'system' as const, content: 'Eres un evaluador académico estricto.' },
    { role: 'user' as const, content: giantUserContent },
  ];
  const fitted = fitMessagesToGroqTpmBudget(messages, GROQ_SECONDARY_MODEL, 4096);
  const totalChars = fitted.messages.reduce((sum, m) => sum + m.content.length, 0);
  const estInputTokens = Math.ceil(totalChars / 3.0);
  const totalTokens = estInputTokens + (fitted.maxTokens ?? 0);
  assert.ok(
    totalTokens <= 7300,
    `Expected total estimated tokens <= 7300 to avoid HTTP 413, got ${totalTokens} (input=${estInputTokens}, max=${fitted.maxTokens})`
  );
  // Non gpt-oss models remain untouched
  const qwenFitted = fitMessagesToGroqTpmBudget(messages, GROQ_PRIMARY_MODEL, 900);
  assert.equal(qwenFitted.maxTokens, 900);
});

run('buildCompactAuditReferenceText caps reference text at <= 2200 chars even for 50k docs', () => {
  const hugeDoc = 'Información médica extensa sobre patología vascular. '.repeat(1000); // > 50,000 chars
  const chunks: DocumentChunk[] = Array.from({ length: 12 }, (_, i) => ({
    id: `chk-${i}`,
    chunkIndex: i,
    pageOrSlide: i + 1,
    heading: `Tema ${i + 1}`,
    text: `Extracto extenso del tema ${i + 1}. `.repeat(40),
    tokenCount: 250,
    assetIds: [],
  }));
  const questions: Question[] = chunks.map((c, i) => ({
    id: `q-${i}`,
    type: 'multiple-choice',
    difficulty: 'medium',
    topic: `Tema ${i + 1}`,
    question: `¿Qué caracteriza al tema ${i + 1}?`,
    options: ['A', 'B', 'C', 'D'],
    correctIndex: 0,
    explanation: 'Explicación',
    sourceChunkId: c.id,
  }));
  const compact = buildCompactAuditReferenceText(questions, chunks, hugeDoc, 2200);
  assert.ok(compact.length > 0 && compact.length <= 2200, `Expected <= 2200 chars, got ${compact.length}`);
});

run('shouldDeferToPrefetchInsteadOfRepeating blocks 1-question infinite loops', () => {
  const q1 = { id: 'q-only' };
  const q2 = { id: 'q-other' };

  assert.equal(shouldDeferToPrefetchInsteadOfRepeating([], 'q-only', new Set()), true);
  assert.equal(shouldDeferToPrefetchInsteadOfRepeating([q1], 'q-only', new Set()), true);
  assert.equal(shouldDeferToPrefetchInsteadOfRepeating([q1], undefined, new Set(['q-only'])), true);
  assert.equal(shouldDeferToPrefetchInsteadOfRepeating([q1, q2], 'q-only', new Set(['q-only'])), false);
});

run('questionValidator rejects internal chunk IDs, fragment-of-page refs, and author/publisher meta while preserving academic "fragmento" terms', () => {
  const leakedChunkTF: Question = {
    id: 'leaked-chunk-tf',
    type: 'true-false',
    question: '"El fragmento ID chk-48-x7n11mny contiene información clínica sobre **la litiasis biliar.**"',
    options: ['Verdadero', 'Falso'],
    correctIndex: 1,
    explanation: 'Error de prueba',
    difficulty: 'easy',
    topic: 'Litiasis biliar',
  };
  assert.equal(isQuestionCompliantWithStandard(leakedChunkTF), false);
  assert.ok(explainQuestionNonCompliance(leakedChunkTF) !== null);

  const badVariants: Question[] = [
    {
      id: 'bad-frag-page',
      type: 'multiple-choice',
      question: '¿Qué patología se describe en el fragmento de la página 12 del documento?',
      options: ['Colecistitis aguda', 'Apendicitis aguda', 'Pancreatitis', 'Diverticulitis'],
      correctIndex: 0,
      explanation: 'Explicación',
      difficulty: 'easy',
      topic: 'Patología',
    },
    {
      id: 'bad-frag-aborda',
      type: 'true-false',
      question: '"Este fragmento aborda principalmente el tratamiento quirúrgico de las hernias inguinales."',
      options: ['Verdadero', 'Falso'],
      correctIndex: 0,
      explanation: 'Explicación',
      difficulty: 'easy',
      topic: 'Hernias',
    },
    {
      id: 'bad-authors',
      type: 'multiple-choice',
      question: '¿Quiénes son los autores del documento de cirugía general?',
      options: ['Dr. Juan Pérez', 'Dra. María López', 'Dr. Carlos Ruiz', 'Dr. Ana Torres'],
      correctIndex: 0,
      explanation: 'Explicación',
      difficulty: 'easy',
      topic: 'Créditos',
    },
    {
      id: 'bad-publisher',
      type: 'multiple-choice',
      question: '¿Qué editorial publicó este manual de medicina interna?',
      options: ['Editorial Médica Panamericana', 'McGraw Hill', 'Elsevier', 'Springer'],
      correctIndex: 0,
      explanation: 'Explicación',
      difficulty: 'easy',
      topic: 'Editorial',
    },
    {
      id: 'bad-page-loc',
      type: 'multiple-choice',
      question: '¿En qué página se encuentra la clasificación de Child-Pugh?',
      options: ['Página 42', 'Página 18', 'Página 65', 'Página 90'],
      correctIndex: 0,
      explanation: 'Explicación',
      difficulty: 'easy',
      topic: 'Cirrosis',
    },
    {
      id: 'bad-chk-in-expl',
      type: 'multiple-choice',
      question: '¿Cuál es el síntoma cardinal del cólico biliar clásico en el hipocondrio derecho?',
      options: [
        'Dolor visceral postprandial constante que irradia a la escápula derecha',
        'Disuria con polaquiuria y fiebre elevada vespertina',
        'Tos productiva con hemoptisis en accesos nocturnos',
        'Diplopía horizontal asociada a ptosis palpebral',
      ],
      correctIndex: 0,
      explanation: 'Según chk-12-abcd el cólico biliar se presenta tras comidas grasas.',
      difficulty: 'easy',
      topic: 'Litiasis biliar',
    },
  ];
  for (const bq of badVariants) {
    assert.equal(isQuestionCompliantWithStandard(bq), false, `Expected reject for ${bq.id}: ${bq.question}`);
  }

  // Zero false positives for legitimate academic uses of "fragmento"
  const legitQuestions: Question[] = [
    {
      id: 'legit-fab',
      type: 'multiple-choice',
      question: '¿Cuál es la función del fragmento Fab de las inmunoglobulinas en el reconocimiento antigénico?',
      options: [
        'Unirse específicamente al epítopo del antígeno mediante sus regiones variables',
        'Activar directamente la vía clásica del complemento en su extremo carboxilo',
        'Fijarse al receptor Fc de los macrófagos para promover opsonización',
        'Determinar la clase isotípica y el transporte placentario del anticuerpo',
      ],
      correctIndex: 0,
      explanation: 'El fragmento Fab contiene las regiones variables VH y VL que reconocen el antígeno.',
      difficulty: 'medium',
      topic: 'Inmunología',
    },
    {
      id: 'legit-okazaki',
      type: 'multiple-choice',
      question: '¿Qué papel cumplen los fragmentos de Okazaki durante la replicación discontinua del ADN?',
      options: [
        'Permitir la síntesis en dirección 5\'→3\' de la hebra rezagada antes de su unión por ligasa',
        'Desenrollar la doble hélice parental mediante hidrólisis directa de ATP',
        'Remover el superenrollamiento positivo aguas arriba de la horquilla',
        'Proteger los telómeros cromosómicos frente a la degradación por exonucleasas',
      ],
      correctIndex: 0,
      explanation: 'La hebra rezagada se sintetiza de forma discontinua mediante fragmentos de Okazaki.',
      difficulty: 'medium',
      topic: 'Biología molecular',
    },
    {
      id: 'legit-bone',
      type: 'multiple-choice',
      question: '¿Qué caracteriza a la lesión del fragmento óseo distal en una fractura desplazada de radio?',
      options: [
        'Presenta desviación dorsal y acortamiento radial que requieren reducción anatómica',
        'Conserva la alineación cortical completa sin pérdida de congruencia articular',
        'Se limita exclusivamente al periostio superficial sin comprometer la trabécula',
        'Solo afecta a los cartílagos epifisarios en pacientes adultos mayores de 70 años',
      ],
      correctIndex: 0,
      explanation: 'El desplazamiento del fragmento distal compromete la congruencia de la muñeca.',
      difficulty: 'medium',
      topic: 'Traumatología',
    },
  ];
  for (const lq of legitQuestions) {
    assert.equal(
      isQuestionCompliantWithStandard(lq),
      true,
      `Unexpected false positive for ${lq.id}: ${explainQuestionNonCompliance(lq)}`
    );
  }
});

run('isNonAcademicBoilerplateChunk rejects author/copyright/editorial front-matter and keeps clinical chunks', () => {
  const authorChunk: DocumentChunk = {
    id: 'chk-0-front',
    chunkIndex: 0,
    pageOrSlide: 1,
    heading: 'Autores y colaboradores',
    text: 'Dr. Juan Pérez, M.D.\nHospital Universitario Central\nDra. María López, Ph.D.\nDepartamento de Cirugía\nDr. Carlos Ruiz, M.D.\nPrimera edición. Todos los derechos reservados. Editorial Médica.',
    tokenCount: 40,
    assetIds: [],
  };
  assert.equal(isNonAcademicBoilerplateChunk(authorChunk), true);

  const clinicalChunk: DocumentChunk = {
    id: 'chk-5-clin',
    chunkIndex: 5,
    pageOrSlide: 14,
    heading: 'Litiasis biliar sintomática',
    text: 'La colelitiasis sintomática se manifiesta clásicamente con cólico biliar: dolor visceral intenso en el hipocondrio derecho o epigastrio desencadenado por la ingesta de alimentos ricos en grasas, que suele durar entre 30 minutos y 4 horas y puede irradiarse hacia la escápula derecha. La ecografía abdominal constituye el estudio diagnóstico de primera línea por su alta sensibilidad para detectar cálculos mayores de 2 mm.',
    tokenCount: 85,
    assetIds: [],
  };
  assert.equal(isNonAcademicBoilerplateChunk(clinicalChunk), false);
});

// 10. Unified normalizeRawAIQuestionItem & enhanced answer parsers
run('normalizeRawAIQuestionItem resolves true-false despite noisy template placeholders and boolean/Verdadero/B answers', () => {
  const ctx = {
    requestedDifficulty: 'easy' as const,
    topicFallback: 'Fisiología renal',
  };

  const tfBool = normalizeRawAIQuestionItem(
    {
      tipo: 'true-false',
      pregunta: 'La filtración glomerular ocurre en el corpúsculo renal bajo presión hidrostática.',
      respuesta_correcta: true,
      oracion_plantilla: 'El {0} actúa sobre {1}.',
      pares_emparejamiento: [{ izquierda: 'término 1', derecha: 'definición 1' }],
      elementos_ordenados: ['Paso 1', 'Paso 2'],
      explicacion: 'El glomérulo filtra el plasma.',
    },
    0,
    ctx
  );
  assert.ok(tfBool);
  assert.equal(tfBool.type, 'true-false');
  assert.equal(tfBool.correctIndex, 0);
  assert.equal(tfBool.templateSentence, undefined);
  assert.equal(tfBool.matchingPairs, undefined);
  assert.equal(tfBool.orderingItems, undefined);

  const tfText = normalizeRawAIQuestionItem(
    {
      tipo: 'true-false',
      pregunta: 'La hormona antidiurética disminuye la permeabilidad del túbulo colector al agua.',
      respuesta_correcta: 'Falso',
      oracion_plantilla: 'El {0} actúa sobre {1}.',
      explicacion: 'La ADH aumenta la reabsorción de agua.',
    },
    1,
    ctx
  );
  assert.ok(tfText);
  assert.equal(tfText.type, 'true-false');
  assert.equal(tfText.correctIndex, 1);

  const tfLetterB = normalizeRawAIQuestionItem(
    {
      tipo: 'true-false',
      pregunta: 'La reabsorción de glucosa se realiza exclusivamente en el túbulo colector medular.',
      opciones: ['Verdadero', 'Falso'],
      respuesta_correcta: 'B',
      explicacion: 'Se reabsorbe en el túbulo contorneado proximal.',
    },
    2,
    ctx
  );
  assert.ok(tfLetterB);
  assert.equal(tfLetterB.type, 'true-false');
  assert.equal(tfLetterB.correctIndex, 1);
});

run('normalizeRawAIQuestionItem preserves correct option after empty option C is filtered and handles Spanish prefixes', () => {
  const ctx = {
    requestedDifficulty: 'medium' as const,
    topicFallback: 'Derecho penal',
  };

  const shifted = normalizeRawAIQuestionItem(
    {
      tipo: 'multiple-choice',
      pregunta: '¿Qué principio impide aplicar analogía en perjuicio del procesado?',
      opciones: ['Principio de oportunidad', 'Principio de celeridad', '', 'Principio de legalidad estricta'],
      respuesta_correcta: 'D',
      explicacion: 'La legalidad estricta prohíbe analogía in malam partem.',
    },
    0,
    ctx
  );
  assert.ok(shifted);
  assert.equal(shifted.type, 'multiple-choice');
  assert.ok(shifted.correctIndex >= 0 && shifted.correctIndex < shifted.options.length);
  assert.equal(shifted.options[shifted.correctIndex], 'Principio de legalidad estricta');

  const opts = ['Primero', 'Segundo', 'Tercero', 'Cuarto'];
  assert.equal(parseCorrectIndex('Literal B', opts), 1);
  assert.equal(parseCorrectIndex('(C)', opts), 2);
  assert.equal(parseCorrectIndex('B: Segundo', opts), 1);
  assert.equal(parseCorrectIndex('Opción D', opts), 3);
  assert.deepEqual(parseCorrectIndices(['A', 'C'], opts), [0, 2]);
});

run('normalizeRawAIQuestionItem discards truncated tail objects and malformed entries as null', () => {
  const ctx = {
    requestedDifficulty: 'easy' as const,
    topicFallback: 'General',
  };
  assert.equal(normalizeRawAIQuestionItem(null, 0, ctx), null);
  assert.equal(normalizeRawAIQuestionItem([], 0, ctx), null);
  assert.equal(normalizeRawAIQuestionItem({ tipo: 'multiple-choice' }, 0, ctx), null);
  assert.equal(
    normalizeRawAIQuestionItem(
      { tipo: 'multiple-choice', pregunta: '¿Qué', opciones: ['Solo una'] },
      0,
      ctx
    ),
    null
  );
});

// 11. Pure prefetch decision gate (A1) & quota gate status
run('shouldTriggerSmartStudyPrefetch enforces unseen<=5, 3s spacing, 1.5s/8s(429) exhausted floor, cooldown, manual & explicit session cap', () => {
  // unseen=6 -> never auto prefetch
  assert.equal(
    shouldTriggerSmartStudyPrefetch({
      unseenInPoolCount: 6,
      isPoolCompletelyExhausted: false,
      msSinceLastPrefetchAttempt: 60_000,
      allRoutesInCooldown: false,
      isManualAction: false,
      autoBlocksGeneratedThisSession: 0,
    }),
    false
  );

  // unseen=5 with <3s -> false
  assert.equal(
    shouldTriggerSmartStudyPrefetch({
      unseenInPoolCount: 5,
      isPoolCompletelyExhausted: false,
      msSinceLastPrefetchAttempt: 1_500,
      allRoutesInCooldown: false,
      isManualAction: false,
      autoBlocksGeneratedThisSession: 0,
    }),
    false
  );

  // unseen=5 with >=3s -> true
  assert.equal(
    shouldTriggerSmartStudyPrefetch({
      unseenInPoolCount: 5,
      isPoolCompletelyExhausted: false,
      msSinceLastPrefetchAttempt: 3_000,
      allRoutesInCooldown: false,
      isManualAction: false,
      autoBlocksGeneratedThisSession: 0,
    }),
    true
  );

  // allRoutesInCooldown && !isManualAction -> false
  assert.equal(
    shouldTriggerSmartStudyPrefetch({
      unseenInPoolCount: 0,
      isPoolCompletelyExhausted: true,
      msSinceLastPrefetchAttempt: 60_000,
      allRoutesInCooldown: true,
      isManualAction: false,
      autoBlocksGeneratedThisSession: 0,
    }),
    false
  );

  // Manual retry overrides cooldown unless already in flight
  assert.equal(
    shouldTriggerSmartStudyPrefetch({
      unseenInPoolCount: 0,
      isPoolCompletelyExhausted: true,
      msSinceLastPrefetchAttempt: 1_000,
      allRoutesInCooldown: true,
      isManualAction: true,
      autoBlocksGeneratedThisSession: 12,
      isAlreadyInFlight: false,
    }),
    true
  );
  assert.equal(
    shouldTriggerSmartStudyPrefetch({
      unseenInPoolCount: 0,
      isPoolCompletelyExhausted: true,
      msSinceLastPrefetchAttempt: 60_000,
      allRoutesInCooldown: false,
      isManualAction: true,
      autoBlocksGeneratedThisSession: 0,
      isAlreadyInFlight: true,
    }),
    false
  );

  // Exhausted retry floor after 429 (8s)
  assert.equal(
    shouldTriggerSmartStudyPrefetch({
      unseenInPoolCount: 0,
      isPoolCompletelyExhausted: true,
      msSinceLastPrefetchAttempt: 4_000,
      allRoutesInCooldown: false,
      isManualAction: false,
      autoBlocksGeneratedThisSession: 0,
      lastAttemptFailedWith429: true,
    }),
    false
  );
  assert.equal(
    shouldTriggerSmartStudyPrefetch({
      unseenInPoolCount: 0,
      isPoolCompletelyExhausted: true,
      msSinceLastPrefetchAttempt: 8_000,
      allRoutesInCooldown: false,
      isManualAction: false,
      autoBlocksGeneratedThisSession: 0,
      lastAttemptFailedWith429: true,
    }),
    true
  );

  // Explicit session cap is respected when configured
  assert.equal(
    shouldTriggerSmartStudyPrefetch({
      unseenInPoolCount: 1,
      isPoolCompletelyExhausted: false,
      msSinceLastPrefetchAttempt: 60_000,
      allRoutesInCooldown: false,
      isManualAction: false,
      autoBlocksGeneratedThisSession: 12,
      maxAutoBlocksPerSession: 12,
    }),
    false
  );
});

run('getGroqQuotaGateStatus returns valid clean status in Node environment without crashing', () => {
  const status = getGroqQuotaGateStatus(false);
  assert.equal(typeof status.allInCooldown, 'boolean');
  assert.equal(typeof status.hasAnyHealthyRoute, 'boolean');
  assert.equal(typeof status.shortestWaitMs, 'number');
  assert.equal(typeof status.cooldownUntilMs, 'number');
  assert.equal(typeof status.isDailyQuotaExhausted, 'boolean');
  assert.equal(status.allInCooldown, false);
  assert.equal(status.shortestWaitMs, 0);
  assert.equal(status.cooldownUntilMs, 0);
});

run('sanitizeImportedKit respects allowMetadataOnlyAssets flag and preserves chunks/sectionTitles', () => {
  const raw = {
    id: 'kit-meta-1',
    title: 'Anatomía Cardíaca',
    category: 'Anatomía',
    sourceLanguage: 'es',
    sectionTitles: { 0: 'Válvulas cardíacas' },
    chunks: [{ id: 'c1', chunkIndex: 0, text: 'Las válvulas auriculoventriculares regulan el flujo.', tokenCount: 8, assetIds: ['img-1'] }],
    assets: [{ id: 'img-1', type: 'image', caption: 'Válvula mitral' }],
    flashcards: [],
    questions: [],
    studyGuideMarkdown: '',
  };

  const strict = sanitizeImportedKit(raw);
  assert.equal(strict.assets?.length, 0);

  const metaAllowed = sanitizeImportedKit(raw, { allowMetadataOnlyAssets: true });
  assert.equal(metaAllowed.assets?.length, 1);
  assert.equal(metaAllowed.assets?.[0].id, 'img-1');
  assert.equal(metaAllowed.sourceLanguage, 'es');
  assert.equal(metaAllowed.sectionTitles?.[0], 'Válvulas cardíacas');
  assert.equal(metaAllowed.chunks?.length, 1);
});

run('buildCleanBaseKitPayload strips derived state, embeddings, dataUrls, and resets flashcard mastery', () => {
  const kit: any = {
    id: 'kit-sender-1',
    title: 'Cardiología Clínica',
    category: 'Medicina',
    description: 'Base del curso',
    icon: '❤️',
    color: 'rose',
    sourceText: 'Texto duplicado que debe omitirse porque chunks ya existe',
    sourceMaterials: [{ id: 'm1', name: 'apunte.pdf', size: 1200, rawText: 'raw duplicado' }],
    chunks: [
      { id: 'c1', chunkIndex: 0, text: 'El gasto cardíaco es frecuencia por volumen sistólico.', tokenCount: 10, assetIds: ['a1'], embedding: [0.1, 0.2, 0.3] },
    ],
    assets: [
      { id: 'a1', type: 'image', caption: 'Curva PV', dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' },
    ],
    flashcards: [
      { id: 'f1', term: 'Gasto cardíaco', definition: 'FC x VS', mastery: 'mastered', sourceAsset: { id: 'a1', type: 'image', dataUrl: 'data:image/png;base64,AAAA' } },
    ],
    archivedFlashcards: [{ id: 'af1', term: 'Arch', definition: 'Old', mastery: 'known' }],
    questions: [{ id: 'q1', question: 'Pregunta previa', difficulty: 'easy', topic: 'GC', explanation: 'Exp' }],
    studyGuideMarkdown: '# Guía previa larga',
    studyGuideDepth: 'ultra',
    podcast: { id: 'p1', title: 'Pod', duration: '5:00', hosts: [], dialogue: [] },
  };

  const { kit: clean, assetIds } = buildCleanBaseKitPayload(kit, 1700000000000);
  assert.deepEqual(assetIds, ['a1']);
  assert.equal(clean.questions.length, 0);
  assert.equal(clean.studyGuideMarkdown, '');
  assert.equal(clean.podcast, null);
  assert.equal((clean as any).studyGuideDepth, undefined);
  assert.equal((clean as any).archivedFlashcards, undefined);
  assert.equal(clean.sourceText, undefined);
  assert.ok(clean.chunks?.[0]);
  assert.equal((clean.chunks[0] as any).embedding, undefined);
  assert.ok(clean.sourceMaterials?.[0]);
  assert.equal((clean.sourceMaterials[0] as any).rawText, undefined);
  assert.equal(clean.assets?.[0].dataUrl, undefined);
  assert.equal(clean.flashcards[0].mastery, 'to-learn');
  assert.equal(clean.flashcards[0].sourceAsset?.dataUrl, undefined);
});

run('buildStudyGuidePrintHtml escapes metadata, includes A4 guards, and safely filters appendix figures', () => {
  assert.equal(buildPdfFilename('Fisiología: Sistema Nervioso / 2026'), 'Guia_Fisiologia_Sistema_Nervioso_2026');

  const html = buildStudyGuidePrintHtml({
    title: 'Neuro <script>alert(1)</script>',
    category: 'Medicina & Salud',
    depthLabel: 'Guía Completa (2x)',
    bodyHtml: '<h2>Sinapsis</h2><p>Texto limpio con <span class="katex">E=mc^2</span>.</p>',
    includeFigures: true,
    assets: [
      { id: 'img-ok', type: 'image', caption: 'Figura <b>segura</b>', dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', pageOrSlide: 3 },
      { id: 'img-bad', type: 'image', caption: 'Maliciosa', dataUrl: 'javascript:alert(1)' },
    ],
  });

  assert.equal(html.includes('<script>alert(1)</script>'), false);
  assert.equal(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), true);
  assert.equal(html.includes('javascript:alert(1)'), false);
  assert.equal(html.includes('@page'), true);
  assert.equal(html.includes('break-after: avoid'), true);
  assert.equal(html.includes('break-inside: avoid'), true);
  assert.equal(html.includes('Apéndice Visual: Figuras y Diagramas (1)'), true);
  assert.equal(html.includes('katex'), true);
});

run('markdownHeadingSanitizer strips nested/malformed hashes like 2.### while preserving C#, #1, Figura #1, and code blocks', () => {
  assert.equal(
    cleanHeadingDisplayText('2.### Clasificación y Criterios de Determinación del Conflicto Armado No Internacional'),
    '2. Clasificación y Criterios de Determinación del Conflicto Armado No Internacional'
  );
  assert.equal(cleanHeadingDisplayText('2. ### Subtema'), '2. Subtema');
  assert.equal(cleanHeadingDisplayText('### Título ###'), 'Título');
  assert.equal(cleanHeadingDisplayText('Introducción a C# y Figura #1'), 'Introducción a C# y Figura #1');

  const md = [
    '## 2.### Clasificación y Criterios de Determinación del Conflicto Armado No Internacional',
    '## 2. ### Subtema',
    '### ### Título ###',
    '##2.###Título',
    '2.### Clasificación',
    '##### Nivel 5',
    'Texto con #1 y Figura #1 y C# intactos.',
    '```python',
    '### comment inside code block stays untouched',
    '```',
  ].join('\n');

  const cleaned = sanitizeMarkdownHeadings(md);
  const lines = cleaned.split('\n');
  assert.equal(lines[0], '## 2. Clasificación y Criterios de Determinación del Conflicto Armado No Internacional');
  assert.equal(lines[1], '## 2. Subtema');
  assert.equal(lines[2], '### Título');
  assert.equal(lines[3], '## 2. Título');
  assert.equal(lines[4], '### 2. Clasificación');
  assert.equal(lines[5], '##### Nivel 5');
  assert.equal(lines[6], 'Texto con #1 y Figura #1 y C# intactos.');
  assert.equal(lines[8], '### comment inside code block stays untouched');

  const throughPreamble = stripExecutiveSummaryPreamble(
    '## 2.### Clasificación y Criterios de Determinación del Conflicto Armado No Internacional\n\nTexto académico válido.'
  );
  assert.equal(
    throughPreamble.startsWith('## 2. Clasificación y Criterios de Determinación del Conflicto Armado No Internacional'),
    true,
    `Unexpected preamble output: ${throughPreamble}`
  );
});

run('questionValidator rejects exact screenshot synthetic question & exam fallbacks, and generateKitQuestions returns []', () => {
  const screenshotBad = {
    id: 'q-renamed-legacy-1',
    type: 'multiple-choice',
    difficulty: 'easy',
    topic: 'Análisis cuantitativo',
    question: 'Repaso de Fundamentos: ¿A qué elemento hace referencia la siguiente propiedad?\n\n"principio fundamental de estudio en Dermatología"',
    options: [
      'parámetro de referencia',
      'estructura sistemática',
      'análisis cuantitativo',
      'marco conceptual',
    ],
    correctIndex: 2,
    explanation: 'Repaso verificado.',
  };
  assert.equal(isSyntheticMechanicalQuestion(screenshotBad), true);
  assert.notEqual(explainQuestionNonCompliance(screenshotBad), null);
  assert.equal(filterCompliantQuestions([screenshotBad]).length, 0);

  const badByIdOnly = {
    id: 'q-e-cyc-abc123',
    type: 'multiple-choice',
    difficulty: 'easy',
    topic: 'Acné',
    question: '¿Qué estructura participa en la formación del comedón cerrado en el acné vulgar?',
    options: ['Folículo pilosebáceo', 'Médula ósea', 'Glomérulo renal', 'Alvéolo pulmonar'],
    correctIndex: 0,
    explanation: 'El comedón se origina en la unidad pilosebácea.',
  };
  assert.equal(isSyntheticMechanicalQuestion(badByIdOnly), true);

  const badExamFallback = {
    id: 'q-custom-99',
    type: 'multiple-choice',
    difficulty: 'hard',
    topic: 'Dermatología',
    question: 'Respecto a Dermatología, ¿cuál de los siguientes enunciados es conceptualmente correcto?',
    options: [
      'El vitíligo se caracteriza por despigmentación cutánea.',
      'Inversión conceptual contradictoria sobre Dermatología.',
      'Interpretación tangencial sin respaldo científico o doctrinal.',
      'Afirmación genérica que altera el orden de causalidad.',
    ],
    correctIndex: 0,
    explanation: 'Fallback viejo.',
  };
  assert.equal(isSyntheticMechanicalQuestion(badExamFallback), true);
  assert.equal(filterCompliantQuestions([badExamFallback]).length, 0);

  const validDermAI = {
    id: 'q-pedagogical-derm-1',
    type: 'multiple-choice',
    difficulty: 'medium',
    topic: 'Patogenia del acné vulgar',
    question: '¿Cuál es el papel de Cutibacterium acnes dentro de la patogenia del acné inflamatorio?',
    options: [
      'Hidroliza triglicéridos del sebo en ácidos grasos libres proinflamatorios y activa TLR-2.',
      'Destruye directamente los melanocitos epidérmicos mediante anticuerpos IgG.',
      'Inhibe completamente la queratinización del infundíbulo folicular.',
      'Aumenta la producción de insulina pancreática en folículos pilosos.',
    ],
    correctIndex: 0,
    explanation: 'C. acnes promueve la inflamación mediante activación de TLR-2 y liberación de citocinas.',
  };
  assert.equal(isSyntheticMechanicalQuestion(validDermAI), false);
  assert.equal(filterCompliantQuestions([validDermAI]).length, 1);

  const mockKit: any = {
    id: 'kit-mock-derm',
    title: 'Acné y Vitíligo',
    category: 'Dermatología',
    sourceText: 'Texto corto de prueba sin estructura copulativa clara para el generador.',
    chunks: [],
    flashcards: [{ id: 'f1', term: 'Vitíligo', definition: 'Pérdida de melanocitos.', mastery: 'to-learn' }],
    questions: [],
    studyGuideMarkdown: '',
  };
  assert.deepEqual(generateKitQuestions(mockKit), []);
});

async function runAsyncSharePackageTests() {
  const samplePng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const sampleSvg = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="red"/></svg>');
  const assets = [
    { id: 'old-a1', type: 'image' as const, caption: 'Pixel PNG', dataUrl: samplePng, pageOrSlide: 1 },
    { id: 'old-a2', type: 'image' as const, caption: 'Vector SVG', dataUrl: sampleSvg, pageOrSlide: 2 },
  ];

  // 1. Pack & unpack roundtrip
  const packed = await packAssetsIntoZipParts(assets, 3_000_000);
  assert.equal(packed.parts.length, 1);
  assert.equal(packed.packedAssetCount, 2);
  assert.equal(packed.manifestAssetMeta[0].dataUrl, undefined);

  const unpacked = await unpackAssetZipParts(packed.parts);
  assert.equal(unpacked.length, 2);
  assert.ok(unpacked.find((a) => a.id === 'old-a1')?.dataUrl?.startsWith('data:image/png;base64,'));
  assert.ok(unpacked.find((a) => a.id === 'old-a2')?.dataUrl?.startsWith('data:image/svg+xml;base64,'));

  // 2. Offline .crkit build & parse roundtrip + reconstructBaseKitForRecipient
  const fullKit: any = {
    id: 'kit-origin-xyz',
    title: 'Inmunología Básica',
    category: 'Inmunología',
    description: 'Kit completo de prueba',
    icon: '🧬',
    color: 'emerald',
    sourceText: '',
    chunks: [
      { id: 'chk-1', chunkIndex: 0, text: 'La inmunidad innata actúa de forma inmediata.', tokenCount: 8, assetIds: ['old-a1'] },
      { id: 'chk-2', chunkIndex: 1, text: 'Los linfocitos B producen anticuerpos específicos.', tokenCount: 7, assetIds: ['old-a2'] },
    ],
    assets,
    flashcards: [
      { id: 'fc-orig-1', term: 'Inmunidad innata', definition: 'Primera línea de defensa', mastery: 'mastered', sourceAsset: { id: 'old-a1', type: 'image', dataUrl: samplePng } },
    ],
    questions: [{ id: 'q-old', question: 'Debe desaparecer', difficulty: 'hard', topic: 'Old', explanation: 'Old' }],
    studyGuideMarkdown: '# Guía que debe desaparecer',
    podcast: { id: 'pod-old', title: 'Old', duration: '4:00', hosts: [], dialogue: [] },
  };

  const { blob, fileName, stats } = await buildOfflineCrkitBlob(fullKit, 'Tester');
  assert.equal(fileName, 'Inmunologia_Basica.crkit');
  assert.equal(stats.assetCount, 2);
  assert.equal(stats.assetZipParts, 1);

  const parsed = await parseOfflineCrkitFile(blob);
  assert.equal(parsed.manifest.version, 3);
  assert.equal(parsed.manifest.baseOnly, true);
  assert.equal(parsed.unpackedAssets.length, 2);

  const reconstructed = reconstructBaseKitForRecipient(parsed.manifest.kit, parsed.unpackedAssets, { forceBaseOnly: true });
  assert.notEqual(reconstructed.id, 'kit-origin-xyz');
  assert.equal(reconstructed.isImported, true);
  assert.equal(reconstructed.questions.length, 0);
  assert.equal(reconstructed.studyGuideMarkdown, '');
  assert.equal(reconstructed.podcast, null);
  assert.equal(reconstructed.flashcards[0].mastery, 'to-learn');
  assert.equal(reconstructed.assets?.length, 2);
  assert.notEqual(reconstructed.assets?.[0].id, 'old-a1');
  assert.ok(reconstructed.assets?.[0].dataUrl?.startsWith('data:image/'));
  assert.equal(reconstructed.chunks?.[0].assetIds?.[0], reconstructed.assets?.[0].id);
  assert.equal(reconstructed.flashcards[0].sourceAsset?.id, reconstructed.assets?.[0].id);
  assert.equal(reconstructed.flashcards[0].sourceAsset?.dataUrl, undefined);
  assert.ok(reconstructed.sourceText?.includes('inmunidad innata'));

  // 3. Multi-part ZIP split under strict byte cap (3 x ~160 KB under 240 KB cap -> >= 2 parts)
  const makeSizedPngDataUrl = (seed: number, byteLen: number) => {
    const raw = new Uint8Array(byteLen);
    // PNG signature + deterministic pseudo-random bytes so STORE parts exceed 160 KB each
    raw[0] = 0x89; raw[1] = 0x50; raw[2] = 0x4e; raw[3] = 0x47;
    raw[4] = 0x0d; raw[5] = 0x0a; raw[6] = 0x1a; raw[7] = 0x0a;
    for (let i = 8; i < byteLen; i++) {
      raw[i] = (i * 31 + seed * 17) & 0xff;
    }
    return `data:image/png;base64,${Buffer.from(raw).toString('base64')}`;
  };

  const largeAssets = [
    { id: 'big-1', type: 'image' as const, caption: 'Grande 1', dataUrl: makeSizedPngDataUrl(1, 160_000), pageOrSlide: 1 },
    { id: 'big-2', type: 'image' as const, caption: 'Grande 2', dataUrl: makeSizedPngDataUrl(2, 160_000), pageOrSlide: 2 },
    { id: 'big-3', type: 'image' as const, caption: 'Grande 3', dataUrl: makeSizedPngDataUrl(3, 160_000), pageOrSlide: 3 },
  ];
  const multiCap = 240_000;
  const multiPacked = await packAssetsIntoZipParts(largeAssets, multiCap);
  assert.ok(multiPacked.parts.length >= 2, `Expected >= 2 ZIP parts, got ${multiPacked.parts.length}`);
  assert.equal(multiPacked.packedAssetCount, 3);
  for (let i = 0; i < multiPacked.parts.length; i++) {
    assert.ok(
      multiPacked.parts[i].length <= multiCap,
      `Part ${i + 1} (${multiPacked.parts[i].length}) exceeds cap ${multiCap}`
    );
  }
  const multiUnpacked = await unpackAssetZipParts(multiPacked.parts);
  assert.equal(multiUnpacked.length, 3);
  assert.equal(multiUnpacked.find((a) => a.id === 'big-1')?.dataUrl, largeAssets[0].dataUrl);
  assert.equal(multiUnpacked.find((a) => a.id === 'big-2')?.dataUrl, largeAssets[1].dataUrl);
  assert.equal(multiUnpacked.find((a) => a.id === 'big-3')?.dataUrl, largeAssets[2].dataUrl);

  console.log('PASS: async share package (.zip split + multiparte + .crkit + reconstructBaseKitForRecipient) roundtrip');
}

await runAsyncSharePackageTests();
if (!process.exitCode) {
  console.log('\nALL FULL AUDIT REGRESSION TESTS PASSED');
}
