import type { DocumentAsset, StudyKit, PodcastEpisode } from '../types';
import { isDisposableCacheKey } from '../utils/storageKeys';

/**
 * Servicio de persistencia de activos pesados en IndexedDB.
 * Permite almacenar imágenes y gráficos binarios fuera de LocalStorage,
 * evitando cuellos de botella de serialización JSON y bloqueos de cuota.
 */

const DB_NAME = 'TheaStorageDB';
const DB_VERSION = 2;
const ASSET_STORE = 'assets';
const SESSION_STORE = 'persistent_session';

let dbPromise: Promise<IDBDatabase | null> | null = null;
const MAX_ASSET_CACHE_SIZE = 5;
const assetMemoryCache = new Map<string, DocumentAsset>();

function putInAssetMemoryCache(id: string, asset: DocumentAsset): void {
  if (!id || !asset) return;
  if (assetMemoryCache.has(id)) {
    assetMemoryCache.delete(id);
  } else if (assetMemoryCache.size >= MAX_ASSET_CACHE_SIZE) {
    const oldestKey = assetMemoryCache.keys().next().value;
    if (oldestKey !== undefined) {
      assetMemoryCache.delete(oldestKey);
    }
  }
  assetMemoryCache.set(id, asset);
}

/**
 * Libera de forma inmediata todos los activos pesados cacheados en la memoria RAM.
 */
export function purgeAssetMemoryCache(): void {
  assetMemoryCache.clear();
}

/**
 * Limpia todas las cachés en memoria RAM de StorageService (activos, firmas y maestría).
 */
export function clearInMemoryStorageCaches(): void {
  assetMemoryCache.clear();
  persistedKitSignatureMap.clear();
  fcMasteryCache.clear();
}

/**
 * Elimina todos los activos binarios almacenados en IndexedDB (usado al cerrar sesión para aislar cuentas).
 */
export async function clearAllStoredAssets(): Promise<void> {
  assetMemoryCache.clear();
  const db = await getDatabase();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(ASSET_STORE, 'readwrite');
      tx.objectStore(ASSET_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

/**
 * Inicializa o recupera la conexión a la base de datos IndexedDB.
 */
function getDatabase(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !window.indexedDB) {
    return Promise.resolve(null);
  }

  if (dbPromise) return dbPromise;

  const pending = new Promise<IDBDatabase | null>(resolve => {
    let blockedTimer: ReturnType<typeof setTimeout> | undefined;
    let expired = false;
    try {
      const request = window.indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(ASSET_STORE)) db.createObjectStore(ASSET_STORE, { keyPath: 'id' });
        if (!db.objectStoreNames.contains(SESSION_STORE)) db.createObjectStore(SESSION_STORE, { keyPath: 'key' });
      };
      request.onsuccess = () => {
        clearTimeout(blockedTimer);
        const db = request.result;
        if (expired) {
          db.close();
          return;
        }
        const release = () => {
          if (dbPromise === pending) dbPromise = null;
        };
        db.onversionchange = () => {
          db.close();
          release();
        };
        db.onclose = release;
        resolve(db);
      };
      request.onblocked = () => {
        // Otra pestaña puede cerrar su conexión al recibir el cambio de versión.
        blockedTimer ??= setTimeout(() => {
          expired = true;
          resolve(null);
        }, 1500);
      };
      request.onerror = () => {
        clearTimeout(blockedTimer);
        console.warn('[StorageService] Error al inicializar IndexedDB:', request.error?.name);
        resolve(null);
      };
    } catch (error) {
      console.warn('[StorageService] Fallo al abrir IndexedDB:', (error as Error)?.name);
      resolve(null);
    }
  });

  dbPromise = pending;
  void pending.then(db => {
    if (!db && dbPromise === pending) dbPromise = null;
  });
  return pending;
}

/**
 * Solicita al navegador que garantice almacenamiento persistente inmutable.
 */
export async function requestPersistentStorage(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.storage && navigator.storage.persist) {
    try {
      const isPersisted = await navigator.storage.persist();
      return isPersisted;
    } catch (e) {
      console.warn('[StorageService] Error solicitando persistencia de almacenamiento:', e);
      return false;
    }
  }
  return false;
}

/**
 * Guarda un elemento de sesión en IndexedDB para recuperación permanente.
 */
export async function saveSessionItem(key: string, value: any): Promise<void> {
  const db = await getDatabase();
  if (!db) throw new DOMException('No se pudo abrir IndexedDB para guardar el registro.', 'InvalidStateError');

  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(SESSION_STORE, 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error || new Error('Fallo al escribir en IndexedDB.'));
    tx.objectStore(SESSION_STORE).put({ key, value, updatedAt: Date.now() });
  });
}

/**
 * Recupera un elemento de sesión desde IndexedDB.
 */
export async function getSessionItem<T = any>(key: string): Promise<T | null> {
  const db = await getDatabase();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(SESSION_STORE, 'readonly');
      const store = tx.objectStore(SESSION_STORE);
      const req = store.get(key);
      req.onsuccess = () => {
        if (req.result && req.result.value !== undefined) {
          resolve(req.result.value as T);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Recupera todos los elementos de sesión almacenados en IndexedDB para restauración integral.
 */
export async function getAllSessionItems(): Promise<{ key: string; value: any }[]> {
  const db = await getDatabase();
  if (!db) return [];

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(SESSION_STORE, 'readonly');
      const store = tx.objectStore(SESSION_STORE);
      const req = store.getAll();
      req.onsuccess = () => {
        resolve((req.result as { key: string; value: any }[]) || []);
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

/**
 * Recupera todos los registros de sesión cuyo identificador comienza por un prefijo dado,
 * usando IDBKeyRange y cursor directo para evitar clonar toda la base (ej. kits completos de megabytes).
 */
export async function getSessionItemsByPrefix<T = any>(prefix: string): Promise<Record<string, T>> {
  const result: Record<string, T> = {};
  if (!prefix) return result;
  const db = await getDatabase();
  if (!db) return result;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(SESSION_STORE, 'readonly');
      const store = tx.objectStore(SESSION_STORE);
      const range = IDBKeyRange.bound(prefix, `${prefix}\uffff`);
      const req = store.openCursor(range);
      req.onsuccess = (event) => {
        const cursor = (event.target as IDBRequest<IDBCursorWithValue | null>).result;
        if (cursor) {
          const item = cursor.value as { key: string; value: any } | undefined;
          if (item && typeof item.key === 'string' && item.key.startsWith(prefix) && item.value !== undefined) {
            const suffix = item.key.substring(prefix.length);
            if (suffix) {
              result[suffix] = item.value as T;
            }
          }
          cursor.continue();
        } else {
          resolve(result);
        }
      };
      req.onerror = () => resolve(result);
    } catch (e) {
      console.warn('[StorageService] Error al consultar sesiones por prefijo en IndexedDB:', e);
      resolve(result);
    }
  });
}

/**
 * Elimina un elemento de sesión de IndexedDB al cerrar sesión explícitamente.
 */
export async function removeSessionItem(key: string): Promise<void> {
  const db = await getDatabase();
  if (!db) return;

  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(SESSION_STORE, 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error || new Error('Fallo al eliminar un registro de IndexedDB.'));
    tx.objectStore(SESSION_STORE).delete(key);
  });
}

/**
 * Guarda un lote de activos en IndexedDB sin retenerlos indiscriminadamente en la memoria RAM global.
 * Divide los guardados en transacciones seguras por lotes de 30 para evitar saturación de memoria.
 */
export async function saveAssetsToIndexedDB(assets: DocumentAsset[]): Promise<void> {
  if (!assets || assets.length === 0) return;

  const validAssets = assets.filter(a => a.id && a.dataUrl);
  if (validAssets.length === 0) return;
  const db = await getDatabase();
  if (!db) throw new DOMException('No se pudo abrir IndexedDB para guardar las imágenes.', 'InvalidStateError');

  const CHUNK_SIZE = 30;
  for (let i = 0; i < validAssets.length; i += CHUNK_SIZE) {
    const chunk = validAssets.slice(i, i + CHUNK_SIZE);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(ASSET_STORE, 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error || new Error('Se interrumpió el guardado de las imágenes.'));
      const store = tx.objectStore(ASSET_STORE);
      try {
        for (const asset of chunk) store.put(asset);
      } catch (error) {
        tx.abort();
        reject(error);
      }
    });
  }
}

/**
 * Extrae y persiste automáticamente todos los activos pesados de una colección de kits.
 */
