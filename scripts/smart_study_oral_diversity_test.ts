import assert from 'node:assert/strict';
import type { DocumentChunk, Question, StudyKit } from '../src/types';
import {
  partitionDocumentIntoSections,
  mergeSectionsForInitialBatch,
  selectUncoveredSectionAndChunks,
  buildContextualDocumentBrief,
  stripNonAcademicSlideNoise,
  isQuestionGroundedInSourceText,
  parseCorrectIndex,
  selectTargetedDocumentChunks,
  mergeRecalibratedLevelQuestions,
  computeSpreadSectionOrder,
  buildPerQuestionChunkPlan,
  safeParseAIJSON,
} from '../src/services/aiService';
import {
  areQuestionsSemanticallyDuplicate,
  deduplicateAndDiversifyQuestions,
  interleaveQuestionsBySectionAndChunk,
  calculateInterleavingPenalty,
  deriveGranularSubtopic,
  extractQuestionStemTokens,
  extractQuestionSemanticTokens,
} from '../src/engine/topicInterleaving';
import {
  isQuestionCompliantWithStandard,
  filterCompliantQuestions,
  repairQuestionStructure,
  isNonAcademicMetaTrivia,
  detectAnswerExplanationContradiction,
} from '../src/utils/questionValidator';
import {
  extractSessionPreferences,
  resolveOralTargetSection,
  splitForSpeechAdaptive,
} from '../src/engine/oralSessionPlanner';
import {
  cleanOcrOutputText,
  shouldInvertForDarkSlide,
} from '../src/services/ocrService';
import {
  DEFAULT_SMART_STUDY_TYPE_FILTERS,
  cleanSectionTitleLabel,
  computeDynamicChunkCap,
  scoreMatchingAttempt,
  scoreMultiSelectAttempt,
  scoreOrderingAttempt,
  classifyShortAnswerStatus,
  createDeterministicDerangedOrder,
  computeLevelProgressSummary,
  resolveAdaptiveDifficultyForMode,
  getQuestionFilterCategory,
  isQuestionAllowedByFilters,
  filterQuestionsByTypeFilters,
  hasDuplicateOrGenericSectionTitles,
} from '../src/engine/smartStudyPlanner';

function makeChunks(count: number, bodySize: number = 420): DocumentChunk[] {
  return Array.from({ length: count }, (_, idx) => {
    const page = idx + 1;
    const filler = `Contenido técnico detallado del bloque ${page} sobre fisiopatología, criterios y manejo clínico. `.repeat(
      Math.max(1, Math.ceil(bodySize / 95))
    );
    return {
      id: `chk-${idx}`,
      chunkIndex: idx,
      heading: `Tema ${page}: Concepto_${page}`,
      text: `${filler.slice(0, bodySize)} MARCADOR_FINAL_CHUNK_${page}`,
      tokenCount: Math.ceil(bodySize / 4),
      pageOrSlide: page,
    };
  });
}

function makeQuestion(id: string, chunkId: string, diff: 'easy' | 'medium' | 'hard', topic: string): Question {
  return {
    id,
    type: 'multiple-choice',
    difficulty: diff,
    topic,
    question: `¿Cuál es la característica central de ${topic} según el esquema clínico?`,
    options: [
      `Mecanismo primario validado de ${topic} con evidencia funcional`,
      `Alteración secundaria inespecífica sin relación causal directa`,
      `Hallazgo tardío excepcional restringido a estadios terminales`,
      `Respuesta compensatoria transitoria sin impacto diagnóstico real`,
    ],
    correctIndex: 0,
    explanation: `Explicación fundamentada sobre ${topic}.`,
    sourceChunkId: chunkId,
    sourcePageOrSlide: Number(chunkId.replace('chk-', '')) + 1,
  };
}

// 1. partitionDocumentIntoSections: dynamic scaling (>6 sections) and tail chunk preservation (>16k chars)
{
  const longChunks = makeChunks(36, 400);
  const dynamicSections = partitionDocumentIntoSections(longChunks);
  assert.ok(
    dynamicSections.length > 6 && dynamicSections.length <= 12,
    `Se esperaban entre 7 y 12 secciones dinámicas para 36 chunks, obtuvo ${dynamicSections.length}`
  );
  assert.equal(dynamicSections[0].chunks[0].id, 'chk-0');
  const lastSec = dynamicSections[dynamicSections.length - 1];
  assert.equal(lastSec.chunks[lastSec.chunks.length - 1].id, 'chk-35');

  // Huge single section (> 16,000 chars): tail chunks must not be dropped silently
  const hugeChunks = makeChunks(20, 1800); // ~36,000 chars total across 20 chunks
  const fewSections = partitionDocumentIntoSections(hugeChunks, '', 3); // ~7 chunks per section -> > 12k chars + metadata
  const hugeSection = fewSections[0];
  const lastChunkInFirstSection = hugeSection.chunks[hugeSection.chunks.length - 1];
  assert.ok(
    hugeSection.text.includes(`MARCADOR_FINAL_CHUNK_${lastChunkInFirstSection.pageOrSlide}`),
    'La última porción de una sección extensa debe conservarse mediante muestreo estratificado en lugar de truncarse al inicio'
  );
  console.log('✓ 1. partitionDocumentIntoSections escala dinámicamente y evita truncar finales de secciones grandes');
}

// 2. selectUncoveredSectionAndChunks: per-level & cross-level coverage + untouched chunk priority
{
  const chunks = makeChunks(16, 300);
  const sections = partitionDocumentIntoSections(chunks); // 4 secciones de 4 chunks cada una
  assert.equal(sections.length, 4);

  // Nivel 'easy' cubre únicamente la sección 1 (chunks 0 y 1); secciones 2, 3 y 4 están vacías en 'easy'
  const existingQuestions: Question[] = [
    makeQuestion('q-e1', 'chk-0', 'easy', 'Tema 1: Concepto_1'),
    makeQuestion('q-e2', 'chk-1', 'easy', 'Tema 2: Concepto_2'),
    // Nivel 'medium' ya cubrió la sección 2 (chunks 4 y 5), por lo que en desempate dentro de 'easy' debe preferir sección 3 o 4 primero
    makeQuestion('q-m1', 'chk-4', 'medium', 'Tema 5: Concepto_5'),
    makeQuestion('q-m2', 'chk-5', 'medium', 'Tema 6: Concepto_6'),
  ];

  const selForEasy = selectUncoveredSectionAndChunks(sections, existingQuestions, 'easy');
  assert.ok(
    selForEasy.section.index === 3 || selForEasy.section.index === 4,
    `Para nivel 'easy' con sec 1 cubierta y sec 2 ya cubierta en 'medium', debió priorizar sec 3 o 4, obtuvo sec ${selForEasy.section.index}`
  );
  assert.ok(
    selForEasy.prioritizedText.includes('FRAGMENTO PRIORITARIO SIN EVALUAR'),
    'Los fragmentos aún sin preguntas deben etiquetarse como FRAGMENTO PRIORITARIO SIN EVALUAR'
  );

  // Cuando sec 1 tiene menos cobertura en 'hard' (0 en 'hard', aunque tenga 2 en 'easy'),
  // el selector en nivel 'hard' aún cubre sec 1 en 'hard' si 2, 3 y 4 ya tienen preguntas en 'hard'
  const hardHeavyExceptSec1 = [
    ...existingQuestions,
    makeQuestion('q-h2', 'chk-4', 'hard', 'Tema 5: Concepto_5'),
    makeQuestion('q-h3', 'chk-8', 'hard', 'Tema 9: Concepto_9'),
    makeQuestion('q-h4', 'chk-12', 'hard', 'Tema 13: Concepto_13'),
  ];
  const selForHard = selectUncoveredSectionAndChunks(sections, hardHeavyExceptSec1, 'hard');
  assert.equal(selForHard.section.index, 1, 'Cada nivel debe garantizar cobertura propia de las secciones faltantes en ese nivel');
  console.log('✓ 2. selectUncoveredSectionAndChunks equilibra cobertura por nivel, global y por fragmentos intactos');
}

// 3. short-answer compliance in questionValidator
{
  const validShortAnswer: Question = {
    id: 'q-sa-1',
    type: 'short-answer',
    difficulty: 'medium',
    topic: 'Criterios Diagnósticos',
    question: '¿Qué umbral de hemoglobina glicosilada (HbA1c) establece el diagnóstico de diabetes mellitus y por qué refleja el control trimestral?',
    options: [],
    correctIndex: 0,
    idealAnswer: 'El criterio diagnóstico es una HbA1c igual o mayor a 6.5%, y refleja el promedio glucémico de los últimos 2 a 3 meses debido a la vida media de los eritrocitos.',
    keyPoints: ['HbA1c >= 6.5%', 'Vida media eritrocitaria de 90 a 120 días'],
    explanation: 'Fundamento basado en glicación no enzimática de la hemoglobina.',
  };
  assert.equal(isQuestionCompliantWithStandard(validShortAnswer), true);
  assert.equal(filterCompliantQuestions([validShortAnswer]).length, 1);
  console.log('✓ 3. Preguntas short-answer con respuesta modelo y puntos clave cumplen validación estricta');
}

// 4. extractSessionPreferences: persistence + contradiction replacement + reset
{
  let prefs = extractSessionPreferences('Por favor explícame más a fondo y con ejemplos prácticos', []);
  assert.equal(prefs.length, 2);
  assert.ok(prefs.some(p => p.includes('amplias')));
  assert.ok(prefs.some(p => p.includes('ejemplos')));

  // Nuevo turno neutro NO borra preferencias previas
  prefs = extractSessionPreferences('Listo, continuemos con la siguiente pregunta', prefs);
  assert.equal(prefs.length, 2, 'Las preferencias deben persistir entre turnos neutros');

  // Preferencia contradictoria reemplaza la anterior del mismo grupo sin duplicar
  prefs = extractSessionPreferences('Ahora sé más breve y hazlo más difícil', prefs);
  assert.ok(!prefs.some(p => p.includes('amplias')), 'La directiva breve debe reemplazar la directiva amplia');
  assert.ok(prefs.some(p => p.includes('breves')));
  assert.ok(prefs.some(p => p.includes('ejemplos')), 'La directiva de ejemplos debe conservarse al cambiar profundidad');
  assert.ok(prefs.some(p => p.includes('Elevar la exigencia')));

  // Restablecer estilo limpia todo
  prefs = extractSessionPreferences('Olvida mis preferencias por ahora', prefs);
  assert.equal(prefs.length, 0);
  console.log('✓ 4. extractSessionPreferences persiste preferencias, resuelve contradicciones y permite reinicio');
}

