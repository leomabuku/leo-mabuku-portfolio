import { createSessionCookie as createManifestOwnerCookie } from '../functions/api/studio/_lib/session';
/**
 * An article is the one thing in the Studio that can publish a whole page, so
 * its rules are tested harder than a JSON section's: what it accepts, what it
 * refuses, and what path it writes to.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { onRequestPut as savePut } from '../functions/api/studio/site/save';
import { onRequestGet as manifestGet } from '../functions/api/studio/site/manifest';
import { articleSlugFromPath, validateArticle } from '../functions/api/studio/_lib/articles';
import { articles } from '../src/data/notes-content';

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

const put = async (body: unknown, extraEnv: Record<string, unknown> = {}) =>
  savePut({
    request: new Request('https://leomabuku.me/api/studio/site/save', {
      method: 'PUT',
      headers: { origin: 'https://leomabuku.me', 'content-type': 'application/json', cookie: await cookie() },
      body: JSON.stringify(body),
    }),
    env: { STUDIO_SESSION_SECRET: SECRET, ...extraEnv },
  } as never);

/** A real article, deep-cloned so a test cannot damage the shared record. */
const sample = () => JSON.parse(JSON.stringify(articles[0])) as Record<string, unknown>;

/**
 * A record the site does not already have.
 *
 * The validator treats the file being written as the authority on identity, so a
 * record with an existing slug but no file behind it is a collision. Tests that
 * are not about that rule start from a fresh slug.
 */
const fresh = (overrides: Record<string, unknown> = {}) => ({ ...sample(), slug: 'a-new-article', ...overrides });

afterEach(() => vi.unstubAllGlobals());

describe('article paths', () => {
  it('recognises an article file and nothing else', () => {
    expect(articleSlugFromPath('portfolio-site/src/content/notes/my-piece.json')).toBe('my-piece');
    expect(articleSlugFromPath('portfolio-site/src/content/notes/index.ts')).toBeNull();
    expect(articleSlugFromPath('portfolio-site/src/data/notes.ts')).toBeNull();
    expect(articleSlugFromPath('portfolio-site/src/content/notes/Bad Slugs.json')).toBeNull();
    expect(articleSlugFromPath('portfolio-site/src/content/notes/../secret.json')).toBeNull();
  });
});

describe('article validation', () => {
  it('accepts every article that is already published', () => {
    articles.forEach((article) => {
      const result = validateArticle(article, article.slug);
      expect(result.ok, article.slug).toBe(true);
    });
  });

  it('refuses an article whose file name and slug disagree', () => {
    const result = validateArticle(sample(), 'another-slug');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issue).toContain('must match');
  });

  it('refuses a slug that is not URL-safe', () => {
    for (const slug of ['My Article', 'trailing-', '', 'with_underscore', '../escape']) {
      const record = { ...sample(), slug };
      expect(validateArticle(record, null).ok, slug).toBe(false);
    }
  });

  it('refuses an empty body', () => {
    const record = { ...sample(), prose: '   ' };
    const result = validateArticle(record, null);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issue).toContain('body');
  });

  it('refuses unbalanced markup, which would break the page', () => {
    const record = { ...sample(), prose: `${sample().prose}<div class="stray">` };
    const result = validateArticle(record, null);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issue).toContain('<div>');
  });

  it('refuses a second article with a slug that is already taken', () => {
    // Editing an article keeps its own slug, so that is allowed.
    const ownRecord = JSON.parse(JSON.stringify(articles[1])) as Record<string, unknown>;
    expect(validateArticle(ownRecord, articles[1].slug).ok).toBe(true);
    // A different file claiming an existing slug is refused.
    // A new file cannot take a slug that is already published. (Without a path
    // at all, the validator is being asked about a record whose file is not
    // known yet — creating one — so the collision check is what should fire.)
    const clash = validateArticle({ ...sample(), slug: articles[1].slug }, null);
    expect(clash.ok).toBe(false);
    if (!clash.ok) expect(clash.issue).toContain('already exists');
  });

  it('refuses a date it cannot read', () => {
    expect(validateArticle(fresh({ published: 'soonish' }), 'a-new-article').ok).toBe(false);
    expect(validateArticle(fresh({ published: '12 November 2026' }), 'a-new-article').ok).toBe(true);
  });

  it('refuses a hero without a headline', () => {
    const record = sample();
    (record.hero as Record<string, unknown>).headingRaw = '<p>no heading here</p>';
    const result = validateArticle(record, null);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issue).toContain('<h1>');
  });

  it('refuses a waypoint that does not link within the page', () => {
    const record = sample();
    record.waypoints = [{ date: 'Jan 2026', label: 'Start', href: 'https://example.com' }];
    const result = validateArticle(record, null);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issue).toContain('same page');
  });

  it('refuses a social image that is not a site path', () => {
    for (const image of ['https://example.com/cover.png', '/uploads/../secret.png', '/private/cover.png']) {
      expect(validateArticle(fresh({ seo: { image } }), 'a-new-article').ok, image).toBe(false);
    }
    expect(validateArticle(fresh({ seo: { image: '/images/notes/cover.png' } }), 'a-new-article').ok).toBe(true);
  });

  it('writes the record back in a stable key order', () => {
    const result = validateArticle(fresh(), 'a-new-article');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const keys = Object.keys(JSON.parse(result.text) as Record<string, unknown>);
    expect(keys.slice(0, 5)).toEqual(['slug', 'title', 'description', 'published', 'readingTime']);
    expect(result.text.endsWith('\n')).toBe(true);
  });

  it('keeps an archive decision as a boolean', () => {
    expect(validateArticle(fresh({ archived: 'yes' }), 'a-new-article').ok).toBe(false);
    expect(validateArticle(fresh({ archived: true }), 'a-new-article').ok).toBe(true);
  });
});