export async function saveAssetsFromKits(kits: StudyKit[]): Promise<void> {
  const assetsToSave: DocumentAsset[] = [];

  for (let i = 0; i < kits.length; i++) {
    const kit = kits[i];
    if (kit.assets && kit.assets.length > 0) {
      for (let j = 0; j < kit.assets.length; j++) {
        const a = kit.assets[j];
        if (a.dataUrl) assetsToSave.push(a);
      }
    }
    if (kit.questions && kit.questions.length > 0) {
      for (let j = 0; j < kit.questions.length; j++) {
        const q = kit.questions[j];
        if (q.sourceAsset && q.sourceAsset.dataUrl) {
          assetsToSave.push(q.sourceAsset);
        }
      }
    }
    if (kit.flashcards && kit.flashcards.length > 0) {
      for (let j = 0; j < kit.flashcards.length; j++) {
        const f = kit.flashcards[j];
        if (f.sourceAsset && f.sourceAsset.dataUrl) {
          assetsToSave.push(f.sourceAsset);
        }
      }
    }
  }

  if (assetsToSave.length > 0) {
    await saveAssetsToIndexedDB(assetsToSave);
  }
}

/**
 * Recupera todos los activos almacenados en IndexedDB para sincronización en la nube.
 * No retiene los objetos binarios en la caché en RAM global para proteger la memoria.
 */
export async function getAllStoredAssets(): Promise<DocumentAsset[]> {
  const db = await getDatabase();
  if (!db) {
    return Array.from(assetMemoryCache.values());
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(ASSET_STORE, 'readonly');
      const store = tx.objectStore(ASSET_STORE);
      const req = store.getAll();

      req.onsuccess = () => {
        const assets = (req.result as DocumentAsset[]) || [];
        resolve(assets);
      };

      req.onerror = () => {
        resolve(Array.from(assetMemoryCache.values()));
      };
    } catch {
      resolve(Array.from(assetMemoryCache.values()));
    }
  });
}

/**
 * Recupera únicamente los identificadores (claves) de los activos almacenados en IndexedDB.
 * Es ultra rápido (O(1) memoria) y evita cargar los megabytes de imágenes base64 a la RAM.
 */
export async function getAllStoredAssetKeys(): Promise<string[]> {
  const db = await getDatabase();
  if (!db) {
    return Array.from(assetMemoryCache.keys());
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(ASSET_STORE, 'readonly');
      const store = tx.objectStore(ASSET_STORE);
      const req = store.getAllKeys();

      req.onsuccess = () => {
        const keys = ((req.result || []) as (string | number)[]).map(String);
        resolve(keys);
      };

      req.onerror = () => {
        resolve(Array.from(assetMemoryCache.keys()));
      };
    } catch {
      resolve(Array.from(assetMemoryCache.keys()));
    }
  });
}

/**
 * Recupera un activo por su identificador único utilizando un LRU cache ultraligero.
 * Pasar `{ skipCache: true }` evita contaminar o desalojar la caché LRU en procesos de fondo (clasificación/empaquetado).
 */
export async function getAssetById(id: string, options?: { skipCache?: boolean }): Promise<DocumentAsset | null> {
  if (assetMemoryCache.has(id)) {
    const item = assetMemoryCache.get(id)!;
    if (!options?.skipCache) {
      assetMemoryCache.delete(id);
      assetMemoryCache.set(id, item);
    }
    return item;
  }

  const db = await getDatabase();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(ASSET_STORE, 'readonly');
      const store = tx.objectStore(ASSET_STORE);
      const req = store.get(id);

      req.onsuccess = () => {
        const result = (req.result as DocumentAsset) || null;
        if (result && result.id && !options?.skipCache) {
          putInAssetMemoryCache(result.id, result);
        }
        resolve(result);
      };

      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Obtiene un mapa de activos a partir de un conjunto de IDs con gestión acotada de memoria LRU.
 */
export async function getAssetsMap(ids: string[]): Promise<Map<string, DocumentAsset>> {
  const result = new Map<string, DocumentAsset>();
  const missingIds: string[] = [];

  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    if (assetMemoryCache.has(id)) {
      const item = assetMemoryCache.get(id)!;
      assetMemoryCache.delete(id);
      assetMemoryCache.set(id, item);
      result.set(id, item);
    } else {
      missingIds.push(id);
    }
  }

  if (missingIds.length === 0) return result;

  const db = await getDatabase();
  if (!db) return result;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(ASSET_STORE, 'readonly');
      const store = tx.objectStore(ASSET_STORE);

      let pending = missingIds.length;
      for (let i = 0; i < missingIds.length; i++) {
        const id = missingIds[i];
        const req = store.get(id);
        req.onsuccess = () => {
          if (req.result) {
            const asset = req.result as DocumentAsset;
            putInAssetMemoryCache(id, asset);
            result.set(id, asset);
          }
          pending--;
          if (pending === 0) resolve(result);
        };
        req.onerror = () => {
          pending--;
          if (pending === 0) resolve(result);
        };
      }
    } catch {
      resolve(result);
    }
  });
}

export type DriveAssetDownloader = (assetIds: string[]) => Promise<Map<string, DocumentAsset>>;
let driveAssetDownloader: DriveAssetDownloader | null = null;

export function registerDriveAssetDownloader(downloader: DriveAssetDownloader): void {
  driveAssetDownloader = downloader;
}

/**
 * Hidrata un kit restaurando los dataUrls de los activos desde IndexedDB o descargándolos de Drive si faltan.
 */
export async function hydrateKitAssets(kit: StudyKit): Promise<StudyKit> {
  const assetIds: string[] = [];

  if (kit.assets && kit.assets.length > 0) {
    for (let i = 0; i < kit.assets.length; i++) {
      const a = kit.assets[i];
      if (!a.dataUrl && a.id) assetIds.push(a.id);
    }
  }

  if (kit.questions && kit.questions.length > 0) {
    for (let i = 0; i < kit.questions.length; i++) {
      const q = kit.questions[i];
      if (q.sourceAsset && !q.sourceAsset.dataUrl && q.sourceAsset.id) {
        assetIds.push(q.sourceAsset.id);
      }
    }
  }

  if (assetIds.length === 0) return kit;

  const assetsMap = await getAssetsMap(assetIds);

  // Si algunos activos no se encontraron en IndexedDB, descargarlos prioritariamente de Google Drive
  const stillMissing = assetIds.filter(id => !assetsMap.has(id) || !assetsMap.get(id)?.dataUrl);
  if (stillMissing.length > 0 && driveAssetDownloader) {
    try {
      const driveMap = await driveAssetDownloader(stillMissing);
      if (driveMap && driveMap.size > 0) {
        driveMap.forEach((asset, id) => {
          if (asset && asset.dataUrl) {
            assetsMap.set(id, asset);
            putInAssetMemoryCache(id, asset);
          }
        });
      }
    } catch (err) {
      console.warn('[StorageService] Error descargando activos prioritarios desde Drive:', err);
    }
  }

  const hydratedAssets = kit.assets?.map((a) => {
    if (!a.dataUrl && assetsMap.has(a.id)) {
      return { ...a, dataUrl: assetsMap.get(a.id)!.dataUrl };
    }
    return a;
  });

  const hydratedQuestions = kit.questions?.map((q) => {
    if (q.sourceAsset && !q.sourceAsset.dataUrl && assetsMap.has(q.sourceAsset.id)) {
      return {
        ...q,
        sourceAsset: {
          ...q.sourceAsset,
          dataUrl: assetsMap.get(q.sourceAsset.id)!.dataUrl,
        },
      };
    }
    return q;
  });

  return {
    ...kit,
    assets: hydratedAssets,
    questions: hydratedQuestions,
  };
}

/**
 * Hidrata una colección completa de kits restaurando activos desde IndexedDB.
 */
export async function hydrateKitsAssets(kits: StudyKit[]): Promise<StudyKit[]> {
  const hydrated = await Promise.all(kits.map((k) => hydrateKitAssets(k)));
  return hydrated;
}

function stripLargeAssetDataUrl(asset: DocumentAsset, maxLen = 500): DocumentAsset {
  if (asset.dataUrl && asset.dataUrl.length > maxLen) {
    const { dataUrl: _, ...rest } = asset;
    return rest;
  }
  return asset;
}

