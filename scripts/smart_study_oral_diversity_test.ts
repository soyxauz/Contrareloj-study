import assert from 'node:assert/strict';
import type { DocumentChunk, Question, StudyKit } from '../src/types';
import {
  partitionDocumentIntoSections,
  mergeSectionsForInitialBatch,
  selectUncoveredSectionAndChunks,
  buildContextualDocumentBrief,
} from '../src/services/aiService';
import {
  isQuestionCompliantWithStandard,
  filterCompliantQuestions,
} from '../src/utils/questionValidator';
import {
  extractSessionPreferences,
  resolveOralTargetSection,
  splitForSpeechAdaptive,
} from '../src/engine/oralSessionPlanner';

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

console.log('ALL SMART STUDY & ORAL DIVERSITY TESTS PASSED');