// 5. resolveOralTargetSection: explicit jump + automatic uncovered rotation
{
  const chunks = makeChunks(16, 250);
  const sections = partitionDocumentIntoSections(chunks); // 4 secciones

  const jumpedByNum = resolveOralTargetSection(sections, 'Pasemos a la sección 3 por favor', 0, [0], 1, false);
  assert.equal(jumpedByNum.jumpedByUser, true);
  assert.equal(jumpedByNum.sectionIdx, 2);

  const jumpedByEnd = resolveOralTargetSection(sections, 'Vamos al final del documento', 0, [0], 1, false);
  assert.equal(jumpedByEnd.jumpedByUser, true);
  assert.equal(jumpedByEnd.sectionIdx, 3);

  const autoRotated = resolveOralTargetSection(sections, 'Continuemos', 0, [0, 1], 2, false);
  assert.equal(autoRotated.rotatedAutomatically, true);
  assert.equal(autoRotated.sectionIdx, 2, 'Al rotar automáticamente debe elegir una sección no cubierta');
  console.log('✓ 5. resolveOralTargetSection detecta saltos explícitos y rota automáticamente a secciones no cubiertas');
}

// 6. splitForSpeechAdaptive: retains long clear explanations without 6-chunk truncation
{
  const sentences = Array.from(
    { length: 10 },
    (_, i) => `Oración número ${i + 1} con explicación clínica detallada y un ejemplo aplicado sobre el mecanismo fisiológico número ${i + 1}.`
  ).join(' ');

  const chunks = splitForSpeechAdaptive(sentences);
  assert.ok(chunks.length >= 2);
  assert.ok(chunks[0].includes('Oración número 1'), 'La primera frase debe aislarse para arranque <1s');
  const rejoined = chunks.join(' ');
  assert.ok(rejoined.includes('Oración número 10'), 'No debe truncar explicaciones extensas al superar 6 frases/bloques');
  console.log('✓ 6. splitForSpeechAdaptive conserva explicaciones completas sin recortar a 6 bloques');
}

// 7. mergeSectionsForInitialBatch: caps initial API calls while preserving 100% sections/chunks within <=9000 chars
{
  const longChunks = makeChunks(40, 600);
  const fullSections = partitionDocumentIntoSections(longChunks); // 10 secciones
  assert.equal(fullSections.length, 10);

  const merged = mergeSectionsForInitialBatch(fullSections, 6);
  assert.equal(merged.length, 6, 'Debe consolidar 10 secciones en exactamente 6 macro-bloques para cuidar TPM');

  const totalMergedChunks = merged.reduce((sum, s) => sum + s.chunks.length, 0);
  assert.equal(totalMergedChunks, 40, 'Los 6 macro-bloques deben conservar todos los chunks sin omitir ninguno');
  assert.equal(merged[0].chunks[0].id, 'chk-0');
  assert.equal(merged[5].chunks[merged[5].chunks.length - 1].id, 'chk-39');

  for (const s of merged) {
    assert.ok(s.text.length <= 9000, `Macro-sección ${s.index} excedió presupuesto TPM de 9000 chars: ${s.text.length}`);
  }
  assert.ok(
    merged[5].text.includes('MARCADOR_FINAL_CHUNK_40'),
    'El último macro-bloque debe conservar el marcador final del documento'
  );
  console.log('✓ 7. mergeSectionsForInitialBatch protege cuotas (<=6 bloques, <=9000 chars) abarcando 100% de chunks');
}

// 8. buildContextualDocumentBrief: compact TPM budget (<=6500 chars), full section index, no active-section duplicate chunks
{
  const chunks = makeChunks(24, 900);
  chunks[20] = {
    ...chunks[20],
    heading: 'Eje Renina Angiotensina Aldosterona',
    text: `${chunks[20].text} Mecanismo especifico de la aldosterona sobre el tubulo colector.`,
  };
  const sections = partitionDocumentIntoSections(chunks);
  const activeSection = sections[0];
  const kit: StudyKit = {
    id: 'kit-brief-test',
    title: 'Fisiología Integral',
    category: 'Medicina',
    createdAt: Date.now(),
    sourceType: 'text',
    sourceText: chunks.map(c => c.text).join('\n\n'),
    studyGuideMarkdown: 'Guía resumen '.repeat(500),
    chunks,
    questions: [],
    flashcards: [],
    summary: 'Resumen',
  };

  const query = `Concepto_${activeSection.chunks[0].pageOrSlide} aldosterona tubulo colector`;
  const brief = buildContextualDocumentBrief(kit, query, activeSection);

  assert.ok(brief.length <= 6500, `Brief oral demasiado largo para presupuesto TPM: ${brief.length}`);
  assert.ok(brief.includes(`• ${sections.length}/${sections.length}`), 'El índice debe incluir hasta la última sección');
  assert.ok(
    brief.includes(`Pág/Diap ${chunks[20].pageOrSlide}`),
    'Debe recuperar fragmentos externos relevantes a la consulta aunque pertenezcan al final del documento'
  );
  const externalBlock = brief.split('FRAGMENTOS EXTERNOS RELEVANTES:')[1]?.split('---')[0] || '';
  assert.ok(
    !externalBlock.includes(`Pág/Diap ${activeSection.chunks[0].pageOrSlide}\n`),
    'No debe duplicar en fragmentos externos un chunk que ya viene en la sección activa'
  );
  console.log('✓ 8. buildContextualDocumentBrief acota tokens (<=6500 chars), lista todo el documento y evita duplicar chunks');
}

