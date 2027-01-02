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
  sparseText?: boolean;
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
const OCR_OPERATION_TIMEOUT_MS = 45_000;

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, timeoutMessage: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(timeoutMessage));
    }, timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

/**
 * Determina por luminancia media si una diapositiva o captura tiene fondo oscuro y texto claro.
 */
export function shouldInvertForDarkSlide(avgLuminance: number): boolean {
  return avgLuminance < 115;
}

/**
 * Normaliza contraste e invierte diapositivas con fondo oscuro a texto oscuro sobre fondo blanco
 * en un canvas nuevo (sin mutar el canvas original del llamador cuando realiza cambios).
 */
export function preprocessCanvasForOcr(canvas: HTMLCanvasElement): HTMLCanvasElement {
  const width = canvas?.width || 0;
  const height = canvas?.height || 0;
  if (width <= 0 || height <= 0) return canvas;

  const srcCtx = canvas.getContext('2d');
  if (!srcCtx) return canvas;

  let imgData: ImageData;
  try {
    imgData = srcCtx.getImageData(0, 0, width, height);
  } catch {
    return canvas;
  }

  const data = imgData.data;
  let lumSum = 0;
  let sampleCount = 0;
  let minLum = 255;
  let maxLum = 0;

  for (let i = 0; i < data.length; i += 32) {
    const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    lumSum += lum;
    sampleCount++;
    if (lum < minLum) minLum = lum;
    if (lum > maxLum) maxLum = lum;
  }

  if (sampleCount === 0) return canvas;
  const avgLum = lumSum / sampleCount;
  const isDarkSlide = shouldInvertForDarkSlide(avgLum);
  const lumRange = maxLum - minLum;
  const needsContrastStretch = !isDarkSlide && lumRange > 12 && (minLum > 35 || maxLum < 220);

  if (!isDarkSlide && !needsContrastStretch) {
    return canvas;
  }

  const outCanvas = document.createElement('canvas');
  outCanvas.width = width;
  outCanvas.height = height;
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) {
    outCanvas.width = 0;
    outCanvas.height = 0;
    return canvas;
  }

  const outData = outCtx.createImageData(width, height);
  const dst = outData.data;

  if (isDarkSlide) {
    for (let i = 0; i < data.length; i += 4) {
      const gray = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      const inverted = 255 - gray;
      const boosted = Math.max(0, Math.min(255, Math.round((inverted - 128) * 1.25 + 128)));
      dst[i] = boosted;
      dst[i + 1] = boosted;
      dst[i + 2] = boosted;
      dst[i + 3] = 255;
    }
  } else {
    const safeRange = Math.max(1, lumRange);
    for (let i = 0; i < data.length; i += 4) {
      const gray = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      const stretched = Math.max(0, Math.min(255, Math.round(((gray - minLum) / safeRange) * 255)));
      dst[i] = stretched;
      dst[i + 1] = stretched;
      dst[i + 2] = stretched;
      dst[i + 3] = 255;
    }
  }

  outCtx.putImageData(outData, 0, 0);
  return outCanvas;
}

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
  useLocalAssets: boolean,
  signal?: AbortSignal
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

  let rejectInitError!: (err: Error) => void;
  const workerErrorPromise = new Promise<never>((_resolve, reject) => {
    rejectInitError = reject;
  });

  const errorHandler = (errMsg: unknown) => {
    const msg = typeof errMsg === 'string'
      ? errMsg
      : errMsg instanceof Error
      ? errMsg.message
      : 'Error interno al cargar el motor OCR.';
    rejectInitError(new Error(msg));
  };

  const options = useLocalAssets
    ? {
        workerPath: '/tesseract/worker.min.js',
        corePath: '/tesseract',
        langPath: '/tesseract',
        workerBlobURL: false,
        cacheMethod: 'write',
        logger,
        errorHandler,
      }
    : {
        cacheMethod: 'write',
        logger,
        errorHandler,
      };

  const workerPromise = tess.createWorker(langs, OEM.LSTM_ONLY, options);
  const onAbort = () => {
    workerPromise.then((lateWorker) => lateWorker?.terminate?.()).catch(() => {});
  };
  signal?.addEventListener('abort', onAbort, { once: true });
  let worker: TesseractWorker;
  try {
    worker = await withTimeout(
      Promise.race([workerPromise, workerErrorPromise]),
      OCR_OPERATION_TIMEOUT_MS,
      'Tiempo de espera agotado al inicializar el motor OCR.'
    );
    throwIfAborted(signal);
  } catch (err) {
    workerPromise.then((lateWorker) => lateWorker?.terminate?.()).catch(() => {});
    throw err;
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }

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

    let worker: TesseractWorker | null = null;
    let lastError: unknown = null;

    const attempts: Array<{ attemptLangs: string[]; local: boolean }> = [
      { attemptLangs: langs, local: true },
      ...(langs.length > 1 ? [{ attemptLangs: [langs[0]], local: true }] : []),
      { attemptLangs: langs, local: false },
      ...(langs.length > 1 ? [{ attemptLangs: [langs[0]], local: false }] : []),
    ];

    for (const attempt of attempts) {
      throwIfAborted(signal);
      try {
        worker = await createConfiguredWorker(tess, attempt.attemptLangs, attempt.local, signal);
        break;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          throw err;
        }
        lastError = err;
      }
    }

    if (!worker) {
      throw lastError instanceof Error ? lastError : new Error('No se pudo inicializar el motor OCR.');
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
    const processedCanvas = preprocessCanvasForOcr(prepared.canvas);
    try {
      const worker = await getOrCreateOcrWorker(langs, signal);
      throwIfAborted(signal);

      let result;
      let onRecognizeAbort: (() => void) | null = null;
      try {
        // Tesseract guarda y restaura los parámetros por llamada. El modo
        // disperso no debe afectar a la página siguiente del mismo worker.
        const params = options.sparseText ? { rotateAuto: false, tessedit_pageseg_mode: '11' } : {};
        const recognizePromise = worker.recognize(processedCanvas, params);
        const raced = signal
          ? Promise.race([
              recognizePromise,
              new Promise<never>((_, reject) => {
                if (signal.aborted) {
                  reject(new DOMException('Operación cancelada por el usuario', 'AbortError'));
                  return;
                }
                onRecognizeAbort = () => {
                  terminateOcrWorker().catch(() => {});
                  reject(new DOMException('Operación cancelada por el usuario', 'AbortError'));
                };
                signal.addEventListener('abort', onRecognizeAbort, { once: true });
              }),
            ])
          : recognizePromise;
        result = await withTimeout(
          raced,
          OCR_OPERATION_TIMEOUT_MS,
          `Tiempo de espera agotado en reconocimiento OCR${fileName ? ` (${fileName})` : ''}.`
        );
      } catch (recErr) {
        await terminateOcrWorker();
        throw recErr;
      } finally {
        if (onRecognizeAbort && signal) {
          signal.removeEventListener('abort', onRecognizeAbort);
        }
      }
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
      if (processedCanvas !== prepared.canvas) {
        processedCanvas.width = 0;
        processedCanvas.height = 0;
      }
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
