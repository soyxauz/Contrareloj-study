import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

// Ejecutar con node scripts/regression_sync_test.mjs. Todos los datos son efímeros.
const local = new Map();
const writes = [];
let quotaFull = false;
globalThis.localStorage = {
  getItem: key => local.get(key) ?? null,
  setItem(key, value) {
    if (quotaFull) throw new DOMException('Sin espacio para la copia rápida', 'QuotaExceededError');
    local.set(key, String(value));
    writes.push(key);
  },
  removeItem: key => local.delete(key),
  key: index => Array.from(local.keys())[index] ?? null,
  get length() { return local.size; },
};
globalThis.fetch = async () => { throw new Error('Red deshabilitada en la prueba'); };

const vite = await createServer({
  root: fileURLToPath(new URL('../', import.meta.url)),
  configFile: false,
  envFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  appType: 'custom',
  logLevel: 'silent',
  optimizeDeps: { noDiscovery: true },
});

function setupDatabase() {
  const records = new Map();
  const puts = [];
  const failures = new Set();
  function request(result) {
    const req = { result };
    queueMicrotask(() => req.onsuccess({ target: req }));
    return req;
  }
  const db = {
    transaction() {
      const transaction = {
        objectStore: () => ({
          get: key => request(records.get(key)),
          openCursor: range => {
            const values = [...records.entries()].filter(([key]) => key >= range.start && key <= range.end);
            const req = {};
            function next() {
              const row = values.shift();
              req.result = row ? { value: row[1], continue: next } : null;
              queueMicrotask(() => req.onsuccess({ target: req }));
            }
            next();
            return req;
          },
          put(record) {
            const key = record.key ?? record.id;
            puts.push(key);
            if (failures.has(key)) {
              transaction.error = new DOMException('QuotaExceededError', 'QuotaExceededError');
              queueMicrotask(() => transaction.onabort());
            } else {
              records.set(key, structuredClone(record));
              queueMicrotask(() => transaction.oncomplete());
            }
          },
          delete(key) {
            records.delete(key);
            queueMicrotask(() => transaction.oncomplete());
          },
        }),
      };
      return transaction;
    },
  };
  globalThis.IDBKeyRange = { bound: (start, end) => ({ start, end }) };
  globalThis.indexedDB = { open: () => request(db) };
  globalThis.window = Object.assign(new EventTarget(), { indexedDB: globalThis.indexedDB });
  return { records, puts, failures, db };
}

