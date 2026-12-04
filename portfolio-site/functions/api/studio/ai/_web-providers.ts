import type { StudioEnv } from '../_lib/session';
import { boundedText, publicUrl, readPublicPage, assertPublicDestination, type PageRead } from './_web';
import type { SearchResult } from './_search';
export interface WebEnv extends StudioEnv {
  BRAVE_SEARCH_API_KEY?: string;
  SEARCHAPI_API_KEY?: string;
  FIRECRAWL_API_KEY?: string;
  TAVILY_API_KEY?: string;
  JINA_API_KEY?: string;
  CF_BROWSER_API_TOKEN?: string;
  CF_BROWSER_ACCOUNT_ID?: string;
  STUDIO_BROWSER_HOSTS?: string;
  STUDIO_WEB_PROVIDERS?: string;
  STUDIO_WEB_DAILY_LIMIT?: string;
}
export type SearchProvider = 'brave' | 'searchapi' | 'tavily' | 'jina';
export const SEARCH_PROVIDERS: SearchProvider[] = ['brave', 'tavily', 'searchapi', 'jina'];
export const WEB_KEYS = { brave: 'BRAVE_SEARCH_API_KEY', searchapi: 'SEARCHAPI_API_KEY', tavily: 'TAVILY_API_KEY', jina: 'JINA_API_KEY', firecrawl: 'FIRECRAWL_API_KEY', cloudflare: 'CF_BROWSER_API_TOKEN' } as const;
export function webFailure(error: unknown): string {
  const message = error instanceof Error ? error.message : '';
  const http = /HTTP (\d{3})/.exec(message);
  if (http) return `HTTP ${http[1]}`;
  if (/allowance|limit/.test(message)) return 'Local daily allowance reached or disabled';
  if (/D1/.test(message)) return 'D1 binding required';
  if (/enabled/.test(message)) return 'Key missing or provider disabled';
  return 'Request failed or timed out';
}

