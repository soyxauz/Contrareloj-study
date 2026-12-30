import assert from 'node:assert/strict';
import statusHandler from '../api/auth/google/status.ts';
import tokenHandler from '../api/auth/google/token.ts';
import refreshHandler from '../api/auth/google/refresh.ts';

interface MockResponse {
  statusCode: number;
  headers: Record<string, string | string[]>;
  body: any;
  ended: boolean;
  setHeader: (name: string, value: string | string[]) => void;
  status: (code: number) => MockResponse;
  json: (payload: any) => void;
  end: () => void;
}

function createMockRes(): MockResponse {
  const res: MockResponse = {
    statusCode: 200,
    headers: {},
    body: undefined,
    ended: false,
    setHeader(name: string, value: string | string[]) {
      this.headers[name.toLowerCase()] = value;
    },
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: any) {
      this.body = payload;
      this.ended = true;
    },
    end() {
      this.ended = true;
    },
  };
  return res;
}

function createMockReq(
  method: string,
  options?: {
    body?: any;
    cookie?: string;
    host?: string;
    proto?: string;
  }
) {
  return {
    method,
    headers: {
      host: options?.host || 'contrareloj-study-ynjt.vercel.app',
      'x-forwarded-proto': options?.proto || 'https',
      ...(options?.cookie ? { cookie: options.cookie } : {}),
    },
    body: options?.body,
  };
}