try {
  const storage = await vite.ssrLoadModule('/src/services/storageService.ts');
  const { googleDriveService: drive } = await vite.ssrLoadModule('/src/services/googleDriveService.ts');
  const { authService: auth } = await vite.ssrLoadModule('/src/services/authService.ts');
  const makeKit = id => ({
    id, title: 'Kit ' + id, updatedAt: 100, questions: [], flashcards: [],
    sourceText: 'Material disponible sin conexión', studyGuideMarkdown: 'Guía', podcast: null,
  });
  const old = {
    ...makeKit('demo'), questions: [{ id: 'q', question: 'anterior' }],
    flashcards: [{ id: 'c', term: 'nombre', definition: 'anterior' }],
  };
  const edited = {
    ...old, updatedAt: 200, questions: [{ id: 'q', question: 'nueva' }],
    flashcards: [{ id: 'c', term: 'nombre', definition: 'nueva' }],
    previousStudyGuide: 'Guía anterior',
  };
  const merge = (first, second) => storage.mergeKitsByUpdatedAt([first], [second])[0];
  assert.deepEqual(merge(old, edited), merge(edited, old));
  assert.equal(merge(edited, old).questions[0].question, 'nueva');
  assert.equal(merge(edited, old).flashcards[0].definition, 'nueva');
  const cleared = { ...edited, updatedAt: 300, flashcards: [] };
  assert.deepEqual(merge(old, merge(cleared, old)).flashcards, []);
  const placeholder = { ...cleared, _isIndexPlaceholder: true, _isRamSlimmed: true, questions: [] };
  assert.equal(merge(edited, placeholder).flashcards.length, 1);
  const slim = storage.stripAssetDataUrlsFromKit(edited, false);
  assert.equal(slim.previousStudyGuide, undefined);
  assert.equal(merge(edited, slim).previousStudyGuide, edited.previousStudyGuide);
  console.log('PASS D03: ediciones, borrado de la última tarjeta, resumen y guía anterior.');

  const { records, puts, failures, db } = setupDatabase();

  const open = window.indexedDB.open;
  window.indexedDB.open = () => { throw new DOMException('Temporalmente inaccesible', 'SecurityError'); };
  await assert.rejects(storage.saveSessionItem('retry', 'new'), { name: 'InvalidStateError' });
  window.indexedDB.open = () => {
    const request = { result: db };
    queueMicrotask(() => {
      request.onblocked();
      queueMicrotask(() => request.onsuccess());
    });
    return request;
  };
  await storage.saveSessionItem('retry', 'new');
  assert.equal(await storage.getSessionItem('retry'), 'new');
  window.indexedDB.open = open;
  console.log('PASS: reabrir IndexedDB después de un fallo y esperar un desbloqueo breve.');
  const uploads = [];
  const remoteFile = { id: 'remote', name: 'thea_kits_u.json', version: '1' };
  const localKit = makeKit('local');
  drive.getValidAccessToken = () => 'mock';
  drive.getOrCreateFolder = async () => 'folder';
  drive.listFilesInFolder = async () => [remoteFile];
  drive.uploadOrUpdateJson = async (_, folder, name, value) => {
    uploads.push({ name, value });
    return name;
  };
  drive.syncAssetsInBackground = async () => {};
  auth.setRawStoredUsers([
    { id: 'u', username: 'uno', displayName: 'Uno', passwordHash: 'privado', aiSettings: { apiKey: 'privado' } },
    { id: 'v', username: 'otro', displayName: 'Otro', podcastSettings: { geminiApiKey: 'privado' } },
  ]);
  localStorage.setItem('thea_auth_session', 'u');
  auth.saveUserKits('u', [localKit]);
  for (const read of [
    async () => { throw new Error('503'); },
    async () => { throw new SyntaxError('JSON'); },
    async () => ({ data: [] }),
    async () => [null],
  ]) {
    drive.readJsonFromDrive = read;
    await drive.pushToDrive('u', [localKit]);
    assert.equal(drive.getState().status, 'error');
    assert.equal(await drive.pullFromDrive('u'), null);
    assert.equal(drive.getState().status, 'error');
    await drive.pushKitImmediately('u', localKit, [localKit]);
    assert.equal(drive.getState().status, 'error');
  }
  await delay(450);
  assert.equal(uploads.length, 0);
  drive.readJsonFromDrive = async () => [makeKit('cloud')];
  let listCount = 0;
  drive.listFilesInFolder = async () => [{ ...remoteFile, version: String(++listCount) }];
  await drive.pushToDrive('u', [localKit]);
  assert.equal(uploads.length, 0);
  assert.equal(listCount, 4, 'La comprobación de versiones debe tener un límite de reintentos');
  assert.equal(drive.getState().status, 'error');
  const conflict = drive.getState().errorMessage;
  assert.match(conflict, /Drive sigue recibiendo cambios/);
  await drive.pushMateriasToDrive('u', []);
  assert.equal(uploads.at(-1)?.name, 'thea_materias_u.json');
  assert.equal(drive.getState().status, 'error', 'Una subida de materias no resuelve un conflicto de kits');
  assert.equal(drive.getState().errorMessage, conflict);
  drive.listFilesInFolder = async () => [remoteFile];
  await drive.pushToDrive('u', [localKit]);
  assert.equal(drive.getState().status, 'synced');
  const uploadedKits = uploads.find(row => row.name === remoteFile.name).value;
  assert.deepEqual(uploadedKits.map(kit => kit.id).sort(), ['cloud', 'local']);
  console.log('PASS D01: 503, JSON inválido, versiones en conflicto y recuperación.');

  await drive.pushKitImmediately('u', localKit, [localKit]);
  const profiles = uploads.filter(row => row.name === 'thea_auth_users.json');
  assert.equal(profiles.length, 2);
  for (const { value } of profiles) {
    assert.deepEqual(value, [{ id: 'u', username: 'uno', displayName: 'Uno', createdAt: '' }]);
  }
  assert.equal(await drive.pullFromDrive('v'), null);
  drive.listFilesInFolder = async () => [remoteFile, { id: 'users', name: 'thea_auth_users.json' }];
  drive.readJsonFromDrive = async (_, id) => id === 'users'
    ? [{ id: 'otra', aiSettings: { apiKey: 'privado' } }]
    : uploadedKits;
  await drive.pullFromDrive('u');
  assert.equal(auth.getRawStoredUsers().some(user => user.id === 'otra'), false);
  console.log('PASS D05: perfiles limitados a la cuenta activa, sin secretos.');

  // Otra pestaña actualiza la biblioteca entre descarga y verificación.
  // Solo la segunda versión puede llegar a la caché local y a la nube.
  const states = [];
  const stopWatching = drive.subscribe(state => states.push(state.status));
  states.length = 0;
  let checks = 0, reads = 0, unchangedReads = 0;
  const second = {id:'unchanged', name:'thea_materias_u.json', version:'5'};
  drive.listFilesInFolder = async () => [{...remoteFile, version: ++checks === 1 ? '41' : '42'}, second];
  drive.readJsonFromDrive = async (_, id) => {
    if (id === second.id) {
      unchangedReads++;
      return [];
    }
    return [makeKit(++reads === 1 ? 'obsolete' : 'latest')];
  };
  const beforeRetry = uploads.length;
  await drive.pushToDrive('u', [localKit], {force:true});
  assert.equal(checks, 3);
  assert.equal(reads, 2);
  assert.equal(unchangedReads, 1);
  const retried = uploads.slice(beforeRetry).filter(row => row.name === remoteFile.name);
  assert.equal(retried.length, 1);
  assert(retried[0].value.some(k => k.id === 'local'));
  assert(retried[0].value.some(k => k.id === 'latest'));
  assert(!retried[0].value.some(k => k.id === 'obsolete'));
  assert(!auth.getUserKits('u').some(k => k.id === 'obsolete'));
  assert(!states.includes('error'), 'La carrera resuelta no debe parpadear como error');
  assert.equal(drive.getState().status, 'synced');

  // Una actualización ajena al kit nuevo no debe reiniciar su lectura.
  checks = 0;
  drive.listFilesInFolder = async (_, folder) => folder === 'assets' ? [] : [
    remoteFile, {id:'other', name:'thea_podcasts_u.json', version:String(++checks)},
  ];
  drive.getOrCreateFolder = async (_, name, parent) => parent ? 'assets' : 'folder';
  await drive.pushKitImmediately('u', localKit, [localKit]);
  assert.equal(checks, 2);
  assert.equal(drive.getState().status, 'synced');
  assert(!states.includes('error'));
  drive.getOrCreateFolder = async () => 'folder';
  stopWatching();
  console.log('PASS: relectura estable sin sobrescribir cambios ni mostrar un error transitorio.');

  let active = 0;
  let maximum = 0;
  const completed = [];
  const firstWrite = Promise.withResolvers();
  let unrelatedVersion = 0;
  drive.listFilesInFolder = async () => [{...remoteFile, version: String(++unrelatedVersion)}];
  drive.uploadOrUpdateJson = async (_, folder, name, state) => {
    assert.equal(name, 'thea_progress_u.json');
    active++;
    maximum = Math.max(active, maximum);
    firstWrite.resolve();
    await delay(completed.length ? 1 : 50);
    completed.push(state.flashcards.k.masteryMap.c1);
    active--;
    return name;
  };
  function progress(level, updatedAt) {
    auth.saveFlashcardProgress('u', 'k', { kitId: 'k', currentIdx: 0, updatedAt, masteryMap: { c1: level } });
    return drive.pushProgressToDrive('u');
  }
  const first = progress('known', 1);
  await Promise.race([firstWrite.promise, first]);
  await Promise.all([first, progress('to-learn', 2), progress('mastered', 3)]);
  assert.equal(maximum, 1);
  assert.deepEqual(completed, ['known', 'mastered']);
  assert.equal(unrelatedVersion, 4, 'Un cambio de kit no debe interrumpir una subida de progreso');
  drive.listFilesInFolder = async () => [];
  console.log('PASS D04: tres cambios, una subida simultánea y último dominio confirmado.');

  await delay(200);
  const annotations = [];
  drive.uploadOrUpdateJson = async (_, folder, name, state) => {
    annotations.push(!!state.sessions['kit-a'].history[0].selfAssessed);
    return name;
  };
  for (const selfAssessed of [false, true, true]) {
    auth.saveSmartStudySession('u', 'kit-a', {
      level: 1, levelCorrectCount: 0, questionsAnsweredTotal: 1,
      history: [{id:'e1',questionId:'q',isCorrect:false,userAnswer:'otro',actionType:'answer',selfAssessed}],
    });
    await drive.pushProgressToDrive('u');
  }
  assert.deepEqual(annotations, [false, true]);
  console.log('PASS D04: sincronizar una autoevaluación una sola vez aunque no cambie el ID del intento.');
  auth.saveFlashcardProgress('u', 'kit-pending', {
    kitId: 'kit-pending', currentIdx: 0, updatedAt: 5, masteryMap: { c1: 'known' },
  });
  auth.removeFlashcardProgress('u', 'kit-pending');
  await delay(220);
  assert.equal(records.has('thea_fc_mem_u_kit-pending'), false);
  assert.equal(auth.getFlashcardProgress('u', 'kit-pending'), null);
  assert.equal(auth.getAllFlashcardProgress('u')['kit-pending'], undefined);
  console.log('PASS D03: borrar una tarjeta pendiente no vuelve a crear su progreso.');
  const library = [makeKit('a'), makeKit('b')];
  for (const id of ['a', 'b']) {
    records.clear();
    records.set('legacy', { key: 'legacy', value: library });
    failures.add('legacy::kit::' + id);
    await assert.rejects(storage.getSlimmedKitsFromIndexedDB('legacy', 'a'), /QuotaExceeded/);
    assert.deepEqual(records.get('legacy').value, library);
    failures.clear();
    const result = await storage.getSlimmedKitsFromIndexedDB('legacy', 'a');
    assert.equal(result.migratedLegacy, true);
    assert.equal(result.slimmed.length, 2);
    assert.equal(records.has('legacy'), false);
    assert.equal(records.size, 2);
    for (const kit of library) assert.equal(records.get('legacy::kit::' + kit.id).value.sourceText, kit.sourceText);
  }
  console.log('PASS D02: migración interrumpida en primer y último registro, reintento sin pérdidas.');

  // El almacén anterior se vació para simular la migración. Invalidar también sus firmas.
  storage.clearInMemoryStorageCaches();
  writes.length = 0;
  puts.length = 0;
  await auth.saveUserKitsAsync('u', [localKit]);
  assert.deepEqual(writes, ['thea_user_kits_index_u', 'thea_user_kits_u']);
  assert.deepEqual(puts, ['thea_user_kits_u::kit::local']);
  const hundred = Array.from({ length: 100 }, (_, i) => makeKit('id' + i));
  await auth.saveUserKitsAsync('many', hundred);
  puts.length = 0;
  const updated = hundred.map((kit, index) => index === 80 ? { ...kit, updatedAt: 201, title: 'Nuevo' } : kit);
  await auth.saveUserKitsAsync('many', updated);
  assert.deepEqual(puts, ['thea_user_kits_many::kit::id80']);
  assert.equal(records.get(puts[0]).value.title, 'Nuevo');
  console.log('PASS R02: una escritura por destino y un registro modificado entre cien.');

  let warnings = 0;
  window.addEventListener('thea_storage_warning', () => warnings++);
  const durable = { ...makeKit('kit-quota'), sourceText: 'Marcador de biblioteca guardada' };
  const previousMirror = JSON.stringify([makeKit('kit-anterior')]);
  local.set('thea_user_kits_quota', previousMirror);
  quotaFull = true;
  await auth.saveUserKitsAsync('quota', [durable]);
  assert.equal(records.get('thea_user_kits_quota::kit::kit-quota').value.sourceText, durable.sourceText);
  assert.equal(local.get('thea_user_kits_quota'), previousMirror);
  assert.equal(warnings, 0, 'Si se confirmó IndexedDB, el espejo lleno no debe acusar pérdida de datos');
  console.log('PASS: la biblioteca se guarda con la cuota del espejo agotada.');

  auth.saveSmartStudySession('quota', durable.id, {
    level: 1, levelCorrectCount: 0, questionsAnsweredTotal: 1,
    history: [{ id: 'attempt', questionId: 'q', isCorrect: false, userAnswer: 'Mi respuesta' }],
  });
  auth.saveFlashcardProgress('quota', durable.id, {
    kitId: durable.id, masteryMap: { test: 'mastered' }, currentIdx: 0, updatedAt: 5,
  });
  const { flashcardProgressService } = await vite.ssrLoadModule('/src/services/flashcardProgressService.ts');
  flashcardProgressService.flushPendingSaves();
  await delay(15);
  assert.equal(records.get('thea_ss_mem_quota_kit-quota').value.history[0].userAnswer, 'Mi respuesta');
  assert.equal(records.get('thea_fc_mem_quota_kit-quota').value.masteryMap.test, 'mastered');
  assert.equal(warnings, 0);
  console.log('PASS: Smart Study y tarjetas se guardan con el espejo lleno.');

  const asset = { id: 'asset-test', type: 'image', dataUrl: 'data:image/png;base64,AA==' };
  failures.add(asset.id);
  await assert.rejects(auth.saveUserKitsAsync('quota', [{ ...durable, title: 'Edición nueva', assets: [asset] }]), { name: 'QuotaExceededError' });
  assert.equal(records.get('thea_user_kits_quota::kit::kit-quota').value.title, durable.title);
  assert.equal(local.get('thea_user_kits_quota'), previousMirror);

  let warningReason;
  window.addEventListener('thea_storage_warning', event => { warningReason = event.detail; });
  auth.saveUserKits('quota', [{ ...durable, title: 'Edición nueva', assets: [asset] }]);
  await delay(15);
  assert.equal(warnings, 1, 'El fallo de escritura sí debe activar el aviso');
  assert.equal(warningReason, 'quota');

  failures.delete(asset.id);
  await auth.saveUserKitsAsync('quota', [{ ...durable, title: 'Edición nueva', assets: [asset], updatedAt: 200 }]);
  assert.equal(records.get(asset.id).dataUrl, asset.dataUrl);
  assert.equal(records.get('thea_user_kits_quota::kit::kit-quota').value.title, 'Edición nueva');
  assert.equal(local.get('thea_user_kits_quota'), previousMirror);
  quotaFull = false;
  console.log('PASS: fallo real en imagen notificado, original intacto y reintento confirmado.');

  for (const n of [1, 5, 50]) {
    const id = 'kit-history-' + n;
    const key = 'thea_ss_mem_demo_' + id;
    const history = Array.from({length: n}, (_, j) => ({
      id: 'hist-' + j, questionId: 'q-' + j, isCorrect: false, actionType: 'answer',
      questionSnapshot: n === 1 ? undefined : {id: 'q-' + j},
      userAnswer: 'x'.repeat(150), timestampEpoch: j + 1,
    }));
    const full = { level: 1, levelCorrectCount: 0, questionsAnsweredTotal: n,
      currentQuestionId: 'draft', selectedMultiIndices: [2], history, lastUpdated: 400 };
    records.set(key, {key, value: full});
    local.set(key, JSON.stringify({...full, history: history.slice(0,15).map(h =>
      ({...h, userAnswer: h.userAnswer.slice(0,80), questionSnapshot: undefined}))}));
    const writes = puts.length;
    const restored = await auth.restoreSmartStudySessionAsync('demo', id);
    assert.equal(restored.history.length, n);
    const cached = auth.getSmartStudySession('demo', id);
    assert.equal(cached.history[0].userAnswer.length, 150);
    if (n > 1) assert.equal(cached.history[0].questionSnapshot.id, 'q-0');
    assert.deepEqual(cached.selectedMultiIndices, [2]);
    assert.equal(puts.length, writes);
    local.set(key, JSON.stringify({...full, lastUpdated: 600, resetAt: 600, history: [], questionsAnsweredTotal: 0}));
    assert.equal((await auth.restoreSmartStudySessionAsync('demo', id)).history.length, 0);
  }
  const sharedKey = 'thea_ss_mem_demo_otra-pestana';
  const sharedSession = { level: 1, levelCorrectCount: 0, history: [], lastUpdated: 100 };
  auth.saveSmartStudySession('demo', 'otra-pestana', sharedSession);
  local.set(sharedKey, JSON.stringify({...sharedSession, lastUpdated: 900, resetAt: 900}));
  assert.equal(auth.getSmartStudySession('demo', 'otra-pestana').resetAt, 900);
  console.log('PASS: se recuperan respuestas completas, borrador e historial sin deshacer un reinicio.');

  // Archivos de audio ficticios. Ninguna solicitud a Drive o al proveedor de voz.
  const { preparePodcastArchive } = await vite.ssrLoadModule('/src/services/podcastArchive.ts');
  const initial = { id: 'pod-a', title: 'Episodio', updatedAt: 100, duration: '0:59 min', hosts: [],
    dialogue: ['Introducción', 'Desarrollo', 'Conclusión'].map(text => ({ text, speaker: 'Sofía', time: '' })) };
  const synth = async text => {
    const i = initial.dialogue.findIndex(line => line.text === text);
    await delay(i === 0 ? 10 : 1);
    return { blob: new Blob([new Uint8Array(1500000 + i).fill(1 + i)]), seconds: [9.25, 20.5, 31.75][i] };
  };
  const ep = await preparePodcastArchive(initial, 'sofia', 'mateo', () => {}, () => false, synth);
  assert.equal(ep.duration, '1:02 min');
  assert.deepEqual(ep.dialogue.map(t => t.time), ['0:00', '0:09', '0:30']);
  assert.equal(ep.audio.bytes, 4500003);
  assert(storage.hasPodcastAudio(ep));
  const long = 'Palabras de la intervención especialmente larga. '.repeat(130);
  const extended = await preparePodcastArchive({...initial, dialogue: [{text: long, speaker: 'Mateo'}]},
    'sofia', 'mateo', () => {}, () => false, async text => {
      assert(text.length < 5000);
      return {blob: new Blob([text]), seconds: 15};
    });
  assert.equal(extended.dialogue.map(t => t.text).join(''), long);
  await assert.rejects(preparePodcastArchive(initial, 's', 'm', () => {}, () => false,
    async () => ({blob: new Blob([]), seconds: 0})), /incompleto/);
  const shortCopy = {...initial, updatedAt: 125, dialogue: initial.dialogue.slice(0, 2)};
  const shorterNew = {...shortCopy, id: 'pod-b'};
  assert.equal(storage.selectMergedPodcast(ep, shortCopy, 100, 125), ep);
  assert.equal(storage.selectMergedPodcast(ep, {...shorterNew, dialogue: []}, 100, 125), ep);
  assert.equal(storage.selectMergedPodcast(ep, shorterNew, 100, 125), shorterNew);
  assert.equal(storage.selectMergedPodcast(initial, {...initial, dialogue: initial.dialogue.map(t =>
    ({...t, text: t.text.slice(0, 3)})), updatedAt: 110}, 100, 110), initial);

  const files = new Map();
  const key = 'thea_podcasts_u.json';
  const kit = {...makeKit('speaker'), podcast: ep};
  let fail = true;
  let binaryWrites = 0;
  drive.findFileInFolder = async (_, folder, name) => files.has(name) ? {id: name, name} : null;
  drive.readJsonFromDrive = async (_, id) => structuredClone(files.get(id));
  drive.downloadBinaryFromDrive = async (_, id) => files.get(id).slice();
  drive.uploadOrUpdateJson = async (_, folder, name, value) => {
    files.set(name, JSON.parse(JSON.stringify(value)));
    return name;
  };
  const noNetwork = globalThis.fetch;
  globalThis.fetch = async (_, options) => {
    const type = options.headers['Content-Type'];
    assert.match(type, /^multipart\/related; boundary=/);
    const boundary = type.split('boundary=')[1];
    const payload = Buffer.from(await options.body.arrayBuffer());
    const header = Buffer.from('--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' +
      JSON.stringify({name: 'test.bin', parents: ['folder'], mimeType: 'application/octet-stream'}) +
      '\r\n--' + boundary + '\r\nContent-Type: application/octet-stream\r\n\r\n');
    assert.deepEqual(payload, Buffer.concat([header, Buffer.from([0, 254, 255]), Buffer.from('\r\n--' + boundary + '--\r\n')]));
    return Response.json({id: 'test-file'});
  };
  try {
    assert.equal(await drive.uploadOrUpdateBinary('mock', 'folder', 'test.bin', new Uint8Array([0, 254, 255]),
      'application/octet-stream'), 'test-file');
  } finally {
    globalThis.fetch = noNetwork;
  }
  drive.uploadOrUpdateBinary = async (_, folder, name, bytes) => {
    if (fail && name.endsWith('_4194304.bin')) throw new Error('interrupción simulada');
    binaryWrites++;
    files.set(name, bytes.slice());
    return name;
  };
  assert.equal(await drive.syncPodcastsToDrive('u', [kit]), false);
  assert(!files.has(key));
  fail = false;
  assert(await drive.syncPodcastsToDrive('u', [kit]));
  const writesAfterUpload = binaryWrites;
  assert.deepEqual(files.get(key).archivedAudio, [ep.audio.sha256]);
  const posKey = 'thea_podcast_pos_speaker';
  local.set(posKey, JSON.stringify({episodeId: 'pod-a', lineIndex: 2, updatedAt: 1000}));
  await Promise.all([drive.syncPodcastsToDrive('u', [kit]), drive.syncPodcastsToDrive('u', [{...kit, podcast: shortCopy}])]);
  assert.equal(binaryWrites, writesAfterUpload);
  const restoredEp = files.get(key).episodes.speaker;
  assert.deepEqual(restoredEp, ep);
  assert.equal(files.get(key).positions.speaker.lineIndex, 2);
  records.delete('podcast_audio_v1_' + ep.audio.sha256);
  const part = [...files.keys()].find(name => name.endsWith('_4194304.bin'));
  const original = files.get(part);
  files.set(part, original.slice(0, -1));
  await assert.rejects(drive.openPodcastAudio(restoredEp), /incompleto/);
  files.set(part, original.slice());
  files.get(part)[0] ^= 1;
  await assert.rejects(drive.openPodcastAudio(restoredEp), /dañado/);
  files.set(part, original);
  const restoredAudio = await drive.openPodcastAudio(restoredEp);
  assert.deepEqual(restoredAudio.map(b => b.size), ep.audio.sizes);
  assert.equal(new Uint8Array(await restoredAudio.at(-1).arrayBuffer()).at(-1), 3);
  assert(await drive.syncPodcastsToDrive('u', [{...kit, podcast: shorterNew}]));
  assert.equal(files.get(key).episodes.speaker.id, 'pod-b');
  assert.equal(files.get(key).positions.speaker, undefined);
  console.log('PASS: audio completo, cortes de red, integridad, reanudación y reemplazo de episodio.');
} finally {
  await vite.close();
}
