/**
 * The hero contract.
 *
 * These tests exist because a real publish on 3 December 2026 joined the
 * headline into "From a question.To a working system." and shipped it, with the
 * deploy reported green. Nothing caught it: the editor's single-line input
 * destroyed the newline, and the validator only checked that the field was a
 * non-empty string.
 *
 * So these assert the invariants the page actually depends on, not that the
 * fields exist.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { onRequestPut as savePut } from '../functions/api/studio/site/save';

const SECRET = 'test-secret';
/** Studio mutations must come from the site's own origin. */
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

const cookieFor = async () => {
  const session = { login: 'leomabuku', name: 'Leo', avatarUrl: '', exp: Math.floor(Date.now() / 1000) + 600 };
  const payload = btoa(JSON.stringify(session)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `studio_session=${payload}.${await sign(payload)}`;
};

/** The real shape of hero.json, so a passing test means the real page is safe. */
const validHero = {
  eyebrow: 'Hello, I’m Leo.',
  headline: 'From a question.\nTo a working system.',
  description: 'I build the app, the API and the parts that hold them together.',
  portrait: '/images/portrait.webp',
  portraitAlt: 'Leo Mabuku',
  captionName: 'Leo Mabuku',
  captionRole: 'Software developer',
  toplineLeft: 'Zambia',
  toplineRight: 'Available',
  primaryCtaLabel: 'See the work',
  primaryCtaHref: '/work/',
  secondaryCtaLabel: 'About me',
  secondaryCtaHref: '/about/',
  highlightTitle: 'GreenCode Hackathon 2026',
  highlightBody: 'GreenCode Hackathon · Zambia 2026\nBuilt SmartWater Zambia with my team in 48 hours.',
  highlightHref: '/notes/greencode-48-hours/',
};

let committed: Record<string, unknown> | null = null;

async function save(hero: unknown) {
  committed = null;
  const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    if ((init?.method ?? 'GET') === 'PUT') {
      const body = JSON.parse(String(init?.body)) as { content: string };
      committed = JSON.parse(Buffer.from(body.content, 'base64').toString('utf8')) as Record<string, unknown>;
      return new Response(JSON.stringify({ commit: { sha: 'abc123' } }), { status: 200 });
    }
    return new Response(
      JSON.stringify({
        sha: 'file-sha',
        content: Buffer.from(JSON.stringify(validHero), 'utf8').toString('base64'),
        encoding: 'base64',
      }),
      { status: 200 }
    );
  });
  vi.stubGlobal('fetch', fetchMock);

  const res = await savePut({
    request: new Request('https://leomabuku.me/api/studio/site/save', {
      method: 'PUT',
      headers: {
        origin: 'https://leomabuku.me', 'content-type': 'application/json', cookie: await cookieFor() },
      body: JSON.stringify({ path: 'portfolio-site/src/data/hero.json', content: hero }),
    }),
    env: { STUDIO_SESSION_SECRET: SECRET, GITHUB_TOKEN: 'token' } as never,
  } as never);

  return { res, json: (await res.json()) as { ok: boolean; message?: string; error?: string } };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('hero content contract', () => {
  it('accepts the hero exactly as it should be', async () => {
    const { res, json } = await save(validHero);
    expect(res.status).toBe(200);
    expect(json.ok).toBe(true);
    // The newline survived the round trip.
    expect(String(committed?.headline)).toBe('From a question.\nTo a working system.');
  });

  it('refuses a headline whose line break was lost, with an instruction', async () => {
    const { res, json } = await save({ ...validHero, headline: 'From a question.To a working system.' });
    expect(res.status).toBe(400);
    expect(json.error).toBe('invalid_content');
    expect(String(json.message)).toMatch(/line break/i);
    // Nothing reached GitHub.
    expect(committed).toBeNull();
  });

  it('refuses a headline with three lines', async () => {
    const { res, json } = await save({ ...validHero, headline: 'one\ntwo\nthree' });
    expect(res.status).toBe(400);
    expect(String(json.message)).toContain('exactly two lines');
    expect(committed).toBeNull();
  });

  it('refuses a headline with an empty second line', async () => {
    const { res } = await save({ ...validHero, headline: 'From a question.\n   ' });
    expect(res.status).toBe(400);
    expect(committed).toBeNull();
  });

  it('refuses a blank headline', async () => {
    const { res } = await save({ ...validHero, headline: '' });
    expect(res.status).toBe(400);
  });

  it('refuses an achievement badge with too many lines', async () => {
    const { res, json } = await save({ ...validHero, highlightBody: 'a\nb\nc\nd' });
    expect(res.status).toBe(400);
    expect(String(json.message)).toContain('at most three lines');
  });

  it('accepts a portrait that is uploaded to R2 rather than in the repository', async () => {
    // This is the normal case now: the image lives in R2, not in git.
    const { res } = await save({ ...validHero, portrait: '/uploads/1001302825-2026-12-03.jpg' });
    expect(res.status).toBe(200);
  });

  it('refuses a portrait that is not a site path', async () => {
    for (const portrait of ['https://example.com/me.png', 'portrait.webp', '/uploads/../secret.png']) {
      const { res } = await save({ ...validHero, portrait });
      expect(res.status, portrait).toBe(400);
    }
  });

  it('refuses a hero missing a call to action', async () => {
    const { res } = await save({ ...validHero, primaryCtaHref: '' });
    expect(res.status).toBe(400);
  });

  it('requires an owner session before anything is validated', async () => {
    const res = await savePut({
      request: new Request('https://leomabuku.me/api/studio/site/save', {
        method: 'PUT',
        headers: {
        origin: 'https://leomabuku.me', 'content-type': 'application/json' },
        body: JSON.stringify({ path: 'portfolio-site/src/data/hero.json', content: validHero }),
      }),
      env: { STUDIO_SESSION_SECRET: SECRET, GITHUB_TOKEN: 'token' } as never,
    } as never);
    expect(res.status).toBe(401);
  });
});
