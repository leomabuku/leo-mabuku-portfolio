import type { StudioEnv } from '../_lib/session';
import { guardMutation, jsonResponse, verifySession, writeAuditLog } from '../_lib/session';
import { createRelease, recordRevision, stampRevisionCommit, updateRelease } from '../_lib/history';
import { articlePathForSlug, articleSlugFromPath, validateArticle } from '../_lib/articles';

/**
 * PUT /api/studio/site/save
 *
 * Writes one edited section back to its JSON file through the GitHub Contents
 * API. This is the "preview then publish" path for existing content: the editor
 * sends the whole file, so nothing outside the edited record can drift.
 *
 * Articles are one file each, in `portfolio-site/src/content/notes/<slug>.json`.
 * They go through the same commit-and-record path as the JSON sections, with
 * their own validation, so an article publish is undoable like anything else.
 *
 * The slug in the path and the slug in the record must agree: the path decides
 * the URL and the record decides the heading, and a mismatch would publish a
 * page whose address does not match its own name.
 */

interface SaveEnv extends StudioEnv {
  GITHUB_TOKEN?: string;
}

const REPO = 'leomabuku/leo-mabuku-portfolio';

/** Only data files that the editor understands may be written. */
const WRITABLE: Record<string, string> = {
  'portfolio-site/src/data/profile.json': 'object',
  'portfolio-site/src/data/hero.json': 'object',
  'portfolio-site/src/data/experience.json': 'array',
  'portfolio-site/src/data/education.json': 'array',
  'portfolio-site/src/data/certifications.json': 'array',
  'portfolio-site/src/data/skillGroups.json': 'array',
  'portfolio-site/src/data/hackathons.json': 'array',
  'portfolio-site/src/data/projects.json': 'array',
};

const MAX_BYTES = 220_000;

/**
 * Decodes the base64 body the Contents API returns.
 *
 * GitHub wraps its base64 at 60 characters per line, and `atob` rejects those
 * newlines, so they are stripped first. A missing body means the file did not
 * exist yet, which is reported as null rather than an empty string: "no previous
 * version" and "an empty previous version" need different handling on restore.
 */
function decodeContents(payload: { content?: string; encoding?: string }): string | null {
  if (typeof payload.content !== 'string' || !payload.content) return null;
  if (payload.encoding && payload.encoding !== 'base64') return payload.content;
  try {
    const binary = atob(payload.content.replace(/\s/g, ''));
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return new TextDecoder('utf-8').decode(bytes);
  } catch {
    return null;
  }
}

function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

