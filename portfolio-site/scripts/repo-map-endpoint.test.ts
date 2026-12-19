/**
 * The repository-map endpoint, with GitHub and D1 stubbed.
 *
 * Two things matter beyond "it returns a map": a rebuild must not silently lose
 * the previous map when GitHub fails, and the staleness answer must distinguish
 * "current" from "could not check". A refresh button that says "up to date" when
 * GitHub was unreachable is exactly the kind of quiet lie this Studio exists to
 * avoid.
 */

import { describe, expect, it, vi } from 'vitest';

import { onRequestGet, onRequestPost } from '../functions/api/studio/repo-map/index';

const SECRET = 'test-secret';
const ORIGIN = 'https://leomabuku.me';

const sign = async (payload: string) => {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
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

/** A key/value store shaped like the studio_state table. */
function stateDb(initial: Record<string, string> = {}) {
  const rows = new Map(Object.entries(initial));
  const writes: string[] = [];
  return {
    rows,
    writes,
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
          return value === undefined ? null : { value, updated_at: '2026-12-02T09:00:00.000Z' };
        },
        async all() {
          return { results: [] };
        },
        async run() {
          writes.push(q);
          rows.set(String(bound[0]), String(bound[1]));
          return { success: true };
        },
      };
      return runner;
    },
  };
}

const base64 = (text: string) => btoa(unescape(encodeURIComponent(text)));

interface FakeGitHub {
  head?: string | null;
  tree?: Array<{ path: string; type: string; size: number }> | null;
  files?: Record<string, string>;
  contentsStatus?: number;
}

