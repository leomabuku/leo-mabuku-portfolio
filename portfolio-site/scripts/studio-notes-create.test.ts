/**
 * Creating a brand-new article.
 *
 * Two files have to change for a new article to exist: the record, and the
 * generated index that imports it. If only one lands, the site either loses the
 * article or fails to build — so these tests care less about "was a file written"
 * and more about "did both change together, atomically, with the index text the
 * build script expects".
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { onRequestPost as createPost, onRequestGet as createGet } from '../functions/api/studio/notes/create';
import { slugify, uniqueSlug, newArticleDraft, validateArticle } from '../functions/api/studio/_lib/articles';
import { notesIndexSource } from '../src/lib/notes-index';

const SECRET = 'test-secret';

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

const cookie = async () => {
  const session = { login: 'leomabuku', name: 'Leo Mabuku', avatarUrl: '', exp: Math.floor(Date.now() / 1000) + 600 };
  const payload = btoa(JSON.stringify(session)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `studio_session=${payload}.${await sign(payload)}`;
};

const EXISTING = ['from-an-idea-to-tongalang', 'greencode-48-hours', 'leo-studio-capabilities'];
const CURRENT_INDEX = notesIndexSource(EXISTING);

interface Call {
  url: string;
  method: string;
  body: Record<string, unknown> | null;
}

/** A GitHub that behaves like GitHub for the calls this endpoint makes. */
function stubGitHub(options: { refMoveFails?: boolean; failIndexRead?: boolean } = {}) {
  const calls: Call[] = [];
  const written: Record<string, string> = {};

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
      calls.push({ url, method, body });
      const json = (value: unknown, status = 200) =>
        new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });

      // The folder listing.
      if (url.includes('/contents/portfolio-site/src/content/notes?ref=')) {
        return json(EXISTING.map((slug) => ({ name: `${slug}.json`, type: 'file' })));
      }
      // The index, as it is now.
      if (url.includes('/contents/portfolio-site/src/content/notes/_index.generated.ts')) {
        if (options.failIndexRead) return json({ message: 'Not Found' }, 404);
        return json({ sha: 'index-sha', content: Buffer.from(CURRENT_INDEX).toString('base64'), encoding: 'base64' });
      }
      if (url.endsWith('/git/ref/heads/master')) return json({ object: { sha: 'head-sha' } });
      if (url.includes('/commits/head-sha')) return json({ commit: { tree: { sha: 'base-tree' } } });
      if (url.endsWith('/git/blobs')) {
        const text = Buffer.from(String(body?.content ?? ''), 'base64').toString('utf8');
        const sha = `blob-${Object.keys(written).length + 1}`;
        written[sha] = text;
        return json({ sha });
      }
      if (url.endsWith('/git/trees')) return json({ sha: 'new-tree' });
      if (url.endsWith('/git/commits')) return json({ sha: 'new-commit' });
      if (url.endsWith('/git/refs/heads/master')) {
        return options.refMoveFails ? json({ message: 'ref update failed' }, 422) : json({ ref: 'refs/heads/master' });
      }
      return json({ ok: true });
    })
  );

  return { calls, written };
}

const create = async (body: unknown, extraEnv: Record<string, unknown> = { GITHUB_TOKEN: 'test-token' }) =>
  createPost({
    request: new Request('https://studio.test/api/studio/notes/create', {
      method: 'POST',
      // The origin has to be the origin the request is served from: that is what
      // the CSRF guard compares, and a mismatched one is refused (which is the
      // point of it).
      headers: { origin: 'https://studio.test', 'content-type': 'application/json', cookie: await cookie() },
      body: JSON.stringify(body),
    }),
    env: { STUDIO_SESSION_SECRET: SECRET, ...extraEnv } as never,
  } as never);

afterEach(() => vi.unstubAllGlobals());