async function runTests() {
  const prevSecret = process.env.GOOGLE_CLIENT_SECRET;
  const prevClientId = process.env.GOOGLE_CLIENT_ID;
  const originalFetch = globalThis.fetch;

  process.env.GOOGLE_CLIENT_SECRET = 'test-secret-only';
  process.env.GOOGLE_CLIENT_ID = 'test-client-id.apps.googleusercontent.com';

  try {
    // 1. /status sin cookie ni secreto expuesto
    {
      const req = createMockReq('GET');
      const res = createMockRes();
      await statusHandler(req, res);
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.available, true);
      assert.equal(res.body.hasClientId, true);
      assert.equal(res.body.hasClientSecret, true);
      assert.equal(res.body.hasRefreshCookie, false);
      assert.equal(res.body.flowSupported, 'authorization_code');
    }

    // 1b. /status con cookie HttpOnly presente (nunca filtra su valor en el JSON)
    {
      const req = createMockReq('GET', { cookie: 'thea_gdrive_rt=rt_secret_dummy_123' });
      const res = createMockRes();
      await statusHandler(req, res);
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.hasRefreshCookie, true);
      assert.equal(JSON.stringify(res.body).includes('rt_secret_dummy_123'), false);
    }

    // 2. /token POST recibe refresh_token -> guarda cookie 180 días (Max-Age=15552000 + Expires)
    {
      globalThis.fetch = (async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          access_token: 'ya29.test_access_1',
          refresh_token: '1//test_refresh_1',
          expires_in: 3600,
          scope: 'https://www.googleapis.com/auth/drive.file',
          token_type: 'Bearer',
        }),
      })) as any;

      const req = createMockReq('POST', {
        body: { code: '4/test-auth-code', redirect_uri: 'postmessage' },
      });
      const res = createMockRes();
      await tokenHandler(req, res);
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.has_refresh_token, true);
      assert.equal(res.body.access_token, 'ya29.test_access_1');
      const setCookie = String(res.headers['set-cookie'] || '');
      assert.match(setCookie, /thea_gdrive_rt=/);
      assert.match(setCookie, /HttpOnly/);
      assert.match(setCookie, /Path=\/api\/auth\/google/);
      assert.match(setCookie, /Max-Age=15552000/);
      assert.match(setCookie, /Expires=/);
      assert.match(setCookie, /SameSite=Lax/);
      assert.match(setCookie, /Secure/);
    }

    // 3a. /token POST cuando Google omite refresh_token y la cookie coincide con el mismo Google `sub` -> reutiliza cookie
    {
      globalThis.fetch = (async (url: string) => {
        if (String(url).includes('userinfo')) {
          return { ok: true, status: 200, json: async () => ({ sub: 'google-sub-alice' }) };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            access_token: 'ya29.test_access_2',
            expires_in: 3600,
          }),
        };
      }) as any;

      const req = createMockReq('POST', {
        cookie: 'thea_gdrive_rt=1%2F%2Fexisting_rt; thea_gdrive_rt_sub=google-sub-alice',
        body: { code: '4/test-auth-code-2', redirect_uri: 'postmessage' },
      });
      const res = createMockRes();
      await tokenHandler(req, res);
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.has_refresh_token, true);
      const setCookie = Array.isArray(res.headers['set-cookie'])
        ? res.headers['set-cookie'].join('; ')
        : String(res.headers['set-cookie'] || '');
      assert.match(setCookie, /Max-Age=15552000/);
    }

    // 3b. /token POST con otra cuenta Google (distinto `sub`) o sin `thea_gdrive_rt_sub` -> NO secuestra el refresh_token ajeno
    {
      globalThis.fetch = (async (url: string) => {
        if (String(url).includes('userinfo')) {
          return { ok: true, status: 200, json: async () => ({ sub: 'google-sub-bob' }) };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            access_token: 'ya29.test_access_bob',
            expires_in: 3600,
          }),
        };
      }) as any;

      const req = createMockReq('POST', {
        cookie: 'thea_gdrive_rt=1%2F%2Fexisting_rt; thea_gdrive_rt_sub=google-sub-alice',
        body: { code: '4/test-auth-code-bob', redirect_uri: 'postmessage' },
      });
      const res = createMockRes();
      await tokenHandler(req, res);
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.has_refresh_token, false);
      const setCookie = Array.isArray(res.headers['set-cookie'])
        ? res.headers['set-cookie'].join('; ')
        : String(res.headers['set-cookie'] || '');
      assert.match(setCookie, /Max-Age=0/);
    }

    // 4. /token POST cuando ni Google ni cookie tienen refresh_token -> no miente sobre cookie
    {
      globalThis.fetch = (async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          access_token: 'ya29.test_access_3',
          expires_in: 3600,
        }),
      })) as any;

      const req = createMockReq('POST', {
        body: { code: '4/test-auth-code-3', redirect_uri: 'postmessage' },
      });
      const res = createMockRes();
      await tokenHandler(req, res);
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.has_refresh_token, false);
      assert.equal(res.headers['set-cookie'], undefined);
    }

    // 5. /refresh POST exitoso sin refresh_token rotado -> desliza igualmente la cookie a +180 días
    {
      globalThis.fetch = (async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          access_token: 'ya29.refreshed_access_1',
          expires_in: 3599,
          token_type: 'Bearer',
        }),
      })) as any;

      const req = createMockReq('POST', {
        cookie: 'thea_gdrive_rt=1%2F%2Fvalid_rt',
        body: {},
      });
      const res = createMockRes();
      await refreshHandler(req, res);
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.success, true);
      assert.equal(res.body.access_token, 'ya29.refreshed_access_1');
      const setCookie = String(res.headers['set-cookie'] || '');
      assert.match(setCookie, /Max-Age=15552000/);
      assert.match(setCookie, /Expires=/);
    }

    // 6. /refresh POST con error invalid_grant de Google -> limpia cookie y devuelve 401 REFRESH_TOKEN_REVOKED
    {
      globalThis.fetch = (async () => ({
        ok: false,
        status: 400,
        json: async () => ({
          error: 'invalid_grant',
          error_description: 'Token has been expired or revoked.',
        }),
      })) as any;

      const req = createMockReq('POST', {
        cookie: 'thea_gdrive_rt=1%2F%2Fdead_rt',
        body: {},
      });
      const res = createMockRes();
      await refreshHandler(req, res);
      assert.equal(res.statusCode, 401);
      assert.equal(res.body.code, 'REFRESH_TOKEN_REVOKED');
      const setCookie = String(res.headers['set-cookie'] || '');
      assert.match(setCookie, /Max-Age=0/);
    }

    // 7. /refresh POST con fallo transitorio 503 de Google -> conserva cookie y devuelve 503 TRANSIENT_REFRESH_ERROR
    {
      globalThis.fetch = (async () => ({
        ok: false,
        status: 503,
        json: async () => ({
          error: 'temporarily_unavailable',
          error_description: 'Backend error',
        }),
      })) as any;

      const req = createMockReq('POST', {
        cookie: 'thea_gdrive_rt=1%2F%2Fvalid_rt',
        body: {},
      });
      const res = createMockRes();
      await refreshHandler(req, res);
      assert.equal(res.statusCode, 503);
      assert.equal(res.body.code, 'TRANSIENT_REFRESH_ERROR');
      assert.equal(res.headers['set-cookie'], undefined);
    }

    // 8. /token DELETE -> limpia cookie
    {
      const req = createMockReq('DELETE');
      const res = createMockRes();
      await tokenHandler(req, res);
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.success, true);
      const setCookie = String(res.headers['set-cookie'] || '');
      assert.match(setCookie, /Max-Age=0/);
    }

    console.log('ALL 8 GOOGLE AUTH PERSISTENCE TESTS PASSED');
  } finally {
    globalThis.fetch = originalFetch;
    if (prevSecret === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
    else process.env.GOOGLE_CLIENT_SECRET = prevSecret;
    if (prevClientId === undefined) delete process.env.GOOGLE_CLIENT_ID;
    else process.env.GOOGLE_CLIENT_ID = prevClientId;
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
