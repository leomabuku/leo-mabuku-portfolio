import { onRequestGet as previewGet } from '../functions/api/studio/ai/preview';
import hero from '../src/data/hero.json';
/**
 * End-to-end shape of the assistant: prompt in, validated proposal out, and an
 * atomic commit plus pull request when Leo approves it. Fetch is mocked so the
 * test records exactly which GitHub and model calls are made.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { onRequestPost as applyPost } from '../functions/api/studio/ai/apply';
import { onRequestGet as chatGet, onRequestPost as chatPost } from '../functions/api/studio/ai/chat';
import { onRequestGet as checkGet } from '../functions/api/studio/ai/check';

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

// A complete profile: the validator now refuses a file that drops fields.
const profileJson = `
{
  "name": "Leo Mabuku",
  "title": "Software Developer & Computer Science Graduate",
  "shortTitle": "Software Developer · Computer Science Graduate · Entrepreneur",
  "location": "Lusaka, Zambia · open to Kitwe and remote",
  "email": "hello@leomabuku.me",
  "phone": "+260770464736",
  "github": "https://github.com/leomabuku",
  "linkedin": "https://www.linkedin.com/in/leo-mabuku-7a2645330/",
  "avatar": "/leo-mabuku-portrait.png",
  "intro": "I build software end to end.",
  "availability": "Open to graduate software roles.",
  "status": "Building SmartWater Zambia"
}
`;

const modelReply = JSON.stringify({
  reply: 'Updated the status line and left everything else untouched.',
  title: 'Refresh the status line',
  summary: 'Check that the footer still reads correctly.',
  commitMessage: 'content: refresh status line',
  changes: [{ path: 'portfolio-site/src/data/profile.json', content: profileJson }],
});

const jsonRes = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const env = (extra: Record<string, unknown> = {}) =>
  ({
    STUDIO_SESSION_SECRET: SECRET,
    AI_PROVIDER: 'openai',
    AI_API_KEY: 'test-ai-key',
    GITHUB_TOKEN: 'test-gh-token',
    ...extra,
  }) as never;

const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>();

const buildRequest = async (url: string, body: unknown, login = 'leomabuku') =>
  new Request(url, {
    method: 'POST',
    headers: {
        origin: 'https://leomabuku.me', 'content-type': 'application/json', cookie: await cookieFor(login) },
    body: JSON.stringify(body),
  });

const callChat = async (body: unknown, overrides: Record<string, unknown> = {}) =>
  chatPost({
    request: await buildRequest('https://leomabuku.me/api/studio/ai/chat', { ...(overrides.AI_PROVIDER === undefined && overrides.AI_API_KEY === undefined && ('AI_PROVIDER' in overrides || 'AI_API_KEY' in overrides) && !overrides.ANTHROPIC_API_KEY ? {} : { provider: overrides.AI_PROVIDER ?? (overrides.ANTHROPIC_API_KEY ? 'anthropic' : 'openai') }), ...(body as Record<string, unknown>) }),
    env: env(overrides),
  } as never);

const callApply = async (body: unknown, overrides: Record<string, unknown> = {}) =>
  applyPost({
    request: await buildRequest('https://leomabuku.me/api/studio/ai/apply', body),
    env: env(overrides),
  } as never);

afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

function stubFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  fetchMock.mockImplementation(async (input, init) => handler(String(input), init));
  vi.stubGlobal('fetch', fetchMock);
}

const githubHappyPath = (url: string) => {
  if (url.endsWith('/git/ref/heads/master')) return jsonRes({ object: { sha: 'head-sha' } });
  if (url.includes('/commits/head-sha')) return jsonRes({ commit: { tree: { sha: 'base-tree' } } });
  if (url.endsWith('/git/blobs')) return jsonRes({ sha: 'blob-sha' });
  if (url.endsWith('/git/trees')) return jsonRes({ sha: 'new-tree' });
  if (url.endsWith('/git/commits')) return jsonRes({ sha: 'abcdef1234567890' });
  if (url.endsWith('/git/refs')) return jsonResponseOk();
  if (url.endsWith('/pulls')) return jsonRes({ html_url: 'https://github.com/leomabuku/leo-mabuku-portfolio/pull/77', number: 77 });
  return jsonRes({ error: 'unexpected', url }, 500);
};

const jsonResponseOk = () => jsonRes({ ref: 'refs/heads/studio/test' });

describe('POST /api/studio/ai/chat', () => {
  it('requires an owner session', async () => {
    const res = await chatPost({
      request: new Request('https://leomabuku.me/api/studio/ai/chat', { method: 'POST', headers: { origin: 'https://leomabuku.me' },
        body: '{}' }),
      env: env(),
    } as never);
    expect(res.status).toBe(401);
  });

  it('refuses a signed-in session that is not the owner', async () => {
    const res = await chatPost({
      request: await buildRequest('https://leomabuku.me/api/studio/ai/chat', { messages: [{ role: 'user', content: 'hi' }] }, 'someone'),
      env: env(),
    } as never);
    expect(res.status).toBe(401);
  });

  it('explains a missing AI key instead of failing silently', async () => {
    const res = await callChat(
      { messages: [{ role: 'user', content: 'hi' }] },
      { AI_API_KEY: undefined, AI_PROVIDER: undefined }
    );
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: string }).error).toBe('not_configured');
  });

  it('repairs malformed hero drafts before offering a PR action', async () => {
    let completions = 0;
    stubFetch((url, init) => {
      if (!url.includes('api.openai.com')) return jsonRes({}, 500);
      completions++;
      if (completions === 2) expect(String(init?.body)).toContain('failed validation');
      return jsonRes({ choices: [{ message: { content: JSON.stringify({ reply: 'Here is a draft to review.', changes: [{ path: 'portfolio-site/src/data/hero.json', content: JSON.stringify(completions === 1 ? { headline: 'Incomplete' } : hero) }] }) } }] });
    });
    const res = await callChat({ mode: 'implement', messages: [{ role: 'user', content: 'Update my hero resume CTA' }] });
    const data = await res.json(); expect(data.ok).toBe(true); expect(completions).toBe(2); expect(JSON.parse(data.proposal.changes[0].content).secondaryCtaHref).toBe('/documents/Leo-Mabuku-Resume.pdf');
  });

  it('sends the site context and returns a proposal', async () => {
    let sentPrompt = '';
    stubFetch((url, init) => {
      if (url.includes('api.openai.com')) {
        sentPrompt = String(init?.body ?? '');
        return jsonRes({ choices: [{ message: { content: modelReply } }] });
      }
      return jsonRes({}, 500);
    });

    const res = await callChat({ messages: [{ role: 'user', content: 'Update my status line' }] });
    const data = (await res.json()) as { ok: boolean; proposal: { changes: unknown[] } | null };
    expect(data.ok).toBe(true);
    expect(data.proposal?.changes).toHaveLength(1);
    expect(sentPrompt).toContain('TongaLang');
    expect(sentPrompt).toContain('never invent');
    expect(sentPrompt).toContain('leomabuku.me');
  });

  it('asks Anthropic for enough output tokens to rewrite projects.json', async () => {
    let sent: { model?: string; max_tokens?: number } = {};
    stubFetch((url, init) => {
      if (url.includes('api.anthropic.com')) {
        sent = JSON.parse(String(init?.body ?? '{}')) as typeof sent;
        return jsonRes({ content: [{ type: 'text', text: modelReply }] });
      }
      return jsonRes({}, 500);
    });

    const res = await callChat(
      { messages: [{ role: 'user', content: 'Update my status line' }] },
      { AI_API_KEY: undefined, AI_PROVIDER: undefined, ANTHROPIC_API_KEY: 'sk-ant-test', AI_MODEL: 'claude-sonnet-4-5' }
    );

    expect(res.status).toBe(200);
    expect(sent.model).toBe('claude-sonnet-5-5');

    // projects.json is ~46 KB, which needs far more than the old 4096 ceiling.
    const defaultBudget = sent.max_tokens ?? 0;
    expect(defaultBudget).toBeGreaterThanOrEqual(16000);
  });

  it('honours AI_MAX_TOKENS within bounds', async () => {
    let sent: { max_tokens?: number } = {};
    stubFetch((url, init) => {
      if (url.includes('api.anthropic.com')) {
        sent = JSON.parse(String(init?.body ?? '{}')) as typeof sent;
        return jsonRes({ content: [{ type: 'text', text: modelReply }] });
      }
      return jsonRes({}, 500);
    });

    await callChat(
      { messages: [{ role: 'user', content: 'hi' }] },
      { AI_API_KEY: undefined, AI_PROVIDER: undefined, ANTHROPIC_API_KEY: 'sk-ant-test', AI_MAX_TOKENS: '99999' }
    );

    expect(sent.max_tokens).toBe(32000);
  });

  it('reports unusable model output', async () => {
    stubFetch(() => jsonRes({ choices: [{ message: { content: 'Sure! I updated it.' } }] }));
    const res = await callChat({ messages: [{ role: 'user', content: 'Update my status line' }] });
    expect(res.status).toBe(502);
  });

  it('posts to a custom OpenAI-compatible base URL', async () => {
    let endpoint = '';
    stubFetch((url, init) => {
      endpoint = url;
      void init;
      return jsonRes({ choices: [{ message: { content: modelReply } }] });
    });

    const res = await callChat(
      { messages: [{ role: 'user', content: 'Update my status line' }] },
      { AI_PROVIDER: 'compatible', AI_API_KEY: 'gsk_test', AI_BASE_URL: 'https://api.groq.com/openai/v1/', AI_MODEL: 'llama-3.3-70b-versatile' }
    );

    expect(res.status).toBe(200);
    expect(endpoint).toBe('https://api.groq.com/openai/v1/chat/completions');
  });

  it('rejects an empty conversation', async () => {
    const res = await callChat({ messages: [] });
    expect(res.status).toBe(400);
  });
});

describe('POST /api/studio/ai/apply', () => {
  it('publishes the real hero object to an atomic PR rather than rejecting it as an array', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(`${init?.method ?? 'GET'} ${String(input)}`);
      return githubHappyPath(String(input));
    });
    const res = await callApply({ mode: 'implement', proposal: { title: 'Hero resume CTA', changes: [{ path: 'portfolio-site/src/data/hero.json', content: JSON.stringify(hero) }] } });
    expect(res.status).toBe(200);
    expect((await res.json()).prNumber).toBe(77);
    expect(calls.some(c => c.startsWith('POST ') && c.endsWith('/pulls'))).toBe(true);
    expect(calls.some(c => c.startsWith('PATCH ') && c.includes('heads/master'))).toBe(false);
  });

  it('needs a GitHub token', async () => {
    const res = await callApply(
      { proposal: { changes: [{ path: 'portfolio-site/src/data/profile.json', content: profileJson }] } },
      { GITHUB_TOKEN: undefined }
    );
    expect(res.status).toBe(503);
  });

  it('refuses a path outside the allowlist before touching GitHub', async () => {
    stubFetch(githubHappyPath);
    const res = await callApply({
      proposal: { changes: [{ path: 'portfolio-site/package.json', content: '{"name":"x"}' }] },
    });
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('commits the files and opens a pull request against master', async () => {
    const calls: string[] = [];
    stubFetch((url, init) => {
      calls.push(`${init?.method ?? 'GET'} ${url}`);
      return githubHappyPath(url);
    });

    const res = await callApply({
      proposal: {
        title: 'Refresh the status line',
        summary: 'Check the footer.',
        commitMessage: 'content: refresh status line',
        changes: [{ path: 'portfolio-site/src/data/profile.json', content: profileJson }],
      },
    });

    const data = (await res.json()) as { ok: boolean; prNumber: number | null; prUrl: string | null; branch: string };
    expect(res.status).toBe(200);
    expect(data.ok).toBe(true);
    expect(data.prNumber).toBe(77);
    expect(data.branch).toMatch(/^studio\/ai-abcdef1-/);
    expect(calls.some((c) => c.startsWith('POST https://api.github.com/repos/leomabuku/leo-mabuku-portfolio/git/blobs'))).toBe(true);
    expect(calls.some((c) => c.startsWith('POST https://api.github.com/repos/leomabuku/leo-mabuku-portfolio/pulls'))).toBe(true);
    expect(calls.some((c) => c.includes('/contents/'))).toBe(false);
  });

  it('surfaces a GitHub failure instead of reporting success', async () => {
    stubFetch((url) => (url.endsWith('/git/ref/heads/master') ? jsonRes({}, 403) : jsonRes({}, 500)));
    const res = await callApply({
      proposal: { changes: [{ path: 'portfolio-site/src/data/profile.json', content: profileJson }] },
    });
    expect(res.status).toBe(502);
  });
});

describe('compatible providers that reject response_format', () => {
  it('retries without JSON mode and still parses the answer', async () => {
    const bodies: string[] = [];
    stubFetch((url, init) => {
      if (!url.includes('/chat/completions')) return jsonRes({}, 500);
      bodies.push(String(init?.body ?? ''));
      void url;
      if (bodies.length === 1) return jsonRes({ error: { message: 'response_format is not supported' } }, 400);
      return jsonRes({ choices: [{ message: { content: modelReply } }] });
    });

    const res = await callChat(
      { messages: [{ role: 'user', content: 'Update my status line' }] },
      { AI_PROVIDER: 'compatible', AI_API_KEY: 'sk-deepseek', AI_BASE_URL: 'https://api.deepseek.com', AI_MODEL: 'deepseek-chat' }
    );

    expect(res.status).toBe(200);
    expect(bodies).toHaveLength(2);
    expect(bodies[0]).toContain('response_format');
    expect(bodies[1]).not.toContain('response_format');
  });
});

describe('GET /api/studio/ai/check', () => {
  it('reports the model that answered', async () => {
    stubFetch(() => jsonRes({ content: [{ type: 'text', text: '{"ok":true}' }] }));
    const res = await checkGet({
      request: new Request('https://leomabuku.me/api/studio/ai/check?provider=anthropic', {
        headers: { cookie: await cookieFor() },
      }),
      env: env({ AI_API_KEY: undefined, AI_PROVIDER: undefined, ANTHROPIC_API_KEY: 'sk-ant-test' }),
    } as never);
    const data = (await res.json()) as { ok: boolean; provider: string; model: string };
    expect(data.ok).toBe(true);
    expect(data.provider).toBe('anthropic');
    expect(data.model).toBe('claude-sonnet-5-5');
  });

  it('surfaces the provider error instead of a bare failure', async () => {
    stubFetch(() => jsonRes({ error: { message: 'invalid x-api-key' } }, 401));
    const res = await checkGet({
      request: new Request('https://leomabuku.me/api/studio/ai/check?provider=anthropic', {
        headers: { cookie: await cookieFor() },
      }),
      env: env({ AI_API_KEY: undefined, AI_PROVIDER: undefined, ANTHROPIC_API_KEY: 'bad' }),
    } as never);
    const data = (await res.json()) as { ok: boolean; message: string };
    expect(data.ok).toBe(false);
    expect(data.message).toContain('invalid x-api-key');
  });

  it('says plainly when nothing is configured', async () => {
    const res = await checkGet({
      request: new Request('https://leomabuku.me/api/studio/ai/check?provider=anthropic', {
        headers: { cookie: await cookieFor() },
      }),
      env: env({ AI_API_KEY: undefined, AI_PROVIDER: undefined }),
    } as never);
    const data = (await res.json()) as { ok: boolean; configured: boolean };
    expect(data).toMatchObject({ ok: false, configured: false });
  });
});

describe('per-request provider switching', () => {
  it('uses the provider Leo picks and asks for a large enough budget', async () => {
    let sent: { model?: string; max_completion_tokens?: number } = {};
    stubFetch((url, init) => {
      if (url.includes('api.openai.com')) {
        sent = JSON.parse(String(init?.body ?? '{}')) as typeof sent;
        return jsonRes({ choices: [{ message: { content: modelReply } }] });
      }
      return jsonRes({}, 500);
    });

    const res = await callChat(
      { messages: [{ role: 'user', content: 'Update my status line' }], provider: 'openai', model: 'gpt-5.6-luna' },
      { ANTHROPIC_API_KEY: 'sk-ant', OPENAI_API_KEY: 'sk-openai' }
    );

    const data = (await res.json()) as { ok: boolean; provider: string; model: string };
    expect(data.ok).toBe(true);
    expect(data.provider).toBe('openai');
    expect(sent.model).toBe('gpt-5.6-luna');
    expect(sent.max_completion_tokens).toBeGreaterThanOrEqual(16000);
  });

  it('refuses a provider with no key instead of falling back silently', async () => {
    stubFetch(() => jsonRes({}));
    const res = await callChat(
      { messages: [{ role: 'user', content: 'hi' }], provider: 'openai' },
      { ANTHROPIC_API_KEY: 'sk-ant', AI_API_KEY: undefined, AI_PROVIDER: undefined, OPENAI_API_KEY: undefined }
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe('provider_unavailable');
  });

  it('sends a catalogue pick to the right provider and falls through when it fails', async () => {
    const seen: string[] = [];
    let first = true;
    stubFetch((url, init) => {
      if (!url.includes('/chat/completions')) return jsonRes({}, 500);
      const model = (JSON.parse(String(init?.body ?? '{}')) as { model?: string }).model ?? '';
      seen.push(model);
      if (first) {
        first = false;
        return jsonRes({ error: { message: 'No such model' } }, 404);
      }
      void url;
      return jsonRes({ choices: [{ message: { content: modelReply } }] });
    });

    const res = await callChat(
      { messages: [{ role: 'user', content: 'Update my status line' }], model: 'groq-gpt-oss-120b' },
      { AI_API_KEY: undefined, AI_PROVIDER: undefined, GROQ_API_KEY: 'g' }
    );

    const data = (await res.json()) as { ok: boolean; fellBack?: boolean; label?: string };
    // The pick is a catalogue id: it must become a real model name on Groq.
    expect(seen[0]).toBe('openai/gpt-oss-120b');
    expect(data.ok).toBe(true);
    expect(data.fellBack).toBe(true);
  });

  it('lists available providers on GET', async () => {
    const res = await chatGet({
      request: new Request('https://leomabuku.me/api/studio/ai/chat', { headers: { cookie: await cookieFor() } }),
      env: env({ AI_API_KEY: undefined, AI_PROVIDER: undefined, ANTHROPIC_API_KEY: 'a', OPENAI_API_KEY: 'b' }),
    } as never);
    const data = (await res.json()) as { available: Array<{ provider: string }>; model: string };
    expect(data.available.map((p) => p.provider)).toEqual(['anthropic', 'openai']);
    expect(data.model).toBe('claude-sonnet-5-5');
  });
});

describe('Workers AI provider', () => {
  it('runs through the binding and returns a proposal', async () => {
    const calls: Array<{ model: string; input: unknown }> = [];
    const res = await chatPost({
      request: await buildRequest('https://leomabuku.me/api/studio/ai/chat', {
        messages: [{ role: 'user', content: 'Update my status line' }],
        provider: 'workers-ai',
      }),
      env: env({
        AI_API_KEY: undefined,
        AI_PROVIDER: undefined,
        AI: {
          run: async (model: string, input: unknown) => {
            calls.push({ model, input });
            return { response: modelReply };
          },
        },
      }),
    } as never);

    const data = (await res.json()) as { ok: boolean; provider: string; proposal: { changes: unknown[] } | null };
    expect(data.ok).toBe(true);
    expect(data.provider).toBe('workers-ai');
    expect(data.proposal?.changes).toHaveLength(1);
    expect(calls[0].model).toBe('@cf/meta/llama-3.3-70b-instruct-fp8-fast');
  });
});

describe('Workers AI binding reporting', () => {
  it('names the binding it found so the UI can confirm it', async () => {
    const res = await chatGet({
      request: new Request('https://leomabuku.me/api/studio/ai/chat', { headers: { cookie: await cookieFor() } }),
      env: env({
        AI_API_KEY: undefined,
        AI_PROVIDER: undefined,
        'Cloudflare-ai': { run: async () => ({ response: '{}' }) },
      }),
    } as never);
    const data = (await res.json()) as { workersAi: { bound: boolean; name: string | null }; available: Array<{ provider: string }> };
    expect(data.workersAi).toEqual({ bound: true, name: 'Cloudflare-ai' });
    expect(data.available.map((p) => p.provider)).toContain('workers-ai');
  });
});

describe('modes', () => {
  const stubModel = (text: string) =>
    stubFetch((url) => {
      if (url.includes('/chat/completions')) return jsonRes({ choices: [{ message: { content: text } }] });
      return jsonRes({ error: 'unexpected', url }, 500);
    });

  it('drops file changes the model proposes in a read-only mode', async () => {
    stubModel(modelReply);
    const res = await callChat(
      { mode: 'research', messages: [{ role: 'user', content: 'what does the analytics route query?' }] },
      // Investigation reads the map from D1; without a binding the answer says so.
      { STUDIO_DB: undefined }
    );
    const data = (await res.json()) as { ok: boolean; proposal: unknown; mode: { id: string; canChange: boolean }; notice: string };
    expect(data.ok).toBe(true);
    expect(data.mode.id).toBe('research');
    expect(data.mode.canChange).toBe(false);
    expect(data.proposal).toBeNull();
    expect(data.notice).toContain('read-only mode');
  });

  it('routes a direct edit to Implementation automatically', async () => {
    stubModel(modelReply);
    const res = await callChat({ messages: [{ role: 'user', content: 'update my status line' }] }, { STUDIO_DB: undefined });
    const data = (await res.json()) as { proposal: { changes: unknown[] } | null; mode: { id: string } };
    expect(data.mode.id).toBe('implement');
    expect(data.proposal?.changes).toHaveLength(1);
  });

  it('routes missing or unknown modes automatically for a direct edit', async () => {
    stubModel(modelReply);
    for (const mode of [undefined, 'YOLO']) {
      const res = await callChat({ mode, messages: [{ role: 'user', content: 'update my status line' }] }, { STUDIO_DB: undefined });
      const data = (await res.json()) as { mode: { id: string }; proposal: unknown };
      expect(data.mode.id).toBe('implement');
      expect(data.proposal).not.toBeNull();
    }
  });

  it('tells Leo when a change-shaped request arrives in a read-only mode', async () => {
    stubModel(JSON.stringify({ reply: 'Here is what the query does.', changes: [] }));
    const res = await callChat(
      { mode: 'analysis', messages: [{ role: 'user', content: 'add a country column to the analytics report' }] },
      { STUDIO_DB: undefined }
    );
    const data = (await res.json()) as { notice: string };
    expect(data.notice).toContain('Analysis mode');
    expect(data.notice).toContain('Switch to Implementation');
  });

  it('says nothing about modes when the request and the mode agree', async () => {
    stubModel(JSON.stringify({ reply: 'The report queries two tables.', changes: [] }));
    const res = await callChat(
      { mode: 'research', messages: [{ role: 'user', content: 'which tables does the report read?' }] },
      { STUDIO_DB: undefined }
    );
    const data = (await res.json()) as { notice: string | null };
    expect(data.notice).not.toContain('Switch to Implementation');
  });

  it('reports that no repository map exists instead of answering as if it had read the code', async () => {
    stubModel(JSON.stringify({ reply: 'I could not look at the code.', changes: [] }));
    const res = await callChat(
      { mode: 'research', messages: [{ role: 'user', content: 'where is the contact endpoint?' }] },
      { STUDIO_DB: undefined }
    );
    const data = (await res.json()) as { evidence: { usedMap: boolean; problems: string[]; files: unknown[] } };
    expect(data.evidence.usedMap).toBe(false);
    expect(data.evidence.files).toHaveLength(0);
    expect(data.evidence.problems.join(' ')).toContain('D1 is not bound');
  });
});

describe('the publish route and modes', () => {
  it('refuses to publish a proposal submitted in a read-only mode', async () => {
    const res = await callApply({ mode: 'research', proposal: JSON.parse(modelReply) });
    expect(res.status).toBe(403);
    const data = (await res.json()) as { error: string; message: string };
    expect(data.error).toBe('read_only_mode');
    expect(data.message).toContain('Implementation');
    // Nothing was sent to GitHub.
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('still publishes in Implementation mode, which stays the default', async () => {
    stubFetch(githubHappyPath);
    const res = await callApply({ proposal: JSON.parse(modelReply) });
    const data = (await res.json()) as { ok: boolean; prNumber: number };
    expect(data.ok).toBe(true);
    expect(data.prNumber).toBe(77);
  });
});


describe('actual Cloudflare PR preview lookup', () => {
  const preview = async (pr = '77', signedIn = true) => previewGet({ request: new Request(`${ORIGIN}/api/studio/ai/preview?pr=${pr}`, { headers: signedIn ? { cookie: await cookieFor() } : {} }), env: env() } as never);
  it('requires an owner session', async () => expect((await preview('77', false)).status).toBe(401));
  it('refuses arbitrary URL or path queries before contacting GitHub', async () => {
    stubFetch(() => { throw new Error('must not fetch'); }); expect((await preview('../secret')).status).toBe(400); expect(fetchMock).not.toHaveBeenCalled();
  });
  it('returns the actual successful Pages check URL for the PR head, never a guessed branch slug', async () => {
    stubFetch(url => url.endsWith('/pulls/77') ? jsonRes({ head: { sha: 'a'.repeat(40) } }) : jsonRes({ check_runs: [{ name: 'Cloudflare Pages', status: 'completed', conclusion: 'success', output: { summary: "<a href='https://1234abcd.leo-mabuku-portfolio.pages.dev'>Preview</a>" } }] }));
    const data = await (await preview()).json(); expect(data.url).toBe('https://1234abcd.leo-mabuku-portfolio.pages.dev'); expect(data.sha).toBe('a'.repeat(40));
  });
  it('reports a build in progress instead of displaying the published site as an after preview', async () => {
    stubFetch(url => url.endsWith('/pulls/77') ? jsonRes({ head: { sha: 'a'.repeat(40) } }) : jsonRes({ check_runs: [{ name: 'Cloudflare Pages', status: 'in_progress' }] }));
    const data = await (await preview()).json(); expect(data.pending).toBe(true); expect(data.url).toBeUndefined();
  });
  it('does not return an arbitrary URL from check output', async () => {
    stubFetch(url => url.endsWith('/pulls/77') ? jsonRes({ head: { sha: 'a'.repeat(40) } }) : jsonRes({ check_runs: [{ name: 'Cloudflare Pages', status: 'completed', conclusion: 'success', output: { summary: "<a href='https://evil.example/'>Preview</a>" } }] }));
    expect((await (await preview()).json()).url).toBeUndefined();
  });
  it('distinguishes a failed build', async () => {
    stubFetch(url => url.endsWith('/pulls/77') ? jsonRes({ head: { sha: 'a'.repeat(40) } }) : jsonRes({ check_runs: [{ name: 'Cloudflare Pages', status: 'completed', conclusion: 'failure' }] }));
    expect((await preview()).status).toBe(409);
  });
});
