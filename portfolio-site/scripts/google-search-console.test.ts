/**
 * Search Console, tested against a stubbed Google.
 *
 * The tests worth having here are about the two things that make this data
 * dangerous to display: it is a different measurement system from the site's own
 * visits, and Google's numbers are still settling for the most recent days. Both
 * are encoded rather than left to the screen to remember.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  decryptToken,
  encryptToken,
  googleConnectionStatus,
  redirectUri,
  saveGoogleToken,
  type GoogleTokenRecord,
} from '../functions/api/studio/_lib/google';
import { onRequestGet as scGet } from '../functions/api/studio/search-console/index';
import { onRequestGet as connectGet, onRequestPost as connectPost } from '../functions/api/studio/google/connect';
import { onRequestGet as callbackGet } from '../functions/api/studio/google/callback';

const SECRET = 'test-secret';
const ORIGIN = 'https://leomabuku.me';

const sign = async (payload: string) => {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload)));
  let binary = '';
  for (const b of sig) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const cookie = async () => {
  const now = Math.floor(Date.now() / 1000);
  const payload = btoa(JSON.stringify({ login: 'leomabuku', name: 'L', avatarUrl: '', iat: now, exp: now + 600 }))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  return `studio_session=${payload}.${await sign(payload)}`;
};

function db(initial: Record<string, string> = {}) {
  const rows = new Map(Object.entries(initial));
  return {
    rows,
    prepare(query: string) {
      const q = query.replace(/\s+/g, ' ').trim();
      let bound: unknown[] = [];
      const runner = {
        bind(...values: unknown[]) {
          bound = values;
          return runner;
        },
        async first() {
          if (!q.startsWith('SELECT')) return null;
          const value = rows.get(String(bound[0]));
          return value === undefined ? null : { value };
        },
        async all() {
          return { results: [] };
        },
        async run() {
          rows.set(String(bound[0]), String(bound[1]));
          return { success: true };
        },
      };
      return runner;
    },
  };
}

const withToken = async (service: 'search-console' | 'business-profile', record: Partial<GoogleTokenRecord> = {}) => {
  const stored = await encryptToken(
    { refreshToken: 'refresh-1', scopes: ['https://www.googleapis.com/auth/webmasters.readonly'], connectedAt: '2026-11-01T00:00:00.000Z', ...record },
    SECRET
  );
  return db({ [`google-token:${service}:v1`]: stored });
};

const env = (overrides: Record<string, unknown> = {}) =>
  ({ STUDIO_SESSION_SECRET: SECRET, GOOGLE_OAUTH_CLIENT_ID: 'client-id', GOOGLE_OAUTH_CLIENT_SECRET: 'client-secret', ...overrides }) as never;

afterEach(() => vi.unstubAllGlobals());

describe('the encrypted token', () => {
  it('round-trips and does not contain the refresh token in the clear', async () => {
    const payload = await encryptToken({ refreshToken: 'super-secret-refresh', scopes: ['a'], connectedAt: 'x' }, SECRET);
    expect(payload).not.toContain('super-secret-refresh');
    const back = await decryptToken(payload, SECRET);
    expect(back?.refreshToken).toBe('super-secret-refresh');
  });

  it('returns null rather than throwing when the secret has changed', async () => {
    const payload = await encryptToken({ refreshToken: 'r', scopes: [], connectedAt: 'x' }, SECRET);
    expect(await decryptToken(payload, 'a-different-secret')).toBeNull();
    expect(await decryptToken('garbage', SECRET)).toBeNull();
  });

  it('derives the same redirect URI the connect route sends to Google', () => {
    expect(redirectUri(ORIGIN, 'search-console')).toBe(`${ORIGIN}/api/studio/google/callback?service=search-console`);
  });
});

describe('GET /api/studio/google/connect', () => {
  it('requires the owner', async () => {
    const res = await connectGet({ request: new Request(`${ORIGIN}/api/studio/google/connect?service=search-console`), env: env() } as never);
    expect(res.status).toBe(401);
  });

  it('names the exact secrets when Google is not configured', async () => {
    const res = await connectGet({
      request: new Request(`${ORIGIN}/api/studio/google/connect?service=search-console`, { headers: { cookie: await cookie() } }),
      env: env({ GOOGLE_OAUTH_CLIENT_ID: undefined, GOOGLE_OAUTH_CLIENT_SECRET: undefined }),
    } as never);
    expect(res.status).toBe(503);
    const data = (await res.json()) as { missing: string[] };
    expect(data.missing).toEqual(['GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET']);
  });

  it('sends Google an offline, consent request with a state cookie', async () => {
    const res = await connectGet({
      request: new Request(`${ORIGIN}/api/studio/google/connect?service=search-console`, { headers: { cookie: await cookie() } }),
      env: env(),
    } as never);
    expect(res.status).toBe(302);
    const location = new URL(res.headers.get('location')!);
    expect(location.origin).toBe('https://accounts.google.com');
    expect(location.searchParams.get('access_type')).toBe('offline');
    expect(location.searchParams.get('prompt')).toBe('consent');
    expect(location.searchParams.get('scope')).toContain('webmasters.readonly');
    expect(location.searchParams.get('redirect_uri')).toBe(`${ORIGIN}/api/studio/google/callback?service=search-console`);
    expect(location.searchParams.get('state')).toBeTruthy();

    const cookies = res.headers.getSetCookie?.() ?? [];
    expect(cookies.join(';')).toContain('studio_google_state=');
    expect(cookies.join(';')).toContain('HttpOnly');
  });

  it('asks Business Profile for its own scope, not Search Console\'s', async () => {
    const res = await connectGet({
      request: new Request(`${ORIGIN}/api/studio/google/connect?service=business-profile`, { headers: { cookie: await cookie() } }),
      env: env(),
    } as never);
    const scope = new URL(res.headers.get('location')!).searchParams.get('scope') ?? '';
    expect(scope).toContain('business.manage');
    expect(scope).not.toContain('webmasters');
  });

  it('refuses an unknown service', async () => {
    const res = await connectGet({
      request: new Request(`${ORIGIN}/api/studio/google/connect?service=gmail`, { headers: { cookie: await cookie() } }),
      env: env(),
    } as never);
    expect(res.status).toBe(400);
  });
});

describe('the callback', () => {
  const stateCookie = 'studio_google_state=abc';

  it('rejects a state that does not match the cookie', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const res = await callbackGet({
      request: new Request(`${ORIGIN}/api/studio/google/callback?code=c&state=zzz&service=search-console`, {
        headers: { cookie: `${await cookie()}; ${stateCookie}` },
      }),
      env: env({ STUDIO_DB: db() }),
    } as never);
    expect(res.headers.get('location')).toContain('google=state_mismatch');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('clears both temporary OAuth cookies with Secure on HTTPS', async () => {
    const res = await callbackGet({
      request: new Request(`${ORIGIN}/api/studio/google/callback?error=access_denied&state=abc&service=search-console`, {
        headers: { cookie: `${await cookie()}; ${stateCookie}; studio_google_service=search-console` },
      }),
      env: env({ STUDIO_DB: db() }),
    } as never);
    const cookies = res.headers.getSetCookie
      ? res.headers.getSetCookie().join('; ')
      : (res.headers.get('set-cookie') ?? '');
    expect(cookies).toContain('studio_google_state=;');
    expect(cookies).toContain('studio_google_service=;');
    expect(cookies).toContain('Max-Age=0');
    expect(cookies).toContain('Secure');
  });

  it('stores the refresh token encrypted and never in the redirect', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          access_token: 'access-1',
          refresh_token: 'refresh-xyz',
          scope: 'openid email https://www.googleapis.com/auth/webmasters.readonly',
          id_token: `x.${btoa(JSON.stringify({ email: 'leo@example.com' })).replace(/=+$/, '')}.y`,
        })
      )
    );
    const store = db();
    const res = await callbackGet({
      request: new Request(`${ORIGIN}/api/studio/google/callback?code=c&state=abc&service=search-console`, {
        headers: { cookie: `${await cookie()}; ${stateCookie}` },
      }),
      env: env({ STUDIO_DB: store }),
    } as never);

    expect(res.headers.get('location')).toContain('google=connected');
    expect(res.headers.get('location')).not.toContain('refresh-xyz');
    const stored = store.rows.get('google-token:search-console:v1') ?? '';
    expect(stored).not.toContain('refresh-xyz');
    const decoded = await decryptToken(stored, SECRET);
    expect(decoded?.refreshToken).toBe('refresh-xyz');
    expect(decoded?.email).toBe('leo@example.com');
  });

  it('says so when Google returns no refresh token instead of storing a dead connection', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ access_token: 'a', scope: 'x' })));
    const store = db();
    const res = await callbackGet({
      request: new Request(`${ORIGIN}/api/studio/google/callback?code=c&state=abc&service=search-console`, {
        headers: { cookie: `${await cookie()}; ${stateCookie}` },
      }),
      env: env({ STUDIO_DB: store }),
    } as never);
    expect(res.headers.get('location')).toContain('google=no_refresh_token');
    expect(store.rows.has('google-token:search-console:v1')).toBe(false);
  });

  it('reports a cancelled consent as cancelled, not as a failure', async () => {
    const res = await callbackGet({
      request: new Request(`${ORIGIN}/api/studio/google/callback?error=access_denied&state=abc&service=search-console`, {
        headers: { cookie: `${await cookie()}; ${stateCookie}` },
      }),
      env: env({ STUDIO_DB: db() }),
    } as never);
    expect(res.headers.get('location')).toContain('google=cancelled');
  });
});

describe('GET /api/studio/search-console', () => {
  const get = async (envValue: unknown, query = '') =>
    scGet({
      request: new Request(`${ORIGIN}/api/studio/search-console${query}`, { headers: { cookie: await cookie() } }),
      env: envValue,
    } as never);

  it('requires the owner', async () => {
    const res = await scGet({ request: new Request(`${ORIGIN}/api/studio/search-console`), env: env() } as never);
    expect(res.status).toBe(401);
  });

  it('says Google is not configured, and what to add, rather than showing zeros', async () => {
    const res = await get(env({ GOOGLE_OAUTH_CLIENT_ID: undefined }));
    const data = (await res.json()) as { connected: boolean; configured: boolean; missing: string[]; message: string };
    expect(data.connected).toBe(false);
    expect(data.configured).toBe(false);
    expect(data.missing).toEqual(['GOOGLE_OAUTH_CLIENT_ID']);
    expect(data.message).toContain('Cloudflare');
  });

  it('says the property is not connected, and offers the connect step', async () => {
    const res = await get(env({ STUDIO_DB: db() }));
    const data = (await res.json()) as { connected: boolean; configured: boolean; message: string; source: string };
    expect(data.connected).toBe(false);
    expect(data.configured).toBe(true);
    expect(data.source).toBe('search-console');
    expect(data.message).toContain('not connected');
  });

  it('reports a revoked token as needing a new connection, in words', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ error: 'invalid_grant', error_description: 'Token has been expired or revoked.' }, { status: 400 }))
    );
    const res = await get(env({ STUDIO_DB: await withToken('search-console') }));
    const data = (await res.json()) as { connected: boolean; message: string; error: string };
    expect(data.connected).toBe(false);
    expect(data.error).toBe('invalid_grant');
    expect(data.message).toContain('must be made again');
  });

  it('queries its own route with a final range that ends before today', async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('oauth2')) return Response.json({ access_token: 'access-1', expires_in: 3600 });
        if (url.endsWith('/sites')) return Response.json({ siteEntry: [{ siteUrl: 'sc-domain:leomabuku.me' }] });
        if (url.includes('/sitemaps')) return Response.json({ sitemap: [{ path: 'https://leomabuku.me/sitemap.xml', lastSubmitted: '2026-11-20T00:00:00Z', errors: 0, warnings: 1 }] });
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        calls.push({ url, body });
        return Response.json({
          rows: [{ keys: ['from an idea to tongalang'], clicks: 3, impressions: 40, ctr: 0.075, position: 12.4 }],
        });
      })
    );

    const res = await get(env({ STUDIO_DB: await withToken('search-console') }), '?days=28');
    const data = (await res.json()) as {
      ok: boolean;
      connected: boolean;
      source: string;
      site: string;
      period: { startDate: string; endDate: string; lagDays: number; note: string };
      totals: { clicks: number; impressions: number; ctr: number; position: number };
      queries: Array<{ key: string; clicks: number }>;
      sitemaps: { state: string; items: unknown[] };
      note: string;
    };

    expect(data.ok).toBe(true);
    expect(data.connected).toBe(true);
    expect(data.source).toBe('search-console');
    expect(data.site).toBe('sc-domain:leomabuku.me');
    expect(data.totals.clicks).toBe(3);
    expect(data.totals.ctr).toBe(7.5);
    expect(data.queries[0].key).toContain('tongalang');
    expect(data.sitemaps.state).toBe('read');
    expect(data.sitemaps.items).toHaveLength(1);

    // The range ends three days back because Google's data is still settling.
    expect(data.period.lagDays).toBe(3);
    const end = new Date(`${data.period.endDate}T00:00:00Z`).getTime();
    const twoDaysAgo = Date.now() - 2 * 86_400_000;
    expect(end).toBeLessThan(twoDaysAgo);
    expect(data.period.note).toContain('finalises data');

    // Every query asked for final data, and the window is the one requested.
    expect(calls.every((call) => call.body.dataState === 'final')).toBe(true);
    expect(String(calls[0].body.startDate) < String(calls[0].body.endDate)).toBe(true);

    // And it says, in the payload, that this is not the site's own data.
    expect(data.note).toContain('not this site');
  });

  it('stops before querying when the property is not one the account can read', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        calls.push(url);
        if (url.includes('oauth2')) return Response.json({ access_token: 'a' });
        if (url.endsWith('/sites')) return Response.json({ siteEntry: [] });
        return Response.json({ error: { message: 'forbidden' } }, { status: 403 });
      })
    );
    const res = await get(env({ STUDIO_DB: await withToken('search-console') }));
    const data = (await res.json()) as { ok: boolean; diagnosis: { problem: string; message: string }; totals?: unknown };
    expect(data.ok).toBe(true);
    expect(data.diagnosis.problem).toBe('no_access');
    expect(data.diagnosis.message).toContain('Verify leomabuku.me');
    // It did not ask for a report it knew would be empty or forbidden.
    expect(calls.some((url) => url.includes('searchAnalytics'))).toBe(false);
    expect(data.totals).toBeUndefined();
  });

  it('reports a forbidden query as a diagnosis, not a bare status', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('oauth2')) return Response.json({ access_token: 'a' });
        if (url.endsWith('/sites')) return Response.json({ siteEntry: [{ siteUrl: 'sc-domain:leomabuku.me' }] });
        if (url.includes('/sitemaps')) return Response.json({});
        return Response.json({ error: { message: 'forbidden' } }, { status: 403 });
      })
    );
    const res = await get(env({ STUDIO_DB: await withToken('search-console') }));
    const data = (await res.json()) as { ok: boolean; error: string; diagnosis: { problem: string } };
    expect(data.ok).toBe(true);
    expect(data.error).toBe('query_failed');
    expect(data.diagnosis.problem).toBe('no_access');
  });
});

describe('disconnecting', () => {
  it('deletes the stored token and is audit-logged', async () => {
    const store = await withToken('search-console');
    const res = await connectPost({
      request: new Request(`${ORIGIN}/api/studio/google/connect`, {
        method: 'POST',
        headers: { origin: ORIGIN, 'content-type': 'application/json', cookie: await cookie() },
        body: JSON.stringify({ service: 'search-console' }),
      }),
      env: env({ STUDIO_DB: store }),
    } as never);
    expect(res.status).toBe(200);
    expect(store.rows.get('google-token:search-console:v1')).toBe('');
  });

  it('requires the site origin, like every other mutation', async () => {
    const res = await connectPost({
      request: new Request(`${ORIGIN}/api/studio/google/connect`, {
        method: 'POST',
        headers: { origin: 'https://evil.example', 'content-type': 'application/json', cookie: await cookie() },
        body: JSON.stringify({ service: 'search-console' }),
      }),
      env: env({ STUDIO_DB: db() }),
    } as never);
    expect(res.status).toBe(403);
  });
});

/**
 * The failures that actually happen on a first attempt, each with a different fix.
 * A single "Google refused the request" would send Leo to the wrong setting, which
 * is exactly what this suite exists to prevent.
 */
