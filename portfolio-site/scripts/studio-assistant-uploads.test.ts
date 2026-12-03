/**
 * The parts that make the assistant a chatbot instead of a form: it reads an
 * uploaded image, folds an uploaded text file into the prompt, picks a model
 * that can actually finish the task, and says plainly when a web search did not
 * run. Fetch is mocked, so these assert the real request shapes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { onRequestPost as chatPost } from '../functions/api/studio/ai/chat';
import { onRequestPost as uploadPost } from '../functions/api/studio/media/upload';
import { chainForTask, classifyTask, wantsWebSearch } from '../functions/api/studio/ai/_lib';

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

const cookieFor = async (login = 'leomabuku') => {
  const session = { login, name: 'Leo Mabuku', avatarUrl: '', exp: Math.floor(Date.now() / 1000) + 600 };
  const payload = btoa(JSON.stringify(session)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `studio_session=${payload}.${await sign(payload)}`;
};

const jsonRes = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const env = (extra: Record<string, unknown> = {}) =>
  ({
    STUDIO_SESSION_SECRET: SECRET,
    GROQ_API_KEY: 'test-groq-key',
    ...extra,
  }) as never;

const chatBody = JSON.stringify({
  reply: 'Read it, and the headline now names the achievement.',
  title: 'Refresh the hero',
  summary: 'Two files change.',
  commitMessage: 'content: refresh the hero',
  changes: [],
});

/** A one pixel PNG, base64. Real bytes, so the vision path is exercised. */
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const post = async (body: unknown, overrides: Record<string, unknown> = {}) =>
  chatPost({
    request: new Request('https://leomabuku.me/api/studio/ai/chat', {
      method: 'POST',
      headers: {
        origin: 'https://leomabuku.me', 'content-type': 'application/json', cookie: await cookieFor() },
      body: JSON.stringify(body),
    }),
    env: env(overrides),
  } as never);

const uploadRequest = async (body: unknown) =>
  new Request('https://leomabuku.me/api/studio/media/upload', {
    method: 'POST',
    headers: {
        origin: 'https://leomabuku.me', 'content-type': 'application/json', cookie: await cookieFor() },
    body: JSON.stringify(body),
  });

const calls: Array<{ url: string; init?: RequestInit }> = [];
let handler: (url: string, init?: RequestInit) => Response | Promise<Response> = () => jsonRes({});

beforeEach(() => {
  calls.length = 0;
  handler = () => jsonRes({ choices: [{ message: { content: chatBody } }] });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init });
      return handler(url, init);
    })
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const providerCall = () => calls.find((c) => c.url.includes('groq.com'))!;
const bodyOf = (call: { init?: RequestInit }) => JSON.parse(String(call.init?.body));

describe('task routing', () => {
  it('sends a new note page to the strongest free model, not the fastest', () => {
    const task = classifyTask([{ role: 'user', content: 'Add a new note page about the copper market' }]);
    expect(task.kind).toBe('new-file');
    expect(task.needsTier).toBe(3);
    const chain = chainForTask(env() as never, task);
    expect(chain[0].id).toBe('groq-gpt-oss-120b');
    // The small model is still reachable, just not first.
    expect(chain.map((spec) => spec.id)).toContain('groq-gpt-oss-20b');
  });

  it('keeps a one-line copy change on the cheap model first', () => {
    const task = classifyTask([{ role: 'user', content: 'Change my status line to Building SmartWater Zambia' }]);
    expect(task.kind).toBe('small-edit');
    expect(chainForTask(env() as never, task)[0].id).toBe('groq-gpt-oss-20b');
  });

  it('only offers models that can see when an image is attached', () => {
    const task = classifyTask([{ role: 'user', content: 'use this photo' }], true);
    expect(task.needsVision).toBe(true);
    const chain = chainForTask({ GEMINI_API_KEY: 'g' } as never, task);
    expect(chain.length).toBeGreaterThan(0);
    expect(chain.every((spec) => spec.vision)).toBe(true);
  });

  it('asks for a search only when the request needs outside facts', () => {
    expect(wantsWebSearch([{ role: 'user', content: 'search the latest SmartWater news' }])).toBe(true);
    expect(wantsWebSearch([{ role: 'user', content: 'rewrite my project summary in one line' }])).toBe(false);
  });
});

