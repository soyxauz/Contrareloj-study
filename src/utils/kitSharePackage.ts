import type { DocumentAsset, DocumentChunk, Flashcard, StudyKit } from '../types';
import { safeImageSrc, sanitizeImportedKit, stripPrototypePollution } from './urlSafety';

export const SHARED_KIT_SCHEMA_VERSION = 3;
export const MAX_ASSET_ZIP_PART_BYTES = 3_000_000; // 3.0 MB por parte ZIP (< límite de 4 MB en Vercel)
export const PENDING_SHARE_STORAGE_KEY = 'contrareloj_pending_share_v1';

export interface SharedKitManifestV3 {
  version: 3;
  kit: StudyKit;
  sharedAt: number;
  ownerName: string;
  baseOnly: true;
  assetCount: number;
  assetPackFileIds?: string[];
  assetPackPartCount?: number;
  embeddedPartNames?: string[];
  totalAssetBytes?: number;
}

export interface AssetZipIndexEntry {
  id: string;
  fileName: string;
  mime: string;
  type: 'image' | 'table';
  width?: number;
  height?: number;
  caption?: string;
  pageOrSlide?: number;
  contextNearby?: string;
}

export interface AssetZipIndex {
  version: 3;
  partIndex: number;
  partCount: number;
  assets: AssetZipIndexEntry[];
}

export interface SharePackageStats {
  manifestBytes: number;
  assetCount: number;
  assetZipParts: number;
  totalAssetBytes: number;
  totalBytes: number;
}

export interface CompressedBinaryAsset {
  bytes: Uint8Array;
  mime: string;
  ext: string;
  width?: number;
  height?: number;
}

export interface PackedAssetsResult {
  parts: Uint8Array[];
  totalBytes: number;
  packedAssetCount: number;
  manifestAssetMeta: DocumentAsset[];
}

export interface ReconstructBaseKitOptions {
  forceBaseOnly?: boolean;
  now?: number;
}

export interface PendingShareIntent {
  fileId: string | null;
  payload: string | null;
  savedAt: number;
}

const MIME_TO_EXT: Record<string, string> = {
  'image/webp': 'webp',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'image/bmp': 'bmp',
  'image/svg+xml': 'svg',
};

const EXT_TO_MIME: Record<string, string> = {
  webp: 'image/webp',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  avif: 'image/avif',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
};

function sanitizeFileSlug(raw: string): string {
  const cleaned = String(raw || 'kit-contrareloj')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  return cleaned || 'kit-contrareloj';
}

function uint8ToBase64(bytes: Uint8Array): string {
  if (typeof btoa === 'function') {
    const CHUNK = 0x8000;
    let binary = '';
    for (let i = 0; i < bytes.length; i += CHUNK) {
      const slice = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
      binary += String.fromCharCode.apply(null, Array.from(slice));
    }
    return btoa(binary);
  }
  const nodeBuf = (globalThis as any).Buffer;
  if (nodeBuf) {
    return nodeBuf.from(bytes).toString('base64');
  }
  throw new Error('No hay codificador base64 disponible en este entorno.');
}

function base64ToUint8(b64: string): Uint8Array {
  const clean = b64.replace(/\s+/g, '');
  if (typeof atob === 'function') {
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }
  const nodeBuf = (globalThis as any).Buffer;
  if (nodeBuf) {
    return new Uint8Array(nodeBuf.from(clean, 'base64'));
  }
  throw new Error('No hay decodificador base64 disponible en este entorno.');
}

export function decodeDataUrlToBinary(dataUrl: string): CompressedBinaryAsset | null {
  if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
    return null;
  }
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return null;
  const header = dataUrl.slice(5, commaIdx); // ej: image/webp;base64 o image/svg+xml;charset=utf-8
  const payload = dataUrl.slice(commaIdx + 1);
  const parts = header.split(';');
  const mime = (parts[0] || 'image/png').trim().toLowerCase();
  const isBase64 = parts.some(p => p.trim().toLowerCase() === 'base64');
  const ext = MIME_TO_EXT[mime] || 'bin';

  try {
    let bytes: Uint8Array;
    if (isBase64) {
      bytes = base64ToUint8(payload);
    } else {
      const decoded = decodeURIComponent(payload);
      bytes = new TextEncoder().encode(decoded);
    }
    if (bytes.length === 0) return null;
    return { bytes, mime, ext };
  } catch {
    return null;
  }
}

