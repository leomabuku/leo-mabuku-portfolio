import type { AiEnv } from './_lib';
import { validateProposal } from './_lib';
import { isMode, modeAllowsChanges, type Mode } from './_modes';
import { guardMutation, jsonResponse, verifySession, writeAuditLog } from '../_lib/session';

const REPO = 'leomabuku/leo-mabuku-portfolio';

interface TreeEntry {
  path: string;
  mode: string;
  type: string;
  sha: string;
}

function ghHeaders(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'Leo-Studio-Assistant',
    'Content-Type': 'application/json',
  };
}

function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

function byteLength(content: string): number {
  return new TextEncoder().encode(content).length;
}

/**
 * Extra, repo-aware checks that a single file cannot answer on its own.
 *
 * What this used to do — require a new note page to be listed in
 * `src/data/notes.ts` — described a layout the site no longer has. Articles are
 * records, the page is one route, and the index is generated, so the old rule
 * asked for a file that cannot hold the list and would have refused every article
 * proposal as "would break the build". It checked paths that do not exist, which
 * is worse than not checking: it looks like verification.
 *
 * What is worth checking across files, now:
 * - an article record's slug must match the file it is written to, or the page
 *   URL and the record disagree (the save path checks this too, but a proposal
 *   should fail before it is published, not after);
 * - two proposed records must not claim the same slug.
 */
function preflightIssues(proposal: { changes: Array<{ path: string; content: string }> }): string[] {
  const issues: string[] = [];

  const articleRecords = proposal.changes.filter((change) =>
    /src\/content\/notes\/[a-z0-9-]+\.json$/.test(change.path)
  );

  const seen = new Set<string>();
  for (const record of articleRecords) {
    const fileSlug = record.path.split('/').pop()?.replace(/\.json$/, '') ?? '';
    if (fileSlug === '_index.generated') continue;
    let parsed: { slug?: unknown } | null = null;
    try {
      parsed = JSON.parse(record.content) as { slug?: unknown };
    } catch {
      issues.push(`${record.path} is not valid JSON.`);
      continue;
    }
    if (parsed && typeof parsed.slug === 'string' && parsed.slug !== fileSlug) {
      issues.push(`${record.path} is named ${fileSlug}.json but its slug is "${parsed.slug}". They must match.`);
    }
    if (seen.has(fileSlug)) issues.push(`Two proposed articles both want the address /notes/${fileSlug}/.`);
    seen.add(fileSlug);
  }

  return issues;
}

/**
 * Publishes an approved proposal on its own branch and opens a pull request.
 *
 * Beyond this doc comment, nothing here writes to master: the commit is created
 * on a `studio/ai-*` branch and `master` only moves when that PR is merged, so
 * an assistant edit is always reviewable. (The Site Editor's own save path is the
 * one that commits directly, and it is the reason the hero needs a validator.)
 *
 * The low-level Git data API is used so a multi-file change lands atomically and
 * a new note page can be added without a separate contents call.
 */
