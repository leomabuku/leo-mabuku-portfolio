/**
 * Security tests for the Studio.
 *
 * These do not check that a feature works. They check that the doors are locked:
 * that another site cannot make the owner's browser act, that a tampered session
 * is worthless, that an expired session is worthless, that a stolen cookie can be
 * revoked, and that guessing attempts are limited.
 *
 * Every one of these tests describes an attack, not a use case.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { checkMutationAllowed, timingSafeEqual } from '../functions/api/studio/_lib/security';
import {
  createSessionCookie,
  clearSessionCookie,
  parseCookies,
  revokeAllSessions,
  verifySession,
} from '../functions/api/studio/_lib/session';
import { onRequestGet as loginGet } from '../functions/api/studio/auth/login';
import { onRequestGet as callbackGet } from '../functions/api/studio/auth/callback';
import { onRequestPost as logoutPost } from '../functions/api/studio/auth/logout';
import { onRequestPut as savePut } from '../functions/api/studio/site/save';
import { onRequestPatch as messagesPatch } from '../functions/api/studio/messages';
import { onRequestPost as restorePost } from '../functions/api/studio/history/restore';
import { onRequestPost as schemaPost } from '../functions/api/studio/schema';
import { onRequestPut as profilePut } from '../functions/api/studio/profile';
import { onRequestPost as historyPost } from '../functions/api/studio/history';

const SECRET = 'test-secret';
const ORIGIN = 'https://leomabuku.me';
const ENV = { STUDIO_SESSION_SECRET: SECRET, GITHUB_TOKEN: 'gh-token' } as never;
/** Sign-in needs the OAuth client configured before it reaches any other check. */
const OAUTH_ENV = {
  STUDIO_SESSION_SECRET: SECRET,
  GITHUB_CLIENT_ID: 'client-id',
  GITHUB_CLIENT_SECRET: 'client-secret',
} as never;

const sign = async (payload: string, secret = SECRET) => {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload)));
  let binary = '';
  for (const b of sig) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const b64 = (value: string) =>
  btoa(value).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** A well-formed session cookie for the owner. */
const ownerCookie = async (overrides: Record<string, unknown> = {}) => {
  const now = Math.floor(Date.now() / 1000);
  const session = {
    login: 'leomabuku',
    name: 'Leo Mabuku',
    avatarUrl: '',
    iat: now,
    exp: now + 600,
    ...overrides,
  };
  const payload = b64(JSON.stringify(session));
  return `studio_session=${payload}.${await sign(payload)}`;
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('signature comparison', () => {
  it('accepts identical strings', () => {
    expect(timingSafeEqual('abc123', 'abc123')).toBe(true);
  });

  it('rejects a string that differs only in its last character', () => {
    // The case an early-return comparison leaks fastest.
    expect(timingSafeEqual('abc123', 'abc124')).toBe(false);
  });

  it('rejects a prefix of the real value', () => {
    expect(timingSafeEqual('abc12', 'abc123')).toBe(false);
  });

  it('rejects an empty signature', () => {
    expect(timingSafeEqual('', 'abc123')).toBe(false);
  });
});

describe('session integrity', () => {
  it('accepts a session it issued itself', async () => {
    const cookie = await createSessionCookie(
      { login: 'leomabuku', name: 'Leo', avatarUrl: '' },
      SECRET,
      true
    );
    const request = new Request(`${ORIGIN}/api/studio/me`, { headers: { cookie } });
    const session = await verifySession(request, ENV);
    expect(session?.login).toBe('leomabuku');
  });

  it('marks the cookie HttpOnly, SameSite and Secure over https', async () => {
    const cookie = await createSessionCookie({ login: 'leomabuku', name: 'L', avatarUrl: '' }, SECRET, true);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).toContain('Secure');
    expect(cookie).toContain('Path=/');
  });

  it('refuses a payload whose signature was made with another secret', async () => {
    const payload = b64(JSON.stringify({ login: 'leomabuku', exp: Date.now() / 1000 + 600 }));
    const forged = `studio_session=${payload}.${await sign(payload, 'attacker-secret')}`;
    const request = new Request(`${ORIGIN}/api/studio/me`, { headers: { cookie: forged } });
    expect(await verifySession(request, ENV)).toBeNull();
  });

  it('refuses a session whose payload was edited after signing', async () => {
    const real = await ownerCookie();
    const [name, value] = real.split('=');
    const [payload, sig] = value.split('.');
    // Escalate the login in the payload, keeping the original signature.
    const tampered = b64(JSON.stringify({ login: 'attacker', exp: 9e9, iat: 1 }));
    const request = new Request(`${ORIGIN}/api/studio/me`, {
      headers: { cookie: `${name}=${tampered}.${sig}` },
    });
    expect(await verifySession(request, ENV)).toBeNull();
    expect(payload).toBeTruthy();
  });

  it('refuses an expired session even with a valid signature', async () => {
    const cookie = await ownerCookie({ exp: Math.floor(Date.now() / 1000) - 1 });
    const request = new Request(`${ORIGIN}/api/studio/me`, { headers: { cookie } });
    expect(await verifySession(request, ENV)).toBeNull();
  });

  it('refuses a valid session belonging to a different GitHub account', async () => {
    const cookie = await ownerCookie({ login: 'someone-else' });
    const request = new Request(`${ORIGIN}/api/studio/me`, { headers: { cookie } });
    expect(await verifySession(request, ENV)).toBeNull();
  });

  it('refuses everything when no session secret is configured', async () => {
    const cookie = await ownerCookie();
    const request = new Request(`${ORIGIN}/api/studio/me`, { headers: { cookie } });
    expect(await verifySession(request, { STUDIO_SESSION_SECRET: '' } as never)).toBeNull();
  });

  it('refuses a cookie that is not shaped like a session', async () => {
    for (const cookie of ['studio_session=', 'studio_session=garbage', 'studio_session=a.b.c']) {
      const request = new Request(`${ORIGIN}/api/studio/me`, { headers: { cookie } });
      expect(await verifySession(request, ENV)).toBeNull();
    }
  });

  it('clears the cookie with an expiry in the past', () => {
    expect(clearSessionCookie(true)).toContain('Max-Age=0');
  });

  it('parses only the pairs it is given', () => {
    expect(parseCookies('a=1; b=2')).toEqual({ a: '1', b: '2' });
    expect(parseCookies(null)).toEqual({});
  });
});

