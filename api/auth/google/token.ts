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

const resolveGoogleSubject = async (accessToken: string, idToken?: string): Promise<string> => {
  if (idToken && typeof idToken === 'string') {
    const parts = idToken.split('.');
    if (parts.length >= 2) {
      try {
        const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
        const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
        const payload = JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
        if (typeof payload?.sub === 'string' && payload.sub.trim()) {
          return payload.sub.trim();
        }
      } catch {}
    }
  }
  if (!accessToken) return '';
  try {
    const infoRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(4000),
    });
    if (!infoRes.ok) return '';
    const info: any = await infoRes.json();
    return typeof info?.sub === 'string' ? info.sub.trim() : '';
  } catch {
    return '';
  }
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

const isAllowedRedirectUri = (redirectUri: string, reqHost: string): boolean => {
  if (redirectUri === 'postmessage') return true;
  try {
    const u = new URL(redirectUri);
    return isAllowedOrigin(u.origin, reqHost);
  } catch {
    return false;
  }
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
  res.setHeader('Access-Control-Allow-Methods', 'POST,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return;
  }

  if (req.method === 'DELETE') {
    res.setHeader('Set-Cookie', buildClearRefreshCookieHeader(isSecure));
    res.status(200).json({ success: true });
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ success: false, error: 'Method Not Allowed' });
    return;
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    const code = String(body.code || '').trim();
    const redirectUri = String(body.redirect_uri || 'postmessage').trim();

    if (!isAllowedRedirectUri(redirectUri, reqHost)) {
      res.status(400).json({ success: false, error: 'redirect_uri no permitido.' });
      return;
    }

    const clientId = String(
      process.env.GOOGLE_CLIENT_ID ||
      process.env.VITE_GOOGLE_CLIENT_ID ||
      getBuiltInClientId()
    ).trim();

    const clientSecret = String(process.env.GOOGLE_CLIENT_SECRET || '').trim();

    if (!code) {
      res.status(400).json({ success: false, error: 'El código de autorización es requerido.' });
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
        error: 'El intercambio OAuth en servidor no está configurado; usa el flujo implícito de Google.'
      });
      return;
    }

    const params = new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code'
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
      const errorMsg = data.error_description || data.error || 'Error canjeando código con Google OAuth.';
      res.status(googleRes.status || 400).json({ success: false, error: errorMsg });
      return;
    }

    const cookieHeader = String(req.headers?.cookie || '');
    const existingCookieRt = parseCookie(cookieHeader, REFRESH_COOKIE_NAME).trim();
    const existingCookieSub = parseCookie(cookieHeader, REFRESH_SUB_COOKIE_NAME).trim();
    const currentSub = await resolveGoogleSubject(String(data.access_token || ''), data.id_token);

    let effectiveRt = '';
    if (typeof data.refresh_token === 'string' && data.refresh_token.trim()) {
      effectiveRt = data.refresh_token.trim();
      const cookies = [buildRefreshCookieHeader(effectiveRt, isSecure)];
      if (currentSub) {
        cookies.push(buildRefreshSubCookieHeader(currentSub, isSecure));
      } else {
        cookies.push(
          `${REFRESH_SUB_COOKIE_NAME}=; HttpOnly; Path=/api/auth/google; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; SameSite=Lax${isSecure ? '; Secure' : ''}`
        );
      }
      res.setHeader('Set-Cookie', cookies);
    } else if (existingCookieRt && currentSub && existingCookieSub && currentSub === existingCookieSub) {
      effectiveRt = existingCookieRt;
      res.setHeader('Set-Cookie', [
        buildRefreshCookieHeader(effectiveRt, isSecure),
        buildRefreshSubCookieHeader(currentSub, isSecure),
      ]);
    } else if (existingCookieRt) {
      // Cuenta distinta o sin verificación de identidad `sub`: jamás reutilizar el refresh token previo
      res.setHeader('Set-Cookie', buildClearRefreshCookieHeader(isSecure));
    }
    const hasRefresh = Boolean(effectiveRt);

    res.status(200).json({
      success: true,
      access_token: data.access_token,
      has_refresh_token: hasRefresh,
      expires_in: data.expires_in || 3600,
      scope: data.scope || '',
      token_type: data.token_type || 'Bearer'
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(500).json({ success: false, error: message });
  }
}
