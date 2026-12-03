import type { StudioEnv } from '../_lib/session';
import { jsonResponse, verifySession, writeAuditLog } from '../_lib/session';

/**
 * PUT /api/studio/site/save
 *
 * Writes one edited section back to its JSON file through the GitHub Contents
 * API. This is the "preview then publish" path for existing content: the editor
 * sends the whole file, so nothing outside the edited record can drift.
 *
 * Notes live in TypeScript, so that file is deliberately read-only here and is
 * edited through the Assistant instead.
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
    const portrait = String(record.portrait).trim();
    if (!/^\/(?:images|uploads)\/[\w./-]+\.(?:png|jpe?g|webp|avif|svg)$/i.test(portrait)) {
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
  const session = await verifySession(request, env);
  if (!session) return jsonResponse({ ok: false, error: 'unauthorized' }, 401);

  let body: { path?: unknown; content?: unknown; message?: unknown };
  try {
    body = (await request.json()) as { path?: unknown; content?: unknown; message?: unknown };
  } catch {
    return jsonResponse({ ok: false, error: 'invalid_json' }, 400);
  }

  // Validate first: a refused path or broken record should say so even when the
  // token is missing, otherwise every failure looks like a configuration problem.
  const path = typeof body.path === 'string' ? body.path.replace(/^\.?\//, '') : '';
  const checked = validate(path, body.content);
  if (!checked.ok) return jsonResponse({ ok: false, error: 'invalid_content', message: checked.issue }, 400);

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

  // Read the current head so a concurrent change is not silently overwritten.
  const currentRes = await fetch(`https://api.github.com/repos/${REPO}/contents/${path}`, { headers });
  if (!currentRes.ok) {
    return jsonResponse({ ok: false, error: 'github_fetch_failed', message: `Could not read ${path}.` }, 502);
  }
  const current = (await currentRes.json()) as { sha?: string };
  if (!current.sha) return jsonResponse({ ok: false, error: 'github_sha_missing' }, 502);

  const message =
    typeof body.message === 'string' && body.message.trim()
      ? body.message.trim().slice(0, 120)
      : `content: update ${path.split('/').pop()} from Leo Studio`;

  const putRes = await fetch(`https://api.github.com/repos/${REPO}/contents/${path}`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ message, content: toBase64(checked.text), sha: current.sha, branch: 'master' }),
  });

  if (!putRes.ok) {
    const detail = await putRes.text().catch(() => '');
    return jsonResponse(
      { ok: false, error: 'github_commit_failed', message: 'GitHub rejected the commit.', detail: detail.slice(0, 300) },
      502
    );
  }

  const commit = (await putRes.json()) as { commit?: { sha?: string; html_url?: string } };
  await writeAuditLog(env, session.login, 'site.edit', path, message);

  return jsonResponse({
    ok: true,
    path,
    commit: commit.commit?.sha ?? null,
    commitUrl: commit.commit?.html_url ?? null,
  });
};
