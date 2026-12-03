/**
 * An answer that ends with offers, and a change that shows the page.
 *
 * Both come from the same complaint: a paragraph telling Leo what he could do makes
 * him retype it, and a diff showing him new code makes him imagine the result. The
 * server decides what is offered and where a preview may point, so that is what
 * these tests pin down.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { onRequestPost as chat } from '../functions/api/studio/ai/chat';

const SECRET = 'integration-test-secret-that-is-long-enough-32';

const sign = async (payload: string) => {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload)));
  let binary = '';
  for (const b of sig) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const cookie = async () => {
  const now = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(JSON.stringify({ login: 'leomabuku', name: 'L', avatarUrl: '', iat: now, exp: now + 600 }))
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  return `studio_session=${payload}.${await sign(payload)}`;
};

const env = () =>
  ({
    STUDIO_SESSION_SECRET: SECRET,
    OPENROUTER_API_KEY: 'test-key',
    GITHUB_TOKEN: 'gh',
  }) as never;

/** Runs one chat request against a stub that returns `payload` as the model's JSON. */
const parse = async (payload: Record<string, unknown>, mode = 'research') => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      // Every fetch a browser can make needs a shaped answer: a stub that returns
      // `{}` for the tree lookup makes the repo map fail before the model is even
      // asked, and the route then answers 502 rather than JSON we can read.
      if (url.includes('/git/trees')) return Response.json({ sha: 'abc1234', tree: [] });
      if (url.includes('/contents/')) return Response.json({ content: btoa('export const a = 1;'), sha: 'abc' });
      if (url.includes('openrouter') || url.includes('chat/completions')) {
        return Response.json({ choices: [{ message: { content: JSON.stringify(payload) } }] });
      }
      return Response.json({});
    })
  );
  const res = await chat({
    waitUntil: () => undefined,
    request: new Request('https://leomabuku.me/api/studio/ai/chat', {
      method: 'POST',
      headers: { origin: 'https://leomabuku.me', 'content-type': 'application/json', cookie: await cookie() },
      // The route takes a conversation, not a single message.
      body: JSON.stringify({ messages: [{ role: 'user', content: 'what should I change?' }], mode }),
    }),
    env: env(),
  } as never);
  return res;
};

afterEach(() => vi.unstubAllGlobals());

const suggest = async (payload: Record<string, unknown>, mode = 'research') => {
  const res = await parse(payload, mode);
  const body = (await res.json()) as {
    suggestions: Array<{ label: string; impact: string; detail: string }>;
    preview: { route: string; fields: Array<{ label: string; before: string; after: string }> } | null;
  };
  return body;
};

describe('offers in a read-only answer', () => {
  it('turns suggestions into menu items, and keeps at most three', async () => {
    const data = await suggest({
      reply: 'The hero headline is doing little work.',
      changes: [],
      suggestions: [
        { label: 'Shorten the hero headline', detail: 'It runs to two lines on a phone.', impact: 'high' },
        { label: 'Lead with the degree', detail: 'Recruiters scan for it.', impact: 'medium' },
        { label: 'Add a case study', detail: 'The work is thin; the evidence is not.', impact: 'low' },
        { label: 'Fourth thing', detail: 'Dropped.', impact: 'low' },
      ],
    });
    expect(data.suggestions).toHaveLength(3);
    expect(data.suggestions[0].label).toBe('Shorten the hero headline');
    expect(data.suggestions[0].impact).toBe('high');
  });

  it('drops an offer with no label rather than rendering an empty button', async () => {
    const data = await suggest({ reply: 'Fine.', changes: [], suggestions: [{ detail: 'no label' }, { label: 'Real one' }] });
    expect(data.suggestions.map((s) => s.label)).toEqual(['Real one']);
  });

  it('returns no offers when the answer warrants none', async () => {
    const data = await suggest({ reply: 'It is the profile intro file.', changes: [] });
    // An empty list is a valid answer, not a failure.
    expect(data.suggestions).toEqual([]);
  });

  it('defaults an unstated impact to medium rather than exaggerating it', async () => {
    const data = await suggest({ reply: 'x', changes: [], suggestions: [{ label: 'Something specific' }] });
    expect(data.suggestions[0].impact).toBe('medium');
  });
});

describe('previews', () => {
  it('accepts a real path and the wording that would change', async () => {
    const data = await suggest({
      reply: 'Here is the wording.',
      changes: [],
      preview: { route: '/', fields: [{ label: 'Hero headline', before: 'Old words', after: 'New words' }] },
    }, 'implement');
    expect(data.preview?.route).toBe('/');
    expect(data.preview?.fields[0].after).toBe('New words');
    expect(data.preview?.fields[0].before).toBe('Old words');
  });

  it('refuses a route that is not a path on this site', async () => {
    for (const route of ['https://evil.example/', '//evil.example/', '/a?x=1', 'javascript:alert(1)', '']) {
      const data = await suggest({ reply: 'x', changes: [], preview: { route, fields: [] } }, 'implement');
      expect(data.preview, route).toBeNull();
    }
  });

  it('drops a field with no proposed wording, since there is nothing to compare', async () => {
    const data = await suggest(
      {
        reply: 'x',
        changes: [],
        preview: { route: '/about/', fields: [{ label: 'Intro' }, { label: 'Status', after: 'Open to work' }] },
      },
      'implement'
    );
    expect(data.preview?.fields).toHaveLength(1);
    expect(data.preview?.fields[0].label).toBe('Status');
  });
});
