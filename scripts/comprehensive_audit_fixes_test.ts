import assert from 'node:assert/strict';

// Minimal localStorage shim for Node/jiti
const store = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => { store.set(k, String(v)); },
  removeItem: (k: string) => { store.delete(k); },
  clear: () => { store.clear(); },
  key: (i: number) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed += 1;
  console.log(`PASS [${passed}]: ${name}`);
}

async function main() {
const {
  evaluateShortAnswer,
  sliceChunkWindowCleanly,
  isRevokedGroqKey,
  fitMessagesToGroqTpmBudget,
  GROQ_PRIMARY_MODEL,
} = await import('../src/services/aiService.ts');
const { detectMathExerciseDefect, detectClinicalMathDefect } = await import('../src/utils/questionValidator.ts');
const { updateSocraticProfileOnAnswer, createInitialSocraticProfile } = await import('../src/engine/socraticEngine.ts');
const { evaluateMathEquivalence } = await import('../src/utils/mathDomainDetector.ts');
const { resolveQuestionRagEvidences } = await import('../src/engine/ragExcerptExtractor.ts');
const { authService } = await import('../src/services/authService.ts');
const { safeImageSrc } = await import('../src/utils/urlSafety.ts');
const { getCachedAccurateDefinitionSync } = await import('../src/services/conceptDefinitionService.ts');
const {
  protectAzureAudioUrl,
  releaseAzureAudioUrl,
  revokeAllAzureAudioUrls,
  hasActiveAzureAudioPlayback,
} = await import('../src/services/azureEdgeTtsService.ts');
const { validateGroqApiKey } = await import('../src/utils/validation.ts');

// 1. evaluateShortAnswer does NOT short-circuit opposite signs/operators to 100%
await test('evaluateShortAnswer rejects opposite signs and operators (-5 vs 5, x - 2 vs x + 2, pH > 7.45 vs pH < 7.45)', async () => {
  const prevFetch = globalThis.fetch;
  globalThis.fetch = (async () => { throw new Error('offline-test'); }) as any;
  try {
    const r1 = await evaluateShortAnswer('-5', '5', '¿Cuánto vale x?');
    assert.notEqual(r1.similarity, 100, '-5 vs 5 must NOT short-circuit as 100%');
    assert.equal(r1.isCorrect, false, '-5 vs 5 must NOT be marked correct');

    const r2 = await evaluateShortAnswer('x - 2', 'x + 2', 'Expresión equivalente:');
    assert.notEqual(r2.similarity, 100, 'x - 2 vs x + 2 must NOT short-circuit as 100%');
    assert.equal(r2.isCorrect, false, 'x - 2 vs x + 2 must NOT be marked correct');

    const r3 = await evaluateShortAnswer('pH > 7.45', 'pH < 7.45', 'Criterio de acidosis:');
    assert.notEqual(r3.similarity, 100, 'pH > 7.45 vs pH < 7.45 must NOT short-circuit as 100%');
    assert.equal(r3.isCorrect, false, 'pH > 7.45 vs pH < 7.45 must NOT be marked correct');
  } finally {
    globalThis.fetch = prevFetch;
  }
});

// 2. questionValidator accepts valid 3+ operand equations and rejects genuinely wrong arithmetic
await test('questionValidator accepts valid 3+ operand equations and rejects wrong binary arithmetic', () => {
  const mkQ = (explanation: string) => ({
    id: 'qv-1',
    type: 'multiple-choice' as const,
    difficulty: 'medium' as const,
    topic: 'Aritmética',
    question: '¿Cuál es el resultado correcto de la operación?',
    options: ['Correcta', 'Distractor A', 'Distractor B', 'Distractor C'],
    correctIndex: 0,
    explanation,
  });
  for (const eq of ['1 + 2 + 3 = 6', '2 + 3 * 4 = 14', '10 - 3 - 2 = 5', '3 * 4 / 2 = 6']) {
    const err = detectMathExerciseDefect(mkQ(`Aplicando jerarquía: ${eq}.`))
      || detectClinicalMathDefect(mkQ(`Aplicando jerarquía: ${eq}.`));
    assert.equal(err, null, `Valid compound equation "${eq}" was falsely rejected: ${err}`);
  }
  const bad1 = detectMathExerciseDefect(mkQ('Por lo tanto 2 + 3 = 6.'));
  assert.ok(bad1, 'Wrong equation "2 + 3 = 6" must be rejected');
  const bad2 = detectClinicalMathDefect({
    ...mkQ('Por lo tanto 10 / 2 = 8.'),
    question: '¿Cuál es el cociente de 10 entre 2?',
  });
  assert.ok(bad2, 'Wrong division "10 / 2 = 8" must be rejected');
});

// 3. sliceChunkWindowCleanly preserves currency amounts and never collapses long math blocks
await test('sliceChunkWindowCleanly preserves $250 currency and does not collapse long math blocks', () => {
  const currencyText = 'El presupuesto aprobado para investigación fue de $250 y luego aumentó a $400 en el segundo trimestre académico.';
  const sliced = sliceChunkWindowCleanly(currencyText, 0, 80);
  assert.ok(sliced.includes('$250'), `Currency amount $250 should stay intact, got: ${sliced}`);

  const longMath = `$$${'\\alpha_{i} + \\beta_{i} + '.repeat(12)}\\gamma = 0$$ Texto posterior explicativo.`;
  const mathSliced = sliceChunkWindowCleanly(longMath, 0, 80);
  assert.ok(mathSliced.replace(/\./g, '').trim().length > 20, `Long math slice must not collapse to ellipses, got: "${mathSliced}"`);
});

// 4. updateSocraticProfileOnAnswer completes repeat-topic intervention socr-2 and updates status after masteryScore
await test('updateSocraticProfileOnAnswer completes repeat-topic intervention socr-2', () => {
  const baseProfile = createInitialSocraticProfile();
  const profile = {
    ...baseProfile,
    interventions: [
      {
        id: 'socr-1',
        originalQuestionId: 'q-orig-1',
        concept: 'Presión oncótica',
        reason: 'error' as const,
        status: 'completed' as const,
        scheduledForIndex: 1,
      },
      {
        id: 'socr-2',
        originalQuestionId: 'q-orig-2',
        concept: 'Presión oncótica',
        reason: 'error' as const,
        status: 'pending' as const,
        scheduledForIndex: 5,
      },
    ],
  };
  const updated = updateSocraticProfileOnAnswer(profile as any, {
    id: 'q-ref-2',
    type: 'multiple-choice',
    difficulty: 'medium',
    topic: 'Presión oncótica',
    question: '¿Qué determina la presión oncótica?',
    options: ['Albúmina', 'Sodio', 'Cloro', 'Calcio'],
    correctIndex: 0,
    explanation: 'Principalmente albúmina.',
    isSocraticReformulation: true,
    originalFailedQuestionId: 'q-orig-2',
  } as any, true);
  assert.equal(updated.updatedProfile.interventions[1].status, 'completed', 'Repeat-topic intervention socr-2 must be marked completed');
  assert.equal(updated.updatedProfile.conceptMastery['Presión oncótica'].status, 'mastered');
});

// 5. mathDomainDetector handles 0,125, 1e-5, and f(x) = 2x
await test('mathDomainDetector handles decimal 0,125, scientific 1e-5, and f(x) = 2x', () => {
  const eq1 = evaluateMathEquivalence('0,125', '1/8');
  assert.equal(eq1.isEquivalent, true, '0,125 must equal 1/8');
  const eq2 = evaluateMathEquivalence('1e-5', '0.00001');
  assert.equal(eq2.isEquivalent, true, '1e-5 must equal 0.00001');
  const eq3 = evaluateMathEquivalence('f(x) = 2x', '2x');
  assert.equal(eq3.isEquivalent, true, 'f(x) = 2x must equal 2x');
});

// 6. ragExcerptExtractor supports ordering and drag-drop without breaking math
await test('ragExcerptExtractor supports ordering and drag-drop with KaTeX', () => {
  const chunks = [{
    id: 'chk-rag-1',
    chunkIndex: 0,
    pageOrSlide: 2,
    heading: 'Ciclo celular',
    text: 'Durante la mitosis ocurren cuatro fases consecutivas: profase, metafase, anafase y telofase. La fórmula del gradiente es $\\Delta P = \\rho g h$ en hidrostática.',
    tokenCount: 40,
  }];
  const ordEv = resolveQuestionRagEvidences({
    question: {
      id: 'q-ord',
      type: 'ordering',
      difficulty: 'easy',
      topic: 'Mitosis',
      question: 'Ordena las fases de la mitosis:',
      orderingItems: ['Profase', 'Metafase', 'Anafase', 'Telofase'],
      explanation: 'Secuencia clásica mitótica.',
      sourceChunkId: 'chk-rag-1',
    } as any,
    chunks: chunks as any,
    assets: [],
  });
  assert.ok(ordEv.length > 0 && /Secuencia correcta/i.test(ordEv[0].label || ''), 'Ordering evidence must use orderingItems label');

  const ddEv = resolveQuestionRagEvidences({
    question: {
      id: 'q-dd',
      type: 'drag-drop',
      difficulty: 'medium',
      topic: 'Hidrostática',
      question: 'Completa la ecuación:',
      templateSentence: 'El valor de {0} depende de $\\Delta P = \\rho g h$ y de {1}.',
      blanksCorrect: ['presión', 'densidad'],
      explanation: 'Hidrostática.',
      sourceChunkId: 'chk-rag-1',
    } as any,
    chunks: chunks as any,
    assets: [],
  });
  assert.ok(ddEv.length > 0 && ddEv[0].text.length > 0, 'Drag-drop evidence must resolve cleanly');
});

// 7. mergeSmartStudySession preserves Level 4+ and all levelCorrectCounts keys
await test('mergeSmartStudySession preserves level >= 4 and all levelCorrectCounts', () => {
  const uid = 'u-test-lvl4';
  const kitId = 'kit-lvl4';
  authService.saveSmartStudySession(uid, kitId, {
    level: 4 as any,
    levelCorrectCount: 12,
    levelCorrectCounts: { 1: 25, 2: 25, 3: 25, 4: 12 },
    currentIndex: 12,
    history: [],
    revealedQuestionIds: [],
    questionsAnsweredTotal: 87,
    lastUpdated: 1000,
  } as any);
  authService.mergeSmartStudySession(uid, kitId, {
    level: 2 as any,
    levelCorrectCount: 10,
    levelCorrectCounts: { 1: 25, 2: 10 },
    currentIndex: 10,
    history: [],
    revealedQuestionIds: [],
    questionsAnsweredTotal: 35,
    lastUpdated: 900,
  } as any);
  const merged = authService.getSmartStudySession(uid, kitId);
  assert.ok(merged, 'Merged session must exist');
  assert.equal(merged!.level, 4, 'Level 4 must NOT be clamped down to 3');
  assert.equal(merged!.levelCorrectCounts?.[4], 12, 'levelCorrectCounts[4] must be preserved');
});

// 8. urlSafety blocks base64-encoded SVG XSS payloads
await test('urlSafety blocks base64 SVG XSS payloads and keeps clean PNG data URLs', () => {
  const evilSvg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString('base64');
  assert.equal(safeImageSrc(`data:image/svg+xml;base64,${evilSvg}`), undefined);

  const evilOnload = Buffer.from('<svg onload="alert(1)"></svg>').toString('base64');
  assert.equal(safeImageSrc(`data:image/svg+xml;base64,${evilOnload}`), undefined);

  const goodSvg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><circle cx="5" cy="5" r="4"/></svg>').toString('base64');
  assert.ok(safeImageSrc(`data:image/svg+xml;base64,${goodSvg}`), 'Clean SVG data URL must be allowed');
});

// 9. stripEmbeddedOptionsFromStem checked via Vite SSR in smart_study_render_smoke_test.mjs

// 10. conceptDefinitionService does not treat "General" as biomedical curated
await test('conceptDefinitionService does not return biomedical curated definitions for General', () => {
  assert.equal(getCachedAccurateDefinitionSync('hipertrofia', 'General'), null);
  assert.ok(getCachedAccurateDefinitionSync('hipertrofia', 'Fisiología Deportiva'));
});

// 11. azureEdgeTtsService protects active/protected playback URLs against non-forced revoke
await test('azureEdgeTtsService protects active URL on non-forced revoke and clears on forced revoke', () => {
  const fakeUrl = 'blob:https://contrareloj.study/test-audio-1';
  protectAzureAudioUrl(fakeUrl);
  assert.equal(hasActiveAzureAudioPlayback(), true);
  revokeAllAzureAudioUrls(false);
  assert.equal(hasActiveAzureAudioPlayback(), true, 'Non-forced revoke must keep protected URL');
  releaseAzureAudioUrl(fakeUrl);
  assert.equal(hasActiveAzureAudioPlayback(), false);
  protectAzureAudioUrl(fakeUrl);
  revokeAllAzureAudioUrls(true);
  assert.equal(hasActiveAzureAudioPlayback(), false, 'Forced revoke must clear protected URL');
});

// 12. validateGroqApiKey rejects xai-/grok_ and accepts gsk_; isRevokedGroqKey avoids literal leakage
await test('validateGroqApiKey rejects xai-/grok_ keys and fitMessagesToGroqTpmBudget caps omitted maxTokens', () => {
  assert.equal(validateGroqApiKey('xai-123456789012345678901234567890').isValid, false);
  assert.equal(validateGroqApiKey('grok_123456789012345678901234567890').isValid, false);
  assert.equal(validateGroqApiKey('gsk_123456789012345678901234567890').isValid, true);
  assert.equal(isRevokedGroqKey(''), true);
  const fitted = fitMessagesToGroqTpmBudget(
    [{ role: 'user', content: 'Pregunta corta de prueba.' }],
    GROQ_PRIMARY_MODEL,
    undefined
  );
  assert.equal(typeof fitted.maxTokens, 'number', 'Omitted maxTokens on Groq route must be capped to a number');
  assert.ok((fitted.maxTokens ?? 0) > 0 && (fitted.maxTokens ?? 0) <= 3200);
});

// 13. I07/I08/I09/I11/E02/E06/urlSafety regressions
await test('I07: total Groq cooldown emits 0 fetch calls in askTheaAI and labels quota pause', async () => {
  const ai = await import('../src/services/aiService.ts');
  const key = 'gsk_' + 'b'.repeat(52);
  store.set('thea_general_base_url', 'https://api.groq.com/openai/v1');
  store.set('thea_general_api_key', key);
  for (const model of [ai.GROQ_PRIMARY_MODEL, ai.GROQ_SECONDARY_MODEL]) {
    ai.markGroqKeyCooldown(key, 'Daily limit reached on tokens per day (TPD). Please try again in 1h', 429, model);
  }
  let fetchCalls = 0;
  const prevFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    return new Response('should-not-be-called', { status: 429 });
  }) as any;
  try {
    const reply = await ai.askTheaAI(
      '¿Qué es la mitosis?',
      { id: 'k-cd', title: 'Biología', category: 'Ciencias', sourceText: 'Mitosis celular.', questions: [], flashcards: [], chunks: [] } as any,
      []
    );
    assert.equal(fetchCalls, 0, 'Total Groq cooldown must emit ZERO fetch calls');
    assert.match(reply, /Consulta local sin IA/i);
    assert.match(reply, /cuota|pausa/i);
  } finally {
    globalThis.fetch = prevFetch;
    ai.clearGroqKeyCooldown();
    store.delete('thea_general_api_key');
    store.delete('thea_general_base_url');
  }
});

