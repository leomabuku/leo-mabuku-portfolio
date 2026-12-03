/**
 * What the assistant reads before it answers.
 *
 * This is the part that decides whether an answer is grounded, so the tests are
 * about the three ways it can go wrong: reading the wrong files, reading nothing
 * and pretending otherwise, and mixing this site's own analytics with Google's
 * numbers.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import { describeInvestigation, evidencePrompt, investigate, wantsAnalytics, windowFor } from '../functions/api/studio/ai/_investigate';
import { buildRepoMap } from '../src/lib/repo-map';

const SECRET = 'test-secret';
const COOKIE = 'studio_session=stub';

const sign = async (payload: string) => {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload)));
  let binary = '';
  for (const b of sig) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const signedCookie = async () => {
  const now = Math.floor(Date.now() / 1000);
  const payload = btoa(JSON.stringify({ login: 'leomabuku', name: 'L', avatarUrl: '', iat: now, exp: now + 600 }))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  return `studio_session=${payload}.${await sign(payload)}`;
};

const map = buildRepoMap({
  commit: 'abc1234def5678',
  builtAt: '2026-12-02T09:00:00.000Z',
  tree: [
    { path: 'portfolio-site/functions/api/contact.ts' },
    { path: 'portfolio-site/functions/api/studio/analytics.ts' },
    { path: 'portfolio-site/src/lib/events.ts' },
    { path: 'portfolio-site/src/pages/contact.astro' },
  ],
  texts: {
    'portfolio-site/functions/api/contact.ts': 'export async function onRequestPost() {}',
    'portfolio-site/src/lib/events.ts': 'export function classifySource() {}',
  },
});

/** D1 with the stored map, and empty answers for the analytics queries. */
function db(withMap: boolean) {
  return {
    prepare(query: string) {
      const q = query.replace(/\s+/g, ' ').trim();
      const runner = {
        bind: () => runner,
        async first() {
          if (q.includes('FROM studio_state')) return withMap ? { value: JSON.stringify(map), updated_at: 'x' } : null;
          return null;
        },
        async all() {
          return { results: q.includes('FROM projects') ? [{ slug: 'tongalang' }] : [] };
        },
        async run() {
          return { success: true };
        },
      };
      return runner;
    },
  };
}

const base64 = (text: string) => btoa(unescape(encodeURIComponent(text)));

function stubGitHub(files: Record<string, string>) {
  const seen: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      seen.push(url);
      const path = decodeURIComponent(url.split('/contents/')[1]?.split('?')[0] ?? '');
      const text = files[path];
      if (text === undefined) return new Response('{}', { status: 404 });
      return Response.json({ content: base64(text), encoding: 'base64' });
    })
  );
  return seen;
}

afterEach(() => vi.unstubAllGlobals());

describe('deciding whether a question needs the report', () => {
  it('recognises the questions that need measured numbers', () => {
    expect(wantsAnalytics('how did traffic move this month?')).toBe(true);
    expect(wantsAnalytics('which project gets the most clicks?')).toBe(true);
    expect(wantsAnalytics('search console impressions for the notes pages')).toBe(true);
    expect(wantsAnalytics('where is the contact endpoint defined?')).toBe(false);
    expect(wantsAnalytics('rewrite my status line')).toBe(false);
  });

  it('picks the window the question names, and thirty days otherwise', () => {
    expect(windowFor('what happened this week?')).toBe(7);
    expect(windowFor('how is this month going?')).toBe(30);
    expect(windowFor('how did the last quarter go?')).toBe(90);
    expect(windowFor('summarise the year')).toBe(365);
  });
});

