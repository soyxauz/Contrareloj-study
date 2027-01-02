import { createReadStream, readFileSync } from 'node:fs'
import { createRequire } from 'module'
import type { IncomingMessage, ServerResponse } from 'http'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv, type Plugin } from 'vite'

const require = createRequire(import.meta.url)

// Usar el mismo motor y worker que la versión instalada de Tesseract.
// Las URL locales deben coincidir en desarrollo, vista previa y producción.
function localOcrAssets(): Plugin {
  const fromTesseract = createRequire(require.resolve('tesseract.js'))
  const files = new Map([['/tesseract/worker.min.js', require.resolve('tesseract.js/dist/worker.min.js')]])
  for (const lang of ['spa', 'eng']) {
    const name = lang + '.traineddata.gz'
    files.set('/tesseract/' + name, require.resolve('@tesseract.js-data/' + lang + '/4.0.0_best_int/' + name))
  }
  for (const variant of ['lstm', 'simd-lstm', 'relaxedsimd-lstm']) {
    const name = 'tesseract-core-' + variant + '.wasm.js'
    files.set('/tesseract/' + name, fromTesseract.resolve('tesseract.js-core/' + name))
  }
  return {
    name: 'local-ocr-assets',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = files.get(req.url?.split('?')[0] || '')
        if (!path || (req.method !== 'GET' && req.method !== 'HEAD')) return next()
        res.setHeader('Content-Type', path.endsWith('.gz') ? 'application/gzip' : 'text/javascript; charset=utf-8')
        if (req.method === 'HEAD') return res.end()
        createReadStream(path).on('error', next).pipe(res)
      })
    },
    generateBundle() {
      for (const [url, path] of files) {
        this.emitFile({ type: 'asset', fileName: url.slice(1), source: readFileSync(path) })
      }
    },
  }
}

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

function buildDevRefreshCookieHeader(token: string, isSecure: boolean): string {
  const expiresAt = new Date(Date.now() + REFRESH_COOKIE_MAX_AGE * 1000).toUTCString();
  return `${REFRESH_COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; Path=/api/auth/google; Max-Age=${REFRESH_COOKIE_MAX_AGE}; Expires=${expiresAt}; SameSite=Lax${isSecure ? '; Secure' : ''}`;
}

function buildDevRefreshSubCookieHeader(sub: string, isSecure: boolean): string {
  const expiresAt = new Date(Date.now() + REFRESH_COOKIE_MAX_AGE * 1000).toUTCString();
  return `${REFRESH_SUB_COOKIE_NAME}=${encodeURIComponent(sub)}; HttpOnly; Path=/api/auth/google; Max-Age=${REFRESH_COOKIE_MAX_AGE}; Expires=${expiresAt}; SameSite=Lax${isSecure ? '; Secure' : ''}`;
}

function buildDevClearRefreshCookieHeader(isSecure: boolean): string[] {
  return [
    `${REFRESH_COOKIE_NAME}=; HttpOnly; Path=/api/auth/google; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; SameSite=Lax${isSecure ? '; Secure' : ''}`,
    `${REFRESH_SUB_COOKIE_NAME}=; HttpOnly; Path=/api/auth/google; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; SameSite=Lax${isSecure ? '; Secure' : ''}`,
  ];
}

async function resolveDevGoogleSubject(accessToken: string, idToken?: string): Promise<string> {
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
}
const MAX_PROXY_BODY_BYTES = 4 * 1024 * 1024;
const MAX_CACHE_ENTRIES = 200;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const FILE_ID_PATTERN = /^[-_a-zA-Z0-9]{15,70}$/;
const ALLOWED_AI_HOSTS = new Set([
  'api.groq.com',
  'api.x.ai',
  'grok.com',
  'ollama.com',
  'generativelanguage.googleapis.com',
  'api.openai.com',
  'api.anthropic.com',
  'openrouter.ai',
  'api.cerebras.ai',
  'api.mistral.ai',
  'api.deepseek.com',
]);
const ALLOWED_AI_REQUEST_HEADERS = new Set([
  'authorization',
  'content-type',
  'accept',
  'x-api-key',
  'x-goog-api-key',
  'anthropic-version',
  'http-referer',
  'x-title',
]);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function isAllowedDevOrigin(origin: string, reqHost: string): boolean {
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    if (reqHost && parsed.host === reqHost && (parsed.protocol === 'https:' || parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')) {
      return true;
    }
    if (parsed.protocol === 'http:' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')) {
      return true;
    }
    if (parsed.protocol === 'https:') {
      if (parsed.hostname === 'contrareloj-study-ynjt.vercel.app') return true;
      if (/^(?:www\.)?contrareloj\.study$/i.test(parsed.hostname)) return true;
    }
  } catch {
    return false;
  }
  return false;
}

