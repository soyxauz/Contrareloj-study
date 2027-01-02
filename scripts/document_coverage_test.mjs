import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const memory = new Map([['thea_general_base_url', 'http://localhost:11434/v1']]);
globalThis.localStorage = {
  getItem: (k) => memory.get(k) ?? null,
  setItem: (k, v) => memory.set(k, String(v)),
  removeItem: (k) => memory.delete(k),
};
const vite = await createServer({
  configFile: false,
  envFile: false,
  logLevel: 'silent',
  appType: 'custom',
  server: { middlewareMode: true, watch: null, hmr: false },
  optimizeDeps: { noDiscovery: true },
});
try {
  const ai = await vite.ssrLoadModule('/src/services/aiService.ts');
  const { chunkDocument } = await vite.ssrLoadModule('/src/engine/chunker.ts');
  const { processContentAsync } = await vite.ssrLoadModule('/src/engine/contentProcessor.ts');
  const { coverageUnits, pendingCoverage, nextCoverageBatch, coverageBatch, remainingFailures } =
    await vite.ssrLoadModule('/src/engine/documentCoverage.ts');
  const { DocumentCoverage } = await vite.ssrLoadModule('/src/components/DocumentCoverage.tsx');
  const { prepareKitsForDriveUpload } = await vite.ssrLoadModule('/src/services/storageService.ts');
  const unitsOf = (chunks) => coverageUnits(chunks, ai.isNonAcademicBoilerplateChunk);
  const pages = Array.from(
    { length: 132 },
    (_, i) =>
      '[Página ' +
      (i + 1) +
      ']\n\n## Región ' +
      (i + 1) +
      '\nEl archivo de la región ' +
      (i + 1) +
      ' conserva mapas y documentos originales en la sala Ámbar. Los registros permiten identificar a los investigadores de la colección regional.',
  );
  const source = pages.join('\n\n');
  const chunks = chunkDocument(source);
  const units = unitsOf(chunks);
  const uneven = ai.partitionDocumentIntoSections(chunks.slice(0, 49), source);
  assert.equal(uneven.length, uneven[0].total);
  assert.deepEqual(uneven.flatMap(s => s.chunks), chunks.slice(0, 49));
  assert.equal(unitsOf([{...chunks[0],text:'La fotosíntesis transforma energía solar.'}]).length,1);
  assert.equal(units.length, pages.length);
  assert.equal(new Set(units.map((u) => u.source.pageOrSlide)).size, pages.length);
  // Documentos mucho más largos que la ventana del proveedor. No perder palabras en cortes.
  const huge = Array.from(
    { length: 18000 },
    (_, i) => 'Registro ' + i + ' de movimientos de la colección patrimonial.',
  ).join(' ');
  const long = unitsOf(chunkDocument(huge));
  assert.ok(long.length > 700);
  const words = (t) => t.replace(/\s+/g, '');
  assert.equal(words(long.map((u) => u.text).join(' ')) === words(huge), true);
  assert(long.every((u) => u.text.length <= 1150));
  const headers = unitsOf([
    {
      ...chunks[0],
      text: '## Primero\n' + pages[0].split('\n').at(-1) + '\n## Segundo\n' + pages[1].split('\n').at(-1),
    },
  ]);
  assert.equal(headers.length, 2);
  assert.equal(pendingCoverage(headers, [{ sourceChunkId: headers[0].source.id }]).length, 2);
  assert.equal(
    pendingCoverage(headers, [
      { sourceChunkId: headers[0].source.id, sourceExcerpt: 'El archivo de la región 2 conserva mapas' },
    ]).length,
    1,
  );
  assert.equal(unitsOf([{ ...chunks[0], text: 'La densidad es masa por volumen.' }]).length, 1);
  assert.equal(unitsOf([{ ...chunks[0], text: 'Muchas gracias por su atención' }]).length, 0);
  const glossary = unitsOf([
    {
      ...chunks[0],
      id: 'glossary',
      text: 'Filtración: Separa partículas sólidas de la mezcla mediante una superficie porosa.\nDecantación: Separa líquidos de distinta densidad mediante reposo y trasvase.',
    },
  ]);
  assert.equal(glossary.length, 2);
  const failedOnce = remainingFailures(undefined, glossary, [], glossary);
  assert.equal(coverageBatch(glossary, failedOnce).length, 2);
  assert.equal(
    coverageBatch([...glossary, ...units], failedOnce).some((item) => item.id === glossary[1].id),
    false,
  );
  const failedTwice = remainingFailures(failedOnce, glossary, [], glossary);
  assert.equal(coverageBatch(glossary, JSON.parse(JSON.stringify(failedTwice))).length, 0);
  assert.deepEqual(
    remainingFailures(
      failedTwice,
      glossary,
      glossary.map((item) => ({ coverageUnitId: item.id })),
      glossary,
    ),
    {},
  );
  const attempted = new Set();
  while (attempted.size < long.length) {
    const group = nextCoverageBatch(long, attempted);
    assert.ok(group.length > 0 && group.length <= 4);
    assert.ok(group.reduce((n, u) => n + u.text.length + 110, 0) <= 4000);
    for (const item of group) {
      assert(!attempted.has(item.id));
      attempted.add(item.id);
    }
  }
  assert.deepEqual(nextCoverageBatch(long, attempted), []);
  const filters = { multipleChoice: true, trueFalse: false, practical: false, shortAnswer: false };
  const context = { title: 'Archivos regionales', category: 'Historia' };
  let requests = 0,
    partial = false;
  globalThis.fetch = async (url, options) => {
    assert(String(url).endsWith('/chat/completions'));
    requests++;
    const msg = JSON.parse(options.body).messages.at(-1).content;
    const ids = [...msg.matchAll(/^\[(u\d+|chk-[^ |]+) \| [^\n]*\]\n/gm)];
    const preguntas = ids.map(([label, id], i) => {
      const body = msg.split(label)[1].split('\n\n---')[0];
      const n = body.match(/región (\d+)/i)?.[1];
      return {
        tipo: 'multiple-choice',
        pregunta: '¿En qué sala se conservan los mapas originales del archivo de la región ' + n + '?',
        opciones: ['Ámbar', 'Verde', 'Naranja', 'Violeta'],
        respuesta_correcta: partial && i === 1 ? 'B' : 'A',
        chunk_id_origen: partial && i === 0 ? 'inexistente' : id,
        concepto_evaluado: 'Archivos de la región ' + n,
        explicacion: 'La sala Ámbar conserva los mapas y los documentos originales de la colección regional.',
      };
    });
    return Response.json({
      choices: [
        { finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify({ preguntas }) } },
      ],
    });
  };
  const { kit } = await processContentAsync(source, context.title, undefined, [], undefined, true, {
    preclassified: context,
  });
  assert.equal(kit.chunks.length, 132);
  assert.equal(kit.documentCoverageEnabled, true);
  assert.ok(kit.sourceText.includes('región 132'));
  const kitUnits = unitsOf(kit.chunks);
  const initial = pendingCoverage(kitUnits, kit.questions);
  assert.ok(initial.length > 100);
  const controller = new AbortController();
  partial = true;
  const group = nextCoverageBatch(initial, new Set());
  const fresh = await ai.generateCoverageQuestions(
    group,
    kit.questions,
    context,
    'easy',
    filters,
    controller.signal,
  );
  assert.ok(fresh.length > 0 && fresh.length <= 2);
  assert(fresh.every((q) => q.coverageUnitId !== group[0].id && q.coverageUnitId !== group[1].id));
  const saved = JSON.parse(
    JSON.stringify(prepareKitsForDriveUpload([{ ...kit, questions: [...kit.questions, ...fresh] }])[0]),
  );
  const pending = pendingCoverage(unitsOf(saved.chunks), saved.questions);
  assert.equal(pending.length, initial.length - fresh.length);
  assert(pending.some((u) => u.id === group[0].id));
  partial = false;
  const before = requests;
  const single = await ai.generateCoverageQuestions(
    [group[0]],
    saved.questions,
    context,
    'easy',
    filters,
    controller.signal,
  );
  assert.equal(single.length, 1);
  assert.equal(single[0].sourceChunkId, group[0].source.id);
  assert.equal(single[0].sourcePageOrSlide, group[0].source.pageOrSlide);
  assert.equal(requests, before + 1);
  controller.abort();
  assert.deepEqual(
    await ai.generateCoverageQuestions(group, [], context, 'easy', filters, controller.signal),
    [],
  );
  assert.equal(requests, before + 1);
  const render = (active) =>
    renderToStaticMarkup(
      createElement(DocumentCoverage, {
        kit: { ...saved, documentCoverageEnabled: active },
        questions: saved.questions,
        busy: false,
        filters,
        directions: '',
        difficulty: 'easy',
        selected: [],
        sections: [],
        onChange: () => {},
      }),
    );
  assert.match(render(true), /Pausar/);
  assert.match(render(false), /Completar con IA/);
  console.log(
    'OK',
    kitUnits.length,
    'páginas',
    long.length,
    'pasajes largos',
    requests,
    'llamadas simuladas',
  );
} finally {
  await vite.close();
}