await test('I08: fitMessagesToGroqTpmBudget enforces <= 7300 est tokens across long assistant history & length continuation keeps XZ102', async () => {
  const ai = await import('../src/services/aiService.ts');
  const longHistory = Array.from({ length: 8 }, (_, idx) => ({
    role: (idx % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
    content: idx % 2 === 1 ? 'Los datos confirman el patrón esperado. '.repeat(245) : 'Amplía esa explicación.',
  }));
  const fitted = ai.fitMessagesToGroqTpmBudget(
    [{ role: 'system', content: 'Eres un tutor.' }, ...longHistory, { role: 'user', content: 'Resume todo.' }],
    ai.GROQ_PRIMARY_MODEL,
    256
  );
  const totalChars = fitted.messages.reduce((s, m) => s + m.content.length, 0);
  const est = Math.ceil(totalChars / 3) + (fitted.maxTokens || 0);
  assert.ok(est <= 7300, `Estimated tokens must be <= 7300, got ${est}`);

  const key = 'gsk_' + 'c'.repeat(52);
  store.set('thea_general_base_url', 'https://api.groq.com/openai/v1');
  store.set('thea_general_api_key', key);
  const calls: any[] = [];
  const prevFetch = globalThis.fetch;
  globalThis.fetch = (async (_url: any, init: any) => {
    calls.push(JSON.parse(init.body));
    return Response.json({
      choices: [{
        finish_reason: calls.length === 1 ? 'length' : 'stop',
        message: { role: 'assistant', content: calls.length === 1 ? 'Inicio cortado' : ' continuación final.' },
      }],
    });
  }) as any;
  try {
    await ai.queryAICompletion([
      { role: 'system', content: 'Responde exacto.' },
      { role: 'user', content: 'En el caso XZ102 el valor es 17. ¿Cuál es?' },
    ]);
    assert.equal(calls.length, 2);
    assert.ok(JSON.stringify(calls[1].messages).includes('XZ102'), 'Length continuation must preserve original user prompt & XZ102');
  } finally {
    globalThis.fetch = prevFetch;
    ai.clearGroqKeyCooldown();
    store.delete('thea_general_api_key');
    store.delete('thea_general_base_url');
  }
});

await test('I09: abort during response.json() aborts transport signal and rejects with AbortError', async () => {
  const ai = await import('../src/services/aiService.ts');
  store.set('thea_general_base_url', 'http://localhost:11434/v1');
  const controller = new AbortController();
  let transportSignal: AbortSignal | undefined;
  let releaseBody: ((val: any) => void) | null = null;
  const started = new Promise<void>((resolve) => {
    const prevFetch = globalThis.fetch;
    globalThis.fetch = (async (_url: any, init: any) => {
      transportSignal = init?.signal;
      return {
        ok: true,
        status: 200,
        json: () => new Promise((res) => {
          releaseBody = res;
          resolve();
        }),
      } as any;
    }) as any;
    (globalThis as any).__prevFetchI09 = prevFetch;
  });
  const pending = ai.queryAICompletion(
    [{ role: 'user', content: 'Hola' }],
    false,
    undefined,
    { signal: controller.signal, timeoutMs: 25000 }
  );
  await started;
  controller.abort();
  releaseBody?.({ choices: [{ finish_reason: 'stop', message: { content: 'Respuesta tardía' } }] });
  try {
    await assert.rejects(pending, (err: any) => err?.name === 'AbortError');
    assert.equal(transportSignal?.aborted, true, 'Transport signal must be aborted during body read');
  } finally {
    globalThis.fetch = (globalThis as any).__prevFetchI09;
    delete (globalThis as any).__prevFetchI09;
    store.delete('thea_general_base_url');
  }
});

await test('I11/E02/E06/urlSafety: no filler flashcards, exact unit equivalence, trimmed totals, and [::1] SSRF block', async () => {
  const ai = await import('../src/services/aiService.ts');
  const { readStudyTotals, coveredBankIds } = await import('../src/engine/studyProgress.ts');
  const { isSafePublicFetchUrl } = await import('../src/utils/urlSafety.ts');

  const prevFetch = globalThis.fetch;
  globalThis.fetch = (async () => { throw new Error('offline'); }) as any;
  try {
    const filler = await ai.generateAdditionalAIFlashcards('Un texto breve.', 'Tema', 'General', [], 10);
    assert.deepEqual(filler, [], 'Must NOT emit filler flashcards when AI fails on short text');

    const cmEq = await ai.evaluateShortAnswer('100 cm', '1 m', 'Convierte:');
    assert.equal(cmEq.similarity, 100);
    assert.equal(cmEq.isCorrect, true);

    const ugEq = await ai.evaluateShortAnswer('1000 µg', '1 mg', 'Convierte:');
    assert.equal(ugEq.similarity, 100);
    assert.equal(ugEq.isCorrect, true);
  } finally {
    globalThis.fetch = prevFetch;
  }

  const bank = Array.from({ length: 20 }, (_, i) => ({ id: `q${i + 1}` }));
  const totals = readStudyTotals({
    studyTotals: {
      answered: 60,
      correct: 30,
      questionIds: Array.from({ length: 10 }, (_, i) => `q${i + 1}`),
    },
    history: Array.from({ length: 15 }, (_, i) => ({
      id: `h${i}`,
      questionId: `q${(i % 10) + 1}`,
      actionType: 'answer' as const,
      isCorrect: i < 5,
    })),
  } as any);
  assert.equal(Math.round((totals.correct / totals.answered) * 100), 50);
  assert.equal(Math.round((coveredBankIds(totals.questionIds, bank).size / bank.length) * 100), 50);
  assert.equal(isSafePublicFetchUrl('http://[::1]:8080/test'), false);
});

console.log(`\nALL ${passed} COMPREHENSIVE AUDIT REGRESSION TESTS PASSED.`);
}

await main();