function applyDevCors(
  req: IncomingMessage,
  res: ServerResponse,
  methods: string,
  allowCredentials = false
): boolean {
  const origin = String(req.headers.origin || '').trim();
  const reqHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();

  res.setHeader('Vary', 'Origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (origin && !isAllowedDevOrigin(origin, reqHost)) {
    res.statusCode = 403;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'Origen no permitido.' }));
    return false;
  }

  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    if (allowCredentials) {
      res.setHeader('Access-Control-Allow-Credentials', 'true');
    }
  }
  res.setHeader('Access-Control-Allow-Methods', methods);
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-API-Key, X-Goog-API-Key');
  return true;
}

function parseCookieValue(cookieHeader: string, name: string): string {
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    if (part.slice(0, eqIdx).trim() === name) {
      try {
        return decodeURIComponent(part.slice(eqIdx + 1).trim());
      } catch {
        return part.slice(eqIdx + 1).trim();
      }
    }
  }
  return '';
}

function readBoundedBody(req: IncomingMessage, maxBytes: number): Promise<string> {
  return new Promise((resolve, reject) => {
    let totalBytes = 0;
    const chunks: Buffer[] = [];
    let settled = false;
    req.on('data', (chunk: Buffer | string) => {
      if (settled) return;
      const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf-8') : chunk;
      totalBytes += buf.length;
      if (totalBytes > maxBytes) {
        settled = true;
        reject(new Error('PAYLOAD_TOO_LARGE'));
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => {
      if (!settled) {
        settled = true;
        resolve(Buffer.concat(chunks).toString('utf-8'));
      }
    });
    req.on('error', (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
  });
}

function hasForbiddenPrototypeKey(value: unknown, depth = 0): boolean {
  if (depth > 8 || !value || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some(item => hasForbiddenPrototypeKey(item, depth + 1));
  for (const key of Object.keys(value as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(key)) return true;
    if (hasForbiddenPrototypeKey((value as Record<string, unknown>)[key], depth + 1)) return true;
  }
  return false;
}

function isValidSharedKitPayload(payload: unknown): boolean {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false;
  if (hasForbiddenPrototypeKey(payload)) return false;
  try {
    if (JSON.stringify(payload).length > MAX_PROXY_BODY_BYTES) return false;
  } catch {
    return false;
  }
  const obj = payload as Record<string, any>;
  const kit = obj.kit && typeof obj.kit === 'object' ? obj.kit : obj;
  if (!kit || typeof kit.title !== 'string' || !kit.title.trim()) return false;
  if (kit.questions !== undefined && !Array.isArray(kit.questions)) return false;
  if (kit.flashcards !== undefined && !Array.isArray(kit.flashcards)) return false;
  return true;
}

function safeResponseContentType(rawType: string | null): string {
  const normalized = String(rawType || '').split(';')[0].trim().toLowerCase();
  if (normalized === 'application/json' || normalized === 'text/event-stream' || normalized === 'text/plain') {
    return rawType || normalized;
  }
  return 'application/json; charset=utf-8';
}

function googleAuthPlugin(env: Record<string, string>): Plugin {
  return {
    name: 'google-auth-proxy',
    configureServer(server) {
      server.middlewares.use('/api/auth/google', async (req, res, next) => {
        if (!applyDevCors(req, res, 'GET,POST,DELETE,OPTIONS', true)) return;
        res.setHeader('Cache-Control', 'no-store');

        const url = req.url || '';
        const parsedUrl = new URL(url, 'http://localhost');
        const pathname = parsedUrl.pathname;

        if (req.method === 'OPTIONS') {
          res.statusCode = 200;
          res.end();
          return;
        }

        const isSecure = req.headers['x-forwarded-proto'] === 'https';

        if (pathname === '/status' || pathname === '') {
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json');
          const hasClientId = Boolean(
            env.GOOGLE_CLIENT_ID ||
            env.VITE_GOOGLE_CLIENT_ID ||
            process.env.GOOGLE_CLIENT_ID ||
            process.env.VITE_GOOGLE_CLIENT_ID ||
            getBuiltInClientId()
          );
          const hasClientSecret = Boolean(
            String(env.GOOGLE_CLIENT_SECRET || process.env.GOOGLE_CLIENT_SECRET || '').trim()
          );
          const hasRefreshCookie = Boolean(
            parseCookieValue(String(req.headers.cookie || ''), REFRESH_COOKIE_NAME).trim()
          );
          res.end(JSON.stringify({
            available: true,
            hasClientId,
            hasClientSecret,
            hasRefreshCookie,
            flowSupported: hasClientSecret ? 'authorization_code' : 'implicit'
          }));
          return;
        }

        if (pathname === '/token' && req.method === 'DELETE') {
          res.setHeader('Set-Cookie', buildDevClearRefreshCookieHeader(isSecure));
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ success: true }));
          return;
        }

        if (pathname === '/token' && req.method === 'POST') {
          try {
            const body = await readBoundedBody(req, 65536);
            const data = body ? JSON.parse(body) : {};
            const code = String(data.code || '').trim();
            const redirectUri = String(data.redirect_uri || 'postmessage').trim();
            const reqHost = String(req.headers.host || '').split(',')[0].trim();
            if (redirectUri !== 'postmessage') {
              let validRedirect = false;
              try {
                validRedirect = isAllowedDevOrigin(new URL(redirectUri).origin, reqHost);
              } catch {}
              if (!validRedirect) {
                res.statusCode = 400;
                res.setHeader('Content-Type', 'application/json');
                res.end(JSON.stringify({ success: false, error: 'redirect_uri no permitido.' }));
                return;
              }
            }

            const clientId = String(
              env.GOOGLE_CLIENT_ID ||
              env.VITE_GOOGLE_CLIENT_ID ||
              process.env.GOOGLE_CLIENT_ID ||
              process.env.VITE_GOOGLE_CLIENT_ID ||
              getBuiltInClientId()
            ).trim();
            const clientSecret = String(
              env.GOOGLE_CLIENT_SECRET ||
              process.env.GOOGLE_CLIENT_SECRET ||
              ''
            ).trim();

            if (!code) {
              res.statusCode = 400;
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({ success: false, error: 'Código de autorización requerido.' }));
              return;
            }

            if (!clientId) {
              res.statusCode = 400;
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({ success: false, error: 'Client ID no configurado.' }));
              return;
            }

            if (!clientSecret) {
              res.statusCode = 503;
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({
                success: false,
                code: 'SERVER_OAUTH_UNCONFIGURED',
                error: 'El intercambio OAuth en servidor no está configurado.'
              }));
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

            const resJson: any = await googleRes.json();
            if (!googleRes.ok || resJson.error) {
              res.statusCode = googleRes.status || 400;
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({
                success: false,
                error: resJson.error_description || resJson.error || 'Error canjeando código con Google.',
              }));
              return;
            }

            const cookieHeader = String(req.headers.cookie || '');
            const existingCookieRt = parseCookieValue(cookieHeader, REFRESH_COOKIE_NAME).trim();
            const existingCookieSub = parseCookieValue(cookieHeader, REFRESH_SUB_COOKIE_NAME).trim();
            const currentSub = await resolveDevGoogleSubject(String(resJson.access_token || ''), resJson.id_token);

            let effectiveRt = '';
            if (typeof resJson.refresh_token === 'string' && resJson.refresh_token.trim()) {
              effectiveRt = resJson.refresh_token.trim();
              const cookies = [buildDevRefreshCookieHeader(effectiveRt, isSecure)];
              if (currentSub) {
                cookies.push(buildDevRefreshSubCookieHeader(currentSub, isSecure));
              } else {
                cookies.push(`${REFRESH_SUB_COOKIE_NAME}=; HttpOnly; Path=/api/auth/google; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; SameSite=Lax${isSecure ? '; Secure' : ''}`);
              }
              res.setHeader('Set-Cookie', cookies);
            } else if (existingCookieRt && currentSub && existingCookieSub && currentSub === existingCookieSub) {
              effectiveRt = existingCookieRt;
              res.setHeader('Set-Cookie', [
                buildDevRefreshCookieHeader(effectiveRt, isSecure),
                buildDevRefreshSubCookieHeader(currentSub, isSecure),
              ]);
            } else if (existingCookieRt) {
              res.setHeader('Set-Cookie', buildDevClearRefreshCookieHeader(isSecure));
            }

            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({
              success: true,
              access_token: resJson.access_token,
              has_refresh_token: Boolean(effectiveRt),
              expires_in: resJson.expires_in || 3600,
              scope: resJson.scope || '',
              token_type: resJson.token_type || 'Bearer'
            }));
          } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            res.statusCode = msg === 'PAYLOAD_TOO_LARGE' ? 413 : 500;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ success: false, error: msg }));
          }
          return;
        }

        if (pathname === '/refresh' && req.method === 'POST') {
          try {
            const body = await readBoundedBody(req, 65536);
            const data = body ? JSON.parse(body) : {};
            const cookieToken = parseCookieValue(String(req.headers.cookie || ''), REFRESH_COOKIE_NAME);
            const refreshToken = String(cookieToken || data.refresh_token || '').trim();
            const clientId = String(
              env.GOOGLE_CLIENT_ID ||
              env.VITE_GOOGLE_CLIENT_ID ||
              process.env.GOOGLE_CLIENT_ID ||
              process.env.VITE_GOOGLE_CLIENT_ID ||
              getBuiltInClientId()
            ).trim();
            const clientSecret = String(
              env.GOOGLE_CLIENT_SECRET ||
              process.env.GOOGLE_CLIENT_SECRET ||
              ''
            ).trim();

            if (!refreshToken) {
              res.statusCode = 401;
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({ success: false, code: 'MISSING_REFRESH_TOKEN', error: 'Refresh token requerido.' }));
              return;
            }

            if (!clientId) {
              res.statusCode = 400;
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({ success: false, error: 'Client ID no configurado.' }));
              return;
            }

            if (!clientSecret) {
              res.statusCode = 503;
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({ success: false, code: 'SERVER_OAUTH_UNCONFIGURED', error: 'Client Secret no configurado.' }));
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

            const resJson: any = await googleRes.json();
            if (!googleRes.ok || resJson.error) {
              const errorMsg = resJson.error_description || resJson.error || 'Error renovando access token con Google.';
              const googleError = String(resJson.error || '').toLowerCase();
              const isRevoked =
                googleError === 'invalid_grant' ||
                googleError === 'unauthorized_client' ||
                googleRes.status === 401;

              if (isRevoked) {
                res.setHeader('Set-Cookie', buildDevClearRefreshCookieHeader(isSecure));
                res.statusCode = 401;
                res.setHeader('Content-Type', 'application/json');
                res.end(JSON.stringify({
                  success: false,
                  code: 'REFRESH_TOKEN_REVOKED',
                  google_error: googleError,
                  error: errorMsg,
                }));
                return;
              }

              res.statusCode = googleRes.status >= 500 ? 503 : (googleRes.status || 503);
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({
                success: false,
                code: 'TRANSIENT_REFRESH_ERROR',
                google_error: googleError,
                error: errorMsg,
              }));
              return;
            }

            const nextRt = String(resJson.refresh_token || refreshToken).trim();
            if (nextRt) {
              res.setHeader('Set-Cookie', buildDevRefreshCookieHeader(nextRt, isSecure));
            }

            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({
              success: true,
              access_token: resJson.access_token,
              has_refresh_token: true,
              expires_in: resJson.expires_in || 3600,
              scope: resJson.scope || '',
              token_type: resJson.token_type || 'Bearer'
            }));
          } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            res.statusCode = msg === 'PAYLOAD_TOO_LARGE' ? 413 : 503;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ success: false, code: 'TRANSIENT_REFRESH_ERROR', error: msg }));
          }
          return;
        }

        next();
      });
    }
  };
}

