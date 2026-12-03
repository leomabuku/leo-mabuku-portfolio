import type { StudioEnv } from '../_lib/session';
import { guardMutation, jsonResponse, unauthorizedMessage, verifyAnySession, writeAuditLog } from '../_lib/session';
import { diffContent, getRevision, listRecentRevisions, listRevisions } from '../_lib/history';

/**
 * GET /api/studio/history
 *
 *   ?path=<data file>   revisions for one file, newest first, each with a diff
 *   (no path)           recent revisions across every file
 *
 * The diff is computed here rather than in the browser so the phone never has to
 * parse and compare two 40 KB JSON documents to show one changed field.
 */

interface HistoryEnv extends StudioEnv {
  GITHUB_TOKEN?: string;
}

const MAX_DIFF_FIELDS = 40;

export const onRequestGet: PagesFunction<HistoryEnv> = async ({ request, env }) => {
  const guard = await guardMutation(request, env);
  if (!guard.ok) return guard.response;
  const session = guard.session;

  const url = new URL(request.url);
  const path = url.searchParams.get('path');

  if (path) {
    const rows = await listRevisions(env, path, 30);
    return jsonResponse({
      ok: true,
      dbConnected: rows.length > 0 || Boolean(env.STUDIO_DB),
      path,
      revisions: rows.map((row) => {
        const diff = diffContent(row.content, row.new_content);
        return {
          id: row.id,
          createdAt: row.created_at,
          source: row.source,
          actor: row.actor,
          summary: row.summary,
          commit: row.commit_sha,
          // Only the first chunk travels: a detail view fetches the whole diff.
          changes: diff.changes.slice(0, 6),
          changeCount: diff.changes.length,
          added: diff.added,
          removed: diff.removed,
          changed: diff.changed,
          /** True when this revision has a previous version to go back to. */
          restorable: row.content !== null,
        };
      }),
    });
  }

  const rows = await listRecentRevisions(env, 40);
  return jsonResponse({
    ok: true,
    dbConnected: Boolean(env.STUDIO_DB),
    revisions: rows.map((row) => ({
      id: row.id,
      path: row.path,
      createdAt: row.created_at,
      source: row.source,
      actor: row.actor,
      summary: row.summary,
      commit: row.commit_sha,
    })),
  });
};

/**
 * GET /api/studio/history/:id  — one revision with the full diff.
 *
 * The Studio needs this before offering a restore, so the confirmation can say
 * exactly which fields go back to which values.
 */
export const onRequestPost: PagesFunction<HistoryEnv> = async ({ request, env }) => {
  const session = await verifyAnySession(request, env);
  if (!session) {
    // A phone that was signed out or has an expired token must be told which, so
    // the app can send the user to sign-in with a reason instead of a dead screen.
    return jsonResponse({ ok: false, error: 'unauthorized', message: unauthorizedMessage(request, env) }, 401);
  }

  let body: { id?: unknown };
  try {
    body = (await request.json()) as { id?: unknown };
  } catch {
    return jsonResponse({ ok: false, error: 'invalid_json' }, 400);
  }

  const id = typeof body.id === 'string' ? body.id : '';
  if (!id) return jsonResponse({ ok: false, error: 'missing_id' }, 400);

  const row = await getRevision(env, id);
  if (!row) return jsonResponse({ ok: false, error: 'not_found', message: 'That revision no longer exists.' }, 404);

  const diff = diffContent(row.content, row.new_content);
  await writeAuditLog(env, session.login, 'history.inspect', row.path, row.id);

  return jsonResponse({
    ok: true,
    revision: {
      id: row.id,
      path: row.path,
      createdAt: row.created_at,
      source: row.source,
      actor: row.actor,
      commit: row.commit_sha,
      summary: row.summary,
      restorable: row.content !== null,
      /** The full field-level diff, capped so one huge file cannot flood a phone. */
      changes: diff.changes.slice(0, MAX_DIFF_FIELDS),
      changeCount: diff.changes.length,
      truncated: diff.changes.length > MAX_DIFF_FIELDS,
      /** Present only for the confirmation copy; the restore endpoint re-reads it. */
      preview: row.content === null ? null : row.content.slice(0, 600),
    },
  });
};
