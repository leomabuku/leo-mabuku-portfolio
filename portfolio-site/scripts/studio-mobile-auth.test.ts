/**
 * Android authentication.
 *
 * The app holds a bearer token instead of a cookie, so these tests ask the
 * questions that matter for a credential that lives on a phone: is it stored in
 * a form that leaks nothing, does it expire, can it be revoked, can it be
 * replayed, and can it be swapped for a cookie to escape the CSRF rule.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createToken,
  hashToken,
  issueToken,
  listTokens,
  revokeAllTokens,
  verifyToken,
  TOKEN_PREFIX,
} from '../functions/api/studio/_lib/mobile';
import { readBearer, verifyAnySession } from '../functions/api/studio/_lib/session';
import { onRequestPost as tokenPost } from '../functions/api/studio/auth/token';
import { onRequestGet as messagesGet } from '../functions/api/studio/messages';
import { onRequestGet as releasesGet } from '../functions/api/studio/history/releases';
import { onRequestPut as savePut } from '../functions/api/studio/site/save';

const ORIGIN = 'https://leomabuku.me';
const SECRET = 'test-secret';

/** A D1 stand-in that keeps tokens and state in maps. */
function fakeDb() {
  const tokens = new Map<string, Record<string, unknown>>();
  const state = new Map<string, string>();
  let failNext = false;

  const prepare = (query: string) => {
    const q = query.replace(/\s+/g, ' ').trim();
    const runner = {
      args: [] as unknown[],
      bind(...args: unknown[]) {
        runner.args = args;
        return runner;
      },
      async run() {
        if (failNext) throw new Error('D1 write failed');
        if (q.startsWith('INSERT INTO studio_mobile_tokens')) {
          const [hash, label, actor, issued, expires] = runner.args as [string, string, string, number, number];
          tokens.set(hash, { label, actor, issued_at: issued, expires_at: expires, last_used_at: null, revoked_at: null });
        } else if (q.startsWith('UPDATE studio_mobile_tokens SET last_used_at')) {
          const [now, hash] = runner.args as [number, string];
          const row = tokens.get(hash);
          if (row) row.last_used_at = now;
        } else if (q.startsWith('UPDATE studio_mobile_tokens SET revoked_at')) {
          const [at] = runner.args as [number];
          for (const row of tokens.values()) if (!row.revoked_at) row.revoked_at = at;
        } else if (q.startsWith('INSERT INTO studio_state')) {
          const [key, value] = runner.args as [string, string];
          state.set(key, value);
        } else if (q.startsWith('DELETE FROM studio_state')) {
          state.delete(String(runner.args[0]));
        }
        return { success: true };
      },
      async first() {
        if (q.includes('FROM studio_mobile_tokens')) {
          const row = tokens.get(String(runner.args[0]));
          return row ?? null;
        }
        if (q.startsWith('DELETE FROM studio_state') && q.includes('RETURNING')) {
          const key = String(runner.args[0]);
          const value = state.get(key);
          state.delete(key);
          return value === undefined ? null : { value };
        }
        if (q.includes('FROM studio_state')) {
          const value = state.get(String(runner.args[0]));
          return value === undefined ? null : { value };
        }
        return null;
      },
      async all() {
        if (q.includes('FROM studio_mobile_tokens')) {
          return { results: [...tokens.values()] };
        }
        return { results: [] };
      },
    };
    return runner;
  };

  return { prepare, tokens, state, breakWrites: () => (failNext = true) };
}

const env = (db: ReturnType<typeof fakeDb>) =>
  ({ STUDIO_SESSION_SECRET: SECRET, STUDIO_DB: db, GITHUB_CLIENT_ID: 'client' }) as never;

describe('token creation', () => {
  it('has a recognisable prefix so a leaked token can be spotted', () => {
    expect(createToken().startsWith(TOKEN_PREFIX)).toBe(true);
  });

  it('is long enough to be unguessable', () => {
    // 32 random bytes base64url encoded is 43 characters.
    expect(createToken().replace(TOKEN_PREFIX, '').length).toBeGreaterThanOrEqual(42);
  });

  it('never repeats', () => {
    const seen = new Set(Array.from({ length: 200 }, () => createToken()));
    expect(seen.size).toBe(200);
  });

  it('stores only a hash, never the token itself', async () => {
    const db = fakeDb();
    const issued = await issueToken(env(db), { login: 'leomabuku', name: 'L', avatarUrl: '', exp: 0 }, 'Pixel');
    expect(issued.ok).toBe(true);
    const stored = JSON.stringify([...db.tokens.entries()]);
    expect(stored).not.toContain(issued.token!);
    expect(stored.length).toBeGreaterThan(10);
  });
});

