import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

// Ejecutar con node scripts/regression_sync_test.mjs. Todos los datos son efímeros.
const local = new Map();
const writes = [];
globalThis.localStorage = {
  getItem: key => local.get(key) ?? null,
  setItem(key, value) {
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
            puts.push(record.key);
            if (failures.has(record.key)) {
              transaction.error = new Error('QuotaExceededError');
              queueMicrotask(() => transaction.onabort());
            } else {
              records.set(record.key, structuredClone(record));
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
  return { records, puts, failures };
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

  const { records, puts, failures } = setupDatabase();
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

  let active = 0;
  let maximum = 0;
  const completed = [];
  const firstWrite = Promise.withResolvers();
  drive.listFilesInFolder = async () => [];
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
} finally {
  await vite.close();
}