function stripHeavyAssetsFromKit(
  kit: StudyKit,
  options?: { omitPodcast?: boolean; omitStudyGuide?: boolean; omitQuestions?: boolean }
): StudyKit {
  return {
    ...kit,
    _isIndexPlaceholder: Boolean(options?.omitQuestions || kit._isIndexPlaceholder),
    _isRamSlimmed: Boolean(options?.omitStudyGuide || options?.omitPodcast || kit._isRamSlimmed),
    // Eliminar sourceText y chunks pesados manteniendo íntegros los diálogos de podcast y metadatos
    sourceText: undefined,
    chunks: undefined,
    studyGuideMarkdown: options?.omitStudyGuide ? '' : kit.studyGuideMarkdown,
    previousStudyGuide: undefined,
    podcast: options?.omitPodcast
      ? null
      : (kit.podcast
          ? {
              id: kit.podcast.id,
              title: kit.podcast.title,
              duration: kit.podcast.duration,
              audio: kit.podcast.audio,
              hosts: kit.podcast.hosts,
              dialogue: Array.isArray(kit.podcast.dialogue) ? kit.podcast.dialogue : [],
              format: kit.podcast.format,
              durationMode: kit.podcast.durationMode,
              orientation: kit.podcast.orientation,
              updatedAt: kit.podcast.updatedAt,
            }
          : null),
    sourceMaterials: kit.sourceMaterials?.map(m => ({
      id: m.id,
      name: m.name,
      type: m.type,
      size: m.size,
      rawText: undefined,
    })),
    assets: kit.assets?.map((a) => stripLargeAssetDataUrl(a)),
    questions: options?.omitQuestions
      ? []
      : kit.questions?.map((q) => (
          q.sourceAsset
            ? { ...q, sourceAsset: stripLargeAssetDataUrl(q.sourceAsset) }
            : q
        )),
    flashcards: options?.omitQuestions
      ? []
      : kit.flashcards?.map((f) => (
          f.sourceAsset
            ? { ...f, sourceAsset: stripLargeAssetDataUrl(f.sourceAsset) }
            : f
        )),
    archivedFlashcards: options?.omitQuestions ? [] : kit.archivedFlashcards,
  };
}

/**
 * Elimina las cadenas pesadas de datos base64 para aligerar la persistencia sin recortar ningún diálogo de podcast.
 * Los metadatos de los activos y las conversaciones completas se conservan intactos.
 */
export function stripHeavyAssetsForLocalStorage(kits: StudyKit[]): StudyKit[] {
  return kits.map((kit) => stripHeavyAssetsFromKit(kit));
}

/**
 * Prepara los kits para sincronización con Google Drive manteniendo íntegros los chunks,
 * el sourceText y los materiales de origen (RAG total), excluyendo únicamente los dataUrl
 * pesados de las imágenes (que se almacenan y descargan desde la carpeta de Drive thea_assets).
 */
export function prepareKitsForDriveUpload(kits: StudyKit[]): StudyKit[] {
  return kits.map(kit => {
    const clean = stripInternalRamMeta(kit);
    return {
      ...clean,
      // Conservar chunks y sourceText para que RAG funcione fielmente en todos los dispositivos
      chunks: clean.chunks,
      sourceText: clean.sourceText,
      sourceMaterials: clean.sourceMaterials?.map(m => ({
        ...m,
        rawText: m.rawText,
      })),
      assets: clean.assets?.map(a => stripLargeAssetDataUrl(a)),
      questions: clean.questions?.map(q => (
        q.sourceAsset ? { ...q, sourceAsset: stripLargeAssetDataUrl(q.sourceAsset) } : q
      )),
      flashcards: clean.flashcards?.map(f => (
        f.sourceAsset ? { ...f, sourceAsset: stripLargeAssetDataUrl(f.sourceAsset) } : f
      )),
    };
  });
}

/**
 * Construye el respaldo de kits para LocalStorage dentro del presupuesto de cuota (~350KB)
 * serializando cada kit una sola vez para evitar picos de CPU/RAM en bibliotecas grandes.
 */
export function buildLocalStorageKitsSnapshot(
  kits: StudyKit[],
  activeKitId?: string | null,
  maxBytes = 350000
): { serialized: string } | null {
  const working = stripHeavyAssetsForLocalStorage(kits);
  const serializedItems = working.map((k) => JSON.stringify(k));
  // 2 bytes para '[' y ']' + (n - 1) comas
  let estimatedTotal = 2 + Math.max(0, serializedItems.length - 1);
  for (let i = 0; i < serializedItems.length; i++) {
    estimatedTotal += serializedItems[i].length;
  }
  if (estimatedTotal < maxBytes) {
    return { serialized: `[${serializedItems.join(',')}]` };
  }

  // Ordenar índices no activos del más antiguo al más reciente para compactar primero los menos usados
  const lowPriorityIndices = working
    .map((k, idx) => ({ idx, id: k.id, updatedAt: k.updatedAt || 0 }))
    .filter((item) => item.id !== activeKitId && !(activeKitId == null && item.idx === 0))
    .sort((a, b) => a.updatedAt - b.updatedAt)
    .map((item) => item.idx);

  const replaceWithCompacted = (
    idx: number,
    options: { omitPodcast?: boolean; omitStudyGuide?: boolean; omitQuestions?: boolean }
  ) => {
    const compacted = {
      ...stripHeavyAssetsFromKit(working[idx], options),
      _isRamSlimmed: true,
    };
    const nextStr = JSON.stringify(compacted);
    estimatedTotal += nextStr.length - serializedItems[idx].length;
    serializedItems[idx] = nextStr;
    working[idx] = compacted;
  };

  // Paso 1: Omitir temporalmente en LocalStorage (nunca en IndexedDB ni Drive) guías y podcasts de kits antiguos
  for (const idx of lowPriorityIndices) {
    if (estimatedTotal < maxBytes) break;
    replaceWithCompacted(idx, { omitPodcast: true, omitStudyGuide: true });
  }

  // Paso 2: Si aún supera el presupuesto, omitir bancos de preguntas de los kits antiguos en el espejo de LocalStorage
  for (const idx of lowPriorityIndices) {
    if (estimatedTotal < maxBytes) break;
    replaceWithCompacted(idx, { omitPodcast: true, omitStudyGuide: true, omitQuestions: true });
  }

  if (estimatedTotal < maxBytes) {
    return { serialized: `[${serializedItems.join(',')}]` };
  }

  return null;
}

function countWordsFastStorage(text: string): number {
  if (!text) return 0;
  let count = 0;
  let inWord = false;
  const len = text.length;
  for (let i = 0; i < len; i++) {
    const code = text.charCodeAt(i);
    if (code <= 32) {
      if (inWord) {
        count++;
        inWord = false;
      }
    } else {
      inWord = true;
    }
  }
  if (inWord) count++;
  return count;
}

/**
 * Elimina las banderas internas de aligeramiento en RAM antes de persistir en IndexedDB o subir/exportar.
 */
export function stripInternalRamMeta(kit: StudyKit): StudyKit {
  if (!kit) return kit;
  const {
    _isRamSlimmed: _s,
    _chunksCount: _cc,
    _wordCount: _wc,
    _studyGuideLength: _gl,
    _podcastDialogueCount: _pc,
    _chunkHeadings: _ch,
    _isIndexPlaceholder: _ip,
    ...clean
  } = kit;
  return clean as StudyKit;
}

/**
 * Aligera un kit removiendo binarios base64 siempre y, si NO es el kit activo,
 * descargando también sourceText, chunks, sourceMaterials[].rawText, studyGuideMarkdown y podcast.dialogue
 * de la RAM de React (preservando contadores/headings ligeros y manteniendo el 100% íntegro en IndexedDB/Drive).
 */
export function stripAssetDataUrlsFromKit(kit: StudyKit, isActiveKit?: boolean | unknown): StudyKit {
  if (!kit) return kit;
  const isTargetActive = typeof isActiveKit === 'boolean' ? isActiveKit : false;

  const strippedAssets = kit.assets?.map((a) => {
    if (a.dataUrl) {
      const { dataUrl: _, ...rest } = a;
      return rest;
    }
    return a;
  });

  const strippedQuestions = kit.questions?.map((q) => {
    if (q.sourceAsset && q.sourceAsset.dataUrl) {
      const { dataUrl: _, ...restAsset } = q.sourceAsset;
      return {
        ...q,
        sourceAsset: restAsset,
      };
    }
    return q;
  });

  const strippedFlashcards = kit.flashcards?.map((f) => {
    if (f.sourceAsset && f.sourceAsset.dataUrl) {
      const { dataUrl: _, ...restAsset } = f.sourceAsset;
      return {
        ...f,
        sourceAsset: restAsset,
      };
    }
    return f;
  });

  if (isTargetActive) {
    const hasMainTextOrChunks = Boolean(
      (kit.sourceText && kit.sourceText.length > 0) ||
      (Array.isArray(kit.chunks) && kit.chunks.length > 0)
    );
    return {
      ...kit,
      _isRamSlimmed: false,
      sourceMaterials: hasMainTextOrChunks && Array.isArray(kit.sourceMaterials)
        ? kit.sourceMaterials.map((m) => (m && m.rawText ? { ...m, rawText: undefined } : m))
        : kit.sourceMaterials,
      assets: strippedAssets,
      questions: strippedQuestions,
      flashcards: strippedFlashcards,
    };
  }

  // Kit inactivo: conservar solo metadatos compactos en RAM
  const chunksCount = Array.isArray(kit.chunks) ? kit.chunks.length : (kit._chunksCount ?? 0);
  const wordCount = kit.sourceText && kit.sourceText.length > 0
    ? countWordsFastStorage(kit.sourceText)
    : (Array.isArray(kit.chunks) && kit.chunks.length > 0
        ? kit.chunks.reduce((acc, c) => acc + (c.tokenCount || countWordsFastStorage(c.text)), 0)
        : (typeof kit._wordCount === 'number'
            ? kit._wordCount
            : countWordsFastStorage(kit.description || '')));
  const studyGuideLength = (kit.studyGuideMarkdown && kit.studyGuideMarkdown.length > 0)
    ? kit.studyGuideMarkdown.length
    : (kit._studyGuideLength ?? 0);
  const podcastDialogueCount = (kit.podcast?.dialogue && kit.podcast.dialogue.length > 0)
    ? kit.podcast.dialogue.length
    : (kit._podcastDialogueCount ?? 0);
  const chunkHeadings = Array.isArray(kit.chunks)
    ? Array.from(new Set(kit.chunks.map((c) => c.heading?.trim()).filter((h): h is string => Boolean(h))))
    : (kit._chunkHeadings ?? []);

  return {
    ...kit,
    _isRamSlimmed: true,
    _chunksCount: chunksCount,
    _wordCount: wordCount,
    _studyGuideLength: studyGuideLength,
    _podcastDialogueCount: podcastDialogueCount,
    _chunkHeadings: chunkHeadings,
    sourceText: undefined,
    chunks: undefined,
    sourceMaterials: Array.isArray(kit.sourceMaterials)
      ? kit.sourceMaterials.map(({ rawText: _r, ...m }) => m)
      : kit.sourceMaterials,
    studyGuideMarkdown: '',
    previousStudyGuide: undefined,
    podcast: kit.podcast ? { ...kit.podcast, dialogue: [] } : null,
    assets: strippedAssets,
    questions: strippedQuestions,
    flashcards: strippedFlashcards,
  };
}

