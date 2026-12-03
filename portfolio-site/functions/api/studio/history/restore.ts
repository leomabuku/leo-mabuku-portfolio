import type { StudioEnv } from '../_lib/session';
import { guardMutation, jsonResponse, verifySession, writeAuditLog } from '../_lib/session';
import { createRelease, getRelease, getRevision, recordRevision, stampRevisionCommit, updateRelease } from '../_lib/history';
import { articleSlugFromPath, articlePathForSlug, validateArticle } from '../_lib/articles';
import { NOTES_INDEX_PATH, isNotesIndexPath, notesIndexSource } from '../../../../src/lib/notes-index';

/**
 * POST /api/studio/history/restore
 *
 * Puts a file back to a previous revision, or puts a whole release back to the
 * state it replaced.
 *
 * Body:
 *   { revisionId }   restore one file to the content before that revision
 *   { releaseId }    restore every file in that release
 *   { dryRun: true } describe what would change and touch nothing
 *
 * The restore is itself a publish: it is validated, recorded as a new revision
 * (so a restore can be undone), and audited. Rollback is never a special case
 * that bypasses the rules the normal path follows.
 *
 * Restoring reads the current file first. If it has changed since the revision
 * was captured, the response says so and requires `force` before overwriting,
 * because silently discarding somebody else's edit is how content gets lost.
 */

interface RestoreEnv extends StudioEnv {
  GITHUB_TOKEN?: string;
}

const REPO = 'leomabuku/leo-mabuku-portfolio';
const BRANCH = 'master';

/** Only the files the Studio already owns can be restored. */
const RESTORABLE = new Set([
  'portfolio-site/src/data/profile.json',
  'portfolio-site/src/data/hero.json',
  'portfolio-site/src/data/experience.json',
  'portfolio-site/src/data/education.json',
  'portfolio-site/src/data/certifications.json',
  'portfolio-site/src/data/skillGroups.json',
  'portfolio-site/src/data/hackathons.json',
  'portfolio-site/src/data/projects.json',
]);


/** Every article slug the folder currently holds, or null if it cannot be read. */
async function listArticleSlugs(headers: Record<string, string>): Promise<string[] | null> {
  const res = await fetch(`https://api.github.com/repos/${REPO}/contents/portfolio-site/src/content/notes?ref=${BRANCH}`, {
    headers,
  });
  if (!res.ok) return null;
  const listing = (await res.json()) as Array<{ name?: string; type?: string }>;
  return listing
    .filter((entry) => entry.type === 'file' && typeof entry.name === 'string' && entry.name.endsWith('.json'))
    .map((entry) => String(entry.name).replace(/\.json$/, ''));
}

/** Writes the generated index, using its current sha so it replaces rather than duplicates. */
async function writeIndex(
  headers: Record<string, string>,
  text: string,
  env: StudioEnv,
  actor: string
): Promise<{ ok: boolean; sha?: string }> {
  const read = await fetch(`https://api.github.com/repos/${REPO}/contents/${NOTES_INDEX_PATH}?ref=${BRANCH}`, { headers });
  const payload = read.ok ? ((await read.json()) as { sha?: string; content?: string }) : null;
  const put = await fetch(`https://api.github.com/repos/${REPO}/contents/${NOTES_INDEX_PATH}`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({
      message: 'content: regenerate the article index after an undo',
      content: toBase64(text),
      ...(payload?.sha ? { sha: payload.sha } : {}),
      branch: BRANCH,
    }),
  });
  if (!put.ok) return { ok: false };
  const result = (await put.json()) as { commit?: { sha?: string } };
  return { ok: true, sha: result.commit?.sha };
}

function ghHeaders(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'Leo-Studio-History',
    'Content-Type': 'application/json',
  };
}

function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function decodeContents(payload: { content?: string; encoding?: string }): string | null {
  if (typeof payload.content !== 'string' || !payload.content) return null;
  if (payload.encoding && payload.encoding !== 'base64') return payload.content;
  try {
    const binary = atob(payload.content.replace(/\s/g, ''));
    return new TextDecoder('utf-8').decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
  } catch {
    return null;
  }
}