/** Rejects edits that would break the site build. */
function validate(path: string, content: unknown): { ok: true; text: string } | { ok: false; issue: string } {
  const expected = WRITABLE[path];
  if (!expected) return { ok: false, issue: 'That file is not editable from the Site Editor.' };

  const parsed = content;
  if (expected === 'array' && !Array.isArray(parsed)) {
    return { ok: false, issue: 'This section must be a list.' };
  }
  if (expected === 'object' && (Array.isArray(parsed) || !parsed || typeof parsed !== 'object')) {
    return { ok: false, issue: 'This section must be a single record.' };
  }

  if (path.endsWith('hero.json')) {
    // A blank headline or portrait leaves the home page broken, so both are
    // required, and the photo must be a local path rather than a random URL.
    const record = parsed as Record<string, unknown>;
    for (const key of ['eyebrow', 'headline', 'description', 'portrait', 'portraitAlt', 'highlightTitle']) {
      if (typeof record[key] !== 'string' || !String(record[key]).trim()) {
        return { ok: false, issue: `The hero needs a ${key}.` };
      }
    }

    // The home page renders the headline as `<h1>{first}<br/><em>{second}</em></h1>`,
    // split on a newline. Exactly two non-empty lines is the contract; anything
    // else silently renders as one run-on line, which is how a joined headline
    // reached production on 3 December.
    const headline = String(record.headline).trim();
    const lines = headline.split('\n');
    if (lines.length !== 2 || lines.some((line) => !line.trim())) {
      return {
        ok: false,
        issue:
          lines.length === 1
            ? 'The headline needs a line break between its two lines, or the page shows it as one run-on sentence. Press Enter between them.'
            : 'The headline takes exactly two lines. Remove the extra line breaks.',
      };
    }
    if (String(record.highlightBody).split('\n').length > 3) {
      return { ok: false, issue: 'The achievement badge takes at most three lines.' };
    }
    const portrait = String(record.portrait).trim();
    // `..` is excluded explicitly. The character class would otherwise allow
    // `/uploads/../secret.png`, which resolves outside the uploads folder.
    const hasTraversal = portrait.split('/').some((segment) => segment === '..' || segment === '.');
    if (hasTraversal || !/^\/(?:images|uploads)\/[\w./-]+\.(?:png|jpe?g|webp|avif|svg)$/i.test(portrait)) {
      return {
        ok: false,
        issue: 'The portrait must be a site path such as /images/portrait.webp or /uploads/<name>.jpg.',
      };
    }
    for (const key of ['primaryCtaLabel', 'primaryCtaHref', 'secondaryCtaLabel', 'secondaryCtaHref']) {
      if (typeof record[key] !== 'string' || !String(record[key]).trim()) {
        return { ok: false, issue: `The hero needs ${key}.` };
      }
    }
  }

  if (path.endsWith('profile.json')) {
    const profile = parsed as Record<string, unknown>;
    if (profile.name !== 'Leo Mabuku') return { ok: false, issue: 'The site owner name cannot change.' };
    for (const key of ['title', 'email']) {
      if (typeof profile[key] !== 'string' || !String(profile[key]).trim()) {
        return { ok: false, issue: `${key} cannot be empty.` };
      }
    }
  }

  if (path.endsWith('projects.json')) {
    const slugs = new Set<string>();
    for (const item of parsed as Array<Record<string, unknown>>) {
      const slug = String(item.slug ?? '');
      if (!/^[a-z0-9-]+$/.test(slug)) {
        return { ok: false, issue: `Project slug "${slug}" must be lowercase letters, numbers and hyphens.` };
      }
      if (slugs.has(slug)) return { ok: false, issue: `Duplicate project slug: ${slug}` };
      slugs.add(slug);
      for (const key of ['name', 'shortDescription', 'problem', 'solution', 'evidence']) {
        if (typeof item[key] !== 'string' || !String(item[key]).trim()) {
          return { ok: false, issue: `${slug}: ${key} cannot be empty.` };
        }
      }
    }
  }

  if (path.endsWith('experience.json')) {
    for (const item of parsed as Array<Record<string, unknown>>) {
      for (const key of ['title', 'organisation', 'period', 'summary']) {
        if (typeof item[key] !== 'string' || !String(item[key]).trim()) {
          return { ok: false, issue: `Every role needs ${key}.` };
        }
      }
    }
  }

  const text = `${JSON.stringify(parsed, null, 2)}\n`;
  if (text.length > MAX_BYTES) return { ok: false, issue: 'That file is too large to publish.' };
  return { ok: true, text };
}

