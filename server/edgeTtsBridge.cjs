const { spawn } = require('child_process');
const readline = require('readline');
const crypto = require('crypto');
const path = require('path');

let workerProcess = null;
let rl = null;
const pendingRequests = new Map();

let pythonWorkerUnavailable = false;

function ensureWorker() {
  if (pythonWorkerUnavailable) {
    return;
  }
  if (workerProcess && !workerProcess.killed && workerProcess.exitCode === null) {
    return;
  }

  const scriptPath = path.resolve(__dirname, 'tts_worker.py');
  try {
    workerProcess = spawn('python', [scriptPath], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' }
    });

    let stderrBuf = '';
    if (workerProcess.stderr) {
      workerProcess.stderr.on('data', (chunk) => {
        stderrBuf += chunk.toString('utf-8');
        if (stderrBuf.length > 2000) stderrBuf = stderrBuf.slice(-2000);
        if (/ModuleNotFoundError|No module named|no se encontr[oó] Python|Microsoft Store/i.test(stderrBuf)) {
          pythonWorkerUnavailable = true;
        }
      });
    }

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
      if (code !== 0 && code !== null) {
        pythonWorkerUnavailable = true;
      }
      for (const [, req] of pendingRequests.entries()) {
        clearTimeout(req.timeoutId);
        req.reject(new Error('Worker process terminated unexpectedly'));
      }
      pendingRequests.clear();
      workerProcess = null;
      rl = null;
    });

    workerProcess.on('error', (err) => {
      pythonWorkerUnavailable = true;
      console.warn('[EdgeTtsBridge] Worker Python no disponible (usando msedge-tts nativo):', err.message);
    });
  } catch (e) {
    pythonWorkerUnavailable = true;
    console.warn('[EdgeTtsBridge] No se pudo iniciar worker python:', e);
  }
}

