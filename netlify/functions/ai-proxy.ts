const ALLOWED_HOSTS = new Set([
  'ollama.com',
  'api.groq.com',
  'api.x.ai',
  'grok.com',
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

const isAllowedOrigin = (origin: string | null, reqHost: string | null): boolean => {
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

const buildCorsHeaders = (origin: string | null, reqHost: string | null): Record<string, string> => {
  const headers: Record<string, string> = {
    'Vary': 'Origin',
    'X-Content-Type-Options': 'nosniff',
  };
  if (origin && isAllowedOrigin(origin, reqHost)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return headers;
};

const safeResponseContentType = (rawType: string | null): string => {
  const normalized = String(rawType || '').split(';')[0].trim().toLowerCase();
  if (normalized === 'application/json' || normalized === 'text/event-stream' || normalized === 'text/plain') {
    return rawType || normalized;
  }
  return 'application/json; charset=utf-8';
};

export default async (req: Request) => {
  const origin = req.headers.get('origin');
  const reqHost = req.headers.get('x-forwarded-host') || req.headers.get('host');
  const corsHeaders = buildCorsHeaders(origin, reqHost);

  if (origin && !isAllowedOrigin(origin, reqHost)) {
    return new Response(JSON.stringify({ error: 'Origen no permitido' }), {
      status: 403,
      headers: { 'Content-Type': 'application/json', ...corsHeaders },
    });
  }

  if (req.method === 'OPTIONS') {
    return new Response(null, {
      status: 200,
      headers: {
        ...corsHeaders,
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-API-Key, X-Goog-API-Key',
      },
    });
  }

  if (req.method !== 'POST') {
    return new Response('Method Not Allowed', { status: 405, headers: corsHeaders });
  }

  try {
    const body = await req.json();
    const { url, method, data, headers } = body || {};
    const targetUrl = String(url || 'https://ollama.com/v1/chat/completions').trim();

    let parsed: URL;
    try {
      parsed = new URL(targetUrl);
    } catch {
      return new Response(JSON.stringify({ error: 'URL inválida' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json', ...corsHeaders },
      });
    }

    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
      return new Response(JSON.stringify({ error: 'URL no permitida' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json', ...corsHeaders },
      });
    }

    if (!ALLOWED_HOSTS.has(parsed.hostname.toLowerCase())) {
      return new Response(JSON.stringify({ error: 'Host no permitido' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json', ...corsHeaders },
      });
    }

    const safeMethod = String(method || 'POST').toUpperCase() === 'GET' ? 'GET' : 'POST';
    const cleanHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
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
      return new Response(JSON.stringify({ error: 'Redirección upstream no permitida' }), {
        status: 502,
        headers: { 'Content-Type': 'application/json', ...corsHeaders },
      });
    }

    const resText = await targetRes.text();
    return new Response(resText, {
      status: targetRes.status,
      headers: {
        'Content-Type': safeResponseContentType(targetRes.headers.get('content-type')),
        ...corsHeaders,
      },
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return new Response(JSON.stringify({ error: msg }), {
      status: 502,
      headers: {
        'Content-Type': 'application/json',
        ...corsHeaders,
      },
    });
  }
};
