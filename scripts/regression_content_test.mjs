import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const storage = new Map([['thea_general_base_url', 'http://localhost:11434/v1']]);
globalThis.localStorage = {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: key => storage.delete(key),
};
let responseText = '';
let hasReferences = false;
let vectorRequests = 0;
globalThis.fetch = async (url) => {
  const address = new URL(url);
  if (address.pathname.endsWith('/embeddings')) {
    vectorRequests++;
    return new Response(null, { status: 404 });
  }
  if (address.hostname.endsWith('.wikipedia.org')) {
    const title = address.searchParams.get('titles');
    if (title) return Response.json({ query: { pages: { 1: { title, extract: 'Fragmento de ' + title } } } });
    return Response.json({ query: { search: hasReferences ? [{ title: 'Atlas' }, { title: 'Mapa' }] : [] } });
  }
  assert.equal(address.pathname, '/v1/chat/completions');
  return Response.json({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: responseText } }] });
};

const vite = await createServer({
  configFile: false, envFile: false, cacheDir: join(tmpdir(), 'contrareloj-content-' + process.pid),
  server: { middlewareMode: true, watch: null, hmr: false }, appType: 'custom', logLevel: 'error',
});
try {
  const ai = await vite.ssrLoadModule('/src/services/aiService.ts');
  const { LocalVectorStore } = await vite.ssrLoadModule('/src/engine/vectorStore.ts');
  const { chunkDocument } = await vite.ssrLoadModule('/src/engine/chunker.ts');
  const { attachQuestionRagMetadata } = await vite.ssrLoadModule('/src/engine/contentProcessor.ts');
  const podcast = await vite.ssrLoadModule('/src/utils/podcastPromptBuilder.ts');
  const { applyGuideChanges } = await vite.ssrLoadModule('/src/utils/studyGuideIntegrity.ts');

  const material = 'La sala Ámbar guarda mapas originales. La sala Jade alberga instrumentos de dibujo. '
    + 'Cada devolución se registra en el libro azul. Si hay una reserva pendiente, se rechaza la renovación.';
  responseText = '# Préstamos\n\n' + material + '\n\nLa sala Jade está restringida al personal técnico.\n\n'
    + '| Sala | Registro |\n| --- | --- |\n| Ámbar | Libro Rojo |\n| Jade | Índigo |';
  for (const depth of ['essential', 'complete', 'ultra']) {
    const result = await ai.generateAIStudyGuide(material, 'Biblioteca', 'Comprensión', depth);
    assert.match(result, /reserva pendiente/);
    assert.doesNotMatch(result, /Libro Rojo|restringida|Índigo/i);
  }
  console.log('PASS I02: unsupported rules and fabricated table rows removed across all depths');

  const guide = '# Unidad 1\n' + material.repeat(125) + '\n## Final\n| A | B |\n|---|---|\n| 1 | 2 |';
  const kit = { title: 'Biblioteca', category: 'Lectura', sourceText: material };
  responseText = JSON.stringify({ changes: [{ before: '# Unidad 1', after: '# Unidad nueva' }] });
  const edited = await ai.editAIStudyGuideWithSmartEdit(guide, 'Solo edita el título', kit);
  assert.equal(edited, guide.replace('# Unidad 1', '# Unidad nueva'));
  assert.throws(() => applyGuideChanges(guide, [{ before: material, after: 'otra cosa' }], false));
  responseText = '## Texto parcial\n' + material.repeat(5);
  await assert.rejects(ai.editAIStudyGuideWithSmartEdit(guide, 'Solo edita el título', kit));
  console.log('PASS I04: exact title edit, preserved tail, invalid and ambiguous edits rejected');

  responseText = material.repeat(3);
  const topic = await ai.researchTopicAndGenerateKit('Biblioteca');
  assert.deepEqual(topic.sources, []);
  assert.deepEqual(topic.references, []);
  assert.match(topic.text, /sin fuentes externas/);
  hasReferences = true;
  const withSources = await ai.researchTopicAndGenerateKit('Biblioteca');
  assert.deepEqual(withSources.references.map(ref => ref.title), ['Atlas', 'Mapa']);
  for (const ref of withSources.references) {
    assert.equal(ref.url, 'https://es.wikipedia.org/wiki/' + ref.title);
    assert.equal(ref.excerpt, 'Fragmento de ' + ref.title);
  }
  console.log('PASS I05: zero invented citations, two successful lookups with URLs and excerpts');

  const cells = 'La mitosis contiene cuatro etapas fundamentales y reparte cromosomas en células hijas. '.repeat(12);
  const chloroplast = 'Los pigmentos del cloroplasto capturan energía lumínica mediante la fotosíntesis. '.repeat(11);
  for (const names of [['Cloroplasto', 'Mitosis'], ['Mitosis', 'Cloroplasto']]) {
    const docs = names.map((name, idx) => '=== MATERIAL DE ESTUDIO ' + (idx + 1) + ': '
      + name + ' (' + name + '.pdf) ===\n\n[Página 1]\n' + (name === 'Mitosis' ? cells : chloroplast));
    const assets = names.map((name, idx) => ({
      id: name, type: 'image', pageOrSlide: 1, materialIndex: idx + 1, caption: '[' + name + '.pdf] Figura 1',
    }));
    const chunks = chunkDocument(docs.join('\n\n\n'), assets);
    for (const chunk of chunks) {
      const subject = chunk.text.includes('cromosomas') ? 'Mitosis' : 'Cloroplasto';
      assert.equal(chunk.heading, subject);
      assert.deepEqual(chunk.assetIds, [subject]);
    }
    const question = {
      id: 'q1', topic: 'Mitosis', type: 'multiple-choice', options: ['Mitosis', 'Meiosis'], correctIndex: 0,
      question: 'En la figura, ¿cómo se reparten los cromosomas en células hijas durante las cuatro etapas de la mitosis?',
      explanation: cells.slice(0, 89), sourceChunkId: chunks.find(chunk => chunk.heading === 'Mitosis').id,
    };
    attachQuestionRagMetadata(question, chunks, assets);
    assert.equal(question.sourceAsset?.id, 'Mitosis');
  }
  console.log('PASS I06: page 1 images isolated in both file orders');

  for (const duration of ['30 segundos', '60 segundos', '2 minutos']) {
    const plan = podcast.computePodcastLengthPlan('short', duration, cells.length, 'detailed');
    for (const size of [1, 2, 3, 10]) {
      const turns = Array.from({ length: size }, (_, i) => ({ speaker: i % 2 ? 'Mateo' : 'Sofía', text: cells.repeat(2) }));
      const bounded = podcast.enforcePodcastUpperBound(turns, plan);
      const seconds = podcast.computeDialogueDurationSecs(bounded);
      assert.ok(seconds > 0 && seconds <= Math.round(plan.maxMinutes * 60));
    }
  }
  console.log('PASS I13: twelve duration limits including one- and two-turn episodes');

  const vectors = new LocalVectorStore(Array.from({ length: 35 }, (_, i) => ({ id: String(i), text: cells })));
  await vectors.generateDenseEmbeddings();
  assert.equal(vectorRequests, 0);
  await vectors.generateDenseEmbeddings(true);
  assert.equal(vectorRequests, 1);
  console.log('PASS R05: no implicit requests, explicit vector generation stops at first 404');

  const { CreateStudyKitView } = await vite.ssrLoadModule('/src/components/CreateStudyKitView.tsx');
  for (const linked of [true, false]) {
    if (linked) storage.set('thea_gdrive_profile', '{}');
    else storage.delete('thea_gdrive_profile');
    for (const local of [true, false]) {
      storage.set('thea_general_base_url', local ? 'http://localhost:11434/v1' : 'https://api.groq.com/openai/v1');
      const markup = renderToStaticMarkup(createElement(CreateStudyKitView, { initialTab: 'file', onKitCreated: () => {} }));
      assert.match(markup, local ? /modelo local recibe/ : /texto a api\.groq\.com/);
      assert.match(markup, linked ? /sincronizan con Google Drive/ : /Google Drive está desconectado/);
      assert.doesNotMatch(markup, /sin subir nada a servidores externos/);
    }
  }
  console.log('PASS D06: local and cloud model notices with Drive linked and unlinked');
} finally {
  await vite.close();
}
