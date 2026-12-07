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

const safeWebUrl = (raw: unknown, fallback: string): string => {
  if (typeof raw === 'string') {
    try {
      const u = new URL(raw.trim());
      if (u.protocol === 'https:' || u.protocol === 'http:') return u.toString();
    } catch {}
  }
  return fallback;
};

export default async function handler(req: any, res: any) {
  const origin = String(req.headers?.origin || '').trim();
  const reqHost = String(req.headers?.['x-forwarded-host'] || req.headers?.host || '').split(',')[0].trim();

  res.setHeader('Vary', 'Origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (origin && !isAllowedOrigin(origin, reqHost)) {
    res.status(403).json({ error: 'Origen no permitido', results: [] });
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

  let query = '';
  try {
    if (req.method === 'GET') {
      query = String(req.query?.q || '').trim();
    } else if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body;
      query = String(body?.query || body?.q || '').trim();
    } else {
      res.status(405).json({ error: 'Method Not Allowed', results: [] });
      return;
    }
  } catch {
    res.status(400).json({ error: 'JSON inválido', results: [] });
    return;
  }

  if (!query || query.length > 200) {
    res.status(400).json({ error: 'Query parameter required (max 200 chars)', results: [] });
    return;
  }

  try {
    const searchParam = encodeURIComponent(query);
    const ddgHome = await fetch(`https://duckduckgo.com/?q=${searchParam}`, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36' },
      signal: AbortSignal.timeout(8000),
    });
    const html = await ddgHome.text();
    const vqdMatch = html.match(/vqd=['"]?([0-9-]+)/);

    if (vqdMatch) {
      const vqd = vqdMatch[1];
      const imgRes = await fetch(
        `https://duckduckgo.com/i.js?l=es-es&o=json&q=${searchParam}&vqd=${encodeURIComponent(vqd)}`,
        {
          headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36' },
          signal: AbortSignal.timeout(8000),
        }
      );

      if (imgRes.ok) {
        const data: any = await imgRes.json();
        if (Array.isArray(data?.results) && data.results.length > 0) {
          const valid = data.results.filter((r: any) =>
            r.image &&
            typeof r.image === 'string' &&
            r.image.startsWith('https://') &&
            !r.image.includes('favicon') &&
            !r.image.includes('1x1') &&
            !r.image.includes('pixel')
          );

          if (valid.length > 0) {
            const results = valid.slice(0, 6).map((r: any) => {
              const safeSrcUrl = safeWebUrl(r.url, r.image);
              let sourceHost = '';
              try {
                sourceHost = new URL(safeSrcUrl).hostname.replace(/^www\./, '');
              } catch {
                sourceHost = 'Web';
              }
              return {
                imageUrl: r.image,
                sourceUrl: safeSrcUrl,
                title: String(r.title || query).slice(0, 200),
                caption: String(r.title || query).slice(0, 200),
                sourceName: sourceHost,
              };
            });

            res.status(200).json({ results });
            return;
          }
        }
      }
    }

    res.status(200).json({ results: [] });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(502).json({ results: [], error: msg });
  }
}
