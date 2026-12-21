import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { webSearch } from '../functions/api/studio/ai/_search';
import { readWebPage, reserveWebCall } from '../functions/api/studio/ai/_web-providers';
import { discoveredSpec, freeCandidate, expiryDate, refreshRegistry, registryEnv, REGISTRY_KEY, type RegistrySnapshot } from '../functions/api/studio/ai/_registry';
import { modelChain, modelUnavailable, configForPick, completeChat, readQuota, type AiEnv } from '../functions/api/studio/ai/_lib';
import { readProviderTelemetry } from '../functions/api/studio/ai/_telemetry';
import { putState, getState } from '../functions/api/studio/ai/_memory';
function env(): AiEnv {
  const sqlite = new DatabaseSync(':memory:'); sqlite.exec('CREATE TABLE studio_state (key TEXT PRIMARY KEY, value TEXT, updated_at TEXT)');
  return { STUDIO_DB: { prepare(query: string) {
    const statement = sqlite.prepare(query);
    const bound = (...args: unknown[]) => ({ first: async () => statement.get(...args as never[]) ?? null, all: async () => ({ results: statement.all(...args as never[]) }), run: async () => { statement.run(...args as never[]); return { success: true }; } });
    return { ...bound(), bind: (...args: unknown[]) => bound(...args) };
  } } } as AiEnv;
}
const row = (overrides = {}) => ({ id: 'test/new-model:free', name: 'New model', created: 123, context_length: 128000, architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] }, pricing: { prompt: '0', completion: '0', request: '0', image: '0' }, expiration_date: null, endpoints: ['/api/v1/chat/completions'], ...overrides });
const snapshot = (overrides: Partial<RegistrySnapshot> = {}): RegistrySnapshot => ({ checkedAt: new Date().toISOString(), source: 'https://openrouter.ai/api/v1/models', models: [], blocked: [], expirations: {}, ...overrides });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('shared web providers', () => {
  it('does not spend API credits just because a key exists', async () => {
    const fetcher = vi.fn(async () => new Response('<html></html>')); vi.stubGlobal('fetch', fetcher);
    await webSearch('Cloudflare documentation', { BRAVE_SEARCH_API_KEY: 'secret-key' });
    expect(fetcher.mock.calls.every(([url]) => String(url).includes('duckduckgo'))).toBe(true);
  });
  it('uses Brave first and never places its key in a URL', async () => {
    const e = { ...env(), BRAVE_SEARCH_API_KEY: 'private-brave', STUDIO_WEB_PROVIDERS: 'brave' };
    const fetcher = vi.fn(async (_url, init) => { expect(String(_url)).not.toContain('private-brave'); expect(init.headers['X-Subscription-Token']).toBe('private-brave'); return Response.json({ web: { results: [{ title: 'Docs', url: 'https://developers.cloudflare.com/', description: 'Current docs' }, { title: 'Private', url: 'https://127.0.0.1/' }] } }); }); vi.stubGlobal('fetch', fetcher);
    const result = await webSearch('Cloudflare documentation', e);
    expect(result.provider).toBe('brave'); expect(result.results).toHaveLength(1); expect(fetcher).toHaveBeenCalledOnce();
  });
  it('falls back to SearchAPI after Brave throttles without exposing provider bodies', async () => {
    const e = { ...env(), BRAVE_SEARCH_API_KEY: 'brave-key', SEARCHAPI_API_KEY: 'search-key', STUDIO_WEB_PROVIDERS: 'brave,searchapi' };
    const fetcher = vi.fn(async (url, init) => {
      if (String(url).includes('brave.com')) return new Response('sensitive echoed brave-key', { status: 429 });
      expect(init.headers.Authorization).toBe('Bearer search-key');
      return Response.json({ organic_results: [{ title: 'Official docs', link: 'https://www.searchapi.io/docs/google', snippet: 'Search API documentation' }] });
    }); vi.stubGlobal('fetch', fetcher);
    const result = await webSearch('Public API documentation', e);
    expect(result.provider).toBe('searchapi'); expect(JSON.stringify(result)).not.toContain('brave-key'); expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it('reserves an atomic daily limit before any external API call', async () => {
    const e = { ...env(), STUDIO_WEB_DAILY_LIMIT: '2' };
    const results = await Promise.allSettled(Array.from({ length: 5 }, () => reserveWebCall(e, 'brave')));
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(2);
    expect(results.filter(r => r.status === 'rejected')).toHaveLength(3);
  });
  it('refuses secret-shaped searches without sending anything', async () => {
    const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher);
    expect((await webSearch('api key sk-private123', { ...env(), STUDIO_WEB_PROVIDERS: 'brave', BRAVE_SEARCH_API_KEY: 'x' })).ok).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('does not call a metered provider without D1 allowance enforcement', async () => {
    const fetcher = vi.fn(async () => new Response('')); vi.stubGlobal('fetch', fetcher);
    await webSearch('public topic', { STUDIO_WEB_PROVIDERS: 'brave', BRAVE_SEARCH_API_KEY: 'x' });
    expect(fetcher.mock.calls.every(([url]) => String(url).includes('duckduckgo'))).toBe(true);
  });
  it('uses Firecrawl only as an explicitly enabled extractor, checks target status and bounds output', async () => {
    const e = { ...env(), STUDIO_WEB_PROVIDERS: 'firecrawl', FIRECRAWL_API_KEY: 'fire-key' };
    const fetcher = vi.fn(async (url, init) => {
      if (String(url).includes('cloudflare-dns')) return Response.json({ Answer: [{ type: 1, data: '93.184.216.34' }] });
      if (String(url).includes('api.firecrawl.dev')) { expect(init.headers.Authorization).toBe('Bearer fire-key'); const payload = JSON.parse(init.body); expect(payload.formats).toEqual(['markdown', 'links']); expect(payload).not.toHaveProperty('actions'); return Response.json({ success: true, data: { markdown: '# Extracted\n' + 'a'.repeat(18000), metadata: { statusCode: 200 }, links: ['https://example.com/next', 'http://127.0.0.1/'] } }); }
      return new Response('Blocked', { status: 403 });
    }); vi.stubGlobal('fetch', fetcher);
    const result = await readWebPage('https://example.com/', e); expect(result.ok).toBe(true); expect(result.provider).toBe('firecrawl'); expect(result.text).toHaveLength(16000); expect(result.links).toEqual(['https://example.com/next']);
  });
  it('does not mistake Firecrawl HTTP 200 for a successful target-page read', async () => {
    vi.stubGlobal('fetch', vi.fn(async url => String(url).includes('cloudflare-dns') ? Response.json({ Answer: [{ type: 1, data: '93.184.216.34' }] }) : String(url).includes('firecrawl') ? Response.json({ success: true, data: { markdown: 'Not found', metadata: { statusCode: 404 } } }) : new Response('', { status: 403 })));
    expect((await readWebPage('https://example.com/', { ...env(), STUDIO_WEB_PROVIDERS: 'firecrawl', FIRECRAWL_API_KEY: 'x' })).ok).toBe(false);
  });
  it('never forwards an invalid destination to Firecrawl', async () => {
    const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher);
    expect((await readWebPage('https://127.0.0.1/', { ...env(), STUDIO_WEB_PROVIDERS: 'firecrawl', FIRECRAWL_API_KEY: 'x' })).ok).toBe(false); expect(fetcher).not.toHaveBeenCalled();
  });
});

describe('official model discovery and retirement', () => {
  it('accepts a free text/image catalogue entry without trusting a supplied endpoint', () => expect(freeCandidate(row())).toMatchObject({ model: 'test/new-model:free', vision: true, context: 128000 }));
  it.each([
    { id: 'test/paid-model' }, { pricing: { prompt: '0', completion: '0.1' } }, { pricing: { prompt: '0', completion: '0', request: '0.01' } },
    { pricing: { prompt: '', completion: '0' } }, { pricing: { prompt: '0' } }, { expiration_date: '2026-02-30' },
    { context_length: 2000 }, { architecture: { input_modalities: ['image'], output_modalities: ['image'] } },
    { endpoints: ['/api/v1/images'] },
  ])('rejects unsafe or incompatible candidate %j', overrides => expect(freeCandidate(row(overrides))).toBeNull());
  it('interprets an explicit date conservatively and never invents one', () => {
    expect(expiryDate('2026-12-20')).toBe('2026-12-20T00:00:00.000Z'); expect(expiryDate(null)).toBeUndefined(); expect(expiryDate('soon')).toBeUndefined(); expect(expiryDate('2026-02-30')).toBeUndefined();
  });
  it('blocks a known expiry at request time even without a subsequent cron', () => {
    const e = { GROQ_API_KEY: 'g', AI_MODEL_EXPIRATIONS: '{"groq-gpt-oss-120b":"2026-12-01"}' };
    expect(modelUnavailable(e, 'groq-gpt-oss-120b')).toBe(true); expect(modelChain(e).some(m => m.id === 'groq-gpt-oss-120b')).toBe(false); expect(configForPick(e, 'groq-gpt-oss-120b')).toBeNull();
  });
  it('never activates untested discoveries or stale discoveries', async () => {
    const e = { ...env(), OPENROUTER_API_KEY: 'o', AI_MODEL_DISCOVERY: 'true' };
    const model = freeCandidate(row())!;
    await putState(e, REGISTRY_KEY, snapshot({ models: [model] })); expect((await registryEnv(e)).AI_DISCOVERED_MODELS).toEqual([]);
    await putState(e, REGISTRY_KEY, snapshot({ checkedAt: '2020-01-01', models: [{ ...model, verifiedAt: new Date().toISOString() }] })); expect((await registryEnv(e)).AI_DISCOVERED_MODELS).toEqual([]);
  });
  it('activates a text-JSON-tested free model without altering arbitrary code or endpoints', async () => {
    const e = { ...env(), OPENROUTER_API_KEY: 'o', AI_MODEL_DISCOVERY: 'true' };
    vi.stubGlobal('fetch', vi.fn(async (url, init) => String(url).includes('/models?') ? Response.json({ data: [row()] }) : (expect(JSON.parse(init.body).provider.max_price.prompt).toBe(0), Response.json({ choices: [{ message: { content: '{"reply":"ready","changes":[]}' } }] }))));
    expect(await refreshRegistry(e)).toMatchObject({ activated: 1, candidates: 1 });
    const effective = await registryEnv(e); const spec = modelChain(effective).find(m => m.model === 'test/new-model:free');
    expect(spec?.baseUrl).toBe('https://openrouter.ai/api/v1'); expect(configForPick(effective, spec!.id)?.model).toBe('test/new-model:free');
  });
  it('records discovery probe diagnostics without consuming local model quota', async () => {
    const store = new Map<string, string>();
    const cache = {
      get: async (key: string) => store.get(key) ?? null,
      put: async (key: string, value: string) => { store.set(key, value); },
    };
    const e = { ...env(), OPENROUTER_API_KEY: 'o', AI_MODEL_DISCOVERY: 'true', STUDIO_CACHE: cache };
    vi.stubGlobal('fetch', vi.fn(async (url) => String(url).includes('/models?')
      ? Response.json({ data: [row()] })
      : Response.json({ choices: [{ message: { content: '{"reply":"ready","changes":[]}' } }] })
    ));
    expect(await refreshRegistry(e)).toMatchObject({ activated: 1, candidates: 1 });
    const model = discoveredSpec(freeCandidate(row())!);
    expect((await readQuota(e, model)).used).toBe(0);
    expect(await readProviderTelemetry(e, model)).toMatchObject({ attempts: 1, successfulAttempts: 1, failedAttempts: 0 });
  });
  it('preserves the previous snapshot on catalogue throttling', async () => {
    const e = { ...env(), OPENROUTER_API_KEY: 'o' }; const old = snapshot({ checkedAt: '2026-01-01', blocked: ['known/expired:free'] }); await putState(e, REGISTRY_KEY, old);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 429 })));
    await expect(refreshRegistry(e)).rejects.toThrow('previous registry retained'); expect(await getState(e, REGISTRY_KEY)).toEqual(old);
  });
  it('does not mark failed model probes as permanent retirement or enable them', async () => {
    const e = { ...env(), OPENROUTER_API_KEY: 'o', AI_MODEL_DISCOVERY: 'true' };
    vi.stubGlobal('fetch', vi.fn(async url => String(url).includes('/models?') ? Response.json({ data: [row()] }) : new Response('', { status: 429 })));
    expect(await refreshRegistry(e)).toMatchObject({ activated: 0 }); expect((await registryEnv(e)).AI_DISCOVERED_MODELS).toEqual([]);
    const saved = await getState<RegistrySnapshot>(e, REGISTRY_KEY); expect(saved?.blocked).not.toContain('test/new-model:free');
  });
  it('never probes new models unless discovery is explicitly enabled', async () => {
    const e = { ...env(), OPENROUTER_API_KEY: 'o' }; const fetcher = vi.fn(async () => Response.json({ data: [row()] })); vi.stubGlobal('fetch', fetcher);
    expect(await refreshRegistry(e)).toMatchObject({ activated: 0 }); expect(fetcher).toHaveBeenCalledOnce();
  });
  it('prevents accidental paid upstream routing for free OpenRouter requests', async () => {
    const fetcher = vi.fn(async (_url, init) => { expect(JSON.parse(init.body).provider.max_price).toEqual({ prompt: 0, completion: 0, request: 0, image: 0 }); return Response.json({ choices: [{ message: { content: 'ok' } }] }); }); vi.stubGlobal('fetch', fetcher);
    await completeChat({ provider: 'compatible', model: 'openrouter/free', baseUrl: 'https://openrouter.ai/api/v1', key: 'x' }, 'system', [{ role: 'user', content: 'hi' }]);
  });
});