describe('verifying an app token', () => {
  it('accepts a token it just issued', async () => {
    const db = fakeDb();
    const issued = await issueToken(env(db), { login: 'leomabuku', name: 'L', avatarUrl: '', exp: 0 }, 'Pixel');
    const check = await verifyToken(env(db), issued.token!);
    expect(check.valid).toBe(true);
    expect(check.session?.login).toBe('leomabuku');
  });

  it('rejects a token that was never issued', async () => {
    const db = fakeDb();
    await issueToken(env(db), { login: 'leomabuku', name: 'L', avatarUrl: '', exp: 0 }, 'Pixel');
    const check = await verifyToken(env(db), `${TOKEN_PREFIX}${'A'.repeat(43)}`);
    expect(check.valid).toBe(false);
    expect(check.reason).toContain('no longer recognised');
  });

  it('rejects a token that has expired', async () => {
    const db = fakeDb();
    const issued = await issueToken(env(db), { login: 'leomabuku', name: 'L', avatarUrl: '', exp: 0 }, 'Pixel');
    // Age it past its expiry.
    const hash = await hashToken(issued.token!);
    db.tokens.get(hash)!.expires_at = Math.floor(Date.now() / 1000) - 1;
    const check = await verifyToken(env(db), issued.token!);
    expect(check.valid).toBe(false);
    expect(check.reason).toContain('expired');
  });

  it('rejects a token issued to another account', async () => {
    const db = fakeDb();
    const issued = await issueToken(env(db), { login: 'someone-else', name: 'X', avatarUrl: '', exp: 0 }, 'Pixel');
    const check = await verifyToken(env(db), issued.token!);
    expect(check.valid).toBe(false);
    expect(check.reason).toContain('cannot use the Studio');
  });

  it('rejects a token revoked on its own', async () => {
    const db = fakeDb();
    const issued = await issueToken(env(db), { login: 'leomabuku', name: 'L', avatarUrl: '', exp: 0 }, 'Pixel');
    db.tokens.get(await hashToken(issued.token!))!.revoked_at = Math.floor(Date.now() / 1000);
    const check = await verifyToken(env(db), issued.token!);
    expect(check.valid).toBe(false);
    expect(check.reason).toContain('signed out');
  });

  it('is revoked by sign out everywhere, like a browser session', async () => {
    const db = fakeDb();
    const issued = await issueToken(env(db), { login: 'leomabuku', name: 'L', avatarUrl: '', exp: 0 }, 'Lost phone');
    expect((await verifyToken(env(db), issued.token!)).valid).toBe(true);

    const now = Math.floor(Date.now() / 1000);
    db.state.set('revoked_before', String(now));
    await revokeAllTokens(env(db), now);

    const check = await verifyToken(env(db), issued.token!);
    expect(check.valid).toBe(false);
  });

  it('rejects a randomly shaped string rather than querying for it', async () => {
    const db = fakeDb();
    const check = await verifyToken(env(db), 'not-a-token');
    expect(check.valid).toBe(false);
    expect(db.tokens.size).toBe(0);
  });

  it('says the database is missing instead of pretending the token is bad', async () => {
    const check = await verifyToken({ STUDIO_SESSION_SECRET: SECRET } as never, `${TOKEN_PREFIX}abc`);
    expect(check.valid).toBe(false);
    expect(check.reason).toContain('database');
  });

  it('refuses to issue a token when storage is missing', async () => {
    const issued = await issueToken({ STUDIO_SESSION_SECRET: SECRET } as never, { login: 'leomabuku', name: 'L', avatarUrl: '', exp: 0 }, 'Pixel');
    expect(issued.ok).toBe(false);
    expect(issued.message).toContain('STUDIO_DB');
  });
});