// 9. Filtro estricto contra truncamiento de comillas y preguntas triviales de diapositivas/agradecimiento
{
  const brokenScreenshotQ: Question = {
    id: 'q-bug-screenshot',
    type: 'true-false',
    difficulty: 'easy',
    topic: 'Posición secuencial de la diapositiva de agradecimiento',
    question: '"La sección titulada"',
    options: ['Verdadero', 'Falso'],
    correctIndex: 0,
    explanation: 'Explicación de prueba.',
  };
  assert.equal(isNonAcademicMetaTrivia(brokenScreenshotQ.question, brokenScreenshotQ.topic), true);
  assert.equal(isQuestionCompliantWithStandard(brokenScreenshotQ), false);
  assert.equal(filterCompliantQuestions([brokenScreenshotQ]).length, 0);

  // Afirmación V/F válida con comillas internas NO debe ser amputada por repairQuestionStructure
  const validQuotedTF: Question = {
    id: 'q-valid-quoted-tf',
    type: 'true-false',
    difficulty: 'medium',
    topic: 'Semiología Abdominal',
    question: 'El signo de "Murphy positivo" orienta hacia colecistitis aguda durante la palpación del hipocondrio derecho.',
    options: ['Verdadero', 'Falso'],
    correctIndex: 0,
    explanation: 'Dolor e interrupción inspiratoria al palpar el punto cístico.',
  };
  const repairedValid = repairQuestionStructure(validQuotedTF);
  assert.ok(
    repairedValid.question.includes('colecistitis aguda'),
    `repairQuestionStructure no debe truncar una afirmación válida por tener comillas internas: ${repairedValid.question}`
  );
  assert.equal(filterCompliantQuestions([validQuotedTF]).length, 1);

  // Preguntas triviales de portada/bibliografía/agradecimiento deben filtrarse en cualquier formato
  const metaMc: Question = {
    id: 'q-meta-mc',
    type: 'multiple-choice',
    difficulty: 'easy',
    topic: 'Bibliografía final',
    question: '¿En qué número de diapositiva aparece la sección titulada "Muchas gracias" al cierre de la presentación?',
    options: ['Diapositiva 24', 'Diapositiva 12', 'Diapositiva 18', 'Diapositiva 2'],
    correctIndex: 0,
    explanation: 'Referencia estructural.',
  };
  const metaShort: Question = {
    id: 'q-meta-sa',
    type: 'short-answer',
    difficulty: 'easy',
    topic: 'Índice del documento',
    question: 'Menciona qué elementos componen la portada de la presentación académica.',
    options: [],
    correctIndex: 0,
    idealAnswer: 'Título, nombre de los autores y fecha de exposición.',
    keyPoints: ['Título', 'Autores'],
    explanation: 'Portada formal.',
  };
  assert.equal(filterCompliantQuestions([metaMc, metaShort]).length, 0);

  // Screenshots 2 y 3: referencias ciegas a gráficos / secciones numeradas y diapositiva final "GRACIAS"
  const blindVisualSectionQ: Question = {
    id: 'q-bug-screenshot-2',
    type: 'true-false',
    difficulty: 'medium',
    topic: 'Anomalías Vasculares',
    question: '"Los gráficos visuales de la sección 10 representan la progresión lineal y constante del tamaño de la lesión vascular a lo largo de toda la infancia, sin fases de estancamiento."',
    options: ['Verdadero', 'Falso'],
    correctIndex: 1,
    explanation: 'Prueba de referencia ciega a gráficos.',
  };
  assert.equal(isQuestionCompliantWithStandard(blindVisualSectionQ), false);
  assert.equal(filterCompliantQuestions([blindVisualSectionQ]).length, 0);

  const graciasFinalSlideQ: Question = {
    id: 'q-bug-screenshot-3',
    type: 'multiple-choice',
    difficulty: 'easy',
    topic: 'Función comunicativa de la diapositiva final',
    question: '¿Cuál es la función principal de la sección que contiene únicamente la palabra "GRACIAS" al final de una presentación académica?',
    options: [
      'Servir como espacio para que el público formule preguntas finales',
      'Resumir los puntos clave de la presentación para repaso',
      'Mostrar las referencias bibliográficas utilizadas en el trabajo',
      'Indicar el fin de la exposición y agradecer la atención del auditorio',
    ],
    correctIndex: 3,
    explanation: 'Meta-pregunta de cierre.',
  };
  assert.equal(isQuestionCompliantWithStandard(graciasFinalSlideQ), false);
  assert.equal(filterCompliantQuestions([graciasFinalSlideQ]).length, 0);

  // Nuevas capturas del usuario (Diapositiva 9, gráficos 9 y 10, ejes X/Y inventados, una sección GRACIAS y alucinación bioquímica)
  const slide9StructureQ: Question = {
    id: 'q-bug-slide9',
    type: 'multiple-choice',
    difficulty: 'easy',
    topic: 'Naturaleza del contenido de la Diapositiva 9',
    question: '¿Qué tipo de elemento principal se identifica como el contenido central de la sección 9 según la descripción de su estructura?',
    options: [
      'Un bloque de texto extenso con bibliografía',
      'Una tabla de datos numéricos compleja',
      'Un esquema o gráfico visual',
      'Una imagen fotográfica de alta resolución',
    ],
    correctIndex: 2,
    explanation: 'Basado en marcador visual.',
  };
  const graphs910Q: Question = {
    id: 'q-bug-graphs-9-10',
    type: 'multiple-choice',
    difficulty: 'medium',
    topic: 'Anomalías Vasculares',
    question: '¿Cuál es la función principal de los esquemas y gráficos visuales 9 y 10 para el estudio de las lesiones vasculares cutáneas?',
    options: [
      'Listar las contraindicaciones farmacológicas de los tratamientos tópicos',
      'Proporcionar una representación gráfica simplificada de la morfología y la evolución temporal de las lesiones',
      'Mostrar exclusivamente los resultados de biopsias histológicas con tinciones específicas',
      'Detallar la anatomía microscópica de los capilares en alta resolución',
    ],
    correctIndex: 1,
    explanation: 'Referencia a gráficos no visibles.',
  };
  const inventedChartAxesQ: Question = {
    id: 'q-bug-axes',
    type: 'multiple-choice',
    difficulty: 'medium',
    topic: 'Interpretación de gráficos de evolución temporal',
    question: 'Un gráfico clínico muestra el tamaño de una lesión vascular en el eje Y y la edad del paciente en el eje X. La curva inicia con una pendiente pronunciada, se aplanan gradualmente y se vuelve horizontal en la adolescencia. ¿Qué patrón de progresión biológica describe fielmente esta trayectoria gráfica?',
    options: [
      'Crecimiento exponencial incontrolado',
      'Expansión acelerada inicial seguida de una fase de estancamiento o maduración donde el tamaño se estabiliza',
      'Crecimiento lineal constante',
      'Reducción progresiva continua',
    ],
    correctIndex: 1,
    explanation: 'Gráfico sintético.',
  };
  const unaSeccionGraciasQ: Question = {
    id: 'q-bug-una-gracias',
    type: 'multiple-choice',
    difficulty: 'easy',
    topic: 'Cierre de exposición',
    question: '¿Cuál es la función principal de una sección que contiene únicamente la palabra "GRACIAS" al final de una presentación académica?',
    options: [
      'Indicar el fin de la exposición y agradecer la atención del público',
      'Presentar las conclusiones finales y los resultados estadísticos clave',
      'Mostrar los datos de contacto del autor para futuras colaboraciones',
      'Servir como espacio para listar las referencias bibliográficas completas del trabajo',
    ],
    correctIndex: 0,
    explanation: 'Pregunta de cierre.',
  };
  const offTopicBiochemSlide9Q: Question = {
    id: 'q-bug-biochem-slide9',
    type: 'multiple-choice',
    difficulty: 'medium',
    topic: 'Identificación de contenido visual en Diapositiva 9',
    question: 'En una clase de bioquímica, la sección 9 muestra un esquema con flechas y recuadros que describen la secuencia de reacciones de la glucólisis. ¿Qué tipo de representación gráfica predomina como contenido principal 9?',
    options: [
      'Una tabla comparativa de enzimas y sus Km',
      'Una fotografía de tejido hepático',
      'Un diagrama de flujo que conecta los pasos metabólicos',
      'Una lista numerada de los sustratos involucrados',
    ],
    correctIndex: 2,
    explanation: 'Alucinación fuera de materia.',
  };
  assert.equal(
    filterCompliantQuestions([slide9StructureQ, graphs910Q, inventedChartAxesQ, unaSeccionGraciasQ, offTopicBiochemSlide9Q]).length,
    0,
    'Debe rechazar las 5 variantes nuevas de las capturas'
  );

  // Preguntas legítimas con términos numerados médicos/legales o "tabla periódica" / "imagen clínica" SÍ deben pasar
  const legitimateDomainQs: Question[] = [
    {
      id: 'q-valid-nyha',
      type: 'multiple-choice',
      difficulty: 'medium',
      topic: 'Cardiología Clínica',
      question: 'En la insuficiencia cardíaca estadio 3 de la clasificación funcional, ¿qué hallazgo caracteriza la limitación física del paciente?',
      options: [
        'Limitación marcada de la actividad física, asintomático en reposo',
        'Sin limitación para la actividad física ordinaria',
        'Síntomas graves incluso en reposo absoluto',
        'Ausencia total de disnea ante esfuerzos intensos',
      ],
      correctIndex: 0,
      explanation: 'Criterio clínico estándar.',
    },
    {
      id: 'q-valid-art15',
      type: 'multiple-choice',
      difficulty: 'medium',
      topic: 'Derecho Constitucional',
      question: 'Según el artículo 15 del reglamento disciplinario vigente, ¿qué principio rige la proporcionalidad de las sanciones?',
      options: [
        'La sanción debe corresponder con la gravedad de la falta acreditada',
        'Toda falta menor implica destitución automática',
        'No se requiere audiencia previa del sancionado',
        'Las sanciones son retroactivas sin excepción',
      ],
      correctIndex: 0,
      explanation: 'Principio de proporcionalidad.',
    },
    {
      id: 'q-valid-tabla-imagen',
      type: 'true-false',
      difficulty: 'easy',
      topic: 'Química y Semiología',
      question: 'En la tabla periódica moderna los elementos del grupo 17 presentan alta electronegatividad y forman haluros con metales alcalinos.',
      options: ['Verdadero', 'Falso'],
      correctIndex: 0,
      explanation: 'Propiedad periódica de los halógenos.',
    },
  ];
  assert.equal(filterCompliantQuestions(legitimateDomainQs).length, 3);

  // partitionDocumentIntoSections omite diapositivas de agradecimiento, "GRACIAS", vacías y bibliografía cuando existen chunks reales
  const chunksWithNoise: DocumentChunk[] = [
    ...makeChunks(4, 300),
    {
      id: 'chk-gracias',
      chunkIndex: 4,
      heading: 'Muchas Gracias',
      text: '¡Muchas gracias por su atención! ¿Preguntas?',
      tokenCount: 10,
      pageOrSlide: 5,
    },
    {
      id: 'chk-pptx-gracias',
      chunkIndex: 5,
      heading: 'Diapositiva 24: GRACIAS',
      text: '## Diapositiva 24: GRACIAS\nGRACIAS',
      tokenCount: 6,
      pageOrSlide: 24,
    },
    {
      id: 'chk-pptx-empty-visual',
      chunkIndex: 6,
      heading: 'Diapositiva 10',
      text: '## Diapositiva 10: Diapositiva 10\n[Diapositiva con esquema/gráfico visual]',
      tokenCount: 10,
      pageOrSlide: 10,
    },
    {
      id: 'chk-bib',
      chunkIndex: 7,
      heading: 'Bibliografía',
      text: 'Harrison Principios de Medicina Interna, 21a edición. Guía clínica OMS 2024.',
      tokenCount: 18,
      pageOrSlide: 6,
    },
  ];
  const filteredSections = partitionDocumentIntoSections(chunksWithNoise);
  const allChunkIds = filteredSections.flatMap(s => s.chunks.map(c => c.id));
  assert.ok(!allChunkIds.includes('chk-gracias'), 'Debe omitir la diapositiva de agradecimiento');
  assert.ok(!allChunkIds.includes('chk-pptx-gracias'), 'Debe omitir la diapositiva con solo GRACIAS');
  assert.ok(!allChunkIds.includes('chk-pptx-empty-visual'), 'Debe omitir marcadores visuales vacíos de PPTX');
  assert.ok(!allChunkIds.includes('chk-bib'), 'Debe omitir la diapositiva de bibliografía');
  console.log('✓ 9. Filtro bloquea truncamientos, gráficos ciegos, secciones numeradas, diapositiva GRACIAS y preserva términos médicos/legales válidos');
}

// 10. Utilidades del servicio OCR (inversión de diapositivas oscuras y limpieza de texto)
{
  assert.equal(shouldInvertForDarkSlide(35), true, 'Fondo oscuro (<115) debe invertirse para OCR');
  assert.equal(shouldInvertForDarkSlide(210), false, 'Fondo claro (>=115) no debe invertirse');
  const cleaned = cleanOcrOutputText('  Anomalía   vas-\n  cular\n\n\n  y  hemangioma  \n  infantil ');
  assert.equal(cleaned, 'Anomalía vascular\n\ny hemangioma \ninfantil');
  console.log('✓ 10. Utilidades OCR detectan fondos oscuros y limpian cortes silábicos/espacios');
}

// 11. Limpieza de marcadores heredados de diapositivas y bloqueo de alucinaciones fuera de materia
{
  const noisyRawText = [
    '## Diapositiva 9: Diapositiva 9\n[Diapositiva con esquema/gráfico visual]',
    '## Diapositiva 10: Hemangioma Infantil\nEl hemangioma infantil es el tumor vascular benigno más frecuente en pediatría, caracterizado por una fase proliferativa rápida seguida de involución espontánea y respuesta clínica favorable al propranolol oral. Las malformaciones capilares, venosas y linfáticas crecen de manera proporcional al niño sin regresión espontánea, diferenciándose histológicamente mediante marcadores endoteliales como GLUT-1.',
    '## Diapositiva 24: GRACIAS\nGRACIAS',
  ].join('\n\n');

  const cleanedText = stripNonAcademicSlideNoise(noisyRawText);
  assert.ok(!cleanedText.includes('[Diapositiva con esquema/gráfico visual]'), 'Debe limpiar el placeholder visual');
  assert.ok(!/Diapositiva 9/i.test(cleanedText), 'Debe limpiar diapositiva 9 vacía');
  assert.ok(!/GRACIAS/i.test(cleanedText), 'Debe limpiar diapositiva 24 GRACIAS');
  assert.ok(cleanedText.includes('GLUT-1'), 'Debe conservar íntegramente el contenido médico real');

  const rawFallbackSections = partitionDocumentIntoSections(undefined, noisyRawText);
  const joinedSections = rawFallbackSections.map(s => s.text).join('\n');
  assert.ok(!joinedSections.includes('[Diapositiva con esquema/gráfico visual]'));
  assert.ok(!/GRACIAS/i.test(joinedSections));

  const biochemHallucination: Question = {
    id: 'q-offtopic-biochem',
    type: 'multiple-choice',
    difficulty: 'medium',
    topic: 'Metabolismo de carbohidratos',
    question: '¿Qué enzima alostérica regula el paso limitante de la glucólisis hepática convirtiendo la fructosa-6-fosfato en fructosa-1,6-bisfosfato?',
    options: ['Fosfofructoquinasa-1', 'Hexoquinasa', 'Piruvato deshidrogenasa', 'Glucógeno fosforilasa'],
    correctIndex: 0,
    explanation: 'Bioquímica del metabolismo glucídico.',
  };
  assert.equal(
    isQuestionGroundedInSourceText(biochemHallucination, cleanedText),
    false,
    'Debe bloquear alucinación bioquímica dentro de un documento de dermatología pediátrica'
  );

  const validDermQ: Question = {
    id: 'q-valid-derm',
    type: 'multiple-choice',
    difficulty: 'medium',
    topic: 'Tumores y malformaciones vasculares',
    question: '¿Qué marcador endotelial permite diferenciar un hemangioma infantil en fase proliferativa de una malformación capilar?',
    options: ['GLUT-1 positivo en el hemangioma infantil', 'Ausencia de proliferación endotelial', 'Calcificación ósea primaria', 'Elevación aislada de amilasa sérica'],
    correctIndex: 0,
    explanation: 'Inmunohistoquímica diagnóstica.',
  };
  assert.equal(
    isQuestionGroundedInSourceText(validDermQ, cleanedText),
    true,
    'Debe aprobar preguntas realmente ancladas al contenido dermatológico del documento'
  );
  console.log('✓ 11. Limpieza de marcadores visuales heredados y guardia anti-alucinación fuera de materia verificadas');
}

