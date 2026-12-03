/**
 * Version history and rollback.
 *
 * The point of these tests is the part nobody can eyeball: that a restore puts
 * back exactly the bytes that were there, that a restore is itself undoable, and
 * that a restore refuses to clobber content somebody else changed in the
 * meantime. D1 is faked with a tiny in-memory store so the SQL shape is exercised
 * without needing a live database.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { diffContent, recordRevision, summarise } from '../functions/api/studio/_lib/history';
import { onRequestPost as restorePost } from '../functions/api/studio/history/restore';

const SECRET = 'test-secret';
/** Studio mutations must come from the site's own origin. */
const ORIGIN = 'https://leomabuku.me';

/* ------------------------------- session -------------------------------- */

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

const cookieFor = async () => {
  const session = { login: 'leomabuku', name: 'Leo', avatarUrl: '', exp: Math.floor(Date.now() / 1000) + 600 };
  const payload = btoa(JSON.stringify(session)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `studio_session=${payload}.${await sign(payload)}`;
};

/* --------------------------- a tiny D1 stand-in -------------------------- */

/**
 * Enough of the D1 interface for the real queries in _lib/history.ts and
 * restore.ts: prepare/bind/all/first/run, with very rough SQL matching.
 */
function fakeDb() {
  const revisions: Array<Record<string, unknown>> = [];
  const releases: Array<Record<string, unknown>> = [];

  const run = (query: string, values: unknown[]) => {
    const q = query.replace(/\s+/g, ' ').trim();
    if (/^INSERT INTO content_revisions/i.test(q)) {
      revisions.push({
        id: values[0], path: values[1], content: values[2], new_content: values[3],
        summary: values[4], commit_sha: values[5], source: values[6], actor: values[7],
        created_at: new Date().toISOString(),
      });
      return { success: true };
    }
    if (/^INSERT INTO content_releases/i.test(q)) {
      releases.push({
        id: values[0], paths: values[1], file_count: values[2], title: values[3],
        source: values[4], actor: values[5], status: values[6], commit_sha: null,
        pr_url: null, pr_number: null, branch: null, status_detail: null,
        created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      });
      return { success: true };
    }
    if (/^UPDATE content_revisions SET commit_sha/i.test(q)) {
      const row = revisions.find((r) => r.id === values[1]);
      if (row) row.commit_sha = values[0];
      return { success: true };
    }
    if (/^UPDATE content_releases SET/i.test(q)) return { success: true };
    return { success: true };
  };

  const all = (query: string, values: unknown[]) => {
    const q = query.replace(/\s+/g, ' ').trim();
    if (/created_at > \(SELECT created_at FROM content_revisions WHERE id = \?\)/i.test(q)) {
      const anchor = revisions.find((r) => r.id === values[1]);
      if (!anchor) return { results: [] };
      return {
        results: revisions.filter(
          (r) => r.path === values[0] && String(r.created_at) > String(anchor.created_at)
        ),
      };
    }
    if (/FROM content_revisions WHERE path = \? AND commit_sha = \?/i.test(q)) {
      return {
        results: revisions
          .filter((r) => r.path === values[0] && r.commit_sha === values[1])
          .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at))),
      };
    }
    if (/FROM content_revisions WHERE path = \?/i.test(q)) {
      return { results: revisions.filter((r) => r.path === values[0]) };
    }
    if (/FROM content_revisions/i.test(q)) return { results: [...revisions] };
    if (/FROM content_releases/i.test(q)) return { results: [...releases] };
    return { results: [] };
  };

  const first = (query: string, values: unknown[]) => {
    const q = query.replace(/\s+/g, ' ').trim();
    if (/FROM content_revisions WHERE id = \?/i.test(q)) {
      return revisions.find((r) => r.id === values[0]) ?? null;
    }
    if (/FROM content_releases WHERE id = \?/i.test(q)) {
      return releases.find((r) => r.id === values[0]) ?? null;
    }
    return null;
  };

  return {
    _revisions: revisions,
    _releases: releases,
    prepare(query: string) {
      return {
        bind: (...values: unknown[]) => ({
          run: async () => run(query, values),
          all: async () => all(query, values),
          first: async () => first(query, values),
        }),
        run: async () => run(query, []),
        all: async () => all(query, []),
      };
    },
  };
}

/* --------------------------------- diff --------------------------------- */

const heroBefore = {
  eyebrow: 'Hello',
  headline: 'From a question.\nTo a working system.',
  portrait: '/images/portrait.webp',
  description: 'Short.',
};

