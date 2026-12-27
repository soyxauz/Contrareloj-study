import assert from 'node:assert/strict';
import type { DocumentChunk, Question } from '../src/types';
import * as planner from '../src/engine/smartStudyPlanner';
import {
  buildCompactAuditReferenceText,
  generateTargetedPedagogicalQuestions,
  partitionDocumentIntoSections,
  selectDiverseChunksForProgressiveBlock,
  saveAISettings,
  clearGroqKeyCooldown,
} from '../src/services/aiService';

const results: Array<{ name: string; pass: boolean; err?: unknown }> = [];

async function run(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    console.log(`PASS: ${name}`);
    results.push({ name, pass: true });
  } catch (err) {
    console.error(`FAIL: ${name}`);
    console.error(err instanceof Error ? err.message : err);
    results.push({ name, pass: false, err });
  }
}

const BIOCHEM_TOPICS = [
  { name: 'Glucólisis anaerobia', enzyme: 'Fosfofructocinasa-1', fact: 'la fosfofructocinasa-1 cataliza la conversión de fructosa-6-fosfato en fructosa-1,6-bisfosfato como paso limitante' },
  { name: 'Ciclo de Krebs', enzyme: 'Isocitrato deshidrogenasa', fact: 'la isocitrato deshidrogenasa produce NADH mitocondrial y libera la primera molécula de CO2' },
  { name: 'Cadena respiratoria', enzyme: 'Citocromo c oxidasa', fact: 'el complejo IV citocromo c oxidasa reduce el oxígeno molecular a agua bombeando protones' },
  { name: 'Beta oxidación', enzyme: 'Carnitina palmitoiltransferasa I', fact: 'la carnitina palmitoiltransferasa I transporta acil-CoA de cadena larga hacia la matriz mitocondrial' },
  { name: 'Gluconeogénesis', enzyme: 'Piruvato carboxilasa', fact: 'la piruvato carboxilasa convierte piruvato en oxalacetato usando biotina y acetil-CoA alostérico' },
  { name: 'Vía pentosas fosfato', enzyme: 'Glucosa-6-fosfato deshidrogenasa', fact: 'la glucosa-6-fosfato deshidrogenasa genera NADPH esencial para regenerar glutatión reducido' },
  { name: 'Ciclo de la urea', enzyme: 'Carbamoil fosfato sintetasa I', fact: 'la carbamoil fosfato sintetasa I mitocondrial se activa obligatoriamente por N-acetilglutamato' },
  { name: 'Glucogenólisis', enzyme: 'Glucógeno fosforilasa', fact: 'la glucógeno fosforilasa escinde enlaces glucosídicos alfa-1,4 liberando glucosa-1-fosfato' },
  { name: 'Cetogénesis hepática', enzyme: 'HMG-CoA sintasa mitocondrial', fact: 'la HMG-CoA sintasa mitocondrial condensa acetoacetil-CoA con acetil-CoA en hepatocitos' },
  { name: 'Síntesis de colesterol', enzyme: 'HMG-CoA reductasa', fact: 'la HMG-CoA reductasa del retículo endoplasmático es el punto regulador inhibido por estatinas' },
];

function makeAcademicChunks(): DocumentChunk[] {
  return [
    {
      id: 'chk-0-cover',
      chunkIndex: 0,
      pageOrSlide: 1,
      heading: 'Portada y Sílabo',
      text: 'Universidad Nacional - Facultad de Medicina. Docente: Dr. Juan Pérez. Créditos: 3. Sílabo y Bibliografía oficial 2026.',
      tokenCount: 30,
    },
    ...BIOCHEM_TOPICS.map((t, i) => ({
      id: `chk-${i + 1}`,
      chunkIndex: i + 1,
      pageOrSlide: i + 2,
      heading: t.name,
      text:
        `Panorama general de ${t.name} en fisiología humana, integración tisular entre hepatocitos, miocitos y eritrocitos, variaciones metabólicas entre estado posprandial y ayuno prolongado con participación de señalización hormonal. `.repeat(
          3
        ) + `DATO DECISIVO DEL BLOQUE ${i + 1}: ${t.fact}.`,
      tokenCount: 190,
    })),
  ];
}