// 12. Auditoría profunda de repairQuestionStructure y filterCompliantQuestions
{
  // 12a. Si se elimina una opción comodín antes de correctIndex, remapea el índice exacto y no lo corre a un distractor
  const shiftSafeQ: Question = {
    id: 'q-shift-safe',
    type: 'multiple-choice',
    difficulty: 'medium',
    topic: 'Dermatología Pediátrica',
    question: '¿Cuál es el marcador inmunohistoquímico específico del hemangioma infantil?',
    options: ['Opción A', 'GLUT-1 positivo', 'Desmina negativa', 'S-100 positivo'],
    correctIndex: 1,
    explanation: 'GLUT-1 diferencia hemangiomas de malformaciones.',
  };
  const repairedShiftSafe = repairQuestionStructure(shiftSafeQ);
  assert.equal(repairedShiftSafe.correctIndex, 0, 'Debe remapear correctIndex de 1 -> 0 al eliminar Opción A');
  assert.equal(repairedShiftSafe.options?.[repairedShiftSafe.correctIndex], 'GLUT-1 positivo');

  // 12b. Si la propia opción correcta era comodín, debe rechazarse en lugar de desplazar la respuesta al distractor
  const corruptedAnswerQ: Question = {
    id: 'q-corrupt-correct',
    type: 'multiple-choice',
    difficulty: 'medium',
    topic: 'Dermatología Pediátrica',
    question: '¿Cuál es el tratamiento inicial de los hemangiomas ulcerados?',
    options: ['Opción A', 'Observación expectante sin medidas locales', 'Radioterapia superficial', 'Resección radical inmediata'],
    correctIndex: 0,
    explanation: 'Error de comodín en respuesta correcta.',
  };
  assert.equal(
    filterCompliantQuestions([corruptedAnswerQ]).length,
    0,
    'No debe marcar como correcta una alternativa falsa cuando el índice original apuntaba a un comodín eliminado'
  );

  // 12c. Preservar viñetas clínicas e instrucciones declarativas sin envolverlas mecánicamente
  const vignetteQ: Question = {
    id: 'q-vignette-preserve',
    type: 'multiple-choice',
    difficulty: 'hard',
    topic: 'Cardiopatía Isquémica',
    question: 'Un paciente de 54 años acude a urgencias con dolor torácico opresivo irradiado a mandíbula y elevación del ST en derivaciones anteriores. Señala la conducta prioritaria.',
    options: [
      'Reperfusión coronaria inmediata mediante angioplastia primaria',
      'Alta hospitalaria con seguimiento ambulatorio en 3 meses',
      'Administración aislada de vitaminas orales',
      'Reposo sin monitorización electrocardiográfica',
    ],
    correctIndex: 0,
    explanation: 'SCACEST requiere reperfusión urgente.',
  };
  const repairedVignette = repairQuestionStructure(vignetteQ);
  assert.ok(
    !repairedVignette.question.startsWith('¿Cuál de las siguientes opciones describe con mayor precisión a'),
    `No debe deformar viñetas largas con plantilla automática: ${repairedVignette.question}`
  );

  // 12d. Rechazo de ruido/meta-trivia en otros formatos (drag-drop, matching, short-answer, options) y errores lógicos
  const metaDragDrop: Question = {
    id: 'q-meta-dd',
    type: 'drag-drop',
    difficulty: 'medium',
    topic: 'Anomalías Vasculares',
    question: 'Completa los espacios en blanco del siguiente enunciado:',
    templateSentence: 'Los gráficos visuales de la {0} muestran el tamaño según la {1}.',
    blanksCorrect: ['sección 10', 'infancia'],
    wordBank: ['sección 10', 'infancia', 'adolescencia', 'pubertad'],
    options: [],
    correctIndex: 0,
    explanation: 'Referencia visual en plantilla drag-drop.',
  };
  const missingBankDragDrop: Question = {
    id: 'q-missing-bank-dd',
    type: 'drag-drop',
    difficulty: 'easy',
    topic: 'Fisiología Renal',
    question: 'Completa los espacios sobre la nefrona:',
    templateSentence: 'La unidad funcional del riñón es la {0} que filtra plasma en el {1}.',
    blanksCorrect: ['nefrona', 'glomérulo'],
    wordBank: ['nefrona', 'uréter', 'vejiga'],
    options: [],
    correctIndex: 0,
    explanation: 'Falta glomérulo en wordBank.',
  };
  const badMultiSelect: Question = {
    id: 'q-bad-ms',
    type: 'multi-select',
    difficulty: 'medium',
    topic: 'Farmacología',
    question: '¿Cuáles dos fármacos inhiben la enzima convertidora de angiotensina en el manejo de la hipertensión arterial?',
    options: ['Enalapril', 'Lisinopril', 'Propranolol', 'Furosemida'],
    correctIndex: 0,
    correctIndices: [0, 9],
    explanation: 'Índice fuera de rango.',
  };
  const mathDefectQ: Question = {
    id: 'q-math-defect',
    type: 'multiple-choice',
    difficulty: 'hard',
    topic: 'Criterios de Light',
    question: 'Paciente con derrame pleural con proteínas pleurales de 4.5 g/dL, proteínas séricas de 7.0 g/dL, LDH pleural de 280 U/L y LDH sérica de 300 U/L. ¿Cuál es la clasificación correcta?',
    options: [
      'Trasudado secundario a sobrecarga hídrica benigna',
      'Exudado por cumplir criterio proteico > 0.5 y LDH elevada',
      'Quilotórax idiopático sin alteración proteica',
      'Empiema estéril con trasudado puro',
    ],
    correctIndex: 0,
    explanation: 'Inconsistencia matemática directa marcada como respuesta 0.',
  };
  const validDm2TF: Question = {
    id: 'q-valid-dm2',
    type: 'true-false',
    difficulty: 'easy',
    topic: 'Endocrinología',
    question: 'En la diabetes tipo 2 la resistencia periférica a la insulina suele preceder al deterioro progresivo de la secreción de las células beta pancreáticas.',
    options: ['Verdadero', 'Falso'],
    correctIndex: 0,
    explanation: 'Fisiopatología de la DM2.',
  };

  const auditedPool = filterCompliantQuestions([metaDragDrop, missingBankDragDrop, badMultiSelect, mathDefectQ, validDm2TF]);
  assert.equal(auditedPool.length, 1, `Solo debe sobrevivir la pregunta válida de diabetes tipo 2 (sobrevivieron ${auditedPool.length})`);
  assert.equal(auditedPool[0].id, 'q-valid-dm2');
  assert.equal(isQuestionCompliantWithStandard(metaDragDrop), false);
  assert.equal(isQuestionCompliantWithStandard(missingBankDragDrop), false);
  assert.equal(isQuestionCompliantWithStandard(badMultiSelect), false);
  console.log('✓ 12. Auditoría completa: remapeo seguro de índices, viñetas intactas, validación multi-campo y filtro lógico verificados');
}

// 13. Guardia determinista anti-contradicción (polaridad V/F, cita documental y parseCorrectIndex seguro)
{
  // 13a. Contradicción directa explicación ↔ clave en Verdadero/Falso
  const invertedExplTF: Question = {
    id: 'q-polarity-expl-1',
    type: 'true-false',
    difficulty: 'medium',
    topic: 'Cardiología',
    question: 'El propranolol está contraindicado como primera línea en el hemangioma infantil proliferativo.',
    options: ['Verdadero', 'Falso'],
    correctIndex: 0,
    explanation: 'La afirmación es falsa porque el propranolol oral constituye el tratamiento de primera línea en hemangiomas infantiles problemáticos.',
  };
  assert.ok(
    detectAnswerExplanationContradiction(invertedExplTF),
    'Debe detectar cuando Verdadero/Falso marca 0 (Verdadero) pero la explicación afirma que es falsa'
  );
  assert.equal(filterCompliantQuestions([invertedExplTF]).length, 0);

  // 13b. Enunciado invierte polaridad respecto a sourceExcerpt (aumenta vs disminuye / no) y se marca Verdadero
  const flippedExcerptTF: Question = {
    id: 'q-polarity-excerpt-1',
    type: 'true-false',
    difficulty: 'medium',
    topic: 'Fisiología',
    question: 'La furosemida disminuye la excreción urinaria de sodio y agua en la rama gruesa ascendente del asa de Henle.',
    options: ['Verdadero', 'Falso'],
    correctIndex: 0,
    sourceExcerpt: 'La furosemida aumenta la excreción urinaria de sodio y agua al inhibir el cotransportador Na-K-2Cl en la rama gruesa ascendente del asa de Henle.',
    explanation: 'Regulación hidroelectrolítica en el asa de Henle.',
  };
  assert.ok(
    detectAnswerExplanationContradiction(flippedExcerptTF),
    'Debe bloquear afirmación marcada Verdadero cuando invierte dirección (disminuye vs aumenta) respecto a sourceExcerpt'
  );
  assert.equal(filterCompliantQuestions([flippedExcerptTF]).length, 0);

  // 13c. Enunciado fiel a sourceExcerpt marcado erróneamente como Falso
  const faithfulMarkedFalseTF: Question = {
    id: 'q-polarity-faithful-false',
    type: 'true-false',
    difficulty: 'easy',
    topic: 'Fisiología',
    question: 'La furosemida aumenta la excreción urinaria de sodio y agua en la rama gruesa ascendente del asa de Henle.',
    options: ['Verdadero', 'Falso'],
    correctIndex: 1,
    sourceExcerpt: 'La furosemida aumenta la excreción urinaria de sodio y agua en la rama gruesa ascendente del asa de Henle.',
    explanation: 'Diurético de asa.',
  };
  assert.ok(
    detectAnswerExplanationContradiction(faithfulMarkedFalseTF),
    'Debe bloquear afirmación idéntica a la fuente cuando se marca erróneamente como Falso'
  );

  // 13d. Enunciado legítimo V/F (Verdadero fiel y Falso con contradicción real) DEBE pasar
  const validTrueTF: Question = {
    id: 'q-polarity-valid-true',
    type: 'true-false',
    difficulty: 'easy',
    topic: 'Dermatología Pediátrica',
    question: 'El propranolol oral constituye el tratamiento de primera línea para hemangiomas infantiles en fase proliferativa con riesgo funcional.',
    options: ['Verdadero', 'Falso'],
    correctIndex: 0,
    sourceExcerpt: 'El propranolol oral es el tratamiento de primera línea para hemangiomas infantiles proliferativos con compromiso funcional.',
    explanation: 'Aseveración verídica: el propranolol oral es la terapia de elección de primera línea.',
  };
  const validFalseTF: Question = {
    id: 'q-polarity-valid-false',
    type: 'true-false',
    difficulty: 'medium',
    topic: 'Dermatología Pediátrica',
    question: 'Las malformaciones capilares involucionan espontáneamente antes de los dos años en casi todos los pacientes.',
    options: ['Verdadero', 'Falso'],
    correctIndex: 1,
    sourceExcerpt: 'A diferencia del hemangioma infantil, las malformaciones capilares crecen proporcionalmente con el niño y no presentan involución espontánea.',
    explanation: 'La afirmación es falsa porque las malformaciones vasculares persisten durante toda la vida sin regresión espontánea.',
  };
  assert.equal(filterCompliantQuestions([validTrueTF, validFalseTF]).length, 2);

  // 13e. parseCorrectIndex no debe devolver 0 por defecto ante entradas corruptas
  assert.equal(parseCorrectIndex('Z', ['A1', 'B1', 'C1', 'D1'], 'multiple-choice'), -1);
  assert.equal(parseCorrectIndex('Quizás', ['Verdadero', 'Falso'], 'true-false'), -1);
  assert.equal(parseCorrectIndex('Falso', ['Verdadero', 'Falso'], 'true-false'), 1);
  console.log('✓ 13. Guardia anti-contradicción V/F, cita documental y parseCorrectIndex seguro verificados');
}