/**
 * Valida si un objeto StudyKit es válido y no está corrupto.
 */
export function isCorruptedKit(k: unknown): boolean {
  if (!k || typeof k !== 'object') return true;
  const kit = k as Partial<StudyKit>;
  if (!kit.id || typeof kit.id !== 'string') return true;
  if (!kit.title || typeof kit.title !== 'string') return true;
  if (!Array.isArray(kit.questions)) return true;
  if (kit.id.includes('digitallibrary.un.org') || kit.title.toLowerCase().includes('endstream')) {
    return true;
  }
  return false;
}

/**
 * Estructura liviana del índice de kits en LocalStorage para arranque instantáneo sin saturar cuota.
 */
export interface StudyKitIndexItem {
  id: string;
  title: string;
  description?: string;
  icon?: string;
  color?: string;
  updatedAt: number;
  category?: string;
  questionsCount: number;
  flashcardsCount?: number;
  pendingDriveSync?: boolean;
}

export const RETIRED_TEST_KIT_IDS: readonly string[] = ['bio-respiration', 'cs-algorithms', 'cs-algo'];
const DELETED_KITS_KEY = 'thea_deleted_kit_ids';
const DELETED_KITS_TOMBSTONES_KEY = 'thea_deleted_kit_tombstones';
const RETIRED_TOMBSTONE_TS = Number.MAX_SAFE_INTEGER;

/**
 * Lee el mapa de eliminaciones (tombstones) con marca temporal por kitId.
 */
export function getDeletedKitTombstones(): Record<string, number> {
  const map: Record<string, number> = {};
  try {
    if (typeof localStorage !== 'undefined') {
      const rawTomb = localStorage.getItem(DELETED_KITS_TOMBSTONES_KEY);
      if (rawTomb) {
        const parsed = JSON.parse(rawTomb);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          for (const [id, ts] of Object.entries(parsed)) {
            if (id && typeof ts === 'number' && Number.isFinite(ts) && ts > 0) {
              map[id] = Math.max(map[id] || 0, ts);
            }
          }
        }
      }
      const rawLegacy = localStorage.getItem(DELETED_KITS_KEY);
      if (rawLegacy) {
        const arr = JSON.parse(rawLegacy);
        if (Array.isArray(arr)) {
          for (const id of arr) {
            if (typeof id === 'string' && id && !map[id]) {
              map[id] = 1;
            }
          }
        }
      }
    }
  } catch {}
  for (const id of RETIRED_TEST_KIT_IDS) {
    map[id] = RETIRED_TOMBSTONE_TS;
  }
  return map;
}

function persistDeletedKitTombstones(map: Record<string, number>): void {
  const cleanMap: Record<string, number> = {};
  const ids: string[] = [];
  for (const [id, ts] of Object.entries(map)) {
    if (!id) continue;
    cleanMap[id] = ts;
    ids.push(id);
  }
  for (const id of RETIRED_TEST_KIT_IDS) {
    cleanMap[id] = RETIRED_TOMBSTONE_TS;
    if (!ids.includes(id)) ids.push(id);
  }
  try {
    if (typeof localStorage !== 'undefined') {
      safeLocalStorageSetItem(DELETED_KITS_TOMBSTONES_KEY, JSON.stringify(cleanMap));
      safeLocalStorageSetItem(DELETED_KITS_KEY, JSON.stringify(ids));
    }
    saveSessionItem(DELETED_KITS_TOMBSTONES_KEY, cleanMap).catch(() => {});
    saveSessionItem(DELETED_KITS_KEY, ids).catch(() => {});
  } catch (e) {
    console.warn('[StorageService] Error al persistir tombstones de kits eliminados:', e);
  }
}

/**
 * Restaura y combina los tombstones de kits eliminados desde IndexedDB + LocalStorage.
 */
export async function restoreDeletedKitTombstonesAsync(): Promise<Record<string, number>> {
  const local = getDeletedKitTombstones();
  try {
    const [idbTomb, idbIds] = await Promise.all([
      getSessionItem<Record<string, number>>(DELETED_KITS_TOMBSTONES_KEY),
      getSessionItem<string[]>(DELETED_KITS_KEY),
    ]);
    return mergeDeletedKitTombstones(idbTomb || null, idbIds || null, local);
  } catch {
    return local;
  }
}

/**
 * Fusiona tombstones remotos/locales quedándose con el timestamp de borrado más reciente.
 */
export function mergeDeletedKitTombstones(
  remoteTombstones?: Record<string, number> | null,
  remoteDeletedIds?: string[] | null,
  baseTombstones?: Record<string, number> | null
): Record<string, number> {
  const merged = { ...(baseTombstones || getDeletedKitTombstones()) };
  let changed = false;

  if (remoteTombstones && typeof remoteTombstones === 'object') {
    for (const [id, ts] of Object.entries(remoteTombstones)) {
      if (!id || typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) continue;
      if ((merged[id] || 0) < ts) {
        merged[id] = ts;
        changed = true;
      }
    }
  }
  if (Array.isArray(remoteDeletedIds)) {
    for (const id of remoteDeletedIds) {
      if (typeof id === 'string' && id && !merged[id]) {
        merged[id] = 1;
        changed = true;
      }
    }
  }
  for (const id of RETIRED_TEST_KIT_IDS) {
    merged[id] = RETIRED_TOMBSTONE_TS;
  }
  if (changed) {
    persistDeletedKitTombstones(merged);
  }
  return merged;
}

/**
 * Obtiene el conjunto de identificadores de kits eliminados explícitamente por el usuario
 * e incluye de forma fija los kits de prueba retirados.
 */
export function getDeletedKitIds(): Set<string> {
  try {
    const tombstones = getDeletedKitTombstones();
    const set = new Set<string>(Object.keys(tombstones));
    for (const id of RETIRED_TEST_KIT_IDS) {
      set.add(id);
    }
    return set;
  } catch {
    return new Set<string>(RETIRED_TEST_KIT_IDS);
  }
}

function deleteMasteryCacheForKit(kitId: string): void {
  if (!kitId) return;
  fcMasteryCache.delete(kitId);
  const suffix = `::${kitId}`;
  for (const key of Array.from(fcMasteryCache.keys())) {
    if (key.endsWith(suffix)) {
      fcMasteryCache.delete(key);
    }
  }
}

/**
 * Limpia los tombstones de kits eliminados en RAM, LocalStorage e IndexedDB al cerrar sesión
 * para evitar que borrados de la Cuenta A contaminen a la Cuenta B en el mismo navegador.
 */
export function clearDeletedKitTombstones(): void {
  const retiredOnly: Record<string, number> = {};
  const retiredIds: string[] = [];
  for (const id of RETIRED_TEST_KIT_IDS) {
    retiredOnly[id] = RETIRED_TOMBSTONE_TS;
    retiredIds.push(id);
  }
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(DELETED_KITS_TOMBSTONES_KEY);
      localStorage.removeItem(DELETED_KITS_KEY);
    }
  } catch {}
  removeSessionItem(DELETED_KITS_TOMBSTONES_KEY).catch(() => {});
  removeSessionItem(DELETED_KITS_KEY).catch(() => {});
  void retiredOnly;
  void retiredIds;
}