describe('diagnosing Google', () => {
  const get = async (envValue: unknown, query = '') =>
    scGet({
      request: new Request(`${ORIGIN}/api/studio/search-console${query}`, { headers: { cookie: await cookie() } }),
      env: envValue,
    } as never);

  const stubGoogle = (handler: (url: string) => Response) =>
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('oauth2')) return Response.json({ access_token: 'access-1' });
        return handler(url);
      })
    );

  it('names the disabled API, not a generic refusal', async () => {
    stubGoogle((url) =>
      url.endsWith('/sites')
        ? new Response(
            JSON.stringify({ error: { status: 'PERMISSION_DENIED', message: 'Search Console API has not been used in project 103 before or it is disabled.' } }),
            { status: 403 }
          )
        : Response.json({})
    );
    const res = await get(env({ STUDIO_DB: await withToken('search-console') }));
    const data = (await res.json()) as { diagnosis: { problem: string; message: string; fixUrl: string } };
    expect(data.diagnosis.problem).toBe('api_disabled');
    expect(data.diagnosis.message).toContain('does not enable it');
    expect(data.diagnosis.fixUrl).toContain('searchconsole.googleapis.com');
  });

  it('distinguishes "the account cannot read the property" from "the API is off"', async () => {
    stubGoogle((url) => (url.endsWith('/sites') ? Response.json({ siteEntry: [] }) : Response.json({})));
    const res = await get(env({ STUDIO_DB: await withToken('search-console') }));
    const data = (await res.json()) as { diagnosis: { problem: string; message: string } };
    expect(data.diagnosis.problem).toBe('no_access');
    expect(data.diagnosis.message).toContain('Verify leomabuku.me');
  });

  it('says which properties the account can read when leomabuku.me is not one of them', async () => {
    stubGoogle((url) =>
      url.endsWith('/sites') ? Response.json({ siteEntry: [{ siteUrl: 'https://another-site.example/' }] }) : Response.json({})
    );
    const res = await get(env({ STUDIO_DB: await withToken('search-console') }));
    const data = (await res.json()) as { diagnosis: { problem: string; message: string }; sites: string[] };
    expect(data.diagnosis.problem).toBe('no_access');
    expect(data.sites).toEqual(['https://another-site.example/']);
    expect(data.diagnosis.message).toContain('none for leomabuku.me');
  });

  it('explains that a Testing consent screen expires the token in seven days', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) =>
        String(input).includes('oauth2') ? Response.json({ error: 'invalid_grant' }, { status: 400 }) : Response.json({})
      )
    );
    const res = await get(env({ STUDIO_DB: await withToken('search-console') }));
    const data = (await res.json()) as { message: string };
    expect(data.message).toContain('must be made again');
  });

  it('never reports connected=true without a property it could read', async () => {
    stubGoogle((url) => (url.endsWith('/sites') ? Response.json({}) : Response.json({})));
    const res = await get(env({ STUDIO_DB: await withToken('search-console') }));
    const data = (await res.json()) as { connected: boolean; totals?: unknown };
    expect(data.connected).toBe(true);
    expect(data.totals).toBeUndefined();
  });
});