export function getAdaptiveCompressionParams(assetCount: number): { maxDimension: number; quality: number } {
  if (assetCount >= 100) return { maxDimension: 720, quality: 0.56 };
  if (assetCount >= 40) return { maxDimension: 820, quality: 0.62 };
  return { maxDimension: 1000, quality: 0.74 };
}

/**
 * Convierte y comprime un DocumentAsset a bytes binarios (WebP/JPEG con fallback seguro en Node y passthrough para SVG).
 */
export async function compressAssetToBinaryBlob(
  asset: DocumentAsset,
  maxDimension = 1000,
  quality = 0.74
): Promise<CompressedBinaryAsset | null> {
  const rawUrl = asset?.dataUrl;
  if (!rawUrl || typeof rawUrl !== 'string') return null;

  const safeUrl = safeImageSrc(rawUrl);
  if (!safeUrl || !safeUrl.startsWith('data:image/')) return null;

  const original = decodeDataUrlToBinary(safeUrl);
  if (!original) return null;

  // SVG vectorial: conservar intacto (ya es ligero y nítido)
  if (original.mime === 'image/svg+xml') {
    return {
      ...original,
      width: asset.width,
      height: asset.height,
    };
  }

  // Fallback seguro en entornos sin DOM/Canvas (Node tests, SSR)
  if (typeof window === 'undefined' || typeof document === 'undefined' || typeof Image === 'undefined') {
    return {
      ...original,
      width: asset.width,
      height: asset.height,
    };
  }

  return new Promise<CompressedBinaryAsset | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';

    img.onload = () => {
      try {
        const origW = img.naturalWidth || img.width;
        const origH = img.naturalHeight || img.height;
        if (origW <= 0 || origH <= 0) {
          resolve({ ...original, width: asset.width, height: asset.height });
          return;
        }

        const scale = Math.min(maxDimension / origW, maxDimension / origH, 1);
        const targetW = Math.max(1, Math.round(origW * scale));
        const targetH = Math.max(1, Math.round(origH * scale));

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve({ ...original, width: origW, height: origH });
          return;
        }

        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, targetW, targetH);

        const releaseBitmap = () => {
          img.onload = null;
          img.onerror = null;
          img.src = '';
          canvas.width = 0;
          canvas.height = 0;
        };

        const toBinary = (mime: string, q: number): Promise<CompressedBinaryAsset | null> =>
          new Promise((res) => {
            // Para JPEG, pintar fondo blanco detrás de PNG con transparencia para evitar fondos negros
            let targetCanvas = canvas;
            if (mime === 'image/jpeg') {
              const jpegCanvas = document.createElement('canvas');
              jpegCanvas.width = targetW;
              jpegCanvas.height = targetH;
              const jctx = jpegCanvas.getContext('2d');
              if (jctx) {
                jctx.fillStyle = '#ffffff';
                jctx.fillRect(0, 0, targetW, targetH);
                jctx.drawImage(canvas, 0, 0);
                targetCanvas = jpegCanvas;
              }
            }
            if (typeof targetCanvas.toBlob === 'function') {
              targetCanvas.toBlob(
                async (blob) => {
                  if (targetCanvas !== canvas) {
                    targetCanvas.width = 0;
                    targetCanvas.height = 0;
                  }
                  if (!blob || blob.size === 0) {
                    res(null);
                    return;
                  }
                  const buf = new Uint8Array(await blob.arrayBuffer());
                  const actualMime = (blob.type || mime).toLowerCase();
                  res({
                    bytes: buf,
                    mime: actualMime,
                    ext: MIME_TO_EXT[actualMime] || 'bin',
                    width: targetW,
                    height: targetH,
                  });
                },
                mime,
                q
              );
            } else {
              try {
                const candidate = decodeDataUrlToBinary(targetCanvas.toDataURL(mime, q));
                if (targetCanvas !== canvas) {
                  targetCanvas.width = 0;
                  targetCanvas.height = 0;
                }
                res(candidate ? { ...candidate, width: targetW, height: targetH } : null);
              } catch {
                if (targetCanvas !== canvas) {
                  targetCanvas.width = 0;
                  targetCanvas.height = 0;
                }
                res(null);
              }
            }
          });

        (async () => {
          try {
            let best: CompressedBinaryAsset = { ...original, width: origW, height: origH };
            const webp = await toBinary('image/webp', quality);
            if (webp && webp.mime === 'image/webp' && webp.bytes.length < best.bytes.length) {
              best = webp;
            }
            if (best.bytes.length >= original.bytes.length * 0.96 || best.mime === 'image/png') {
              const jpeg = await toBinary('image/jpeg', quality);
              if (jpeg && jpeg.mime === 'image/jpeg' && jpeg.bytes.length < best.bytes.length) {
                best = jpeg;
              }
            }
            resolve(best);
          } finally {
            releaseBitmap();
          }
        })();
      } catch {
        img.onload = null;
        img.onerror = null;
        img.src = '';
        resolve({ ...original, width: asset.width, height: asset.height });
      }
    };

    img.onerror = () => {
      img.onload = null;
      img.onerror = null;
      img.src = '';
      resolve({ ...original, width: asset.width, height: asset.height });
    };
    img.src = safeUrl;
  });
}