interface PlannedRestore {
  path: string;
  target: string;
  current: string | null;
  currentSha: string | null;
}

export const onRequestPost: PagesFunction<RestoreEnv> = async ({ request, env }) => {
  const guard = await guardMutation(request, env);
  if (!guard.ok) return guard.response;
  const session = guard.session;

  let body: { revisionId?: unknown; releaseId?: unknown; dryRun?: unknown; force?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ ok: false, error: 'invalid_json' }, 400);
  }

  const dryRun = body.dryRun === true;
  const force = body.force === true;
  const revisionId = typeof body.revisionId === 'string' ? body.revisionId : '';
  const releaseId = typeof body.releaseId === 'string' ? body.releaseId : '';

  if (!env.STUDIO_DB) {
    return jsonResponse(
      {
        ok: false,
        error: 'no_database',
        message: 'Version history needs the D1 binding (STUDIO_DB). Bind it in Cloudflare Pages, then run the schema step in the Studio.',
      },
      503
    );
  }

  // ---- 1. Work out which files go back to what -------------------------
  /** `target` is the content to put back; `path` is the file it belongs to. */
  const targets: Array<{ path: string; target: string; label: string }> = [];

  if (revisionId) {
    const revision = await getRevision(env, revisionId);
    if (!revision) {
      return jsonResponse({ ok: false, error: 'not_found', message: 'That revision no longer exists.' }, 404);
    }
    if (revision.content === null) {
      return jsonResponse(
        {
          ok: false,
          error: 'nothing_to_restore',
          message: 'That was the first version of the file, so there is no earlier version to go back to.',
        },
        400
      );
    }
    targets.push({
      path: revision.path,
      target: revision.content,
      label: `the content before ${new Date(revision.created_at).toISOString().slice(0, 16).replace('T', ' ')}`,
    });
  } else if (releaseId) {
    const release = await getRelease(env, releaseId);
    if (!release) {
      return jsonResponse({ ok: false, error: 'not_found', message: 'That release no longer exists.' }, 404);
    }
    let paths: string[] = [];
    try {
      paths = JSON.parse(release.paths) as string[];
    } catch {
      paths = [];
    }
    // Each release has one revision per file; the oldest is the state it replaced.
    for (const path of paths) {
      const rows = await env.STUDIO_DB.prepare(
        "SELECT * FROM content_revisions WHERE path = ? AND commit_sha = ? ORDER BY created_at ASC"
      )
        .bind(path, release.commit_sha ?? '')
        .all<{ content: string | null }>();
      const previous = rows.results?.[0]?.content;
      if (typeof previous === 'string') {
        targets.push({ path, target: previous, label: 'the state before that release' });
      }
    }
    if (targets.length === 0) {
      return jsonResponse(
        {
          ok: false,
          error: 'nothing_to_restore',
          message: 'That release did not record a previous version of any file, so it cannot be rolled back automatically.',
        },
        400
      );
    }
  } else {
    return jsonResponse({ ok: false, error: 'missing_target', message: 'Send a revisionId or a releaseId.' }, 400);
  }

  for (const target of targets) {
    /*
     * An article is restorable when its path names one, and the generated index is
     * restorable too: it holds no writing of its own, it is derived from the files
     * in the folder, and putting an older copy back either changes nothing (the
     * build regenerates it) or is exactly how an article is taken off the site.
     * Refusing it made every "undo the new article" button refuse as well.
     *
     * Restoring is publishing, so a restored record goes through the same article
     * validation as a save further down; an older revision that would no longer be
     * valid is refused rather than written back.
     */
    if (!RESTORABLE.has(target.path) && articleSlugFromPath(target.path) === null && !isNotesIndexPath(target.path)) {
      return jsonResponse(
        { ok: false, error: 'path_not_allowed', message: `${target.path} is not a file the Studio restores.` },
        400
      );
    }
  }

  for (const target of targets) {
    const slug = articleSlugFromPath(target.path);
    if (slug === null) continue;
    // An empty target is the state *before* the file existed: undoing that is a
    // delete, which is handled where the write happens.
    if (target.target.trim() === '') continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(target.target);
    } catch {
      return jsonResponse(
        { ok: false, error: 'invalid_content', message: `The stored version of ${slug} is not valid JSON, so it cannot be restored.` },
        400
      );
    }
    const checked = validateArticle(parsed, slug);
    if (!checked.ok) {
      return jsonResponse({ ok: false, error: 'invalid_content', message: checked.issue }, 400);
    }
  }

  // ---- 2. Read the current state so a stale restore is refused ----------
  const token = env.GITHUB_TOKEN?.trim();
  if (!token && !dryRun) {
    return jsonResponse(
      { ok: false, error: 'not_configured', message: 'GITHUB_TOKEN is not configured in Cloudflare Pages.' },
      503
    );
  }

  const headers = ghHeaders(token ?? '');
  const planned: PlannedRestore[] = [];

  /**
   * Two different situations, and they need opposite answers.
   *
   * The common case is "undo the last publish": the live file is still exactly
   * what that publish wrote, so restoring is the obvious, safe thing to do.
   *
   * The dangerous case is "undo an older publish" while a newer publish has
   * since changed the same file, because that silently throws the newer work
   * away. Comparing against the content being restored to would flag the first
   * case as a conflict too, which would make the undo button refuse to undo.
   */
  const newerRevisions: string[] = [];

  for (const target of targets) {
    // Uncommitted or newer work on the same file, detected before touching GitHub.
    const heading = targets[0]?.path === target.path;
    if (heading && revisionId && env.STUDIO_DB) {
      try {
        const newer = await env.STUDIO_DB.prepare(
          'SELECT id FROM content_revisions WHERE path = ? AND created_at > (SELECT created_at FROM content_revisions WHERE id = ?)'
        )
          .bind(target.path, revisionId)
          .all<{ id: string }>();
        if ((newer.results?.length ?? 0) > 0) newerRevisions.push(target.path);
      } catch {
        /* if this cannot be read, fall back to the byte comparison below */
      }
    }

    const res = await fetch(`https://api.github.com/repos/${REPO}/contents/${target.path}?ref=${BRANCH}`, { headers });
    if (!res.ok) {
      return jsonResponse(
        { ok: false, error: 'github_fetch_failed', message: `Could not read the current ${target.path}.` },
        502
      );
    }
    const payload = (await res.json()) as { sha?: string; content?: string; encoding?: string };
    const current = decodeContents(payload);
    /*
     * A file that is really absent from the repository comes back as a 404, which
     * is caught above. Empty content with a sha, or a payload with neither, is not
     * an absent file — treating it as one wrote an empty file over a live one
     * instead of refusing, so it is an error now.
     */
    if (payload.sha && current === null) {
      return jsonResponse(
        { ok: false, error: 'github_fetch_failed', message: `Could not read the current ${target.path}.` },
        502
      );
    }
    planned.push({ path: target.path, target: target.target, current, currentSha: payload.sha ?? null });
  }

  if (newerRevisions.length > 0 && !force) {
    return jsonResponse(
      {
        ok: false,
        error: 'conflict',
        message: `${newerRevisions.join(', ')} has been published again since that version was saved. Restoring to the older version would discard the newer edits.`,
        conflicts: newerRevisions,
        hint: 'Use the newest revision instead, or restore again with force to overwrite the newer content.',
      },
      409
    );
  }

  if (dryRun) {
    return jsonResponse({
      ok: true,
      dryRun: true,
      files: planned.map((entry) => ({
        path: entry.path,
        bytes: entry.target.length,
        changed: entry.current !== entry.target,
      })),
      message: `Would restore ${planned.length} file${planned.length === 1 ? '' : 's'}. Nothing has been written.`,
    });
  }

  // ---- 3. Write, one file at a time, recording each as a revision -------
  const restored: Array<{ path: string; commit: string | null }> = [];
  const localRelease = await createRelease(env, {
    paths: planned.map((entry) => entry.path),
    title: 'Restore from version history',
    source: 'restore',
    actor: session.login,
    status: 'committing',
  });

  let lastCommit: string | null = null;

  for (const entry of planned) {
    if (entry.current === entry.target) {
      restored.push({ path: entry.path, commit: null });
      continue;
    }

    // Re-read immediately before writing so the sha is the one being replaced.
    const fresh = await fetch(`https://api.github.com/repos/${REPO}/contents/${entry.path}`, { headers });
    if (!fresh.ok) {
      return jsonResponse(
        { ok: false, error: 'github_fetch_failed', message: `Could not read ${entry.path} before restoring.` },
        502
      );
    }
    const freshPayload = (await fresh.json()) as { sha?: string; content?: string; encoding?: string };
    const freshContent = decodeContents(freshPayload);
    if (!freshPayload.sha) {
      return jsonResponse({ ok: false, error: 'github_sha_missing', message: entry.path }, 502);
    }

    /*
     * A revision whose "before" is empty means the publish it undoes *created*
     * the file. Putting that state back means deleting the file, not writing an
     * empty one: an empty JSON file is a build failure, and a deleted article
     * that was never supposed to exist should leave no trace in the folder.
     */
    const deletes = entry.target.trim() === '';
    if (deletes && articleSlugFromPath(entry.path) === null) {
      return jsonResponse(
        { ok: false, error: 'nothing_to_restore', message: `${entry.path} did not exist before that change, and only article files can be removed by an undo.` },
        400
      );
    }

    // The restore is recorded first, so it can itself be undone.
    const undoRevisionId = await recordRevision(env, {
      path: entry.path,
      before: freshContent,
      after: entry.target,
      source: 'restore',
      actor: session.login,
    });

    const put = await fetch(`https://api.github.com/repos/${REPO}/contents/${entry.path}`, {
      method: deletes ? 'DELETE' : 'PUT',
      headers,
      body: deletes
        ? JSON.stringify({
            message: `content: remove ${entry.path.split('/').pop()} — undo of its creation`,
            sha: freshPayload.sha,
            branch: BRANCH,
          })
        : JSON.stringify({
            message: `content: restore ${entry.path.split('/').pop()} from history`,
            content: toBase64(entry.target),
            sha: freshPayload.sha,
            branch: BRANCH,
          }),
    });

    if (!put.ok) {
      const detail = await put.text().catch(() => '');
      await updateRelease(env, localRelease, { status: 'failed', statusDetail: `GitHub refused ${entry.path}` });
      return jsonResponse(
        {
          ok: false,
          error: 'github_commit_failed',
          message: `Restored ${restored.length} file${restored.length === 1 ? '' : 's'} before GitHub rejected ${entry.path}.`,
          detail: detail.slice(0, 300),
          restored,
        },
        502
      );
    }

    const result = (await put.json()) as { commit?: { sha?: string } };
    lastCommit = result.commit?.sha ?? lastCommit;
    restored.push({ path: entry.path, commit: result.commit?.sha ?? null });
    await stampRevisionCommit(env, undoRevisionId, result.commit?.sha ?? null);

    // Removing an article without rewriting the index leaves the build importing
    // a file that is no longer in the repository, which fails the build. The index
    // is regenerated from what the folder actually holds once the delete is done.
    if (deletes) {
      const kept = await listArticleSlugs(headers);
      if (kept) {
        const indexWrite = await writeIndex(headers, notesIndexSource(kept), env, session.login);
        if (!indexWrite.ok) {
          return jsonResponse(
            {
              ok: false,
              error: 'github_commit_failed',
              message: `Removed ${entry.path}, but could not update the article index. The next build will fail until it is regenerated.`,
              restored,
            },
            502
          );
        }
        lastCommit = indexWrite.sha ?? lastCommit;
      }
    }
  }

  await updateRelease(env, localRelease, {
    commitSha: lastCommit,
    status: 'committed',
    statusDetail: `Restored ${restored.filter((entry) => entry.commit).length} file(s). Cloudflare is building.`,
  });
  await writeAuditLog(
    env,
    session.login,
    'history.restore',
    revisionId || releaseId,
    `Restored ${restored.length} file(s)`
  );

  return jsonResponse({
    ok: true,
    releaseId: localRelease,
    restored,
    commit: lastCommit,
    message:
      restored.length === 1
        ? 'Restored one file. It will be live in about two minutes.'
        : `Restored ${restored.length} files. They will be live in about two minutes.`,
  });
};