describe('slugs', () => {
  it('turns a title into a web address', () => {
    expect(slugify('What 48 Hours Taught Me')).toBe('what-48-hours-taught-me');
    expect(slugify("Leo's water map: a field report")).toBe('leos-water-map-a-field-report');
    expect(slugify('  Spaced   out  ')).toBe('spaced-out');
    expect(slugify('Café notes')).toBe('cafe-notes');
  });

  it('refuses to produce something that is not a slug', () => {
    expect(slugify('***')).toBe('');
    expect(slugify('!!! ??? ...')).toBe('');
  });

  it('keeps slugs inside the length a URL can hold', () => {
    expect(slugify('a'.repeat(200)).length).toBeLessThanOrEqual(60);
  });

  it('counts up rather than colliding', () => {
    expect(uniqueSlug('field-notes', [])).toBe('field-notes');
    expect(uniqueSlug('field-notes', ['field-notes'])).toBe('field-notes-2');
    expect(uniqueSlug('field-notes', ['field-notes', 'field-notes-2'])).toBe('field-notes-3');
  });
});

describe('a new article starts usable', () => {
  it('has the shape the page and the validator expect', () => {
    const draft = newArticleDraft({ slug: 'field-notes', title: 'Field notes', published: '3 December 2026', order: 4 });
    expect(draft.layout).toEqual({ heroTag: 'section', articleClass: '', showAvailabilityBanner: false });
    // A headline to start from, so the page has an <h1> the moment it exists.
    expect(draft.hero).toMatchObject({ standfirstRaw: '', chipsRaw: '' });
    expect(String((draft.hero as Record<string, unknown>).headingRaw)).toContain('Field notes');
    expect(String((draft.hero as Record<string, unknown>).eyebrowRaw)).toContain('{published}');
    expect(draft.order).toBe(4);
    expect(draft.waypoints).toBeNull();
    // Not published: a record with no body must not be able to reach the site.
    expect(draft.draft).toBe(true);
  });
});

describe('creating an article', () => {
  it('requires an owner session', async () => {
    const res = await createPost({
      request: new Request('https://studio.test/api/studio/notes/create', {
        method: 'POST',
        headers: { origin: 'https://studio.test', 'content-type': 'application/json' },
        body: JSON.stringify({ title: 'Something' }),
      }),
      env: { STUDIO_SESSION_SECRET: SECRET } as never,
    } as never);
    expect(res.status).toBe(401);
  });

  it('refuses a change that did not come from the Studio', async () => {
    const res = await createPost({
      request: new Request('https://studio.test/api/studio/notes/create', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: await cookie() },
        body: JSON.stringify({ title: 'Something' }),
      }),
      env: { STUDIO_SESSION_SECRET: SECRET } as never,
    } as never);
    expect(res.status).toBe(403);
  });

  it('refuses a title with nothing to make an address from', async () => {
    stubGitHub();
    const res = await create({ title: '***' });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { message: string }).message).toContain('no letters or numbers');
  });

  it('writes the record and the index in one commit', async () => {
    const { calls, written } = stubGitHub();
    const res = await create({ title: 'Field notes from Kitwe', topic: 'Building' });
    expect(res.status).toBe(200);

    const data = (await res.json()) as { ok: boolean; slug: string; path: string; order: number };
    expect(data.slug).toBe('field-notes-from-kitwe');
    expect(data.path).toBe('portfolio-site/src/content/notes/field-notes-from-kitwe.json');

    // Both files were uploaded as blobs.
    const contents = Object.values(written);
    expect(contents.some((text) => text.includes('"slug": "field-notes-from-kitwe"'))).toBe(true);

    // And both were in the single tree, so they land together.
    const treeCall = calls.find((call) => call.url.endsWith('/git/trees'));
    const tree = treeCall?.body as { tree: Array<{ path: string }> };
    expect(tree.tree.map((entry) => entry.path).sort()).toEqual([
      'portfolio-site/src/content/notes/_index.generated.ts',
      'portfolio-site/src/content/notes/field-notes-from-kitwe.json',
    ]);
  });

  it('writes the index exactly as the build script would', async () => {
    const { written } = stubGitHub();
    await create({ title: 'Field notes from Kitwe' });

    const indexText = Object.values(written).find((text) => text.includes('export const records'));
    expect(indexText).toBe(notesIndexSource([...EXISTING, 'field-notes-from-kitwe']));
    // Which is what `npm run notes:check` compares against, so CI stays green.
    expect(indexText).toContain("import fieldNotesFromKitwe from './field-notes-from-kitwe.json';");
  });

  it('moves master with a commit that is not a force-push', async () => {
    const { calls } = stubGitHub();
    await create({ title: 'Field notes from Kitwe' });

    const move = calls.find((call) => call.url.endsWith('/git/refs/heads/master'));
    expect(move?.method).toBe('PATCH');
    expect(move?.body).toMatchObject({ sha: 'new-commit', force: false });
  });

  it('picks a free address when the title is already taken', async () => {
    stubGitHub();
    const res = await create({ title: 'From an idea to TongaLang' });
    const data = (await res.json()) as { slug: string };
    expect(data.slug).toBe('from-an-idea-to-tongalang-2');
  });

  it('puts the new article last in the reading order', async () => {
    stubGitHub();
    const res = await create({ title: 'Field notes' });
    const data = (await res.json()) as { order: number };
    expect(data.order).toBe(EXISTING.length + 1);
  });

  it('says what an undo can and cannot put back', async () => {
    stubGitHub();
    const res = await create({ title: 'Field notes' });
    const data = (await res.json()) as { undo: { restores: string; leaves: string } };
    expect(data.undo.restores).toContain('index');
    expect(data.undo.leaves).toContain('field-notes.json');
  });

  it('reports a moved branch instead of overwriting it', async () => {
    stubGitHub({ refMoveFails: true });
    const res = await create({ title: 'Field notes' });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { message: string }).message).toContain('nothing changed');
  });

  it('creates nothing when the index cannot be read', async () => {
    const { calls } = stubGitHub({ failIndexRead: true });
    const res = await create({ title: 'Field notes' });
    expect(res.status).toBe(502);
    // No blob was written, so nothing half-exists.
    expect(calls.some((call) => call.url.endsWith('/git/blobs'))).toBe(false);
  });

  it('needs a token before touching anything', async () => {
    stubGitHub();
    const res = await create({ title: 'Field notes' }, {});
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: string }).error).toBe('not_configured');
  });
});

