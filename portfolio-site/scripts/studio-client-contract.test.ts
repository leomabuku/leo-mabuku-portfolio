/**
 * The contract between the Studio's browser code and its API.
 *
 * These tests exist because of a specific bug: adding an origin check to every
 * mutation silently broke "Sign out", which called `fetch` with a bare POST. The
 * unit tests for the server all passed and the unit tests for the UI all passed,
 * and the feature was broken anyway.
 *
 * So this file sends the *exact* headers `studioFetch` sends to the *real*
 * handlers, and asserts that the request gets past the security gate. If someone
 * changes one side of the protocol, this fails.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { onRequestPut as savePut } from '../functions/api/studio/site/save';
import { onRequestPost as logoutPost } from '../functions/api/studio/auth/logout';
import { onRequestPost as revokePost } from '../functions/api/studio/auth/revoke';
import { onRequestPost as restorePost } from '../functions/api/studio/history/restore';
import { onRequestPatch as messagesPatch } from '../functions/api/studio/messages';
import { onRequestPost as schemaPost } from '../functions/api/studio/schema';
import { studioFetch } from '../src/scripts/studio-api';

const SECRET = 'test-secret';
const ORIGIN = 'https://leomabuku.me';

const sign = async (payload: string) => {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(SECRET),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload)));
  let binary = '';
  for (const b of sig) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const b64 = (value: string) => btoa(value).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const cookie = async () => {
  const now = Math.floor(Date.now() / 1000);
  const payload = b64(JSON.stringify({ login: 'leomabuku', name: 'L', avatarUrl: '', iat: now, exp: now + 600 }));
  return `studio_session=${payload}.${await sign(payload)}`;
};

/**
 * Routes `studioFetch`'s outgoing Request into a Pages handler.
 *
 * The Request the client built is handed to the handler untouched, which is the
 * whole point: it proves the client is capable of satisfying the server.
 */
async function throughClient(
  handler: (context: unknown) => Promise<Response>,
  path: string,
  options: RequestInit,
  env: Record<string, unknown> = {}
): Promise<Response> {
  let captured: Request | null = null;
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    // The browser resolves the relative path against the page; Node needs the
    // base spelled out. Only the URL resolution differs — the headers are the
    // client's own, which is what this test is about.
    const built = new Request(new URL(String(input), ORIGIN), init);
    captured = new Request(built, {
      headers: { ...Object.fromEntries(built.headers), cookie: await cookie() },
    });
    const response = await handler({ request: captured, env: { STUDIO_SESSION_SECRET: SECRET, ...env } });
    return response;
  });
  // studioFetch resolves against the page origin.
  vi.stubGlobal('window', { location: { origin: ORIGIN } });
  const result = await studioFetch(path, options);
  expect(captured).not.toBeNull();
  return new Response(JSON.stringify(result.data), { status: result.status });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the browser can satisfy the server it talks to', () => {
  it('sign out reaches the handler instead of being refused', async () => {
    const res = await throughClient(logoutPost as never, '/api/studio/auth/logout', {
      method: 'POST',
      body: '{}',
    });
    expect(res.status).toBe(200);
  });

  it('publishing reaches content validation rather than the security gate', async () => {
    const res = await throughClient(
      savePut as never,
      '/api/studio/site/save',
      { method: 'PUT', body: JSON.stringify({ path: 'portfolio-site/src/data/hero.json', content: {} }) },
      { GITHUB_TOKEN: 'token' }
    );
    expect(res.status).not.toBe(401);
    expect(res.status).not.toBe(403);
  });

  it('restoring a revision is accepted by the gate', async () => {
    const res = await throughClient(restorePost as never, '/api/studio/history/restore', {
      method: 'POST',
      body: JSON.stringify({ revisionId: 'nope' }),
    });
    expect(res.status).not.toBe(401);
    expect(res.status).not.toBe(403);
  });

  it('updating a message status is accepted by the gate', async () => {
    const res = await throughClient(messagesPatch as never, '/api/studio/messages', {
      method: 'PATCH',
      body: JSON.stringify({ id: 'x', status: 'read' }),
    });
    expect(res.status).not.toBe(401);
    expect(res.status).not.toBe(403);
  });

  it('creating the tables is accepted by the gate', async () => {
    const res = await throughClient(schemaPost as never, '/api/studio/schema', { method: 'POST', body: '{}' });
    expect(res.status).not.toBe(401);
    expect(res.status).not.toBe(403);
  });

  it('sign out everywhere is accepted by the gate', async () => {
    const res = await throughClient(revokePost as never, '/api/studio/auth/revoke', {
      method: 'POST',
      body: '{}',
    });
    expect(res.status).not.toBe(401);
    expect(res.status).not.toBe(403);
  });

  it('sends the multipart content type unchanged for uploads', async () => {
    let seen: Request | null = null;
    vi.stubGlobal('window', { location: { origin: ORIGIN } });
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      seen = new Request(new URL(String(input), ORIGIN), init);
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
    const form = new FormData();
    form.append('file', new Blob(['x']), 'a.png');
    await studioFetch('/api/studio/media/upload', { method: 'POST', body: form });
    expect(seen!.headers.get('content-type')).toContain('multipart/form-data');
    expect(seen!.headers.get('origin')).toBe(ORIGIN);
  });
});

describe('failures are always explained in words', () => {
  it('turns an expired session into an instruction', async () => {
    vi.stubGlobal('window', { location: { origin: ORIGIN } });
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ ok: false }), { status: 401 }));
    const result = await studioFetch('/api/studio/overview');
    expect(result.ok).toBe(false);
    expect(result.message).toContain('Sign in');
  });

  it('turns a network failure into an instruction', async () => {
    vi.stubGlobal('window', { location: { origin: ORIGIN } });
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('Failed to fetch');
    });
    const result = await studioFetch('/api/studio/overview');
    expect(result.message).toContain('connection');
  });

  it('prefers the server’s own explanation when it has one', async () => {
    vi.stubGlobal('window', { location: { origin: ORIGIN } });
    vi.stubGlobal(
      'fetch',
      async () =>
        new Response(
          JSON.stringify({ ok: false, error: 'invalid_content', message: 'The hero needs a headline.' }),
          { status: 400 }
        )
    );
    const result = await studioFetch('/api/studio/site/save', { method: 'PUT', body: '{}' });
    expect(result.message).toBe('The hero needs a headline.');
  });

  it('never shows a bare status code', async () => {
    vi.stubGlobal('window', { location: { origin: ORIGIN } });
    for (const status of [400, 403, 404, 409, 429, 500, 502, 503]) {
      vi.stubGlobal('fetch', async () => new Response('not json', { status }));
      const result = await studioFetch('/api/studio/overview');
      expect(result.message).not.toMatch(/^\d+$/);
      expect(result.message.length).toBeGreaterThan(10);
    }
  });
});