describe('diffContent', () => {
  it('finds a changed field and prints both sides', () => {
    const after = { ...heroBefore, headline: 'From a question.To a working system.' };
    const diff = diffContent(JSON.stringify(heroBefore), JSON.stringify(after));
    expect(diff.identical).toBe(false);
    expect(diff.changed).toBe(1);
    const change = diff.changes.find((c) => c.field === 'headline')!;
    expect(change.before).toContain('\n');
    expect(change.after).not.toContain('\n');
  });

  it('reports identical content as identical, with no changes', () => {
    const diff = diffContent(JSON.stringify(heroBefore), JSON.stringify(heroBefore));
    expect(diff.identical).toBe(true);
    expect(diff.changes).toHaveLength(0);
  });

  it('names the item inside an array instead of dumping the array', () => {
    const before = JSON.stringify([{ name: 'TongaLang' }, { name: 'SmartWater' }]);
    const after = JSON.stringify([{ name: 'TongaLang' }, { name: 'SmartWater Zambia' }]);
    const diff = diffContent(before, after);
    expect(diff.changes[0].field).toBe('[1].name');
    expect(diff.changes[0].after).toBe('SmartWater Zambia');
  });

  it('distinguishes added and removed values', () => {
    const before = JSON.stringify({ a: 1 });
    const after = JSON.stringify({ b: 2 });
    const diff = diffContent(before, after);
    expect(diff.removed).toBe(1); // a
    expect(diff.added).toBe(1); // b
  });

  it('keeps a diff readable by shortening very long values', () => {
    const diff = diffContent('{"a":"x"}', JSON.stringify({ a: 'y'.repeat(500) }));
    expect(diff.changes[0].after!.length).toBeLessThan(300);
    expect(diff.changes[0].after).toMatch(/…$/);
  });

  it('falls back to a raw comparison for non-JSON content', () => {
    const diff = diffContent('plain text', 'other text');
    expect(diff.changes[0].field).toBe('(raw text)');
    expect(diff.identical).toBe(false);
  });

  it('summarises which fields changed', () => {
    const after = { ...heroBefore, portrait: '/uploads/new.jpg' };
    const text = summarise(diffContent(JSON.stringify(heroBefore), JSON.stringify(after)));
    expect(text).toContain('portrait');
    expect(text).toContain('1 changed');
  });
});

/* ------------------------------- recording ------------------------------ */

describe('recordRevision', () => {
  it('stores the previous content, not just a description', async () => {
    const db = fakeDb();
    const id = await recordRevision({ STUDIO_DB: db } as never, {
      path: 'portfolio-site/src/data/hero.json',
      before: JSON.stringify(heroBefore),
      after: JSON.stringify({ ...heroBefore, portrait: '/uploads/x.jpg' }),
      source: 'editor',
      actor: 'leomabuku',
    });
    expect(id).toBeTruthy();
    const row = db._revisions[0];
    // This is the property rollback depends on.
    expect(row.content).toBe(JSON.stringify(heroBefore));
    expect(row.summary).toContain('portrait');
  });

  it('writes nothing when the publish changed nothing', async () => {
    const db = fakeDb();
    const same = JSON.stringify(heroBefore);
    const id = await recordRevision({ STUDIO_DB: db } as never, {
      path: 'portfolio-site/src/data/hero.json',
      before: same,
      after: same,
      source: 'editor',
      actor: 'leomabuku',
    });
    expect(id).toBeNull();
    expect(db._revisions).toHaveLength(0);
  });

  it('never throws when the database is missing', async () => {
    const id = await recordRevision({} as never, {
      path: 'p',
      before: 'a',
      after: 'b',
      source: 'editor',
      actor: 'x',
    });
    expect(id).toBeNull();
  });

  it('swallows a database failure rather than failing the publish', async () => {
    const broken = {
      prepare() {
        throw new Error('D1 is unhappy');
      },
    };
    const id = await recordRevision({ STUDIO_DB: broken } as never, {
      path: 'p',
      before: 'a',
      after: 'b',
      source: 'editor',
      actor: 'x',
    });
    expect(id).toBeNull();
  });
});

/* -------------------------------- restore ------------------------------- */

const base64 = (text: string) => Buffer.from(text, 'utf8').toString('base64');

const githubMock = (files: Record<string, string>) =>
  vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const match = /contents\/(.+?)(\?|$)/.exec(url);
    const path = match ? decodeURIComponent(match[1]) : '';
    const method = init?.method ?? 'GET';

    if (method === 'GET') {
      const content = files[path];
      if (content === undefined) return new Response('{}', { status: 404 });
      // GitHub wraps base64; the decoder must cope with that.
      const wrapped = base64(content).replace(/(.{60})/g, '$1\n');
      return new Response(JSON.stringify({ sha: `sha-${path.length}`, content: wrapped, encoding: 'base64' }), {
        status: 200,
      });
    }

    // PUT: record what was actually written, so the test can assert on the bytes.
    const body = JSON.parse(String(init?.body)) as { content: string };
    files[path] = Buffer.from(body.content, 'base64').toString('utf8');
    return new Response(JSON.stringify({ commit: { sha: `commit-${Object.keys(files).length}` } }), { status: 200 });
  });

