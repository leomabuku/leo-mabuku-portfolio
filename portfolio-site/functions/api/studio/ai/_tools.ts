import { createHandoff, isSetupProvider, saveSnapshot, type Handoff } from './_workflow';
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
export interface ToolRead { type: string; target: string; text: string; page?: PageRead; handoff?: Handoff }
export async function executeReads(raw: unknown, commit: string | null, env: AiEnv, allowedUrls: Set<string> = new Set(), webAllowed = true, deadline = Infinity, workflow?: { owner: string; sessionId: string | null }): Promise<ToolRead[]> {
  if (!Array.isArray(raw)) return [];
  const results: ToolRead[] = [];
  for (const entry of raw.slice(0, 3)) {
    if (!entry || typeof entry !== 'object') continue;
    const requiredMs = ['read_page', 'browse_page'].includes(entry.type) ? 42000 : entry.type === 'search' ? 23000 : 17000;
    if (Date.now() + requiredMs > deadline) { results.push({ type: String(entry.type), target: '(time budget)', text: 'Read not started: response time budget is nearly used. Answer with existing evidence and disclose the gap.' }); continue; }
    if (!webAllowed && ['search', 'read_page', 'browse_page', 'request_setup'].includes(entry.type)) { results.push({ type: entry.type, target: '(web disabled)', text: 'Public web tools are off for this message. Do not claim a search or page read ran.' }); continue; }
    if (entry.type === 'request_setup' && isSetupProvider(entry.provider)) {
      try {
        if (!workflow?.sessionId) throw new Error('A saved conversation is required.');
        const handoff = await createHandoff(env, workflow.owner, workflow.sessionId, entry.provider);
        results.push({ type: entry.type, target: handoff.title, text: JSON.stringify(handoff), handoff });
      } catch { results.push({ type: entry.type, target: String(entry.provider), text: 'Handoff could not be saved. Check conversation storage. No external account action was performed.' }); }
    } else if (entry.type === 'read_repository' && Array.isArray(entry.paths)) {
      for (const path of entry.paths.slice(0, 3)) {
        if (typeof path !== 'string') continue;
        if (Date.now() + 17000 > deadline) break;
        results.push({ type: entry.type, target: path, text: await readRepositoryFile(path, commit, env) });
      }
    } else if (entry.type === 'search') {
      const query = safeSearchQuery(entry.query);
      if (query) {
        const outcome = await webSearch(query, env);
        for (const result of outcome.results) allowedUrls.add(result.url);
        results.push({ type: entry.type, target: query, text: searchContext(outcome) });
      } else results.push({ type: entry.type, target: '(refused)', text: 'Query refused: use a public topic without private details.' });
    } else if (['read_page', 'browse_page'].includes(entry.type) && typeof entry.url === 'string') {
      if (!allowedUrls.has(entry.url)) { results.push({ type: entry.type, target: '(unobserved URL refused)', text: 'Search first, or use an exact link supplied by the owner or observed in a previous tool result. Never invent a URL containing private information.' }); continue; }
      const page = await readWebPage(entry.url, env, entry.type === 'browse_page');
      for (const link of page.links ?? []) allowedUrls.add(link);
      if (page.ok && workflow?.sessionId && env.STUDIO_DB) {
        try { await saveSnapshot(env, workflow.owner, { sessionId: workflow.sessionId, url: page.url, text: page.text ?? '', links: page.links ?? [], provider: page.provider ?? 'direct', checkedAt: page.checkedAt }); } catch { /* Evidence remains usable even when snapshot storage fails. */ }
      }
      results.push({ type: entry.type, target: page.url, text: page.text ?? page.error ?? 'Unavailable', page });
    }
  }
  return results;
}