function stripAssetMetadataOnly(asset: DocumentAsset): DocumentAsset {
  const { dataUrl: _removed, ...rest } = asset;
  return {
    ...rest,
    id: asset.id,
    type: asset.type === 'table' ? 'table' : 'image',
    caption: typeof asset.caption === 'string' ? asset.caption : '',
    contextNearby: typeof asset.contextNearby === 'string' ? asset.contextNearby : '',
  };
}

/**
 * Construye el payload base limpio de un StudyKit para compartir:
 * - Elimina preguntas previas, guía pre-redactada, podcast, flashcards archivadas y embeddings.
 * - Elimina dataUrl binarios (las imágenes viajan en partes ZIP binarias WebP/JPEG).
 * - Elimina sourceMaterials[].rawText y omite sourceText cuando chunks[] ya contiene el documento.
 * - Reinicia el dominio de todas las flashcards a 'to-learn'.
 */
export function buildCleanBaseKitPayload(
  kit: StudyKit,
  now: number = Date.now()
): { kit: StudyKit; assetIds: string[] } {
  const chunks: DocumentChunk[] = Array.isArray(kit.chunks)
    ? kit.chunks.map((c) => {
        const { embedding: _emb, ...restChunk } = c;
        return { ...restChunk };
      })
    : [];

  const sourceMaterials = Array.isArray(kit.sourceMaterials)
    ? kit.sourceMaterials.map((m) => {
        const { rawText: _raw, ...restMat } = m;
        return { ...restMat };
      })
    : undefined;

  const assetIds: string[] = [];
  const seenIds = new Set<string>();
  const assets: DocumentAsset[] = Array.isArray(kit.assets)
    ? kit.assets.map((a) => {
        if (a?.id && !seenIds.has(a.id)) {
          seenIds.add(a.id);
          assetIds.push(a.id);
        }
        return stripAssetMetadataOnly(a);
      })
    : [];

  const flashcards: Flashcard[] = Array.isArray(kit.flashcards)
    ? kit.flashcards.map((f) => {
        const cleanCard: Flashcard = {
          id: f.id,
          term: f.term,
          definition: f.definition,
          mastery: 'to-learn',
          ...(f.type ? { type: f.type } : {}),
          ...(f.sourceChunkText ? { sourceChunkText: f.sourceChunkText } : {}),
          ...(f.sourcePageOrSlide !== undefined ? { sourcePageOrSlide: f.sourcePageOrSlide } : {}),
          ...(f.sourceAsset ? { sourceAsset: stripAssetMetadataOnly(f.sourceAsset) } : {}),
        };
        if (cleanCard.sourceAsset?.id && !seenIds.has(cleanCard.sourceAsset.id)) {
          seenIds.add(cleanCard.sourceAsset.id);
          assetIds.push(cleanCard.sourceAsset.id);
        }
        return cleanCard;
      })
    : [];

  const hasChunksWithText = chunks.some((c) => typeof c.text === 'string' && c.text.trim().length > 0);

  const cleanKit: StudyKit = {
    id: kit.id,
    title: kit.title,
    category: kit.category || 'General',
    description: kit.description || '',
    icon: kit.icon || '📘',
    color: kit.color || 'violet',
    questions: [],
    flashcards,
    studyGuideMarkdown: '',
    podcast: null,
    chunks,
    assets,
    ...(hasChunksWithText ? {} : { sourceText: kit.sourceText || '' }),
    ...(sourceMaterials ? { sourceMaterials } : {}),
    ...(kit.sourceLanguage ? { sourceLanguage: kit.sourceLanguage } : {}),
    ...(kit.sectionTitles ? { sectionTitles: { ...kit.sectionTitles } } : {}),
    ...(kit.targetTopic ? { targetTopic: kit.targetTopic } : {}),
    updatedAt: now,
  };

  return { kit: cleanKit, assetIds };
}