// 14. Búsqueda tolerante a tildes y recalibración selectiva por nivel sin destruir progreso
{
  const domainChunks: DocumentChunk[] = [
    {
      id: 'c-bio-1',
      chunkIndex: 0,
      heading: 'Fisiopatología Vascular Infantil',
      text: 'El hemangioma infantil presenta fase proliferativa rápida en los primeros meses y posterior involución.',
      tokenCount: 25,
      pageOrSlide: 1,
    },
    {
      id: 'c-bio-2',
      chunkIndex: 1,
      heading: 'Criterios Terapéuticos y Betabloqueantes',
      text: 'El propranolol a dosis de 2 a 3 mg/kg/día reduce la expresión de VEGF y bFGF endotelial.',
      tokenCount: 25,
      pageOrSlide: 2,
    },
    {
      id: 'c-bio-3',
      chunkIndex: 2,
      heading: 'Muchas Gracias',
      text: 'GRACIAS',
      tokenCount: 2,
      pageOrSlide: 3,
    },
  ];

  // 14a. Búsqueda sin tilde "fisiopatologia" debe encontrar "Fisiopatología Vascular Infantil"
  const matchedNoAccent = selectTargetedDocumentChunks(domainChunks, 'fisiopatologia');
  assert.equal(matchedNoAccent.hasDirectMatch, true);
  assert.equal(matchedNoAccent.chunks[0].id, 'c-bio-1');

  // 14b. Tema ausente ("cirugia laser") devuelve chunks académicos sin boilerplate y hasDirectMatch=false
  const unmatchedTopic = selectTargetedDocumentChunks(domainChunks, 'cirugia laser');
  assert.equal(unmatchedTopic.hasDirectMatch, false);
  assert.ok(!unmatchedTopic.chunks.some(c => c.id === 'c-bio-3'), 'No debe incluir chunk GRACIAS');
  assert.equal(unmatchedTopic.chunks.length, 2);

  // 14c. Recalibrar nivel 2 reemplaza solo las pendientes de nivel 2, conservando dominadas y niveles 1 y 3
  const existingBank: Question[] = [
    {
      id: 'q-lvl1-keep',
      type: 'multiple-choice',
      difficulty: 'easy',
      topic: 'Nivel 1 base',
      question: '¿Cuál es el marcador histológico del hemangioma infantil en cualquier fase?',
      options: ['GLUT-1 positivo', 'CD31 negativo', 'S-100 positivo', 'HMB-45 positivo'],
      correctIndex: 0,
      explanation: 'GLUT-1 diferencia hemangioma infantil de otras lesiones vasculares.',
    },
    {
      id: 'q-lvl2-mastered',
      type: 'multiple-choice',
      difficulty: 'medium',
      topic: 'Nivel 2 dominada',
      question: '¿Cuál es la dosis terapéutica habitual de propranolol oral en hemangiomas infantiles?',
      options: ['2 a 3 mg/kg/día dividido en dos tomas', '20 mg/kg cada 4 horas', '0.01 mg/kg semanal', '15 mg/kg intravenoso único'],
      correctIndex: 0,
      explanation: 'Esquema estándar pediátrico de propranolol.',
    },
    {
      id: 'q-lvl2-pending',
      type: 'multiple-choice',
      difficulty: 'medium',
      topic: 'Nivel 2 pendiente vieja',
      question: '¿Qué complicación ulcerada es más frecuente en hemangiomas del área del pañal?',
      options: ['Ulceración dolorosa e infección secundaria', 'Calcificación metastásica masiva', 'Transformación sarcomatosa aguda', 'Tromboembolia pulmonar masiva'],
      correctIndex: 0,
      explanation: 'La fricción favorece ulceración.',
    },
    {
      id: 'q-lvl3-keep',
      type: 'multiple-choice',
      difficulty: 'hard',
      topic: 'Nivel 3 avanzada',
      question: '¿Qué asociación sindrómica se sospecha ante un hemangioma infantil segmentario facial extenso en placa?',
      options: ['Síndrome PHACE con anomalías arteriales cerebrales', 'Síndrome de Peutz-Jeghers', 'Síndrome de Marfan clásico', 'Síndrome de Guillain-Barré'],
      correctIndex: 0,
      explanation: 'Asociación PHACE en hemangiomas segmentarios cervicofaciales.',
    },
  ];
  const freshLvl2: Question[] = [
    {
      id: 'q-lvl2-fresh',
      type: 'multiple-choice',
      difficulty: 'medium',
      topic: 'Farmacodinamia nueva',
      question: '¿Qué factor angiogénico disminuye tras iniciar propranolol oral en un hemangioma proliferativo?',
      options: ['VEGF y factor básico de crecimiento de fibroblastos', 'Eritropoyetina renal basal', 'Hormona paratiroidea intacta', 'Insulina pancreática portal'],
      correctIndex: 0,
      explanation: 'Inhibición de señales proangiogénicas VEGF/bFGF.',
    },
  ];

  const merged = mergeRecalibratedLevelQuestions(
    existingBank,
    freshLvl2,
    'medium',
    (id) => id === 'q-lvl2-mastered'
  );
  const mergedIds = merged.map(q => q.id);
  assert.ok(mergedIds.includes('q-lvl2-fresh'), 'Debe incluir la nueva pregunta calibrada');
  assert.ok(mergedIds.includes('q-lvl2-mastered'), 'Debe conservar preguntas ya dominadas del mismo nivel');
  assert.ok(mergedIds.includes('q-lvl1-keep'), 'Debe conservar preguntas del nivel 1');
  assert.ok(mergedIds.includes('q-lvl3-keep'), 'Debe conservar preguntas del nivel 3');
  assert.ok(!mergedIds.includes('q-lvl2-pending'), 'Debe reemplazar únicamente las pendientes del nivel recalibrado');
  console.log('✓ 14. Búsqueda tolerante a tildes y recalibración no destructiva por nivel verificadas');
}

