import { createSessionCookie as createManifestOwnerCookie } from '../functions/api/studio/_lib/session';
/**
 * The Site Editor writes real content files, so its guard rails are tested the
 * same way the contact form's are: what it accepts, what it refuses, and what it
 * would hand to GitHub.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { onRequestPut as savePut } from '../functions/api/studio/site/save';
import { onRequestGet as manifestGet } from '../functions/api/studio/site/manifest';
import { onRequestPost as trackPost } from '../functions/api/track';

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

const cookie = async () => {
  const session = { login: 'leomabuku', name: 'Leo Mabuku', avatarUrl: '', exp: Math.floor(Date.now() / 1000) + 600 };
  const payload = btoa(JSON.stringify(session)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `studio_session=${payload}.${await sign(payload)}`;
};

const validProfile = {
  name: 'Leo Mabuku',
  title: 'Software Developer',
  shortTitle: 'Software Developer',
  location: 'Lusaka, Zambia',
  email: 'hello@leomabuku.me',
  phone: '+260770464736',
  github: 'https://github.com/leomabuku',
  linkedin: 'https://www.linkedin.com/in/leo-mabuku-7a2645330/',
  avatar: '/leo-mabuku-portrait.png',
  intro: 'I build software end to end.',
  availability: 'Open to graduate roles.',
  status: 'IoT intern at CodeAlpha',
};

const put = async (body: unknown, extraEnv: Record<string, unknown> = {}) =>
  savePut({
    request: new Request('https://leomabuku.me/api/studio/site/save', {
      method: 'PUT',
      headers: {
        origin: 'https://leomabuku.me', 'content-type': 'application/json', cookie: await cookie() },
      body: JSON.stringify(body),
    }),
    env: { STUDIO_SESSION_SECRET: SECRET, ...extraEnv },
  } as never);

afterEach(() => vi.unstubAllGlobals());

describe('site manifest', () => {
  it('lists the real sections of the site', async () => {
    const res = await manifestGet({ request: new Request('https://leomabuku.me/api/studio/site/manifest', { headers: { cookie: await createManifestOwnerCookie({ login: 'leomabuku', name: 'Leo', avatarUrl: '' }, 'manifest-test-secret', true) } }), env: { STUDIO_SESSION_SECRET: 'manifest-test-secret' } } as never);
    const data = (await res.json()) as { sections: Array<{ id: string; records: unknown[] }> };

    const ids = data.sections.map((s) => s.id);
    expect(ids).toEqual(
      expect.arrayContaining(['profile', 'experience', 'education', 'certifications', 'skills', 'hackathons', 'projects', 'notes'])
    );

    const projects = data.sections.find((s) => s.id === 'projects');
    expect(projects?.records.length).toBe(8);

    const profile = data.sections.find((s) => s.id === 'profile');
    expect(profile?.records).toHaveLength(1);
  });

  it('maps sections to the pages that render them', async () => {
    const res = await manifestGet({ request: new Request('https://leomabuku.me/api/studio/site/manifest', { headers: { cookie: await createManifestOwnerCookie({ login: 'leomabuku', name: 'Leo', avatarUrl: '' }, 'manifest-test-secret', true) } }), env: { STUDIO_SESSION_SECRET: 'manifest-test-secret' } } as never);
    const data = (await res.json()) as { pages: Array<{ path: string; sections: string[] }> };
    expect(data.pages.find((p) => p.path === '/resume/')?.sections).toContain('experience');
  });
});

describe('site save', () => {
  it('requires an owner session', async () => {
    const res = await savePut({
      request: new Request('https://leomabuku.me/api/studio/site/save', { method: 'PUT', headers: { origin: 'https://leomabuku.me' },
        body: '{}' }),
      env: { STUDIO_SESSION_SECRET: SECRET },
    } as never);
    expect(res.status).toBe(401);
  });

  it('refuses files the editor does not own', async () => {
    for (const path of ['portfolio-site/package.json', 'portfolio-site/src/data/notes.ts', '.github/workflows/x.yml']) {
      const res = await put({ path, content: {} });
      expect(res.status, path).toBe(400);
    }
  });

  it('protects the owner name and required fields', async () => {
    const renamed = await put({ path: 'portfolio-site/src/data/profile.json', content: { ...validProfile, name: 'Someone' } });
    expect(((await renamed.json()) as { message: string }).message).toContain('owner name');

    const noEmail = await put({ path: 'portfolio-site/src/data/profile.json', content: { ...validProfile, email: '' } });
    expect(((await noEmail.json()) as { message: string }).message).toContain('email');
  });

  it('refuses a malformed project before reaching GitHub', async () => {
    const res = await put({
      path: 'portfolio-site/src/data/projects.json',
      content: [{ slug: 'Bad Slug', name: 'X', shortDescription: 'y', problem: 'p', solution: 's', evidence: 'e' }],
    });
    expect(res.status).toBe(400);
  });

  it('refuses duplicates and missing copy', async () => {
    const base = { slug: 'a', name: 'A', shortDescription: 'y', problem: 'p', solution: 's', evidence: 'e' };
    expect((await put({ path: 'portfolio-site/src/data/projects.json', content: [base, base] })).status).toBe(400);

    const noEvidence = await put({
      path: 'portfolio-site/src/data/projects.json',
      content: [{ ...base, evidence: '' }],
    });
    expect(noEvidence.status).toBe(400);
  });

  it('refuses a section of the wrong shape', async () => {
    expect((await put({ path: 'portfolio-site/src/data/education.json', content: {} })).status).toBe(400);
    expect((await put({ path: 'portfolio-site/src/data/profile.json', content: [] })).status).toBe(400);
  });

  it('reports a missing token only after the content is valid', async () => {
    const res = await put({ path: 'portfolio-site/src/data/profile.json', content: validProfile });
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: string }).error).toBe('not_configured');
  });

  it('commits a valid edit to master through the contents API', async () => {
    const calls: Array<{ url: string; method: string; body: unknown }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        calls.push({ url, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : null });
        if (init?.method === 'PUT') {
          return new Response(
            JSON.stringify({ commit: { sha: 'abc123', html_url: 'https://github.com/x/commit/abc123' } }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({ sha: 'old-sha' }), { status: 200, headers: { 'content-type': 'application/json' } });
      })
    );

    const res = await put(
      { path: 'portfolio-site/src/data/profile.json', content: validProfile },
      { GITHUB_TOKEN: 'test-token' }
    );
    const data = (await res.json()) as { ok: boolean; commit: string };

    expect(data.ok).toBe(true);
    expect(data.commit).toBe('abc123');

    const write = calls.find((c) => c.method === 'PUT');
    const body = write?.body as { sha: string; branch: string; message: string; content: string };
    expect(body.branch).toBe('master');
    expect(body.sha).toBe('old-sha');
    expect(body.message).toContain('from Leo Studio');

    const decoded = JSON.parse(Buffer.from(body.content, 'base64').toString('utf8')) as { name: string; status: string };
    expect(decoded.name).toBe('Leo Mabuku');
    expect(decoded.status).toBe('IoT intern at CodeAlpha');
  });
});

describe('visit tracking', () => {
  const trackEnv = (rows: unknown[][] = []) => ({
    STUDIO_DB: {
      prepare: () => ({
        bind: (...values: unknown[]) => {
          rows.push(values);
          return { run: async () => ({ success: true }) };
        },
      }),
    },
  });

  const post = (body: unknown, headers: Record<string, string> = {}) =>
    trackPost({
      request: new Request('https://leomabuku.me/api/track', {
        method: 'POST',
        headers: {
        origin: 'https://leomabuku.me', 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
      }),
      env: trackEnv(),
    } as never);

  it('stores coarse geography and drops the IP', async () => {
    const rows: unknown[][] = [];
    const res = await trackPost({
      request: new Request('https://leomabuku.me/api/track', {
        method: 'POST',
        headers: {
        origin: 'https://leomabuku.me',
          'content-type': 'application/json',
          'cf-connecting-ip': '41.77.12.9',
          'user-agent': 'Mozilla/5.0 (iPhone) AppleWebKit Safari/604.1',
        },
        body: JSON.stringify({ path: '/work/', referrer: 'https://news.ycombinator.com/item?id=1' }),
      }),
      env: trackEnv(rows),
    } as never);

    expect(((await res.json()) as { stored: boolean }).stored).toBe(true);
    const values = rows[0];
    expect(values).toContain('/work/');
    expect(values).toContain('news.ycombinator.com');
    expect(values).toContain('mobile');
    expect(values).toContain('Safari');
    expect(JSON.stringify(values)).not.toContain('41.77.12.9');
  });

  it('never records the studio itself', async () => {
    const rows: unknown[][] = [];
    await trackPost({
      request: new Request('https://leomabuku.me/api/track', {
        method: 'POST',
        headers: {
        origin: 'https://leomabuku.me', 'content-type': 'application/json' },
        body: JSON.stringify({ path: '/studio/' }),
      }),
      env: trackEnv(rows),
    } as never);
    expect(rows).toHaveLength(0);
  });

  it('drops location when the visitor sends a privacy signal', async () => {
    const rows: unknown[][] = [];
    const request = new Request('https://leomabuku.me/api/track', {
      method: 'POST',
      headers: {
        origin: 'https://leomabuku.me', 'content-type': 'application/json', 'sec-gpc': '1' },
      body: JSON.stringify({ path: '/' }),
    });
    Object.defineProperty(request, 'cf', { value: { country: 'ZM', city: 'Kitwe' } });

    await trackPost({ request, env: trackEnv(rows) } as never);
    expect(rows[0][4]).toBeNull(); // country
    expect(rows[0][6]).toBeNull(); // city
  });

  it('ignores cross-site posts', async () => {
    const res = await trackPost({
      request: new Request('https://leomabuku.me/api/track', {
        method: 'POST',
        headers: {
        origin: 'https://leomabuku.me', 'content-type': 'application/json', origin: 'https://evil.example' },
        body: JSON.stringify({ path: '/' }),
      }),
      env: trackEnv(),
    } as never);
    expect(res.status).toBe(403);
  });

  it('succeeds quietly when the database is absent', async () => {
    const res = await post({ path: '/' });
    expect(((await res.json()) as { ok: boolean }).ok).toBe(true);
  });
});
