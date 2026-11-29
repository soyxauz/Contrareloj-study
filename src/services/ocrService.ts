/**
 * Servicio de Reconocimiento Óptico de Caracteres (OCR) 100% local en navegador
 * basado en Tesseract.js (WebAssembly + IndexedDB cache), bilingüe Español + Inglés.
 * Se carga bajo demanda mediante importación dinámica para no afectar la carga inicial.
 */

export interface OcrProgressUpdate {
  phase: 'loading_engine' | 'recognizing' | 'completed';
  /** Porcentaje normalizado 0..100 del trabajo OCR actual */
  percent: number;
  message: string;
}

export interface RecognizeImageOcrOptions {
  /** Idiomas Tesseract (por defecto Español + Inglés simultáneo) */
  langs?: string[];
  fileName?: string;
  pageNumber?: number;
  totalPages?: number;
  signal?: AbortSignal;
  onProgress?: (update: OcrProgressUpdate) => void;
}

export interface OcrRecognitionResult {
  text: string;
  confidence: number;
}

type TesseractModule = typeof import('tesseract.js');
type TesseractWorker = import('tesseract.js').Worker;

let sharedWorker: TesseractWorker | null = null;
let sharedWorkerLangKey = '';
let sharedWorkerInitPromise: Promise<TesseractWorker> | null = null;
let workerQueue: Promise<unknown> = Promise.resolve();
let idleTerminateTimer: ReturnType<typeof setTimeout> | null = null;
let activeProgressCallback: ((update: OcrProgressUpdate) => void) | null = null;
let activeContextLabel = '';

const DEFAULT_OCR_LANGS = ['spa', 'eng'];
const WORKER_IDLE_TIMEOUT_MS = 45_000;

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException('Lectura OCR cancelada por el usuario.', 'AbortError');
  }
}

function scheduleWorkerIdleCleanup(): void {
  if (idleTerminateTimer) {
    clearTimeout(idleTerminateTimer);
  }
  idleTerminateTimer = setTimeout(() => {
    void terminateOcrWorker();
  }, WORKER_IDLE_TIMEOUT_MS);
}

export async function terminateOcrWorker(): Promise<void> {
  if (idleTerminateTimer) {
    clearTimeout(idleTerminateTimer);
    idleTerminateTimer = null;
  }
  const workerToClose = sharedWorker;
  sharedWorker = null;
  sharedWorkerLangKey = '';
  sharedWorkerInitPromise = null;
  if (workerToClose) {
    try {
      await workerToClose.terminate();
    } catch {
      // Ignorar errores al cerrar worker ya detenido
    }
  }
}

async function createConfiguredWorker(
  tess: TesseractModule,
  langs: string[],
  useLocalAssets: boolean
): Promise<TesseractWorker> {
  const { OEM, PSM } = tess;

  const logger = (m: { status?: string; progress?: number }) => {
    if (!activeProgressCallback) return;
    const rawPct = typeof m?.progress === 'number' && !isNaN(m.progress)
      ? Math.round(Math.max(0, Math.min(1, m.progress)) * 100)
      : 0;
    const status = String(m?.status || '').toLowerCase();

    if (status.includes('loading') || status.includes('initializing')) {
      activeProgressCallback({
        phase: 'loading_engine',
        percent: rawPct,
        message: status.includes('language')
          ? `Descargando modelo OCR (ES + EN)... ${rawPct}%`
          : `Inicializando motor OCR local... ${rawPct}%`,
      });
    } else if (status.includes('recognizing')) {
      activeProgressCallback({
        phase: 'recognizing',
        percent: rawPct,
        message: activeContextLabel
          ? `${activeContextLabel} · ${rawPct}%`
          : `Reconociendo texto OCR... ${rawPct}%`,
      });
    }
  };

  const options = useLocalAssets
    ? {
        workerPath: '/tesseract/worker.min.js',
        corePath: '/tesseract',
        cacheMethod: 'write',
        logger,
      }
    : {
        cacheMethod: 'write',
        logger,
      };

  const worker = await tess.createWorker(langs, OEM.LSTM_ONLY, options);
  try {
    await worker.setParameters({
      tessedit_pageseg_mode: PSM.AUTO,
      preserve_interword_spaces: '1',
    });
  } catch {
    // Usar configuración por defecto si algún parámetro opcional falla
  }
  return worker;
}