describe('sign out everywhere', () => {
  const stateDb = () => {
    const rows = new Map<string, string>();
    return {
      rows,
      prepare(query: string) {
        const q = query.trim();
        return {
          bind(...args: unknown[]) {
            return {
              async run() {
                if (q.startsWith('INSERT INTO studio_state')) {
                  // The key is a SQL literal; the only bound value is the moment.
                  rows.set('revoked_before', String(args[0]));
                }
                return { success: true };
              },
              async first() {
                if (q.includes('FROM studio_state')) {
                  const value = rows.get('revoked_before');
                  return value ? { value } : null;
                }
                return null;
              },
              async all() {
                return { results: [] };
              },
            };
          },
          async run() {
            return { success: true };
          },
          async first() {
            if (q.includes('FROM studio_state')) {
              const value = rows.get('revoked_before');
              return value ? { value } : null;
            }
            return null;
          },
          async all() {
            return { results: [] };
          },
        };
      },
    };
  };

  it('invalidates a session issued before the revocation', async () => {
    const db = stateDb();
    const env = { STUDIO_SESSION_SECRET: SECRET, STUDIO_DB: db } as never;

    // A session issued a minute ago, currently valid.
    const old = await ownerCookie({ iat: Math.floor(Date.now() / 1000) - 60 });
    const request = new Request(`${ORIGIN}/api/studio/me`, { headers: { cookie: old } });
    expect(await verifySession(request, env)).not.toBeNull();

    expect(await revokeAllSessions(env, 'leomabuku')).toBe(true);

    // The same cookie is now worthless, which is the point of the feature.
    expect(await verifySession(request, env)).toBeNull();
  });

  it('keeps a session issued after the revocation', async () => {
    const db = stateDb();
    // Revocation happened an hour ago.
    db.rows.set('revoked_before', String(Math.floor(Date.now() / 1000) - 3600));
    const env = { STUDIO_SESSION_SECRET: SECRET, STUDIO_DB: db } as never;
    const cookie = await ownerCookie();
    const request = new Request(`${ORIGIN}/api/studio/me`, { headers: { cookie } });
    expect(await verifySession(request, env)).not.toBeNull();
  });

  it('does not lock the owner out when the database is unreachable', async () => {
    const brokenDb = {
      prepare() {
        throw new Error('D1 unavailable');
      },
    };
    const env = { STUDIO_SESSION_SECRET: SECRET, STUDIO_DB: brokenDb } as never;
    const cookie = await ownerCookie();
    const request = new Request(`${ORIGIN}/api/studio/me`, { headers: { cookie } });
    // Failing open here is deliberate: a database outage must not make the Studio
    // impossible to enter. The session signature is still required.
    expect(await verifySession(request, env)).not.toBeNull();
  });

  it('reports failure rather than pretending when there is no database', async () => {
    expect(await revokeAllSessions({ STUDIO_SESSION_SECRET: SECRET } as never, 'leomabuku')).toBe(false);
  });
});