describe('the server accepts the app like the web', () => {
  const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

  it('authenticates a read with a bearer token', async () => {
    const db = fakeDb();
    const issued = await issueToken(env(db), { login: 'leomabuku', name: 'L', avatarUrl: '', exp: 0 }, 'Pixel');
    const res = await messagesGet({
      request: new Request(`${ORIGIN}/api/studio/messages`, { headers: bearer(issued.token!) }),
      env: env(db),
    } as never);
    expect(res.status).toBe(200);
  });

  it('authenticates a mutation with a bearer token and no Origin header', async () => {
    const db = fakeDb();
    const issued = await issueToken(env(db), { login: 'leomabuku', name: 'L', avatarUrl: '', exp: 0 }, 'Pixel');
    const res = await savePut({
      request: new Request(`${ORIGIN}/api/studio/site/save`, {
        method: 'PUT',
        headers: { ...bearer(issued.token!), 'content-type': 'application/json' },
        body: JSON.stringify({ path: 'portfolio-site/src/data/hero.json', content: {} }),
      }),
      env: env(db),
    } as never);
    // Past the door and into validation: the app does not need a browser origin.
    expect(res.status).not.toBe(401);
    expect(res.status).not.toBe(403);
  });

  it('still refuses a cookie mutation without an origin', async () => {
    // The CSRF rule must not have been loosened for browsers by adding the app.
    const db = fakeDb();
    const res = await savePut({
      request: new Request(`${ORIGIN}/api/studio/site/save`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json', cookie: 'studio_session=whatever' },
        body: JSON.stringify({ path: 'x', content: {} }),
      }),
      env: env(db),
    } as never);
    expect(res.status).toBe(401);
  });

  it('rejects an invalid bearer token on a read', async () => {
    const db = fakeDb();
    const res = await releasesGet({
      request: new Request(`${ORIGIN}/api/studio/history/releases`, { headers: bearer(`${TOKEN_PREFIX}bogus`) }),
      env: env(db),
    } as never);
    expect(res.status).toBe(401);
    const data = (await res.json()) as { message?: string };
    // The app is told what to do, which is the only useful thing on a phone.
    expect(data.message).toContain('Sign in again');
  });

  it('does not fall back to cookie auth when a bearer token is present but bad', async () => {
    // A broken app token must not silently become an anonymous request, and must
    // not be upgraded by an unrelated cookie.
    const db = fakeDb();
    const headers = { ...bearer(`${TOKEN_PREFIX}bogus`), cookie: 'studio_session=' };
    expect(await verifyAnySession(new Request(`${ORIGIN}/x`, { headers }), env(db))).toBeNull();
  });

  it('reads the bearer header in the forms clients actually send', () => {
    const make = (value: string) => new Request(`${ORIGIN}/x`, { headers: { authorization: value } });
    expect(readBearer(make('Bearer abc'))).toBe('abc');
    expect(readBearer(make('bearer abc'))).toBe('abc');
    expect(readBearer(make('  Bearer   abc  '))).toBe('abc');
    expect(readBearer(make('Basic abc'))).toBeNull();
    expect(readBearer(new Request(`${ORIGIN}/x`))).toBeNull();
  });
});