describe('publishing an article', () => {
  it('commits to the article’s own file, not to a template path', async () => {
    const calls: Array<{ url: string; method: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({
          url: String(input),
          method: init?.method ?? 'GET',
          body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {},
        });
        if (init?.method === 'PUT') {
          return new Response(JSON.stringify({ commit: { sha: 'abc123', html_url: 'https://github.com/x' } }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ sha: 'old-sha' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      })
    );

    const article = sample();
    const res = await put(
      { path: `portfolio-site/src/content/notes/${String(article.slug)}.json`, content: article },
      { GITHUB_TOKEN: 'test-token' }
    );
    expect(res.status).toBe(200);

    const write = calls.find((c) => c.method === 'PUT');
    expect(write?.url).toContain(`/contents/portfolio-site/src/content/notes/${String(article.slug)}.json`);

    const body = write?.body as { content: string };
    const decoded = JSON.parse(Buffer.from(body.content, 'base64').toString('utf8')) as Record<string, unknown>;
    expect(decoded.slug).toBe(article.slug);
    expect(decoded.prose).toBe(article.prose);
  });

  it('creates a new article by committing a new file, with no sha', async () => {
    const calls: Array<{ url: string; method: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({
          url: String(input),
          method: init?.method ?? 'GET',
          body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {},
        });
        if (init?.method === 'PUT') {
          return new Response(JSON.stringify({ commit: { sha: 'new123' } }), { status: 200, headers: { 'content-type': 'application/json' } });
        }
        // The file does not exist yet.
        return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
      })
    );

    const article = fresh();
    const res = await put(
      { path: 'portfolio-site/src/content/notes/a-new-article.json', content: article },
      { GITHUB_TOKEN: 'test-token' }
    );
    expect(res.status).toBe(200);

    const write = calls.find((c) => c.method === 'PUT');
    expect(write?.body.sha).toBeUndefined();
    expect(String(write?.body.message)).toContain('add');
  });

  it('will not invent a section file that has gone missing', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}', { status: 404 }))
    );
    const res = await put(
      { path: 'portfolio-site/src/data/experience.json', content: articles.length ? [] : [] },
      { GITHUB_TOKEN: 'test-token' }
    );
    // An empty list is valid content, so this reaches the read and must stop there.
    expect(res.status).toBe(404);
  });

  it('writes SEO overrides into the record, not as loose keys', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        if (init?.method === 'PUT') {
          return new Response(JSON.stringify({ commit: { sha: 'abc' } }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ sha: 'old-sha' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      })
    );

    const article = {
      ...sample(),
      seo: { title: 'A better search title | Leo Mabuku', description: 'A sharper description for search results.' },
      index: { title: 'Shorter listing headline', dek: 'A shorter summary for the notes index.' },
    };

    // The endpoint only gets here if the record validated, so the write is where
    // the shape can be checked: overrides must stay nested groups, and the loose
    // form keys must never reach the file.
    const calls: Array<{ body: Record<string, unknown> }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        if (init?.method === 'PUT') {
          calls.push({ body: JSON.parse(String(init.body)) as Record<string, unknown> });
          return new Response(JSON.stringify({ commit: { sha: 'abc' } }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ sha: 'old-sha' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      })
    );

    const res = await put(
      { path: `portfolio-site/src/content/notes/${String(article.slug)}.json`, content: article },
      { GITHUB_TOKEN: 'test-token' }
    );
    expect(res.status).toBe(200);

    const written = JSON.parse(Buffer.from(String(calls[0]?.body.content), 'base64').toString('utf8')) as Record<
      string,
      unknown
    >;
    expect(written.seo).toEqual({ title: 'A better search title | Leo Mabuku', description: 'A sharper description for search results.' });
    expect(written.index).toEqual({ title: 'Shorter listing headline', dek: 'A shorter summary for the notes index.' });
    expect(written).not.toHaveProperty('seoTitle');
    expect(written).not.toHaveProperty('indexDek');
  });

  it('refuses an invalid article before it reaches GitHub', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        calls.push(String(input));
        return new Response('{}', { status: 200 });
      })
    );

    const res = await put(
      { path: 'portfolio-site/src/content/notes/broken.json', content: { ...sample(), slug: 'broken', prose: '' } },
      { GITHUB_TOKEN: 'test-token' }
    );
    expect(res.status).toBe(400);
    expect(calls).toHaveLength(0);
  });
});