/**
 * Registra un identificador en la lista negra de kits eliminados para evitar resurrección en fusiones.
 * Garantiza vencer cualquier desfase de reloj tomando Math.max(Date.now(), minUpdatedAt + 1).
 */
export function recordDeletedKitId(id: string, minUpdatedAt?: number): void {
  if (!id) return;
  try {
    const tombstones = getDeletedKitTombstones();
    tombstones[id] = Math.max(Date.now(), (minUpdatedAt || 0) + 1);
    deleteMasteryCacheForKit(id);
    persistDeletedKitTombstones(tombstones);
  } catch (e) {
    console.warn('[StorageService] Error al registrar kit eliminado:', e);
  }
}

/**
 * Registra múltiples identificadores en la lista negra de kits eliminados.
 */
export function recordDeletedKitIds(ids: string[], minUpdatedAt?: number): void {
  if (!ids || ids.length === 0) return;
  try {
    const tombstones = getDeletedKitTombstones();
    const ts = Math.max(Date.now(), (minUpdatedAt || 0) + 1);
    for (const id of ids) {
      if (id) {
        tombstones[id] = Math.max(tombstones[id] || 0, ts);
        deleteMasteryCacheForKit(id);
      }
    }
    persistDeletedKitTombstones(tombstones);
  } catch (e) {
    console.warn('[StorageService] Error al registrar kits eliminados en lote:', e);
  }
}

export function unrecordDeletedKitId(id: string): void {
  if (!id) return;
  try {
    const tombstones = getDeletedKitTombstones();
    if (tombstones[id]) {
      delete tombstones[id];
      persistDeletedKitTombstones(tombstones);
    }
  } catch (e) {
    console.warn('[StorageService] Error al desregistrar kit eliminado:', e);
  }
}


const KIT_RECORD_SEPARATOR = '::kit::';
const persistedKitSignatureMap = new Map<string, string>();

function computeKitPersistenceSignature(kit: StudyKit): string {
  const fcMastery = Array.isArray(kit.flashcards)
    ? kit.flashcards.map((f) => `${f.id || f.term}:${f.mastery || 'to-learn'}`).join(',')
    : '';
  return [
    kit.updatedAt || 0,
    kit.title || '',
    kit.category || '',
    kit.icon || '',
    kit.color || '',
    kit.questions?.length || 0,
    kit.flashcards?.length || 0,
    kit.flashcardsClearedAt || 0,
    fcMastery,
    kit.archivedFlashcards?.length || 0,
    kit.studyGuideMarkdown?.length || kit._studyGuideLength || 0,
    kit.podcast?.id || '',
    kit.podcast?.audio?.sha256 || '',
    kit.podcast?.updatedAt || 0,
    kit.podcast?.dialogue?.length || kit._podcastDialogueCount || 0,
    kit.assets?.length || 0,
  ].join('|');
}

function getPerKitPrefix(key: string): string {
  return `${key}${KIT_RECORD_SEPARATOR}`;
}

// Serializar las operaciones de lectura/fusión/escritura de cada biblioteca.
const kitWriteQueues = new Map<string, Promise<void>>();

function queueKitWrite(key: string, write: () => Promise<void>): Promise<void> {
  const previous = kitWriteQueues.get(key) || Promise.resolve();
  const pending = previous.then(write, write);
  kitWriteQueues.set(key, pending);
  const done = () => {
    if (kitWriteQueues.get(key) === pending) kitWriteQueues.delete(key);
  };
  pending.then(done, done);
  return pending;
}

function readKitRecord<T>(db: IDBDatabase, key: string): Promise<T | null> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SESSION_STORE, 'readonly');
    const request = tx.objectStore(SESSION_STORE).get(key);
    request.onsuccess = () => resolve(request.result?.value ?? null);
    request.onerror = () => reject(request.error);
    tx.onabort = () => reject(tx.error || new Error('Lectura de biblioteca interrumpida.'));
  });
}

async function migrateLegacyKits(db: IDBDatabase, key: string): Promise<boolean> {
  const legacy = await readKitRecord<StudyKit[]>(db, key);
  if (!Array.isArray(legacy) || legacy.length === 0) return false;
  if (legacy.some(isCorruptedKit)) {
    throw new Error('Se conserva la biblioteca anterior porque hay registros incompletos.');
  }
  const prefix = getPerKitPrefix(key);
  const tombstones = getDeletedKitTombstones();
  const deleted = new Set(Object.keys(tombstones));
  const kits = mergeKitsByUpdatedAt([], legacy, deleted, tombstones);
  for (const kit of kits) {
    const existing = await readKitRecord<StudyKit>(db, prefix + kit.id);
    const merged = existing ? mergeKitsByUpdatedAt([existing], [kit], deleted, tombstones)[0] : kit;
    if (!merged) throw new Error('No se pudo migrar un kit de la biblioteca.');
    const full = stripInternalRamMeta(merged);
    await saveSessionItem(prefix + kit.id, full);
    const saved = await readKitRecord<StudyKit>(db, prefix + kit.id);
    if (!saved || saved.id !== kit.id || computeKitPersistenceSignature(saved) !== computeKitPersistenceSignature(full)) {
      throw new Error('No se pudo verificar un kit migrado.');
    }
    persistedKitSignatureMap.set(`${key}::${kit.id}`, computeKitPersistenceSignature(full));
  }
  // Todos los registros están confirmados. Cualquier fallo anterior deja intacto el original.
  await removeSessionItem(key);
  return true;
}

/**
 * Lee un único kit completo desde IndexedDB (por registro individual o fallback al formato monolítico previo).
 */
export async function getSingleKitFromIndexedDB(key: string, kitId: string): Promise<StudyKit | null> {
  if (!key || !kitId) return null;
  const perKitKey = `${getPerKitPrefix(key)}${kitId}`;
  const individual = await getSessionItem<StudyKit>(perKitKey);
  if (individual && !isCorruptedKit(individual)) {
    return individual;
  }

  // Fallback previo a migración desde registro monolítico
  const legacyList = await getSessionItem<StudyKit[]>(key);
  if (Array.isArray(legacyList)) {
    const match = legacyList.find((k) => k && k.id === kitId && !isCorruptedKit(k));
    if (match) return match;
  }

  const v2List = await getSessionItem<StudyKit[]>('thea_study_kits_v2');
  if (Array.isArray(v2List)) {
    const match = v2List.find((k) => k && k.id === kitId && !isCorruptedKit(k));
    if (match) return match;
  }

  return null;
}

/**
 * Carga todos los kits desde IndexedDB manteniendo en RAM únicamente el kit activo completo
 * y aligerando los inactivos dentro de cursor.onsuccess (evita que los 25 kits completos coexistan en RAM).
 * Migra transparentemente el formato monolítico heredado a registros por kit sin subir DB_VERSION.
 */
export async function getSlimmedKitsFromIndexedDB(
  key: string,
  activeKitId: string | null
): Promise<{ slimmed: StudyKit[]; migratedLegacy: boolean }> {
  const db = await getDatabase();
  if (!db) return { slimmed: [], migratedLegacy: false };

  const prefix = getPerKitPrefix(key);
  let migratedLegacy = false;
  await queueKitWrite(key, async () => {
    migratedLegacy = await migrateLegacyKits(db, key);
  });
  const perKitSlimmed: StudyKit[] = await new Promise((resolve, reject) => {
    const out: StudyKit[] = [];
    try {
      const tx = db.transaction(SESSION_STORE, 'readonly');
      const store = tx.objectStore(SESSION_STORE);
      const range = IDBKeyRange.bound(prefix, `${prefix}\uffff`);
      const req = store.openCursor(range);
      req.onsuccess = (event) => {
        const cursor = (event.target as IDBRequest<IDBCursorWithValue | null>).result;
        if (cursor) {
          const item = cursor.value as { key: string; value: StudyKit } | undefined;
          const kit = item?.value;
          if (kit && !isCorruptedKit(kit)) {
            persistedKitSignatureMap.set(`${key}::${kit.id}`, computeKitPersistenceSignature(kit));
            out.push(stripAssetDataUrlsFromKit(kit, Boolean(activeKitId && kit.id === activeKitId)));
          }
          cursor.continue();
        } else {
          resolve(out);
        }
      };
      req.onerror = () => reject(req.error);
      tx.onabort = () => reject(tx.error || new Error('Lectura de biblioteca interrumpida.'));
    } catch (err) {
      reject(err);
    }
  });

  return { slimmed: perKitSlimmed, migratedLegacy };
}

/**
 * Guarda kits en IndexedDB como registros individuales (`${key}::kit::${id}`) sin subir DB_VERSION.
 * Omite lecturas/escrituras para kits inactivos aligerados que no cambiaron desde el último guardado.
 */