function synthesizeEdgeTtsPython(text, voice = 'es-ES-ElviraNeural', rate, pitch) {
  return new Promise((resolve, reject) => {
    try {
      ensureWorker();
      if (!workerProcess || pythonWorkerUnavailable) {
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
    .replace(/\\d?frac\{([^}]*)\}\{([^}]*)\}/g, '$1 sobre $2')
    .replace(/\\sqrt\{([^}]*)\}/g, 'raíz de $1')
    .replace(/\\(?:text|textbf|textit|mathrm|mathbf)\{([^}]*)\}/g, '$1')
    .replace(/\\(?:\(|\)|\[|\])/g, '')
    .replace(/\|+/g, ', ')
    .replace(/(?:&[hH]arr;|&leftrightarrow;|&Leftrightarrow;|\\leftrightarrow\b|<-->|<->|<=>|[↔⇔⟷⟺⇄⇆])/g, ' y ')
    .replace(/\s*(?:↑|⇑|\\uparrow\b|&uarr;)\s*(?=(?!(?:y|e|o|u|ni|que|pero|con|sin|por|para|en|a|de|al|del)\b)[A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9]{2,})/gi, ' aumento de ')
    .replace(/\s*(?:↑|⇑|\\uparrow\b|&uarr;)/g, ' en aumento')
    .replace(/\s*(?:↓|⇓|\\downarrow\b|&darr;)\s*(?=(?!(?:y|e|o|u|ni|que|pero|con|sin|por|para|en|a|de|al|del)\b)[A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9]{2,})/gi, ' disminución de ')
    .replace(/\s*(?:↓|⇓|\\downarrow\b|&darr;)/g, ' en descenso')
    .replace(/\s*(?:&[rRlL]arr;|&(?:right|left)arrow;|&(?:Right|Left)arrow;|\\(?:long)?(?:right|left)arrow\b|\\implies\b|\\mapsto\b|\\to\b|(?:--|==|-|=)>|<--?|[\u2190-\u21FF\u2794-\u27BF\u2B00-\u2B7F])\s*/g, ', ')
    .replace(/\b(?:rightwards?|leftwards?|upwards?|downwards?|bidirectional|left-right|right|left|up|down)\s+arrow(?!\s+function)\b/gi, ', ')
    .replace(/α/g, ' alfa ')
    .replace(/β/g, ' beta ')
    .replace(/γ/g, ' gamma ')
    .replace(/Δ|δ/g, ' delta ')
    .replace(/μ/g, ' micro ')
    .replace(/°C\b/g, ' grados Celsius ')
    .replace(/°F\b/g, ' grados Fahrenheit ')
    .replace(/CO₂|CO2/g, 'ce o dos')
    .replace(/H₂O|H2O/g, 'hache dos o')
    .replace(/O₂/g, 'oxígeno molecular')
    .replace(/Ca²⁺/g, 'calcio iónico')
    .replace(/×/g, ' por ')
    .replace(/÷/g, ' dividido entre ')
    .replace(/\bp\.?\s*ej\.?/gi, 'por ejemplo')
    .replace(/\bej\./gi, 'ejemplo')
    .replace(/\bvs\./gi, 'frente a')
    .replace(/\bmg\/dL\b/g, 'miligramos por decilitro')
    .replace(/\bmmHg\b/g, 'milímetros de mercurio')
    .replace(/≥|>=/g, ' mayor o igual que ')
    .replace(/≤|<=/g, ' menor o igual que ')
    .replace(/≠/g, ' diferente de ')
    .replace(/≈/g, ' aproximadamente ')
    .replace(/±/g, ' más o menos ')
    // Verbalizar <, > y & sueltos para evitar que rompan SSML en Edge TTS
    .replace(/(?<!<)<(?!=)/g, ' menor que ')
    .replace(/(?<!>)>(?!=)/g, ' mayor que ')
    .replace(/&/g, ' y ')
    .replace(/[*_#`~[\]$]/g, '')
    .replace(/\s+([,;:.!?])/g, '$1')
    .replace(/([,;:])\s*,+/g, '$1')
    .replace(/\s*,\s+(?=(?:y|e|o|u|hacia)\b)/gi, ' ')
    .replace(/^\s*[,;:\-–—]+\s*/, '')
    .replace(/\s*[,;]+\s*$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function escapeXmlForSsml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const VOICE_PATTERN = /^[a-z]{2,3}-[A-Z]{2}-[A-Za-z0-9-]+Neural$/;
const RATE_PATTERN = /^[+-]?\d{1,3}%$/;
const PITCH_PATTERN = /^[+-]?\d{1,3}Hz$/;

async function synthesizeWithMsEdgeNode(safeText, safeVoice, safeRate, safePitch) {
  const { MsEdgeTTS, OUTPUT_FORMAT } = require('msedge-tts');
  const escapedText = escapeXmlForSsml(safeText);
  let lastErr = null;

  for (let attempt = 1; attempt <= 2; attempt++) {
    const tts = new MsEdgeTTS({ connectionTimeoutMs: 10000, synthesisTimeoutMs: 18000 });
    try {
      await tts.setMetadata(safeVoice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);

      const options = {};
      if (safeRate) options.rate = safeRate;
      if (safePitch) options.pitch = safePitch;

      const { audioStream } = tts.toStream(escapedText, options);
      const chunks = [];
      let totalBytes = 0;

      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Edge TTS stream timeout')), 20000);
        audioStream.on('data', (chunk) => {
          totalBytes += chunk.length;
          if (totalBytes <= 5 * 1024 * 1024) {
            chunks.push(chunk);
          }
        });
        audioStream.on('end', () => { clearTimeout(timer); resolve(); });
        audioStream.on('error', (e) => { clearTimeout(timer); reject(e); });
      });

      const buffer = Buffer.concat(chunks);
      if (buffer.length === 0) {
        throw new Error('Buffer de audio vacío');
      }
      return buffer;
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err));
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 350));
      }
    } finally {
      try {
        tts.close();
      } catch {}
    }
  }

  throw lastErr || new Error('Fallo al sintetizar con msedge-tts');
}

/**
 * Síntesis de voz usando msedge-tts nativo en Node.js (principal, con escape XML y cierre limpio de WebSocket)
 * y respaldo opcional a worker Python solo si está disponible.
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
    return await synthesizeWithMsEdgeNode(safeText, safeVoice, safeRate, safePitch);
  } catch (nodeErr) {
    if (!pythonWorkerUnavailable) {
      console.warn('[EdgeTtsBridge] msedge-tts falló, intentando worker Python de respaldo:', nodeErr.message);
      try {
        return await synthesizeEdgeTtsPython(safeText, safeVoice, safeRate, safePitch);
      } catch (pyErr) {
        console.warn('[EdgeTtsBridge] Respaldo Python tampoco disponible:', pyErr.message);
      }
    }
    throw nodeErr;
  }
}

module.exports = {
  synthesizeEdgeTts,
  ensureWorker
};