/**
 * Empaqueta activos en una o varias partes ZIP binarias (STORE, sin recompresión redundante)
 * garantizando que cada parte sea <= maxPartBytes (3.0 MB por defecto).
 * Soporta carga bajo demanda (`resolveAssetDataUrl`) para evitar retener cientos de base64 simultáneamente en RAM.
 */
export async function packAssetsIntoZipParts(
  assets: DocumentAsset[],
  maxPartBytes: number = MAX_ASSET_ZIP_PART_BYTES,
  onProgress?: (completed: number, total: number) => void,
  resolveAssetDataUrl?: (assetId: string) => Promise<string | undefined>
): Promise<PackedAssetsResult> {
  const usable = (Array.isArray(assets) ? assets : []).filter((a) => a && typeof a.id === 'string' && a.id.trim());
  const manifestAssetMeta = usable.map(stripAssetMetadataOnly);

  const packCandidates = usable.filter(
    (a) => (typeof a.dataUrl === 'string' && a.dataUrl.startsWith('data:image/')) || Boolean(resolveAssetDataUrl)
  );
  if (packCandidates.length === 0) {
    return {
      parts: [],
      totalBytes: 0,
      packedAssetCount: 0,
      manifestAssetMeta,
    };
  }

  const { maxDimension, quality } = getAdaptiveCompressionParams(packCandidates.length);
  const compressedList: Array<{ asset: DocumentAsset; bin: CompressedBinaryAsset } | null> = new Array(packCandidates.length).fill(null);

  const CONCURRENCY = 4;
  let nextIdx = 0;
  let completed = 0;
  const hardSingleCap = Math.max(64_000, maxPartBytes - 16_384);

  const worker = async () => {
    while (nextIdx < packCandidates.length) {
      const i = nextIdx++;
      const asset = packCandidates[i];
      try {
        let dataUrl = typeof asset.dataUrl === 'string' && asset.dataUrl.startsWith('data:image/')
          ? asset.dataUrl
          : undefined;
        if (!dataUrl && resolveAssetDataUrl) {
          const loaded = await resolveAssetDataUrl(asset.id);
          if (loaded && loaded.startsWith('data:image/')) {
            dataUrl = loaded;
          }
        }
        if (dataUrl) {
          const tempAsset: DocumentAsset = dataUrl === asset.dataUrl ? asset : { ...asset, dataUrl };
          let bin = await compressAssetToBinaryBlob(tempAsset, maxDimension, quality);
          if (bin && bin.bytes.length > hardSingleCap && bin.mime !== 'image/svg+xml') {
            const smaller = await compressAssetToBinaryBlob(tempAsset, 640, 0.5);
            if (smaller && smaller.bytes.length < bin.bytes.length) {
              bin = smaller;
            }
          }
          if (bin && bin.bytes.length > 0 && bin.bytes.length <= hardSingleCap) {
            compressedList[i] = { asset: stripAssetMetadataOnly(asset), bin };
            const metaIdx = manifestAssetMeta.findIndex((m) => m.id === asset.id);
            if (metaIdx >= 0) {
              if (bin.width) manifestAssetMeta[metaIdx].width = bin.width;
              if (bin.height) manifestAssetMeta[metaIdx].height = bin.height;
            }
          }
        }
      } catch {
        // omitir activo corrupto sin abortar el paquete completo
      }
      completed++;
      onProgress?.(completed, packCandidates.length);
    }
  };

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, packCandidates.length) }, () => worker()));

  const validItems = compressedList.filter((item): item is { asset: DocumentAsset; bin: CompressedBinaryAsset } => Boolean(item));
  if (validItems.length === 0) {
    return {
      parts: [],
      totalBytes: 0,
      packedAssetCount: 0,
      manifestAssetMeta,
    };
  }

  // Agrupar en cubetas respetando maxPartBytes (margen 32 KB para headers ZIP + index.json)
  const zipEntryBudget = Math.max(128_000, maxPartBytes - 32_768);
  const buckets: Array<Array<{ asset: DocumentAsset; bin: CompressedBinaryAsset }>> = [];
  let currentBucket: Array<{ asset: DocumentAsset; bin: CompressedBinaryAsset }> = [];
  let currentBytes = 0;

  for (const item of validItems) {
    const estimatedEntryOverhead = 512 + item.asset.id.length * 2 + (item.asset.caption?.length || 0);
    const needed = item.bin.bytes.length + estimatedEntryOverhead;
    if (currentBucket.length > 0 && currentBytes + needed > zipEntryBudget) {
      buckets.push(currentBucket);
      currentBucket = [];
      currentBytes = 0;
    }
    currentBucket.push(item);
    currentBytes += needed;
  }
  if (currentBucket.length > 0) {
    buckets.push(currentBucket);
  }

  const parts: Uint8Array[] = [];
  let totalBytes = 0;

  for (let pIdx = 0; pIdx < buckets.length; pIdx++) {
    const bucket = buckets[pIdx];
    const {default: JSZip} = await import('jszip');
    const zip = new JSZip();
    const indexEntries: AssetZipIndexEntry[] = [];

    for (let j = 0; j < bucket.length; j++) {
      const { asset, bin } = bucket[j];
      const fileName = `assets/a_${pIdx}_${j}.${bin.ext}`;
      zip.file(fileName, bin.bytes, { compression: 'STORE' });
      indexEntries.push({
        id: asset.id,
        fileName,
        mime: bin.mime,
        type: asset.type === 'table' ? 'table' : 'image',
        ...(bin.width ? { width: bin.width } : {}),
        ...(bin.height ? { height: bin.height } : {}),
        ...(asset.caption ? { caption: asset.caption.slice(0, 500) } : {}),
        ...(asset.pageOrSlide !== undefined ? { pageOrSlide: asset.pageOrSlide } : {}),
        ...(asset.contextNearby ? { contextNearby: asset.contextNearby.slice(0, 800) } : {}),
      });
    }

    const index: AssetZipIndex = {
      version: 3,
      partIndex: pIdx,
      partCount: buckets.length,
      assets: indexEntries,
    };
    zip.file('index.json', JSON.stringify(index), { compression: 'STORE' });

    const partBytes = await zip.generateAsync({
      type: 'uint8array',
      compression: 'STORE',
    });

    // Verificación estricta de tamaño real: si excede maxPartBytes y tiene >1 elemento, dividir en 2
    if (partBytes.length > maxPartBytes && bucket.length > 1) {
      const mid = Math.ceil(bucket.length / 2);
      buckets.splice(pIdx, 1, bucket.slice(0, mid), bucket.slice(mid));
      pIdx--;
      continue;
    }

    parts.push(partBytes);
    totalBytes += partBytes.length;
  }

  return {
    parts,
    totalBytes,
    packedAssetCount: validItems.length,
    manifestAssetMeta,
  };
}