function aiProxyPlugin(): Plugin {
  return {
    name: 'ai-proxy',
    configureServer(server) {
      server.middlewares.use('/api/ai-proxy', async (req, res) => {
        if (!applyDevCors(req, res, 'POST,OPTIONS')) return;
        res.setHeader('Cache-Control', 'no-store');

        if (req.method === 'OPTIONS') {
          res.statusCode = 200;
          res.end();
          return;
        }

        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end('Method Not Allowed');
          return;
        }

        try {
          const body = await readBoundedBody(req, MAX_PROXY_BODY_BYTES);
          const { url, headers, method, data } = JSON.parse(body || '{}');
          const targetUrl = String(url || '').trim();
          if (!targetUrl) {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: 'URL requerida' }));
            return;
          }

          let parsed: URL;
          try {
            parsed = new URL(targetUrl);
          } catch {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: 'URL inválida' }));
            return;
          }

          if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: 'URL o protocolo no permitido (solo HTTPS)' }));
            return;
          }

          if (!ALLOWED_AI_HOSTS.has(parsed.hostname.toLowerCase())) {
            res.statusCode = 403;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: 'Host no permitido por política de seguridad' }));
            return;
          }

          const safeMethod = String(method || 'POST').toUpperCase() === 'GET' ? 'GET' : 'POST';
          const cleanHeaders: Record<string, string> = {
            'content-type': 'application/json',
          };
          if (headers && typeof headers === 'object' && !Array.isArray(headers)) {
            for (const [k, v] of Object.entries(headers as Record<string, unknown>)) {
              const lower = k.toLowerCase().trim();
              if (ALLOWED_AI_REQUEST_HEADERS.has(lower) && typeof v === 'string') {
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
            res.statusCode = 502;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: 'Redirección upstream no permitida' }));
            return;
          }

          const resText = await targetRes.text();
          res.statusCode = targetRes.status;
          res.setHeader('Content-Type', safeResponseContentType(targetRes.headers.get('content-type')));
          res.end(resText);
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          res.statusCode = msg === 'PAYLOAD_TOO_LARGE' ? 413 : 502;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: msg }));
        }
      });
    },
  };
}