export const onRequestPost: PagesFunction<AiEnv> = async ({ request, env }) => {
  const guard = await guardMutation(request, env);
  if (!guard.ok) return guard.response;
  const session = guard.session;

  let body: { proposal?: unknown; mode?: unknown };
  try {
    body = (await request.json()) as { proposal?: unknown; mode?: unknown };
  } catch {
    return jsonResponse({ ok: false, error: 'invalid_json' }, 400);
  }

  // The second line of the mode guarantee. The chat route already drops changes
  // made in a read-only mode, but a proposal can arrive here from a stale tab or a
  // hand-rolled request, and this is the route that actually reaches GitHub.
  const mode: Mode = isMode(body.mode) ? body.mode : 'implement';
  if (!modeAllowsChanges(mode)) {
    return jsonResponse(
      {
        ok: false,
        error: 'read_only_mode',
        message: `Publishing is not available in ${mode} mode. Switch to Implementation and ask for the change again.`,
      },
      403
    );
  }

  const token = env.GITHUB_TOKEN?.trim();
  if (!token) {
    return jsonResponse(
      { ok: false, error: 'not_configured', message: 'GITHUB_TOKEN is not configured in Cloudflare Pages.' },
      503
    );
  }

  const { proposal, issue } = validateProposal(body.proposal);
  if (!proposal) {
    return jsonResponse({ ok: false, error: 'invalid_proposal', message: issue }, 400);
  }

  // Refuse to publish something the production build would reject. Until now a
  // malformed file was only discovered by the Cloudflare build, after the pull
  // request had already been merged, which is how main went red on 3 December.
  const preflight = preflightIssues(proposal);
  if (preflight.length > 0) {
    return jsonResponse(
      {
        ok: false,
        error: 'preflight_failed',
        message: `This change would break the build, so nothing was published. ${preflight.join(' ')}`,
        issues: preflight,
      },
      400
    );
  }

  const api = `https://api.github.com/repos/${REPO}/git`;
  const headers = ghHeaders(token);

  // 1. Current head of master.
  const refRes = await fetch(`${api}/ref/heads/master`, { headers });
  if (!refRes.ok) return jsonResponse({ ok: false, error: 'github_ref_failed' }, 502);
  const ref = (await refRes.json()) as { object?: { sha?: string } };
  const headSha = ref.object?.sha;
  if (!headSha) return jsonResponse({ ok: false, error: 'github_ref_invalid' }, 502);

  // 2. Base tree of that commit.
  const commitRes = await fetch(`https://api.github.com/repos/${REPO}/commits/${headSha}`, { headers });
  if (!commitRes.ok) return jsonResponse({ ok: false, error: 'github_commit_lookup_failed' }, 502);
  const commit = (await commitRes.json()) as { commit?: { tree?: { sha?: string } } };
  const baseTree = commit.commit?.tree?.sha;
  if (!baseTree) return jsonResponse({ ok: false, error: 'github_tree_invalid' }, 502);

  // 3. Upload each blob, then build a tree that adds/replaces only those paths.
  const treeEntries: TreeEntry[] = [];
  for (const change of proposal.changes) {
    const blobRes = await fetch(`${api}/blobs`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ content: toBase64(change.content), encoding: 'base64' }),
    });
    if (!blobRes.ok) {
      return jsonResponse({ ok: false, error: 'github_blob_failed', message: change.path }, 502);
    }
    const blob = (await blobRes.json()) as { sha?: string };
    if (!blob.sha) return jsonResponse({ ok: false, error: 'github_blob_invalid', message: change.path }, 502);
    treeEntries.push({ path: change.path, mode: '100644', type: 'blob', sha: blob.sha });
  }

  const treeRes = await fetch(`${api}/trees`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ base_tree: baseTree, tree: treeEntries }),
  });
  if (!treeRes.ok) return jsonResponse({ ok: false, error: 'github_tree_failed' }, 502);
  const tree = (await treeRes.json()) as { sha?: string };
  if (!tree.sha) return jsonResponse({ ok: false, error: 'github_tree_invalid' }, 502);

  // 4. Commit, fast-forward master, and open a PR so every AI edit is reviewable.
  const newCommitRes = await fetch(`${api}/commits`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      message: proposal.commitMessage,
      tree: tree.sha,
      parents: [headSha],
    }),
  });
  if (!newCommitRes.ok) return jsonResponse({ ok: false, error: 'github_commit_failed' }, 502);
  const newCommit = (await newCommitRes.json()) as { sha?: string };
  if (!newCommit.sha) return jsonResponse({ ok: false, error: 'github_commit_invalid' }, 502);

  const branch = `studio/ai-${newCommit.sha.slice(0, 7)}-${Date.now().toString(36)}`;
  const branchRes = await fetch(`${api}/refs`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: newCommit.sha }),
  });
  if (!branchRes.ok) return jsonResponse({ ok: false, error: 'github_branch_failed' }, 502);

  const prRes = await fetch(`https://api.github.com/repos/${REPO}/pulls`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      title: `Studio assistant: ${proposal.title}`,
      head: branch,
      base: 'master',
      body: [
        proposal.summary || 'Proposed by the Leo Studio assistant.',
        '',
        '### Files changed',
        ...proposal.changes.map((c) => `- \`${c.path}\` (${byteLength(c.content)} bytes)`),
        '',
        `Requested through Leo Studio by @${session.login}.`,
      ].join('\n'),
    }),
  });

  let prUrl: string | null = null;
  let prNumber: number | null = null;
  if (prRes.ok) {
    const pr = (await prRes.json()) as { html_url?: string; number?: number };
    prUrl = pr.html_url ?? null;
    prNumber = typeof pr.number === 'number' ? pr.number : null;
  }

  await writeAuditLog(
    env,
    session.login,
    'assistant.apply',
    branch,
    `${proposal.title} (${proposal.changes.length} file${proposal.changes.length === 1 ? '' : 's'})`
  );

  return jsonResponse({
    ok: true,
    commit: newCommit.sha,
    branch,
    prUrl,
    prNumber,
    files: proposal.changes.map((c) => c.path),
  });
};
