const getBuiltInClientId = (): string => {
  const p1 = '103271853273-fkfvub7h8glajislelbknreqendh0lmq';
  const p2 = 'apps';
  const p3 = 'googleusercontent';
  const p4 = 'com';
  return [p1, p2, p3, p4].join('.');
};

const REFRESH_COOKIE_NAME = 'thea_gdrive_rt';
const REFRESH_SUB_COOKIE_NAME = 'thea_gdrive_rt_sub';
const REFRESH_COOKIE_MAX_AGE = 15552000;

const buildRefreshCookieHeader = (token: string, isSecure: boolean): string => {
  const expiresAt = new Date(Date.now() + REFRESH_COOKIE_MAX_AGE * 1000).toUTCString();
  return `${REFRESH_COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; Path=/api/auth/google; Max-Age=${REFRESH_COOKIE_MAX_AGE}; Expires=${expiresAt}; SameSite=Lax${isSecure ? '; Secure' : ''}`;
};

const buildRefreshSubCookieHeader = (sub: string, isSecure: boolean): string => {
  const expiresAt = new Date(Date.now() + REFRESH_COOKIE_MAX_AGE * 1000).toUTCString();
  return `${REFRESH_SUB_COOKIE_NAME}=${encodeURIComponent(sub)}; HttpOnly; Path=/api/auth/google; Max-Age=${REFRESH_COOKIE_MAX_AGE}; Expires=${expiresAt}; SameSite=Lax${isSecure ? '; Secure' : ''}`;
};

const buildClearRefreshCookieHeader = (isSecure: boolean): string[] => [
  `${REFRESH_COOKIE_NAME}=; HttpOnly; Path=/api/auth/google; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; SameSite=Lax${isSecure ? '; Secure' : ''}`,
  `${REFRESH_SUB_COOKIE_NAME}=; HttpOnly; Path=/api/auth/google; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; SameSite=Lax${isSecure ? '; Secure' : ''}`,
];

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
  const isSecure = req.headers?.['x-forwarded-proto'] === 'https' || (!reqHost.startsWith('localhost') && !reqHost.startsWith('127.0.0.1'));

  res.setHeader('Vary', 'Origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');

  if (origin && !isAllowedOrigin(origin, reqHost)) {
    res.status(403).json({ success: false, error: 'Origen no permitido.' });
    return;
  }

  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  }
  res.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ success: false, error: 'Method Not Allowed' });
    return;
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    const cookieHeader = String(req.headers?.cookie || '');
    const cookieToken = parseCookie(cookieHeader, REFRESH_COOKIE_NAME).trim();
    const cookieSub = parseCookie(cookieHeader, REFRESH_SUB_COOKIE_NAME).trim();
    // Solo permitir migración de body.refresh_token cuando la petición tiene Origin permitido y NO existe cookie HttpOnly
    const canAcceptLegacyBody = Boolean(origin && isAllowedOrigin(origin, reqHost));
    const refreshToken = String(cookieToken || (canAcceptLegacyBody ? body.refresh_token : '') || '').trim();

    const clientId = String(
      process.env.GOOGLE_CLIENT_ID ||
      process.env.VITE_GOOGLE_CLIENT_ID ||
      getBuiltInClientId()
    ).trim();

    const clientSecret = String(process.env.GOOGLE_CLIENT_SECRET || '').trim();

    if (!refreshToken) {
      res.status(401).json({ success: false, code: 'MISSING_REFRESH_TOKEN', error: 'El refresh_token es requerido.' });
      return;
    }

    if (!clientId) {
      res.status(400).json({ success: false, error: 'El Google Client ID no está configurado.' });
      return;
    }

    if (!clientSecret) {
      res.status(503).json({
        success: false,
        code: 'SERVER_OAUTH_UNCONFIGURED',
        error: 'El refresco OAuth en servidor no está configurado.'
      });
      return;
    }

    const params = new URLSearchParams({
      refresh_token: refreshToken,
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: 'refresh_token'
    });

    const googleRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Accept': 'application/json'
      },
      body: params.toString(),
      signal: AbortSignal.timeout(10000),
    });

    const data: any = await googleRes.json();

    if (!googleRes.ok || data.error) {
      const errorMsg = data.error_description || data.error || 'Error renovando access_token con Google OAuth.';
      const googleError = String(data.error || '').toLowerCase();
      const isRevoked =
        googleError === 'invalid_grant' ||
        googleError === 'unauthorized_client' ||
        googleRes.status === 401;

      if (isRevoked) {
        res.setHeader('Set-Cookie', buildClearRefreshCookieHeader(isSecure));
        res.status(401).json({
          success: false,
          code: 'REFRESH_TOKEN_REVOKED',
          google_error: googleError,
          error: errorMsg,
        });
        return;
      }

      const transientStatus = googleRes.status >= 500 ? 503 : (googleRes.status || 503);
      res.status(transientStatus).json({
        success: false,
        code: 'TRANSIENT_REFRESH_ERROR',
        google_error: googleError,
        error: errorMsg,
      });
      return;
    }

    const nextRt = String(data.refresh_token || refreshToken).trim();
    if (nextRt) {
      const cookies = [buildRefreshCookieHeader(nextRt, isSecure)];
      if (cookieSub) {
        cookies.push(buildRefreshSubCookieHeader(cookieSub, isSecure));
      }
      res.setHeader('Set-Cookie', cookies);
    }

    res.status(200).json({
      success: true,
      access_token: data.access_token,
      has_refresh_token: true,
      expires_in: data.expires_in || 3600,
      scope: data.scope || '',
      token_type: data.token_type || 'Bearer'
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(503).json({
      success: false,
      code: 'TRANSIENT_REFRESH_ERROR',
      error: message,
    });
  }
}