function edgeTtsPlugin(): Plugin {
  return {
    name: 'edge-tts',
    configureServer(server) {
      server.middlewares.use('/api/edge-tts', async (req, res) => {
        if (!applyDevCors(req, res, 'POST,OPTIONS')) return;
        res.setHeader('Cache-Control', 'no-store');

        if (req.method === 'OPTIONS') {
          res.statusCode = 200;
          res.end();
          return;
        }

        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end('Method Not Allowed');
          return;
        }

        try {
          const body = await readBoundedBody(req, 65536);
          const { text, voice, rate, pitch } = JSON.parse(body || '{}');
          const { synthesizeEdgeTts } = require('./server/edgeTtsBridge.cjs');
          const audioBuffer = await synthesizeEdgeTts(text, voice, rate, pitch);
          res.statusCode = 200;
          res.setHeader('Content-Type', 'audio/mpeg');
          res.setHeader('Content-Length', audioBuffer.length);
          res.end(audioBuffer);
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          const isBadInput = msg.includes('Texto') || msg.includes('Voz') || msg.includes('rate') || msg.includes('pitch') || err instanceof SyntaxError;
          res.statusCode = msg === 'PAYLOAD_TOO_LARGE' ? 413 : (isBadInput ? 400 : 500);
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: isBadInput || msg === 'PAYLOAD_TOO_LARGE' ? msg : 'Error al sintetizar audio' }));
        }
      });
    },
  };
}

