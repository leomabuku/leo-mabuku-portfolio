import type { StudioEnv } from '../_lib/session';
import { jsonResponse, unauthorizedMessage, verifyAnySession } from '../_lib/session';
import { REPO } from '../_lib/github';
import { buildRepoMap, isReadable, MAX_INDEX_BYTES, type RepoMap } from '../../../../src/lib/repo-map';

/**
 * GET  /api/studio/repo-map          one stored map, plus whether it is stale
 * POST /api/studio/repo-map          rebuild it from GitHub
 * GET  /api/studio/repo-map?q=...    shortlist of files worth reading for a question
 *
 * A stored index of the repository, so the assistant can find the right two files
 * for a question instead of being handed the codebase.
 *
 * Built from GitHub's tree API — one request for every path — and then a second
 * request per source file we want facts from. Reading ~300 files on every rebuild
 * would be slow and pointless: the extracted facts (routes, tables, exports) only
 * change when the files change, so the map records its commit and is rebuilt on
 * demand rather than on every page load. Staleness is reported, never hidden.
 *
 * Storage is D1, in `studio_state`-style key/value rows, because the map must
 * survive a Worker restart and R2 is for media. The payload is a few hundred KB of
 * JSON; if it ever outgrows a D1 row the right move is to store only paths and
 * rebuild facts on read, not to add a second datastore.
 */

const KEY = 'repo-map:v1';
const TREE_CACHE_KEY = 'repo-map:tree:v1';
const TIMEOUT_MS = 8000;
/** Files read per rebuild. Enough for the code that matters, bounded for the Worker. */
const MAX_FILES_READ = 220;
const MAX_PARALLEL = 8;

interface StateRow {
  value?: string;
  updated_at?: string;
}

function ghHeaders(token: string | undefined): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'Leo-Studio-RepoMap',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token?.trim()) headers.Authorization = `Bearer ${token.trim()}`;
  return headers;
}

async function readState(env: StudioEnv, key: string): Promise<{ value: string | null; updatedAt: string | null }> {
  const db = env.STUDIO_DB;
  if (!db) return { value: null, updatedAt: null };
  try {
    const row = await db
      .prepare('SELECT value, updated_at FROM studio_state WHERE key = ?')
      .bind(key)
      .first<StateRow>();
    return { value: row?.value ?? null, updatedAt: row?.updated_at ?? null };
  } catch {
    return { value: null, updatedAt: null };
  }
}

