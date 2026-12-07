// Caché serverless en memoria de alta velocidad para respuesta instantánea (<10ms)
const kitCache = new Map<string, { data: any; cachedAt: number }>();
const MAX_CACHE_ENTRIES = 200;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_KIT_BYTES = 4 * 1024 * 1024;
const FILE_ID_PATTERN = /^[-_a-zA-Z0-9]{15,70}$/;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const isAllowedOrigin = (origin: string, reqHost: string): boolean => {
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    if (reqHost && parsed.host === reqHost && (parsed.protocol === 'https:' || parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')) {
      return true;
    }
    if (parsed.protocol === 'https:') {
      if (parsed.hostname === 'contrareloj-study-ynjt.vercel.app') return true;
      if (/^contrareloj-study(?:-[a-z0-9-]+)?\.vercel\.app$/i.test(parsed.hostname)) return true;
      if (/^(?:www\.)?contrareloj\.study$/i.test(parsed.hostname)) return true;
    }
    if (parsed.protocol === 'http:' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
};

const hasForbiddenPrototypeKey = (value: unknown, depth = 0): boolean => {
  if (depth > 8 || !value || typeof value !== 'object') return false;
  if (Array.isArray(value)) {
    return value.some(item => hasForbiddenPrototypeKey(item, depth + 1));
  }
  for (const key of Object.keys(value as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(key)) return true;
    if (hasForbiddenPrototypeKey((value as Record<string, unknown>)[key], depth + 1)) return true;
  }
  return false;
};

const isValidSharedKitPayload = (payload: unknown): boolean => {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false;
  if (hasForbiddenPrototypeKey(payload)) return false;
  try {
    const serialized = JSON.stringify(payload);
    if (serialized.length > MAX_KIT_BYTES) return false;
  } catch {
    return false;
  }
  const obj = payload as Record<string, any>;
  const kit = obj.kit && typeof obj.kit === 'object' ? obj.kit : obj;
  if (!kit || typeof kit.title !== 'string' || !kit.title.trim()) return false;
  if (kit.questions !== undefined && !Array.isArray(kit.questions)) return false;
  if (kit.flashcards !== undefined && !Array.isArray(kit.flashcards)) return false;
  return true;
};

const setCachedKit = (fileId: string, data: any): void => {
  if (kitCache.has(fileId)) {
    kitCache.delete(fileId);
  }
  while (kitCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = kitCache.keys().next().value;
    if (!oldestKey) break;
    kitCache.delete(oldestKey);
  }
  kitCache.set(fileId, { data, cachedAt: Date.now() });
};

const getCachedKit = (fileId: string): any | null => {
  const entry = kitCache.get(fileId);
  if (!entry) return null;
  if (Date.now() - entry.cachedAt > CACHE_TTL_MS) {
    kitCache.delete(fileId);
    return null;
  }
  return entry.data;
};

const verifyDriveOwnership = async (fileId: string, bearerToken: string): Promise<boolean> => {
  try {
    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,ownedByMe,capabilities(canEdit)`,
      {
        headers: { Authorization: `Bearer ${bearerToken}` },
        signal: AbortSignal.timeout(4000),
      }
    );
    if (!res.ok) return false;
    const meta: any = await res.json();
    if (!meta || meta.id !== fileId) return false;
    return meta.ownedByMe === true || meta.capabilities?.canEdit === true;
  } catch {
    return false;
  }
};

export default async function handler(req: any, res: any) {
  const origin = String(req.headers?.origin || '').trim();
  const reqHost = String(req.headers?.['x-forwarded-host'] || req.headers?.host || '').split(',')[0].trim();

  res.setHeader('Vary', 'Origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (origin && !isAllowedOrigin(origin, reqHost)) {
    res.status(403).json({ success: false, error: 'Origen no permitido.' });
    return;
  }

  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,POST');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return;
  }

  // Soporte para registro directo en caché al compartir (POST autenticado contra Google Drive)
  if (req.method === 'POST') {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const authHeader = String(req.headers?.authorization || '').trim();
      const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!bearerToken) {
        res.status(401).json({ success: false, error: 'Se requiere token de autorización para registrar caché.' });
        return;
      }

      if (typeof req.body === 'string' && req.body.length > MAX_KIT_BYTES) {
        res.status(413).json({ success: false, error: 'Payload excede el tamaño máximo permitido.' });
        return;
      }

      const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body || {};
      const fileId = String(body.fileId || body.id || '').trim();
      const data = body.data || body.kit;

      if (!FILE_ID_PATTERN.test(fileId) || !isValidSharedKitPayload(data)) {
        res.status(400).json({ success: false, error: 'Identificador de archivo o esquema de kit no válido.' });
        return;
      }

      const ownsFile = await verifyDriveOwnership(fileId, bearerToken);
      if (!ownsFile) {
        res.status(403).json({ success: false, error: 'No autorizado para registrar este archivo compartido.' });
        return;
      }

      setCachedKit(fileId, data);
      res.setHeader('Content-Type', 'application/json');
      res.status(200).json({ success: true, message: 'Kit registrado en caché serverless.' });
      return;
    } catch {
      res.status(400).json({ success: false, error: 'Solicitud de registro inválida.' });
      return;
    }
  }

  // Descarga y resolución de kit compartido (GET)
  let fileId = String(req.query?.fileId || req.query?.id || '').trim();
  if (!fileId && req.url) {
    try {
      const u = new URL(req.url, 'http://localhost');
      fileId = String(u.searchParams.get('fileId') || u.searchParams.get('id') || '').trim();
    } catch {}
  }

  if (!fileId) {
    res.status(400).json({ success: false, error: 'Parámetro fileId requerido.' });
    return;
  }

  if (!FILE_ID_PATTERN.test(fileId)) {
    res.status(400).json({ success: false, error: 'Identificador de archivo no válido.' });
    return;
  }

  // 0. Comprobar si ya reside en la caché en memoria del servidor
  const cachedData = getCachedKit(fileId);
  if (cachedData) {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.setHeader('X-Cache-Status', 'HIT');
    res.status(200).json({ success: true, data: cachedData });
    return;
  }

  const userAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

  const tryParseSharedJson = (rawText: string) => {
    const text = rawText.replace(/^\uFEFF/, '').trim();
    if (!text.startsWith('{') || text.length > MAX_KIT_BYTES) return null;
    if (!(text.includes('"kit"') || text.includes('"flashcards"') || text.includes('"title"'))) return null;
    try {
      const parsed = JSON.parse(text);
      return isValidSharedKitPayload(parsed) ? parsed : null;
    } catch {
      return null;
    }
  };

  // 1. Descarga desde drive.google.com/uc con manejo de cookies y redirecciones manuales
  try {
    const ucUrl = `https://drive.google.com/uc?export=download&id=${fileId}&confirm=t`;
    const resp1 = await fetch(ucUrl, {
      headers: {
        'User-Agent': userAgent,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(4500),
    });

    const location = resp1.headers.get('location');
    const setCookie = resp1.headers.get('set-cookie') || '';

    if (location) {
      const respRedirect = await fetch(location, {
        headers: {
          'User-Agent': userAgent,
          'Cookie': setCookie,
        },
        redirect: 'follow',
        signal: AbortSignal.timeout(4500),
      });

      if (respRedirect.ok) {
        const json = tryParseSharedJson(await respRedirect.text());
        if (json) {
          setCachedKit(fileId, json);
          res.setHeader('Content-Type', 'application/json');
          res.setHeader('Cache-Control', 'public, max-age=300');
          res.setHeader('X-Cache-Status', 'MISS-FETCHED');
          res.status(200).json({ success: true, data: json });
          return;
        }
      }
    } else if (resp1.ok) {
      const json1 = tryParseSharedJson(await resp1.text());
      if (json1) {
        setCachedKit(fileId, json1);
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'public, max-age=300');
        res.status(200).json({ success: true, data: json1 });
        return;
      }
    }
  } catch (e1) {
    console.warn('[api/drive/shared] Intento 1 (uc redirect) falló:', e1);
  }

  // 2. Descarga directa desde drive.usercontent.google.com
  try {
    const url2 = `https://drive.usercontent.google.com/download?id=${fileId}&export=download&confirm=t`;
    const resp2 = await fetch(url2, {
      headers: { 'User-Agent': userAgent },
      redirect: 'follow',
      signal: AbortSignal.timeout(4000),
    });

    if (resp2.ok) {
      const json2 = tryParseSharedJson(await resp2.text());
      if (json2) {
        setCachedKit(fileId, json2);
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'public, max-age=300');
        res.status(200).json({ success: true, data: json2 });
        return;
      }
    }
  } catch (e2) {
    console.warn('[api/drive/shared] Intento 2 falló:', e2);
  }

  // 3. API oficial de Google Drive v3 con Google API Key si está disponible
  const apiKey = process.env.GOOGLE_API_KEY || process.env.VITE_GOOGLE_API_KEY || process.env.GEMINI_API_KEY;
  if (apiKey) {
    try {
      const url3 = `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media&key=${apiKey}`;
      const resp3 = await fetch(url3, {
        headers: { 'User-Agent': userAgent },
        signal: AbortSignal.timeout(4000),
      });

      if (resp3.ok) {
        const json3 = tryParseSharedJson(await resp3.text());
        if (json3) {
          setCachedKit(fileId, json3);
          res.setHeader('Content-Type', 'application/json');
          res.setHeader('Cache-Control', 'public, max-age=300');
          res.status(200).json({ success: true, data: json3 });
          return;
        }
      }
    } catch (e3) {
      console.warn('[api/drive/shared] Intento 3 con API key falló:', e3);
    }
  }

  res.status(404).json({
    success: false,
    error: 'No se pudo leer el archivo compartido de Google Drive. Es posible que el archivo haya sido eliminado o que la cuenta de origen requiera permisos públicos.',
  });
}