function imageSearchPlugin(): Plugin {
  return {
    name: 'image-search',
    configureServer(server) {
      server.middlewares.use('/api/image-search', async (req, res) => {
        if (!applyDevCors(req, res, 'GET,POST,OPTIONS')) return;

        if (req.method === 'OPTIONS') {
          res.statusCode = 200;
          res.end();
          return;
        }

        try {
          const parsedUrl = new URL(req.url || '', 'http://localhost');
          let query = parsedUrl.searchParams.get('q') || '';
          if (!query && req.method === 'POST') {
            const body = await readBoundedBody(req, 16384);
            if (body) {
              const parsed = JSON.parse(body);
              query = String(parsed.query || parsed.q || '');
            }
          }

          const cleanQuery = query.trim();
          if (!cleanQuery || cleanQuery.length > 200) {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: 'Query parameter required (max 200 chars)', results: [] }));
            return;
          }

          const searchParam = encodeURIComponent(cleanQuery);
          const ddgHome = await fetch(`https://duckduckgo.com/?q=${searchParam}`, {
            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
            signal: AbortSignal.timeout(8000),
          });
          const html = await ddgHome.text();
          const vqdMatch = html.match(/vqd=['"]?([0-9-]+)/);

          if (vqdMatch) {
            const vqd = vqdMatch[1];
            const imgRes = await fetch(
              `https://duckduckgo.com/i.js?l=es-es&o=json&q=${searchParam}&vqd=${encodeURIComponent(vqd)}`,
              {
                headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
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
                    let safeSrcUrl = String(r.image);
                    try {
                      const candidate = new URL(String(r.url || r.image));
                      if (candidate.protocol === 'https:' || candidate.protocol === 'http:') {
                        safeSrcUrl = candidate.toString();
                      }
                    } catch {}
                    let sourceHost = 'Web';
                    try {
                      sourceHost = new URL(safeSrcUrl).hostname.replace(/^www\./, '');
                    } catch {}
                    return {
                      imageUrl: r.image,
                      sourceUrl: safeSrcUrl,
                      title: String(r.title || cleanQuery).slice(0, 200),
                      caption: String(r.title || cleanQuery).slice(0, 200),
                      sourceName: sourceHost,
                    };
                  });

                  res.statusCode = 200;
                  res.setHeader('Content-Type', 'application/json');
                  res.end(JSON.stringify({ results }));
                  return;
                }
              }
            }
          }

          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ results: [] }));
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          const isBadJson = err instanceof SyntaxError || msg === 'PAYLOAD_TOO_LARGE';
          res.statusCode = msg === 'PAYLOAD_TOO_LARGE' ? 413 : (isBadJson ? 400 : 502);
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: isBadJson ? 'Solicitud inválida' : msg, results: [] }));
        }
      });
    },
  };
}

