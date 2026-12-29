import assert from 'node:assert/strict';
import type { DocumentChunk, Question } from '../src/types';
import * as planner from '../src/engine/smartStudyPlanner';
import {
  buildCompactAuditReferenceText,
  buildPerQuestionChunkPlan,
  fitMessagesToGroqTpmBudget,
  generateAIPedagogicalQuestions,
  generateTargetedPedagogicalQuestions,
  normalizeRawAIQuestionItem,
  partitionDocumentIntoSections,
  queryAICompletion,
  selectDiverseChunksForProgressiveBlock,
  saveAISettings,
  clearGroqKeyCooldown,
  GROQ_PRIMARY_MODEL,
} from '../src/services/aiService';
import * as aiService from '../src/services/aiService';
import * as interleaving from '../src/engine/topicInterleaving';
import { auditAndFilterGeneratedQuestions } from '../src/utils/questionValidator';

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

  // 7. generateTargetedPedagogicalQuestions stays under 8000 TPM on Qwen (fast single-call when clean, top-up if < 5 valid)
  await run('generateTargetedPedagogicalQuestions stays within Groq 8K TPM budget, skips redundant 2nd audit LLM call when clean, and tops up if short', async () => {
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
    const capturedRequests: Array<{
      maxTokens: number;
      estTotalTokens: number;
      isAudit: boolean;
      reasoningEffort: unknown;
      hasResponseFormat: boolean;
    }> = [];
    let genCallIdx = 0;
    let successfulGenPasses = 0;
    let mode: 'targeted' | 'retry400' | 'salvage400' = 'targeted';

    const distinctStems = [
      'En un hepatocito con alta carga energética, ¿qué enzima controla el paso limitante de la glucólisis anaerobia?',
      'Al evaluar el rendimiento mitocondrial del ciclo de Krebs, ¿qué catalizador genera NADH y libera CO2?',
      'Durante la fosforilación oxidativa de la cadena respiratoria, ¿qué complejo reduce el oxígeno molecular a agua?',
      'Para ingresar ácidos grasos largos en la beta oxidación, ¿qué proteína transportadora es regulada por malonil-CoA?',
      'En ayuno sostenido durante la gluconeogénesis, ¿qué enzima dependiente de biotina produce oxalacetato?',
      'Ante estrés oxidativo eritrocitario en la vía pentosas fosfato, ¿qué enzima citosólica aporta NADPH protector?',
      'En la detoxificación hepática de amonio del ciclo de la urea, ¿qué enzima mitocondrial requiere N-acetilglutamato?',
      'Para movilizar reservas durante la glucogenólisis, ¿qué catalizador escinde enlaces alfa-1,4 hacia glucosa-1-fosfato?',
    ];

    const makeRawAIItem = (idx: number, topicObj: typeof BIOCHEM_TOPICS[number], chunkId: string) => ({
      id: idx + 1,
      chunk_id_origen: chunkId,
      dificultad: 'hard',
      tipo: 'multiple-choice',
      concepto_evaluado: topicObj.enzyme,
      pregunta: distinctStems[idx],
      opciones: {
        A: topicObj.enzyme,
        B: BIOCHEM_TOPICS[(idx + 2) % BIOCHEM_TOPICS.length].enzyme,
        C: BIOCHEM_TOPICS[(idx + 5) % BIOCHEM_TOPICS.length].enzyme,
        D: BIOCHEM_TOPICS[(idx + 7) % BIOCHEM_TOPICS.length].enzyme,
      },
      respuesta_correcta: 'A',
      cita_textual_exacta: `DATO DECISIVO DEL BLOQUE ${idx + 1}: ${topicObj.fact}.`,
      retroalimentacion: {
        busqueda_google: {
          consulta: `${topicObj.enzyme} ${topicObj.name}`,
          tres_vinetas: [
            `${topicObj.enzyme} actúa específicamente en ${topicObj.name}.`,
            `Mecanismo: ${topicObj.fact}.`,
            'Las demás enzimas pertenecen a rutas metabólicas diferentes.',
          ],
        },
      },
    });

    globalThis.fetch = (async (_url: any, init?: RequestInit) => {
      const parsedBody = JSON.parse(String(init?.body || '{}'));
      const msgs = Array.isArray(parsedBody.messages) ? parsedBody.messages : [];
      const totalChars = msgs.reduce((acc: number, m: any) => acc + String(m?.content || '').length, 0);
      const estInput = Math.ceil(totalChars / 3.0);
      const maxTok = Number(parsedBody.max_tokens || 0);
      const sys = String(msgs[0]?.content || '');
      const isAudit = /Auditor Lógico y Académico/i.test(sys);
      capturedRequests.push({
        maxTokens: maxTok,
        estTotalTokens: estInput + maxTok,
        isAudit,
        reasoningEffort: parsedBody.reasoning_effort,
        hasResponseFormat: Boolean(parsedBody.response_format),
      });

      if (mode === 'retry400') {
        if (parsedBody.response_format) {
          return new Response(
            JSON.stringify({ error: { message: 'Failed to generate JSON', code: 'json_validate_failed' } }),
            { status: 400, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify({ preguntas: [makeRawAIItem(0, BIOCHEM_TOPICS[0], 'chk-1')] }) }, finish_reason: 'stop' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (mode === 'salvage400') {
        const threeCompletePlusTruncated =
          '{"preguntas":[' +
          [0, 1, 2].map(i => JSON.stringify(makeRawAIItem(i, BIOCHEM_TOPICS[i], `chk-${i + 1}`))).join(',') +
          ',{"id":4,"pregunta":"Truncada a mitad';
        return new Response(
          JSON.stringify({
            error: {
              message: 'Failed to generate JSON',
              code: 'json_validate_failed',
              failed_generation: threeCompletePlusTruncated,
            },
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (isAudit) {
        const userContent = String(msgs[1]?.content || '');
        const countMatch = userContent.match(/PREGUNTAS \((\d+)\):/);
        const n = countMatch ? Number(countMatch[1]) : 3;
        const evals = Array.from({ length: n }, (_, i) => ({ indice: i, estado: 'ok' }));
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify({ evaluaciones: evals }) }, finish_reason: 'stop' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      genCallIdx++;
      void genCallIdx;
      successfulGenPasses++;
      const items =
        successfulGenPasses === 1
          ? [0, 1, 2].map(i => makeRawAIItem(i, BIOCHEM_TOPICS[i], `chk-${i + 1}`))
          : [3, 4, 5, 6].map(i => makeRawAIItem(i, BIOCHEM_TOPICS[i], `chk-${i + 1}`));

      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({ preguntas: items }),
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
        6,
        chunks,
        [],
        {
          kitTitle: 'Bioquímica Metabólica',
          kitCategory: 'Bioquímica',
          enableSemanticAudit: true,
        }
      );

      // Every request sent to Groq Qwen MUST stay <= 7400 total tokens so it never trips Groq Free Tier 8000 TPM
      for (const req of capturedRequests) {
        assert.ok(
          req.estTotalTokens <= 7400,
          `Groq request exceeded 7400 safe TPM ceiling (${req.estTotalTokens} tokens, maxTokens=${req.maxTokens})`
        );
        assert.equal(
          req.reasoningEffort,
          'none',
          `Qwen JSON request must keep reasoning_effort="none" even after HTTP 400 response_format fallback, got ${String(req.reasoningEffort)}`
        );
      }
      // Clean batches (0 deterministic defects) MUST NOT waste a slow 2nd blocking audit LLM call
      assert.equal(
        capturedRequests.filter(r => r.isAudit).length,
        0,
        'Clean batches with 0 deterministic defects should not trigger a blocking 2nd LLM audit call'
      );
      assert.ok(result.length >= 6, `Expected >= 6 valid questions after fast top-up, got ${result.length}`);

      // Verify HTTP 400 response_format fallback keeps reasoning_effort: 'none' on Qwen
      const beforeRetryLen = capturedRequests.length;
      mode = 'retry400';
      await queryAICompletion(
        [
          { role: 'system', content: 'Devuelve JSON.' },
          { role: 'user', content: 'Genera 1 pregunta sobre fisiología.' },
        ],
        true,
        undefined,
        { max_tokens: 1200, disableStrictJsonObject: false }
      );
      const retrySlice = capturedRequests.slice(beforeRetryLen);
      assert.equal(retrySlice.length, 2, 'Expected initial 400 + 1 relaxed retry without response_format');
      assert.equal(retrySlice[0].hasResponseFormat, true);
      assert.equal(retrySlice[1].hasResponseFormat, false);
      assert.equal(retrySlice[1].reasoningEffort, 'none', 'Relaxed retry on Qwen must keep reasoning_effort="none"');

      // Verify HTTP 400 json_validate_failed with >=3 complete questions in failed_generation salvages in 1 single call (0 extra retries)
      const beforeSalvageLen = capturedRequests.length;
      mode = 'salvage400';
      const salvagedJson = await queryAICompletion(
        [
          { role: 'system', content: 'Devuelve JSON.' },
          { role: 'user', content: 'Genera preguntas sobre bioquímica.' },
        ],
        true,
        undefined,
        { max_tokens: 1200, disableStrictJsonObject: false }
      );
      const salvageSlice = capturedRequests.slice(beforeSalvageLen);
      assert.equal(salvageSlice.length, 1, 'Expected 0ms salvage from failed_generation without firing a 2nd network request');
      assert.equal(JSON.parse(salvagedJson).preguntas.length, 3);
    } finally {
      globalThis.fetch = originalFetch;
      if (prevLS === undefined) {
        delete (globalThis as any).localStorage;
      } else {
        (globalThis as any).localStorage = prevLS;
      }
    }
  });

  // 8. fitMessagesToGroqTpmBudget clamps oversized Qwen requests under 7400 total tokens while keeping small requests untouched
  await run('fitMessagesToGroqTpmBudget protects Qwen under 7400 total tokens without altering small requests', () => {
    const bigUser = 'Fisiopatología detallada con mecanismos enzimáticos y criterios diagnósticos. '.repeat(140);
    const msgs = [
      { role: 'system' as const, content: 'Eres un evaluador académico estricto. '.repeat(80) },
      { role: 'user' as const, content: bigUser },
    ];
    const fittedBig = fitMessagesToGroqTpmBudget(msgs, GROQ_PRIMARY_MODEL, 4800);
    const estIn = Math.ceil(fittedBig.messages.reduce((s, m) => s + m.content.length, 0) / 3.0);
    assert.ok(
      estIn + (fittedBig.maxTokens ?? 0) <= 7400,
      `Expected Qwen fitted request <= 7400 tokens, got ${estIn + (fittedBig.maxTokens ?? 0)}`
    );

    const fittedSmall = fitMessagesToGroqTpmBudget(msgs, GROQ_PRIMARY_MODEL, 900);
    assert.equal(fittedSmall.maxTokens, 900, 'Small maxTokens request (900) on Qwen must remain 900');
  });

  // 9. normalizeRawAIQuestionItem preserves flat `explicacion` / chunk evidence so auditAndFilterGeneratedQuestions does NOT wipe out the batch
  await run('normalizeRawAIQuestionItem rescues flat explicacion and assigned chunk evidence instead of leaving empty explanation', () => {
    const chunks = makeAcademicChunks();
    const assignedChunk = chunks[1]; // chk-1 Glucólisis anaerobia
    const rawWithFlatExpl = {
      id: 1,
      chunk_id_origen: 'chk-1',
      dificultad: 'medium',
      tipo: 'multiple-choice',
      concepto_evaluado: 'Fosfofructocinasa-1',
      pregunta: '¿Qué enzima cataliza el paso limitante de la glucólisis anaerobia hacia fructosa-1,6-bisfosfato?',
      opciones: {
        A: 'Fosfofructocinasa-1 citosólica',
        B: 'Piruvato carboxilasa mitocondrial',
        C: 'Glucosa-6-fosfatasa microsomal',
        D: 'Citocromo c oxidasa complejo IV',
      },
      respuesta_correcta: 'A',
      explicacion: 'La fosfofructocinasa-1 cataliza la fosforilación irreversible de fructosa-6-fosfato a fructosa-1,6-bisfosfato.',
    };

    const q1 = normalizeRawAIQuestionItem(rawWithFlatExpl, 0, {
      requestedDifficulty: 'medium',
      assignedSlot: { slotNumber: 1, chunk: assignedChunk, difficulty: 'medium' },
      topicFallback: 'Glucólisis',
      effectiveChunks: [assignedChunk],
      allowShortAnswer: false,
    });
    assert.ok(q1, 'Question with flat explicacion must normalize');
    const audited1 = auditAndFilterGeneratedQuestions([q1!]);
    assert.equal(audited1.valid.length, 1, `Question with flat explicacion must pass strict audit, rejected: ${audited1.rejected[0]?.reason}`);

    const rawWithoutRetroOrQuote = {
      ...rawWithFlatExpl,
      explicacion: undefined,
    };
    const q2 = normalizeRawAIQuestionItem(rawWithoutRetroOrQuote, 1, {
      requestedDifficulty: 'medium',
      assignedSlot: { slotNumber: 1, chunk: assignedChunk, difficulty: 'medium' },
      topicFallback: 'Glucólisis',
      effectiveChunks: [assignedChunk],
      allowShortAnswer: false,
    });
    assert.ok(q2, 'Question grounded in assignedSlot chunk must normalize');
    const audited2 = auditAndFilterGeneratedQuestions([q2!]);
    assert.equal(audited2.valid.length, 1, `Question grounded in assigned chunk must synthesize documentary explanation and pass audit, rejected: ${audited2.rejected[0]?.reason}`);
  });

  // 10. Calibration drawer strict draft helpers never mutate live state and detect pending changes
  await run('Calibration draft helpers isolate edits from live state and preserve >= 1 active type filter', () => {
    const createDraftFn = (planner as any).createCalibrationDraft;
    const toggleDraftTypeFn = (planner as any).toggleTypeFilterInDraft;
    const hasChangesFn = (planner as any).hasCalibrationDraftChanges;
    assert.equal(typeof createDraftFn, 'function', 'createCalibrationDraft must be exported');
    assert.equal(typeof toggleDraftTypeFn, 'function', 'toggleTypeFilterInDraft must be exported');
    assert.equal(typeof hasChangesFn, 'function', 'hasCalibrationDraftChanges must be exported');

    const live = {
      difficultyMode: 'easy' as const,
      targetLevel: 1 as const,
      selectedSectionIndices: [1, 2],
      customDirections: 'Enfócate en rutas',
      typeFilters: {
        multipleChoice: true,
        trueFalse: true,
        practical: false,
        shortAnswer: false,
      },
    };
    const draft = createDraftFn(live);
    assert.equal(hasChangesFn(live, draft), false);

    draft.difficultyMode = 'hard';
    draft.targetLevel = 3;
    draft.selectedSectionIndices.push(3);
    draft.typeFilters = toggleDraftTypeFn(draft.typeFilters, 'multipleChoice');

    // Live state MUST remain untouched
    assert.equal(live.difficultyMode, 'easy');
    assert.deepEqual(live.selectedSectionIndices, [1, 2]);
    assert.equal(live.typeFilters.multipleChoice, true);
    assert.equal(hasChangesFn(live, draft), true);

    // Attempting to turn off the last remaining active format (trueFalse) MUST be ignored
    const stillTF = toggleDraftTypeFn(draft.typeFilters, 'trueFalse');
    assert.equal(stillTF.trueFalse, true);
  });

  // 11. Instant switch with bypassBuffer continues generating 1 batch in the background even when unseen > 5
  await run('computePrefetchRetryDelayMs supports bypassBuffer for background generation after instant switch while honoring cooldown', () => {
    const delayWithFreshPool = planner.computePrefetchRetryDelayMs({
      unseenInPoolCount: 8,
      isPoolCompletelyExhausted: false,
      msSinceLastPrefetchAttempt: 100,
      allRoutesInCooldown: false,
      isManualAction: false,
      autoBlocksGeneratedThisSession: 2,
      bypassSpacing: true,
      bypassBuffer: true,
    } as any);
    assert.equal(delayWithFreshPool, 0, `Expected 0ms when bypassBuffer+bypassSpacing are true, got ${delayWithFreshPool}`);

    const delayInCooldown = planner.computePrefetchRetryDelayMs({
      unseenInPoolCount: 8,
      isPoolCompletelyExhausted: false,
      msSinceLastPrefetchAttempt: 100,
      allRoutesInCooldown: true,
      isManualAction: false,
      autoBlocksGeneratedThisSession: 2,
      bypassSpacing: true,
      bypassBuffer: true,
    } as any);
    assert.equal(delayInCooldown, null, 'Must never bypass Groq cooldown');

    const delayNormalBuffer = planner.computePrefetchRetryDelayMs({
      unseenInPoolCount: 8,
      isPoolCompletelyExhausted: false,
      msSinceLastPrefetchAttempt: 60000,
      allRoutesInCooldown: false,
      isManualAction: false,
      autoBlocksGeneratedThisSession: 2,
    });
    assert.equal(delayNormalBuffer, null, 'Normal rolling prefetch must stay paused above buffer');
  });

  // 12. 42-question same-chunk scaling + Tier-2 non-identical safety net
  await run('mergeFreshGeneratedQuestions accepts distinct propositions/answers at 42+ questions while blocking near-identical paraphrases', () => {
    const chunks = makeAcademicChunks();
    const academicIds = chunks.filter(c => c.id !== 'chk-0-cover').map(c => c.id);

    // Build 42 existing questions across chk-1..chk-10 (~4 per chunk on distinct facts)
    const existing42: Question[] = [];
    const roundAngles = [
      { suffix: 'enzima', stem: (t: typeof BIOCHEM_TOPICS[number]) => `En ${t.name}, ¿qué enzima controla la etapa principal?`, ans: (t: typeof BIOCHEM_TOPICS[number]) => t.enzyme },
      { suffix: 'cofactor', stem: (t: typeof BIOCHEM_TOPICS[number]) => `En ${t.name}, ¿qué cofactor energético o molécula reguladora interviene?`, ans: (_t: typeof BIOCHEM_TOPICS[number], i: number) => `Cofactor alostérico R${i + 1}` },
      { suffix: 'compartimento', stem: (t: typeof BIOCHEM_TOPICS[number]) => `¿En qué compartimento subcelular transcurre ${t.name}?`, ans: (_t: typeof BIOCHEM_TOPICS[number], i: number) => (i % 2 === 0 ? 'Matriz mitocondrial interna' : 'Citosol hepatocitario') },
      { suffix: 'patologia', stem: (t: typeof BIOCHEM_TOPICS[number]) => `¿Qué alteración metabólica se asocia a deficiencia en ${t.name}?`, ans: (_t: typeof BIOCHEM_TOPICS[number], i: number) => `Síndrome clínico metabólico tipo ${i + 1}` },
    ];
    for (let i = 0; i < 42; i++) {
      const tIdx = i % BIOCHEM_TOPICS.length;
      const rIdx = Math.floor(i / BIOCHEM_TOPICS.length) % roundAngles.length;
      const t = BIOCHEM_TOPICS[tIdx];
      const ang = roundAngles[rIdx];
      existing42.push({
        id: `ex42-${i + 1}`,
        type: 'multiple-choice',
        difficulty: i < 30 ? 'easy' : 'medium',
        topic: `${t.name} - ${ang.suffix}`,
        question: ang.stem(t),
        options: [ang.ans(t, tIdx), 'Piruvato quinasa renal', 'Lactato deshidrogenasa tipo 5', 'Malato deshidrogenasa'],
        correctIndex: 0,
        explanation: `Explicación verificada para ${t.name} (${ang.suffix}).`,
        sourceChunkId: `chk-${tIdx + 1}`,
        sourcePageOrSlide: tIdx + 2,
      });
    }

    // 8 new valid candidates on chk-1..chk-8 that each share 2 topic nouns ("<name>") with prior questions
    // on the same chunk, but ask about a DIFFERENT proposition, angle & correct answer!
    const newStems42 = [
      (t: typeof BIOCHEM_TOPICS[number]) => `Respecto a ${t.name}, ¿qué antagonista terapéutico frena su flujo excesivo?`,
      (t: typeof BIOCHEM_TOPICS[number]) => `Al estudiar ${t.name}, ¿qué hormona contrarreguladora reduce la transcripción génica?`,
      (t: typeof BIOCHEM_TOPICS[number]) => `Durante un cuadro hipóxico en ${t.name}, ¿qué metabolito intracelular se acumula primero?`,
      (t: typeof BIOCHEM_TOPICS[number]) => `Frente a mutaciones heredadas en ${t.name}, ¿qué prueba diagnóstica confirma el defecto?`,
      (t: typeof BIOCHEM_TOPICS[number]) => `En neonatos evaluados por ${t.name}, ¿qué vitamina hidrosoluble revierte parcialmente el bloqueo?`,
      (t: typeof BIOCHEM_TOPICS[number]) => `Bajo restricción calórica prolongada en ${t.name}, ¿qué tejido prioriza el sustrato?`,
      (t: typeof BIOCHEM_TOPICS[number]) => `Al combinar inhibidores en ${t.name}, ¿qué parámetro cinético aparente aumenta?`,
      (t: typeof BIOCHEM_TOPICS[number]) => `Tras administrar insulina en ${t.name}, ¿qué modificación covalente prevalece sobre la enzima?`,
    ];
    const newAnswers42 = [
      'Antagonista selectivo alostérico',
      'Glucagón pancreático alfa',
      'Ácido láctico citosólico',
      'Espectrometría de masas en tándem',
      'Tiamina pirofosfato oral',
      'Corteza cerebral adulta',
      'Constante aparente Km',
      'Desfosforilación por fosfatasa',
    ];
    const new8Distinct: Question[] = BIOCHEM_TOPICS.slice(0, 8).map((t, i) => ({
      id: `fresh42-${i + 1}`,
      type: 'multiple-choice',
      difficulty: 'easy',
      topic: `${t.name} - aspecto ${i + 1}`,
      question: newStems42[i](t),
      options: [newAnswers42[i], 'Vitamina B12 parenteral', 'Solución salina isotónica', 'Albúmina sérica humana'],
      correctIndex: 0,
      explanation: `Fundamento fisiopatológico específico para el ángulo ${i + 1} de ${t.name}.`,
      sourceChunkId: `chk-${i + 1}`,
      sourcePageOrSlide: i + 2,
    }));

    const merged = planner.mergeFreshGeneratedQuestions(new8Distinct, existing42, {
      kitTitle: 'Bioquímica Metabólica',
      targetDifficulty: 'easy',
      eligibleAcademicChunkIds: academicIds,
      desiredBatchSize: 8,
    });
    assert.ok(merged.length >= 6, `Expected >= 6 valid distinct questions surviving at 42+ bank size, got ${merged.length}`);

    // True paraphrase with SAME correct answer MUST still be rejected
    const nearIdenticalFn = (interleaving as any).areQuestionsNearIdentical;
    assert.equal(typeof nearIdenticalFn, 'function', 'areQuestionsNearIdentical must be exported from topicInterleaving');
    const paraphrase: Question = {
      id: 'para-1',
      type: 'multiple-choice',
      difficulty: 'easy',
      topic: `${BIOCHEM_TOPICS[0].name} - enzima`,
      question: `En ${BIOCHEM_TOPICS[0].name}, ¿cuál es la enzima que controla la etapa principal?`,
      options: [BIOCHEM_TOPICS[0].enzyme, 'Glucoquinasa', 'Aldolasa', 'Enolasa'],
      correctIndex: 0,
      explanation: 'Misma pregunta reformulada.',
      sourceChunkId: 'chk-1',
    };
    assert.equal(nearIdenticalFn(existing42[0], paraphrase, 'Bioquímica Metabólica'), true);
    const mergedPara = planner.mergeFreshGeneratedQuestions([paraphrase], existing42, {
      kitTitle: 'Bioquímica Metabólica',
      targetDifficulty: 'easy',
      eligibleAcademicChunkIds: academicIds,
      desiredBatchSize: 4,
    });
    assert.equal(mergedPara.length, 0, 'True paraphrase with same answer must still be dropped');
  });

  // 13. buildPerQuestionChunkPlan rotating window, compact per-chunk memory & 2-chunk pairing
  await run('buildPerQuestionChunkPlan rotates to hidden middle text, includes compact per-chunk memory, and suggests 2-chunk synthesis', () => {
    const longChunks: DocumentChunk[] = Array.from({ length: 6 }, (_, i) => {
      const head = `Introducción al tema metabólico ${i + 1}. `.repeat(18);
      const mid = `DATO CENTRAL OCULTO DEL BLOQUE ${i + 1}: regulación por fosforilación covalente reversible. `;
      const tail = `Conclusión y cierre clínico del tema ${i + 1}. `.repeat(18);
      return {
        id: `long-chk-${i + 1}`,
        chunkIndex: i,
        pageOrSlide: i + 1,
        heading: `Tema Largo ${i + 1}`,
        text: `${head}${mid}${tail}`,
        tokenCount: 380,
      };
    });
    const existingQs: Question[] = [];
    for (let r = 0; r < 5; r++) {
      for (let i = 0; i < longChunks.length; i++) {
        existingQs.push({
          id: `prev-r${r}-c${i}`,
          type: 'multiple-choice',
          difficulty: 'easy',
          topic: `Concepto R${r} C${i + 1}`,
          question: `¿Cuál es la característica R${r} del tema ${i + 1}?`,
          options: [`Respuesta clave R${r}C${i + 1}`, 'Distractor X', 'Distractor Y', 'Distractor Z'],
          correctIndex: 0,
          explanation: 'Detalle.',
          sourceChunkId: longChunks[i].id,
        });
      }
    }

    const plan = (buildPerQuestionChunkPlan as any)(
      longChunks,
      6,
      new Set(longChunks.map(c => c.id)),
      Array<'easy' | 'medium' | 'hard'>(6).fill('medium'),
      4800,
      { existingQuestions: existingQs, revisitRound: 3, variationSeed: 1 }
    );

    assert.ok(plan.compactSourceText.length <= 4800, `compactSourceText exceeded 4800 chars: ${plan.compactSourceText.length}`);
    assert.ok(
      plan.compactSourceText.includes('DATO CENTRAL OCULTO DEL BLOQUE'),
      'Rotating window in revisitRound >= 2 must expose hidden middle content of long chunks'
    );
    assert.ok(
      plan.promptDirective.includes('YA EVALUADO EN ESTE BLOQUE'),
      'promptDirective must include compact per-chunk prior-question memory'
    );
    assert.ok(
      plan.promptDirective.includes('SÍNTESIS OPCIONAL CON ['),
      'promptDirective must suggest 2-chunk cross-synthesis on high revisit rounds'
    );
    assert.ok(
      plan.promptDirective.length <= 3200,
      `promptDirective must stay compact (<= 3200 chars), got ${plan.promptDirective.length}`
    );
  });

  // 14. Unified playability & soft conceptMastery penalty at 96% level progress
  await run('isQuestionPlayableInSession matches countEligibleUnseenQuestions and conceptMastery only applies soft penalty', () => {
    const isPlayableFn = (planner as any).isQuestionPlayableInSession;
    const softPenaltyFn = (planner as any).computeConceptMasterySoftPenalty;
    assert.equal(typeof isPlayableFn, 'function', 'isQuestionPlayableInSession must be exported');
    assert.equal(typeof softPenaltyFn, 'function', 'computeConceptMasterySoftPenalty must be exported');

    const unseenQ: Question = {
      id: 'q-unseen-mastered-topic',
      type: 'multiple-choice',
      difficulty: 'easy',
      topic: 'Glucólisis anaerobia',
      question: '¿Qué producto final genera la glucólisis anaerobia en eritrocitos?',
      options: ['Lactato', 'Oxalacetato', 'Malonil-CoA', 'Acetoacetato'],
      correctIndex: 0,
      explanation: 'Los eritrocitos carecen de mitocondrias.',
      sourceChunkId: 'chk-1',
    };

    const playable = isPlayableFn(unseenQ, {
      targetDifficulty: 'easy',
      requireExactDifficulty: true,
      typeFilters: planner.DEFAULT_SMART_STUDY_TYPE_FILTERS,
      isAnswered: () => false,
      isCorrectlyAnswered: () => false,
      isSkipped: () => false,
    });
    const counted = planner.countEligibleUnseenQuestions({
      questions: [unseenQ],
      targetDifficulty: 'easy',
      typeFilters: planner.DEFAULT_SMART_STUDY_TYPE_FILTERS,
      isAnswered: () => false,
      isCorrectlyAnswered: () => false,
      isSkipped: () => false,
    });
    assert.equal(playable, true, 'Unanswered question must stay playable even if topic was mastered earlier');
    assert.equal(counted, 1, 'countEligibleUnseenQuestions and isQuestionPlayableInSession must agree 1-to-1');

    const masteryMap = {
      'Glucólisis anaerobia': { mastery: 0.92, status: 'mastered' },
      'Beta oxidación': { mastery: 0.35, status: 'developing' },
    };
    const isRel = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
    assert.equal(softPenaltyFn('Glucólisis anaerobia', masteryMap, isRel), 18);
    assert.equal(softPenaltyFn('Beta oxidación', masteryMap, isRel), 0);
  });

  // 15. Anti-repeat ring buffer, placeholder exit guard & 1-item errorQueue miss handling
  await run('Anti-repeat helpers block rapid repeats, prevent answered placeholder exits, and break 1-item errorQueue loops', () => {
    const canServeFailedFn = (planner as any).canServeFailedReviewNow;
    const canExitLoadingFn = (planner as any).canExitLoadingPlaceholderWithQuestion;
    const rotateMissFn = (planner as any).rotateReinforcementQueueOnMiss;
    assert.equal(typeof canServeFailedFn, 'function', 'canServeFailedReviewNow must be exported');
    assert.equal(typeof canExitLoadingFn, 'function', 'canExitLoadingPlaceholderWithQuestion must be exported');
    assert.equal(typeof rotateMissFn, 'function', 'rotateReinforcementQueueOnMiss must be exported');

    const turnsMap = new Map<string, number>([['q-fail-1', 10]]);
    assert.equal(
      canServeFailedFn('q-fail-1', { currentTurn: 12, lastShownIds: ['q-other'], lastAnsweredTurnById: turnsMap, minTurnGap: 5 }),
      false,
      'Must block failed question within 5 turns'
    );
    assert.equal(
      canServeFailedFn('q-fail-1', { currentTurn: 18, lastShownIds: ['q-fail-1'], lastAnsweredTurnById: turnsMap, minTurnGap: 5 }),
      false,
      'Must block failed question if still in recentShownIds ring'
    );
    assert.equal(
      canServeFailedFn('q-fail-1', { currentTurn: 16, lastShownIds: ['q-a', 'q-b'], lastAnsweredTurnById: turnsMap, minTurnGap: 5 }),
      true,
      'Must allow failed question after >= 5 turns and outside ring'
    );

    const answeredQ: Question = {
      id: 'q-done',
      type: 'multiple-choice',
      difficulty: 'easy',
      topic: 'T',
      question: '¿Q?',
      options: ['A', 'B', 'C', 'D'],
      correctIndex: 0,
      explanation: 'E',
    };
    const freshQ: Question = { ...answeredQ, id: 'q-fresh' };
    assert.equal(
      canExitLoadingFn(answeredQ, { isAnswered: id => id === 'q-done', isCorrectlyAnswered: () => false }),
      false,
      'Placeholder loader must NEVER exit with an already-answered question'
    );
    assert.equal(
      canExitLoadingFn(freshQ, { isAnswered: id => id === 'q-done', isCorrectlyAnswered: () => false }),
      true
    );

    const q1 = { ...answeredQ, id: 'q-err-1' };
    const q2 = { ...answeredQ, id: 'q-err-2' };
    const oneItemRes = rotateMissFn([q1]);
    assert.deepEqual(oneItemRes.nextQueue, []);
    assert.equal(oneItemRes.stayInReinforcement, false);
    assert.equal(oneItemRes.deferredQuestion?.id, 'q-err-1');

    const twoItemRes = rotateMissFn([q1, q2]);
    assert.deepEqual(twoItemRes.nextQueue.map((q: Question) => q.id), ['q-err-2', 'q-err-1']);
    assert.equal(twoItemRes.stayInReinforcement, true);
    assert.equal(twoItemRes.deferredQuestion, null);
  });

  // 16. sliceChunkWindowCleanly preserves words/numbers, negations, and balanced LaTeX delimiters + intra-batch angle tags
  await run('sliceChunkWindowCleanly preserves numbers, negations, and balanced math delimiters; buildPerQuestionChunkPlan tags intra-batch angles', () => {
    const sliceFn = (aiService as any).sliceChunkWindowCleanly;
    assert.equal(typeof sliceFn, 'function', 'sliceChunkWindowCleanly must be exported from aiService');

    const richClinicalText =
      'Introducción extensa sobre fisiopatología renal y equilibrio hidroelectrolítico en pacientes adultos hospitalizados. ' +
      'La dosis máxima recomendada es 1500 mg cada 12 horas en insuficiencia renal leve. ' +
      'En este contexto NO se debe administrar contraste yodado sin hidratación previa. ' +
      'El cálculo de la brecha aniónica plasmática es $AG = [Na^+] - ([Cl^-] + [HCO_3^-])$ para diferenciar acidosis metabólica. ' +
      'Finalmente, se monitoriza el potasio sérico y la diuresis horaria durante 48 horas continuas.';

    // Target cutting right inside "1500 mg"
    const idxNum = richClinicalText.indexOf('1500');
    const winNum: string = sliceFn(richClinicalText, idxNum + 1, 180);
    assert.ok(winNum.length <= 186, `Window exceeded winLen+6: ${winNum.length}`);
    assert.ok(!/(?:^|\.\.\.)\s*500\s+mg/.test(winNum), `Must not slice "1500 mg" into "500 mg", got: ${winNum}`);

    // Target cutting right after "NO "
    const idxAfterNo = richClinicalText.indexOf('se debe administrar');
    const winNeg: string = sliceFn(richClinicalText, idxAfterNo, 180);
    assert.ok(winNeg.length <= 186, `Window exceeded winLen+6: ${winNeg.length}`);
    if (winNeg.includes('se debe administrar contraste')) {
      assert.ok(/\bNO\s+se debe administrar/i.test(winNeg), `Must not strip leading negation "NO", got: ${winNeg}`);
    }

    // Target cutting right inside "$AG = ...$"
    const idxInsideMath = richClinicalText.indexOf('[Cl^-]');
    const winMath: string = sliceFn(richClinicalText, idxInsideMath, 180);
    assert.ok(winMath.length <= 186, `Window exceeded winLen+6: ${winMath.length}`);
    const unescapedDollars = (winMath.match(/(?<!\\)\$/g) || []).length;
    assert.equal(unescapedDollars % 2, 0, `Unbalanced "$" math delimiters in slice: ${winMath}`);

    // Intra-batch distinct angle tags when 2 chunks share 6 slots
    const twoChunks: DocumentChunk[] = [
      { id: 'short-1', chunkIndex: 0, pageOrSlide: 1, heading: 'Tema A', text: 'Contenido académico suficientemente extenso sobre el mecanismo A y sus excepciones clínicas en fisiología.', tokenCount: 40 },
      { id: 'short-2', chunkIndex: 1, pageOrSlide: 2, heading: 'Tema B', text: 'Contenido académico suficientemente extenso sobre el mecanismo B y su aplicación terapéutica práctica.', tokenCount: 40 },
    ];
    const plan = buildPerQuestionChunkPlan(twoChunks, 6, new Set(['short-1', 'short-2']), Array(6).fill('medium'), 3600, { revisitRound: 2 });
    assert.ok(plan.promptDirective.includes('ÁNGULO INTRA-LOTE #2'), 'Must tag 2nd intra-batch slot on same chunk');
    assert.ok(plan.promptDirective.includes('ÁNGULO INTRA-LOTE #3'), 'Must tag 3rd intra-batch slot on same chunk');
  });

  // 17. Tier-2 rescue drops intra-batch duplicates AND cross-format MC <-> V/F clones
  await run('mergeFreshGeneratedQuestions Tier-2 drops intra-batch duplicates and cross-format MC/VF clones', () => {
    const existing25: Question[] = [];
    for (let i = 0; i < 25; i++) {
      existing25.push({
        id: `t2-ex-${i + 1}`,
        type: 'multiple-choice',
        difficulty: 'easy',
        topic: `Tema único ${i + 1}`,
        question: `¿Qué característica define específicamente al proceso biológico número ${i + 1}?`,
        options: [`Propiedad exclusiva alfa-${i + 1}`, 'Alternativa distractor X', 'Alternativa distractor Y', 'Alternativa distractor Z'],
        correctIndex: 0,
        explanation: `Explicación del proceso ${i + 1}.`,
        sourceChunkId: `chk-${(i % 10) + 1}`,
      });
    }

    // Clone of existing25[0] switched to true-false format
    const crossFormatClone: Question = {
      id: 't2-vf-clone',
      type: 'true-false',
      difficulty: 'easy',
      topic: 'Tema único 1',
      question: 'El proceso biológico número 1 se define por la propiedad exclusiva alfa-1.',
      options: ['Verdadero', 'Falso'],
      correctIndex: 0,
      explanation: 'Es verdadero según la definición.',
      sourceChunkId: 'chk-1',
    };
    assert.equal(
      interleaving.areQuestionsNearIdentical(existing25[0], crossFormatClone, 'Bioquímica'),
      true,
      'Cross-format MC->V/F clone sharing answer & stem must be detected as near-identical'
    );

    // Two identical new facts inside the same batch
    const batchDupA: Question = {
      id: 't2-new-a',
      type: 'multiple-choice',
      difficulty: 'easy',
      topic: 'Fosforilación oxidativa',
      question: '¿Qué enzima mitocondrial sintetiza ATP aprovechando el gradiente protónico transmembrana?',
      options: ['ATP sintasa mitocondrial', 'Piruvato deshidrogenasa', 'Citocromo c reductasa', 'Aconitasa citosólica'],
      correctIndex: 0,
      explanation: 'La ATP sintasa acopla el flujo de protones.',
      sourceChunkId: 'chk-2',
    };
    const batchDupB: Question = {
      id: 't2-new-b',
      type: 'multiple-choice',
      difficulty: 'easy',
      topic: 'Fosforilación oxidativa',
      question: '¿Cuál es la enzima mitocondrial que produce ATP gracias al gradiente de protones transmembrana?',
      options: ['ATP sintasa mitocondrial', 'Hexocinasa hepática', 'Aldolasa A', 'Fumarasa'],
      correctIndex: 0,
      explanation: 'La ATP sintasa genera ATP.',
      sourceChunkId: 'chk-2',
    };

    const merged = planner.mergeFreshGeneratedQuestions(
      [crossFormatClone, batchDupA, batchDupB],
      existing25,
      { kitTitle: 'Bioquímica', targetDifficulty: 'easy', desiredBatchSize: 4 }
    );
    assert.equal(
      merged.some(q => q.id === 't2-vf-clone'),
      false,
      'Tier-2 rescue must drop cross-format MC->V/F clone'
    );
    const survivedBatchDups = merged.filter(q => q.id === 't2-new-a' || q.id === 't2-new-b');
    assert.equal(
      survivedBatchDups.length,
      1,
      `Tier-2 rescue must drop intra-batch duplicate and keep only 1 of 2, got ${survivedBatchDups.length}`
    );
  });

  // 18. hydrateAntiRepeatStateFromHistory blocks recent failed review after reload while allowing older ones
  await run('hydrateAntiRepeatStateFromHistory preserves anti-repeat gap across reload', () => {
    const hydrateFn = (planner as any).hydrateAntiRepeatStateFromHistory;
    assert.equal(typeof hydrateFn, 'function', 'hydrateAntiRepeatStateFromHistory must be exported from smartStudyPlanner');

    const historyNewestFirst = [
      { questionId: 'q-fail-recent' }, // turn 41 (1 turn ago)
      { questionId: 'q-ok-40' },       // turn 40
      { questionId: 'q-ok-39' },       // turn 39
      { questionId: 'q-ok-38' },       // turn 38
      { questionId: 'q-ok-37' },       // turn 37
      { questionId: 'q-ok-36' },       // turn 36
      { questionId: 'q-ok-35' },       // turn 35
      { questionId: 'q-fail-old' },    // turn 34 (8 turns ago)
      { questionId: 'q-ok-33' },       // turn 33
    ];

    const hydrated = hydrateFn(historyNewestFirst, 42, 'q-current');
    assert.ok(hydrated.lastShownIds.includes('q-current'), 'Current question must be in ring');
    assert.ok(hydrated.lastShownIds.includes('q-fail-recent'), 'Recent failed question must be in ring');
    assert.ok(hydrated.lastShownIds.length <= 8, 'Ring must stay capped at <= 8 IDs');

    assert.equal(
      planner.canServeFailedReviewNow('q-fail-recent', {
        currentTurn: 42,
        lastShownIds: hydrated.lastShownIds,
        lastAnsweredTurnById: hydrated.lastAnsweredTurnById,
        minTurnGap: 5,
      }),
      false,
      'Failed question answered 1 turn ago must stay blocked after reload'
    );
    assert.equal(
      planner.canServeFailedReviewNow('q-fail-old', {
        currentTurn: 42,
        lastShownIds: hydrated.lastShownIds.slice(-6),
        lastAnsweredTurnById: hydrated.lastAnsweredTurnById,
        minTurnGap: 5,
      }),
      true,
      'Failed question answered 8 turns ago must be eligible after reload'
    );
  });

  // 19. No 1200-token crush on 8-question math/clinical batches in generateAIPedagogicalQuestions + fitMessagesToGroqTpmBudget
  await run('generateAIPedagogicalQuestions and fitMessagesToGroqTpmBudget preserve >= 2400 output tokens under Groq 8K TPM', async () => {
    const bigSys = 'Eres un evaluador académico estricto con reglas detalladas. '.repeat(155); // ~9000 chars
    const bigUser = 'Fisiopatología renal, ácido-base y fórmulas $AG = [Na^+] - ([Cl^-] + [HCO_3^-])$. '.repeat(115); // ~9000 chars
    const fitted = fitMessagesToGroqTpmBudget(
      [
        { role: 'system', content: bigSys },
        { role: 'user', content: bigUser },
      ],
      GROQ_PRIMARY_MODEL,
      2600
    );
    const totalFittedChars = fitted.messages.reduce((s, m) => s + m.content.length, 0);
    const estIn = Math.ceil(totalFittedChars / 3.0);
    assert.ok(
      estIn + (fitted.maxTokens ?? 0) <= 7400,
      `Expected fitted request <= 7400 TPM, got ${estIn + (fitted.maxTokens ?? 0)}`
    );
    assert.ok(
      (fitted.maxTokens ?? 0) >= 2200,
      `Expected fitMessagesToGroqTpmBudget to keep maxTokens >= 2200 by trimming user prompt, got ${fitted.maxTokens}`
    );

    const memStore = new Map<string, string>();
    const prevLS = (globalThis as any).localStorage;
    (globalThis as any).localStorage = {
      getItem: (k: string) => memStore.get(k) ?? null,
      setItem: (k: string, v: string) => { memStore.set(k, String(v)); },
      removeItem: (k: string) => { memStore.delete(k); },
      clear: () => { memStore.clear(); },
    };
    const prevFetch = globalThis.fetch;
    const seenWire: Array<{ estInTok: number; maxTokens: number; sysLen: number; usrLen: number }> = [];
    clearGroqKeyCooldown();
    saveAISettings({
      enabled: true,
      provider: 'openai-compatible',
      baseUrl: 'https://api.groq.com/openai/v1',
      apiKey: 'gsk_test_wire_budget_1234567890abcdef',
      model: GROQ_PRIMARY_MODEL,
      timeoutMs: 30000,
    });

    const mathChunks: DocumentChunk[] = Array.from({ length: 8 }, (_, i) => ({
      id: `mchk-${i + 1}`,
      chunkIndex: i,
      pageOrSlide: i + 1,
      heading: `Fisiopatología Renal y Equilibrio Ácido-Base ${i + 1}`,
      text: `El cálculo de la brecha aniónica plasmática $AG = [Na^+] - ([Cl^-] + [HCO_3^-])$ permite clasificar las acidosis metabólicas normoclorémicas e hiperclorémicas en pacientes críticos. `.repeat(4),
      tokenCount: 180,
    }));

    globalThis.fetch = (async (_url: any, init?: RequestInit) => {
      const b = JSON.parse(String(init?.body || '{}'));
      const msgs = Array.isArray(b.messages) ? b.messages : [];
      const sysLen = String(msgs[0]?.content || '').length;
      const usrLen = String(msgs[1]?.content || '').length;
      seenWire.push({
        sysLen,
        usrLen,
        estInTok: Math.ceil((sysLen + usrLen) / 3.0),
        maxTokens: Number(b.max_tokens || 0),
      });
      return new Response(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify({ preguntas: [] }) }, finish_reason: 'stop' }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    try {
      const plan = buildPerQuestionChunkPlan(
        mathChunks,
        8,
        new Set(['mchk-1', 'mchk-2', 'mchk-3', 'mchk-4']),
        Array(8).fill('easy'),
        4800,
        { revisitRound: 2, variationSeed: 1 }
      );
      await generateAIPedagogicalQuestions(
        plan.compactSourceText,
        8,
        'easy',
        mathChunks,
        undefined,
        Array.from({ length: 20 }, (_, i) => `Subtema largo previo ${i}`),
        Array.from({ length: 12 }, (_, i) => `Enunciado previo bastante extenso de prueba número ${i}`),
        { title: 'Fisiopatología Renal y Equilibrio Ácido-Base', category: 'Medicina Interna' },
        plan,
        { maxTokens: 3200 }
      ).catch(() => {});

      assert.ok(seenWire.length >= 1, 'Expected at least 1 outbound wire call');
      for (const w of seenWire) {
        assert.ok(
          w.estInTok + w.maxTokens <= 7400,
          `Wire call exceeded 7400 TPM: estIn=${w.estInTok} + maxTokens=${w.maxTokens} = ${w.estInTok + w.maxTokens} (sysLen=${w.sysLen}, usrLen=${w.usrLen})`
        );
        assert.ok(
          w.maxTokens >= 2400,
          `Wire max_tokens was crushed to ${w.maxTokens} (< 2400)! (sysLen=${w.sysLen}, usrLen=${w.usrLen}, estIn=${w.estInTok})`
        );
      }
    } finally {
      globalThis.fetch = prevFetch;
      if (prevLS === undefined) delete (globalThis as any).localStorage;
      else (globalThis as any).localStorage = prevLS;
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