function makeInitialEasyQuestions(): Question[] {
  return BIOCHEM_TOPICS.slice(0, 8).map((t, i) => ({
    id: `init-easy-${i + 1}`,
    type: 'multiple-choice',
    difficulty: 'easy',
    topic: `Regulación hormonal en ${t.name}`,
    question: `¿Qué hormona pancreática predomina tras la ingesta sobre ${t.name}?`,
    options: ['Insulina', 'Cortisol', 'Adrenalina', 'Aldosterona'],
    correctIndex: 0,
    explanation: `La insulina modula ${t.name}.`,
    sourceChunkId: `chk-${i + 1}`,
    sourcePageOrSlide: i + 2,
  }));
}

function makeDistinctQuestionsForDifficulty(
  difficulty: 'easy' | 'medium' | 'hard',
  idPrefix: string
): Question[] {
  const stems = [
    (t: typeof BIOCHEM_TOPICS[number]) => `En un hepatocito con alta carga energética, ¿qué enzima controla el paso limitante de ${t.name}?`,
    (t: typeof BIOCHEM_TOPICS[number]) => `Al evaluar el rendimiento mitocondrial de ${t.name}, ¿qué catalizador genera NADH y libera CO2?`,
    (t: typeof BIOCHEM_TOPICS[number]) => `Durante la fosforilación oxidativa en ${t.name}, ¿qué complejo reduce el oxígeno molecular a agua?`,
    (t: typeof BIOCHEM_TOPICS[number]) => `Para ingresar ácidos grasos largos durante ${t.name}, ¿qué transferasa es inhibida por malonil-CoA?`,
    (t: typeof BIOCHEM_TOPICS[number]) => `En ayuno sostenido durante ${t.name}, ¿qué carboxilasa dependiente de biotina produce oxalacetato?`,
    (t: typeof BIOCHEM_TOPICS[number]) => `Ante estrés oxidativo eritrocitario en ${t.name}, ¿qué deshidrogenasa aporta NADPH protector?`,
    (t: typeof BIOCHEM_TOPICS[number]) => `En la detoxificación de amonio en ${t.name}, ¿qué sintetasa requiere N-acetilglutamato?`,
    (t: typeof BIOCHEM_TOPICS[number]) => `Para movilizar reservas en ${t.name}, ¿qué enzima rompe enlaces alfa-1,4 hacia glucosa-1-fosfato?`,
    (t: typeof BIOCHEM_TOPICS[number]) => `Durante cetosis hepática en ${t.name}, ¿qué sintasa mitocondrial condensa acetoacetil-CoA?`,
    (t: typeof BIOCHEM_TOPICS[number]) => `Al prescribir estatinas en ${t.name}, ¿qué reductasa microsomal resulta inhibida competitivamente?`,
  ];
  return BIOCHEM_TOPICS.map((t, i) => ({
    id: `${idPrefix}-${i + 1}`,
    type: 'multiple-choice',
    difficulty,
    topic: t.enzyme,
    question: stems[i](t),
    options: [t.enzyme, 'Hexocinasa pancreática', 'Aldolasa B citosólica', 'Enolasa muscular'],
    correctIndex: 0,
    explanation: t.fact,
    sourceExcerpt: `DATO DECISIVO DEL BLOQUE ${i + 1}: ${t.fact}.`,
    sourceChunkId: `chk-${i + 1}`,
    sourcePageOrSlide: i + 2,
  }));
}