/**
 * Desempaqueta una o varias partes ZIP binarias de activos en DocumentAsset[] con dataUrl saneados.
 */
export async function unpackAssetZipParts(
  partBuffers: Array<Uint8Array | ArrayBuffer>
): Promise<DocumentAsset[]> {
  const results: DocumentAsset[] = [];
  const seenIds = new Set<string>();

  for (const buf of partBuffers) {
    if (!buf) continue;
    const {default: JSZip} = await import('jszip');
    const zip = await JSZip.loadAsync(buf);
    const indexFile = zip.file('index.json');
    if (!indexFile) continue;

    const indexText = await indexFile.async('string');
    const parsedIndex = stripPrototypePollution(JSON.parse(indexText)) as AssetZipIndex;
    const entries = Array.isArray(parsedIndex?.assets) ? parsedIndex.assets : [];

    for (const entry of entries) {
      if (!entry?.id || !entry?.fileName || seenIds.has(entry.id)) continue;
      const binFile = zip.file(entry.fileName);
      if (!binFile) continue;

      const bytes = await binFile.async('uint8array');
      const ext = entry.fileName.split('.').pop()?.toLowerCase() || '';
      const mime = (entry.mime || EXT_TO_MIME[ext] || 'image/webp').toLowerCase();
      if (!mime.startsWith('image/')) continue;

      const base64 = uint8ToBase64(bytes);
      const dataUrl = `data:${mime};base64,${base64}`;
      const safeUrl = safeImageSrc(dataUrl);
      if (!safeUrl) continue;

      seenIds.add(entry.id);
      results.push({
        id: String(entry.id).slice(0, 120),
        type: entry.type === 'table' ? 'table' : 'image',
        dataUrl: safeUrl,
        caption: typeof entry.caption === 'string' ? entry.caption.slice(0, 500) : '',
        contextNearby: typeof entry.contextNearby === 'string' ? entry.contextNearby.slice(0, 800) : '',
        ...(entry.pageOrSlide !== undefined ? { pageOrSlide: entry.pageOrSlide } : {}),
        ...(entry.width ? { width: entry.width } : {}),
        ...(entry.height ? { height: entry.height } : {}),
      });
    }
  }

  return results;
}

