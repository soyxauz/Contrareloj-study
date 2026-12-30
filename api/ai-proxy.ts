const ALLOWED_HOSTS = new Set([
  'api.groq.com',
  'api.x.ai',
  'grok.com',
  'ollama.com',
  'generativelanguage.googleapis.com',
  'api.cerebras.ai',
  'api.mistral.ai',
  'openrouter.ai',
  'api.openai.com',
  'api.deepseek.com',
  'api.anthropic.com',
]);

const ALLOWED_REQUEST_HEADERS = new Set([
  'authorization',
  'content-type',
  'accept',
  'x-api-key',
  'x-goog-api-key',
  'anthropic-version',
  'http-referer',
  'x-title',
]);

const isAllowedOrigin = (origin: string, reqHost: string): boolean => {
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    const isProd = process.env.VERCEL_ENV === 'production' || process.env.NODE_ENV === 'production';
    const extraOrigins = String(process.env.ALLOWED_ORIGINS || '')
      .split(',')
      .map(s => s.trim())
      .filter(Boolean);
    if (extraOrigins.includes(parsed.origin)) return true;
    if (reqHost && parsed.host === reqHost && (parsed.protocol === 'https:' || (!isProd && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')))) {
      return true;
    }
    if (parsed.protocol === 'https:') {
      if (parsed.hostname === 'contrareloj-study-ynjt.vercel.app') return true;
      if (/^(?:www\.)?contrareloj\.study$/i.test(parsed.hostname)) return true;
    }
    if (!isProd && parsed.protocol === 'http:' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
};

const safeResponseContentType = (rawType: string | null): string => {
  const normalized = String(rawType || '').split(';')[0].trim().toLowerCase();
  if (normalized === 'application/json' || normalized === 'text/event-stream' || normalized === 'text/plain') {
    return rawType || normalized;
  }
  return 'application/json; charset=utf-8';
};

export default async function handler(req: any, res: any) {
  const origin = String(req.headers?.origin || '').trim();
  const reqHost = String(req.headers?.['x-forwarded-host'] || req.headers?.host || '').split(',')[0].trim();

  res.setHeader('Vary', 'Origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');

  if (origin && !isAllowedOrigin(origin, reqHost)) {
    res.status(403).json({ error: 'Origen no permitido' });
    return;
  }

  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
  }
  res.setHeader('Access-Control-Allow-Methods', 'OPTIONS,POST');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-API-Key, X-Goog-API-Key');

  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method Not Allowed' });
    return;
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    const { url, method, data, headers } = body || {};
    const targetUrl = String(url || '').trim();
    if (!targetUrl) {
      res.status(400).json({ error: 'URL de destino requerida' });
      return;
    }

    let parsed: URL;
    try {
      parsed = new URL(targetUrl);
    } catch {
      res.status(400).json({ error: 'URL inválida' });
      return;
    }

    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
      res.status(400).json({ error: 'URL no permitida' });
      return;
    }

    if (!ALLOWED_HOSTS.has(parsed.hostname.toLowerCase())) {
      res.status(403).json({ error: 'Host no permitido' });
      return;
    }

    const safeMethod = String(method || 'POST').toUpperCase() === 'GET' ? 'GET' : 'POST';
    const cleanHeaders: Record<string, string> = {
      'content-type': 'application/json',
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    };

    if (headers && typeof headers === 'object' && !Array.isArray(headers)) {
      for (const [k, v] of Object.entries(headers as Record<string, unknown>)) {
        const lower = k.toLowerCase().trim();
        if (ALLOWED_REQUEST_HEADERS.has(lower) && typeof v === 'string') {
          cleanHeaders[lower] = v.replace(/[\r\n]+/g, ' ').trim();
        }
      }
    }

    const targetRes = await fetch(parsed.toString(), {
      method: safeMethod,
      headers: cleanHeaders,
      body: safeMethod === 'GET' ? undefined : (data ? JSON.stringify(data) : undefined),
      redirect: 'manual',
      signal: AbortSignal.timeout(45000),
    });

    if (targetRes.status >= 300 && targetRes.status < 400) {
      res.status(502).json({ error: 'Redirección upstream no permitida' });
      return;
    }

    const resText = await targetRes.text();
    res.status(targetRes.status);
    res.setHeader('Content-Type', safeResponseContentType(targetRes.headers.get('content-type')));
    res.send(resText);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(502).json({ error: msg });
  }
}
