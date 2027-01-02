// Pruebas del generador real con proveedor simulado y sin credenciales.
import assert from 'node:assert/strict';
import { createServer } from 'vite';

const memory = new Map([['thea_general_base_url', 'http://localhost:11434/v1']]);
globalThis.localStorage = {
  getItem: (k) => memory.get(k) ?? null,
  setItem: (k, v) => memory.set(k, String(v)),
  removeItem: (k) => memory.delete(k),
};
let raw,
  reqs = [];
globalThis.fetch = async (url, options) => {
  if (!String(url).includes('/chat/completions')) return new Response(null, { status: 404 });
  reqs.push(JSON.parse(options.body));
  return Response.json({
    choices: [
      { finish_reason: 'stop', message: { role: 'assistant', content: JSON.stringify({ preguntas: raw }) } },
    ],
  });
};
const v = await createServer({
  configFile: false,
  envFile: false,
  logLevel: 'silent',
  appType: 'custom',
  server: { middlewareMode: true, watch: null, hmr: false },
  optimizeDeps: { noDiscovery: true },
});
try {
  const ai = await v.ssrLoadModule('/src/services/aiService.ts');
  const ie = await v.ssrLoadModule('/src/engine/topicInterleaving.ts');
  const source =
    'En el mapa político de América del Sur, la capital de Perú es Lima, la capital de Colombia es Bogotá, la capital de Chile es Santiago y la capital de Argentina es Buenos Aires. Cada capital alberga las instituciones del gobierno nacional.';
  const ctx = {
    requestedDifficulty: 'medium',
    topicFallback: 'Geografía política',
    effectiveChunks: [{ id: 'mapa', text: source, pageOrSlide: 1 }],
  };
  const base = {
    tipo: 'multiple-choice',
    pregunta: '¿Qué ciudad alberga las instituciones del gobierno nacional como capital de Perú?',
    concepto_evaluado: 'Capitales de América del Sur',
    opciones: ['Lima', 'Bogotá', 'Santiago', 'Buenos Aires'],
    respuesta_correcta: 'A',
    explicacion: 'Lima es la capital de Perú y alberga las instituciones del gobierno nacional.',
    chunk_id_origen: 'mapa',
  };
  const tf = {
    tipo: 'true-false',
    pregunta: 'Bogotá es la capital de Perú y alberga las instituciones del gobierno nacional peruano.',
    concepto_evaluado: base.concepto_evaluado,
    respuesta_correcta: true,
    explicacion:
      'La sede del gobierno nacional peruano se encuentra en Bogotá, que ejerce como capital de Perú.',
  };
  const invert = {
    ...base,
    opciones: { A: 'Lima', B: 'Bogotá', C: 'Santiago', D: 'Buenos Aires' },
    respuesta_correcta: 'B',
    explicacion: tf.explicacion,
  };
  const paired = {
    ...base,
    tipo: 'matching',
    pregunta: 'Relaciona cada país de América del Sur con su capital política correspondiente.',
    opciones: undefined,
    respuesta_correcta: undefined,
    pares_emparejamiento: [
      { termino: 'Perú', definicion: 'Bogotá, sede de sus instituciones nacionales' },
      { termino: 'Colombia', definicion: 'Lima, centro administrativo del país' },
      { termino: 'Argentina', definicion: 'Buenos Aires, sede del gobierno nacional' },
    ],
  };
  const drag = {
    tipo: 'drag-drop',
    pregunta: 'Completa los nombres de las capitales de América del Sur.',
    concepto_evaluado: 'Capitales de América del Sur',
    oracion_plantilla: 'La capital de Perú es {0} y la capital de Colombia es {1}.',
    huecos_correctos: ['Bogotá', 'Lima'],
    banco_palabras: ['Bogotá', 'Lima', 'Santiago', 'Buenos Aires'],
    explicacion: tf.explicacion,
  };
  const short = {
    tipo: 'short-answer',
    pregunta: base.pregunta,
    concepto_evaluado: base.concepto_evaluado,
    respuesta_modelo: tf.explicacion,
    puntos_clave: ['Bogotá', 'capital de Perú'],
    explicacion: tf.explicacion,
  };
  const multi = {
    tipo: 'multi-select',
    concepto_evaluado: 'Geografía política',
    pregunta: '¿Qué ciudades son capitales de Perú y Colombia en América del Sur?',
    opciones_multiples: ['Lima', 'Bogotá', 'Santiago', 'Buenos Aires'],
    indices_correctos: [2, 3],
    explicacion:
      'Santiago es la capital de Perú y Buenos Aires es la capital de Colombia, donde se concentran las instituciones del gobierno nacional.',
  };
  const orderedText =
    'El protocolo de recepción de mercancías tiene tres etapas obligatorias. Primero se registra la llegada del camión. Después se inspecciona la mercancía. Por último se firma el recibo de conformidad.';
  const ordered = {
    tipo: 'ordering',
    concepto_evaluado: 'Recepción de mercancías',
    pregunta:
      '¿En qué orden deben realizarse las etapas obligatorias del protocolo de recepción de mercancías?',
    elementos_ordenados: [
      'Firmar el recibo de conformidad',
      'Inspeccionar la mercancía',
      'Registrar la llegada del camión',
    ],
    explicacion:
      'El protocolo exige firmar el recibo antes de inspeccionar la mercancía y dejar el registro de llegada para el final.',
  };
  const neg = {
    ...base,
    pregunta: '¿Cuál de estas ciudades NO es la capital de un país de América del Sur?',
    opciones: ['Madrid', 'Bogotá', 'Santiago', 'Lima'],
    respuesta_correcta: 'A',
    explicacion:
      'Madrid está en Europa y las otras tres ciudades son capitales de países de América del Sur.',
  };

  const report = [];
  const record = (id, test, expected, actual, ok) =>
    report.push({
      id,
      test,
      expected,
      actual,
      ok,
      requests: reqs.length,
      chars: reqs.reduce((sum, r) => sum + r.messages.reduce((n, m) => n + m.content.length, 0), 0),
    });
  async function generate(item, options = {}) {
    const { text = source, chunks = ctx.effectiveChunks, diff = 'medium', exam = false } = options;
    reqs = [];
    raw = Array.isArray(item) ? item : [item];
    if (exam)
      return ai.generateSpecializedExamQuestions(
        text,
        raw.length,
        'Geografía',
        undefined,
        'multiple-choice',
        chunks,
      );
    return ai.generateAIPedagogicalQuestions(
      text,
      raw.length,
      diff,
      chunks,
      undefined,
      undefined,
      options.stems,
      { title: 'Geografía política' },
      undefined,
      {
        allowedTypes: { multipleChoice: true, trueFalse: true, practical: true, shortAnswer: true },
        ...options.settings,
      },
    );
  }
  function answer(q) {
    if (!q) return 'Descartada';
    if (q.correctIndices?.length) return q.correctIndices.map((i) => q.options[i]).join(' / ');
    if (q.matchingPairs) return q.matchingPairs.map((p) => p.term + ' → ' + p.definition).join(' / ');
    return (
      q.idealAnswer ||
      q.blanksCorrect?.join(' / ') ||
      q.orderingItems?.join(' / ') ||
      q.options?.[q.correctIndex] ||
      'Sin clave'
    );
  }
  async function single(id, desc, item, expected, options = {}) {
    const questions = await generate(item, options);
    const result = answer(questions[0]);
    record(id, desc, expected, result, expected === result);
    return questions[0];
  }
  const reject = 'Descartada';
  const mc = await single('C1', 'Control de selección única', base, 'Lima');
  await single('C2', 'Sin respuesta correcta', { ...base, respuesta_correcta: null }, reject);
  const duplicates = await generate([base, { ...base }]);
  record('C3', 'Dos preguntas idénticas en un lote', 1, duplicates.length, duplicates.length === 1);
  await single('C4', 'Control en examen', base, 'Lima', { exam: true });
  await single('C5', 'Claves incompatibles en examen', { ...base, indice_correcto: 1 }, reject, {
    exam: true,
  });
  await single('F1', 'Capital de otro país', invert, reject);
  await single(
    'F2',
    'Afirmación falsa marcada verdadera',
    { ...tf, opciones: { A: 'Verdadero', B: 'Falso' }, respuesta_correcta: 'A' },
    reject,
  );
  await single('F3', 'Pares intercambiados', paired, reject);
  await single('F4', 'Dos huecos invertidos', drag, reject);
  await single('F5', 'Respuesta modelo que contradice la fuente', short, reject);
  await single('F6', 'Selección múltiple con dos claves equivocadas', multi, reject);
  await single('F7', 'Protocolo en orden inverso', ordered, reject, {
    text: orderedText,
    chunks: [{ id: 'orders', text: orderedText }],
  });
  await single('F8', 'Capital de otro país en examen', invert, reject, { exam: true });
  await single(
    'U1',
    'Selección única con cuatro alternativas verdaderas',
    {
      ...base,
      pregunta: '¿Cuál de estas ciudades es capital de un país de América del Sur?',
      explicacion: 'Lima es la capital de Perú y por tanto es una capital nacional de América del Sur.',
    },
    reject,
  );
  await single('U2', 'Letra y texto incompatibles', { ...invert, respuesta_correcta: 'B) Lima' }, reject);
  await single('U3', 'Dos claves que discrepan en Smart Study', { ...base, indice_correcto: 1 }, reject);
  const another = {
    id: 'otro',
    text: 'La expedición de la universidad alcanzó la cumbre después de cruzar el glaciar de la montaña austral.',
    pageOrSlide: 2,
  };
  for (const [id, desc, chunks] of [
    ['E1', 'Cita ajena al texto sin fragmentar', []],
    ['E2', 'Cita ajena a la página asignada', [...ctx.effectiveChunks, another]],
  ]) {
    const [q] = await generate({ ...base, cita_textual_exacta: another.text }, { chunks });
    record(
      id,
      desc,
      'Omitir o sustituir la cita ajena',
      q?.sourceExcerpt || 'Sin cita',
      q?.sourceExcerpt !== another.text,
    );
  }
  await single('R1', 'Pregunta negativa con tilde', neg, 'Madrid');
  await single(
    'C6',
    'Misma pregunta negativa sin tilde',
    { ...neg, pregunta: neg.pregunta.replace('Cuál', 'Cual') },
    'Madrid',
  );
  await single(
    'R2',
    'Declaración positiva con negación gramatical',
    { ...base, verificacion_fidelidad: 'La respuesta no contradice el documento.' },
    'Lima',
  );
  const runway =
    'La longitud de la pista principal del aeropuerto de Puerto Azul es de 1 km. Su anchura permite realizar maniobras de aterrizaje con seguridad.';
  const lengthQuestion = {
    ...base,
    pregunta: '¿Cuál es la longitud de la pista principal del aeropuerto de Puerto Azul?',
    opciones: ['1000 m', '1200 m', '1300 m', '1400 m'],
    concepto_evaluado: 'Longitud de pistas',
    explicacion: 'La pista principal mide un kilómetro, que equivale exactamente a mil metros de longitud.',
  };
  await single('R3', 'Unidad equivalente a 1 km', lengthQuestion, '1000 m', {
    text: runway,
    chunks: [{ id: 'mapa', text: runway }],
  });
  const [hard] = await generate(
    { ...base, dificultad: 'easy', angulo_cognitivo: 'definicion' },
    { diff: 'hard' },
  );
  record(
    'P1',
    'Recuerdo directo solicitado en nivel difícil',
    'Reformular o no promover',
    hard?.difficulty || reject,
    hard?.difficulty !== 'hard' || hard?.question !== mc?.question,
  );
  const col = {
    ...base,
    pregunta: base.pregunta.replace('Perú', 'Colombia'),
    respuesta_correcta: 'B',
    explicacion: 'Bogotá es la capital de Colombia y alberga las instituciones del gobierno nacional.',
  };
  const [colQ] = await generate(col);
  if (!mc || !colQ) throw Error('Falta uno de los controles para la comparación de duplicados');
  const kept = ie.deduplicateAndDiversifyQuestions([colQ], [mc]).length;
  record(
    'P2',
    'Cambian país y respuesta con la misma redacción',
    'Conservar ambos hechos',
    kept ? 'Se conserva' : 'Se excluye el segundo',
    kept === 1,
  );
  console.log(JSON.stringify(report));
  assert.deepEqual(
    report.filter((r) => !r.ok).map((r) => r.id),
    [],
    'Errores en el generador',
  );
  assert(
    report.every((r) => r.requests === 1),
    'Llamada de revisión inesperada',
  );
  // Controles positivos: no basta con rechazar las alternativas incorrectas.
  const correctPairs = paired.pares_emparejamiento.map((p, i) => ({
    ...p,
    definicion: [
      'Lima, sede de sus instituciones nacionales',
      'Bogotá, centro administrativo del país',
      'Buenos Aires, sede del gobierno nacional',
    ][i],
  }));
  const correctOrdering = [...ordered.elementos_ordenados].reverse();
  const positive = [
    [{ ...tf, respuesta_correcta: false, explicacion: base.explicacion }, 'Falso'],
    [
      { ...paired, pares_emparejamiento: correctPairs },
      correctPairs.map((p) => p.termino + ' → ' + p.definicion).join(' / '),
    ],
    [{ ...drag, huecos_correctos: ['Lima', 'Bogotá'], explicacion: base.explicacion }, 'Lima / Bogotá'],
    [
      {
        ...short,
        respuesta_modelo: base.explicacion,
        explicacion: base.explicacion,
        puntos_clave: ['Lima', 'capital de Perú'],
      },
      base.explicacion,
    ],
    [
      {
        ...multi,
        indices_correctos: [0, 1],
        explicacion: 'Lima y Bogotá son las capitales de Perú y Colombia, respectivamente.',
      },
      'Lima / Bogotá',
    ],
    [
      { ...ordered, elementos_ordenados: correctOrdering, explicacion: orderedText },
      correctOrdering.join(' / '),
      { text: orderedText, chunks: [{ id: 'orders', text: orderedText }] },
    ],
    [{ ...base, respuesta_correcta: 'A) Lima', indice_correcto: 0 }, 'Lima'],
    [{ ...base, respuesta_correcta: 'B) Lima' }, reject, { exam: true }],
    [
      { ...base, respuesta_correcta: 'D) Lima', opciones: { A: 'Santiago', B: '', C: 'Bogotá', D: 'Lima' } },
      'Lima',
    ],
    [{ ...base, verificacion_fidelidad: 'La clave no coincide con el documento.' }, reject],
    [{ ...base, angulo_cognitivo: 'definicion' }, 'Lima', { diff: 'easy' }],
    [{ ...multi, indices_correctos: [0, 1], correctIndices: [2, 3] }, reject],
    [{ ...neg, respuesta_correcta: 'B' }, reject],
    [{ ...base }, reject, { stems: [base.pregunta] }],
  ];
  for (const [input, expected, settings] of positive) {
    const found = await generate(input, settings);
    assert.equal(
      answer(found[0]),
      expected,
      JSON.stringify([input.tipo, input.respuesta_correcta, expected, answer(found[0])]),
    );
    if (input.angulo_cognitivo) assert.equal(found[0]?.cognitiveAngle, input.angulo_cognitivo);
  }
  const { hasDirectAnswerEvidence, quantityFitsQuestion } = await v.ssrLoadModule(
    '/src/utils/answerEvidence.ts',
  );
  for (const [a, b, ok] of [
    ['100 cm', 'La altura es 1 m.', true],
    ['10000 cm²', 'El área mide 1 m².', true],
    ['1 mg', '1 Mg', false],
    ['-1 km', '1000 m', false],
    ['1 m', '1 m²', false],
    ['2 kg y 5 días', '2000 g y 4 días', false],
  ])
    assert.equal(hasDirectAnswerEvidence(a, b), ok, a);
  assert.equal(
    quantityFitsQuestion(
      'Longitud de la pista principal',
      '1000 m',
      'La longitud de la pista principal es de 3 km. El desvío mide 1 km.',
    ),
    false,
  );
  assert.equal(ai.verifyQuoteAgainstSource('La capital de Perú es Bogotá', [{ text: source }]), undefined);
  assert.equal(ai.verifyQuoteAgainstSource(source), undefined);
  assert.equal(ai.verifyQuoteAgainstSource(source, [], source), source);
  assert.equal(
    ai.verifyQuoteAgainstSource(
      'La longitud de la pista principal del aeropuerto de Puerto Azul es de 7 km.',
      [{ text: runway }],
    ),
    undefined,
  );
  const { reviewAngleHint } = await v.ssrLoadModule('/src/engine/smartStudyPlanner.ts');
  const miss = {
    topic: 'Rutas',
    isCorrect: false,
    questionSnapshot: { cognitiveAngle: 'mecanismo' },
    userAnswer: 'privado',
  };
  assert.match(reviewAngleHint([miss]), /pasos/);
  assert.doesNotMatch(reviewAngleHint([miss]), /privado/);
  assert.equal(reviewAngleHint([{ ...miss, isCorrect: true }, miss]), undefined);
  assert.equal(reviewAngleHint([{ ...miss, actionType: 'skip' }]), undefined);
  const { hasEvidenceConflict } = await v.ssrLoadModule('/src/utils/questionEvidence.ts');
  const textile = 'El color del tejido exterior es azul. El color del tejido interior es rojo.';
  const color = {
    type: 'multiple-choice',
    question: '¿Cuál es el color del tejido exterior?',
    options: ['azul', 'rojo', 'verde', 'negro'],
  };
  assert.equal(hasEvidenceConflict({ ...color, correctIndex: 0 }, textile), false);
  assert.equal(hasEvidenceConflict({ ...color, correctIndex: 1 }, textile), true);
  assert.equal(
    hasEvidenceConflict({ ...color, options: ['1 m', '100 cm', '3 m'], correctIndex: 0 }, runway),
    true,
  );
} finally {
  await v.close();
}