// 15. Diversificación inicial 1-a-1 por fragmento, orden espaciado, deduplicación semántica e intercalado
{
  // 15a. Orden espaciado de secciones (Inicio, Centro, Final en primeros 3 turnos; permutación exacta)
  for (const count of [3, 4, 5, 6]) {
    const order = computeSpreadSectionOrder(count);
    assert.equal(order.length, count, `computeSpreadSectionOrder(${count}) debe devolver ${count} índices`);
    assert.equal(new Set(order).size, count, `computeSpreadSectionOrder(${count}) no debe tener repetidos`);
    const top3 = new Set(order.slice(0, 3));
    assert.ok(top3.has(0), `(${count}) debe cubrir el inicio (0) en los primeros 3 turnos`);
    assert.ok(top3.has(Math.floor(count / 2)), `(${count}) debe cubrir el centro en los primeros 3 turnos`);
    assert.ok(top3.has(count - 1), `(${count}) debe cubrir el final (${count - 1}) en los primeros 3 turnos`);
  }

  // 15b. Planificación 1-a-1 por fragmento con exclusión de ya cubiertos, balance easy/medium/hard y tope TPM
  const secChunks = makeChunks(8, 900);
  const covered = new Set(['chk-0', 'chk-3']);
  const plan = buildPerQuestionChunkPlan(secChunks, 5, covered, ['easy', 'medium', 'hard'], 5400);
  assert.equal(plan.slots.length, 5);
  const assignedIds = plan.slots.map(s => s.chunk.id);
  assert.equal(new Set(assignedIds).size, 5, 'Cada slot debe asignar un chunk estrictamente distinto');
  assert.ok(!assignedIds.includes('chk-0') && !assignedIds.includes('chk-3'), 'No debe reasignar chunks ya cubiertos');
  assert.equal(assignedIds[0], 'chk-1', 'Debe iniciar desde el primer chunk libre disponible');
  assert.equal(assignedIds[assignedIds.length - 1], 'chk-7', 'Debe abarcar hasta el último chunk de la sección');
  const planDiffs = new Set(plan.slots.map(s => s.difficulty));
  assert.ok(planDiffs.has('easy') && planDiffs.has('medium') && planDiffs.has('hard'), 'La sección debe incluir easy, medium y hard');
  assert.ok(plan.compactSourceText.length <= 5400, `Compact source text excedió presupuesto (${plan.compactSourceText.length})`);
  for (const slot of plan.slots) {
    assert.ok(plan.promptDirective.includes(slot.chunk.id), `Prompt debe exigir chunk_id_origen ${slot.chunk.id}`);
  }

  // Documento muy corto (1 único chunk): el plan asigna ángulos cognitivos distintos respetando el límite actual del planificador
  const singleChunkPlan = buildPerQuestionChunkPlan(makeChunks(1, 500), 6, new Set(), ['easy', 'medium', 'hard']);
  assert.ok(singleChunkPlan.slots.length >= 2 && singleChunkPlan.slots.length <= 6, `Plan de 1 chunk devolvió ${singleChunkPlan.slots.length} slots`);

  // 15c. Deduplicación semántica (bloquea exactos, paráfrasis MC <-> V/F y exceso de cupo por chunk)
  const qBaseMc: Question = {
    id: 'dedup-1',
    type: 'multiple-choice',
    difficulty: 'easy',
    topic: 'Criterios diagnósticos',
    sourceChunkId: 'chk-10',
    question: '¿Cuál es el nivel de hemoglobina glicosilada HbA1c que establece el diagnóstico de diabetes mellitus en adultos?',
    options: [
      'HbA1c mayor o igual a 6.5% confirmada',
      'HbA1c menor a 5.0% en ayunas',
      'HbA1c entre 4.0% y 4.5%',
      'HbA1c únicamente mayor a 11.0%',
    ],
    correctIndex: 0,
    explanation: 'Umbral diagnóstico estándar ADA >= 6.5%.',
  };
  const qParaphraseTf: Question = {
    id: 'dedup-2',
    type: 'true-false',
    difficulty: 'medium',
    topic: 'Umbral de HbA1c',
    sourceChunkId: 'chk-11',
    question: 'El diagnóstico de diabetes mellitus en adultos se establece cuando la hemoglobina glicosilada HbA1c alcanza un valor mayor o igual a 6.5%.',
    options: ['Verdadero', 'Falso'],
    correctIndex: 0,
    explanation: 'Criterio HbA1c >= 6.5%.',
  };
  const qSameChunkDiffConcept: Question = {
    id: 'dedup-3',
    type: 'multiple-choice',
    difficulty: 'medium',
    topic: 'Efectos adversos de metformina',
    sourceChunkId: 'chk-10',
    question: '¿Qué complicación metabólica rara contraindica el uso de metformina cuando la tasa de filtración glomerular cae por debajo de 30 mL/min?',
    options: [
      'Acidosis láctica asociada a acumulación del fármaco',
      'Hipercalcemia aguda severa con nefrocalcinosis',
      'Agranulocitosis autoinmune reversible',
      'Hipopotasemia grave por pérdida tubular',
    ],
    correctIndex: 0,
    explanation: 'Riesgo de acidosis láctica en insuficiencia renal avanzada.',
  };
  const qFreshChunkDiffConcept: Question = {
    id: 'dedup-4',
    type: 'multiple-choice',
    difficulty: 'hard',
    topic: 'Inhibidores SGLT-2',
    sourceChunkId: 'chk-12',
    question: '¿Por qué mecanismos los inhibidores de SGLT-2 como la empagliflozina ofrecen nefroprotección en nefropatía diabética?',
    options: [
      'Restauración de la retroalimentación túbulo-glomerular con reducción de la hiperfiltración',
      'Estimulación directa de la secreción de aldosterona suprarrenal',
      'Bloqueo irreversible de los receptores beta-2 bronquiales',
      'Incremento sostenido de la reabsorción proximal de glucosa',
    ],
    correctIndex: 0,
    explanation: 'Reducción de la presión intraglomerular.',
  };

  assert.equal(
    areQuestionsSemanticallyDuplicate(qBaseMc, qParaphraseTf, 'Diabetes Mellitus Tipo 2'),
    true,
    'Debe detectar paráfrasis cruzada entre Opción Múltiple y Verdadero/Falso sobre el mismo dato'
  );
  assert.equal(
    areQuestionsSemanticallyDuplicate(qBaseMc, qFreshChunkDiffConcept, 'Diabetes Mellitus Tipo 2'),
    false,
    'No debe bloquear preguntas legítimamente distintas dentro del mismo kit'
  );
  const filteredStrict = deduplicateAndDiversifyQuestions(
    [qBaseMc, qParaphraseTf, qSameChunkDiffConcept, qFreshChunkDiffConcept],
    [],
    { kitTitle: 'Diabetes Mellitus Tipo 2', maxPerChunk: 1 }
  );
  assert.deepEqual(
    filteredStrict.map(q => q.id),
    ['dedup-1', 'dedup-4'],
    'Debe rechazar la paráfrasis (dedup-2) y la segunda pregunta del mismo chunk (dedup-3 con maxPerChunk=1)'
  );

  // 15d. Intercalado determinista por sección y chunk (0 consecutivas en el mismo segmento)
  const groupedQuestions: Question[] = [];
  for (let sec = 1; sec <= 6; sec++) {
    for (let item = 1; item <= 3; item++) {
      const diff: 'easy' | 'medium' | 'hard' = item === 1 ? 'easy' : item === 2 ? 'medium' : 'hard';
      groupedQuestions.push(
        makeQuestion(`g-s${sec}-${item}`, `chk-s${sec}-c${item}`, diff, `Tema sección ${sec}.${item}`)
      );
    }
  }
  const interleaved = interleaveQuestionsBySectionAndChunk(
    groupedQuestions,
    (q) => (q.sourceChunkId || '').split('-')[1] || '0',
    { randomizeBucketOrder: false }
  );
  assert.equal(interleaved.length, 18);
  for (let i = 1; i < interleaved.length; i++) {
    const prevSec = (interleaved[i - 1].sourceChunkId || '').split('-')[1];
    const currSec = (interleaved[i].sourceChunkId || '').split('-')[1];
    assert.notEqual(currSec, prevSec, `No debe haber 2 preguntas seguidas de la misma sección (${prevSec} en pos ${i - 1} y ${i})`);
    assert.notEqual(interleaved[i].sourceChunkId, interleaved[i - 1].sourceChunkId);
  }

  // 15e. calculateInterleavingPenalty penaliza fuertemente mismo sourceChunkId y misma sección aunque cambie la etiqueta topic
  const prevQ: Question = {
    id: 'pen-prev',
    type: 'multiple-choice',
    difficulty: 'easy',
    topic: 'Clasificación pleural inicial',
    sourceChunkId: 'chk-same',
    sourcePageOrSlide: 5,
    question: '¿Qué cociente proteico distingue un exudado pleural según los criterios bioquímicos clásicos?',
    options: ['Proteínas pleurales entre séricas mayor a 0.5', 'Glucosa arterial menor a 20 mg/dL', 'pH venoso mayor a 7.9', 'Sodio sérico menor a 110 mEq/L'],
    correctIndex: 0,
    explanation: 'Relación proteica superior a 0.5 sugiere exudado.',
  };
  const sameChunkDiffLabelQ: Question = {
    id: 'pen-same-chk',
    type: 'multiple-choice',
    difficulty: 'easy',
    topic: 'Antibioticoterapia absceso',
    sourceChunkId: 'chk-same',
    sourcePageOrSlide: 5,
    question: '¿Cuál antibiótico cubre anaerobios y cocos grampositivos en un absceso pulmonar adquirido en la comunidad?',
    options: ['Ampicilina-sulbactam endovenosa combinada', 'Vancomicina oral ambulatoria', 'Aciclovir intravenoso en bolo', 'Fluconazol tópico nasal'],
    correctIndex: 0,
    explanation: 'Cobertura empírica anaerobia en supuración parenquimatosa.',
  };
  const freshChunkQ: Question = {
    id: 'pen-fresh-chk',
    type: 'multiple-choice',
    difficulty: 'easy',
    topic: 'Antibioticoterapia absceso',
    sourceChunkId: 'chk-other',
    sourcePageOrSlide: 12,
    question: '¿Cuál antibiótico cubre anaerobios y cocos grampositivos en un absceso pulmonar adquirido en la comunidad?',
    options: ['Ampicilina-sulbactam endovenosa combinada', 'Vancomicina oral ambulatoria', 'Aciclovir intravenoso en bolo', 'Fluconazol tópico nasal'],
    correctIndex: 0,
    explanation: 'Cobertura empírica anaerobia en supuración parenquimatosa.',
  };
  const history = [{
    id: prevQ.id,
    topic: prevQ.topic,
    subtopic: deriveGranularSubtopic(prevQ, 'Medicina Interna'),
    stemTokens: extractQuestionStemTokens(prevQ, 'Medicina Interna'),
    allTokens: extractQuestionSemanticTokens(prevQ, 'Medicina Interna'),
    sourceChunkId: 'chk-same',
    sectionIndex: 2,
    pageOrSlide: 5,
  }];
  const sameChunkPenalty = calculateInterleavingPenalty(
    sameChunkDiffLabelQ,
    extractQuestionStemTokens(sameChunkDiffLabelQ, 'Medicina Interna'),
    extractQuestionSemanticTokens(sameChunkDiffLabelQ, 'Medicina Interna'),
    deriveGranularSubtopic(sameChunkDiffLabelQ, 'Medicina Interna'),
    history,
    5,
    { sourceChunkId: 'chk-same', sectionIndex: 2, pageOrSlide: 5 }
  );
  const freshChunkPenalty = calculateInterleavingPenalty(
    freshChunkQ,
    extractQuestionStemTokens(freshChunkQ, 'Medicina Interna'),
    extractQuestionSemanticTokens(freshChunkQ, 'Medicina Interna'),
    deriveGranularSubtopic(freshChunkQ, 'Medicina Interna'),
    history,
    5,
    { sourceChunkId: 'chk-other', sectionIndex: 4, pageOrSlide: 12 }
  );
  assert.ok(sameChunkPenalty >= 50, `Mismo chunk y sección debe penalizarse fuertemente (${sameChunkPenalty})`);
  assert.equal(freshChunkPenalty, 0, 'Chunk y sección completamente distintos deben tener penalización 0');

  console.log('✓ 15. Planificación 1-a-1 por fragmento, orden espaciado, deduplicación semántica, intercalado y penalización por segmento verificados');
}

