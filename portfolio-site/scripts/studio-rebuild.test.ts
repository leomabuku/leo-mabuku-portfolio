import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import type { AiEnv } from '../functions/api/studio/ai/_lib';
import { completeChat, runChain } from '../functions/api/studio/ai/_lib';
import { extractPreference, learnPreference, forgetLearned, preferencePolicyKey } from '../functions/api/studio/ai/_preferences';
import { listMemory, putState, memoryKey, deleteState } from '../functions/api/studio/ai/_memory';
import { providerSearch } from '../functions/api/studio/ai/_web-providers';
import { executeReads } from '../functions/api/studio/ai/_tools';
import { readPublicPage } from '../functions/api/studio/ai/_web';
import { onRequestPost as modelsPost } from '../functions/api/studio/ai/models';
import { onRequestGet as memoryGet, onRequestPost as memoryPost } from '../functions/api/studio/ai/memory';
import { createSessionCookie } from '../functions/api/studio/_lib/session';
const ORIGIN = 'https://leomabuku.me';
const SECRET = 'studio-agent-test-secret';
function dbEnv(): AiEnv {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('CREATE TABLE studio_state (key TEXT PRIMARY KEY, value TEXT, updated_at TEXT); CREATE TABLE content_revisions (id INTEGER PRIMARY KEY, content TEXT, new_content TEXT);');
  return { STUDIO_SESSION_SECRET: SECRET, GITHUB_TOKEN: 'test-gh', GROQ_API_KEY: 'test-groq', STUDIO_DB: {
    prepare(query: string) {
      const statement = sqlite.prepare(query);
      const bound = (...args: unknown[]) => ({
        async first() { return statement.get(...args as never[]) ?? null; },
        async all() { return { results: statement.all(...args as never[]) }; },
        async run() { statement.run(...args as never[]); return { success: true }; },
      });
      return { ...bound(), bind: (...args: unknown[]) => bound(...args) };
    },
  } } as AiEnv;
}
async function req(path: string, body?: unknown, origin = ORIGIN, login = 'leomabuku') {
  const cookie = await createSessionCookie({ login, name: 'Leo', avatarUrl: '' }, SECRET, true);
  return new Request(ORIGIN + path, { method: body === undefined ? 'GET' : 'POST', headers: { origin, cookie, 'Content-Type': 'application/json' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
}

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
describe('transparent bounded preference learning', () => {
  it.each(['I prefer concise answers', 'Please always use British English', 'Always explain trade-offs', 'I like the dark theme'])('learns a stated working preference: %s', message => expect(extractPreference(message)).not.toBeNull());
  it.each(['Summarize this:\nI prefer concise answers', 'I prefer to use password abc123', 'I prefer to share my medical history', 'I prefer concise answers https://example.com', 'I like my religion', 'I prefer dark theme for this page', 'I prefer "quoted language"', 'The page says I prefer dark colours', 'Please use my api key', 'I prefer 123456'])('does not learn unsafe, pasted or task-specific content: %s', message => expect(extractPreference(message)).toBeNull());
  it('deduplicates and replaces a learned category without replacing manual memory', async () => {
    const env = dbEnv();
    await putState(env, memoryKey('leo', 'manual-item'), { id: 'manual-item', kind: 'preference', text: 'Use plain English', source: 'approved' });
    const first = await learnPreference(env, 'leo', 'I prefer concise answers');
    expect(first?.source).toBe('learned');
    expect(await learnPreference(env, 'leo', 'I prefer concise answers')).toBeNull();
    const next = await learnPreference(env, 'leo', 'I prefer detailed answers');
    expect(next?.id).toBe(first?.id);
    expect((await listMemory(env, 'leo')).map(i => i.text)).toEqual(expect.arrayContaining(['Use plain English', 'I prefer detailed answers']));
    expect(await listMemory(env, 'other')).toEqual([]);
  });
  it('respects disabling learning and does not relearn forgotten identical preferences', async () => {
    const env = dbEnv(); const item = (await learnPreference(env, 'leo', 'I prefer concise answers'))!;
    await forgetLearned(env, 'leo', item); await deleteState(env, memoryKey('leo', item.id));
    expect(await learnPreference(env, 'leo', 'I prefer concise answers')).toBeNull();
    await putState(env, preferencePolicyKey('leo'), { learning: false });
    expect(await learnPreference(env, 'leo', 'I prefer detailed answers')).toBeNull();
  });
  it('caps learned items and leaves space for manual memories', async () => {
    const env = dbEnv(); for (let i=0; i<20; i++) await putState(env, memoryKey('leo', `item-test-${i}`), { id: `item-test-${i}`, kind: 'preference', text: `Older preference ${i}`, source: 'learned' });
    expect(await learnPreference(env, 'leo', 'I prefer concise answers')).toBeNull();
  });
  it('requires auth and same-origin checks for memory policy', async () => {
    const env = dbEnv();
    expect((await memoryGet({ request: new Request(ORIGIN), env } as never)).status).toBe(401);
    expect((await memoryPost({ request: await req('/api/studio/ai/memory', { operation: 'learning', learning: false }, 'https://evil.example'), env } as never)).status).toBe(403);
    const response = await memoryPost({ request: await req('/api/studio/ai/memory', { operation: 'learning', learning: false }), env } as never);
    expect((await response.json()).learning).toBe(false);
  });
});
describe('web controls and runtime compatibility', () => {
  it.each(['tavily', 'jina'] as const)('uses %s only through bounded authenticated requests', async provider => {
    const env = { ...dbEnv(), STUDIO_WEB_PROVIDERS: provider, TAVILY_API_KEY: 'private-key', JINA_API_KEY: 'private-key' };
    const fetcher = vi.fn(async (url, init) => {
      expect(String(url)).not.toContain('private-key'); expect(init.redirect).toBe('manual'); expect(init.headers.Authorization).toBe('Bearer private-key');
      if (provider === 'tavily') expect(JSON.parse(init.body)).toMatchObject({ search_depth: 'basic', auto_parameters: false, include_raw_content: false, max_results: 6 });
      return Response.json({ [provider === 'jina' ? 'data' : 'results']: [{ title: 'Docs', url: 'https://developers.cloudflare.com/', content: 'Current docs' }, { title: 'No', url: 'https://127.0.0.1/' }] });
    }); vi.stubGlobal('fetch', fetcher);
    expect(await providerSearch(provider, 'public documentation', env)).toHaveLength(1);
    expect(fetcher).toHaveBeenCalledOnce();
  });
  it.each(['tavily', 'jina'] as const)('does not spend on %s with a key alone', async provider => {
    vi.stubGlobal('fetch', vi.fn()); await expect(providerSearch(provider, 'topic', { ...dbEnv(), TAVILY_API_KEY: 'key', JINA_API_KEY: 'key' })).rejects.toThrow(); expect(fetch).not.toHaveBeenCalled();
  });
  it('blocks public search and reads server-side in web Off mode', async () => {
    vi.stubGlobal('fetch', vi.fn());
    const results = await executeReads([{ type: 'search', query: 'Cloudflare docs' }, { type: 'read_page', url: 'https://developers.cloudflare.com/' }], null, dbEnv(), new Set(['https://developers.cloudflare.com/']), false);
    expect(results).toHaveLength(2); expect(results.every(r => r.text.includes('off'))).toBe(true); expect(fetch).not.toHaveBeenCalled();
  });
  it('rejects redirects explicitly with Cloudflare-supported manual fetch mode', async () => {
    const fetcher = vi.fn(async (_url, init) => { expect(init.redirect).toBe('manual'); return new Response('', { status: 302, headers: { Location: 'https://127.0.0.1/' } }); });
    const result = await readPublicPage('https://leomabuku.me/', fetcher, true);
    expect(result.ok).toBe(false); expect(result.status).toBe(302); expect(fetcher).toHaveBeenCalledOnce();
  });
  it('reports missing Pages catalogue key instead of a generic refresh failure', async () => {
    const response = await modelsPost({ request: await req('/api/studio/ai/models', {}), env: dbEnv() } as never);
    expect(response.status).toBe(503); expect((await response.json()).message).toContain('OPENROUTER_API_KEY');
  });
  it('does not start a fallback call after the request deadline', async () => {
    const call = vi.fn(); const result = await runChain(dbEnv(), { deadline: Date.now() - 1 }, call);
    expect(result.ok).toBe(false); expect(call).not.toHaveBeenCalled();
  });
  it('bounds a Workers AI completion independently of the underlying binding', async () => {
    vi.useFakeTimers(); const result = completeChat({ provider: 'workers-ai', model: 'test', key: '', runner: async () => new Promise(() => {}) }, 'test', [{ role: 'user', content: 'Hi' }], [], 20);
    await vi.advanceTimersByTimeAsync(21); expect((await result).ok).toBe(false);
  });
});