describe('reading the repository', () => {
  it('reads the files the question points at, and labels them with the commit', async () => {
    stubGitHub({
      'portfolio-site/functions/api/contact.ts': 'export async function onRequestPost() { return sendMail(); }',
    });
    const result = await investigate({
      question: 'how does the contact endpoint send mail?',
      wantsData: false,
      env: { STUDIO_SESSION_SECRET: SECRET, STUDIO_DB: db(true) } as never,
      cookie: null,
      origin: 'https://leomabuku.me',
    });

    expect(result.usedMap).toBe(true);
    expect(result.commit).toBe('abc1234def5678');
    expect(result.files.map((file) => file.path)).toContain('portfolio-site/functions/api/contact.ts');
    const contact = result.files.find((file) => file.path.endsWith('contact.ts'));
    expect(contact?.why).toContain('endpoint');
    expect(contact?.text).toContain('sendMail');
    // Only the stubbed file is readable; the others 404, and that is reported
    // rather than hidden — the point is that the stubbed one is genuinely read.
    expect(result.problems.some((problem) => problem.includes('functions/api/contact.ts'))).toBe(false);
  });

  it('reports a file it could not read instead of quietly omitting it', async () => {
    stubGitHub({});
    const result = await investigate({
      question: 'how does the contact endpoint send mail?',
      wantsData: false,
      env: { STUDIO_SESSION_SECRET: SECRET, STUDIO_DB: db(true) } as never,
      cookie: null,
      origin: 'https://leomabuku.me',
    });
    expect(result.files).toEqual([]);
    expect(result.problems.join(' ')).toContain('could not be read from GitHub');
    expect(result.problems.join(' ')).toContain('abc1234');
  });

  it('says no map has been built rather than answering as if the code had been read', async () => {
    stubGitHub({});
    const result = await investigate({
      question: 'where is the analytics endpoint?',
      wantsData: false,
      env: { STUDIO_SESSION_SECRET: SECRET, STUDIO_DB: db(false) } as never,
      cookie: null,
      origin: 'https://leomabuku.me',
    });
    expect(result.usedMap).toBe(false);
    expect(result.files).toEqual([]);
    expect(result.problems.join(' ')).toContain('No repository map');
  });

  it('says so when D1 is not bound', async () => {
    stubGitHub({});
    const result = await investigate({
      question: 'anything',
      wantsData: false,
      env: { STUDIO_SESSION_SECRET: SECRET } as never,
      cookie: null,
      origin: 'https://leomabuku.me',
    });
    expect(result.problems.join(' ')).toContain('D1 is not bound');
  });

  it('reports missing D1 even when an automatic live map succeeds', async () => {
    const result = await investigate({
      question: 'contact endpoint', wantsData: false,
      env: { STUDIO_SESSION_SECRET: SECRET } as never, cookie: null, origin: 'https://leomabuku.me',
      fetchImpl: (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/commits/')) return Response.json({ sha: 'abcdef1234567' });
        if (url.includes('/git/trees/')) return Response.json({ tree: [{ type: 'blob', path: 'portfolio-site/functions/api/contact.ts' }] });
        return Response.json({ content: base64('export const onRequestPost = () => {};') });
      }) as typeof fetch,
    });
    expect(result.commit).toBe('abcdef1234567');
    expect(result.files).toHaveLength(1);
    expect(result.problems.join(' ')).toContain('D1 is not bound');
  });

  it('cuts a very large file and says that it did', async () => {
    stubGitHub({ 'portfolio-site/functions/api/contact.ts': 'x'.repeat(20000) });
    const result = await investigate({
      question: 'contact endpoint',
      wantsData: false,
      env: { STUDIO_SESSION_SECRET: SECRET, STUDIO_DB: db(true) } as never,
      cookie: null,
      origin: 'https://leomabuku.me',
    });
    const file = result.files.find((entry) => entry.path.endsWith('contact.ts'));
    expect(file?.text.length).toBe(12000);
    expect(file?.truncated).toBe(true);
    expect(evidencePrompt(result)).toContain('truncated to the first 12,000 characters');
  });
});

describe('reading the analytics', () => {
  it('attaches the real report, for the window the question implies', async () => {
    stubGitHub({});
    const cookie = await signedCookie();
    const result = await investigate({
      question: 'how did visits move this week?',
      wantsData: true,
      env: { STUDIO_SESSION_SECRET: SECRET, STUDIO_DB: db(true) } as never,
      cookie,
      origin: 'https://leomabuku.me',
    });
    expect(result.analyticsDays).toBe(7);
    const report = result.analytics as { ok: boolean; days: number; definitions?: unknown; events?: unknown };
    expect(report.ok).toBe(true);
    expect(report.days).toBe(7);
    // The report's own definitions travel with it, so the prompt quotes them.
    expect(report.definitions).toBeTruthy();
    expect(report.events).toBeTruthy();
  });

  it('does not query the data for a question about code', async () => {
    stubGitHub({});
    const result = await investigate({
      question: 'where is the contact endpoint?',
      wantsData: false,
      env: { STUDIO_SESSION_SECRET: SECRET, STUDIO_DB: db(true) } as never,
      cookie: await signedCookie(),
      origin: 'https://leomabuku.me',
    });
    expect(result.analytics).toBeNull();
    expect(result.analyticsDays).toBeNull();
  });

  it('says the report was unavailable rather than answering from nothing', async () => {
    stubGitHub({});
    const result = await investigate({
      question: 'how did traffic move?',
      wantsData: true,
      // No cookie: the analytics route will refuse, which is exactly what an
      // expired session in a browser would do.
      env: { STUDIO_SESSION_SECRET: SECRET, STUDIO_DB: db(true) } as never,
      cookie: null,
      origin: 'https://leomabuku.me',
    });
    expect(result.analytics).toBeNull();
  });
});

