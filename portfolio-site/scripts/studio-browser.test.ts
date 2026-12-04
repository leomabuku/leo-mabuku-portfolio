import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import type { AiEnv } from '../functions/api/studio/ai/_lib';
import { createSessionCookie } from '../functions/api/studio/_lib/session';
import { onRequestGet, onRequestPost } from '../functions/api/studio/ai/browser';
import { webPlan } from '../functions/api/studio/ai/_web-plan';
import { browserHostAllowed, pageQuality, readWebPage, renderedPage } from '../functions/api/studio/ai/_web-providers';
import { executeReads } from '../functions/api/studio/ai/_tools';
import { createHandoff, saveSnapshot, updateHandoff, workflowItem, workflowList, type Handoff, type WebSnapshot } from '../functions/api/studio/ai/_workflow';
import { putState, purgeExpiredChats } from '../functions/api/studio/ai/_memory';
import { pageText } from '../functions/api/studio/ai/_web';
import { onRequestPost as chatPost } from '../functions/api/studio/ai/chat';
const origin = 'https://leomabuku.me';
const sessionId = 'conversation-1234';
function env(): AiEnv {
  const sqlite = new DatabaseSync(':memory:'); sqlite.exec('CREATE TABLE studio_state (key TEXT PRIMARY KEY, value TEXT, updated_at TEXT)');
  return { STUDIO_SESSION_SECRET: 'browser-test-secret', GROQ_API_KEY: 'model-key', STUDIO_DB: { prepare(query: string) {
    const statement = sqlite.prepare(query);
    const bound = (...args: unknown[]) => ({ first: async () => statement.get(...args as never[]) ?? null, all: async () => ({ results: statement.all(...args as never[]) }), run: async () => { statement.run(...args as never[]); return { success: true }; } });
    return { ...bound(), bind: (...args: unknown[]) => bound(...args) };
  } } } as AiEnv;
}
async function request(e: AiEnv, body?: unknown, source = origin) {
  return new Request(origin + '/api/studio/ai/browser?sessionId=' + sessionId, { method: body === undefined ? 'GET' : 'POST', headers: { cookie: await createSessionCookie({ login: 'leomabuku', name: 'Leo', avatarUrl: '' }, e.STUDIO_SESSION_SECRET!, true), origin: source, 'content-type': 'application/json' }, ...(body !== undefined ? { body: JSON.stringify({ sessionId, ...body as object }) } : {}) });
}
const text = '# Public documentation\n\n' + 'A useful public article explaining configuration, limitations and verification. '.repeat(15);
const dns = () => Response.json({ Answer: [{ type: 1, data: '93.184.216.34' }] });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('automatic web intent', () => {
  it.each(['Hello!', 'Thanks', 'Rewrite this paragraph', 'Translate this text'])('avoids unnecessary search for %s', value => expect(webPlan(value, 'auto')).toMatchObject({ intent: 'local', query: null }));
  it('never sends a whole private or current-facts prompt as a deterministic query', () => {
    expect(webPlan('Compare current tools for my private repository', 'on').query).toBeNull();
    expect(webPlan('Search for my password abc', 'auto').query).toBeNull();
    expect(webPlan('Search for Cloudflare Browser Run limits', 'auto').query).toBe('Cloudflare Browser Run limits');
    expect(webPlan('What are the latest browser tools?', 'auto').intent).toBe('research');
    expect(webPlan('Set up Cloudflare for me', 'auto').intent).toBe('setup');
  });
  it('respects Web Off even for explicit search and URLs', () => expect(webPlan('Search https://developers.cloudflare.com', 'off')).toMatchObject({ intent: 'off', query: null }));
});
describe('public extraction and rendering', () => {
  it('prefers the actual article over navigation', () => expect(pageText('<nav>Menu</nav><main><h1>Article</h1><p>Read me</p></main><footer>Footer</footer>')).toBe('Article\n Read me'));
  it('recognizes insufficient and challenge content', () => { expect(pageQuality('short')).toBeTruthy(); expect(pageQuality('Just a moment. Verify you are human. ' + text)).toBeTruthy(); expect(pageQuality(text)).toBeNull(); });
  it('does not invoke paid extractors when direct content is readable', async () => {
    const e = { ...env(), STUDIO_WEB_PROVIDERS: 'jina,cloudflare,firecrawl', JINA_API_KEY: 'key', CF_BROWSER_API_TOKEN: 'secret', FIRECRAWL_API_KEY: 'key' };
    const f = vi.fn(async url => String(url).includes('cloudflare-dns') ? dns() : new Response(`<main>${text}</main>`, { headers: { 'content-type': 'text/html' } })); vi.stubGlobal('fetch', f);
    expect(await readWebPage('https://example.com/article', e)).toMatchObject({ ok: true, provider: 'direct', attempts: [{ provider: 'direct', status: 'Readable content' }] }); expect(f.mock.calls).toHaveLength(3);
  });
  it('uses Jina reader on a JavaScript shell and filters out unsafe links', async () => {
    const e = { ...env(), STUDIO_WEB_PROVIDERS: 'jina', JINA_API_KEY: 'private-reader-key' };
    const f = vi.fn(async (url, init) => {
      if (String(url).includes('cloudflare-dns')) return dns();
      if (String(url).startsWith('https://r.jina.ai/')) { expect(init.headers.Authorization).toBe('Bearer private-reader-key'); expect(String(url)).not.toContain('private-reader-key'); return Response.json({ data: { content: text + '\n[More](https://example.com/more) [No](https://127.0.0.1/)' } }); }
      return new Response('Enable JavaScript ' + '.'.repeat(180), { headers: { 'content-type': 'text/html' } });
    }); vi.stubGlobal('fetch', f);
    const page = await readWebPage('https://example.com/article', e); expect(page).toMatchObject({ ok: true, provider: 'jina', links: ['https://example.com/more'] }); expect(page.attempts).toHaveLength(2);
  });
  it('requires explicit exact host approval and account ID before Cloudflare consumption', async () => {
    const e = { ...env(), STUDIO_WEB_PROVIDERS: 'cloudflare', CF_BROWSER_API_TOKEN: 'secret', CF_BROWSER_ACCOUNT_ID: 'a'.repeat(32), STUDIO_BROWSER_HOSTS: 'developers.cloudflare.com' };
    const f = vi.fn(); vi.stubGlobal('fetch', f);
    expect(browserHostAllowed(e, 'evil.developers.cloudflare.com')).toBe(false);
    expect((await renderedPage('https://example.com/', e, 'cloudflare')).ok).toBe(false); expect(f).not.toHaveBeenCalled();
  });
  it('uses a credential-free URL, exact-host request pattern and bounded navigation for Cloudflare', async () => {
    const e = { ...env(), STUDIO_WEB_PROVIDERS: 'cloudflare', CF_BROWSER_API_TOKEN: 'private-browser-key', CF_BROWSER_ACCOUNT_ID: 'a'.repeat(32), STUDIO_BROWSER_HOSTS: 'example.com' };
    vi.stubGlobal('fetch', vi.fn(async (url, init) => {
      if (String(url).includes('cloudflare-dns')) return dns();
      expect(String(url)).toBe('https://api.cloudflare.com/client/v4/accounts/' + 'a'.repeat(32) + '/browser-run/markdown'); expect(init.headers.Authorization).toBe('Bearer private-browser-key');
      const body = JSON.parse(init.body); expect(body).not.toHaveProperty('addScriptTag'); expect(body.gotoOptions.timeout).toBe(8000); const allow = new RegExp(body.allowRequestPattern[0]); expect(allow.test('https://example.com/article')).toBe(true); expect(allow.test('https://example.com.evil.net/')).toBe(false); expect(allow.test('http://example.com/')).toBe(false);
      return Response.json({ success: true, result: text }, { headers: { 'X-Browser-Ms-Used': '1600' } });
    }));
    expect(await renderedPage('https://example.com/article', e, 'cloudflare')).toMatchObject({ ok: true, provider: 'cloudflare', browserMs: 1600 });
  });
  it.each(['https://127.0.0.1/', 'http://example.com/', 'https://example.com/?token=secret', 'https://example.com/login'])('refuses unsafe or account extraction %s', async url => {
    const f = vi.fn(); vi.stubGlobal('fetch', f); expect((await renderedPage(url, { ...env(), STUDIO_WEB_PROVIDERS: 'jina', JINA_API_KEY: 'x' }, 'jina')).ok).toBe(false); expect(f).not.toHaveBeenCalled();
  });
  it('never falls back to a provider only because its key exists', async () => {
    const f = vi.fn(); vi.stubGlobal('fetch', f); expect((await readWebPage('https://example.com/', { ...env(), CF_BROWSER_API_TOKEN: 'secret', JINA_API_KEY: 'x' }, true)).ok).toBe(false); expect(f).not.toHaveBeenCalled();
  });
  it('falls back on an opted-in provider error, without leaking response bodies', async () => {
    const e = { ...env(), STUDIO_WEB_PROVIDERS: 'cloudflare,firecrawl', CF_BROWSER_API_TOKEN: 'secret', CF_BROWSER_ACCOUNT_ID: 'a'.repeat(32), STUDIO_BROWSER_HOSTS: 'example.com', FIRECRAWL_API_KEY: 'x' };
    vi.stubGlobal('fetch', vi.fn(async url => String(url).includes('cloudflare-dns') ? dns() : String(url).includes('api.cloudflare.com') ? new Response('secret provider failure body', { status: 429 }) : Response.json({ success: true, data: { markdown: text, metadata: { statusCode: 200 } } })));
    const page = await readWebPage('https://example.com/article', e, true); expect(page.ok).toBe(true); expect(page.provider).toBe('firecrawl'); expect(JSON.stringify(page.attempts)).not.toContain('secret provider');
  });
  it('does not spend beyond the atomic local rendering allowance', async () => {
    const e = { ...env(), STUDIO_WEB_PROVIDERS: 'jina', JINA_API_KEY: 'x', STUDIO_WEB_DAILY_LIMIT: '1' };
    const f = vi.fn(async url => String(url).includes('cloudflare-dns') ? dns() : Response.json({ data: { content: text } })); vi.stubGlobal('fetch', f);
    expect((await renderedPage('https://example.com/', e, 'jina')).ok).toBe(true);
    expect((await renderedPage('https://example.com/', e, 'jina')).ok).toBe(false);
    expect(f.mock.calls.filter(([url]) => String(url).startsWith('https://r.jina.ai/'))).toHaveLength(1);
  });
  it('does not misclassify substantive CAPTCHA documentation as a challenge', () => expect(pageQuality('# Browser security documentation\n\nCAPTCHA integration details. ' + text)).toBeNull());
  it('refuses private DNS results before sending the URL to a remote extractor', async () => {
    const f = vi.fn(async () => Response.json({ Answer: [{ type: 1, data: '10.0.0.2' }] })); vi.stubGlobal('fetch', f);
    expect((await renderedPage('https://example.com/', { ...env(), STUDIO_WEB_PROVIDERS: 'jina', JINA_API_KEY: 'x' }, 'jina')).ok).toBe(false); expect(f).toHaveBeenCalledOnce();
  });
});
describe('durable workflow isolation and honest verification', () => {
  it('lists owner integration handoffs across conversations without exposing snapshots or another owner', async () => {
    const e = env();
    const mine = await createHandoff(e, 'leomabuku', 'other-conversation', 'cloudflare');
    await createHandoff(e, 'another-owner', 'other-conversation', 'cloudflare');
    const original = await request(e); const url = new URL(original.url); url.searchParams.set('scope', 'integrations'); url.searchParams.delete('sessionId');
    const response = await onRequestGet({ request: new Request(url, original), env: e } as never);
    const result = await response.json() as { handoffs: Handoff[]; snapshots: WebSnapshot[] };
    expect(response.status).toBe(200); expect(result.handoffs.map(h => h.id)).toEqual([mine.id]); expect(result.snapshots).toEqual([]);
    const wrongSession = await onRequestPost({ request: await request(e, { operation: 'confirm', id: mine.id }), env: e } as never);
    expect(wrongSession.status).toBe(404);
  });

  it('deduplicates waiting handoffs and isolates owners', async () => {
    const e = env(); const first = await createHandoff(e, 'leomabuku', sessionId, 'cloudflare');
    expect((await createHandoff(e, 'leomabuku', sessionId, 'cloudflare')).id).toBe(first.id);
    expect(await workflowItem(e, 'another-owner', 'handoff', first.id)).toBeNull(); expect(first.url).toBe('https://dash.cloudflare.com/');
  });
  it('distinguishes owner confirmation, failed checks and verified live evidence', async () => {
    const e = { ...env(), STUDIO_WEB_PROVIDERS: 'brave', BRAVE_SEARCH_API_KEY: 'secret' };
    let h = await createHandoff(e, 'leomabuku', sessionId, 'brave');
    h = await updateHandoff(e, 'leomabuku', h, 'confirm'); expect(h.status).toBe('confirmed'); expect(h.verification).toContain('Not independently verified');
    vi.stubGlobal('fetch', vi.fn(async () => new Response('secret body', { status: 401 })));
    h = await updateHandoff(e, 'leomabuku', h, 'check'); expect(h.status).toBe('waiting'); expect(h.verification).not.toContain('secret body');
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ web: { results: [{ title: 'Docs', url: 'https://developers.cloudflare.com/' }] } })));
    h = await updateHandoff(e, 'leomabuku', h, 'check'); expect(h.status).toBe('verified'); expect(h.verification).toContain('does not prove');
  });
  it('expires handoffs and snapshots, keeping approved memory untouched', async () => {
    const e = env(); const h = await createHandoff(e, 'leomabuku', sessionId, 'cloudflare');
    const s = await saveSnapshot(e, 'leomabuku', { sessionId, url: 'https://example.com/', text, links: [], provider: 'direct', checkedAt: new Date().toISOString() });
    expect(await workflowItem(e, 'other', 'snapshot', s.id)).toBeNull();
    await putState(e, 'ai:v2:leomabuku:memory:keep', { text: 'Keep this' });
    await purgeExpiredChats(e, new Date(Date.now() + 2 * 86400000));
    expect(await workflowItem(e, 'leomabuku', 'handoff', h.id)).toBeNull(); expect(await workflowItem(e, 'leomabuku', 'snapshot', s.id)).toBeNull();
    expect(await e.STUDIO_DB!.prepare('SELECT value FROM studio_state').all()).toMatchObject({ results: [{ value: '{"text":"Keep this"}' }] });
  });
  it('bounds retained snapshots and handoffs', async () => {
    const e = env();
    for (let i = 0; i < 11; i++) await saveSnapshot(e, 'leomabuku', { sessionId, url: 'https://example.com/', text: text.repeat(30), links: [], provider: 'direct', checkedAt: new Date().toISOString() });
    expect(await workflowList(e, 'leomabuku', 'snapshot')).toHaveLength(10);
    for (let i = 0; i < 10; i++) await createHandoff(e, 'leomabuku', sessionId + i, 'cloudflare');
    await expect(createHandoff(e, 'leomabuku', sessionId + 99, 'cloudflare')).rejects.toThrow('Remove an older');
  });
});
describe('browser endpoint and tool gates', () => {
  it('rejects anonymous and cross-origin requests before provider use', async () => {
    const e = env(); expect((await onRequestGet({ request: new Request(origin + '/api/studio/ai/browser'), env: e } as never)).status).toBe(401);
    const f = vi.fn(); vi.stubGlobal('fetch', f);
    expect((await onRequestPost({ request: await request(e, { operation: 'read', url: 'https://example.com/' }, 'https://evil.invalid'), env: e } as never)).status).toBe(403); expect(f).not.toHaveBeenCalled();
  });
  it('enforces web off, valid operations, valid sessions and known setup destinations', async () => {
    const e = env();
    for (const body of [{ operation: 'read', webMode: 'off' }, { operation: 'setup', provider: 'evil' }, { operation: 'setup', provider: 'cloudflare', sessionId: 'bad' }]) {
      expect((await onRequestPost({ request: await request(e, body), env: e } as never)).status).toBeGreaterThanOrEqual(400);
    }
  });
  it('resumes only this owner and conversation and lets the owner cancel/remove', async () => {
    const e = env();
    const created = await onRequestPost({ request: await request(e, { operation: 'setup', provider: 'cloudflare' }), env: e } as never); const data = await created.json() as any;
    expect(data.handoff.status).toBe('waiting');
    expect((await onRequestPost({ request: await request(e, { operation: 'confirm', id: data.handoff.id, sessionId: 'other-session' }), env: e } as never)).status).toBe(404);
    await onRequestPost({ request: await request(e, { operation: 'cancel', id: data.handoff.id }), env: e } as never);
    expect((await onRequestPost({ request: await request(e, { operation: 'check', id: data.handoff.id }), env: e } as never)).status).toBe(409);
    await onRequestPost({ request: await request(e, { operation: 'remove', id: data.handoff.id }), env: e } as never);
    expect((await (await onRequestGet({ request: await request(e), env: e } as never)).json() as any).handoffs).toEqual([]);
  });
  it('reads a public page into owner-scoped state and supports early removal', async () => {
    const e = env(); vi.stubGlobal('fetch', vi.fn(async url => String(url).includes('cloudflare-dns') ? dns() : new Response(`<main>${text}</main>`, { headers: { 'content-type': 'text/html' } })));
    const response = await onRequestPost({ request: await request(e, { operation: 'read', url: 'https://example.com/article' }), env: e } as never);
    const data = await response.json() as any; expect(data.snapshot.text).toContain('Public documentation');
    expect(await workflowItem(e, 'another-owner', 'snapshot', data.snapshot.id)).toBeNull();
    await onRequestPost({ request: await request(e, { operation: 'forget', id: data.snapshot.id }), env: e } as never);
    expect(await workflowItem(e, 'leomabuku', 'snapshot', data.snapshot.id)).toBeNull();
  });
  it('stores model-requested page reads so the owner can inspect the same evidence', async () => {
    const e = env(); vi.stubGlobal('fetch', vi.fn(async url => String(url).includes('cloudflare-dns') ? dns() : new Response(`<main>${text}</main>`, { headers: { 'content-type': 'text/html' } })));
    const reads = await executeReads([{ type: 'read_page', url: 'https://example.com/article' }], null, e, new Set(['https://example.com/article']), true, Infinity, { owner: 'leomabuku', sessionId });
    expect(reads[0].page?.ok).toBe(true); expect(await workflowList(e, 'leomabuku', 'snapshot')).toHaveLength(1);
  });
  it('does not accept oversized, null or malformed workflow requests', async () => {
    const e = env();
    for (const body of ['null', '{', JSON.stringify({ sessionId, operation: 'setup', provider: 'cloudflare', junk: 'x'.repeat(9000) })]) {
      const original = await request(e, {}); const req = new Request(original.url, { method: 'POST', headers: original.headers, body });
      expect((await onRequestPost({ request: req, env: e } as never)).status).toBeGreaterThanOrEqual(400);
    }
  });
  it('the model cannot browse invented URLs, bypass Web Off or request arbitrary setup tasks', async () => {
    const e = env(); const f = vi.fn(); vi.stubGlobal('fetch', f);
    expect((await executeReads([{ type: 'browse_page', url: 'https://example.com/' }], null, e))[0].text).toContain('Search first');
    const off = await executeReads([{ type: 'browse_page', url: 'https://example.com/' }, { type: 'request_setup', provider: 'cloudflare' }], null, e, new Set(), false);
    expect(off.every(r => r.target === '(web disabled)')).toBe(true); expect(f).not.toHaveBeenCalled();
    expect(await executeReads([{ type: 'request_setup', provider: 'evil', url: 'https://evil.invalid' }], null, e)).toEqual([]);
    const setup = await executeReads([{ type: 'request_setup', provider: 'cloudflare' }], null, e, new Set(), true, Infinity, { owner: 'leomabuku', sessionId });
    expect(setup[0].handoff?.status).toBe('waiting'); expect(f).not.toHaveBeenCalled();
  });
});
describe('shared browser evidence in real chat orchestration', () => {
  it('loads only owner-selected evidence from the same conversation, without rereading a page', async () => {
    const e = env(); const s = await saveSnapshot(e, 'leomabuku', { sessionId, url: 'https://example.com/article', text: 'Unique selected snapshot evidence ' + text, links: [], provider: 'direct', checkedAt: new Date().toISOString() });
    const h = await createHandoff(e, 'leomabuku', sessionId, 'cloudflare'); await updateHandoff(e, 'leomabuku', h, 'confirm');
    let system = '';
    vi.stubGlobal('fetch', vi.fn(async (url, init) => {
      if (String(url).includes('/commits/')) return Response.json({ sha: 'abc1234' });
      if (String(url).includes('/git/trees/')) return Response.json({ tree: [] });
      if (String(url).startsWith(origin)) return new Response('<h1>Portfolio</h1>', { headers: { 'content-type': 'text/html' } });
      const body = JSON.parse(init.body); system = body.messages[0].content; return Response.json({ choices: [{ message: { content: '{"reply":"Continued using the saved result.","changes":[]}' } }] });
    }));
    for (const mode of ['auto', 'off']) {
      const req = await request(e, { snapshotId: s.id, handoffId: h.id, messages: [{ role: 'user', content: 'Continue from the selected evidence' }], webMode: mode });
      expect((await chatPost({ request: req, env: e } as never)).status).toBe(200);
      if (mode === 'auto') { expect(system).toContain('Unique selected snapshot evidence'); expect(system).toContain('Not independently verified'); }
      else expect(system).not.toContain('Unique selected snapshot evidence');
    }
  });
});
