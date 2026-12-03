import type { StudioEnv } from '../_lib/session';

/**
 * Content history: capturing, reading and restoring the previous state of a
 * published file.
 *
 * Why a separate table rather than the audit log: the audit log answers "who did
 * what and when", which is useful for accountability and useless for rollback.
 * Rolling back needs the old bytes. Keeping them here means any publish can be
 * reversed exactly, and it costs one row per publish of a small JSON file.
 *
 * Nothing here throws. A missing D1 binding, a failed insert or a table that has
 * not been created yet must never break a publish: losing the history is bad,
 * losing the publish is worse.
 */

export interface RevisionRow {
  id: string;
  path: string;
  content: string | null;
  new_content: string | null;
  summary: string | null;
  commit_sha: string | null;
  source: string;
  actor: string;
  created_at: string;
}

export interface FieldChange {
  /** Dotted path for nested values, e.g. `projects.2.name`. */
  field: string;
  before: string | null;
  after: string | null;
}

export interface DiffResult {
  /** Human summary lines, ready to display. */
  changes: FieldChange[];
  added: number;
  removed: number;
  changed: number;
  /** True when the two sides are byte-identical. */
  identical: boolean;
}

const MAX_SUMMARY_FIELDS = 12;

/** Trims long values so a diff line stays readable in a phone-width card. */
function short(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return text.length > 240 ? `${text.slice(0, 240)}…` : text;
}

function walk(before: unknown, after: unknown, prefix: string, out: FieldChange[]): void {
  const beforeIsArray = Array.isArray(before);
  const afterIsArray = Array.isArray(after);

  if (beforeIsArray || afterIsArray) {
    const a = beforeIsArray ? (before as unknown[]) : [];
    const b = afterIsArray ? (after as unknown[]) : [];
    const length = Math.max(a.length, b.length);
    for (let i = 0; i < length; i += 1) {
      walk(a[i], b[i], `${prefix}[${i}]`, out);
    }
    return;
  }

  const beforeIsObject = before && typeof before === 'object';
  const afterIsObject = after && typeof after === 'object';

  if (beforeIsObject || afterIsObject) {
    const a = (beforeIsObject ? before : {}) as Record<string, unknown>;
    const b = (afterIsObject ? after : {}) as Record<string, unknown>;
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
    for (const key of keys) {
      walk(a[key], b[key], prefix ? `${prefix}.${key}` : key, out);
    }
    return;
  }

  if (JSON.stringify(before) === JSON.stringify(after)) return;
  out.push({
    field: prefix || '(file)',
    before: short(before),
    after: short(after),
  });
}

/**
 * Field-level diff of two JSON documents.
 *
 * Field-level rather than line-based on purpose: these files are pretty-printed
 * JSON, so a line diff of a reordered array is mostly noise, and a phone cannot
 * usefully show a 300-line unified diff. "headline changed from X to Y" is the
 * information actually needed before approving a publish.
 */
export function diffContent(before: string | null, after: string | null): DiffResult {
  if (before === null && after === null) {
    return { changes: [], added: 0, removed: 0, changed: 0, identical: true };
  }
  if (before === null) {
    return { changes: [], added: 1, removed: 0, changed: 0, identical: false };
  }
  if (after === null) {
    return { changes: [], added: 0, removed: 1, changed: 0, identical: false };
  }
  if (before === after) {
    return { changes: [], added: 0, removed: 0, changed: 0, identical: true };
  }

  let a: unknown;
  let b: unknown;
  try {
    a = JSON.parse(before);
    b = JSON.parse(after);
  } catch {
    // Not JSON (the assistant can propose anything). Fall back to byte counts.
    return {
      changes: [{ field: '(raw text)', before: short(before), after: short(after) }],
      added: 0,
      removed: 0,
      changed: 1,
      identical: false,
    };
  }

  const changes: FieldChange[] = [];
  walk(a, b, '', changes);

  let added = 0;
  let removed = 0;
  let changed = 0;
  for (const change of changes) {
    if (change.before === null) added += 1;
    else if (change.after === null) removed += 1;
    else changed += 1;
  }

  return { changes, added, removed, changed, identical: false };
}

