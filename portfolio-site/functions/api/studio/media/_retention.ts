import type { StudioEnv } from '../_lib/session';
import { REPO } from '../_lib/github';
import { getState, putState, purgeExpiredChats } from '../ai/_memory';
const DAY = 86400000;
export const UNUSED_DAYS = 60;
export interface Observation { uploadedAt: string; unusedSince: string | null; checkedAt: string }
/** Missed/incomplete scans break proof of continuous non-use, so restart the
 * clock after a gap. Upload age alone is never permission to delete. */
export function observe(previous: Observation | null, uploadedAt: string, used: boolean, now: Date): Observation {
  const continuous = previous?.uploadedAt === uploadedAt && now.getTime() - Date.parse(previous.checkedAt) <= 36 * 3600000;
  return { uploadedAt, checkedAt: now.toISOString(), unusedSince: used ? null : continuous && previous?.unusedSince ? previous.unusedSince : now.toISOString() };
}
export function eligible(observation: Observation, now: Date): boolean {
  return Boolean(observation.unusedSince && now.getTime() - Date.parse(observation.unusedSince) >= UNUSED_DAYS * DAY);
}
interface TreeEntry { path: string; sha: string; type: string; size?: number }
interface RetentionEnv extends StudioEnv { MEDIA_CLEANUP_ENABLED?: string; PUBLIC_SITE_ORIGIN?: string }
const TEXT = /\.(?:[cm]?[jt]sx?|astro|json|css|scss|html?|mdx?|sql|ya?ml|xml|txt|svg|kt|kts|toml|properties|webmanifest|sh)$/i;
async function github<T>(path: string, env: StudioEnv): Promise<T> {
  if (!env.GITHUB_TOKEN) throw new Error('A GitHub token is required for complete reference checks.');
  const response = await fetch(`https://api.github.com/repos/${REPO}/${path}`, { headers: { Authorization: `Bearer ${env.GITHUB_TOKEN}`, Accept: 'application/vnd.github+json', 'User-Agent': 'Leo-Studio-Maintenance' }, signal: AbortSignal.timeout(10000), cache: 'no-store' });
  if (!response.ok) throw new Error(`Reference scan failed: GitHub HTTP ${response.status}.`);
  return response.json() as Promise<T>;
}
/** Check the actual deployed commit. During a rollout or when metadata is
 * absent, cleanup refuses to guess which source is live. */
async function assertPublished(head: string): Promise<void> {
  const response = await fetch('https://leomabuku.me/', { cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error('Published site unavailable; media cleanup skipped.');
  const html = await response.text();
  if (!html.includes(`name="studio-source-commit" content="${head}"`)) throw new Error('Published commit does not match master; media cleanup skipped.');
}
export function referenceText(value: string): string {
  return value.replace(/\\u([0-9a-f]{4})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16))).replace(/\\x([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16))).replace(/%([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16))).replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}