describe('one-time codes', () => {
  const browserSession = async () => {
    const now = Math.floor(Date.now() / 1000);
    const payload = btoa(JSON.stringify({ login: 'leomabuku', name: 'L', avatarUrl: '', iat: now, exp: now + 600 }))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload)));
    let binary = '';
    for (const b of sig) binary += String.fromCharCode(b);
    return `studio_session=${payload}.${btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
  };

  const mint = async (db: ReturnType<typeof fakeDb>) =>
    tokenPost({
      request: new Request(`${ORIGIN}/api/studio/auth/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: ORIGIN, cookie: await browserSession() },
        body: JSON.stringify({ label: 'Pixel 8' }),
      }),
      env: env(db),
    } as never);

  const exchange = async (db: ReturnType<typeof fakeDb>, code: string) =>
    tokenPost({
      request: new Request(`${ORIGIN}/api/studio/auth/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code }),
      }),
      env: env(db),
    } as never);

  it('mints a code from a signed-in browser', async () => {
    const db = fakeDb();
    const res = await mint(db);
    expect(res.status).toBe(200);
    const data = (await res.json()) as { code: string; expiresInSeconds: number };
    expect(data.code.length).toBeGreaterThan(30);
    expect(data.expiresInSeconds).toBe(300);
  });

  it('exchanges the code for a working token', async () => {
    const db = fakeDb();
    const { code } = (await (await mint(db)).json()) as { code: string };
    const res = await exchange(db, code);
    expect(res.status).toBe(200);
    const data = (await res.json()) as { token: string };
    expect((await verifyToken(env(db), data.token)).valid).toBe(true);
  });

  it('stamps the token with the label so devices can be told apart', async () => {
    const db = fakeDb();
    const { code } = (await (await mint(db)).json()) as { code: string };
    await exchange(db, code);
    const devices = await listTokens(env(db));
    expect(devices[0].label).toBe('Pixel 8');
  });

  it('refuses to reuse a code', async () => {
    const db = fakeDb();
    const { code } = (await (await mint(db)).json()) as { code: string };
    expect((await exchange(db, code)).status).toBe(200);
    const second = await exchange(db, code);
    expect(second.status).toBe(400);
    expect(((await second.json()) as { message: string }).message).toContain('already been used');
  });

  it('allows only one of two simultaneous exchanges to consume a code', async () => {
    const db = fakeDb();
    const { code } = (await (await mint(db)).json()) as { code: string };
    const responses = await Promise.all([exchange(db, code), exchange(db, code)]);
    expect(responses.map((res) => res.status).sort()).toEqual([200, 400]);
    expect(db.tokens.size).toBe(1);
  });

  it('refuses an expired code', async () => {
    const db = fakeDb();
    const { code } = (await (await mint(db)).json()) as { code: string };
    db.state.set(`mobile_code:${code}`, JSON.stringify({ actor: 'leomabuku', label: 'Pixel', at: Math.floor(Date.now() / 1000) - 400 }));
    const res = await exchange(db, code);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { message: string }).message).toContain('expired');
  });

  it('refuses a made-up code without touching the database token table', async () => {
    const db = fakeDb();
    const res = await exchange(db, 'not-a-real-code');
    expect(res.status).toBe(400);
    expect(db.tokens.size).toBe(0);
  });

  it('refuses to mint a code without a signed-in browser', async () => {
    const db = fakeDb();
    const res = await tokenPost({
      request: new Request(`${ORIGIN}/api/studio/auth/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: ORIGIN },
        body: JSON.stringify({}),
      }),
      env: env(db),
    } as never);
    expect(res.status).toBe(401);
  });

  it('refuses to mint a code from another site', async () => {
    const db = fakeDb();
    const res = await tokenPost({
      request: new Request(`${ORIGIN}/api/studio/auth/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'https://evil.example', cookie: await browserSession() },
        body: JSON.stringify({}),
      }),
      env: env(db),
    } as never);
    expect(res.status).toBe(403);
  });

  it('reports a storage failure rather than handing out a broken code', async () => {
    const db = fakeDb();
    db.breakWrites();
    const res = await mint(db);
    expect(res.status).toBe(502);
  });
});

describe('device list', () => {
  it('shows each device and whether it is still valid', async () => {
    const db = fakeDb();
    await issueToken(env(db), { login: 'leomabuku', name: 'L', avatarUrl: '', exp: 0 }, 'Pixel');
    await issueToken(env(db), { login: 'leomabuku', name: 'L', avatarUrl: '', exp: 0 }, 'Tablet');
    const devices = await listTokens(env(db));
    expect(devices.map((d) => d.label).sort()).toEqual(['Pixel', 'Tablet']);
    expect(devices.every((d) => !d.revoked)).toBe(true);
  });

  it('returns nothing rather than throwing when the database is absent', async () => {
    expect(await listTokens({ STUDIO_SESSION_SECRET: SECRET } as never)).toEqual([]);
  });
});

describe('the token endpoint never leaks the token where it can be logged', () => {
  it('does not put a token in the mint response', async () => {
    const db = fakeDb();
    const now = Math.floor(Date.now() / 1000);
    const payload = btoa(JSON.stringify({ login: 'leomabuku', name: 'L', avatarUrl: '', iat: now, exp: now + 600 }))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload)));
    let binary = '';
    for (const b of sig) binary += String.fromCharCode(b);
    const cookie = `studio_session=${payload}.${btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;

    const res = await tokenPost({
      request: new Request(`${ORIGIN}/api/studio/auth/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: ORIGIN, cookie },
        body: '{}',
      }),
      env: env(db),
    } as never);
    const text = await res.text();
    expect(text).not.toContain(TOKEN_PREFIX);
    expect(db.tokens.size).toBe(0);
  });
});

afterEach(() => vi.unstubAllGlobals());