export function saveKitsToIndexedDB(key: string, kits: StudyKit[]): Promise<void> {
  return queueKitWrite(key, async () => {
    const db = await getDatabase();
    if (!db) throw new DOMException('No se pudo abrir IndexedDB para guardar la biblioteca.', 'InvalidStateError');
    await migrateLegacyKits(db, key);
    const tombstones = getDeletedKitTombstones();
    const deleted = new Set(Object.keys(tombstones));
    const prefix = getPerKitPrefix(key);
    const active = new Set<string>();
    for (const kit of kits) {
      if (isCorruptedKit(kit) || isKitDeletedByTombstone(kit, deleted, tombstones)) continue;
      active.add(kit.id);
      const sigKey = `${key}::${kit.id}`;
      const signature = computeKitPersistenceSignature(kit);
      if (kit.updatedAt && persistedKitSignatureMap.get(sigKey) === signature) continue;

      const perKitKey = prefix + kit.id;
      const previous = await readKitRecord<StudyKit>(db, perKitKey);
      if (!previous && kit._isIndexPlaceholder) continue;
      const merged = previous ? mergeKitsByUpdatedAt([previous], [kit], deleted, tombstones)[0] : kit;
      if (!merged) continue;
      const full = stripInternalRamMeta(merged);
      await saveSessionItem(perKitKey, full);
      persistedKitSignatureMap.set(sigKey, computeKitPersistenceSignature(full));
    }

    // La ausencia de un kit en una lista parcial nunca equivale a un borrado explícito.
    for (const id of deleted) {
      const sigKey = `${key}::${id}`;
      if (active.has(id) || persistedKitSignatureMap.get(sigKey) === 'deleted') continue;
      const stored = await readKitRecord<StudyKit>(db, prefix + id);
      if (stored && !isKitDeletedByTombstone(stored, deleted, tombstones)) continue;
      if (stored) await removeSessionItem(prefix + id);
      persistedKitSignatureMap.set(sigKey, 'deleted');
    }
  });
}

/**
 * Recupera todos los kits completos desde IndexedDB (usado solo al subir/fusionar con Google Drive).
 */
export async function getKitsFromIndexedDB(key: string): Promise<StudyKit[] | null> {
  const db = await getDatabase();
  if (!db) return null;

  const prefix = getPerKitPrefix(key);
  await queueKitWrite(key, async () => {
    await migrateLegacyKits(db, key);
  });
  const perKitList: StudyKit[] = await new Promise((resolve, reject) => {
    const out: StudyKit[] = [];
    try {
      const tx = db.transaction(SESSION_STORE, 'readonly');
      const store = tx.objectStore(SESSION_STORE);
      const range = IDBKeyRange.bound(prefix, `${prefix}\uffff`);
      const req = store.openCursor(range);
      req.onsuccess = (event) => {
        const cursor = (event.target as IDBRequest<IDBCursorWithValue | null>).result;
        if (cursor) {
          const item = cursor.value as { key: string; value: StudyKit } | undefined;
          const kit = item?.value;
          if (kit && !isCorruptedKit(kit)) {
            out.push(kit);
          }
          cursor.continue();
        } else {
          resolve(out);
        }
      };
      req.onerror = () => reject(req.error);
      tx.onabort = () => reject(tx.error || new Error('Lectura de biblioteca interrumpida.'));
    } catch (err) {
      reject(err);
    }
  });

  return perKitList.length ? perKitList : null;
}

/**
 * Cache liviano en memoria para evitar escanear y deserializar LocalStorage
 * repetitivamente por cada tarjeta individual durante una fusión.
 */
const fcMasteryCache = new Map<
  string,
  { map: Record<string, 'to-learn' | 'known' | 'mastered'>; updatedAt: number; timestamp: number }
>();

/**
 * Invalida la caché en RAM de maestría de flashcards para un kit o para todos.
 */
export function invalidateFlashcardMasteryCache(kitId?: string): void {
  if (kitId) {
    fcMasteryCache.delete(kitId);
  } else {
    fcMasteryCache.clear();
  }
}

/**
 * Determina si un kit está eliminado según conjunto o tombstone temporal.
 */
export function isKitDeletedByTombstone(
  kit: Pick<StudyKit, 'id' | 'updatedAt'>,
  deletedIds?: Set<string>,
  tombstones?: Record<string, number>
): boolean {
  if (!kit?.id) return true;
  if (RETIRED_TEST_KIT_IDS.includes(kit.id)) return true;
  const tombMap = tombstones || getDeletedKitTombstones();
  const tombTs = tombMap[kit.id];
  if (typeof tombTs === 'number' && tombTs > 0) {
    if (tombTs === 1) return true;
    return tombTs >= (kit.updatedAt || 0);
  }
  return Boolean(deletedIds?.has(kit.id));
}

/**
 * Consulta la memoria persistente de flashcards junto con su marca temporal updatedAt
 * para respetar ediciones más recientes entre dispositivos sin sobrescribir cambios remotos.
 */
function getSavedFlashcardMasteryInfo(
  kitId: string,
  cardKey: string
): { mastery: 'to-learn' | 'known' | 'mastered'; updatedAt: number } | null {
  if (typeof localStorage === 'undefined' || !kitId || !cardKey) return null;
  try {
    const cleanKey = cardKey.trim();
    const lowerKey = cleanKey.toLowerCase();

    // 1. Determinar el usuario activo para aislar la lectura de maestría de flashcards por cuenta
    let activeUid = 'guest';
    try {
      const sessionRaw = localStorage.getItem('thea_auth_session');
      if (sessionRaw) {
        const trimmed = sessionRaw.trim();
        if (trimmed.startsWith('{')) {
          const parsedSession = JSON.parse(trimmed);
          if (parsedSession && typeof parsedSession.userId === 'string' && parsedSession.userId.trim()) {
            activeUid = parsedSession.userId.trim();
          }
        } else if (trimmed && trimmed !== 'null' && trimmed !== 'undefined') {
          activeUid = trimmed;
        }
      }
    } catch {}
    const scopedCacheKey = `${activeUid}::${kitId}`;

    // 2. Revisar si tenemos el mapa de este kit/usuario en caché reciente (< 2.5s)
    const cached = fcMasteryCache.get(scopedCacheKey);
    if (cached && (Date.now() - cached.timestamp < 2500)) {
      const m = cached.map;
      const hit = m[cardKey] || m[cleanKey] || m[lowerKey] || null;
      return hit ? { mastery: hit, updatedAt: cached.updatedAt } : null;
    }

    // 3. Leer únicamente la clave del usuario activo (jamás cruzar con otras cuentas `usr_g_*`)
    let foundMap: Record<string, any> | null = null;
    let foundUpdatedAt = 0;
    const candidateKeys = activeUid === 'guest'
      ? [`thea_fc_mem_guest_${kitId}`]
      : [`thea_fc_mem_${activeUid}_${kitId}`, `thea_fc_mem_guest_${kitId}`];
    for (const k of candidateKeys) {
      const raw = localStorage.getItem(k);
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object' && parsed.masteryMap) {
            const ts = typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0;
            if (!foundMap || ts > foundUpdatedAt) {
              foundMap = parsed.masteryMap;
              foundUpdatedAt = ts;
            }
          }
        } catch {}
      }
      if (foundMap && k !== `thea_fc_mem_guest_${kitId}`) break;
    }

    if (foundMap) {
      fcMasteryCache.set(scopedCacheKey, { map: foundMap, updatedAt: foundUpdatedAt, timestamp: Date.now() });
      const hit = foundMap[cardKey] || foundMap[cleanKey] || foundMap[lowerKey] || null;
      return hit ? { mastery: hit, updatedAt: foundUpdatedAt } : null;
    }
  } catch {}
  return null;
}

export function hasPodcastAudio(ep: PodcastEpisode): boolean {
  const audio = ep.audio;
  return !!audio && /^[a-f0-9]{64}$/.test(audio.sha256) &&
    !!ep.dialogue?.length && typeof audio.sofia === 'string' && typeof audio.mateo === 'string' &&
    Array.isArray(audio.seconds) && audio.seconds.length === ep.dialogue.length &&
    audio.seconds.every(n => Number.isFinite(n) && n > 0) &&
    Array.isArray(audio.sizes) && audio.sizes.length === ep.dialogue.length &&
    audio.sizes.every(n => Number.isSafeInteger(n) && n > 0) &&
    audio.bytes === audio.sizes.reduce((sum, n) => sum + n, 0);
}