async function main() {
  // 1. La Tuerca cross-difficulty merge: switching to Nivel 3 MUST NOT drop 8/10 hard questions because easy already covered chk-1..chk-8
  await run('mergeFreshGeneratedQuestions keeps all 10 distinct hard questions when switching difficulty in La Tuerca', () => {
    const mergeFn = (planner as any).mergeFreshGeneratedQuestions;
    assert.equal(typeof mergeFn, 'function', 'mergeFreshGeneratedQuestions must be exported from smartStudyPlanner');

    const chunks = makeAcademicChunks();
    const existingEasy = makeInitialEasyQuestions(); // covers chk-1..chk-8 in easy
    const generatedHard10 = makeDistinctQuestionsForDifficulty('hard', 'gear-hard');

    const merged: Question[] = mergeFn(generatedHard10, existingEasy, {
      kitTitle: 'Bioquímica Metabólica',
      targetDifficulty: 'hard',
      eligibleAcademicChunkIds: chunks.filter(c => c.id !== 'chk-0-cover').map(c => c.id),
      desiredBatchSize: 10,
    });

    assert.equal(merged.length, 10, `Expected all 10 distinct hard questions to survive, got ${merged.length}`);
  });

  // 2. Boilerplate + 2 uncovered chunks cliff: prefetching 10 distinct easy questions MUST NOT amputate batch to 2
  await run('mergeFreshGeneratedQuestions avoids 10->2 cliff when boilerplate + 2 uncovered chunks exist in same difficulty', () => {
    const mergeFn = (planner as any).mergeFreshGeneratedQuestions;
    assert.equal(typeof mergeFn, 'function', 'mergeFreshGeneratedQuestions must be exported from smartStudyPlanner');

    const chunks = makeAcademicChunks();
    const existingEasy = makeInitialEasyQuestions(); // chk-1..chk-8 covered once; chk-9, chk-10 uncovered; chk-0-cover boilerplate
    const generatedEasy10 = makeDistinctQuestionsForDifficulty('easy', 'prefetch-easy');

    const merged: Question[] = mergeFn(generatedEasy10, existingEasy, {
      kitTitle: 'Bioquímica Metabólica',
      targetDifficulty: 'easy',
      eligibleAcademicChunkIds: chunks.filter(c => c.id !== 'chk-0-cover').map(c => c.id),
      desiredBatchSize: 10,
    });

    assert.equal(merged.length, 10, `Expected all 10 semantically distinct easy questions to survive, got ${merged.length}`);
    // Uncovered chunks (chk-9, chk-10) should be prioritized first
    const firstTwoChunks = new Set(merged.slice(0, 2).map(q => q.sourceChunkId));
    assert.ok(firstTwoChunks.has('chk-9') && firstTwoChunks.has('chk-10'), 'Uncovered chunks must be prioritized first');
  });

  // 3. countEligibleUnseenQuestions accurately respects section filter, skipped IDs, answered IDs, and type filters
  await run('countEligibleUnseenQuestions filters by selectedSectionIndices, skippedIds, answeredIds, and difficulty', () => {
    const countFn = (planner as any).countEligibleUnseenQuestions;
    assert.equal(typeof countFn, 'function', 'countEligibleUnseenQuestions must be exported from smartStudyPlanner');

    const qs = makeDistinctQuestionsForDifficulty('easy', 'sec-q');
    const getSection = (q: Question) => (Number(q.sourceChunkId?.replace('chk-', '')) <= 5 ? 1 : 2);

    // Section 1 has 5 unseen, Section 2 has 5 unseen. Mark 4 of Section 2 answered/skipped -> only 1 left in Section 2!
    const unseenInSec2 = countFn({
      questions: qs,
      targetDifficulty: 'easy',
      typeFilters: planner.DEFAULT_SMART_STUDY_TYPE_FILTERS,
      selectedSectionIndices: [2],
      getQuestionSectionIndex: getSection,
      isAnswered: (id: string) => id === 'sec-q-6' || id === 'sec-q-7',
      isCorrectlyAnswered: (id: string) => id === 'sec-q-8',
      isSkipped: (id: string) => id === 'sec-q-9',
    });

    assert.equal(unseenInSec2, 1, `Expected 1 eligible unseen question in Section 2, got ${unseenInSec2}`);
  });

  // 4. Rolling buffer prefetch gate & deferred retry delay
  await run('shouldTriggerSmartStudyPrefetch triggers at unseen<=5, bypasses spacing on gear switch, continues past 12 blocks, and computes retry delay', () => {
    const retryDelayFn = (planner as any).computePrefetchRetryDelayMs;
    assert.equal(typeof retryDelayFn, 'function', 'computePrefetchRetryDelayMs must be exported from smartStudyPlanner');

    // Rolling buffer: unseen=5 triggers after spacing (>= 3000ms), unseen=6 does not
    assert.equal(
      planner.shouldTriggerSmartStudyPrefetch({
        unseenInPoolCount: 5,
        isPoolCompletelyExhausted: false,
        msSinceLastPrefetchAttempt: 3500,
        allRoutesInCooldown: false,
        isManualAction: false,
        autoBlocksGeneratedThisSession: 15, // past old 12-block wall!
      }),
      true
    );
    assert.equal(
      planner.shouldTriggerSmartStudyPrefetch({
        unseenInPoolCount: 6,
        isPoolCompletelyExhausted: false,
        msSinceLastPrefetchAttempt: 60000,
        allRoutesInCooldown: false,
        isManualAction: false,
        autoBlocksGeneratedThisSession: 0,
      }),
      false
    );

    // Gear instant-switch bypasses spacing when healthy
    assert.equal(
      planner.shouldTriggerSmartStudyPrefetch({
        unseenInPoolCount: 2,
        isPoolCompletelyExhausted: false,
        msSinceLastPrefetchAttempt: 200,
        allRoutesInCooldown: false,
        isManualAction: false,
        autoBlocksGeneratedThisSession: 3,
        bypassSpacing: true,
      } as any),
      true
    );

    // Exhausted pool with non-429 triggers after 1500ms; if called at 500ms, retryDelay returns ~1000ms
    const delayWhenExhausted = retryDelayFn({
      unseenInPoolCount: 0,
      isPoolCompletelyExhausted: true,
      msSinceLastPrefetchAttempt: 500,
      allRoutesInCooldown: false,
      isManualAction: false,
      autoBlocksGeneratedThisSession: 2,
      lastAttemptFailedWith429: false,
    });
    assert.equal(delayWhenExhausted, 1000, `Expected 1000ms deferred retry delay, got ${delayWhenExhausted}`);

    // Cooldown returns null delay (never spams during 429 cooldown)
    const delayInCooldown = retryDelayFn({
      unseenInPoolCount: 0,
      isPoolCompletelyExhausted: true,
      msSinceLastPrefetchAttempt: 500,
      allRoutesInCooldown: true,
      isManualAction: false,
      autoBlocksGeneratedThisSession: 2,
    });
    assert.equal(delayInCooldown, null);
  });

  // 5. Audit reference text MUST preserve all 10 chunks & tail facts when given 5400-char budget
  await run('buildCompactAuditReferenceText exposes tail facts for all 10 questions within 5400-char audit budget', () => {
    const chunks = makeAcademicChunks();
    const qs10 = makeDistinctQuestionsForDifficulty('medium', 'audit-q');
    const ref = buildCompactAuditReferenceText(qs10, chunks, '', 5400);

    assert.ok(ref.length <= 5400, `Audit ref exceeded budget: ${ref.length}`);
    let visibleCount = 0;
    for (let i = 0; i < qs10.length; i++) {
      const marker = `DATO DECISIVO DEL BLOQUE ${i + 1}`;
      if (ref.includes(marker)) visibleCount++;
    }
    assert.equal(visibleCount, 10, `Expected all 10 tail facts visible in audit reference, got only ${visibleCount}/10`);
  });

  // 6. Progressive block schedule supports 80/20 active-first and 100% active focus
  await run('selectDiverseChunksForProgressiveBlock supports 80/20 active-first and 100% active focus for 10-question batches', () => {
    const chunks = makeAcademicChunks();
    const sections = partitionDocumentIntoSections(chunks, '');
    const sel80 = (selectDiverseChunksForProgressiveBlock as any)(
      sections,
      [],
      'easy',
      'auto',
      10,
      [],
      { activeRatio: 0.8 }
    );
    assert.equal(sel80.selectedChunks.length, 10);
    assert.equal(sel80.difficultySchedule.filter((d: string) => d === 'easy').length, 8);
    assert.equal(sel80.difficultySchedule.filter((d: string) => d === 'medium').length, 2);
    // Active level slots must come first (slots 0..7)
    assert.ok(sel80.difficultySchedule.slice(0, 8).every((d: string) => d === 'easy'), 'Active difficulty must occupy slots 0..7');

    const sel100 = (selectDiverseChunksForProgressiveBlock as any)(
      sections,
      [],
      'medium',
      'auto',
      10,
      [],
      { activeRatio: 1 }
    );
    assert.equal(sel100.difficultySchedule.filter((d: string) => d === 'medium').length, 10);
  });

  // 7. generateTargetedPedagogicalQuestions sends >=4400 max_tokens on Qwen and runs top-up pass if pass 1 returns < 6 valid
  await run('generateTargetedPedagogicalQuestions uses >=4400 max_tokens on Qwen and runs automatic top-up pass if pass 1 yields < 6 valid questions', async () => {
    const memStore = new Map<string, string>();
    const prevLS = (globalThis as any).localStorage;
    (globalThis as any).localStorage = {
      getItem: (k: string) => memStore.get(k) ?? null,
      setItem: (k: string, v: string) => { memStore.set(k, String(v)); },
      removeItem: (k: string) => { memStore.delete(k); },
      clear: () => { memStore.clear(); },
    };
    const chunks = makeAcademicChunks();
    clearGroqKeyCooldown();
    saveAISettings({
      enabled: true,
      provider: 'openai-compatible',
      baseUrl: 'https://api.groq.com/openai/v1',
      apiKey: 'gsk_test_gear_prefetch_1234567890abcdef',
      model: 'qwen/qwen3.8-27b',
      timeoutMs: 30000,
    });

    const originalFetch = globalThis.fetch;
    const capturedRequests: Array<{ maxTokens: number; isAudit: boolean }> = [];
    let genCallIdx = 0;

    const distinctStems = [
      'En un hepatocito con alta carga energética, ¿qué enzima controla el paso limitante de la glucólisis anaerobia?',
      'Al evaluar el rendimiento mitocondrial del ciclo de Krebs, ¿qué catalizador genera NADH y libera CO2?',
      'Durante la fosforilación oxidativa de la cadena respiratoria, ¿qué complejo reduce el oxígeno molecular a agua?',
      'Para ingresar ácidos grasos de cadena larga en la beta oxidación, ¿qué transferasa inhibe el malonil-CoA?',
      'En ayuno sostenido durante la gluconeogénesis, ¿qué carboxilasa dependiente de biotina produce oxalacetato?',
      'Ante estrés oxidativo eritrocitario en la vía pentosas fosfato, ¿qué deshidrogenasa aporta NADPH protector?',
      'En la detoxificación hepática de amonio del ciclo de la urea, ¿qué sintetasa requiere N-acetilglutamato?',
      'Para movilizar reservas durante la glucogenólisis, ¿qué enzima escinde enlaces alfa-1,4 hacia glucosa-1-fosfato?',
      'Durante la cetogénesis hepática en cetosis, ¿qué sintasa mitocondrial condensa acetoacetil-CoA con acetil-CoA?',
      'Al prescribir estatinas sobre la síntesis de colesterol, ¿qué reductasa microsomal resulta inhibida?',
    ];

    const makeRawAIItem = (idx: number, topicObj: typeof BIOCHEM_TOPICS[number], chunkId: string) => ({
      id: idx + 1,
      chunk_id_origen: chunkId,
      dificultad: 'hard',
      tipo: 'multiple-choice',
      concepto_evaluado: topicObj.enzyme,
      pregunta: distinctStems[idx],
      opciones: {
        A: `${topicObj.enzyme} como catalizador específico de la ruta`,
        B: 'Hexocinasa IV hepática de baja afinidad',
        C: 'Aldolasa B citosólica de fructosa',
        D: 'Enolasa muscular anaeróbica',
      },
      respuesta_correcta: 'A',
      cita_textual_exacta: `DATO DECISIVO DEL BLOQUE ${idx + 1}: ${topicObj.fact}.`,
      verificacion_fidelidad: 'Coincide exactamente con el dato decisivo del documento.',
      retroalimentacion: {
        busqueda_google: {
          consulta: `${topicObj.enzyme} ${topicObj.name}`,
          tres_vinetas: [
            `${topicObj.enzyme} es la enzima responsable en ${topicObj.name}.`,
            `Mecanismo: ${topicObj.fact}.`,
            'Las demás enzimas pertenecen a otras rutas metabólicas.',
          ],
          termino_imagen: `${topicObj.name} metabolismo`,
        },
      },
    });

    globalThis.fetch = (async (_url: any, init?: RequestInit) => {
      const parsedBody = JSON.parse(String(init?.body || '{}'));
      const sys = String(parsedBody.messages?.[0]?.content || '');
      const isAudit = /Auditor Lógico y Académico/i.test(sys);
      capturedRequests.push({ maxTokens: Number(parsedBody.max_tokens || 0), isAudit });

      if (isAudit) {
        const userContent = String(parsedBody.messages?.[1]?.content || '');
        const countMatch = userContent.match(/PREGUNTAS \((\d+)\):/);
        const n = countMatch ? Number(countMatch[1]) : 4;
        const evals = Array.from({ length: n }, (_, i) => ({ indice: i, estado: 'ok' }));
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify({ evaluaciones: evals }) }, finish_reason: 'stop' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      genCallIdx++;
      // Pass 1 simulates only 4 items returned (e.g. model stopped early); Pass 2 (top-up) returns 5 more distinct items!
      const items =
        genCallIdx === 1
          ? [0, 1, 2, 3].map(i => makeRawAIItem(i, BIOCHEM_TOPICS[i], `chk-${i + 1}`))
          : [4, 5, 6, 7, 8].map(i => makeRawAIItem(i, BIOCHEM_TOPICS[i], `chk-${i + 1}`));

      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  analisis_del_documento: { disciplina_detectada: 'Bioquímica', tema_central: 'Metabolismo' },
                  preguntas: items,
                }),
              },
              finish_reason: 'stop',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    try {
      const result = await generateTargetedPedagogicalQuestions(
        chunks.map(c => c.text).join('\n\n'),
        '',
        3,
        10,
        chunks,
        [],
        {
          kitTitle: 'Bioquímica Metabólica',
          kitCategory: 'Bioquímica',
          enableSemanticAudit: true,
        }
      );

      const firstGenReq = capturedRequests.find(r => !r.isAudit);
      assert.ok(firstGenReq && firstGenReq.maxTokens >= 4400, `Expected first generation max_tokens >= 4400 on Qwen, got ${firstGenReq?.maxTokens}`);
      assert.ok(genCallIdx >= 2, `Expected automatic top-up pass when pass 1 returned only 4 questions, got ${genCallIdx} gen call(s)`);
      assert.ok(result.length >= 8, `Expected >= 8 valid questions after automatic top-up, got ${result.length}`);
    } finally {
      globalThis.fetch = originalFetch;
      if (prevLS === undefined) {
        delete (globalThis as any).localStorage;
      } else {
        (globalThis as any).localStorage = prevLS;
      }
    }
  });

  const failed = results.filter(r => !r.pass);
  console.log(`\nSummary: ${results.length - failed.length}/${results.length} passed`);
  if (failed.length > 0) process.exit(1);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