async function getOrCreateOcrWorker(langs: string[], signal?: AbortSignal): Promise<TesseractWorker> {
  throwIfAborted(signal);
  const langKey = langs.join('+');

  if (idleTerminateTimer) {
    clearTimeout(idleTerminateTimer);
    idleTerminateTimer = null;
  }

  if (sharedWorker && sharedWorkerLangKey === langKey) {
    return sharedWorker;
  }

  if (sharedWorker && sharedWorkerLangKey !== langKey) {
    await terminateOcrWorker();
  }

  if (sharedWorkerInitPromise) {
    return sharedWorkerInitPromise;
  }

  sharedWorkerInitPromise = (async () => {
    const tess = await import('tesseract.js');
    throwIfAborted(signal);

    let worker: TesseractWorker;
    try {
      worker = await createConfiguredWorker(tess, langs, true);
    } catch {
      // Fallback automático a CDN si los activos locales no están disponibles (p. ej. base path custom)
      throwIfAborted(signal);
      worker = await createConfiguredWorker(tess, langs, false);
    }

    sharedWorker = worker;
    sharedWorkerLangKey = langKey;
    return worker;
  })();

  try {
    return await sharedWorkerInitPromise;
  } catch (err) {
    sharedWorkerInitPromise = null;
    throw err;
  }
}

/**
 * Normaliza un SVG/DataURL/Blob/Canvas sobre un canvas con fondo blanco opaco y escala óptima
 * para mejorar significativamente la precisión OCR en diapositivas oscuras, PNG transparentes o fotos pequeñas.
 */
async function prepareOcrCanvas(
  source: string | Blob | HTMLCanvasElement
): Promise<{ canvas: HTMLCanvasElement; owned: boolean }> {
  if (typeof source !== 'string' && !(source instanceof Blob)) {
    return { canvas: source, owned: false };
  }

  const imgUrl =
    typeof source === 'string'
      ? source
      : URL.createObjectURL(source);
  const shouldRevoke = typeof source !== 'string';

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('No se pudo decodificar la imagen para OCR.'));
      el.src = imgUrl;
    });

    const srcW = Math.max(1, img.naturalWidth || img.width || 1);
    const srcH = Math.max(1, img.naturalHeight || img.height || 1);

    // Escalar capturas pequeñas hacia ~1600px y acotar imágenes 4K+ a 2400px para equilibrar nitidez y velocidad
    let scale = 1;
    if (srcW < 1000 && srcH < 1000) {
      scale = Math.min(2.2, 1400 / Math.max(srcW, srcH));
    } else if (Math.max(srcW, srcH) > 2400) {
      scale = 2400 / Math.max(srcW, srcH);
    }

    const targetW = Math.max(1, Math.round(srcW * scale));
    const targetH = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, targetW, targetH);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, targetW, targetH);
    }
    return { canvas, owned: true };
  } finally {
    if (shouldRevoke) {
      URL.revokeObjectURL(imgUrl);
    }
  }
}

/**
 * Limpia saltos rotos, múltiples espacios y basura típica de OCR manteniendo párrafos reales.
 */
export function cleanOcrOutputText(rawText: string): string {
  if (!rawText) return '';
  return rawText
    .replace(/\r\n/g, '\n')
    .replace(/([a-zA-ZáéíóúñÁÉÍÓÚÑ]{2,})-\s*\n\s*([a-zA-ZáéíóúñÁÉÍÓÚÑ]{2,})/g, '$1$2')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Reconoce texto de una imagen o página renderizada en Canvas usando Tesseract OCR local.
 * Serializa trabajos sobre un worker compartido para evitar saturar memoria en lotes multi-página.
 */
export async function recognizeImageWithOcr(
  source: string | Blob | HTMLCanvasElement,
  options: RecognizeImageOcrOptions = {}
): Promise<OcrRecognitionResult> {
  const {
    langs = DEFAULT_OCR_LANGS,
    fileName,
    pageNumber,
    totalPages,
    signal,
    onProgress,
  } = options;

  throwIfAborted(signal);

  const task = workerQueue.then(async () => {
    throwIfAborted(signal);

    activeProgressCallback = onProgress || null;
    if (pageNumber && totalPages) {
      activeContextLabel = `OCR pág. ${pageNumber}/${totalPages}${fileName ? ` (${fileName})` : ''}`;
    } else if (fileName) {
      activeContextLabel = `OCR en ${fileName}`;
    } else {
      activeContextLabel = 'Procesando lectura OCR';
    }

    const prepared = await prepareOcrCanvas(source);
    try {
      const worker = await getOrCreateOcrWorker(langs, signal);
      throwIfAborted(signal);

      const result = await worker.recognize(prepared.canvas);
      throwIfAborted(signal);

      const cleaned = cleanOcrOutputText(result?.data?.text || '');
      const confidence = typeof result?.data?.confidence === 'number' ? result.data.confidence : 0;

      onProgress?.({
        phase: 'completed',
        percent: 100,
        message: activeContextLabel ? `${activeContextLabel} · Completado` : 'OCR completado',
      });

      return { text: cleaned, confidence };
    } finally {
      activeProgressCallback = null;
      activeContextLabel = '';
      if (prepared.owned) {
        prepared.canvas.width = 0;
        prepared.canvas.height = 0;
      }
      scheduleWorkerIdleCleanup();
    }
  });

  // Evitar que un fallo previo bloquee futuros envíos en la cola
  workerQueue = task.catch(() => undefined);
  return task;
}