// 16. Motor estilo Thea: ordenamiento secuencial, cupo dinámico por rondas, puntuación parcial, resúmenes y dificultad adaptativa L4+
{
  // 16a. Cupo dinámico por rondas (computeDynamicChunkCap)
  assert.equal(computeDynamicChunkCap([], makeChunks(14).map(c => c.id), true), 1, 'Creación inicial >=12 chunks debe limitar a 1');
  assert.equal(computeDynamicChunkCap([], makeChunks(6).map(c => c.id), true), 1, 'Creación inicial con 6 chunks cubre 1 pregunta por chunk antes de repetir');
  const ids3 = ['c1', 'c2', 'c3'];
  assert.equal(computeDynamicChunkCap([], ids3, false), 1, 'Sin preguntas previas debe empezar en ronda 1');
  const qRound1: Question[] = ids3.map((cid, i) => ({
    id: `r1-${i}`,
    type: 'multiple-choice',
    difficulty: 'easy',
    topic: 'Tema',
    sourceChunkId: cid,
    question: `¿Pregunta ${i}?`,
    options: ['Opción válida uno completa', 'Opción válida dos completa', 'Opción válida tres completa', 'Opción válida cuatro completa'],
    correctIndex: 0,
    explanation: 'Explicación clínica.',
  }));
  assert.equal(computeDynamicChunkCap(qRound1, ids3, false), 2, 'Cuando todos los chunks tienen 1 pregunta, sube el cupo a 2 (ronda 2)');
  const qRound2 = [
    ...qRound1,
    ...ids3.map((cid, i) => ({ ...qRound1[0], id: `r2-${i}`, sourceChunkId: cid })),
  ];
  assert.equal(computeDynamicChunkCap(qRound2, ids3, false), 3, 'Cuando todos los chunks tienen 2 preguntas, sube el cupo a 3');

  // 16b. Desordenamiento determinista (createDeterministicDerangedOrder) para n = 3, 4, 5
  for (const n of [3, 4, 5]) {
    const steps = Array.from({ length: n }, (_, i) => `Fase clínica ${i + 1}`);
    const orderA = createDeterministicDerangedOrder(steps, `seed-n-${n}`);
    const orderB = createDeterministicDerangedOrder(steps, `seed-n-${n}`);
    assert.deepEqual(orderA, orderB, `Debe ser determinista para n=${n}`);
    assert.equal(orderA.length, n);
    assert.equal(new Set(orderA).size, n, 'Permutación debe contener todos los índices sin duplicados');
    const isIdentity = orderA.every((val, pos) => val === pos);
    assert.equal(isIdentity, false, `La permutación inicial para n=${n} nunca puede coincidir con [0..n-1]`);
  }

  // 16c. Puntuación de Ordering, Matching, Multi-Select y Short Answer
  const orderingItems4 = ['Paso 1', 'Paso 2', 'Paso 3', 'Paso 4'];
  const ordPerfect = scoreOrderingAttempt(orderingItems4, [0, 1, 2, 3]);
  assert.equal(ordPerfect.score, 1);
  assert.equal(ordPerfect.status, 'correct');

  const ordPartial = scoreOrderingAttempt(orderingItems4, [0, 1, 3, 2]);
  assert.equal(ordPartial.correctPositions, 2);
  assert.equal(ordPartial.score, 0.5);
  assert.equal(ordPartial.status, 'partial');

  const ordZero = scoreOrderingAttempt(orderingItems4, [1, 2, 3, 0]);
  assert.equal(ordZero.correctPositions, 0);
  assert.equal(ordZero.score, 0);
  assert.equal(ordZero.status, 'incorrect');

  const matchPartial = scoreMatchingAttempt(
    [
      { term: 'A', definition: 'Def A' },
      { term: 'B', definition: 'Def B' },
      { term: 'C', definition: 'Def C' },
    ],
    { A: 'Def A', B: 'Def B', C: 'Def A' }
  );
  assert.equal(matchPartial.correctCount, 2);
  assert.equal(matchPartial.status, 'partial');

  const msPartial = scoreMultiSelectAttempt([0, 2], [0]);
  assert.equal(msPartial.matchedCorrect, 1);
  assert.equal(msPartial.status, 'partial');

  assert.equal(classifyShortAnswerStatus({ similarity: 85, isCorrect: true }), 'correct');
  assert.equal(classifyShortAnswerStatus({ similarity: 50, isCorrect: false }), 'partial');
  assert.equal(classifyShortAnswerStatus({ similarity: 20, isCorrect: false }), 'incorrect');

  // 16d. Validador de preguntas Ordering (acepta válidas y rechaza inválidas/duplicadas/meta-trivia)
  const validOrderingQ: Question = {
    id: 'ord-valid-1',
    type: 'ordering',
    difficulty: 'medium',
    topic: 'Cascada fisiopatológica renal',
    question: '¿Cuál es el orden cronológico correcto desde el estímulo inicial hasta la respuesta compensatoria renal?',
    orderingItems: [
      'Disminución del flujo sanguíneo aferente renal',
      'Liberación de renina por células yuxtaglomerulares',
      'Conversión de angiotensinógeno a angiotensina I',
      'Vasoconstricción sistémica y retención de sodio',
    ],
    explanation: 'Eje renina-angiotensina-aldosterona paso a paso.',
  };
  assert.equal(isQuestionCompliantWithStandard(validOrderingQ), true, 'Ordering válida debe aprobar el validador');

  const repairedNumberedOrd = repairQuestionStructure({
    ...validOrderingQ,
    id: 'ord-numbered',
    orderingItems: [
      '1) Estímulo inicial en mácula densa',
      '2. Secreción hormonal yuxtaglomerular',
      '3 - Vasoconstricción eferente sostenida',
    ],
  });
  assert.equal(repairedNumberedOrd.orderingItems?.[0].startsWith('1)'), false, 'Debe limpiar prefijos numéricos');

  const shortOrderingQ: Question = { ...validOrderingQ, id: 'ord-short', orderingItems: ['Uno', 'Dos'] };
  assert.equal(isQuestionCompliantWithStandard(shortOrderingQ), false, 'Ordering con <3 pasos debe rechazarse');

  const dupOrderingQ: Question = { ...validOrderingQ, id: 'ord-dup', orderingItems: ['Paso A', 'Paso B', 'paso a'] };
  assert.equal(isQuestionCompliantWithStandard(dupOrderingQ), false, 'Ordering con pasos duplicados debe rechazarse');

  const placeholderOrderingQ: Question = { ...validOrderingQ, id: 'ord-ph', orderingItems: ['Opción A', 'Paso B válida', 'Paso C válido'] };
  assert.equal(isQuestionCompliantWithStandard(placeholderOrderingQ), false, 'Ordering con placeholders debe rechazarse');

  const metaOrderingQ: Question = {
    ...validOrderingQ,
    id: 'ord-meta',
    orderingItems: ['Diapositiva 1 de portada', 'Sección 2 del índice', 'Diapositiva final de gracias'],
  };
  assert.equal(isQuestionCompliantWithStandard(metaOrderingQ), false, 'Ordering sobre meta-diapositivas debe rechazarse');

  // 16e. Resumen de Nivel excluyendo 'skip' y dificultad adaptativa Nivel 4+
  const summary = computeLevelProgressSummary({
    completedLevel: 2,
    history: [
      { questionId: 'h1', topic: 'Fisiología glomerular', level: 2, isCorrect: true, score: 1, actionType: 'answer' },
      { questionId: 'h2', topic: 'Fisiología glomerular', level: 2, isCorrect: true, score: 1, actionType: 'answer' },
      { questionId: 'h3', topic: 'Fármacos diuréticos', level: 2, isCorrect: false, score: 0.5, actionType: 'answer' },
      { questionId: 'h4', topic: 'Tema saltado sin penalización', level: 2, isCorrect: false, score: 0, actionType: 'skip' },
      { questionId: 'h5', topic: 'Otro nivel', level: 1, isCorrect: true, score: 1, actionType: 'answer' },
    ],
  });
  assert.equal(summary.questionsAnswered, 3, 'El resumen no debe contar preguntas con actionType=skip ni de otros niveles');
  assert.equal(summary.averageAccuracyPercent, 83, 'Precisión debe promediar (1+1+0.5)/3 = 83%');
  assert.ok(summary.strengths.includes('Fisiología glomerular'), 'Debe incluir Fisiología glomerular en Fortalezas');
  assert.ok(summary.developingSkills.includes('Fármacos diuréticos'), 'Debe incluir Fármacos diuréticos en Habilidades en Desarrollo');
  assert.equal(summary.developingSkills.some(s => s.includes('saltado')), false, 'Tema saltado no debe figurar en habilidades');

  assert.equal(resolveAdaptiveDifficultyForMode('auto', 4, 1), 'hard', 'Nivel 4+ en modo auto debe exigir dificultad hard');
  assert.equal(resolveAdaptiveDifficultyForMode('auto', 5, 2), 'hard', 'Nivel 5+ en modo auto debe exigir dificultad hard');
  assert.equal(resolveAdaptiveDifficultyForMode('easy', 4, 3), 'easy', 'Modo explícito debe respetarse');

  console.log('✓ 16. Motor tipo Thea (Ordering, cupo dinámico, puntuación parcial, skip real, resumen y Nivel 4+) verificado');
}