/**
 * Construye un paquete offline portátil `.crkit` (manifest.json + parts/assets_p*.zip) listo para descargar o importar sin Drive.
 * Soporta `resolveAssetDataUrl` para comprimir imágenes en streaming de 4 en 4 sin cargar todo en RAM.
 */
export async function buildOfflineCrkitBlob(
  kit: StudyKit,
  ownerName: string = 'Usuario de ContraReloj+',
  onProgress?: (statusText: string) => void,
  resolveAssetDataUrl?: (assetId: string) => Promise<string | undefined>
): Promise<{ blob: Blob; fileName: string; stats: SharePackageStats }> {
  const now = Date.now();
  onProgress?.('Limpiando base de estudio...');
  const { kit: cleanBaseKit } = buildCleanBaseKitPayload(kit, now);

  const rawAssets = Array.isArray(kit.assets) ? kit.assets : [];
  let packed: PackedAssetsResult = {
    parts: [],
    totalBytes: 0,
    packedAssetCount: 0,
    manifestAssetMeta: cleanBaseKit.assets || [],
  };

  if (rawAssets.length > 0 && (rawAssets.some((a) => a?.dataUrl) || Boolean(resolveAssetDataUrl))) {
    onProgress?.(`Comprimiendo ${rawAssets.length} imágenes para paquete offline...`);
    packed = await packAssetsIntoZipParts(
      rawAssets,
      MAX_ASSET_ZIP_PART_BYTES,
      (done, total) => {
        onProgress?.(`Empaquetando imágenes (${done}/${total})...`);
      },
      resolveAssetDataUrl
    );
  }

  cleanBaseKit.assets = packed.manifestAssetMeta;
  const embeddedPartNames: string[] = [];

  const {default: JSZip} = await import('jszip');
  const outerZip = new JSZip();
  for (let i = 0; i < packed.parts.length; i++) {
    const partName = `parts/assets_p${i + 1}.zip`;
    embeddedPartNames.push(partName);
    outerZip.file(partName, packed.parts[i], { compression: 'STORE' });
  }

  const manifest: SharedKitManifestV3 = {
    version: SHARED_KIT_SCHEMA_VERSION,
    kit: cleanBaseKit,
    sharedAt: now,
    ownerName,
    baseOnly: true,
    assetCount: packed.packedAssetCount,
    assetPackPartCount: packed.parts.length,
    embeddedPartNames,
    totalAssetBytes: packed.totalBytes,
  };

  const manifestJson = JSON.stringify(manifest);
  const manifestBytes = new TextEncoder().encode(manifestJson).length;
  outerZip.file('manifest.json', manifestJson, { compression: 'DEFLATE', compressionOptions: { level: 6 } });

  onProgress?.('Generando archivo .crkit...');
  const blob = await outerZip.generateAsync({
    type: 'blob',
    compression: 'STORE',
    mimeType: 'application/zip',
  });

  const fileName = `${sanitizeFileSlug(kit.title)}.crkit`;
  const stats: SharePackageStats = {
    manifestBytes,
    assetCount: packed.packedAssetCount,
    assetZipParts: packed.parts.length,
    totalAssetBytes: packed.totalBytes,
    totalBytes: blob.size,
  };

  return { blob, fileName, stats };
}

export function downloadBlobAsFile(blob: Blob, fileName: string): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => {
    try {
      URL.revokeObjectURL(url);
    } catch {}
  }, 5000);
}

/**
 * Lee y valida un paquete `.crkit` offline (File, Blob, Uint8Array o ArrayBuffer).
 */