const devDriveCache = new Map<string, { data: any; cachedAt: number }>();
const devDriveBinaryCache = new Map<string, { bytes: Buffer; cachedAt: number }>();
const MAX_DEV_BINARY_CACHE_ENTRIES = 40;
const MAX_DEV_BINARY_CACHE_BYTES = 40 * 1024 * 1024;
let devDriveBinaryCacheBytes = 0;

function isValidDevZipBytes(buf: Buffer): boolean {
  if (!buf || buf.length < 4 || buf.length > MAX_PROXY_BODY_BYTES) return false;
  return buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 0x03 || buf[2] === 0x05 || buf[2] === 0x07);
}

function setDevDriveBinaryCache(fileId: string, bytes: Buffer): void {
  const prev = devDriveBinaryCache.get(fileId);
  if (prev) {
    devDriveBinaryCacheBytes = Math.max(0, devDriveBinaryCacheBytes - prev.bytes.length);
    devDriveBinaryCache.delete(fileId);
  }
  while (
    devDriveBinaryCache.size >= MAX_DEV_BINARY_CACHE_ENTRIES ||
    (devDriveBinaryCacheBytes + bytes.length > MAX_DEV_BINARY_CACHE_BYTES && devDriveBinaryCache.size > 0)
  ) {
    const oldest = devDriveBinaryCache.keys().next().value;
    if (!oldest) break;
    const oldEntry = devDriveBinaryCache.get(oldest);
    if (oldEntry) {
      devDriveBinaryCacheBytes = Math.max(0, devDriveBinaryCacheBytes - oldEntry.bytes.length);
    }
    devDriveBinaryCache.delete(oldest);
  }
  if (bytes.length <= MAX_DEV_BINARY_CACHE_BYTES) {
    devDriveBinaryCache.set(fileId, { bytes, cachedAt: Date.now() });
    devDriveBinaryCacheBytes += bytes.length;
  }
}

function getDevDriveBinaryCache(fileId: string): Buffer | null {
  const entry = devDriveBinaryCache.get(fileId);
  if (!entry) return null;
  if (Date.now() - entry.cachedAt > CACHE_TTL_MS) {
    devDriveBinaryCacheBytes = Math.max(0, devDriveBinaryCacheBytes - entry.bytes.length);
    devDriveBinaryCache.delete(fileId);
    return null;
  }
  return entry.bytes;
}

function setDevDriveCache(fileId: string, data: any): void {
  if (devDriveCache.has(fileId)) devDriveCache.delete(fileId);
  while (devDriveCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = devDriveCache.keys().next().value;
    if (!oldest) break;
    devDriveCache.delete(oldest);
  }
  devDriveCache.set(fileId, { data, cachedAt: Date.now() });
}

function getDevDriveCache(fileId: string): any | null {
  const entry = devDriveCache.get(fileId);
  if (!entry) return null;
  if (Date.now() - entry.cachedAt > CACHE_TTL_MS) {
    devDriveCache.delete(fileId);
    return null;
  }
  return entry.data;
}

