import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const server = await createServer({
  configFile: false,
  envFile: false,
  logLevel: 'silent',
  appType: 'custom',
  server: { middlewareMode: true, watch: null, hmr: false },
  optimizeDeps: { noDiscovery: true },
});
const oldFetch = globalThis.fetch;
try {
  const { buildAnswerFeedback, explanationAnswer } = await server.ssrLoadModule(
    '/src/utils/answerFeedback.ts',
  );
  const { searchIllustrationForQuestion: search } = await server.ssrLoadModule(
    '/src/services/imageSearchService.ts',
  );
  const { TheaExplanationView } = await server.ssrLoadModule('/src/components/TheaExplanationView.tsx');
  const { formatTheaSearchOverview, cleanExplanationBullet, normalizeRawAIQuestionItem } =
    await server.ssrLoadModule('/src/services/aiService.ts');
  const material = 'La capital de Perú es Lima. La capital de Colombia es Bogotá.';
  const q = {
    id: 'one',
    type: 'multiple-choice',
    question: '¿Cuál es la capital de Perú?',
    options: ['Bogotá', 'Quito', 'Lima', 'Santiago'],
    correctIndex: 2,
    topic: 'Capitales de América',
    sourceChunkText: material,
    sourceExcerpt: 'La capital de Perú es Lima.',
    explanation: 'La capital de Perú es Lima.',
    googleOverview: {
      query: 'Capital de Perú',
      bullets: [
        'La capital de Perú es Lima.',
        'Mecanismo y vía explicativa: Los procesos de Perú sustentan con rigor esta conclusión.',
        'Las plantas realizan la fotosíntesis.',
      ],
      imageUrl: 'https://example.org/saturno.jpg',
      imageCaption: 'Saturno',
    },
  };
  const wrong = buildAnswerFeedback(q, { chosen: 'Bogotá' });
  assert.equal(wrong.length, 2);
  assert.match(wrong[1], /capital de Colombia es Bogotá/);
  assert.deepEqual(buildAnswerFeedback(q, { chosen: 'Lima' }), ['La capital de Perú es Lima.']);
  assert.deepEqual(buildAnswerFeedback({ ...q, sourceExcerpt: 'Una cita inventada sobre Lima.' }), [
    'La capital de Perú es Lima.',
  ]);
  const html = renderToStaticMarkup(createElement(TheaExplanationView, { question: q, feedback: wrong }));
  assert.match(html, /Colombia/);
  assert.doesNotMatch(html, /saturno\.jpg|Mecanismo y vía|fotosíntesis/);
  const noReason = formatTheaSearchOverview({}, 'Mapas', {
    question: '¿Cuál es la capital de Perú?',
    correctAnswer: 'Lima',
    fallbackChunkText: 'Las aves migratorias recorren largas distancias cada año.',
  });
  assert.equal(noReason.explanation, '');
  assert.equal(
    cleanExplanationBullet('-12 metros bajo el nivel del mar.'),
    '-12 metros bajo el nivel del mar.',
  );
  const multi = { ...q, type: 'multi-select', correctIndices: [0, 2], correctIndex: 1 };
  assert.equal(explanationAnswer(multi), 'Bogotá · Lima');
  assert.match(
    buildAnswerFeedback(multi, { multiple: [1, 2] }).join(' '),
    /Retira «Quito».*incluir «Bogotá»/,
  );
  assert.match(
    buildAnswerFeedback(
      { ...q, type: 'matching', matchingPairs: [{ term: 'Perú', definition: 'Lima' }] },
      { pairs: { Perú: 'Bogotá' } },
    ).join(' '),
    /«Perú» con «Lima»/,
  );
  assert.match(
    buildAnswerFeedback(
      { ...q, type: 'ordering', orderingItems: ['Entrada', 'Revisión', 'Salida'] },
      { order: [0, 2, 1] },
    ).join(' '),
    /«Entrada» viene «Revisión»/,
  );
  assert.match(
    buildAnswerFeedback(
      { ...q, type: 'drag-drop', templateSentence: 'La capital de Perú es {0}', blanksCorrect: ['Lima'] },
      { blanks: ['Quito'] },
    ).join(' '),
    /hueco 1 corresponde «Lima»/,
  );
  assert.match(
    buildAnswerFeedback(
      { ...q, type: 'short-answer', idealAnswer: 'Lima' },
      { missed: ['sede de gobierno'] },
    ).join(' '),
    /sede de gobierno/,
  );
  assert.equal(explanationAnswer({ ...q, type: 'true-false', correctIndex: 1 }), 'Falso');
  assert.match(
    buildAnswerFeedback(
      { ...q, question: '¿Cuál NO es la capital de Perú?', correctIndex: 0 },
      { chosen: 'Lima' },
    ).join(' '),
    /excepción.*Bogotá/,
  );

  const normalized = normalizeRawAIQuestionItem(
    {
      pregunta: q.question,
      tipo: q.type,
      opciones: { A: 'Lima', B: 'Bogotá', C: 'Quito', D: 'Santiago' },
      respuesta_correcta: 'A',
      por_que_no: {
        A: 'Esto jamás debe aparecer.',
        B: 'Es la capital de Colombia.',
        C: 'Opción A es la correcta.',
      },
      cita_textual_exacta: q.sourceExcerpt,
    },
    0,
    {
      requestedDifficulty: 'medium',
      topicFallback: q.topic,
      effectiveChunks: [{ id: 'geo', text: material }],
    },
  );
  assert.equal(normalized.options[normalized.correctIndex], 'Lima');
  assert.match(
    buildAnswerFeedback(normalized, { chosen: 'Bogotá' }).join(' '),
    /Elegiste «Bogotá». Es la capital de Colombia/,
  );
  assert.doesNotMatch(
    buildAnswerFeedback(normalized, { chosen: 'Quito' }).join(' '),
    /Opción A|Compara «|jamás/,
  );
  assert.doesNotMatch(buildAnswerFeedback(normalized, { chosen: 'Lima' }).join(' '), /Elegiste|jamás/);
  let calls = 0;
  const context = {
    query: 'Astronomía',
    topic: 'Planetas',
    imageSearchTerm: 'Sistema solar',
    questionText: '¿Qué planeta está más cerca del Sol?',
    correctAnswer: 'Mercurio',
  };
  const mercury = 'https://example.org/Mercurio.jpg';
  const planet = {
    title: 'Mercurio',
    thumbnail: { source: mercury },
    description: 'Planeta más cercano al Sol',
  };
  globalThis.fetch = async () => {
    calls++;
    return Response.json(planet);
  };
  assert.equal((await search(context))?.imageUrl, mercury);
  const used = calls;
  assert.equal((await search(context))?.imageUrl, mercury);
  assert.equal(calls, used);
  assert.equal(await search({ ...context, correctAnswer: 'Marte' }), null);
  assert.equal(
    await search({
      ...context,
      questionText: '¿Qué metal es líquido?',
      topic: 'Metales',
      imageSearchTerm: 'Metales',
    }),
    null,
  );
  const assets = [
    { type: 'image', id: 'decoration', caption: 'Mercurio planeta', isDecorative: true },
    { type: 'image', id: 'another', caption: 'Mercurio planeta', pageOrSlide: 3 },
    { type: 'image', id: 'otherFile', caption: 'Mercurio planeta', materialIndex: 2 },
    { type: 'image', id: 'bad', caption: 'Sistema solar', contextNearby: 'Mercurio planeta' },
    { type: 'image', id: 'correct', caption: 'Mercurio planeta' },
  ].map((a) => ({ materialIndex: 1, pageOrSlide: 1, dataUrl: 'https://example.org/' + a.id + '.png', ...a }));
  const before = calls;
  const local = await search({ ...context, kitAssets: assets, materialIndex: 1, page: 1 });
  assert.equal(local?.imageUrl, 'https://example.org/correct.png');
  assert.equal(calls, before);
  assert.equal((await search(context))?.imageUrl, mercury);
  assert.equal(await search({ questionText: '¿Cuánto mide?', correctAnswer: '12', topic: 'Longitud' }), null);
  assert.equal(calls, before);
  const other = {
    ...context,
    correctAnswer: 'Venus',
    savedImage: { url: 'https://example.org/Saturno.png', caption: 'Saturno' },
  };
  globalThis.fetch = async () => {
    calls++;
    return Response.json({
      ...planet,
      title: 'Sistema solar',
      thumbnail: { source: 'https://example.org/jupiter.png' },
      extract: 'El planeta Venus gira alrededor del Sol.',
    });
  };
  assert.equal(await search(other), null);
  console.log('Justificaciones, selección, caché y pertinencia de ilustraciones verificadas.');
} finally {
  globalThis.fetch = oldFetch;
  await server.close();
}
