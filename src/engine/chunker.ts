import type { DocumentChunk, DocumentAsset } from '../types';
import { coalesceBrokenBlocks } from './ragExcerptExtractor.ts';

/**
 * Segmentador Semántico Jerárquico Contrareloj Study (Strategic Semantic Chunker)
 * Fragmenta textos en bloques lógicos respetando secciones, diapositivas y párrafos
 * (preservando saltos de párrafo y saltos de línea originales), con vinculación exacta de páginas y activos.
 */

function uid(): string {
  return Math.random().toString(36).slice(2, 10);
}

/**
 * Detecta exclusivamente etiquetas estructurales de página o diapositiva (inicio de bloque/línea),
 * evitando falsos positivos por menciones en prosa (ej: "ver pág. 12 del apéndice").
 */
const CHUNK_PAGE_MARKER_REGEX =
  /(?:^|\n)\s*(?:##\s*)?(?:\[Página\s+(\d+)\]|\[Diapositiva\s+(\d+)\]|Diapositiva\s+(\d+)(?=\s*(?::|\n|$))|Página\s+(\d+)(?=\s*(?::|\n|$)))/i;

function extractStructuralPageNumber(block: string): number | undefined {
  const m = block.match(CHUNK_PAGE_MARKER_REGEX);
  if (!m) return undefined;
  for (let i = 1; i < m.length; i++) {
    if (m[i]) {
      const n = parseInt(m[i], 10);
      if (!isNaN(n) && n > 0) return n;
    }
  }
  return undefined;
}

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

/**
 * Subdivide bloques lógicos demasiado grandes (p. ej. PDFs sin saltos de párrafo `\n\n`)
 * para evitar que un documento extenso colapse en un único fragmento gigante.
 */
function splitOversizedLogicalBlocks(blocks: string[], maxWordsPerBlock: number): string[] {
  const result: string[] = [];
  const safeMax = Math.max(80, maxWordsPerBlock);
  const groupTarget = Math.max(60, Math.floor(safeMax * 0.8));
  const wordChunkSize = Math.max(50, Math.floor(safeMax * 0.75));

  const pushWordSlices = (text: string) => {
    const words = text.trim().split(/\s+/).filter(Boolean);
    for (let i = 0; i < words.length; i += wordChunkSize) {
      const slice = words.slice(i, i + wordChunkSize).join(' ').trim();
      if (slice) result.push(slice);
    }
  };

  const pushSentenceGroups = (text: string) => {
    const sentences = text.split(/(?<=[.!?])\s+/).map(s => s.trim()).filter(Boolean);
    if (sentences.length <= 1) {
      pushWordSlices(text);
      return;
    }
    let acc: string[] = [];
    let accWords = 0;
    for (const s of sentences) {
      const w = countWords(s);
      if (w > safeMax) {
        if (acc.length > 0) {
          result.push(acc.join(' ').trim());
          acc = [];
          accWords = 0;
        }
        pushWordSlices(s);
        continue;
      }
      if (acc.length > 0 && accWords + w > groupTarget) {
        result.push(acc.join(' ').trim());
        acc = [s];
        accWords = w;
      } else {
        acc.push(s);
        accWords += w;
      }
    }
    if (acc.length > 0) {
      result.push(acc.join(' ').trim());
    }
  };

  for (const block of blocks) {
    if (countWords(block) <= safeMax) {
      result.push(block);
      continue;
    }
    const lines = block.split(/\n+/).map(l => l.trim()).filter(Boolean);
    if (lines.length > 1) {
      let lineAcc: string[] = [];
      let lineAccWords = 0;
      for (const line of lines) {
        const w = countWords(line);
        if (w > safeMax) {
          if (lineAcc.length > 0) {
            result.push(lineAcc.join('\n').trim());
            lineAcc = [];
            lineAccWords = 0;
          }
          pushSentenceGroups(line);
          continue;
        }
        if (lineAcc.length > 0 && lineAccWords + w > groupTarget) {
          result.push(lineAcc.join('\n').trim());
          lineAcc = [line];
          lineAccWords = w;
        } else {
          lineAcc.push(line);
          lineAccWords += w;
        }
      }
      if (lineAcc.length > 0) {
        result.push(lineAcc.join('\n').trim());
      }
    } else {
      pushSentenceGroups(block);
    }
  }

  return result;
}

export function chunkDocument(
  rawText: string,
  assets: DocumentAsset[] = [],
  targetWordCount: number = 450,
  overlapRatio: number = 0.15
): DocumentChunk[] {
  if (!rawText || rawText.trim().length === 0) return [];

  const normalizedRaw = rawText.replace(/\r\n/g, '\n');
  // Separar archivos antes de unir párrafos. Dos archivos pueden tener la misma página 1.
  const markers = [...normalizedRaw.matchAll(/^=== MATERIAL DE ESTUDIO (\d+): (.*?) \((.*)\) ===[ \t]*$/gm)];
  if (markers.length === 0) {
    return chunkMaterial(normalizedRaw, assets, targetWordCount, overlapRatio);
  }
  const first = markers[0].index;
  const result = first ? chunkMaterial(normalizedRaw.slice(0, first), [], targetWordCount, overlapRatio) : [];
  for (const [index, marker] of markers.entries()) {
    const materialIndex = Number(marker[1]);
    const filename = marker[3];
    const fileAssets = assets.filter(asset => {
      if (asset.materialIndex !== undefined) return asset.materialIndex === materialIndex;
      if (markers.length === 1) return true;
      // Formato anterior: la etiqueta de archivo solo es fiable si el nombre es único.
      return asset.caption?.startsWith('[' + filename + ']') &&
        markers.filter(entry => entry[3] === filename).length === 1;
    });
    const body = normalizedRaw.slice(marker.index + marker[0].length, markers[index + 1]?.index).trim();
    const fragments = chunkMaterial(body, fileAssets, targetWordCount, overlapRatio, marker[2] || filename);
    for (const chunk of fragments) {
      result.push({ ...chunk, materialIndex, chunkIndex: result.length });
    }
  }
  return result;
}

function chunkMaterial(
  normalizedRaw: string,
  assets: DocumentAsset[],
  targetWordCount: number,
  overlapRatio: number,
  heading = 'Introducción y Fundamentos'
): DocumentChunk[] {

  // Separar en bloques lógicos primarios respetando diapositivas, páginas numeradas, encabezados y párrafos (\n\n)
  // y reconstruir viñetas u oraciones partidas por saltos de línea del PDF.
  const rawBlocks = normalizedRaw
    .split(/(?=(?:^|\n)(?:##\s+Diapositiva\s+\d+|\[Página\s+\d+\]|\[Diapositiva\s+\d+\]|=== MATERIAL DE ESTUDIO|#{1,3}\s+)|\[Página\s+\d+\]|\[Diapositiva\s+\d+\]|##\s+Diapositiva\s+\d+|\n\n+)/g)
    .map(b => b.trim())
    .filter(Boolean);
  const logicalBlocks = coalesceBrokenBlocks(rawBlocks);

  const hasSlideOrPageStructure = /(?:^|\n)\s*(?:##\s*)?(?:Diapositiva\s+\d+|\[Página\s+\d+\]|\[Diapositiva\s+\d+\])/im.test(normalizedRaw);
  // En diapositivas usar tamaño de chunk más ágil (180 palabras) para que cada diapositiva conserve su identidad
  const effectiveTargetWords = hasSlideOrPageStructure ? Math.min(targetWordCount, 180) : targetWordCount;
  const effectiveMinWords = hasSlideOrPageStructure ? 60 : 150;
  const boundedBlocks = splitOversizedLogicalBlocks(
    logicalBlocks,
    Math.max(180, Math.floor(effectiveTargetWords * 1.25))
  );

  const chunks: DocumentChunk[] = [];
  let currentBlocks: string[] = [];
  let currentWordCount = 0;
  let currentHeading = heading;
  let currentPageOrSlide = 1;
  let chunkIndex = 0;

  const flushChunk = () => {
    if (currentBlocks.length === 0) return;
    // Preservar saltos reales de párrafo (\n\n) en lugar de aplastarlos con espacios simples
    const chunkText = currentBlocks.join('\n\n').trim();
    if (!chunkText) return;
    const chunkId = `chk-${chunkIndex}-${uid()}`;

    const associatedAssetIds: string[] = [];
    const lowerText = chunkText.toLowerCase();
    for (const asset of assets) {
      if (asset.pageOrSlide && asset.pageOrSlide !== currentPageOrSlide) continue;
      if (
        asset.pageOrSlide === currentPageOrSlide ||
        (asset.caption && lowerText.includes(asset.caption.toLowerCase().slice(0, 20))) ||
        (asset.contextNearby && lowerText.includes(asset.contextNearby.toLowerCase().slice(0, 30)))
      ) {
        associatedAssetIds.push(asset.id);
      }
    }

    chunks.push({
      id: chunkId,
      chunkIndex,
      pageOrSlide: currentPageOrSlide,
      heading: currentHeading,
      text: chunkText,
      tokenCount: Math.ceil(currentWordCount * 1.3),
      assetIds: associatedAssetIds,
    });

    chunkIndex++;
  };

  for (const block of boundedBlocks) {
    // Detectar si el bloque define un nuevo encabezado
    const headingMatch =
      block.match(/^#{1,3}\s+(.+)$/m) ||
      block.match(/^=== MATERIAL DE ESTUDIO\s+\d+:\s*([^(=]+)/m);
    const nextHeading = headingMatch ? headingMatch[1].trim() : undefined;

    // Detectar si indica una nueva diapositiva o página estructural real
    const nextSlideOrPage = extractStructuralPageNumber(block);
    const isNewSlideOrPage = nextSlideOrPage !== undefined && nextSlideOrPage !== currentPageOrSlide;

    const blockWordCount = countWords(block);

    // Si es una etiqueta solitaria de página (ej. "[Página 4]") sin prosa aún y ya hay bloques de la página anterior:
    // primero empaquetamos la página anterior, actualizamos página y acumulamos la etiqueta con el párrafo siguiente.
    const changedTopic = !!nextHeading && nextHeading !== currentHeading && currentWordCount >= 10;
    const shouldFlush =
      changedTopic ||
      (isNewSlideOrPage && currentBlocks.length > 0) ||
      (currentWordCount + blockWordCount > effectiveTargetWords && currentWordCount >= effectiveMinWords);

    if (shouldFlush) {
      flushChunk();

      if (nextSlideOrPage !== undefined) {
        currentPageOrSlide = nextSlideOrPage;
      }

      if (isNewSlideOrPage || changedTopic) {
        currentBlocks = [block];
        currentWordCount = blockWordCount;
      } else {
        // Overlap discreto dentro de la misma página preservando el último párrafo corto como contexto
        const prevBlock = currentBlocks[currentBlocks.length - 1];
        const prevWords = prevBlock ? countWords(prevBlock) : 0;
        const maxOverlapWords = Math.max(30, Math.floor(effectiveTargetWords * Math.min(overlapRatio, 0.15)));
        if (prevBlock && prevWords <= maxOverlapWords && !CHUNK_PAGE_MARKER_REGEX.test(prevBlock)) {
          currentBlocks = [prevBlock, block];
          currentWordCount = prevWords + blockWordCount;
        } else {
          currentBlocks = [block];
          currentWordCount = blockWordCount;
        }
      }
    } else {
      if (nextSlideOrPage !== undefined) {
        currentPageOrSlide = nextSlideOrPage;
      }
      currentBlocks.push(block);
      currentWordCount += blockWordCount;
    }

    if (isNewSlideOrPage && !nextHeading) currentHeading = heading;
    if (nextHeading && !/^Diapositiva\s+\d+:?$/i.test(nextHeading)) {
      currentHeading = nextHeading;
    }
  }

  flushChunk();

  return chunks;
}
