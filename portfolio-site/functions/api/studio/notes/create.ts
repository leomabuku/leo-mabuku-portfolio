import type { StudioEnv } from '../_lib/session';
import { guardMutation, jsonResponse, verifyAnySession, writeAuditLog } from '../_lib/session';
import { createRelease, recordRevision, stampRevisionCommit, updateRelease } from '../_lib/history';
import { NOTES_INDEX_PATH, notesIndexSource } from '../../../../src/lib/notes-index';
import {
  articlePathForSlug,
  newArticleDraft,
  slugify,
  uniqueSlug,
  validateArticle,
} from '../_lib/articles';

/**
 * POST /api/studio/notes/create
 *
 * Creates a new article: one record file plus the line that lists it.
 *
 * Two files have to change for a new article to exist — `notes/<slug>.json` and
 * the generated index that imports it — and they have to change *together*. If
 * the record landed and the index did not, the file would sit in the repository
 * invisible to the site; if the index landed without the record, every page on
 * the site would fail to build. So this uses the Git data API to write one commit
 * containing both files, rather than two Contents API calls that could half
 * succeed.
 *
 * The index text comes from `src/lib/notes-index.ts`, the same function the
 * build script uses, so the file written here is the file `npm run notes:check`
 * expects. That is why the check passes on the next CI run instead of failing
 * with "the index is out of date".
 *
 * Undo: the revision recorded for the index is the state before this publish, so
 * the existing restore path puts the index back. The record file is reported so
 * the editor can say plainly that undoing a creation leaves the file behind.
 */

interface CreateEnv extends StudioEnv {
  GITHUB_TOKEN?: string;
}

const REPO = 'leomabuku/leo-mabuku-portfolio';
const MAX_BYTES = 400_000;

function ghHeaders(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'Leo-Studio-Notes',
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

/** `"12 November 2026"` for today, in the site's phrasing. */
function today(): string {
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date()
  );
}