/** One line for the history list, e.g. "headline, portrait changed". */
export function summarise(diff: DiffResult): string {
  if (diff.identical) return 'No change';
  const fields = diff.changes.map((change) => change.field.replace(/\[\d+\]/g, '[]'));
  const unique = [...new Set(fields)];
  const shown = unique.slice(0, 4).join(', ');
  const more = unique.length > 4 ? ` and ${unique.length - 4} more` : '';
  const parts: string[] = [];
  if (diff.added) parts.push(`${diff.added} added`);
  if (diff.removed) parts.push(`${diff.removed} removed`);
  if (diff.changed) parts.push(`${diff.changed} changed`);
  return `${shown || 'content'}${more} (${parts.join(', ') || 'no field detail'})`;
}

/* -------------------------------------------------------------------------- */
/* D1 access                                                                   */
/* -------------------------------------------------------------------------- */

type Db = StudioEnv['STUDIO_DB'];

/**
 * Records the state a file is about to be published over.
 *
 * Called with the content read immediately before the write, so the row is the
 * exact previous version. The write to GitHub happens after this, which means a
 * captured revision is never a guess.
 */
export async function recordRevision(
  env: StudioEnv,
  input: {
    path: string;
    before: string | null;
    after: string;
    source: 'editor' | 'assistant' | 'restore';
    actor: string;
    commitSha?: string | null;
  }
): Promise<string | null> {
  const db = env.STUDIO_DB;
  if (!db) return null;

  const diff = diffContent(input.before, input.after);
  if (diff.identical) return null;

  const id = crypto.randomUUID();
  try {
    await db
      .prepare(
        'INSERT INTO content_revisions (id, path, content, new_content, summary, commit_sha, source, actor) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .bind(
        id,
        input.path,
        input.before,
        input.after,
        summarise(diff).slice(0, 500),
        input.commitSha ?? null,
        input.source,
        input.actor
      )
      .run();
    return id;
  } catch {
    // A missing table or a D1 hiccup must not fail the publish it is recording.
    return null;
  }
}

/** Attaches the commit sha once GitHub has accepted the write. */
export async function stampRevisionCommit(env: StudioEnv, revisionId: string | null, sha: string | null): Promise<void> {
  if (!revisionId || !sha || !env.STUDIO_DB) return;
  try {
    await env.STUDIO_DB.prepare('UPDATE content_revisions SET commit_sha = ? WHERE id = ?').bind(sha, revisionId).run();
  } catch {
    /* history is best effort */
  }
}

/** Newest-first revisions for one file. */
export async function listRevisions(env: StudioEnv, path: string, limit = 30): Promise<RevisionRow[]> {
  const db = env.STUDIO_DB;
  if (!db) return [];
  try {
    const { results } = await db
      .prepare('SELECT * FROM content_revisions WHERE path = ? ORDER BY created_at DESC LIMIT ?')
      .bind(path, limit)
      .all<RevisionRow>();
    return results ?? [];
  } catch {
    return [];
  }
}

export async function getRevision(env: StudioEnv, id: string): Promise<RevisionRow | null> {
  const db = env.STUDIO_DB;
  if (!db) return null;
  try {
    return await db.prepare('SELECT * FROM content_revisions WHERE id = ?').bind(id).first<RevisionRow>();
  } catch {
    return null;
  }
}

/** Every revision across all files, for the activity feed. */
export async function listRecentRevisions(env: StudioEnv, limit = 40): Promise<RevisionRow[]> {
  const db = env.STUDIO_DB;
  if (!db) return [];
  try {
    const { results } = await db
      .prepare('SELECT id, path, content, new_content, summary, commit_sha, source, actor, created_at FROM content_revisions ORDER BY created_at DESC LIMIT ?')
      .bind(limit)
      .all<RevisionRow>();
    return results ?? [];
  } catch {
    return [];
  }
}

