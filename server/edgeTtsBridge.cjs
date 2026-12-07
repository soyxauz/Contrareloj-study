const { spawn } = require('child_process');
const readline = require('readline');
const crypto = require('crypto');
const path = require('path');

let workerProcess = null;
let rl = null;
const pendingRequests = new Map();

function ensureWorker() {
  if (workerProcess && !workerProcess.killed && workerProcess.exitCode === null) {
    return;
  }

  const scriptPath = path.resolve(__dirname, 'tts_worker.py');
  try {
    workerProcess = spawn('python', [scriptPath], {
      stdio: ['pipe', 'pipe', 'inherit'],
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' }
    });

    rl = readline.createInterface({
      input: workerProcess.stdout,
      terminal: false
    });

    rl.on('line', (line) => {
      try {
        const res = JSON.parse(line);
        const reqId = res.id;
        if (reqId && pendingRequests.has(reqId)) {
          const { resolve, reject, timeoutId } = pendingRequests.get(reqId);
          clearTimeout(timeoutId);
          pendingRequests.delete(reqId);

          if (res.success && res.audio) {
            const buffer = Buffer.from(res.audio, 'base64');
            resolve(buffer);
          } else {
            reject(new Error(res.error || 'Edge TTS error'));
          }
        }
      } catch (e) {
        console.warn('[EdgeTtsBridge] Error parsing worker output:', e);
      }
    });

    workerProcess.on('exit', (code) => {
      for (const [id, req] of pendingRequests.entries()) {
        clearTimeout(req.timeoutId);
        req.reject(new Error('Worker process terminated unexpectedly'));
      }
      pendingRequests.clear();
      workerProcess = null;
      rl = null;
    });

    workerProcess.on('error', (err) => {
      console.warn('[EdgeTtsBridge] Python worker error (se usará msedge-tts nativo):', err.message);
    });
  } catch (e) {
    console.warn('[EdgeTtsBridge] No se pudo iniciar worker python:', e);
  }
}

function synthesizeEdgeTtsPython(text, voice = 'es-ES-ElviraNeural', rate, pitch) {
  return new Promise((resolve, reject) => {
    try {
      ensureWorker();
      if (!workerProcess) {
        throw new Error('Worker de Python no disponible');
      }
      const id = crypto.randomUUID();
      const timeoutId = setTimeout(() => {
        if (pendingRequests.has(id)) {
          pendingRequests.delete(id);
          reject(new Error('Edge TTS request timed out'));
        }
      }, 18000);

      pendingRequests.set(id, { resolve, reject, timeoutId });

      const payload = JSON.stringify({ id, text, voice, rate, pitch }) + '\n';
      workerProcess.stdin.write(payload, 'utf-8');
    } catch (err) {
      reject(err);
    }
  });
}