describe('cross-site request forgery', () => {
  const base = { allowedOrigins: [ORIGIN] };

  it('refuses a mutation with no Origin header', () => {
    const verdict = checkMutationAllowed({
      ...base,
      request: new Request(`${ORIGIN}/api/studio/site/save`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
      }),
    });
    expect(verdict.ok).toBe(false);
  });

  it('refuses a mutation from another origin', () => {
    const verdict = checkMutationAllowed({
      ...base,
      request: new Request(`${ORIGIN}/api/studio/site/save`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json', origin: 'https://evil.example' },
      }),
    });
    expect(verdict.ok).toBe(false);
  });

  it('refuses a plain form post even when the origin matches', () => {
    // A cross-site form can send this content type; the Studio never does.
    const verdict = checkMutationAllowed({
      ...base,
      request: new Request(`${ORIGIN}/api/studio/site/save`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', origin: ORIGIN },
      }),
    });
    expect(verdict.ok).toBe(false);
  });

  it("allows the site's own JSON mutation", () => {
    const verdict = checkMutationAllowed({
      ...base,
      request: new Request(`${ORIGIN}/api/studio/site/save`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json', origin: ORIGIN },
      }),
    });
    expect(verdict.ok).toBe(true);
  });

  it('allows a DELETE with no body', () => {
    const verdict = checkMutationAllowed({
      ...base,
      request: new Request(`${ORIGIN}/api/studio/media/x`, { method: 'DELETE', headers: { origin: ORIGIN } }),
    });
    expect(verdict.ok).toBe(true);
  });

  it('never blocks a read', () => {
    const verdict = checkMutationAllowed({
      ...base,
      request: new Request(`${ORIGIN}/api/studio/overview`, { method: 'GET' }),
    });
    expect(verdict.ok).toBe(true);
  });
});

/**
 * These four exercise real endpoints rather than the helper, because the risk is
 * an endpoint that forgets to call the helper, not a bug in the helper itself.
 */
describe('every mutation endpoint refuses a forged request', () => {
  const mutationEndpoints = [
    ['site/save', savePut, 'PUT'],
    ['messages', messagesPatch, 'PATCH'],
    ['history/restore', restorePost, 'POST'],
    ['history', historyPost, 'POST'],
    ['profile', profilePut, 'PUT'],
    ['schema', schemaPost, 'POST'],
  ] as const;

  for (const [name, handler, method] of mutationEndpoints) {
    it(`${name}: refuses a cross-site request even with a valid session`, async () => {
      const res = await (handler as never as (context: unknown) => Promise<Response>)({
        request: new Request(`${ORIGIN}/api/studio/${name}`, {
          method,
          headers: {
            'content-type': 'application/json',
            cookie: await ownerCookie(),
            origin: 'https://evil.example',
          },
          body: method === 'DELETE' ? undefined : JSON.stringify({ path: 'x', content: {} }),
        }),
        env: ENV,
      });
      expect(res.status).toBe(403);
      const data = (await res.json()) as { error?: string };
      expect(data.error).toBe('forbidden_origin');
    });

    it(`${name}: refuses a request with no session`, async () => {
      const res = await (handler as never as (context: unknown) => Promise<Response>)({
        request: new Request(`${ORIGIN}/api/studio/${name}`, {
          method,
          headers: { 'content-type': 'application/json', origin: ORIGIN },
          body: method === 'DELETE' ? undefined : JSON.stringify({ path: 'x', content: {} }),
        }),
        env: ENV,
      });
      expect(res.status).toBe(401);
    });
  }

  it('allows the owner from the site origin through to validation', async () => {
    // Not 401 or 403: the request got past both doors and reached its own logic.
    const res = await savePut({
      request: new Request(`${ORIGIN}/api/studio/site/save`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json', cookie: await ownerCookie(), origin: ORIGIN },
        body: JSON.stringify({ path: 'portfolio-site/src/data/hero.json', content: {} }),
      }),
      env: ENV,
    } as never);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).not.toBe(401);
    expect(res.status).not.toBe(403);
  });
});