/** Keys alone do not authorize consumption of an account's paid credits. */
export function webEnabled(env: WebEnv, provider: string): boolean {
  return String(env.STUDIO_WEB_PROVIDERS ?? '').split(',').map(s => s.trim()).includes(provider);
}
export async function reserveWebCall(env: WebEnv, provider: string): Promise<void> {
  if (!env.STUDIO_DB) throw new Error('D1 is required for web API spending limits');
  const raw = Number(env.STUDIO_WEB_DAILY_LIMIT ?? 20);
  if (!Number.isFinite(raw) || raw <= 0) throw new Error('Web API allowance is disabled');
  const limit = Math.min(200, Math.floor(raw));
  const key = `ai-web-quota:${provider}:${new Date().toISOString().slice(0, 10)}`;
  const reserved = await env.STUDIO_DB.prepare("INSERT INTO studio_state (key, value, updated_at) VALUES (?, '1', datetime('now')) ON CONFLICT(key) DO UPDATE SET value = CAST(studio_state.value AS INTEGER) + 1, updated_at = excluded.updated_at WHERE CAST(studio_state.value AS INTEGER) < ? RETURNING value")
    .bind(key, limit).first<{ value: string }>();
  if (!reserved) throw new Error('Local daily web API allowance reached');
}
function cleanResults(rows: Array<{ title?: unknown; url?: unknown; description?: unknown }>): SearchResult[] {
  return rows.flatMap(row => {
    const url = typeof row.url === 'string' ? publicUrl(row.url) : null;
    if (!url || typeof row.title !== 'string') return [];
    return [{ title: row.title.slice(0, 300), url: url.href, snippet: typeof row.description === 'string' ? row.description.slice(0, 1500) : '' }];
  }).slice(0, 6);
}
export async function providerSearch(provider: SearchProvider, query: string, env: WebEnv, timeoutMs = 10000): Promise<SearchResult[]> {
  const key = env[WEB_KEYS[provider]];
  if (!key?.trim() || !webEnabled(env, provider)) throw new Error('Provider not enabled');
  await reserveWebCall(env, provider);
  if (provider === 'tavily' || provider === 'jina') {
    const response = await fetch(provider === 'tavily' ? 'https://api.tavily.com/search' : `https://s.jina.ai/${encodeURIComponent(query)}`, {
      method: provider === 'tavily' ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${key.trim()}`, Accept: 'application/json', ...(provider === 'tavily' ? { 'Content-Type': 'application/json' } : { 'X-Token-Budget': '6000' }) },
      ...(provider === 'tavily' ? { body: JSON.stringify({ query, search_depth: 'basic', max_results: 6, include_answer: false, include_raw_content: false, auto_parameters: false }) } : {}),
      redirect: 'manual', signal: AbortSignal.timeout(Math.max(1, Math.min(timeoutMs, 10000))),
    });
    if (!response.ok) throw new Error(`${provider} HTTP ${response.status}`);
    const body = JSON.parse(await boundedText(response, 150000));
    const rows = provider === 'tavily' ? body.results : body.data;
    return cleanResults(Array.isArray(rows) ? rows.map((r: { title?: unknown; url?: unknown; content?: unknown; description?: unknown }) => ({ title: r.title, url: r.url, description: r.content ?? r.description })) : []);
  }
  const url = new URL(provider === 'brave' ? 'https://api.search.brave.com/res/v1/web/search' : 'https://www.searchapi.io/api/v1/search');
  url.searchParams.set('q', query);
  if (provider === 'brave') url.searchParams.set('count', '6');
  else url.searchParams.set('engine', 'google');
  const response = await fetch(url.href, { headers: { Accept: 'application/json', ...(provider === 'brave' ? { 'X-Subscription-Token': key.trim() } : { Authorization: `Bearer ${key.trim()}` }) }, signal: AbortSignal.timeout(Math.max(1, Math.min(timeoutMs, 8000))), redirect: 'manual' });
  // Never return provider bodies: they can echo request headers or secrets.
  if (!response.ok) throw new Error(`${provider} HTTP ${response.status}`);
  const body = JSON.parse(await boundedText(response, 150000));
  if (provider === 'brave') return cleanResults(Array.isArray(body.web?.results) ? body.web.results : []);
  return cleanResults(Array.isArray(body.organic_results) ? body.organic_results.map((r: { title?: string; link?: string; snippet?: string }) => ({ title: r.title, url: r.link, description: r.snippet })) : []);
}
/** Conservative shell/challenge heuristic. This is not a full readability or
 * truthfulness classifier; substantive docs may legitimately mention CAPTCHA. */
export function pageQuality(text = ''): string | null {
  if (text.trim().length < 150) return 'Too little readable content';
  const start = text.trim().slice(0, 800).replace(/\s+/g, ' ');
  if (/^(?:#\s*)?(?:just a moment\b|verify (?:you are|that you are) human|checking your browser|access denied\b|sign in to continue|log in to continue)/i.test(start) || (text.length < 1800 && /enable javascript|javascript (?:is )?required|complete (?:the )?captcha/i.test(start))) return 'Blocked, login-gated or JavaScript shell';
  return null;
}
export function browserHostAllowed(env: WebEnv, host: string): boolean {
  return String(env.STUDIO_BROWSER_HOSTS ?? '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean).includes(host.toLowerCase());
}
function markdownLinks(text: string, base: URL): string[] {
  return [...new Set([...text.matchAll(/\]\((https:\/\/[^\s)]+)\)/g)].flatMap(match => { const url = publicUrl(match[1]); return url && url.origin === base.origin ? [url.href] : []; }))].slice(0, 30);
}
/** Public, stateless content rendering only: no cookies, credentials, arbitrary
 * scripts, clicks or form submissions. Cloudflare targets require owner host
 * opt-in; request patterns restrict subresources to that same exact HTTPS host.
 * Provider-side DNS/redirect handling is not connection-pinned by this Worker. */
export async function renderedPage(raw: string, env: WebEnv, provider: 'jina' | 'cloudflare' | 'firecrawl', timeoutMs = 10000): Promise<PageRead> {
  const checkedAt = new Date().toISOString();
  const deadline = Date.now() + Math.max(1, Math.min(timeoutMs, 12000));
  const url = publicUrl(raw);
  if (!url || url.search || url.hash || /(?:login|signin|sign-in|oauth|callback|logout|delete|checkout|billing|settings|dashboard|admin)(?:[/._-]|$)/i.test(url.pathname)) return { url: raw, checkedAt, ok: false, provider, error: 'Only public content URLs without query/fragment or account-action paths can be sent to an extractor.' };
  try {
    if (!webEnabled(env, provider) || !env[WEB_KEYS[provider]]?.trim()) throw new Error('Provider not enabled');
    if (provider === 'cloudflare' && (!/^[a-f0-9]{32}$/i.test(env.CF_BROWSER_ACCOUNT_ID ?? '') || !browserHostAllowed(env, url.hostname))) return { url: url.href, checkedAt, ok: false, provider, error: 'Cloudflare browser requires its account ID and this exact hostname in STUDIO_BROWSER_HOSTS.' };
    await assertPublicDestination(url, fetch, deadline);
    if (Date.now() >= deadline) throw new Error('Time budget exhausted');
    await reserveWebCall(env, provider);
    const key = env[WEB_KEYS[provider]]!.trim();
    let endpoint: string;
    let body: unknown;
    if (provider === 'jina') endpoint = `https://r.jina.ai/${url.href}`;
    else if (provider === 'cloudflare') {
      endpoint = `https://api.cloudflare.com/client/v4/accounts/${env.CF_BROWSER_ACCOUNT_ID}/browser-run/markdown`;
      const hostPattern = url.hostname.replace(/\./g, '\\.');
      body = { url: url.href, gotoOptions: { waitUntil: 'networkidle2', timeout: 8000 }, actionTimeout: 8000,
        allowRequestPattern: [`^https://` + hostPattern + `(?::443)?/`], rejectResourceTypes: ['image','media','font'], };
    } else { endpoint = 'https://api.firecrawl.dev/v2/scrape'; body = { url: url.href, formats: ['markdown', 'links'], onlyMainContent: true, timeout: 8000 }; }
    const response = await fetch(endpoint, { method: provider === 'jina' ? 'GET' : 'POST', headers: { Authorization: `Bearer ${key}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : { 'X-Token-Budget': '6000', 'X-No-Cache': 'true' }) }, ...(body ? { body: JSON.stringify(body) } : {}), redirect: 'manual', signal: AbortSignal.timeout(Math.max(1, deadline - Date.now())) });
    if (!response.ok) throw new Error(`${provider} HTTP ${response.status}`);
    const data = JSON.parse(await boundedText(response, 180000));
    const content = provider === 'jina' ? data.data?.content : provider === 'cloudflare' ? data.result : data.data?.markdown;
    if (typeof content !== 'string' || (provider !== 'jina' && data.success !== true)) throw new Error('Invalid extraction response');
    if (provider === 'firecrawl') { const status = data.data?.metadata?.statusCode; if (!(status >= 200 && status < 300)) throw new Error('Target page was not retrieved'); }
    const quality = pageQuality(content);
    if (quality) return { url: url.href, checkedAt, ok: false, provider, quality, error: quality };
    const ms = Number(response.headers.get('X-Browser-Ms-Used'));
    return { url: url.href, checkedAt, ok: true, provider, text: content.slice(0, 16000), links: [...new Set([...markdownLinks(content, url), ...(provider === 'firecrawl' && Array.isArray(data.data?.links) ? data.data.links.filter((link: unknown) => typeof link === 'string' && publicUrl(link)) : [])])].slice(0, 30), ...(provider === 'cloudflare' && Number.isFinite(ms) && ms > 0 ? { browserMs: ms } : {}) };
  } catch(error) { return { url: url.href, checkedAt, ok: false, provider, error: webFailure(error) }; }
}
/** Cheap read first. Escalation is bounded and opt-in, never a hidden browser
 * session per prompt. An explicit browser request still needs host approval. */
export async function readWebPage(raw: string, env: WebEnv, render = false): Promise<PageRead> {
  const deadline = Date.now() + 28000;
  const attempts: Array<{ provider: string; status: string }> = [];
  if (!render) {
    const direct = await readPublicPage(raw);
    const quality = direct.ok ? pageQuality(direct.text) : direct.error;
    attempts.push({ provider: 'direct', status: quality ?? 'Readable content' });
    if (direct.ok && !quality) return { ...direct, attempts };
  }
  for (const provider of (render ? ['cloudflare', 'firecrawl', 'jina'] : ['jina', 'cloudflare', 'firecrawl']) as Array<'jina' | 'cloudflare' | 'firecrawl'>) {
    if (!webEnabled(env, provider) || !env[WEB_KEYS[provider]]?.trim()) continue;
    if (Date.now() >= deadline - 1500) break;
    const page = await renderedPage(raw, env, provider, Math.min(9000, deadline - Date.now() - 500));
    attempts.push({ provider, status: page.ok ? 'Readable content' : page.error ?? 'Unavailable' });
    if (page.ok) return { ...page, attempts };
  }
  return { url: raw, checkedAt: new Date().toISOString(), ok: false, attempts, error: 'No usable public content was retrieved. Check provider opt-ins, hostname permissions, quotas or try another public page. Login/blocked pages require a manual handoff, not bypassing access controls.' };
}