async function verifyDevDriveOwnership(fileId: string, bearerToken: string): Promise<boolean> {
  try {
    const r = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,ownedByMe,capabilities(canEdit)`,
      {
        headers: { Authorization: `Bearer ${bearerToken}` },
        signal: AbortSignal.timeout(4000),
      }
    );
    if (!r.ok) return false;
    const meta: any = await r.json();
    return Boolean(meta && meta.id === fileId && (meta.ownedByMe === true || meta.capabilities?.canEdit === true));
  } catch {
    return false;
  }
}

function driveSharedPlugin(env: Record<string, string>): Plugin {
  return {
    name: 'drive-shared',
    configureServer(server) {
      server.middlewares.use('/api/drive/shared', async (req, res) => {
        if (!applyDevCors(req, res, 'GET,POST,OPTIONS')) return;

        if (req.method === 'OPTIONS') {
          res.statusCode = 200;
          res.end();
          return;
        }

        if (req.method === 'POST') {
          res.setHeader('Cache-Control', 'no-store');
          try {
            const authHeader = String(req.headers.authorization || '').trim();
            const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
            if (!bearerToken) {
              res.statusCode = 401;
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({ success: false, error: 'Se requiere token de autorización.' }));
              return;
            }

            const bodyStr = await readBoundedBody(req, MAX_PROXY_BODY_BYTES);
            const body = JSON.parse(bodyStr || '{}');
            const fileId = String(body.fileId || body.id || '').trim();
            const data = body.data || body.kit;

            if (!FILE_ID_PATTERN.test(fileId) || !isValidSharedKitPayload(data)) {
              res.statusCode = 400;
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({ success: false, error: 'Identificador de archivo o esquema de kit inválido.' }));
              return;
            }

            const ownsFile = await verifyDevDriveOwnership(fileId, bearerToken);
            if (!ownsFile) {
              res.statusCode = 403;
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({ success: false, error: 'No autorizado para registrar este archivo.' }));
              return;
            }

            setDevDriveCache(fileId, data);
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ success: true, cached: true }));
          } catch (err: any) {
            const msg = err?.message || 'Error procesando solicitud';
            res.statusCode = msg === 'PAYLOAD_TOO_LARGE' ? 413 : 400;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ success: false, error: msg }));
          }
          return;
        }

        try {
          const parsedUrl = new URL(req.url || '', 'http://localhost');
          const fileId = String(parsedUrl.searchParams.get('fileId') || parsedUrl.searchParams.get('id') || '').trim();
          const isBinary = parsedUrl.searchParams.get('binary') === '1';

          if (!fileId || !FILE_ID_PATTERN.test(fileId)) {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ success: false, error: 'Identificador de archivo no válido.' }));
            return;
          }

          const userAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';

          if (isBinary) {
            const cachedBin = getDevDriveBinaryCache(fileId);
            if (cachedBin) {
              res.statusCode = 200;
              res.setHeader('Content-Type', 'application/zip');
              res.setHeader('Content-Length', String(cachedBin.length));
              res.setHeader('X-Cache-Status', 'HIT');
              res.end(cachedBin);
              return;
            }

            const sendZipIfValid = async (response: Response): Promise<boolean> => {
              if (!response.ok) return false;
              const ab = await response.arrayBuffer();
              const buf = Buffer.from(ab);
              if (!isValidDevZipBytes(buf)) return false;
              setDevDriveBinaryCache(fileId, buf);
              res.statusCode = 200;
              res.setHeader('Content-Type', 'application/zip');
              res.setHeader('Content-Length', String(buf.length));
              res.setHeader('X-Cache-Status', 'MISS-FETCHED');
              res.end(buf);
              return true;
            };

            try {
              const r1 = await fetch(`https://drive.usercontent.google.com/download?id=${fileId}&export=download&confirm=t`, {
                headers: { 'User-Agent': userAgent },
                redirect: 'follow',
                signal: AbortSignal.timeout(12000),
              });
              if (await sendZipIfValid(r1)) return;
            } catch {}

            try {
              const r2 = await fetch(`https://drive.google.com/uc?export=download&id=${fileId}&confirm=t`, {
                headers: { 'User-Agent': userAgent },
                redirect: 'manual',
                signal: AbortSignal.timeout(12000),
              });
              const loc = r2.headers.get('location');
              const cookie = r2.headers.get('set-cookie') || '';
              if (loc) {
                const r2Redir = await fetch(loc, {
                  headers: { 'User-Agent': userAgent, Cookie: cookie },
                  redirect: 'follow',
                  signal: AbortSignal.timeout(12000),
                });
                if (await sendZipIfValid(r2Redir)) return;
              } else if (await sendZipIfValid(r2)) {
                return;
              }
            } catch {}

            const binApiKey = env.GOOGLE_API_KEY || env.VITE_GOOGLE_API_KEY || env.GEMINI_API_KEY;
            if (binApiKey) {
              try {
                const r3 = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media&key=${binApiKey}`, {
                  headers: { 'User-Agent': userAgent },
                  signal: AbortSignal.timeout(12000),
                });
                if (await sendZipIfValid(r3)) return;
              } catch {}
            }

            res.statusCode = 404;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ success: false, error: 'No se pudo descargar el paquete binario de imágenes.' }));
            return;
          }

          const cached = getDevDriveCache(fileId);
          if (cached) {
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ success: true, data: cached }));
            return;
          }
          const tryParseValidJson = (raw: string) => {
            const t = raw.replace(/^\uFEFF/, '').trim();
            if (!t.startsWith('{') || t.length > MAX_PROXY_BODY_BYTES) return null;
            if (!(t.includes('"kit"') || t.includes('"flashcards"') || t.includes('"title"'))) return null;
            try {
              const p = JSON.parse(t);
              return isValidSharedKitPayload(p) ? p : null;
            } catch {
              return null;
            }
          };

          const isAllowedDevGoogleUrl = (rawUrl: string): boolean => {
            try {
              const p = new URL(rawUrl);
              if (p.protocol !== 'https:') return false;
              const h = p.hostname.toLowerCase();
              return h === 'drive.google.com' || h === 'drive.usercontent.google.com' || h === 'www.googleapis.com' || h.endsWith('.googleusercontent.com');
            } catch {
              return false;
            }
          };

          const fetchDevJsonCapped = async (startUrl: string) => {
            let curr = startUrl;
            let jar = '';
            for (let hop = 0; hop < 3; hop++) {
              if (!isAllowedDevGoogleUrl(curr)) return null;
              const resp = await fetch(curr, {
                headers: { 'User-Agent': userAgent, ...(jar ? { Cookie: jar } : {}) },
                redirect: 'manual',
                signal: AbortSignal.timeout(4500),
              });
              if (resp.status >= 300 && resp.status < 400) {
                const loc = resp.headers.get('location');
                if (!loc) return null;
                const sc = resp.headers.get('set-cookie') || '';
                if (sc) jar = jar ? `${jar}; ${sc.split(';')[0]}` : sc.split(';')[0];
                curr = new URL(loc, curr).toString();
                continue;
              }
              if (!resp.ok) return null;
              const ab = await resp.arrayBuffer();
              if (ab.byteLength > MAX_PROXY_BODY_BYTES) return null;
              return tryParseValidJson(Buffer.from(ab).toString('utf8'));
            }
            return null;
          };

          // 1. drive.usercontent.google.com
          try {
            const url1 = `https://drive.usercontent.google.com/download?id=${fileId}&export=download&confirm=t`;
            const parsed = await fetchDevJsonCapped(url1);
            if (parsed) {
              setDevDriveCache(fileId, parsed);
              res.statusCode = 200;
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({ success: true, data: parsed }));
              return;
            }
          } catch {}

          // 2. drive.google.com/uc
          try {
            const url2 = `https://drive.google.com/uc?export=download&id=${fileId}&confirm=t`;
            const parsed = await fetchDevJsonCapped(url2);
            if (parsed) {
              setDevDriveCache(fileId, parsed);
              res.statusCode = 200;
              res.setHeader('Content-Type', 'application/json');
              res.end(JSON.stringify({ success: true, data: parsed }));
              return;
            }
          } catch {}

          // 3. API Key si existe
          const apiKey = env.GOOGLE_API_KEY || env.VITE_GOOGLE_API_KEY || env.GEMINI_API_KEY;
          if (apiKey) {
            try {
              const url3 = `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media&key=${apiKey}`;
              const r3 = await fetch(url3, { headers: { 'User-Agent': userAgent }, signal: AbortSignal.timeout(4500) });
              if (r3.ok) {
                const parsed = tryParseValidJson(await r3.text());
                if (parsed) {
                  setDevDriveCache(fileId, parsed);
                  res.statusCode = 200;
                  res.setHeader('Content-Type', 'application/json');
                  res.end(JSON.stringify({ success: true, data: parsed }));
                  return;
                }
              }
            } catch {}
          }

          res.statusCode = 404;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ success: false, error: 'No se pudo leer el archivo compartido de Google Drive.' }));
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ success: false, error: msg }));
        }
      });
    },
  };
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  return {
    base: '/',
    plugins: [react(), localOcrAssets(), aiProxyPlugin(), edgeTtsPlugin(), imageSearchPlugin(), googleAuthPlugin(env), driveSharedPlugin(env)],
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules')) {
              if (id.includes('katex')) {
                return 'vendor-katex';
              }
              if (id.includes('tesseract')) {
                return 'vendor-ocr';
              }
              if (id.includes('jszip')) {
                return 'vendor-jszip';
              }
              if (id.includes('lucide-react')) {
                return 'vendor-lucide';
              }
              if (id.includes('react') || id.includes('react-dom')) {
                return 'vendor-react';
              }
            }
          },
        },
      },
      chunkSizeWarningLimit: 600,
    },
  };
});