describe('articles in the site manifest', () => {
  it('lists every article with the file it publishes to', async () => {
    const res = await manifestGet({ request: new Request('https://leomabuku.me/api/studio/site/manifest', { headers: { cookie: await createManifestOwnerCookie({ login: 'leomabuku', name: 'Leo', avatarUrl: '' }, 'manifest-test-secret', true) } }), env: { STUDIO_SESSION_SECRET: 'manifest-test-secret' } } as never);
    const data = (await res.json()) as {
      sections: Array<{ id: string; records: Array<{ id: string; path?: string; title: string }> }>;
    };
    const section = data.sections.find((s) => s.id === 'articles');
    expect(section?.records).toHaveLength(articles.length);
    section?.records.forEach((record) => {
      expect(record.path).toBe(`portfolio-site/src/content/notes/${record.id}.json`);
    });
  });

  it('sends each record in the shape the validator accepts', async () => {
    // A round-trip regression: the manifest used to send `order` as the string
    // "1", so publishing an article without changing anything was refused with
    // "the reading order must be a number".
    const res = await manifestGet({ request: new Request('https://leomabuku.me/api/studio/site/manifest', { headers: { cookie: await createManifestOwnerCookie({ login: 'leomabuku', name: 'Leo', avatarUrl: '' }, 'manifest-test-secret', true) } }), env: { STUDIO_SESSION_SECRET: 'manifest-test-secret' } } as never);
    const data = (await res.json()) as {
      sections: Array<{ id: string; fields: Array<{ key: string; type: string }>; records: Array<{ id: string; path?: string; fields: Record<string, unknown> }> }>;
    };
    const section = data.sections.find((s) => s.id === 'articles');
    expect(section?.fields.find((f) => f.key === 'order')?.type).toBe('number');

    section?.records.forEach((record) => {
      expect(typeof record.fields.order, record.id).toBe('number');
      expect(typeof record.fields.archived, record.id).toBe('boolean');
      // The validator is asked about the record as the editor sends it: the flat
      // form mirrors folded back, and the slug taken from the record's file.
      const { indexTitle, indexDek, seoTitle, seoDescription, seoImage, ...record0 } = record.fields as Record<string, unknown>;
      void indexTitle, void indexDek, void seoTitle, void seoDescription, void seoImage;
      const result = validateArticle({ ...record0, slug: record.id }, record.id);
      expect(result.ok, result.ok ? record.id : `${record.id}: ${result.issue}`).toBe(true);
    });
  });

  it('never hands the editor a template path to write to', async () => {
    const res = await manifestGet({ request: new Request('https://leomabuku.me/api/studio/site/manifest', { headers: { cookie: await createManifestOwnerCookie({ login: 'leomabuku', name: 'Leo', avatarUrl: '' }, 'manifest-test-secret', true) } }), env: { STUDIO_SESSION_SECRET: 'manifest-test-secret' } } as never);
    const data = (await res.json()) as { sections: Array<{ id: string; file: string; records: Array<{ path?: string }> }> };
    const section = data.sections.find((s) => s.id === 'articles');
    expect(section?.file).toContain('<slug>');
    section?.records.forEach((record) => expect(record.path).not.toContain('<slug>'));
  });
});