export async function parseOfflineCrkitFile(
  input: File | Blob | Uint8Array | ArrayBuffer
): Promise<{ manifest: SharedKitManifestV3; unpackedAssets: DocumentAsset[] }> {
  const data = input instanceof Blob ? await input.arrayBuffer() : input;
  const {default: JSZip} = await import('jszip');
  const outerZip = await JSZip.loadAsync(data);
  const manifestFile = outerZip.file('manifest.json');
  if (!manifestFile) {
    throw new Error('El archivo .crkit no contiene un manifest.json válido.');
  }

  const rawManifestText = await manifestFile.async('string');
  const parsed = stripPrototypePollution(JSON.parse(rawManifestText)) as SharedKitManifestV3;
  if (!parsed || typeof parsed !== 'object' || !parsed.kit || typeof parsed.kit.title !== 'string') {
    throw new Error('El manifiesto dentro del paquete .crkit no es válido.');
  }

  const partNames = Array.isArray(parsed.embeddedPartNames) && parsed.embeddedPartNames.length > 0
    ? parsed.embeddedPartNames
    : Object.keys(outerZip.files)
        .filter((name) => /^parts\/assets_p\d+\.zip$/i.test(name))
        .sort();

  const partBuffers: Uint8Array[] = [];
  for (const name of partNames) {
    if (!/^parts\/[a-zA-Z0-9_-]+\.zip$/i.test(name)) continue;
    const entry = outerZip.file(name);
    if (!entry) continue;
    partBuffers.push(await entry.async('uint8array'));
  }

  const unpackedAssets = partBuffers.length > 0 ? await unpackAssetZipParts(partBuffers) : [];
  return { manifest: parsed, unpackedAssets };
}

/**
 * Reconstruye un kit base completamente independiente para el receptor:
 * - Nuevo kitId y nuevos assetIds (evita colisiones en IndexedDB con el emisor o duplicados).
 * - Adjunta las imágenes desempaquetadas en assets[] y remapea referencias en chunks[] y flashcards[].
 * - Reconstruye sourceText desde chunks[] si está vacío.
 * - Garantiza estado inicial limpio (0%, sin preguntas/guía/podcast previos) cuando forceBaseOnly !== false.
 */