// 17. Filtros estrictos de formato (Respuesta Corta OFF por defecto), títulos únicos sin encabezados repetidos
{
  // 17a. partitionDocumentIntoSections debe eliminar encabezados repetidos ("HUMERO") y producir títulos distintos
  const repeatedHeaderChunks: DocumentChunk[] = [
    {
      id: 'hum-1',
      chunkIndex: 0,
      heading: 'HUMERO',
      text: 'HUMERO\nEpífisis proximal y cabeza humeral articulan con la cavidad glenoidea escapular.',
      tokenCount: 40,
      pageOrSlide: 1,
    },
    {
      id: 'hum-2',
      chunkIndex: 1,
      heading: 'HUMERO',
      text: 'HUMERO\nTubérculo mayor y menor se separan por el surco intertubercular del tendón bicipital.',
      tokenCount: 40,
      pageOrSlide: 2,
    },
    {
      id: 'hum-3',
      chunkIndex: 2,
      heading: 'HUMERO',
      text: 'HUMERO\nDiáfisis humeral contiene la tuberosidad deltoidea y el surco del nervio radial.',
      tokenCount: 40,
      pageOrSlide: 3,
    },
    {
      id: 'hum-4',
      chunkIndex: 3,
      heading: 'HUMERO',
      text: 'HUMERO\nEpífisis distal comprende tróclea medial, cóndilo lateral y fosa olecraniana posterior.',
      tokenCount: 40,
      pageOrSlide: 4,
    },
    {
      id: 'hum-5',
      chunkIndex: 4,
      heading: 'HUMERO',
      text: 'HUMERO\nLesiones del cuello quirúrgico afectan frecuentemente al nervio axilar y arteria circunfleja.',
      tokenCount: 40,
      pageOrSlide: 5,
    },
    {
      id: 'hum-6',
      chunkIndex: 5,
      heading: 'HUMERO',
      text: 'HUMERO\nFracturas supracondíleas infantiles comprometen la arteria braquial y el nervio mediano.',
      tokenCount: 40,
      pageOrSlide: 6,
    },
  ];
  const partitioned = partitionDocumentIntoSections(repeatedHeaderChunks, '', 6);
  assert.equal(partitioned.length, 6, 'Debe generar 6 secciones');
  const normalizedTitles = partitioned.map(s => s.title.toLowerCase().trim());
  const uniqueTitleSet = new Set(normalizedTitles);
  assert.equal(uniqueTitleSet.size, partitioned.length, `Los títulos de sección deben ser únicos: ${JSON.stringify(partitioned.map(s => s.title))}`);
  assert.equal(
    normalizedTitles.filter(t => t === 'humero' || t === 'húmero').length,
    0,
    'El encabezado repetido "HUMERO" no debe aparecer como título de múltiples secciones'
  );

  // 17b. Detección de títulos duplicados o genéricos para regeneración retroactiva con IA
  assert.equal(
    hasDuplicateOrGenericSectionTitles(
      [
        { index: 1, title: 'HUMERO' },
        { index: 2, title: 'HUMERO' },
        { index: 3, title: 'HUMERO' },
      ]
    ),
    true,
    'Debe detectar títulos repetidos como inválidos para exigir nombres únicos IA'
  );
  assert.equal(
    hasDuplicateOrGenericSectionTitles(
      [
        { index: 1, title: 'Sección 1' },
        { index: 2, title: 'Sección 2' },
      ]
    ),
    true,
    'Debe detectar títulos genéricos "Sección N"'
  );
  assert.equal(
    hasDuplicateOrGenericSectionTitles(
      [
        { index: 1, title: 'HUMERO' },
        { index: 2, title: 'HUMERO' },
      ],
      { 1: 'Epífisis proximal humeral', 2: 'Diáfisis y surco radial' }
    ),
    false,
    'Con sectionTitles únicos de IA no debe solicitar regeneración'
  );

  // 17c. Default de filtros: Respuesta Corta desactivada por defecto
  assert.equal(DEFAULT_SMART_STUDY_TYPE_FILTERS.shortAnswer, false, 'shortAnswer debe estar desactivado por defecto');
  assert.equal(DEFAULT_SMART_STUDY_TYPE_FILTERS.multipleChoice, true);
  assert.equal(DEFAULT_SMART_STUDY_TYPE_FILTERS.trueFalse, true);
  assert.equal(DEFAULT_SMART_STUDY_TYPE_FILTERS.practical, true);

  // 17d. Bloqueo estricto en los 4 modos sin filtración
  const mcQ: Question = {
    id: 'filt-mc',
    type: 'multiple-choice',
    difficulty: 'easy',
    topic: 'Húmero',
    question: '¿Qué nervio discurre por el surco posterior de la diáfisis?',
    options: ['Nervio radial', 'Nervio cubital', 'Nervio mediano', 'Nervio axilar'],
    correctIndex: 0,
    explanation: 'Surco radial.',
  };
  const tfQ: Question = {
    id: 'filt-tf',
    type: 'true-false',
    difficulty: 'easy',
    topic: 'Húmero',
    question: 'La tróclea se sitúa medial respecto al capítulo humeral.',
    options: ['Verdadero', 'Falso'],
    correctIndex: 0,
    explanation: 'Anatomía distal.',
  };
  const matchQ: Question = {
    id: 'filt-match',
    type: 'matching',
    difficulty: 'medium',
    topic: 'Húmero',
    question: 'Relaciona cada región del húmero con su estructura:',
    options: [],
    correctIndex: 0,
    matchingPairs: [
      { left: 'Cuello quirúrgico', right: 'Nervio axilar' },
      { left: 'Diáfisis', right: 'Nervio radial' },
    ],
    explanation: 'Relación anatómica.',
  };
  const orderQ: Question = {
    id: 'filt-order',
    type: 'ordering',
    difficulty: 'medium',
    topic: 'Húmero',
    question: 'Ordena de proximal a distal:',
    options: [],
    correctIndex: 0,
    orderingItems: ['Cabeza humeral', 'Tuberosidad deltoidea', 'Tróclea'],
    explanation: 'Secuencia proximal-distal.',
  };
  const saQ: Question = {
    id: 'filt-sa',
    type: 'short-answer',
    difficulty: 'hard',
    topic: 'Húmero',
    question: 'Describe el riesgo vascular de la fractura supracondílea.',
    options: [],
    correctIndex: 0,
    idealAnswer: 'Compresión o lesión de la arteria braquial.',
    explanation: 'Vascularización.',
  };

  assert.equal(getQuestionFilterCategory(mcQ), 'multipleChoice');
  assert.equal(getQuestionFilterCategory(tfQ), 'trueFalse');
  assert.equal(getQuestionFilterCategory(matchQ), 'practical');
  assert.equal(getQuestionFilterCategory(orderQ), 'practical');
  assert.equal(getQuestionFilterCategory(saQ), 'shortAnswer');

  const mixedPool = [mcQ, tfQ, matchQ, orderQ, saQ];
  const defaultFiltered = filterQuestionsByTypeFilters(mixedPool, DEFAULT_SMART_STUDY_TYPE_FILTERS);
  assert.deepEqual(
    defaultFiltered.map(q => q.id),
    ['filt-mc', 'filt-tf', 'filt-match', 'filt-order'],
    'Con filtros por defecto, short-answer debe quedar excluida'
  );
  assert.deepEqual(
    filterQuestionsByTypeFilters(mixedPool, { multipleChoice: true, trueFalse: false, practical: false, shortAnswer: false }).map(q => q.id),
    ['filt-mc']
  );
  assert.deepEqual(
    filterQuestionsByTypeFilters(mixedPool, { multipleChoice: false, trueFalse: true, practical: false, shortAnswer: false }).map(q => q.id),
    ['filt-tf']
  );
  assert.deepEqual(
    filterQuestionsByTypeFilters(mixedPool, { multipleChoice: false, trueFalse: false, practical: true, shortAnswer: false }).map(q => q.id),
    ['filt-match', 'filt-order']
  );
  assert.deepEqual(
    filterQuestionsByTypeFilters(mixedPool, { multipleChoice: false, trueFalse: false, practical: false, shortAnswer: true }).map(q => q.id),
    ['filt-sa']
  );
  assert.equal(isQuestionAllowedByFilters(saQ, DEFAULT_SMART_STUDY_TYPE_FILTERS), false);

  assert.equal(
    hasDuplicateOrGenericSectionTitles(
      [
        { index: 1, title: 'Epífisis proximal' },
        { index: 2, title: 'Diáfisis radial' },
      ],
      { 1: '=== MATERIAL DE ESTUDIO 1: HUMERO (HUMERO.pdf) ===', 2: '[Página 4]' }
    ),
    true,
    'Debe detectar marcadores de página o banners .pdf en persistedTitles'
  );
  assert.equal(
    hasDuplicateOrGenericSectionTitles(
      [
        { index: 1, title: 'Epífisis proximal' },
        { index: 2, title: 'Diáfisis radial' },
      ],
      { 1: 'Epífisis proximal', 2: '• Mal unión' }
    ),
    true,
    'Debe detectar fragmentos con viñeta inicial "• " en persistedTitles'
  );

  // 17e. partitionDocumentIntoSections limpia ruido tipo === MATERIAL DE ESTUDIO ===, [Página N] y viñetas
  const noisyChunks: DocumentChunk[] = [
    {
      id: 'noise-1',
      chunkIndex: 0,
      heading: '=== MATERIAL DE ESTUDIO 1: HUMERO (HUMERO.pdf) ===',
      text: '=== MATERIAL DE ESTUDIO 1: HUMERO (HUMERO.pdf) ===\nClasificación de Neer en cuatro segmentos anatómicos.',
      tokenCount: 40,
      pageOrSlide: 1,
    },
    {
      id: 'noise-2',
      chunkIndex: 1,
      heading: '[Página 4]',
      text: '[Página 4]\n• Criterios de Hertel para isquemia cefálica.',
      tokenCount: 40,
      pageOrSlide: 4,
    },
    {
      id: 'noise-3',
      chunkIndex: 2,
      text: '[Página 5]\n• Mal unión\nConsolidación viciosa tras fractura del troquíter.',
      tokenCount: 40,
      pageOrSlide: 5,
    },
  ];
  const cleanSections = partitionDocumentIntoSections(noisyChunks, '', 3);
  assert.ok(cleanSections.length >= 2, `Debe generar al menos 2 secciones (obtuvo ${cleanSections.length})`);
  for (const s of cleanSections) {
    assert.equal(/===|MATERIAL DE ESTUDIO|\.pdf|\[?P[aá]gina\s+\d+\]?|^[•\-*]/i.test(s.title), false, `Título ruidoso no limpiado: ${s.title}`);
  }

  // 17f. Limpieza de prefijos "Diapositiva N:", capitalización y rechazo en persistedTitles
  assert.equal(cleanSectionTitleLabel('Diapositiva 1: Tumores vasculares'), 'Tumores vasculares');
  assert.equal(cleanSectionTitleLabel('Diapositiva 19: fenómeno de Kasabach-Merritt'), 'Fenómeno de Kasabach-Merritt');
  assert.equal(cleanSectionTitleLabel('[Página 4] Diapositiva 4 - Clasificación AO'), 'Clasificación AO');
  assert.equal(
    hasDuplicateOrGenericSectionTitles(
      [
        { index: 1, title: 'Tumores vasculares' },
        { index: 2, title: 'Clasificación ISSVA' },
      ],
      { 1: 'Diapositiva 1: Tumores vasculares', 2: 'Diapositiva 5: Clasificación' }
    ),
    true,
    'Debe exigir regeneración limpia cuando persistedTitles incluye "Diapositiva N:"'
  );
  const slideHeadingChunks: DocumentChunk[] = [
    {
      id: 'slide-1',
      chunkIndex: 0,
      heading: 'Diapositiva 1: Tumores vasculares',
      text: 'Los hemangiomas infantiles proliferan durante los primeros meses de vida.',
      tokenCount: 40,
      pageOrSlide: 1,
    },
    {
      id: 'slide-2',
      chunkIndex: 1,
      heading: 'Diapositiva 5: Clasificación ISSVA',
      text: 'ISSVA divide anomalías vasculares en tumores y malformaciones.',
      tokenCount: 40,
      pageOrSlide: 5,
    },
    {
      id: 'slide-3',
      chunkIndex: 2,
      heading: 'Diapositiva 19: fenómeno de Kasabach-Merritt',
      text: 'Coagulopatía por atrapamiento plaquetario en hemangioendotelioma kaposiforme.',
      tokenCount: 40,
      pageOrSlide: 19,
    },
  ];
  const slideSections = partitionDocumentIntoSections(slideHeadingChunks, '', 3);
  assert.ok(slideSections.length >= 2);
  for (const s of slideSections) {
    assert.equal(/\b(diapositiva|slide|p[aá]gina)\s+\d+/i.test(s.title), false, `No debe conservar prefijo de diapositiva: ${s.title}`);
  }

  // 17g. safeParseAIJSON limpia bloques <think>...</think> y partitionDocumentIntoSections evita "A / B" y "Contenido"
  const thinkWrapped = safeParseAIJSON<{ preguntas: Array<{ id: number }> }>(
    '<think>Evaluando { "nota": 1 } antes de responder</think>\n{"preguntas":[{"id":1}]}'
  );
  assert.equal(thinkWrapped?.preguntas?.length, 1, 'safeParseAIJSON debe ignorar llaves dentro de <think>...</think>');

  const unclosedThinkJson = safeParseAIJSON<{ preguntas: Array<{ id: number }> }>(
    '<think>Razonamiento parcial sin cierre\n```json\n{"preguntas":[{"id":2}]}\n```'
  );
  assert.equal(unclosedThinkJson?.preguntas?.[0]?.id, 2, 'safeParseAIJSON debe rescatar JSON cuando <think> quedó abierto');

  const slashChunks: DocumentChunk[] = [
    {
      id: 'sl-1',
      chunkIndex: 0,
      heading: 'Tumores vasculares',
      text: 'Neoplasias endoteliales proliferativas.',
      tokenCount: 25,
      pageOrSlide: 1,
    },
    {
      id: 'sl-2',
      chunkIndex: 1,
      heading: 'Contenido',
      text: 'Índice de tumores y malformaciones.',
      tokenCount: 25,
      pageOrSlide: 2,
    },
    {
      id: 'sl-3',
      chunkIndex: 2,
      heading: 'Clasificación ISSVA',
      text: 'Tumores benignos vs malignos.',
      tokenCount: 25,
      pageOrSlide: 3,
    },
  ];
  const noSlashSections = partitionDocumentIntoSections(slashChunks, '', 3);
  for (const s of noSlashSections) {
    assert.equal(s.title.includes(' / '), false, `No debe concatenar encabezados con " / ": ${s.title}`);
    assert.notEqual(s.title.toLowerCase(), 'contenido', 'No debe conservar encabezado genérico "Contenido"');
  }

  console.log('✓ 17. Filtros estrictos (Respuesta Corta OFF por defecto), títulos únicos sin repetición, diapositivas, <think> ni ruido verificados');
}

console.log('ALL SMART STUDY & ORAL DIVERSITY TESTS PASSED');