describe('the address preview', () => {
  it('needs a session', async () => {
    const res = await createGet({
      request: new Request('https://leomabuku.me/api/studio/notes/create?title=x'),
      env: { STUDIO_SESSION_SECRET: SECRET } as never,
    } as never);
    expect(res.status).toBe(401);
  });

  it('predicts the address without writing anything', async () => {
    const { calls } = stubGitHub();
    const res = await createGet({
      request: new Request('https://leomabuku.me/api/studio/notes/create?title=Field%20notes%20from%20Kitwe', {
        headers: { cookie: await cookie() },
      }),
      env: { STUDIO_SESSION_SECRET: SECRET } as never,
    } as never);
    const data = (await res.json()) as { slug: string; preview: string };
    expect(data.slug).toBe('field-notes-from-kitwe');
    expect(data.preview).toBe('/notes/field-notes-from-kitwe/');
    expect(calls).toHaveLength(0);
  });
});


describe('a draft is not on the site', () => {
  it('cannot be published until it has a body', () => {
    const draft = newArticleDraft({ slug: 'field-notes', title: 'Field notes', published: '3 December 2026', order: 4 });
    const asPublished = { ...draft, draft: false };
    const verdict = validateArticle(asPublished, 'field-notes', []);
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) expect(verdict.issue).toContain('body');
  });

  it('is accepted while it is still a draft', () => {
    const draft = newArticleDraft({ slug: 'field-notes', title: 'Field notes', published: '3 December 2026', order: 4 });
    expect(validateArticle(draft, 'field-notes', []).ok).toBe(true);
  });

  it('leaves the published list entirely', async () => {
    const { publishedArticles } = await import('../src/data/notes-content');
    const draft = newArticleDraft({ slug: 'field-notes', title: 'Field notes', published: '3 December 2026', order: 9 });
    // The rule the site reads: `!archived && !draft`.
    const isPublic = (record: Record<string, unknown>) => !record.archived && !record.draft;
    expect(isPublic(draft as Record<string, unknown>)).toBe(false);
    expect(publishedArticles.every((article) => !article.draft)).toBe(true);
  });
});