/* -------------------------------------------------------------------------- */
/* Releases                                                                    */
/* -------------------------------------------------------------------------- */

export interface ReleaseRow {
  id: string;
  paths: string;
  file_count: number;
  title: string | null;
  commit_sha: string | null;
  branch: string | null;
  pr_url: string | null;
  pr_number: number | null;
  source: string;
  actor: string;
  status: string;
  status_detail: string | null;
  created_at: string;
  updated_at: string;
}

export async function createRelease(
  env: StudioEnv,
  input: {
    paths: string[];
    title?: string | null;
    source: 'editor' | 'assistant' | 'restore';
    actor: string;
    status?: string;
  }
): Promise<string | null> {
  const db = env.STUDIO_DB;
  if (!db) return null;
  const id = crypto.randomUUID();
  try {
    await db
      .prepare(
        'INSERT INTO content_releases (id, paths, file_count, title, source, actor, status) VALUES (?, ?, ?, ?, ?, ?, ?)'
      )
      .bind(
        id,
        JSON.stringify(input.paths),
        input.paths.length,
        input.title ?? null,
        input.source,
        input.actor,
        input.status ?? 'pending'
      )
      .run();
    return id;
  } catch {
    return null;
  }
}

export async function updateRelease(
  env: StudioEnv,
  id: string | null,
  patch: {
    commitSha?: string | null;
    branch?: string | null;
    prUrl?: string | null;
    prNumber?: number | null;
    status?: string;
    statusDetail?: string | null;
  }
): Promise<void> {
  if (!id || !env.STUDIO_DB) return;
  const sets: string[] = [];
  const values: unknown[] = [];
  if (patch.commitSha !== undefined) {
    sets.push('commit_sha = ?');
    values.push(patch.commitSha);
  }
  if (patch.branch !== undefined) {
    sets.push('branch = ?');
    values.push(patch.branch);
  }
  if (patch.prUrl !== undefined) {
    sets.push('pr_url = ?');
    values.push(patch.prUrl);
  }
  if (patch.prNumber !== undefined) {
    sets.push('pr_number = ?');
    values.push(patch.prNumber);
  }
  if (patch.status !== undefined) {
    sets.push('status = ?');
    values.push(patch.status);
  }
  if (patch.statusDetail !== undefined) {
    sets.push('status_detail = ?');
    values.push(patch.statusDetail);
  }
  if (sets.length === 0) return;
  sets.push("updated_at = datetime('now')");
  values.push(id);
  try {
    await env.STUDIO_DB.prepare(`UPDATE content_releases SET ${sets.join(', ')} WHERE id = ?`)
      .bind(...values)
      .run();
  } catch {
    /* best effort */
  }
}

export async function listReleases(env: StudioEnv, limit = 25): Promise<ReleaseRow[]> {
  const db = env.STUDIO_DB;
  if (!db) return [];
  try {
    const { results } = await db
      .prepare('SELECT * FROM content_releases ORDER BY created_at DESC LIMIT ?')
      .bind(limit)
      .all<ReleaseRow>();
    return results ?? [];
  } catch {
    return [];
  }
}

export async function getRelease(env: StudioEnv, id: string): Promise<ReleaseRow | null> {
  const db = env.STUDIO_DB;
  if (!db) return null;
  try {
    return await db.prepare('SELECT * FROM content_releases WHERE id = ?').bind(id).first<ReleaseRow>();
  } catch {
    return null;
  }
}

/** True when D1 is bound and the history tables answered a query. */
export async function historyAvailable(env: StudioEnv): Promise<boolean> {
  const db: Db = env.STUDIO_DB;
  if (!db) return false;
  try {
    await db.prepare('SELECT id FROM content_revisions LIMIT 1').all();
    return true;
  } catch {
    return false;
  }
}
