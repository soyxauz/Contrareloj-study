import type { PodcastAudio, PodcastEpisode } from '../types';
import { getSessionItem, saveSessionItem } from './storageService';
import { getAzureVoiceForSpeaker, preparePodcastSegment } from './azureEdgeTtsService';
import { sanitizePodcastText } from '../utils/podcastTextSanitizer';

const storageKey = (id: string) => 'podcast_audio_v1_' + id;
const partSize = 4 * 1024 * 1024;
const partName = (id: string, offset: number) => 'podcast_' + id + '_' + offset + '.bin';

async function checksum(blob: Blob) {
  const hash = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('');
}

function label(seconds: number) {
  const rounded = Math.round(seconds);
  return Math.floor(rounded / 60) + ':' + String(rounded % 60).padStart(2, '0');
}

// Ambos servidores TTS admiten 5000 caracteres por petición. Separar antes de
// sintetizar conserva la cola del texto y los índices de navegación.
function splitTurn(turn: PodcastEpisode['dialogue'][number]) {
  if (sanitizePodcastText(turn.text).length <= 4000) return [turn];
  const turns = [];
  let rest = turn.text;
  while (rest.length > 0) {
    let end = Math.min(rest.length, 3800);
    while (sanitizePodcastText(rest.slice(0, end)).length > 4000 && end > 1) end = Math.floor(end / 2);
    if (end < rest.length) {
      const space = rest.lastIndexOf(' ', end - 1);
      if (space > end / 2) end = space + 1;
    }
    turns.push({ ...turn, text: rest.slice(0, end) });
    rest = rest.slice(end);
  }
  return turns;
}

export async function preparePodcastArchive(
  episode: PodcastEpisode, sofia: string, mateo: string,
  progress: (completed: number, total: number) => void, cancelled: () => boolean,
  synthesize = preparePodcastSegment
): Promise<PodcastEpisode> {
  const turns = episode.dialogue.flatMap(splitTurn);
  if (!turns.length) throw new Error('El guion está vacío.');
  const blobs: Blob[] = [];
  const seconds: number[] = [];
  let next = 0;
  let completed = 0;
  let failed = false;
  const check = () => {
    if (cancelled() || failed) throw new DOMException('Preparación interrumpida', 'AbortError');
  };
  const worker = async () => {
    while (next < turns.length) {
      check();
      const i = next++;
      const { text, speaker } = turns[i];
      const part = await synthesize(text, getAzureVoiceForSpeaker(speaker, sofia, mateo));
      check();
      if (!part.blob.size || !Number.isFinite(part.seconds) || part.seconds <= 0) {
        throw new Error('Audio incompleto.');
      }
      blobs[i] = part.blob;
      seconds[i] = part.seconds;
      progress(++completed, turns.length);
    }
  };
  progress(0, turns.length);
  try {
    await Promise.all([worker(), worker()]);
  } catch (error) {
    failed = true;
    throw error;
  }

  let elapsed = 0;
  const dialogue = turns.map((turn, i) => {
    const time = label(elapsed);
    elapsed += seconds[i];
    return { ...turn, time };
  });
  const blob = new Blob(blobs, { type: 'audio/mpeg' });
  const sha256 = await checksum(blob);
  check();
  await saveSessionItem(storageKey(sha256), blob);
  return {
    ...episode, dialogue, duration: label(elapsed) + ' min',
    audio: { recordedAt: Date.now(), sha256, seconds, sizes: blobs.map(b => b.size), bytes: blob.size, sofia, mateo },
  };
}

async function verifiedLocal(audio: PodcastAudio) {
  const blob = await getSessionItem<Blob>(storageKey(audio.sha256));
  return blob?.size === audio.bytes && await checksum(blob) === audio.sha256 ? blob : null;
}

export async function uploadPodcastArchive(
  audio: PodcastAudio, write: (name: string, bytes: Uint8Array) => Promise<string>
) {
  const blob = await verifiedLocal(audio);
  if (!blob) throw new Error('No hay una copia local íntegra del audio.');
  for (let offset = 0; offset < blob.size; offset += partSize) {
    const bytes = new Uint8Array(await blob.slice(offset, offset + partSize).arrayBuffer());
    if (!await write(partName(audio.sha256, offset), bytes)) throw new Error('Drive no confirmó el audio.');
  }
}

export async function openPodcastArchive(
  audio: PodcastAudio, read: (name: string) => Promise<Uint8Array>
): Promise<Blob[]> {
  let blob = await verifiedLocal(audio);
  if (!blob) {
    const parts: Blob[] = [];
    for (let offset = 0; offset < audio.bytes; offset += partSize) {
      const bytes = await read(partName(audio.sha256, offset));
      if (bytes.length !== Math.min(partSize, audio.bytes - offset)) throw new Error('Audio incompleto en Drive.');
      parts.push(new Blob([new Uint8Array(bytes)]));
    }
    blob = new Blob(parts, { type: 'audio/mpeg' });
    if (await checksum(blob) !== audio.sha256) throw new Error('Audio dañado en Drive.');
    await saveSessionItem(storageKey(audio.sha256), blob);
  }
  let start = 0;
  return audio.sizes.map(size => {
    const segment = blob.slice(start, start + size, 'audio/mpeg');
    start += size;
    return segment;
  });
}