describe('sign-in', () => {
  it('refuses to start when the GitHub client is not configured', async () => {
    const res = await loginGet({
      request: new Request(`${ORIGIN}/api/studio/auth/login`),
      env: {} as never,
    } as never);
    expect(res.status).toBe(503);
  });

  it('uses an unguessable state and keeps it out of the URL', async () => {
    const res = await loginGet({
      request: new Request(`${ORIGIN}/api/studio/auth/login`),
      env: { GITHUB_CLIENT_ID: 'client' } as never,
    } as never);
    const location = res.headers.get('location') ?? '';
    const state = new URL(location).searchParams.get('state') ?? '';
    expect(state.length).toBeGreaterThanOrEqual(30);
    const setCookie = res.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Lax');
  });

  it('asks GitHub only for identity, not for repository write access', async () => {
    const res = await loginGet({
      request: new Request(`${ORIGIN}/api/studio/auth/login`),
      env: { GITHUB_CLIENT_ID: 'client' } as never,
    } as never);
    const scope = new URL(res.headers.get('location') ?? '').searchParams.get('scope');
    // Publishing uses GITHUB_TOKEN on the server; the user's login never needs to
    // grant the Studio rights over his repositories.
    expect(scope).toBe('read:user');
  });

  it('rejects a callback whose state does not match the cookie', async () => {
    const res = await callbackGet({
      request: new Request(`${ORIGIN}/api/studio/auth/callback?code=abc&state=attacker`, {
        headers: { cookie: 'studio_oauth_state=real-state' },
      }),
      env: OAUTH_ENV,
    } as never);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toContain('error=oauth_state');
  });

  it('rejects a callback with no state cookie at all', async () => {
    const res = await callbackGet({
      request: new Request(`${ORIGIN}/api/studio/auth/callback?code=abc&state=real-state`),
      env: OAUTH_ENV,
    } as never);
    expect(res.headers.get('location')).toContain('error=oauth_state');
  });

  it('refuses a GitHub account that is not the owner', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown) => {
        const url = String(input);
        if (url.includes('access_token')) {
          return new Response(JSON.stringify({ access_token: 'gho_x' }), { status: 200 });
        }
        return new Response(JSON.stringify({ login: 'not-leo', name: 'Impostor' }), { status: 200 });
      })
    );
    const res = await callbackGet({
      request: new Request(`${ORIGIN}/api/studio/auth/callback?code=abc&state=s1`, {
        headers: { cookie: 'studio_oauth_state=s1' },
      }),
      env: OAUTH_ENV,
    } as never);
    expect(res.headers.get('location')).toContain('error=unauthorized');
    // Critically, no session cookie is issued to a non-owner.
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('signs the owner in and sets an HttpOnly session cookie', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown) => {
        const url = String(input);
        if (url.includes('access_token')) {
          return new Response(JSON.stringify({ access_token: 'gho_x' }), { status: 200 });
        }
        return new Response(JSON.stringify({ login: 'leomabuku', name: 'Leo Mabuku' }), { status: 200 });
      })
    );
    const res = await callbackGet({
      request: new Request(`${ORIGIN}/api/studio/auth/callback?code=abc&state=s1`, {
        headers: { cookie: 'studio_oauth_state=s1', 'cf-connecting-ip': '1.2.3.4' },
      }),
      env: OAUTH_ENV,
    } as never);
    expect(res.headers.get('location')).toBe(`${ORIGIN}/studio/`);
    const cookies = res.headers.getSetCookie
      ? res.headers.getSetCookie().join('; ')
      : (res.headers.get('set-cookie') ?? '');
    expect(cookies).toContain('studio_session=');
    expect(cookies).toContain('HttpOnly');
    // The OAuth state cookie is cleared once used.
    expect(cookies).toContain('studio_oauth_state=;');
  });

  it('explains a GitHub outage instead of hanging or lying', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 500 })));
    const res = await callbackGet({
      request: new Request(`${ORIGIN}/api/studio/auth/callback?code=abc&state=s1`, {
        headers: { cookie: 'studio_oauth_state=s1' },
      }),
      env: OAUTH_ENV,
    } as never);
    expect(res.headers.get('location')).toContain('error=oauth_exchange');
  });

  it('rate limits repeated attempts from one address', async () => {
    const db = {
      prepare(query: string) {
        return {
          bind() {
            return this;
          },
          async first() {
            return query.includes('COUNT(*)') ? { n: 20 } : null;
          },
          async run() {
            return { success: true };
          },
          async all() {
            return { results: [] };
          },
        };
      },
    };
    const res = await callbackGet({
      request: new Request(`${ORIGIN}/api/studio/auth/callback?code=abc&state=s1`, {
        headers: { cookie: 'studio_oauth_state=s1', 'cf-connecting-ip': '9.9.9.9' },
      }),
      env: { ...OAUTH_ENV, STUDIO_DB: db } as never,
    } as never);
    expect(res.headers.get('location')).toContain('error=rate_limited');
  });

  it('hashes the client address in OAuth audit rows instead of storing the IP', async () => {
    const audit: Array<{ action: string; target: string }> = [];
    const db = {
      prepare(query: string) {
        let args: unknown[] = [];
        const chain = {
          bind(...values: unknown[]) {
            args = values;
            return chain;
          },
          async first() {
            return query.includes('COUNT(*)') ? { n: 0 } : null;
          },
          async run() {
            if (query.includes('INSERT INTO studio_audit_logs')) {
              audit.push({ action: String(args[2]), target: String(args[3]) });
            }
            return { success: true };
          },
          async all() {
            return { results: [] };
          },
        };
        return chain;
      },
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown) => {
        const url = String(input);
        if (url.includes('access_token')) return Response.json({ access_token: 'gho_x' });
        return Response.json({ login: 'leomabuku', name: 'Leo Mabuku' });
      })
    );
    const res = await callbackGet({
      request: new Request(`${ORIGIN}/api/studio/auth/callback?code=abc&state=s1`, {
        headers: { cookie: 'studio_oauth_state=s1', 'cf-connecting-ip': '1.2.3.4' },
      }),
      env: { ...OAUTH_ENV, STUDIO_DB: db } as never,
    } as never);
    expect(res.headers.get('location')).toBe(`${ORIGIN}/studio/`);
    const attempts = audit.filter((entry) => entry.action === 'auth.attempt');
    expect(attempts.length).toBeGreaterThan(0);
    expect(attempts.every((entry) => entry.target.startsWith('sha256:'))).toBe(true);
    expect(attempts.some((entry) => entry.target.includes('1.2.3.4'))).toBe(false);
  });

  it('does not issue a mobile token when its server-side OAuth state is missing', async () => {
    let tokenWrites = 0;
    const db = {
      prepare(query: string) {
        const chain = {
          bind() {
            return chain;
          },
          async first() {
            return query.includes('COUNT(*)') ? { n: 0 } : null;
          },
          async run() {
            if (query.includes('INSERT INTO studio_mobile_tokens')) tokenWrites += 1;
            return { success: true };
          },
          async all() {
            return { results: [] };
          },
        };
        return chain;
      },
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown) => {
        const url = String(input);
        if (url.includes('access_token')) return Response.json({ access_token: 'gho_x' });
        return Response.json({ login: 'leomabuku', name: 'Leo Mabuku' });
      })
    );
    const res = await callbackGet({
      request: new Request(`${ORIGIN}/api/studio/auth/callback?code=abc&state=mobile:missing`, {
        headers: { cookie: 'studio_oauth_state=mobile:missing' },
      }),
      env: { ...OAUTH_ENV, STUDIO_DB: db } as never,
    } as never);
    expect(res.headers.get('location')).toContain('error=oauth_state');
    expect(tokenWrites).toBe(0);
  });
});

describe('sign out', () => {
  it('clears the cookie', async () => {
    const res = await logoutPost({
      request: new Request(`${ORIGIN}/api/studio/auth/logout`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: ORIGIN, cookie: await ownerCookie() },
      }),
      env: ENV,
    } as never);
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toContain('Max-Age=0');
  });

  it('refuses a cross-site sign out, which could otherwise be used to log Leo out', async () => {
    const res = await logoutPost({
      request: new Request(`${ORIGIN}/api/studio/auth/logout`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://evil.example' },
      }),
      env: ENV,
    } as never);
    expect(res.status).toBe(403);
  });
});