function getPodcastTimestamp(pod: PodcastEpisode, fallbackTime: number): number {
  if (typeof pod.updatedAt === 'number' && Number.isFinite(pod.updatedAt) && pod.updatedAt > 0) {
    return pod.updatedAt;
  }
  const idMatch = typeof pod.id === 'string' ? pod.id.match(/^pod-ai-(\d{10,})$/) : null;
  if (idMatch) {
    const parsed = Number(idMatch[1]);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return fallbackTime;
}

/** Selecciona el episodio de podcast más completo para el mismo id, o el más reciente si fue regenerado. */
export function selectMergedPodcast(
  existPod: PodcastEpisode | null | undefined,
  incPod: PodcastEpisode | null | undefined,
  existTime: number,
  incTime: number
): PodcastEpisode | null {
  if (!incPod) return existPod || null;
  if (!existPod) return incPod || null;

  const sameEpisode = (existPod.id && incPod.id)
    ? existPod.id === incPod.id
    : (existPod.title || '').trim().toLowerCase() === (incPod.title || '').trim().toLowerCase();

  const existLen = Array.isArray(existPod.dialogue) ? existPod.dialogue.length : 0;
  const incLen = Array.isArray(incPod.dialogue) ? incPod.dialogue.length : 0;

  // Un resumen sin diálogo nunca puede aportar la identidad de otro episodio.
  if (!incLen && existLen) return existPod;
  if (!existLen && incLen) return incPod;
  if (sameEpisode && existLen !== incLen) {
    return existLen > incLen ? existPod : incPod;
  }

  if (sameEpisode && existLen) {
    const completeA = hasPodcastAudio(existPod);
    const completeB = hasPodcastAudio(incPod);
    if (completeA !== completeB) return completeA ? existPod : incPod;
    if (completeA && completeB && existPod.audio!.recordedAt !== incPod.audio!.recordedAt) {
      return existPod.audio!.recordedAt > incPod.audio!.recordedAt ? existPod : incPod;
    }
    // También proteger el último turno cuando se cortó el texto, sin perder una edición distinta.
    const prefix = (a: PodcastEpisode, b: PodcastEpisode) => a.dialogue.every((line, i) =>
      line.speaker === b.dialogue[i]?.speaker && b.dialogue[i]?.text?.startsWith(line.text));
    if (existPod.dialogue !== incPod.dialogue) {
      const shorterA = prefix(existPod, incPod);
      const shorterB = prefix(incPod, existPod);
      if (shorterA !== shorterB) return shorterA ? incPod : existPod;
    }
  }
  return getPodcastTimestamp(incPod, incTime) >= getPodcastTimestamp(existPod, existTime)
    ? incPod
    : existPod;
}

/**
 * Fusión acumulativa estricta por ID y marca temporal updatedAt (el más reciente gana).
 * Respeta la lista negra/tombstones de kits eliminados y PRESERVA SIEMPRE los dataUrls en IndexedDB.
 */
export function mergeKitsByUpdatedAt(
  listA: StudyKit[],
  listB: StudyKit[],
  deletedIds?: Set<string>,
  deletedTombstones?: Record<string, number>
): StudyKit[] {
  const tombMap = deletedTombstones || getDeletedKitTombstones();
  const delSet = deletedIds || new Set(Object.keys(tombMap));
  const map = new Map<string, StudyKit>();

  const addOrMerge = (kit: StudyKit) => {
    if (!kit || isCorruptedKit(kit)) return;
    if (isKitDeletedByTombstone(kit, delSet, tombMap)) return;

    let existing = map.get(kit.id);
    if (!existing) {
      map.set(kit.id, {
        ...kit,
        updatedAt: kit.updatedAt || 0,
      });
      return;
    }

    // Siempre combinar de la versión más antigua a la más reciente, sin depender del origen.
    if ((existing.updatedAt || 0) > (kit.updatedAt || 0)) {
      [existing, kit] = [kit, existing];
    }
    const existingTime = existing.updatedAt || 0;
    const incomingTime = kit.updatedAt || 0;

    const completeEdit = incomingTime > existingTime && !kit._isRamSlimmed && !kit._isIndexPlaceholder;
    const rawQuestions = kit.questions.length > 0 || completeEdit ? kit.questions : (existing.questions || []);

    const mergedQuestions = rawQuestions.map(q => {
      if (q.sourceAsset && q.sourceAsset.dataUrl) {
        const { dataUrl: _, ...rest } = q.sourceAsset;
        return { ...q, sourceAsset: rest };
      }
      return q;
    });

    const hasDeck = Array.isArray(kit.flashcards) && kit.flashcards.length > 0;
    const clearedDeck = !hasDeck && Boolean(kit.flashcardsClearedAt) && !kit._isIndexPlaceholder;
    const rawFlashcards = hasDeck || clearedDeck || (completeEdit && Array.isArray(kit.flashcards))
      ? kit.flashcards || []
      : existing.flashcards || [];

    const existingFlashcardsMap = new Map((existing.flashcards || []).map(f => [f.id || f.term, f]));
    const incomingFlashcardsMap = new Map((kit.flashcards || []).map(f => [f.id || f.term, f]));

    const newestKitTime = Math.max(existingTime, incomingTime);

    const mergedFlashcards = rawFlashcards.map(f => {
      const fromExist = existingFlashcardsMap.get(f.id || f.term);
      const fromIn = incomingFlashcardsMap.get(f.id || f.term);
      const cardKey = f.id || f.term;
      const dedicatedInfo = getSavedFlashcardMasteryInfo(kit.id, cardKey);
      const mastery = (dedicatedInfo && dedicatedInfo.updatedAt >= newestKitTime)
        ? dedicatedInfo.mastery
        : (incomingTime >= existingTime
          ? (fromIn?.mastery || f.mastery || fromExist?.mastery || dedicatedInfo?.mastery || 'to-learn')
          : (fromExist?.mastery || f.mastery || fromIn?.mastery || dedicatedInfo?.mastery || 'to-learn'));

      let sourceAsset = f.sourceAsset || fromExist?.sourceAsset;
      if (sourceAsset && sourceAsset.dataUrl) {
        const { dataUrl: _, ...rest } = sourceAsset;
        sourceAsset = rest;
      }
      return {
        ...fromExist,
        ...f,
        mastery,
        sourceAsset,
      };
    });

    const mergedArchived = Array.isArray(kit.archivedFlashcards) && (kit.archivedFlashcards.length || completeEdit)
      ? kit.archivedFlashcards
      : existing.archivedFlashcards || [];

    // En activos, los binarios pesados residen exclusivamente en IndexedDB.
    // En la memoria de React solo se mantienen los metadatos ligeros (id, nombre, pie de figura).
    // Respetar vaciado intencional cuando el kit entrante es estrictamente más reciente y declara explícitamente assets: [].
    const incomingExplicitlyClearedAssets = Array.isArray(kit.assets) && kit.assets.length === 0 && incomingTime > existingTime && !kit._isRamSlimmed;
    const candidateAssets = incomingExplicitlyClearedAssets
      ? []
      : (kit.assets && kit.assets.length > 0)
      ? ((existing.assets && existing.assets.length > kit.assets.length && existingTime > incomingTime) ? existing.assets : kit.assets)
      : (existing.assets || []);

    const existingAssetsMap = new Map((existing.assets || []).map(a => [a.id, a]));
    const incomingAssetsMap = new Map((kit.assets || []).map(a => [a.id, a]));

    const mergedAssets = candidateAssets.map(a => {
      const fromEx = existingAssetsMap.get(a.id);
      const fromIn = incomingAssetsMap.get(a.id);
      const { dataUrl: _ex, ...cleanEx } = fromEx || {};
      const { dataUrl: _in, ...cleanIn } = fromIn || {};
      const { dataUrl: _a, ...cleanA } = a;
      return {
        ...cleanEx,
        ...cleanIn,
        ...cleanA,
      };
    });

    const incomingExplicitlyClearedGuide = kit.studyGuideMarkdown === '' && incomingTime > existingTime && !kit._isRamSlimmed;
    const mergedGuide = incomingExplicitlyClearedGuide
      ? ''
      : (kit.studyGuideMarkdown && kit.studyGuideMarkdown.length > 0)
      ? ((incomingTime >= existingTime || !existing.studyGuideMarkdown) ? kit.studyGuideMarkdown : existing.studyGuideMarkdown)
      : (existing.studyGuideMarkdown || '');

    const incomingExplicitlyClearedPodcast = kit.podcast === null && incomingTime > existingTime && !kit._isRamSlimmed;
    const mergedPodcast: PodcastEpisode | null = incomingExplicitlyClearedPodcast
      ? null
      : selectMergedPodcast(existing.podcast, kit.podcast, existingTime, incomingTime);

    const existingSourceLen = existing.sourceText?.length || 0;
    const incomingSourceLen = kit.sourceText?.length || 0;
    const mergedSourceText = incomingSourceLen >= existingSourceLen
      ? (kit.sourceText ?? existing.sourceText)
      : existing.sourceText;

    const existingChunksLen = existing.chunks?.length || 0;
    const incomingChunksLen = kit.chunks?.length || 0;
    const mergedChunks = incomingChunksLen >= existingChunksLen
      ? (kit.chunks ?? existing.chunks)
      : existing.chunks;

    const mergedSourceMaterials = (kit.sourceMaterials && kit.sourceMaterials.length > 0)
      ? kit.sourceMaterials.map((m, idx) => {
          const exMat = existing.sourceMaterials?.find(em => em.id === m.id) || existing.sourceMaterials?.[idx];
          const exRawLen = exMat?.rawText?.length || 0;
          const inRawLen = m.rawText?.length || 0;
          return exRawLen > inRawLen ? { ...m, rawText: exMat?.rawText } : m;
        })
      : existing.sourceMaterials;

    const hasFullContent = Boolean(
      (mergedSourceText && mergedSourceText.length > 0) ||
      (mergedChunks && mergedChunks.length > 0) ||
      (mergedGuide && mergedGuide.length > 0) ||
      (mergedPodcast?.dialogue && mergedPodcast.dialogue.length > 0)
    );
    const mergedIsRamSlimmed = (existing._isRamSlimmed === false || kit._isRamSlimmed === false)
      ? false
      : (!hasFullContent && Boolean(existing._isRamSlimmed || kit._isRamSlimmed));

    const mergedMeta = {
      _isRamSlimmed: mergedIsRamSlimmed,
      _chunksCount: Math.max(mergedChunks?.length || 0, existing._chunksCount || 0, kit._chunksCount || 0) || undefined,
      _wordCount: Math.max(existing._wordCount || 0, kit._wordCount || 0) || undefined,
      _studyGuideLength: Math.max(mergedGuide.length, existing._studyGuideLength || 0, kit._studyGuideLength || 0) || undefined,
      _podcastDialogueCount: Math.max(mergedPodcast?.dialogue?.length || 0, existing._podcastDialogueCount || 0, kit._podcastDialogueCount || 0) || undefined,
      _chunkHeadings: (existing._chunkHeadings?.length || 0) >= (kit._chunkHeadings?.length || 0)
        ? existing._chunkHeadings
        : kit._chunkHeadings,
      _isIndexPlaceholder: Boolean(existing._isIndexPlaceholder && kit._isIndexPlaceholder),
    };

    map.set(kit.id, {
      ...existing,
      ...kit,
      ...mergedMeta,
      updatedAt: incomingTime,
      sourceText: mergedSourceText,
      chunks: mergedChunks,
      sourceMaterials: mergedSourceMaterials,
      questions: mergedQuestions,
      flashcards: mergedFlashcards,
      flashcardsClearedAt: mergedFlashcards.length ? undefined : kit.flashcardsClearedAt || existing.flashcardsClearedAt,
      archivedFlashcards: mergedArchived,
      assets: mergedAssets,
      studyGuideMarkdown: mergedGuide,
      previousStudyGuide: kit.previousStudyGuide ?? existing.previousStudyGuide,
      podcast: mergedPodcast,
    });
  };

  if (Array.isArray(listA)) {
    for (const k of listA) addOrMerge(k);
  }
  if (Array.isArray(listB)) {
    for (const k of listB) addOrMerge(k);
  }

  return Array.from(map.values());
}

/**
 * Guarda un elemento en LocalStorage de manera protegida contra QuotaExceededError.
 * Si LocalStorage se satura (5MB):
 * 1. Intenta purgar claves secundarias no críticas (cachés temporales, logs, etc.).
 * 2. Si es una sesión o un kit, poda historiales largos.
 * 3. Si aún así la cuota está llena, asegura la persistencia en IndexedDB sin fallar ni interrumpir al usuario.
 */
// Para copias e índices recuperables desde IndexedDB o que se puedan regenerar.
export function writeLocalStorageMirror(key: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined' && localStorage.getItem(key) !== value) {
      localStorage.setItem(key, value);
    }
  } catch {
    // Conservar la copia anterior. El guardado principal informa sus fallos.
  }
}

