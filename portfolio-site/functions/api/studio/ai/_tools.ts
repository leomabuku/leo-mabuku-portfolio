import { readWebPage } from './_web-providers';
import type { AiEnv } from './_lib';
import { REPO } from '../_lib/github';
import { boundedText, type PageRead } from './_web';
import { searchContext, webSearch } from './_search';
export function readableRepoPath(path: string): boolean {
  return /^portfolio-site\/(?:src|functions|scripts|db)\/[a-zA-Z0-9_@/.[\]-]+\.(?:ts|tsx|js|mjs|astro|json|css|sql|md)$/.test(path) &&
    !path.includes('..') && !/(?:^|\/)(?:\.env|secrets?|credentials|tokens?|node_modules|dist)(?:[./]|$)/i.test(path);
}
export async function readRepositoryFile(path: string, commit: string | null, env: AiEnv): Promise<string> {
  if (!readableRepoPath(path) || !commit || !/^[a-f0-9]{7,40}$/i.test(commit)) return 'Refused: a safe source path and known commit are required.';
  try {
    const response = await fetch(`https://api.github.com/repos/${REPO}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${commit}`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Leo-Studio-Reader', ...(env.GITHUB_TOKEN ? { Authorization: `Bearer ${env.GITHUB_TOKEN}` } : {}) }, signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) return `Read failed: HTTP ${response.status}`;
    const data = JSON.parse(await boundedText(response, 150000)) as { content?: string; size?: number };
    if (!data.content || (data.size ?? 0) > 80000) return 'File missing or too large for this read.';
    return new TextDecoder().decode(Uint8Array.from(atob(data.content.replace(/\s/g, '')), c => c.charCodeAt(0))).slice(0, 24000);
  } catch { return 'Repository read failed.'; }
}
/** Search queries must be short standalone public topics, never private context. */
export function safeSearchQuery(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const query = raw.replace(/\s+/g, ' ').trim();
  if (!query || query.length > 240 || /@|bearer\s|sk-[\w-]+|api[_ -]?key|password|secret|token\s*[:=]|memory|conversation|transcript/i.test(query)) return null;
  return query;
}
export interface ToolRead { type: string; target: string; text: string; page?: PageRead }
export async function executeReads(raw: unknown, commit: string | null, env: AiEnv, allowedUrls: Set<string> = new Set()): Promise<ToolRead[]> {
  if (!Array.isArray(raw)) return [];
  const results: ToolRead[] = [];
  for (const entry of raw.slice(0, 3)) {
    if (!entry || typeof entry !== 'object') continue;
    if (entry.type === 'read_repository' && Array.isArray(entry.paths)) {
      for (const path of entry.paths.slice(0, 3)) {
        if (typeof path !== 'string') continue;
        results.push({ type: entry.type, target: path, text: await readRepositoryFile(path, commit, env) });
      }
    } else if (entry.type === 'search') {
      const query = safeSearchQuery(entry.query);
      if (query) {
        const outcome = await webSearch(query, env);
        for (const result of outcome.results) allowedUrls.add(result.url);
        results.push({ type: entry.type, target: query, text: searchContext(outcome) });
      } else results.push({ type: entry.type, target: '(refused)', text: 'Query refused: use a public topic without private details.' });
    } else if (entry.type === 'read_page' && typeof entry.url === 'string') {
      if (!allowedUrls.has(entry.url)) { results.push({ type: entry.type, target: '(unobserved URL refused)', text: 'Search first, or use an exact link supplied by the owner or observed in a previous tool result. Never invent a URL containing private information.' }); continue; }
      const page = await readWebPage(entry.url, env);
      for (const link of page.links ?? []) allowedUrls.add(link);
      results.push({ type: entry.type, target: page.url, text: page.text ?? page.error ?? 'Unavailable', page });
    }
  }
  return results;
}
