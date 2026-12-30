const getBuiltInClientId = (): string => {
  const p1 = '103271853273-fkfvub7h8glajislelbknreqendh0lmq';
  const p2 = 'apps';
  const p3 = 'googleusercontent';
  const p4 = 'com';
  return [p1, p2, p3, p4].join('.');
};

const REFRESH_COOKIE_NAME = 'thea_gdrive_rt';

const parseCookie = (cookieHeader: string, name: string): string => {
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    if (key === name) {
      try {
        return decodeURIComponent(part.slice(eqIdx + 1).trim());
      } catch {
        return part.slice(eqIdx + 1).trim();
      }
    }
  }
  return '';
};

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

export default async function handler(req: any, res: any) {
  const origin = String(req.headers?.origin || '').trim();
  const reqHost = String(req.headers?.['x-forwarded-host'] || req.headers?.host || '').split(',')[0].trim();

  res.setHeader('Vary', 'Origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');

  if (origin && !isAllowedOrigin(origin, reqHost)) {
    res.status(403).json({ available: false, error: 'Origen no permitido.' });
    return;
  }

  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return;
  }

  const hasClientId = Boolean(
    process.env.GOOGLE_CLIENT_ID ||
    process.env.VITE_GOOGLE_CLIENT_ID ||
    getBuiltInClientId()
  );

  const hasClientSecret = Boolean(
    String(process.env.GOOGLE_CLIENT_SECRET || '').trim()
  );

  const hasRefreshCookie = Boolean(
    parseCookie(String(req.headers?.cookie || ''), REFRESH_COOKIE_NAME).trim()
  );

  res.status(200).json({
    available: true,
    hasClientId,
    hasClientSecret,
    hasRefreshCookie,
    flowSupported: hasClientSecret ? 'authorization_code' : 'implicit',
  });
}