export function safeLocalStorageSetItem(key: string, value: string): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    if (localStorage.getItem(key) !== value) localStorage.setItem(key, value);
    return true;
  } catch (err) {
    const reason = err as {name?:string; code?:number; message?:string};
    const quota = reason.name === 'QuotaExceededError' || reason.code === 22 ||
      reason.code === 1014 || /quota/i.test(reason.message || '');
    if (quota) {
      // Sin confirmación de IndexedDB ningún registro de usuario es descartable.
      // El repositorio persiste el registro completo por separado.
      try {
        const cacheKeys: string[] = [];
        for (let i = 0; i < localStorage.length; i++) {
          const candidate = localStorage.key(i);
          if (candidate && candidate !== key && isDisposableCacheKey(candidate)) cacheKeys.push(candidate);
        }
        for (const candidate of cacheKeys) localStorage.removeItem(candidate);
        localStorage.setItem(key, value);
        return true;
      } catch { /* Informar del fallo del espejo sin reemplazar el registro completo. */ }
    }
    notifyQuotaExceeded(err);
    return false;
  }
}

/**
 * Garbage Collector de Activos Huérfanos:
 * Inspecciona el almacén de activos en IndexedDB y elimina cualquier imagen o gráfico
 * que pertenezca a kits que ya fueron eliminados, liberando espacio automáticamente.
 */
export async function cleanOrphanAssetsFromIndexedDB(activeKits: StudyKit[]): Promise<{ deletedCount: number }> {
  const db = await getDatabase();
  if (!db || !Array.isArray(activeKits)) return { deletedCount: 0 };
  // Jamás ejecutar GC si algún kit aún es solo un placeholder de índice sin activos hidratados
  if (activeKits.some((k) => k?._isIndexPlaceholder)) return { deletedCount: 0 };

  const validAssetIds = new Set<string>();

  for (const kit of activeKits) {
    if (kit.assets && Array.isArray(kit.assets)) {
      for (const a of kit.assets) {
        if (a && a.id) validAssetIds.add(a.id);
      }
    }
    if (kit.questions && Array.isArray(kit.questions)) {
      for (const q of kit.questions) {
        if (q?.sourceAsset?.id) validAssetIds.add(q.sourceAsset.id);
      }
    }
    if (kit.flashcards && Array.isArray(kit.flashcards)) {
      for (const f of kit.flashcards) {
        if (f?.sourceAsset?.id) validAssetIds.add(f.sourceAsset.id);
      }
    }
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(ASSET_STORE, 'readwrite');
      const store = tx.objectStore(ASSET_STORE);
      const req = store.getAllKeys();

      req.onsuccess = () => {
        const allKeys = (req.result as string[]) || [];
        let deletedCount = 0;

        for (const key of allKeys) {
          if (!validAssetIds.has(key)) {
            store.delete(key);
            deletedCount++;
            if (assetMemoryCache.has(key)) {
              assetMemoryCache.delete(key);
            }
          }
        }

        tx.oncomplete = () => {
          if (deletedCount > 0) {
            console.info(`[StorageService Garbage Collector] Se depuraron ${deletedCount} activos huérfanos de IndexedDB.`);
          }
          resolve({ deletedCount });
        };
        tx.onerror = () => resolve({ deletedCount: 0 });
      };

      req.onerror = () => resolve({ deletedCount: 0 });
    } catch (e) {
      console.warn('[StorageService] Error en Garbage Collector de activos:', e);
      resolve({ deletedCount: 0 });
    }
  });
}

/**
 * Consulta la estimación de uso y cuota global del navegador mediante la Storage API.
 */
export async function getStorageUsageEstimate(): Promise<{ usageMB: number; quotaMB: number; percentUsed: number }> {
  if (typeof navigator !== 'undefined' && navigator.storage && navigator.storage.estimate) {
    try {
      const estimate = await navigator.storage.estimate();
      const usageMB = Math.round(((estimate.usage || 0) / (1024 * 1024)) * 10) / 10;
      const quotaMB = Math.round(((estimate.quota || 0) / (1024 * 1024)) * 10) / 10;
      const percentUsed = quotaMB > 0 ? Math.round((usageMB / quotaMB) * 1000) / 10 : 0;
      return { usageMB, quotaMB, percentUsed };
    } catch {}
  }
  return { usageMB: 0, quotaMB: 0, percentUsed: 0 };
}

export type LocalSaveFailure = 'quota' | 'database' | 'write';

// Limitar avisos repetidos del mismo tipo sin ocultar fallos distintos.
const lastStorageWarning = new Map<LocalSaveFailure, number>();
export function notifyQuotaExceeded(err: unknown): void {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  const error = err as Error | undefined;
  const reason: LocalSaveFailure = error?.name === 'QuotaExceededError' ? 'quota'
    : error?.name === 'InvalidStateError' || error?.name === 'SecurityError' ? 'database' : 'write';
  const now = Date.now();
  if (now - (lastStorageWarning.get(reason) ?? -Infinity) < 15000) return;
  lastStorageWarning.set(reason, now);
  console.warn('[StorageService] No se pudo confirmar el guardado local.', reason, error?.name);
  window.dispatchEvent(new CustomEvent<LocalSaveFailure>('thea_storage_warning', { detail: reason }));
}
