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
    try {
      const ddgHome = await fetch(`https://duckduckgo.com/?q=${searchParam}`, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36' },
        signal: AbortSignal.timeout(5000),
      });
      const html = await ddgHome.text();
      const vqdMatch = html.match(/vqd=['"]?([0-9-]+)/);

      if (vqdMatch) {
        const vqd = vqdMatch[1];
        const imgRes = await fetch(
          `https://duckduckgo.com/i.js?l=es-es&o=json&q=${searchParam}&vqd=${encodeURIComponent(vqd)}`,
          {
            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36' },
            signal: AbortSignal.timeout(5000),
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
    } catch (ddgErr) {
      console.warn('[api/image-search] DuckDuckGo falló, continuando con Wikimedia/Wikipedia:', ddgErr);
    }

    // Fallback 1: Wikimedia Commons API (imágenes educativas reales, CC/dominio público, fiable desde Vercel)
    try {
      const wikiUrl = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrlimit=12&gsrsearch=${encodeURIComponent(query)}&prop=imageinfo&iiprop=url|mime|size&iiurlwidth=1200&format=json`;
      const wikiRes = await fetch(wikiUrl, {
        headers: { 'User-Agent': 'ContraRelojStudy/1.0 (https://contrareloj-study-ynjt.vercel.app)' },
        signal: AbortSignal.timeout(7000),
      });
      if (wikiRes.ok) {
        const wikiData: any = await wikiRes.json();
        const pages = Object.values(wikiData?.query?.pages || {}) as any[];
        const wikiResults = pages
          .map((p: any) => {
            const info = p?.imageinfo?.[0];
            if (!info) return null;
            const mime = String(info.mime || '').toLowerCase();
            if (!/^image\/(jpeg|png|webp)$/.test(mime)) return null;
            if ((info.width || 0) < 250 || (info.height || 0) < 180) return null;
            const imgUrl = safeWebUrl(info.thumburl || info.url, '');
            if (!imgUrl || !imgUrl.startsWith('https://')) return null;
            const pageUrl = safeWebUrl(info.descriptionurl || info.url, imgUrl);
            const cleanTitle = String(p.title || query).replace(/^File:/i, '').replace(/\.[^/.]+$/, '').replace(/_/g, ' ').slice(0, 200);
            return {
              imageUrl: imgUrl,
              sourceUrl: pageUrl,
              title: cleanTitle,
              caption: cleanTitle,
              sourceName: 'commons.wikimedia.org',
            };
          })
          .filter((item): item is NonNullable<typeof item> => Boolean(item))
          .slice(0, 6);
        if (wikiResults.length > 0) {
          res.status(200).json({ results: wikiResults });
          return;
        }
      }
    } catch {}

    // Fallback 2: Wikipedia ES pageimages
    try {
      const wpUrl = `https://es.wikipedia.org/w/api.php?action=query&generator=search&gsrlimit=8&gsrsearch=${encodeURIComponent(query)}&prop=pageimages|info&piprop=thumbnail&pithumbsize=1000&inprop=url&format=json`;
      const wpRes = await fetch(wpUrl, {
        headers: { 'User-Agent': 'ContraRelojStudy/1.0 (https://contrareloj-study-ynjt.vercel.app)' },
        signal: AbortSignal.timeout(6000),
      });
      if (wpRes.ok) {
        const wpData: any = await wpRes.json();
        const pages = Object.values(wpData?.query?.pages || {}) as any[];
        const wpResults = pages
          .map((p: any) => {
            const thumb = p?.thumbnail?.source;
            if (!thumb || typeof thumb !== 'string' || !thumb.startsWith('https://')) return null;
            if (/\.svg/i.test(thumb)) return null;
            const title = String(p.title || query).slice(0, 200);
            const pageUrl = safeWebUrl(p.fullurl, thumb);
            return {
              imageUrl: thumb,
              sourceUrl: pageUrl,
              title,
              caption: title,
              sourceName: 'es.wikipedia.org',
            };
          })
          .filter((item): item is NonNullable<typeof item> => Boolean(item))
          .slice(0, 6);
        if (wpResults.length > 0) {
          res.status(200).json({ results: wpResults });
          return;
        }
      }
    } catch {}

    res.status(200).json({ results: [] });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(502).json({ results: [], error: msg });
  }
}
