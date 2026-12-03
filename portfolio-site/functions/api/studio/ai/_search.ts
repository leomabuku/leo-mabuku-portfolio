import { boundedText } from './_web';
import { providerSearch, webEnabled, type WebEnv } from './_web-providers';
/** Shared web search for every model. Structured APIs lead when explicitly
 * enabled; the bounded key-free HTML reader remains best-effort fallback. */

export interface SearchResult {
  title: string;
  url: string;
  snippet: string;
}

export interface SearchOutcome {
  ok: boolean;
  query: string;
  results: SearchResult[];
  error?: string;
  provider?: string;
}

const ENDPOINT = 'https://html.duckduckgo.com/html/';
const MAX_RESULTS = 6;
const TIMEOUT_MS = 8000;

/** One result anchor, then everything up to the next result. */
const RESULT_BLOCK = /<a\b[^>]*class="[^"]*\bresult__a\b[^"]*"[^>]*>([\s\S]*?)<\/a>([\s\S]*?)(?=<a\b[^>]*\bresult__a\b|<\/body>|$)/g;
const SNIPPET = /class="[^"]*\bresult__snippet\b[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div|span)>/;
const HREF = /href="([^"]+)"/;

/** Decodes the handful of entities the results page actually uses. */
function decode(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#x2F;/g, '/')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** DuckDuckGo wraps links as /l/?uddg=<encoded>; unwrap to the real target. */
function unwrap(href: string): string {
  const match = /[?&]uddg=([^&]+)/.exec(href);
  if (match) {
    try {
      return decodeURIComponent(match[1]);
    } catch {
      return href;
    }
  }
  return href.startsWith('//') ? `https:${href}` : href;
}

/** Parses a results page. Exported so the parsing is testable on its own. */
export function parseResults(html: string): SearchResult[] {
  const results: SearchResult[] = [];
  for (const match of html.matchAll(RESULT_BLOCK)) {
    const start = match.index ?? 0;
    const anchorOpen = html.lastIndexOf('<a', start);
    const url = unwrap(HREF.exec(html.slice(anchorOpen, start + match[0].length))?.[1] ?? '');
    const title = decode(match[1]);
    const snippet = SNIPPET.exec(match[2]);
    if (!url.startsWith('http') || !title) continue;
    if (results.some((result) => result.url === url)) continue;
    results.push({ url, title, snippet: snippet ? decode(snippet[1]) : '' });
    if (results.length >= MAX_RESULTS) break;
  }
  return results;
}

/** Runs a search. Returns at most six results, or the reason there were none. */
async function htmlSearch(query: string): Promise<SearchOutcome> {
  const cleaned = query.replace(/\s+/g, ' ').trim().slice(0, 300);
  if (!cleaned) return { ok: false, query: cleaned, results: [], error: 'empty query' };

  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);

  try {
    const res = await fetch(`${ENDPOINT}?q=${encodeURIComponent(cleaned)}`, {
      method: 'GET',
      redirect: 'error',
      headers: {
        // The page differs for unknown clients; a browser UA gets the plain HTML.
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
        'Accept-Language': 'en',
      },
      signal: abort.signal,
    });

    if (!res.ok) {
      return { ok: false, query: cleaned, results: [], error: `search returned ${res.status}` };
    }

    const results = parseResults(await boundedText(res));
    if (results.length === 0) {
      return { ok: false, query: cleaned, results: [], error: 'no results parsed' };
    }
    return { ok: true, query: cleaned, results };
  } catch (error) {
    const failure = error as Error;
    const message = failure?.name === 'AbortError' ? 'search timed out' : failure?.message;
    return { ok: false, query: cleaned, results: [], error: message || 'search failed' };
  } finally {
    clearTimeout(timer);
  }
}

export async function webSearch(query: string, env: WebEnv = {}): Promise<SearchOutcome> {
  const cleaned = query.replace(/\s+/g, ' ').trim().slice(0, 240);
  // Defense in depth for callers outside the tool loop too.
  if (!cleaned || /@|bearer\s|sk-[\w-]+|api[_ -]?key|password|secret|token\s*[:=]|memory|conversation|transcript/i.test(cleaned)) return { ok: false, query: '(refused)', results: [], error: 'Use a standalone public topic, never credentials or private context.' };
  for (const provider of ['brave', 'searchapi'] as const) {
    if (!webEnabled(env, provider)) continue;
    try { const results = await providerSearch(provider, cleaned, env); if (results.length) return { ok: true, query: cleaned, results, provider }; }
    catch { /* No raw provider errors, credentials or request URLs in the model prompt. */ }
  }
  const result = await htmlSearch(cleaned);
  return { ...result, provider: 'duckduckgo-html' };
}

/** The system-prompt block for a search outcome. Always says what happened. */
export function searchContext(outcome: SearchOutcome): string {
  if (!outcome.ok) {
    return `\n\n## Web search\nA search for "${outcome.query}" did not return usable results (${outcome.error}). Answer from what you already know and say plainly that the search did not run, so Leo can retry or search himself.`;
  }
  const lines = outcome.results.map(
    (result, index) => `${index + 1}. ${result.title}\n   ${result.url}\n   ${result.snippet || '(no summary)'}`
  );
  return `\n\n## Web search results (provider: ${outcome.provider ?? 'unspecified'}) for "${outcome.query}"\n${lines.join(
    '\n'
  )}\n\nUse these when they are relevant, and name the source you used. Do not invent details beyond what the results say.`;
}
