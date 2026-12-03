import type { StudioEnv } from '../_lib/session';
import { REPO } from '../_lib/github';
import { buildRepoMap, type RepoMap } from '../../../../src/lib/repo-map';
import { putState } from './_memory';
import { readPublicPage } from './_web';

/** Every turn checks master. A stale/missing map is replaced by a lightweight
 * tree map automatically, not a 220-file rebuild on the critical request path. */
export async function currentMap(env: StudioEnv, cached: RepoMap | null, fetchImpl: typeof fetch = fetch): Promise<{ map: RepoMap | null; problem?: string }> {
  const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'Leo-Studio-Live', ...(env.GITHUB_TOKEN ? { Authorization: `Bearer ${env.GITHUB_TOKEN}` } : {}) };
  try {
    const head = await fetchImpl(`https://api.github.com/repos/${REPO}/commits/master`, { headers, signal: AbortSignal.timeout(6000), cache: 'no-store' });
    if (!head.ok) throw new Error(`GitHub head HTTP ${head.status}`);
    const { sha } = await head.json() as { sha?: string };
    if (!sha || !/^[0-9a-f]{7,40}$/i.test(sha)) throw new Error('GitHub returned no commit');
    if (cached?.commit === sha) return { map: cached };
    const treeRes = await fetchImpl(`https://api.github.com/repos/${REPO}/git/trees/${sha}?recursive=1`, { headers, signal: AbortSignal.timeout(6000) });
    if (!treeRes.ok) throw new Error('GitHub tree unavailable');
    const tree = await treeRes.json() as { tree?: Array<{ type: string; path: string; size?: number }>; truncated?: boolean };
    if (!tree.tree || tree.truncated) throw new Error('GitHub tree incomplete');
    const map = buildRepoMap({ commit: sha, builtAt: new Date().toISOString(), tree: tree.tree.filter(e => e.type === 'blob'), texts: {}, schemaSql: '' });
    if (env.STUDIO_DB) { try { await putState(env, 'repo-map:v1', map); } catch { /* request still has a fresh tree */ } }
    return { map };
  } catch (error) { return { map: cached, problem: `${(error as Error).message}. ${cached ? 'Using the labelled older map, not claiming it is current.' : 'No repository map is available.'}` }; }
}
export function livePortfolio(question: string, fetchImpl: typeof fetch = fetch) {
  const routes = question.match(/\/(?:work|notes)\/[a-z0-9-]+\//g) ?? [];
  return Promise.all(['/', ...new Set(routes)].slice(0, 2).map(route => readPublicPage(`https://leomabuku.me${route}`, fetchImpl, true)));
}