export const onRequestPost: PagesFunction<CreateEnv> = async ({ request, env }) => {
  const guard = await guardMutation(request, env);
  if (!guard.ok) return guard.response;
  const session = guard.session;

  let body: { title?: unknown; slug?: unknown; topic?: unknown; tags?: unknown; order?: unknown; published?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ ok: false, error: 'invalid_json' }, 400);
  }

  const title = typeof body.title === 'string' ? body.title.trim() : '';
  if (title.length < 3) {
    return jsonResponse(
      { ok: false, error: 'invalid_content', message: 'Give the article a working title first — a word or two is enough.' },
      400
    );
  }

  /*
   * The title is checked before the token, so a bad title reads as a bad title
   * even on a deployment that is missing its credential. Otherwise every failure
   * looks like a configuration problem, which is the wrong thing to go and fix.
   */
  const earlySlug = slugify(typeof body.slug === 'string' && body.slug.trim() ? body.slug : title);
  if (!earlySlug) {
    return jsonResponse(
      {
        ok: false,
        error: 'invalid_content',
        message: 'That title has no letters or numbers to make a web address from. Add a few words to it.',
      },
      400
    );
  }

  const token = env.GITHUB_TOKEN?.trim();
  if (!token) {
    return jsonResponse(
      { ok: false, error: 'not_configured', message: 'GITHUB_TOKEN is not configured in Cloudflare Pages.' },
      503
    );
  }

  const headers = ghHeaders(token);
  const api = `https://api.github.com/repos/${REPO}`;

  // ---- 1. What already exists -------------------------------------------
  // The folder listing is the authority on slugs: a title typed twice must not
  // produce two files competing for the same URL.
  const listRes = await fetch(`${api}/contents/portfolio-site/src/content/notes?ref=master`, { headers });
  if (!listRes.ok) {
    return jsonResponse(
      { ok: false, error: 'github_fetch_failed', message: 'Could not read the articles folder, so nothing was created.' },
      502
    );
  }
  const listing = (await listRes.json()) as Array<{ name?: string; type?: string }>;
  const taken = listing
    .filter((entry) => entry.type === 'file' && typeof entry.name === 'string' && entry.name.endsWith('.json'))
    .map((entry) => String(entry.name).replace(/\.json$/, ''));

  const requestedSlug = typeof body.slug === 'string' ? slugify(body.slug) : '';
  const base = requestedSlug || slugify(title);
  if (!base) {
    return jsonResponse(
      {
        ok: false,
        error: 'invalid_content',
        message: 'That title has no letters or numbers to make a web address from. Add a few words to it.',
      },
      400
    );
  }
  const slug = uniqueSlug(base, taken);
  const path = articlePathForSlug(slug);

  // ---- 2. The record, and the index that lists it ------------------------
  /**
   * A new article goes to the end of the reading order.
   *
   * The count of existing articles, not the highest `order` value: the records in
   * the repository are hand-numbered 1..8, and reading all eight files to find
   * the maximum would be eight requests to add one. A count that is one too low
   * only means two articles share a position, which the sort resolves by file
   * order — not something a reader can see.
   */
  const nextOrder = taken.length + 1;

  const draft = newArticleDraft({
    slug,
    title,
    published: typeof body.published === 'string' && body.published.trim() ? body.published.trim() : today(),
    order:
      typeof body.order === 'number' && Number.isFinite(body.order)
        ? body.order
        : nextOrder,
    topic: typeof body.topic === 'string' ? body.topic : undefined,
    tags: Array.isArray(body.tags) ? (body.tags as unknown[]).map(String) : [],
  });

  /*
   * The draft is validated like any other article. Its body may be empty because
   * it is marked `draft: true`, and a draft is filtered out of the notes page and
   * the feed — so the empty page exists in the repository without existing on the
   * site. Publishing it means clearing that flag, and clearing it re-runs exactly
   * the rules above, including the body.
   */
  const checked = validateArticle(draft, slug, []);
  if (!checked.ok) {
    // Only possible if the draft template itself is wrong; reported rather than
    // written, because a file the validator rejects is a broken page.
    return jsonResponse({ ok: false, error: 'draft_invalid', message: checked.issue }, 500);
  }
  if (checked.text.length > MAX_BYTES) {
    return jsonResponse({ ok: false, error: 'too_large', message: 'That article is too large to publish.' }, 400);
  }

  // ---- 3. Read the index as it is now, for the undo record ---------------
  const indexPath = NOTES_INDEX_PATH;
  const indexRes = await fetch(`${api}/contents/${indexPath}?ref=master`, { headers });
  if (!indexRes.ok) {
    return jsonResponse(
      { ok: false, error: 'github_fetch_failed', message: 'Could not read the article index, so nothing was created.' },
      502
    );
  }
  const indexPayload = (await indexRes.json()) as { sha?: string; content?: string; encoding?: string };
  const previousIndex = decodeContents(indexPayload);
  if (previousIndex === null) {
    return jsonResponse(
      { ok: false, error: 'github_sha_missing', message: 'Could not read the article index, so nothing was created.' },
      502
    );
  }

  const nextIndex = notesIndexSource([...taken, slug]);

  // ---- 4. One commit with both files ------------------------------------
  const refRes = await fetch(`${api}/git/ref/heads/master`, { headers });
  if (!refRes.ok) {
    return jsonResponse({ ok: false, error: 'github_ref_failed', message: 'Could not read the branch to commit to.' }, 502);
  }
  const ref = (await refRes.json()) as { object?: { sha?: string } };
  const headSha = ref.object?.sha;
  if (!headSha) return jsonResponse({ ok: false, error: 'github_ref_invalid' }, 502);

  const commitRes = await fetch(`${api}/commits/${headSha}`, { headers });
  if (!commitRes.ok) return jsonResponse({ ok: false, error: 'github_commit_lookup_failed' }, 502);
  const commit = (await commitRes.json()) as { commit?: { tree?: { sha?: string } } };
  const baseTree = commit.commit?.tree?.sha;
  if (!baseTree) return jsonResponse({ ok: false, error: 'github_tree_invalid' }, 502);

  const blobs: Array<{ path: string; content: string }> = [
    { path, content: checked.text },
    { path: indexPath, content: nextIndex },
  ];

  const treeEntries: Array<{ path: string; mode: string; type: string; sha: string }> = [];
  for (const blob of blobs) {
    const blobRes = await fetch(`${api}/git/blobs`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ content: toBase64(blob.content), encoding: 'base64' }),
    });
    if (!blobRes.ok) {
      return jsonResponse({ ok: false, error: 'github_blob_failed', message: blob.path }, 502);
    }
    const created = (await blobRes.json()) as { sha?: string };
    if (!created.sha) return jsonResponse({ ok: false, error: 'github_blob_invalid', message: blob.path }, 502);
    treeEntries.push({ path: blob.path, mode: '100644', type: 'blob', sha: created.sha });
  }

  const treeRes = await fetch(`${api}/git/trees`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ base_tree: baseTree, tree: treeEntries }),
  });
  if (!treeRes.ok) return jsonResponse({ ok: false, error: 'github_tree_failed' }, 502);
  const tree = (await treeRes.json()) as { sha?: string };
  if (!tree.sha) return jsonResponse({ ok: false, error: 'github_tree_invalid' }, 502);

  // The revision for the index is captured before the commit, so undoing this
  // publish puts the index back to the list without the new article.
  /*
   * The release lists the index, not the new record.
   *
   * Rolling a release back means putting each of its files to the state before it.
   * The record had no state before it — it is the thing being created — so a
   * release that named it could never be rolled back, and History would offer an
   * undo that always refused. The index does have a before, and restoring it is
   * exactly "take the article off the site"; the record file stays, which is what
   * the response tells the writer.
   */

  const releaseId = await createRelease(env, {
    paths: [indexPath],
    title: `New article: ${slug}`,
    source: 'editor',
    actor: session.login,
    status: 'committing',
  });
  const indexRevisionId = await recordRevision(env, {
    path: indexPath,
    before: previousIndex,
    after: nextIndex,
    source: 'editor',
    actor: session.login,
  });

  const newCommitRes = await fetch(`${api}/git/commits`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      message: `content: add article "${slug}" from Leo Studio`,
      tree: tree.sha,
      parents: [headSha],
    }),
  });
  if (!newCommitRes.ok) {
    await updateRelease(env, releaseId, { status: 'failed', statusDetail: 'GitHub refused the commit.' });
    const detail = await newCommitRes.text().catch(() => '');
    return jsonResponse(
      { ok: false, error: 'github_commit_failed', message: 'GitHub rejected the commit.', detail: detail.slice(0, 300) },
      502
    );
  }
  const newCommit = (await newCommitRes.json()) as { sha?: string };
  const commitSha = newCommit.sha ?? null;

  // Moving master here is the publish. `force: false` means a master that has
  // moved since the tree was built is refused rather than overwritten.
  const moveRes = await fetch(`${api}/git/refs/heads/master`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ sha: commitSha, force: false }),
  });
  if (!moveRes.ok) {
    await updateRelease(env, releaseId, { status: 'failed', statusDetail: 'The branch moved; nothing was published.' });
    return jsonResponse(
      {
        ok: false,
        error: 'github_ref_update_failed',
        message: 'Something else was published while this was being saved, so nothing changed. Try again.',
      },
      409
    );
  }

  await stampRevisionCommit(env, indexRevisionId, commitSha);
  await updateRelease(env, releaseId, {
    commitSha,
    status: 'committed',
    statusDetail: 'Committed to master. Cloudflare is building.',
  });
  await writeAuditLog(env, session.login, 'notes.create', path, `Created "${title}" as ${slug}`);

  return jsonResponse({
    ok: true,
    slug,
    path,
    title,
    order: draft.order,
    releaseId,
    historyRecorded: Boolean(releaseId && indexRevisionId),
    revisionId: indexRevisionId,
    commit: commitSha,
    /**
     * What an undo can and cannot put back. Said in the response rather than
     * left for the editor to guess: undoing this publish removes the article
     * from the index and the site, and leaves its file in the repository.
     */
    undo: {
      restores: 'the article index, so the article leaves the notes page and the feed',
      leaves: `the file ${path}, which keeps the writing and any published URL`,
    },
  });
};

/**
 * GET /api/studio/notes/create?title=…
 *
 * Predicts the web address a title will get, so the editor can show it before
 * anything is created. Read-only: nothing is written, and the answer is advisory
 * because the real check happens on create.
 */
export const onRequestGet: PagesFunction<CreateEnv> = async ({ request, env }) => {
  const session = await verifyAnySession(request, env);
  if (!session) return jsonResponse({ ok: false, error: 'unauthorized' }, 401);

  const url = new URL(request.url);
  const title = url.searchParams.get('title') ?? '';
  const slug = slugify(title);
  return jsonResponse({
    ok: true,
    slug,
    preview: slug ? `/notes/${slug}/` : '',
  });
};
