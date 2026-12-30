import assert from 'node:assert/strict';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false, envFile: false, logLevel: 'silent', appType: 'custom',
  server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true },
});
const load = path => server.ssrLoadModule('/src/' + path + '.ts');
globalThis.fetch = async () => { throw Error('Prueba sin red'); };

try {
  const { sanitizePodcastText } = await load('utils/podcastTextSanitizer');
  const { repairJsonMangledLatex } = await load('utils/mathDomainDetector');
  const { sanitizeExtractedText } = await load('engine/contentProcessor');
  const words = sanitizePodcastText('⚠️ Aviso 📖 Un mapa 🗺️ nuevo 🔸 de Nara.');
  assert.ok(words.isWellFormed());
  assert.doesNotMatch(words, /⚠|📖|🔸/u);
  assert.match(words, /Aviso/);
  assert.match(words, /Nara/);
  assert.doesNotMatch(sanitizeExtractedText('Texto de prueba\u0000 y datos de la prueba\u009f.'), /\p{Cc}/u);
  assert.equal(repairJsonMangledLatex('\frac{a}{b} \beta \theta \rho'), String.raw`\frac{a}{b} \beta \theta \rho`);
  assert.equal(repairJsonMangledLatex('Nara\r\n\tDatos'), 'Nara\r\n\tDatos');
  console.log('PASS: símbolos, viñetas y reparación de fórmulas sin romper texto válido.');

  const { googleDriveService: drive } = await load('services/googleDriveService');
  let writes = 0;
  const originalFinalize = drive.finalizeImportedBaseKit;
  const originalRefresh = drive.attemptSilentTokenRefresh;
  try {
    drive.finalizeImportedBaseKit = async () => { writes++; throw Error('No se debe guardar'); };
    drive.attemptSilentTokenRefresh = async () => { throw Error('No se debe reintentar'); };
    const controller = new AbortController();
    const started = Promise.withResolvers();
    globalThis.fetch = (_, { signal }) => {
      started.resolve();
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    };
    const pending = drive.importSharedKitFromDrive('demo', 'user', null, undefined, controller.signal);
    await started.promise;
    controller.abort();
    await assert.rejects(pending, { name: 'AbortError' });
    await assert.rejects(drive.importKitFromCrkitFile(new Blob(), 'user', undefined, controller.signal), { name: 'AbortError' });
    await assert.rejects(originalFinalize({}, [], 'user', undefined, controller.signal), { name: 'AbortError' });
    assert.equal(writes, 0);
    console.log('PASS: cancelación de Drive y de archivo antes de activar o guardar un kit.');
  } finally {
    drive.finalizeImportedBaseKit = originalFinalize;
    drive.attemptSilentTokenRefresh = originalRefresh;
  }

  const { startWhisperRecording } = await load('services/whisperMic');
  let released = 0;
  let closed = 0;
  Object.defineProperty(globalThis.navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: async () => ({ getTracks: () => [{ stop: () => released++ }] }) },
  });
  globalThis.MediaRecorder = class {
    static isTypeSupported() { return true; }
  };
  globalThis.window = {
    AudioContext: class { constructor() { throw Error('fallo de inicialización'); } },
  };
  await assert.rejects(startWhisperRecording({}), /fallo de inicialización/);
  assert.equal(released, 1);
  globalThis.window.AudioContext = class {
    createMediaStreamSource() { throw Error('fallo al crear fuente'); }
    async close() { closed++; }
  };
  await assert.rejects(startWhisperRecording({}), /fallo al crear fuente/);
  assert.equal(released, 2);
  assert.equal(closed, 1);
  console.log('PASS: se suelta el micrófono en ambos errores y se cierra el único contexto creado.');
} finally {
  await server.close();
}
