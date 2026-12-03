import type { StudioEnv } from '../_lib/session';
import { boundedText, publicUrl, readPublicPage, assertPublicDestination, type PageRead } from './_web';
import type { SearchResult } from './_search';
export interface WebEnv extends StudioEnv {
  BRAVE_SEARCH_API_KEY?: string;
  SEARCHAPI_API_KEY?: string;
  FIRECRAWL_API_KEY?: string;
  TAVILY_API_KEY?: string;
  JINA_API_KEY?: string;
  STUDIO_WEB_PROVIDERS?: string;
  STUDIO_WEB_DAILY_LIMIT?: string;
}
export type SearchProvider = 'brave' | 'searchapi' | 'tavily' | 'jina';
export const SEARCH_PROVIDERS: SearchProvider[] = ['brave', 'tavily', 'searchapi', 'jina'];
export const WEB_KEYS = { brave: 'BRAVE_SEARCH_API_KEY', searchapi: 'SEARCHAPI_API_KEY', tavily: 'TAVILY_API_KEY', jina: 'JINA_API_KEY', firecrawl: 'FIRECRAWL_API_KEY' } as const;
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
/** Same observed-URL allowlist is applied by executeReads before this function.
 * Direct reads lead; Firecrawl is an optional extractor for blocked/JS pages. */
export async function readWebPage(raw: string, env: WebEnv): Promise<PageRead> {
  const direct = await readPublicPage(raw);
  if (direct.ok && (direct.text?.length ?? 0) >= 150) return direct;
  if (!env.FIRECRAWL_API_KEY?.trim() || !webEnabled(env, 'firecrawl')) return direct;
  const checkedAt = new Date().toISOString();
  const url = publicUrl(raw);
  if (!url) return direct;
  try {
    await assertPublicDestination(url);
    await reserveWebCall(env, 'firecrawl');
    const response = await fetch('https://api.firecrawl.dev/v2/scrape', {
      method: 'POST', headers: { Authorization: `Bearer ${env.FIRECRAWL_API_KEY.trim()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: url.href, formats: ['markdown', 'links'], onlyMainContent: true, timeout: 12000 }),
      redirect: 'manual', signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error(`Firecrawl HTTP ${response.status}`);
    const data = JSON.parse(await boundedText(response, 180000));
    const status = data.data?.metadata?.statusCode;
    if (data.success !== true || !((status >= 200 && status < 300) || status === 304) || typeof data.data?.markdown !== 'string') throw new Error('Firecrawl did not retrieve a successful page');
    return { url: url.href, checkedAt, ok: true, status, provider: 'firecrawl', text: data.data.markdown.slice(0, 16000), links: (Array.isArray(data.data.links) ? data.data.links : []).filter((link: unknown): link is string => typeof link === 'string' && Boolean(publicUrl(link))).slice(0, 30) };
  } catch {
    return { ...direct, ok: false, error: 'Direct read was insufficient and Firecrawl was unavailable or its allowance was reached.' };
  }
}