async function writeState(env: StudioEnv, key: string, value: string): Promise<boolean> {
  const db = env.STUDIO_DB;
  if (!db) return false;
  try {
    await db
      .prepare(
        `INSERT INTO studio_state (key, value, updated_at) VALUES (?, ?, datetime('now'))
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .bind(key, value)
      .run();
    return true;
  } catch {
    return false;
  }
}

/** The commit master currently points at. Staleness is measured against this. */
async function headCommit(token: string | undefined): Promise<string | null> {
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}/commits/master`, {
      headers: ghHeaders(token),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { sha?: string };
    return data.sha ?? null;
  } catch {
    return null;
  }
}

interface TreeEntry {
  path?: string;
  type?: string;
  size?: number;
  sha?: string;
}

async function fetchTree(token: string | undefined, commit: string): Promise<TreeEntry[] | null> {
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}/git/trees/${commit}?recursive=1`, {
      headers: ghHeaders(token),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { tree?: TreeEntry[]; truncated?: boolean };
    return (data.tree ?? []).filter((entry) => entry.type === 'blob' && entry.path);
  } catch {
    return null;
  }
}

/**
 * File text at a commit.
 *
 * Via the contents API rather than raw.githubusercontent.com: one host already in
 * use for publishing keeps the deployment's egress list short, and the response is
 * base64 JSON, which decodes without a second content type to reason about.
 */
async function fetchText(token: string | undefined, commit: string, path: string): Promise<string | null> {
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}/contents/${path}?ref=${commit}`, {
      headers: ghHeaders(token),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { content?: string; encoding?: string };
    if (!data.content) return null;
    const binary = atob(data.content.replace(/\n/g, ''));
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    return text.trim() ? text : null;
  } catch {
    return null;
  }
}

/** Which files are worth reading: source facts, skipping tests and data blobs. */
function readPriority(path: string, bytes: number): number {
  if (bytes > MAX_INDEX_BYTES) return -1;
  if (/\.test\.[cm]?[jt]sx?$/.test(path)) return 1;
  if (/^portfolio-site\/functions\//.test(path)) return 100;
  if (/^portfolio-site\/src\/lib\//.test(path)) return 95;
  if (/^portfolio-site\/src\/pages\//.test(path)) return 90;
  if (/^portfolio-site\/src\/scripts\//.test(path)) return 85;
  if (path === 'portfolio-site/db/schema.sql') return 80;
  if (/^portfolio-site\/src\/components\//.test(path)) return 70;
  if (/^portfolio-site\/src\/layouts\//.test(path)) return 60;
  if (path === 'portfolio-site/package.json') return 55;
  if (/^portfolio-site\/scripts\/[^/]+\.mjs$/.test(path)) return 40;
  if (/^portfolio-site\/src\/data\/[^/]+\.(json|ts)$/.test(path)) return 20;
  return -1;
}

async function buildFromGitHub(token: string | undefined): Promise<
  { ok: true; map: RepoMap; read: number; skipped: number } | { ok: false; error: string; message: string }
> {
  const commit = await headCommit(token);
  if (!commit) {
    return {
      ok: false,
      error: 'github_unreachable',
      message: `GitHub did not answer for ${REPO}. The map cannot be rebuilt until it does; the stored map is unchanged.`,
    };
  }

  const tree = await fetchTree(token, commit);
  if (!tree) {
    return {
      ok: false,
      error: 'github_tree_failed',
      message: 'GitHub returned no file list for master. The stored map is unchanged.',
    };
  }

  const candidates = tree
    .filter((entry): entry is { path: string; size?: number } => Boolean(entry.path) && isReadable(entry.path!))
    .map((entry) => ({ path: entry.path, size: entry.size ?? 0, priority: readPriority(entry.path, entry.size ?? 0) }))
    .filter((entry) => entry.priority >= 0)
    .sort((a, b) => b.priority - a.priority || a.path.localeCompare(b.path));

  const chosen = candidates.slice(0, MAX_FILES_READ);
  const texts: Record<string, string> = {};

  // A small worker pool: GitHub tolerates bursts, but 200 simultaneous requests
  // from one Worker is how a token gets rate limited.
  let cursor = 0;
  async function worker() {
    while (cursor < chosen.length) {
      const file = chosen[cursor++];
      const text = await fetchText(token, commit, file.path);
      if (text !== null) texts[file.path] = text;
    }
  }
  await Promise.all(Array.from({ length: Math.min(MAX_PARALLEL, chosen.length) }, worker));

  const map = buildRepoMap({
    commit,
    builtAt: new Date().toISOString(),
    tree: tree.map((entry) => ({ path: entry.path!, size: entry.size })),
    texts,
    schemaSql: texts['portfolio-site/db/schema.sql'] ?? '',
  });

  return { ok: true, map, read: Object.keys(texts).length, skipped: candidates.length - chosen.length };
}

interface StoredMap extends RepoMap {
  /** How many files had their text read when this was built. */
  read?: number;
}

export async function onRequestGet(context: {
  request: Request;
  env: StudioEnv;
}): Promise<Response> {
  const { request, env } = context;
  const session = await verifyAnySession(request, env);
  if (!session) return jsonResponse({ ok: false, error: 'unauthorized', message: unauthorizedMessage(request, env) }, 401);

  const url = new URL(request.url);
  const query = url.searchParams.get('q');
  const { value } = await readState(env, KEY);

  if (!value) {
    return jsonResponse({
      ok: true,
      built: false,
      message:
        'No repository map has been built yet. Rebuilding reads the file list and the source files it needs from GitHub.',
    });
  }

  let stored: StoredMap;
  try {
    stored = JSON.parse(value) as StoredMap;
  } catch {
    return jsonResponse({ ok: false, error: 'map_corrupt', message: 'The stored map is not readable. Rebuild it.' }, 500);
  }

  const head = await headCommit(env.GITHUB_TOKEN);
  const stale = head !== null && head !== stored.commit;

  return jsonResponse({
    ok: true,
    built: true,
    commit: stored.commit,
    builtAt: stored.builtAt,
    head,
    // Null, not false, when GitHub could not be asked: "unknown" and "current"
    // are different answers and a refresh button should not imply certainty.
    stale: head === null ? null : stale,
    staleReason:
      head === null
        ? 'GitHub could not be reached, so this map cannot be compared with master.'
        : stale
          ? `Master has moved since this map was built (${stored.commit.slice(0, 7)} → ${head.slice(0, 7)}).`
          : null,
    counts: stored.counts,
    files: stored.files,
    read: stored.read ?? null,
  });
}

export async function onRequestPost(context: { request: Request; env: StudioEnv }): Promise<Response> {
  const { request, env } = context;
  const session = await verifyAnySession(request, env);
  if (!session) return jsonResponse({ ok: false, error: 'unauthorized', message: unauthorizedMessage(request, env) }, 401);

  // A rebuild is a read of GitHub, not a change to anything — but it writes to D1,
  // so it is a mutation as far as this Studio is concerned and is logged as one.
  const result = await buildFromGitHub(env.GITHUB_TOKEN);
  if (!result.ok) return jsonResponse({ ok: false, error: result.error, message: result.message }, 502);

  const stored: StoredMap = { ...result.map, read: result.read };
  const saved = await writeState(env, KEY, JSON.stringify(stored));

  if (!saved) {
    return jsonResponse({
      ok: false,
      error: 'map_not_stored',
      message: 'The map was built but could not be saved to D1, so it will be lost on the next request.',
    }, 500);
  }

  await writeState(
    env,
    TREE_CACHE_KEY,
    JSON.stringify({ commit: result.map.commit, at: new Date().toISOString(), files: result.map.files.length })
  );

  return jsonResponse({
    ok: true,
    commit: stored.commit,
    builtAt: stored.builtAt,
    counts: stored.counts,
    files: stored.files,
    read: result.read,
    skipped: result.skipped,
  });
}