export const onRequestPut: PagesFunction<SaveEnv> = async ({ request, env }) => {
  const guard = await guardMutation(request, env);
  if (!guard.ok) return guard.response;
  const session = guard.session;

  let body: { path?: unknown; content?: unknown; message?: unknown };
  try {
    body = (await request.json()) as { path?: unknown; content?: unknown; message?: unknown };
  } catch {
    return jsonResponse({ ok: false, error: 'invalid_json' }, 400);
  }

  // Validate first: a refused path or broken record should say so even when the
  // token is missing, otherwise every failure looks like a configuration problem.
  const path = typeof body.path === 'string' ? body.path.replace(/^\.?\//, '') : '';

  // Two kinds of file can be published: a section of the site, and an article.
  const articleSlug = articleSlugFromPath(path);
  let text: string;
  if (articleSlug !== null) {
    const checked = validateArticle(body.content, articleSlug);
    if (!checked.ok) return jsonResponse({ ok: false, error: 'invalid_content', message: checked.issue }, 400);
    text = checked.text;
  } else {
    const checked = validate(path, body.content);
    if (!checked.ok) return jsonResponse({ ok: false, error: 'invalid_content', message: checked.issue }, 400);
    text = checked.text;
  }

  const token = env.GITHUB_TOKEN?.trim();
  if (!token) {
    return jsonResponse(
      { ok: false, error: 'not_configured', message: 'GITHUB_TOKEN is not configured in Cloudflare Pages.' },
      503
    );
  }

  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'Leo-Studio-Editor',
    'Content-Type': 'application/json',
  };

  /*
   * Read the current head so a concurrent change is not silently overwritten.
   *
   * A 404 is not a failure here: it means the file is new. Creating one is how a
   * new article is published, and the Contents API creates a file by being sent
   * no `sha`. Any other error really is a failure to read.
   */
  const currentRes = await fetch(`https://api.github.com/repos/${REPO}/contents/${path}`, { headers });
  let creating = false;
  if (currentRes.status === 404) {
    creating = true;
    if (articleSlug === null) {
      // Only articles may be created. A section that has gone missing is a
      // problem to look at, not something to paper over with a new file.
      return jsonResponse({ ok: false, error: 'not_found', message: `${path} does not exist in the repository.` }, 404);
    }
  } else if (!currentRes.ok) {
    return jsonResponse({ ok: false, error: 'github_fetch_failed', message: `Could not read ${path}.` }, 502);
  }
  const current = creating
    ? ({ sha: undefined, content: undefined, encoding: undefined } as { sha?: string; content?: string; encoding?: string })
    : ((await currentRes.json()) as { sha?: string; content?: string; encoding?: string });
  if (!creating && !current.sha) return jsonResponse({ ok: false, error: 'github_sha_missing' }, 502);

  /*
   * The previous file, decoded, so this publish can be reversed exactly. It is
   * read from the same response as the sha, so the revision cannot describe a
   * different version than the one being replaced.
   *
   * Undoing the publish that *created* an article has to delete the file again,
   * so the revision records "there was nothing here" as the empty string rather
   * than as its own absence — see the restore endpoint, which treats an empty
   * previous version as a delete.
   */
  const previous = creating ? '' : decodeContents(current);

  const releaseId = await createRelease(env, {
    paths: [path],
    title: `${creating ? 'New article' : 'Content update'}: ${path.split('/').pop()}`,
    source: 'editor',
    actor: session.login,
    status: 'committing',
  });

  const revisionId = await recordRevision(env, {
    path,
    before: previous,
    after: text,
    source: 'editor',
    actor: session.login,
  });

  const message =
    typeof body.message === 'string' && body.message.trim()
      ? body.message.trim().slice(0, 120)
      : creating
      ? `content: add ${path.split('/').pop()} from Leo Studio`
      : `content: update ${path.split('/').pop()} from Leo Studio`;

  const putRes = await fetch(`https://api.github.com/repos/${REPO}/contents/${path}`, {
    method: 'PUT',
    headers,
    // Omitting `sha` is what creates a file; including it updates an existing one.
    body: JSON.stringify({ message, content: toBase64(text), ...(creating ? {} : { sha: current.sha }), branch: 'master' }),
  });

  if (!putRes.ok) {
    const detail = await putRes.text().catch(() => '');
    return jsonResponse(
      { ok: false, error: 'github_commit_failed', message: 'GitHub rejected the commit.', detail: detail.slice(0, 300) },
      502
    );
  }

  const commit = (await putRes.json()) as { commit?: { sha?: string; html_url?: string } };
  const commitSha = commit.commit?.sha ?? null;

  // History is stamped after the fact: a revision row that claims a commit which
  // never landed would be a trap during rollback.
  await stampRevisionCommit(env, revisionId, commitSha);
  await updateRelease(env, releaseId, {
    commitSha,
    status: 'committed',
    statusDetail: 'Committed to master. Cloudflare is building.',
  });
  await writeAuditLog(env, session.login, 'site.edit', path, message);

  return jsonResponse({
    ok: true,
    releaseId,
    revisionId,
    // One commit key. The duplicate silently shadowed the first, so the value the
    // Studio read as "the commit" was GitHub's parse of the same response, not the
    // stamped one — identical today, confusing forever.
    commit: commit.commit?.sha ?? commitSha ?? null,
    undoAvailable: Boolean(revisionId),
    path,
    commitUrl: commit.commit?.html_url ?? null,
  });
};