async function callRestore(body: unknown, db = fakeDb(), files = {}) {
  const res = await restorePost({
    request: new Request('https://leomabuku.me/api/studio/history/restore', {
      method: 'POST',
      headers: {
        origin: 'https://leomabuku.me', 'content-type': 'application/json', cookie: await cookieFor() },
      body: JSON.stringify(body),
    }),
    env: { STUDIO_SESSION_SECRET: SECRET, GITHUB_TOKEN: 'token', STUDIO_DB: db } as never,
  } as never);
  return { res, json: (await res.json()) as Record<string, unknown>, db, files };
}

describe('POST /api/studio/history/restore', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const HERO = 'portfolio-site/src/data/hero.json';

  it('requires a session', async () => {
    const res = await restorePost({
      request: new Request('https://leomabuku.me/api/studio/history/restore', {
        method: 'POST',
        headers: { origin: 'https://leomabuku.me' },
        body: JSON.stringify({ revisionId: 'x' }),
      }),
      env: { STUDIO_SESSION_SECRET: SECRET, STUDIO_DB: fakeDb() } as never,
    } as never);
    expect(res.status).toBe(401);
  });

  it('puts back exactly the bytes that were there before', async () => {
    const db = fakeDb();
    const oldContent = JSON.stringify(heroBefore);
    const corrupted = JSON.stringify({ ...heroBefore, headline: 'From a question.To a working system.' });

    // Seed a revision: before = good, after = corrupted.
    await recordRevision({ STUDIO_DB: db } as never, {
      path: HERO, before: oldContent, after: corrupted, source: 'editor', actor: 'leomabuku',
    });

    const files: Record<string, string> = { [HERO]: corrupted };
    vi.stubGlobal('fetch', githubMock(files));

    const { res, json } = await callRestore({ revisionId: db._revisions[0].id as string }, db, files);

    expect(res.status).toBe(200);
    expect(json.ok).toBe(true);
    // The live file is now the OLD content, character for character.
    expect(files[HERO]).toBe(oldContent);
    expect(JSON.parse(files[HERO]).headline).toContain('\n');
  });

  it('records the restore as a new revision, so it can be undone', async () => {
    const db = fakeDb();
    const oldContent = JSON.stringify(heroBefore);
    const corrupted = JSON.stringify({ ...heroBefore, headline: 'broken' });
    await recordRevision({ STUDIO_DB: db } as never, {
      path: HERO, before: oldContent, after: corrupted, source: 'editor', actor: 'leomabuku',
    });

    const files: Record<string, string> = { [HERO]: corrupted };
    vi.stubGlobal('fetch', githubMock(files));
    await callRestore({ revisionId: db._revisions[0].id as string }, db, files);

    // Two rows now: the original edit and the restore that reversed it.
    expect(db._revisions).toHaveLength(2);
    const undoRow = db._revisions[1];
    expect(undoRow.source).toBe('restore');
    // Undoing the restore means going back to 'corrupted'.
    expect(undoRow.content).toBe(corrupted);
  });

  it('refuses to overwrite newer edits without force', async () => {
    const db = fakeDb();
    await recordRevision({ STUDIO_DB: db } as never, {
      path: HERO,
      before: JSON.stringify(heroBefore),
      after: JSON.stringify({ ...heroBefore, headline: 'v2' }),
      source: 'editor',
      actor: 'leomabuku',
    });
    // A second publish, newer than the revision being restored.
    await recordRevision({ STUDIO_DB: db } as never, {
      path: HERO,
      before: JSON.stringify({ ...heroBefore, headline: 'v2' }),
      after: JSON.stringify({ ...heroBefore, headline: 'v3' }),
      source: 'editor',
      actor: 'leomabuku',
    });
    // Make the ordering unambiguous (D1 has one-second resolution).
    db._revisions[1].created_at = new Date(Date.now() + 60_000).toISOString();

    const files: Record<string, string> = { [HERO]: JSON.stringify({ ...heroBefore, headline: 'v3' }) };
    vi.stubGlobal('fetch', githubMock(files));

    const { res, json } = await callRestore({ revisionId: db._revisions[0].id as string }, db, files);
    expect(res.status).toBe(409);
    expect(json.error).toBe('conflict');
    expect(String(json.message)).toContain('published again since');
    // Nothing was written.
    expect(JSON.parse(files[HERO]).headline).toBe('v3');
  });

  it('proceeds over newer edits when force is set', async () => {
    const db = fakeDb();
    await recordRevision({ STUDIO_DB: db } as never, {
      path: HERO, before: JSON.stringify(heroBefore),
      after: JSON.stringify({ ...heroBefore, headline: 'v2' }), source: 'editor', actor: 'leomabuku',
    });
    await recordRevision({ STUDIO_DB: db } as never, {
      path: HERO, before: JSON.stringify({ ...heroBefore, headline: 'v2' }),
      after: JSON.stringify({ ...heroBefore, headline: 'v3' }), source: 'editor', actor: 'leomabuku',
    });
    db._revisions[1].created_at = new Date(Date.now() + 60_000).toISOString();
    const files: Record<string, string> = { [HERO]: JSON.stringify({ ...heroBefore, headline: 'v3' }) };
    vi.stubGlobal('fetch', githubMock(files));

    const { res } = await callRestore({ revisionId: db._revisions[0].id as string, force: true }, db, files);
    expect(res.status).toBe(200);
    expect(JSON.parse(files[HERO]).headline).toContain('\n');
  });

  it('a dry run reports what it would do and writes nothing', async () => {
    const db = fakeDb();
    await recordRevision({ STUDIO_DB: db } as never, {
      path: HERO, before: JSON.stringify(heroBefore),
      after: JSON.stringify({ ...heroBefore, headline: 'broken' }), source: 'editor', actor: 'leomabuku',
    });
    const files: Record<string, string> = { [HERO]: JSON.stringify({ ...heroBefore, headline: 'broken' }) };
    const fetchSpy = githubMock(files);
    vi.stubGlobal('fetch', fetchSpy);

    const { res, json } = await callRestore({ revisionId: db._revisions[0].id as string, dryRun: true }, db, files);
    expect(res.status).toBe(200);
    expect(json.dryRun).toBe(true);
    expect(json.message).toContain('Nothing has been written');
    // Only reads happened; the file still holds the broken headline.
    expect(fetchSpy.mock.calls.every((call) => (call[1]?.method ?? 'GET') === 'GET')).toBe(true);
    expect(JSON.parse(files[HERO]).headline).toBe('broken');
  });

  it('explains that the first version of a file cannot be restored', async () => {
    const db = fakeDb();
    await recordRevision({ STUDIO_DB: db } as never, {
      path: HERO, before: null, after: '{"a":1}', source: 'editor', actor: 'leomabuku',
    });
    vi.stubGlobal('fetch', githubMock({}));
    const { res, json } = await callRestore({ revisionId: db._revisions[0].id as string }, db);
    expect(res.status).toBe(400);
    expect(String(json.message)).toContain('first version');
  });

  it('refuses a path the Studio does not own', async () => {
    const db = fakeDb();
    await recordRevision({ STUDIO_DB: db } as never, {
      path: 'portfolio-site/src/pages/index.astro', before: 'a', after: 'b', source: 'editor', actor: 'leomabuku',
    });
    vi.stubGlobal('fetch', githubMock({}));
    const { res, json } = await callRestore({ revisionId: db._revisions[0].id as string }, db);
    expect(res.status).toBe(400);
    expect(json.error).toBe('path_not_allowed');
  });

  it('says plainly what is missing when D1 is not bound', async () => {
    const res = await restorePost({
      request: new Request('https://leomabuku.me/api/studio/history/restore', {
        method: 'POST',
        headers: {
        origin: 'https://leomabuku.me', 'content-type': 'application/json', cookie: await cookieFor() },
        body: JSON.stringify({ revisionId: 'x' }),
      }),
      env: { STUDIO_SESSION_SECRET: SECRET, GITHUB_TOKEN: 'token' } as never,
    } as never);
    expect(res.status).toBe(503);
    expect(String(((await res.json()) as { message: string }).message)).toContain('STUDIO_DB');
  });

  it('reports an unknown revision instead of failing obscurely', async () => {
    vi.stubGlobal('fetch', githubMock({}));
    const { res, json } = await callRestore({ revisionId: 'does-not-exist' });
    expect(res.status).toBe(404);
    expect(json.error).toBe('not_found');
  });
});