function sanitizeBackendTtsText(rawText) {
  return String(rawText || '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, ' y ')
    .replace(/(?:&[hH]arr;|&leftrightarrow;|&Leftrightarrow;|\\leftrightarrow\b|<-->|<->|<=>|[↔⇔⟷⟺⇄⇆])/g, ' y ')
    .replace(/\s*(?:↑|⇑|\\uparrow\b|&uarr;)\s*(?=(?!(?:y|e|o|u|ni|que|pero|con|sin|por|para|en|a|de|al|del)\b)[A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9]{2,})/gi, ' aumento de ')
    .replace(/\s*(?:↑|⇑|\\uparrow\b|&uarr;)/g, ' en aumento')
    .replace(/\s*(?:↓|⇓|\\downarrow\b|&darr;)\s*(?=(?!(?:y|e|o|u|ni|que|pero|con|sin|por|para|en|a|de|al|del)\b)[A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9]{2,})/gi, ' disminución de ')
    .replace(/\s*(?:↓|⇓|\\downarrow\b|&darr;)/g, ' en descenso')
    .replace(/\s*(?:&[rRlL]arr;|&(?:right|left)arrow;|&(?:Right|Left)arrow;|\\(?:long)?(?:right|left)arrow\b|\\implies\b|\\mapsto\b|\\to\b|(?:--|==|-|=)>|<--?|[\u2190-\u21FF\u2794-\u27BF\u2B00-\u2B7F])\s*/g, ', ')
    .replace(/\b(?:rightwards?|leftwards?|upwards?|downwards?|bidirectional|left-right|right|left|up|down)\s+arrow(?!\s+function)\b/gi, ', ')
    .replace(/≥|>=/g, ' mayor o igual que ')
    .replace(/≤|<=/g, ' menor o igual que ')
    .replace(/≠/g, ' diferente de ')
    .replace(/≈/g, ' aproximadamente ')
    .replace(/±/g, ' más o menos ')
    .replace(/[*_#`~[\]$]/g, '')
    .replace(/\s+([,;:.!?])/g, '$1')
    .replace(/([,;:])\s*,+/g, '$1')
    .replace(/\s*,\s+(?=(?:y|e|o|u|hacia)\b)/gi, ' ')
    .replace(/^\s*[,;:\-–—]+\s*/, '')
    .replace(/\s*[,;]+\s*$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

const VOICE_PATTERN = /^[a-z]{2,3}-[A-Z]{2}-[A-Za-z0-9-]+Neural$/;
const RATE_PATTERN = /^[+-]?\d{1,3}%$/;
const PITCH_PATTERN = /^[+-]?\d{1,3}Hz$/;

/**
 * Síntesis de voz usando msedge-tts nativo en Node.js con fallback a Python.
 */
async function synthesizeEdgeTts(text, voice = 'es-ES-ElviraNeural', rate, pitch) {
  const rawText = String(text || '');
  if (rawText.length > 8000) {
    throw new Error('Texto excede el límite permitido');
  }
  const safeVoice = String(voice || 'es-ES-ElviraNeural').trim();
  if (!VOICE_PATTERN.test(safeVoice)) {
    throw new Error('Voz no válida');
  }
  let safeRate;
  if (rate !== undefined && rate !== null && String(rate).trim() !== '') {
    safeRate = String(rate).trim();
    if (!RATE_PATTERN.test(safeRate)) throw new Error('Parámetro rate inválido');
  }
  let safePitch;
  if (pitch !== undefined && pitch !== null && String(pitch).trim() !== '') {
    safePitch = String(pitch).trim();
    if (!PITCH_PATTERN.test(safePitch)) throw new Error('Parámetro pitch inválido');
  }
  const safeText = sanitizeBackendTtsText(rawText).slice(0, 5000);
  if (!safeText) {
    throw new Error('Texto vacío tras sanitización TTS');
  }
  try {
    return await synthesizeEdgeTtsPython(safeText, safeVoice, safeRate, safePitch);
  } catch (err) {
    console.warn('[EdgeTtsBridge] Worker Python con error, intentando msedge-tts como respaldo:', err.message);
    try {
      const { MsEdgeTTS, OUTPUT_FORMAT } = require('msedge-tts');
      const tts = new MsEdgeTTS();
      await tts.setMetadata(safeVoice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);

      const options = {};
      if (safeRate) options.rate = safeRate;
      if (safePitch) options.pitch = safePitch;

      const { audioStream } = tts.toStream(safeText, options);
      const chunks = [];
      let totalBytes = 0;
      audioStream.on('data', chunk => {
        totalBytes += chunk.length;
        if (totalBytes <= 5 * 1024 * 1024) {
          chunks.push(chunk);
        }
      });

      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Edge TTS stream timeout')), 20000);
        audioStream.on('end', () => { clearTimeout(timer); resolve(); });
        audioStream.on('error', (e) => { clearTimeout(timer); reject(e); });
      });

      const buffer = Buffer.concat(chunks);
      if (buffer.length === 0) {
        throw new Error('Buffer de audio vacío');
      }
      return buffer;
    } catch (fallbackErr) {
      throw err;
    }
  }
}

module.exports = {
  synthesizeEdgeTts,
  ensureWorker
};