describe('the evidence block the model receives', () => {
  it('names every file and commit, and states that Search Console is separate', async () => {
    stubGitHub({ 'portfolio-site/functions/api/contact.ts': 'export const onRequestPost = () => {};' });
    const cookie = await signedCookie();
    const result = await investigate({
      question: 'contact endpoint clicks this month',
      wantsData: true,
      env: { STUDIO_SESSION_SECRET: SECRET, STUDIO_DB: db(true) } as never,
      cookie,
      origin: 'https://leomabuku.me',
    });
    const prompt = evidencePrompt(result);
    expect(prompt).toContain('## Evidence consulted for this request');
    expect(prompt).toContain('portfolio-site/functions/api/contact.ts');
    expect(prompt).toContain('commit abc1234');
    expect(prompt).toContain("This is this site's own visit data");
    expect(prompt).toContain('It is not Search Console data');
    expect(prompt).toContain('Never fill a gap');
  });

  it('puts read failures where the model cannot miss them', async () => {
    stubGitHub({});
    const result = await investigate({
      question: 'where is the contact endpoint?',
      wantsData: false,
      env: { STUDIO_SESSION_SECRET: SECRET, STUDIO_DB: db(true) } as never,
      cookie: null,
      origin: 'https://leomabuku.me',
    });
    const prompt = evidencePrompt(result);
    expect(prompt.indexOf('Read failures and gaps')).toBeLessThan(prompt.indexOf('No repository file was read'));
  });

  it('adds nothing to the prompt when there is nothing to say', () => {
    expect(
      evidencePrompt({
        usedMap: false,
        commit: null,
        stale: null,
        staleReason: null,
        files: [],
        problems: [],
        analytics: null,
        analyticsDays: null,
        recommendations: [],
        searchConsole: null,
      })
    ).toBe('');
  });

  it('describes the evidence for the transcript without the file bodies', async () => {
    stubGitHub({ 'portfolio-site/functions/api/contact.ts': 'SECRET_INTERNAL_DETAIL' });
    const result = await investigate({
      question: 'contact endpoint',
      wantsData: false,
      env: { STUDIO_SESSION_SECRET: SECRET, STUDIO_DB: db(true) } as never,
      cookie: null,
      origin: 'https://leomabuku.me',
    });
    const described = describeInvestigation(result);
    expect(JSON.stringify(described)).not.toContain('SECRET_INTERNAL_DETAIL');
    expect(described.files[0].path).toContain('contact.ts');
  });
});

describe('Search Console in the evidence', () => {
  it('keeps Google data in its own block, with the warning that it is not visit data', () => {
    const prompt = evidencePrompt({
      usedMap: false,
      commit: null,
      stale: null,
      staleReason: null,
      files: [],
      problems: [],
      analytics: { ok: true, totals: { views: 10 } },
      analyticsDays: 28,
      recommendations: [],
      searchConsole: { connected: true, totals: { clicks: 3, impressions: 40 } },
    });
    expect(prompt).toContain('Google Search Console, separate from the analytics above');
    expect(prompt).toContain('must never be added to the analytics totals');
    expect(prompt).toContain('"clicks": 3');
    // The two blocks are ordered, not merged: site data first, Google after.
    expect(prompt.indexOf('Leo Studio analytics')).toBeLessThan(prompt.indexOf('Google Search Console'));
  });

  it('says search data is unavailable rather than leaving the model to estimate it', () => {
    const prompt = evidencePrompt({
      usedMap: false,
      commit: null,
      stale: null,
      staleReason: null,
      files: [],
      problems: [],
      analytics: null,
      analyticsDays: null,
      recommendations: [],
      searchConsole: { connected: false, message: 'Search Console is not connected yet.' },
    });
    expect(prompt).toContain('Not available for this question');
    expect(prompt).toContain('Do not estimate search data');
  });
});