/* ------------------------- undoing a new article ------------------------- */

/**
 * The undo of an article that was just created.
 *
 * This is the case that was broken in a way no other test could see: the release
 * only listed the generated index, and the index was not a path the Studio would
 * restore, so the undo refused with "not a file the Studio restores". It was found
 * by running the real handler under Wrangler, not here — these tests exist so it
 * cannot come back.
 */
describe('undoing a new article', () => {
  afterEach(() => vi.unstubAllGlobals());

  const INDEX = 'portfolio-site/src/content/notes/_index.generated.ts';
  const RECORD = 'portfolio-site/src/content/notes/field-notes.json';
  const INDEX_BEFORE = "import a from './a.json';\nexport const records = [\na,\n];\n";
  const INDEX_AFTER =
    "import a from './a.json';\nimport fieldNotes from './field-notes.json';\nexport const records = [\na,\nfieldNotes,\n];\n";

  /** A GitHub that keeps file state, including deletes. */
  const stateful = (files: Record<string, string>) => {
    const calls: Array<{ url: string; method: string }> = [];
    const mock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push({ url, method });

      if (method === 'DELETE') {
        const path = decodeURIComponent(/contents\/(.+)$/.exec(url)?.[1] ?? '');
        delete files[path];
        return new Response(JSON.stringify({ commit: { sha: 'delete-commit' } }), { status: 200 });
      }
      if (method === 'PUT') {
        const path = decodeURIComponent(/contents\/(.+)$/.exec(url)?.[1] ?? '');
        const body = JSON.parse(String(init?.body)) as { content: string };
        files[path] = Buffer.from(body.content, 'base64').toString('utf8');
        return new Response(JSON.stringify({ commit: { sha: `put-${path.length}` } }), { status: 200 });
      }
      // The folder listing.
      if (/\/contents\/portfolio-site\/src\/content\/notes\?/.test(url)) {
        const names = Object.keys(files)
          .filter((key) => key.startsWith('portfolio-site/src/content/notes/') && key.endsWith('.json'))
          .map((key) => ({ name: key.split('/').pop(), type: 'file' }));
        return new Response(JSON.stringify(names), { status: 200 });
      }
      const path = decodeURIComponent(/contents\/([^?]+)/.exec(url)?.[1] ?? '');
      const content = files[path];
      if (content === undefined) return new Response('{}', { status: 404 });
      return new Response(
        JSON.stringify({ sha: `sha-${path.length}`, content: base64(content), encoding: 'base64' }),
        { status: 200 }
      );
    });
    return { mock, calls };
  };

  it('takes the article off the site by restoring the index it was added to', async () => {
    const db = fakeDb();
    const files: Record<string, string> = { [INDEX]: INDEX_AFTER, [RECORD]: '{"slug":"field-notes"}' };

    /*
     * What the create route records: one revision, of the index, and one release
     * that names both files. The release and its revision share a commit sha —
     * that pairing is how a rollback finds the state each file had before it, so
     * it is the thing to reproduce here.
     */
    await recordRevision({ STUDIO_DB: db } as never, {
      path: INDEX, before: INDEX_BEFORE, after: INDEX_AFTER, source: 'editor', actor: 'leomabuku',
    });
    db._revisions[0].commit_sha = 'commit-1';
    const releaseId = `release-${Math.random()}`;
    db._releases.push({
      id: releaseId,
      paths: JSON.stringify([INDEX, RECORD]),
      commit_sha: 'commit-1',
      created_at: new Date().toISOString(),
    });

    const { mock } = stateful(files);
    vi.stubGlobal('fetch', mock);

    const { res, json } = await callRestore({ releaseId }, db, files);

    expect(res.status).toBe(200);
    expect(json.ok).toBe(true);
    // The index no longer lists the article, so it leaves the site and the feed.
    expect(files[INDEX]).toBe(INDEX_BEFORE);
    /*
     * The record file stays on purpose. It may hold writing, and deleting it
     * would throw that away to undo a listing; the response and the Studio both
     * say so. What must be true is that the site no longer knows about it.
     */
    expect(files[RECORD]).toBeDefined();
    expect(files[INDEX]).not.toContain('field-notes.json');
  });

  it('would rather refuse than overwrite a file it cannot read', async () => {
    const db = fakeDb();
    await recordRevision({ STUDIO_DB: db } as never, {
      path: INDEX, before: INDEX_BEFORE, after: INDEX_AFTER, source: 'editor', actor: 'leomabuku',
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes(INDEX)) return new Response(JSON.stringify({ sha: 'sha', content: '', encoding: 'base64' }), { status: 200 });
        return new Response('{}', { status: 404 });
      })
    );
    const { res, json } = await callRestore({ revisionId: db._revisions[0].id as string }, db);
    // An empty body with a sha is an unreadable file, not an absent one.
    expect(res.status).toBe(502);
    expect(json.error).toBe('github_fetch_failed');
  });
});