describe('attachments', () => {
  it('sends an uploaded image to the model as an image part', async () => {
    // OpenAI-style providers take image_url parts. Groq is the compatible
    // provider in the default env, so it is the one that must receive them.
    handler = (url) =>
      url.includes('generativelanguage')
        ? jsonRes({ candidates: [{ content: { parts: [{ text: chatBody }] } }] })
        : jsonRes({ choices: [{ message: { content: chatBody } }] });
    const res = await post(
      {
        messages: [{ role: 'user', content: 'What is in this picture?' }],
        attachments: [{ name: 'photo.png', type: 'image/png', data: `data:image/png;base64,${PNG}` }],
        model: 'gemini-flash',
      },
      { GEMINI_API_KEY: 'g' }
    );
    expect(res.status).toBe(200);
    const gemini = calls.find((c) => c.url.includes('generativelanguage'))!;
    const sent = bodyOf(gemini);
    const lastTurn = sent.contents.at(-1);
    expect(lastTurn.parts[1]).toEqual({ inline_data: { mime_type: 'image/png', data: PNG } });
    const result = (await res.json()) as { task?: { kind: string } };
    expect(result.task?.kind).toBe('vision');
  });

  it('folds an uploaded text file into the prompt', async () => {
    const text = 'New prompt: always mention the copper price.';
    const res = await post({
      messages: [{ role: 'user', content: 'Use this brief.' }],
      attachments: [
        { name: 'brief.md', type: 'text/markdown', data: btoa(text) },
      ],
    });
    expect(res.status).toBe(200);
    const sent = bodyOf(providerCall()).messages.at(-1).content as string;
    expect(sent).toContain('--- attached file: brief.md ---');
    expect(sent).toContain('always mention the copper price');
  });

  it('refuses a binary file with a readable reason', async () => {
    const res = await post({
      messages: [{ role: 'user', content: 'read this' }],
      attachments: [{ name: 'book.pdf', type: 'application/pdf', data: btoa('\u0000\u0001binary') }],
    });
    expect(res.status).toBe(415);
    expect(((await res.json()) as { message: string }).message).toContain('book.pdf');
  });

  it('refuses an oversized image before calling a provider', async () => {
    const res = await post({
      messages: [{ role: 'user', content: 'look' }],
      attachments: [{ name: 'big.png', type: 'image/png', data: 'A'.repeat(8 * 1024 * 1024) }],
    });
    expect(res.status).toBe(413);
    expect(calls.length).toBe(0);
  });
});

describe('image storage', () => {
  const pngBody = () => {
    const bytes = Buffer.from(PNG, 'base64');
    return Buffer.from(bytes).toString('base64');
  };

  it('prefers R2 and reports the file as already live', async () => {
    const puts: Array<{ key: string; size: number }> = [];
    const res = await uploadPost({
      request: await uploadRequest({ filename: 'My Portrait.jpg', data: pngBody() }),
      env: env({
        STUDIO_MEDIA: {
          put: async (key: string, value: Uint8Array) => {
            puts.push({ key, size: value.length });
          },
        } as never,
      }),
    } as never);
    const body = (await res.json()) as { ok: boolean; url: string; storage: string };
    expect(res.status).toBe(200);
    expect(body.storage).toBe('r2');
    // Sniffed as PNG whatever the name says, and the path is an R2 key.
    expect(body.url).toMatch(/^\/uploads\/my-portrait-\d{4}-\d{2}-\d{2}\.png$/);
    expect(puts).toHaveLength(1);
    expect(puts[0].key).toBe(body.url.replace('/uploads/', ''));
    // No GitHub call at all when R2 accepts the file.
    expect(calls.some((call) => call.url.includes('api.github.com'))).toBe(false);
  });

  it('explains that storage is missing instead of failing obscurely', async () => {
    const res = await uploadPost({
      request: await uploadRequest({ filename: 'a.png', data: pngBody() }),
      env: env({ GITHUB_TOKEN: undefined }),
    } as never);
    expect(res.status).toBe(503);
    expect(((await res.json()) as { message: string }).message).toContain('R2');
  });
});

describe('search', () => {
  it('reports a failed search in the reply instead of hiding it', async () => {
    handler = (url) =>
      url.includes('duckduckgo')
        ? jsonRes({ message: 'blocked' }, 503)
        : jsonRes({ choices: [{ message: { content: chatBody } }] });
    const res = await post({ messages: [{ role: 'user', content: 'search the latest news on SmartWater Zambia' }] });
    const body = (await res.json()) as { search?: { ran: boolean; error?: string } };
    expect(body.search?.ran).toBe(false);
    expect(body.search?.error).toContain('503');
  });

  it('passes real results to the model', async () => {
    handler = (url) =>
      url.includes('duckduckgo')
        ? new Response(
            '<a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fstudy">Study &amp; results</a>' +
              '<div><a class="result__snippet" href="#">Copper prices rose 4%.</a></div></body>',
            { status: 200 }
          )
        : jsonRes({ choices: [{ message: { content: chatBody } }] });
    const res = await post({ messages: [{ role: 'user', content: 'search the latest copper price news' }] });
    const body = (await res.json()) as { search?: { ran: boolean; results: number } };
    expect(body.search).toMatchObject({ ran: true, results: 1 });
    const system = bodyOf(providerCall()).messages[0].content as string;
    expect(system).toContain('https://example.com/study');
    expect(system).toContain('Copper prices rose 4%');
  });
});