function stubGitHub(option: FakeGitHub) {
  const calls: string[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);

    if (url.endsWith('/commits/master')) {
      if (!option.head) return new Response('{}', { status: 500 });
      return Response.json({ sha: option.head });
    }
    if (url.includes('/git/trees/')) {
      if (!option.tree) return new Response('{}', { status: 500 });
      return Response.json({ tree: option.tree });
    }
    if (url.includes('api.github.com') && url.includes('/contents/')) {
      if (option.contentsStatus && option.contentsStatus !== 200) return new Response('{}', { status: option.contentsStatus });
      const path = decodeURIComponent(url.split('/contents/')[1].split('?')[0]);
      const text = option.files?.[path];
      if (text === undefined) return new Response('{}', { status: 404 });
      return Response.json({ content: base64(text).replace(/(.{60})/g, '$1\n'), encoding: 'base64' });
    }
    return new Response('{}', { status: 404 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return calls;
}

const get = async (url: string, env: unknown) =>
  onRequestGet({ request: new Request(`${ORIGIN}${url}`, { headers: { cookie: await cookie() } }), env } as never);

const post = async (env: unknown) =>
  onRequestPost({
    request: new Request(`${ORIGIN}/api/studio/repo-map`, {
      method: 'POST',
      headers: { cookie: await cookie(), origin: ORIGIN, 'content-type': 'application/json' },
      body: '{}',
    }),
    env,
  } as never);

describe('GET /api/studio/repo-map', () => {
  it('requires the owner, like every other Studio read', async () => {
    const res = await onRequestGet({
      request: new Request(`${ORIGIN}/api/studio/repo-map`),
      env: { STUDIO_SESSION_SECRET: SECRET } as never,
    } as never);
    expect(res.status).toBe(401);
  });

  it('says nothing has been built yet, rather than pretending to be empty', async () => {
    const res = await get('/api/studio/repo-map', { STUDIO_SESSION_SECRET: SECRET, STUDIO_DB: stateDb() });
    const data = (await res.json()) as { ok: boolean; built: boolean; message: string };
    expect(data.ok).toBe(true);
    expect(data.built).toBe(false);
    expect(data.message).toContain('No repository map');
  });

  it('reports the stored map as current when master still points at its commit', async () => {
    const stored = {
      commit: 'aaaabbbbccccdddd',
      builtAt: '2026-12-01T09:00:00.000Z',
      files: [{ path: 'portfolio-site/src/lib/events.ts', kind: 'lib', bytes: 100 }],
      counts: { lib: 1 },
      read: 40,
    };
    stubGitHub({ head: 'aaaabbbbccccdddd' });
    const res = await get('/api/studio/repo-map', {
      STUDIO_SESSION_SECRET: SECRET,
      STUDIO_DB: stateDb({ 'repo-map:v1': JSON.stringify(stored) }),
    });
    const data = (await res.json()) as { stale: boolean | null; head: string; commit: string; read: number };
    expect(data.stale).toBe(false);
    expect(data.head).toBe('aaaabbbbccccdddd');
    expect(data.commit).toBe('aaaabbbbccccdddd');
    expect(data.read).toBe(40);
  });

  it('says it is stale when master has moved, and names both commits', async () => {
    const stored = { commit: 'aaaa111122223333', builtAt: 'x', files: [], counts: {}, read: 3 };
    stubGitHub({ head: 'bbbb444455556666' });
    const res = await get('/api/studio/repo-map', {
      STUDIO_SESSION_SECRET: SECRET,
      STUDIO_DB: stateDb({ 'repo-map:v1': JSON.stringify(stored) }),
    });
    const data = (await res.json()) as { stale: boolean | null; staleReason: string };
    expect(data.stale).toBe(true);
    expect(data.staleReason).toContain('aaaa111');
    expect(data.staleReason).toContain('bbbb444');
  });

  it('answers "unknown", not "current", when GitHub cannot be asked', async () => {
    const stored = { commit: 'aaaa111122223333', builtAt: 'x', files: [], counts: {}, read: 3 };
    stubGitHub({ head: null });
    const res = await get('/api/studio/repo-map', {
      STUDIO_SESSION_SECRET: SECRET,
      STUDIO_DB: stateDb({ 'repo-map:v1': JSON.stringify(stored) }),
    });
    const data = (await res.json()) as { stale: boolean | null; staleReason: string };
    expect(data.stale).toBeNull();
    expect(data.staleReason).toContain('could not be reached');
  });

  it('says so when the stored map is unreadable instead of returning nothing', async () => {
    stubGitHub({ head: 'abc' });
    const res = await get('/api/studio/repo-map', {
      STUDIO_SESSION_SECRET: SECRET,
      STUDIO_DB: stateDb({ 'repo-map:v1': '{not json' }),
    });
    expect(res.status).toBe(500);
    const data = (await res.json()) as { error: string; message: string };
    expect(data.error).toBe('map_corrupt');
    expect(data.message).toContain('Rebuild');
  });
});

describe('POST /api/studio/repo-map', () => {
  const tree = [
    { path: 'portfolio-site/src/pages/index.astro', type: 'blob', size: 4000 },
    { path: 'portfolio-site/functions/api/track.ts', type: 'blob', size: 3000 },
    { path: 'portfolio-site/src/lib/events.ts', type: 'blob', size: 2000 },
    { path: 'portfolio-site/db/schema.sql', type: 'blob', size: 900 },
    { path: 'portfolio-site/public/images/portrait.webp', type: 'blob', size: 90000 },
    { path: 'portfolio-site/src', type: 'tree', size: 0 },
  ];

  const files = {
    'portfolio-site/functions/api/track.ts': "export async function onRequestPost() { db.prepare('INSERT INTO visit_events VALUES (1)').run(); }",
    'portfolio-site/src/lib/events.ts': 'export const EVENT_TYPES = [];',
    'portfolio-site/db/schema.sql': 'CREATE TABLE visit_events (id INTEGER PRIMARY KEY);',
  };

  it('builds a map from the tree, reads source only, and stores it', async () => {
    const calls = stubGitHub({ head: 'deadbeefdeadbeef', tree, files });
    const db = stateDb();
    const res = await post({ STUDIO_SESSION_SECRET: SECRET, STUDIO_DB: db, GITHUB_TOKEN: 'ghp_x' });
    const data = (await res.json()) as {
      ok: boolean;
      commit: string;
      read: number;
      files: Array<{ path: string; routes?: string[]; tables?: string[] }>;
    };

    expect(data.ok).toBe(true);
    expect(data.commit).toBe('deadbeefdeadbeef');
    expect(data.read).toBe(3);

    const paths = data.files.map((file) => file.path);
    expect(paths).toContain('portfolio-site/functions/api/track.ts');
    expect(paths).not.toContain('portfolio-site/public/images/portrait.webp');
    expect(paths).not.toContain('portfolio-site/src');

    const track = data.files.find((file) => file.path.endsWith('track.ts'));
    expect(track?.routes).toEqual(['/api/track']);
    expect(track?.tables).toEqual(['visit_events']);

    // The token is sent, and the tree is requested for the head commit.
    expect(calls.some((url) => url.includes('/git/trees/deadbeefdeadbeef'))).toBe(true);
    expect(db.rows.has('repo-map:v1')).toBe(true);
  });

  it('keeps the previous map when GitHub returns no tree', async () => {
    stubGitHub({ head: 'deadbeefdeadbeef', tree: null });
    const previous = JSON.stringify({ commit: 'old', builtAt: 'x', files: [], counts: {} });
    const db = stateDb({ 'repo-map:v1': previous });
    const res = await post({ STUDIO_SESSION_SECRET: SECRET, STUDIO_DB: db });
    expect(res.status).toBe(502);
    const data = (await res.json()) as { error: string; message: string };
    expect(data.error).toBe('github_tree_failed');
    expect(data.message).toContain('unchanged');
    expect(db.rows.get('repo-map:v1')).toBe(previous);
  });

  it('keeps the previous map when GitHub cannot be reached at all', async () => {
    stubGitHub({ head: null });
    const previous = JSON.stringify({ commit: 'old', builtAt: 'x', files: [], counts: {} });
    const db = stateDb({ 'repo-map:v1': previous });
    const res = await post({ STUDIO_SESSION_SECRET: SECRET, STUDIO_DB: db });
    expect(res.status).toBe(502);
    expect((await res.json() as { error: string }).error).toBe('github_unreachable');
    expect(db.rows.get('repo-map:v1')).toBe(previous);
  });

  it('still maps paths when every file read fails, rather than returning an empty map', async () => {
    stubGitHub({ head: 'cafe', tree, contentsStatus: 403 });
    const res = await post({ STUDIO_SESSION_SECRET: SECRET, STUDIO_DB: stateDb() });
    const data = (await res.json()) as { ok: boolean; read: number; files: unknown[] };
    expect(data.ok).toBe(true);
    expect(data.read).toBe(0);
    expect(data.files.length).toBe(4);
  });

  it('refuses a cross-site rebuild before calling GitHub or writing D1', async () => {
    const calls = stubGitHub({ head: 'deadbeefdeadbeef', tree, files });
    const db = stateDb();
    const res = await onRequestPost({
      request: new Request(`${ORIGIN}/api/studio/repo-map`, {
        method: 'POST',
        headers: { cookie: await cookie(), origin: 'https://evil.example', 'content-type': 'application/json' },
        body: '{}',
      }),
      env: { STUDIO_SESSION_SECRET: SECRET, STUDIO_DB: db, GITHUB_TOKEN: 'ghp_x' },
    } as never);
    expect(res.status).toBe(403);
    expect(calls).toHaveLength(0);
    expect(db.rows.has('repo-map:v1')).toBe(false);
  });
});