async function databaseReferences(env: RetentionEnv): Promise<string[]> {
  const state = await env.STUDIO_DB!.prepare("SELECT value FROM studio_state WHERE key NOT LIKE 'media-retention:%' AND key NOT LIKE 'studio-maintenance:%' ORDER BY key").all<{ value: string }>();
  const revisions = await env.STUDIO_DB!.prepare('SELECT content, new_content FROM content_revisions ORDER BY id').all<{ content: string | null; new_content: string | null }>();
  return [...state.results.map(r => r.value), ...revisions.results.flatMap(r => [r.content ?? '', r.new_content ?? ''])];
}
export async function runRetention(env: RetentionEnv, now = new Date()): Promise<{ deleted: string[]; protected: number; observed: number; dryRun: boolean; candidates: string[] }> {
  await purgeExpiredChats(env, now);
  if (!env.STUDIO_DB || !env.STUDIO_MEDIA) throw new Error('D1 and R2 bindings are required.');
  const head = (await github<{ sha: string }>('commits/master', env)).sha;
  await assertPublished(head);
  const prs = await github<Array<{ head: { sha: string } }>>('pulls?state=open&per_page=100', env);
  if (prs.length > 5) throw new Error('More than five open PRs: cleanup needs a larger complete scan; nothing deleted.');
  const blobs = new Map<string, string>();
  for (const ref of [head, ...prs.map(p => p.head.sha)]) {
    const tree = await github<{ tree: TreeEntry[]; truncated?: boolean }>(`git/trees/${ref}?recursive=1`, env);
    if (tree.truncated || !Array.isArray(tree.tree)) throw new Error('Incomplete repository tree; nothing deleted.');
    for (const file of tree.tree) {
      if (file.type !== 'blob' || (!TEXT.test(file.path) && file.path.includes('.'))) continue;
      if ((file.size ?? 0) > 2 * 1024 * 1024) throw new Error('A source file is too large to scan safely; nothing deleted.');
      blobs.set(file.sha, file.path);
    }
  }
  if (blobs.size > 750) throw new Error('Source scan exceeds the safety budget; nothing deleted.');
  const texts: string[] = [];
  // Sequential bounded reads fit a scheduled paid Worker subrequest allowance.
  // Never use this work on the interactive chat path.
  for (const [sha] of blobs) {
    const blob = await github<{ content?: string; encoding?: string }>(`git/blobs/${sha}`, env);
    if (blob.encoding !== 'base64' || typeof blob.content !== 'string') throw new Error('Unreadable source blob; nothing deleted.');
    texts.push(new TextDecoder().decode(Uint8Array.from(atob(blob.content.replace(/\s/g, '')), c => c.charCodeAt(0))));
  }
  // Protect references in surviving chats, preferences, active goals and editor
  // state, including recently saved values waiting for a Pages build.
  const databaseSnapshot = await databaseReferences(env);
  texts.push(...databaseSnapshot);
  const references = texts.map(referenceText);
  let cursor: string | undefined;
  const objects: Array<{ key: string; uploaded?: Date | string }> = [];
  do {
    const list = await env.STUDIO_MEDIA.list({ limit: 1000, cursor });
    objects.push(...list.objects);
    if (list.truncated && !list.cursor) throw new Error('Incomplete R2 listing; nothing deleted.');
    cursor = list.truncated ? list.cursor : undefined;
    if (objects.length > 5000) throw new Error('R2 listing exceeds the safety budget; nothing deleted.');
  } while (cursor);
  const candidates: string[] = []; let protectedCount = 0; let observed = 0;
  for (const object of objects) {
    // Only original upload/image objects, never arbitrary bucket keys or Git files.
    if (!/^[a-zA-Z0-9._-]+\.(?:png|jpe?g|webp|avif)$/i.test(object.key) || !object.uploaded) continue;
    const uploadedAt = new Date(object.uploaded).toISOString();
    const key = `media-retention:v1:${object.key}`;
    const previous = await getState<Observation>(env, key);
    // A bare basename match is deliberately conservative: full URLs, encoded
    // prose/HTML, styles, app source and revision references all protect it.
    const used = references.some(text => text.includes(object.key));
    if (used) protectedCount++;
    const observation = observe(previous, uploadedAt, used, now);
    await putState(env, key, observation); observed++;
    if (!used && eligible(observation, now)) candidates.push(object.key);
  }
  // Abort if content moved while it was being scanned.
  if ((await github<{ sha: string }>('commits/master', env)).sha !== head) throw new Error('Master changed during the scan; nothing deleted.');
  const currentPrs = await github<Array<{ head: { sha: string } }>>('pulls?state=open&per_page=100', env);
  if (JSON.stringify(currentPrs.map(p => p.head.sha).sort()) !== JSON.stringify(prs.map(p => p.head.sha).sort())) throw new Error('Open PRs changed during the scan; nothing deleted.');
  await assertPublished(head);
  const dryRun = env.MEDIA_CLEANUP_ENABLED !== 'true';
  if (!dryRun && candidates.length) {
    if (JSON.stringify(await databaseReferences(env)) !== JSON.stringify(databaseSnapshot)) throw new Error('Studio content changed during the scan; nothing deleted.');
    // Keys generated by Studio are immutable UUID names. Still re-list to detect
    // out-of-band object replacement before performing irreversible deletes.
    const latest: typeof objects = []; let next: string | undefined;
    do { const page = await env.STUDIO_MEDIA.list({ limit: 1000, cursor: next }); latest.push(...page.objects); if (page.truncated && !page.cursor) throw new Error('Incomplete final R2 scan'); next = page.truncated ? page.cursor : undefined; if (latest.length > 5000) throw new Error('Final R2 scan exceeds budget'); } while (next);
    for (const key of candidates) {
      const original = objects.find(o => o.key === key); const current = latest.find(o => o.key === key);
      if (!current?.uploaded || new Date(current.uploaded).toISOString() !== new Date(original!.uploaded!).toISOString()) throw new Error('An upload changed during the scan; nothing deleted.');
    }
    for (const key of candidates) await env.STUDIO_MEDIA.delete(key);
  }
  return { deleted: dryRun ? [] : candidates, protected: protectedCount, observed, dryRun, candidates };
}