export function reconstructBaseKitForRecipient(
  rawKit: unknown,
  unpackedAssets: DocumentAsset[] = [],
  options: ReconstructBaseKitOptions = {}
): StudyKit {
  const now = options.now ?? Date.now();
  const forceBaseOnly = options.forceBaseOnly !== false;

  const sanitized = sanitizeImportedKit(rawKit, { allowMetadataOnlyAssets: true });
  const newKitId = `kit-${now.toString(36)}${Math.random().toString(36).slice(2, 7)}`;

  const unpackedByOldId = new Map<string, DocumentAsset>();
  for (const asset of unpackedAssets) {
    if (asset?.id && asset.dataUrl) {
      unpackedByOldId.set(asset.id, asset);
    }
  }

  const idRemap = new Map<string, string>();
  const getOrCreateNewAssetId = (oldId: string): string => {
    const existing = idRemap.get(oldId);
    if (existing) return existing;
    const nextId = `asset-${newKitId}-${idRemap.size}`;
    idRemap.set(oldId, nextId);
    return nextId;
  };

  const finalAssets: DocumentAsset[] = [];
  const usedOldIds = new Set<string>();

  for (const meta of sanitized.assets || []) {
    if (!meta?.id || usedOldIds.has(meta.id)) continue;
    usedOldIds.add(meta.id);
    const bin = unpackedByOldId.get(meta.id);
    const safeUrl = safeImageSrc(bin?.dataUrl || meta.dataUrl);
    if (!safeUrl && !meta.id) continue;
    const newId = getOrCreateNewAssetId(meta.id);
    finalAssets.push({
      id: newId,
      type: (bin?.type || meta.type) === 'table' ? 'table' : 'image',
      ...(safeUrl ? { dataUrl: safeUrl } : {}),
      caption: bin?.caption || meta.caption || '',
      contextNearby: bin?.contextNearby || meta.contextNearby || '',
      ...(meta.pageOrSlide !== undefined
        ? { pageOrSlide: meta.pageOrSlide }
        : bin?.pageOrSlide !== undefined
        ? { pageOrSlide: bin.pageOrSlide }
        : {}),
      ...(bin?.width || meta.width ? { width: bin?.width || meta.width } : {}),
      ...(bin?.height || meta.height ? { height: bin?.height || meta.height } : {}),
      ...(meta.isDecorative !== undefined ? { isDecorative: meta.isDecorative } : {}),
    });
  }

  // Incluir cualquier activo que llegó en ZIP pero no estaba en el manifiesto
  for (const [oldId, bin] of unpackedByOldId.entries()) {
    if (usedOldIds.has(oldId)) continue;
    const safeUrl = safeImageSrc(bin.dataUrl);
    if (!safeUrl) continue;
    const newId = getOrCreateNewAssetId(oldId);
    finalAssets.push({
      id: newId,
      type: bin.type === 'table' ? 'table' : 'image',
      dataUrl: safeUrl,
      caption: bin.caption || '',
      contextNearby: bin.contextNearby || '',
      ...(bin.pageOrSlide !== undefined ? { pageOrSlide: bin.pageOrSlide } : {}),
      ...(bin.width ? { width: bin.width } : {}),
      ...(bin.height ? { height: bin.height } : {}),
    });
  }

  const finalChunks: DocumentChunk[] = Array.isArray(sanitized.chunks)
    ? sanitized.chunks.map((c) => {
        const { embedding: _emb, ...restChunk } = c;
        const remappedAssetIds = Array.isArray(c.assetIds)
          ? c.assetIds
              .map((oldId) => idRemap.get(oldId))
              .filter((id): id is string => Boolean(id))
          : undefined;
        return {
          ...restChunk,
          ...(remappedAssetIds && remappedAssetIds.length > 0 ? { assetIds: remappedAssetIds } : { assetIds: undefined }),
        };
      })
    : [];

  const finalFlashcards: Flashcard[] = Array.isArray(sanitized.flashcards)
    ? sanitized.flashcards.map((f, idx) => {
        let remappedSourceAsset: DocumentAsset | undefined;
        if (f.sourceAsset?.id) {
          const newId = idRemap.get(f.sourceAsset.id) || getOrCreateNewAssetId(f.sourceAsset.id);
          const { dataUrl: _dup, ...metaOnly } = f.sourceAsset;
          remappedSourceAsset = { ...metaOnly, id: newId };
        }
        return {
          ...f,
          id: typeof f.id === 'string' && f.id.trim() ? `${newKitId}-fc-${idx}` : `fc-${newKitId}-${idx}`,
          mastery: forceBaseOnly ? 'to-learn' : (f.mastery || 'to-learn'),
          ...(remappedSourceAsset ? { sourceAsset: remappedSourceAsset } : {}),
        };
      })
    : [];

  const reconstructedSourceText =
    sanitized.sourceText && sanitized.sourceText.trim().length > 0
      ? sanitized.sourceText
      : finalChunks.map((c) => c.text).filter(Boolean).join('\n\n');

  const result: StudyKit = {
    ...sanitized,
    id: newKitId,
    sourceText: reconstructedSourceText,
    chunks: finalChunks,
    assets: finalAssets,
    flashcards: finalFlashcards,
    questions: forceBaseOnly ? [] : (sanitized.questions || []),
    studyGuideMarkdown: forceBaseOnly ? '' : (sanitized.studyGuideMarkdown || ''),
    podcast: forceBaseOnly ? null : (sanitized.podcast || null),
    updatedAt: now,
    isImported: true,
  };

  if (forceBaseOnly) {
    delete result.studyGuideDepth;
    delete result.archivedFlashcards;
  }

  return result;
}

export function savePendingShareIntent(fileId: string | null, payload: string | null): void {
  if (typeof sessionStorage === 'undefined') return;
  try {
    if (!fileId && !payload) {
      sessionStorage.removeItem(PENDING_SHARE_STORAGE_KEY);
      return;
    }
    const intent: PendingShareIntent = {
      fileId: fileId || null,
      payload: payload || null,
      savedAt: Date.now(),
    };
    sessionStorage.setItem(PENDING_SHARE_STORAGE_KEY, JSON.stringify(intent));
  } catch {}
}

export function peekPendingShareIntent(): PendingShareIntent | null {
  if (typeof sessionStorage === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(PENDING_SHARE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingShareIntent;
    if (!parsed || (!parsed.fileId && !parsed.payload)) return null;
    // Expirar intentos pendientes tras 30 minutos
    if (Date.now() - Number(parsed.savedAt || 0) > 30 * 60 * 1000) {
      sessionStorage.removeItem(PENDING_SHARE_STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearPendingShareIntent(): void {
  if (typeof sessionStorage === 'undefined') return;
  try {
    sessionStorage.removeItem(PENDING_SHARE_STORAGE_KEY);
  } catch {}
}