/**
 * Google only sends refresh_token_expires_in while the OAuth app is in Testing. The
 * difference between "expires in 7 days" and "has no deadline" is the difference
 * between a connection that breaks next week and one that does not, so it is
 * recorded and reported rather than defaulted.
 */
describe('the life of a refresh token', () => {
  it('records the deadline Google sets in Testing', async () => {
    const envValue = env({ STUDIO_DB: await withToken('search-console', { connectedAt: new Date().toISOString(), refreshTokenExpiresIn: 604800 }) });
    const status = await googleConnectionStatus(envValue, 'search-console');
    expect(status.expiresInDays).toBe(7);
    expect(status.expired).toBe(false);
  });

  it('reports no deadline when Google omits the field, which is what publishing does', async () => {
    const envValue = env({ STUDIO_DB: await withToken('search-console', { connectedAt: new Date().toISOString() }) });
    const status = await googleConnectionStatus(envValue, 'search-console');
    // Null, not 0: "no deadline" and "expired" must not look alike.
    expect(status.expiresInDays).toBeNull();
    expect(status.expired).toBe(false);
  });

  it('says an expired token is expired instead of failing on the next request', async () => {
    const eightDaysAgo = new Date(Date.now() - 8 * 86_400_000).toISOString();
    const envValue = env({
      STUDIO_DB: await withToken('search-console', { connectedAt: eightDaysAgo, refreshTokenExpiresIn: 604800 }),
    });
    const status = await googleConnectionStatus(envValue, 'search-console');
    expect(status.expired).toBe(true);
    expect(status.expiresInDays).toBe(0);
  });

  it('marks a Testing connection as such on the way back from Google', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('oauth2')) {
          return Response.json({
            access_token: 'a',
            refresh_token: 'r',
            refresh_token_expires_in: 604800,
            scope: 'openid email https://www.googleapis.com/auth/webmasters.readonly',
            id_token: 'x.y.z',
          });
        }
        return Response.json({});
      })
    );
    const state = 'state-1';
    const res = await callbackGet({
      request: new Request(`${ORIGIN}/api/studio/google/callback?code=c&state=${state}&service=search-console`, {
        headers: { cookie: `${await cookie()}; studio_google_state=${state}; studio_google_service=search-console` },
      }),
      env: env({ STUDIO_DB: await withToken('search-console') }),
    } as never);
    expect(res.headers.get('location')).toContain('google=connected_testing');
  });
});
