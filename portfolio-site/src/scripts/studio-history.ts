/**
 * Version history and rollback, as seen from the Studio.
 *
 * Two views in one panel:
 *  - Revisions: what changed, field by field, with a one-click restore.
 *  - Releases: every publish, with its commit and how far it got.
 *
 * The rule that shapes this UI: never restore without showing what will change.
 * A rollback button that fires blind is worse than no button, because the person
 * pressing it cannot tell whether they are undoing one typo or a week of work.
 */

interface RevisionSummary {
  id: string;
  path: string;
  createdAt: string;
  source: string;
  actor: string;
  summary: string | null;
  commit: string | null;
  changes?: Array<{ field: string; before: string | null; after: string | null }>;
  changeCount?: number;
  added?: number;
  removed?: number;
  changed?: number;
  restorable?: boolean;
}

interface Release {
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

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** `portfolio-site/src/data/hero.json` → `hero.json`. */
function shortFile(path: string): string {
  return path.split('/').pop() ?? path;
}

function relativeTime(iso: string): string {
  // D1 returns `YYYY-MM-DD HH:MM:SS` in UTC without a zone marker.
  const normalised = iso.includes('T') ? iso : `${iso.replace(' ', 'T')}Z`;
  const then = new Date(normalised).getTime();
  if (!Number.isFinite(then)) return iso;
  const seconds = Math.round((Date.now() - then) / 1000);
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`;
  if (seconds < 86_400) return `${Math.round(seconds / 3600)} h ago`;
  const days = Math.round(seconds / 86_400);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

const SOURCE_LABEL: Record<string, string> = {
  editor: 'Site Editor',
  assistant: 'Assistant',
  restore: 'Restore',
};

const STATUS_LABEL: Record<string, { text: string; tone: string }> = {
  pending: { text: 'Starting', tone: 'busy' },
  committing: { text: 'Committing', tone: 'busy' },
  committed: { text: 'Building', tone: 'busy' },
  build_running: { text: 'Building', tone: 'busy' },
  live: { text: 'Live', tone: 'ok' },
  failed: { text: 'Failed', tone: 'bad' },
};

function renderChangeLine(change: { field: string; before: string | null; after: string | null }): string {
  const label = escapeHtml(change.field);
  if (change.before === null) {
    return `<li><span class="sh-field">${label}</span> <span class="sh-added">added</span> <code>${escapeHtml(
      change.after ?? ''
    )}</code></li>`;
  }
  if (change.after === null) {
    return `<li><span class="sh-field">${label}</span> <span class="sh-removed">removed</span> <code>${escapeHtml(
      change.before
    )}</code></li>`;
  }
  return `<li>
    <span class="sh-field">${label}</span>
    <span class="sh-before">${escapeHtml(change.before)}</span>
    <span class="sh-arrow" aria-hidden="true">→</span>
    <span class="sh-after">${escapeHtml(change.after)}</span>
  </li>`;
}

export async function renderHistory(panel: HTMLElement): Promise<void> {
  panel.innerHTML = '<h2>History</h2><p class="studio-muted">Reading the history…</p>';

  let view: 'revisions' | 'releases' = 'revisions';

  async function draw(): Promise<void> {
    const res = await fetch(
      view === 'revisions' ? '/api/studio/history' : '/api/studio/history/releases'
    );
    const data = (await res.json().catch(() => null)) as
      | { ok: boolean; revisions?: RevisionSummary[]; releases?: Release[]; dbConnected?: boolean; message?: string }
      | null;

    if (!data?.ok) {
      panel.innerHTML = `<h2>History</h2><div class="studio-alert"><p class="studio-error" style="margin:0;">${
        data?.message ? escapeHtml(data.message) : 'Could not read the history.'
      }</p></div>`;
      return;
    }

    const tabs = `
      <div class="sh-tabs" role="tablist" aria-label="History view">
        <button type="button" role="tab" data-sh-view="revisions" aria-selected="${view === 'revisions'}">Changes</button>
        <button type="button" role="tab" data-sh-view="releases" aria-selected="${view === 'releases'}">Publishing</button>
      </div>`;

    if (view === 'releases') {
      const releases = data.releases ?? [];
      panel.innerHTML = `
        <h2>History</h2>
        ${tabs}
        <p class="studio-muted sh-intro">Every publish, with the commit it produced and how far it got.</p>
        ${releases.length === 0 ? '<p class="studio-muted">Nothing has been published from the Studio yet.</p>' : ''}
        <div class="studio-list">
          ${releases
            .map((release) => {
              const status = STATUS_LABEL[release.status] ?? { text: release.status, tone: 'busy' };
              let paths: string[] = [];
              try {
                paths = JSON.parse(release.paths) as string[];
              } catch {
                paths = [];
              }
              return `<div class="studio-row sh-release">
                <div class="studio-row-head">
                  <div>
                    <strong>${escapeHtml(release.title || 'Content update')}</strong>
                    <span class="sh-badge sh-${status.tone}">${escapeHtml(status.text)}</span>
                  </div>
                  <span class="studio-muted" style="font-size:0.8rem;">${escapeHtml(relativeTime(release.created_at))}</span>
                </div>
                <p class="studio-muted sh-meta">
                  ${escapeHtml(SOURCE_LABEL[release.source] ?? release.source)} · ${release.file_count} file${
                    release.file_count === 1 ? '' : 's'
                  } · ${paths.map((p) => `<code>${escapeHtml(shortFile(p))}</code>`).join(' ')}
                </p>
                ${release.status_detail ? `<p class="studio-muted sh-meta">${escapeHtml(release.status_detail)}</p>` : ''}
                <div class="sh-actions">
                  ${release.commit_sha ? `<code class="sh-sha">${escapeHtml(release.commit_sha.slice(0, 7))}</code>` : ''}
                  ${
                    release.pr_url
                      ? `<a class="studio-btn secondary" href="${escapeHtml(release.pr_url)}" target="_blank" rel="noopener">Open pull request</a>`
                      : ''
                  }
                  ${
                    release.file_count > 0 && release.status !== 'failed'
                      ? `<button type="button" class="studio-btn secondary" data-sh-rollback-release="${escapeHtml(
                          release.id
                        )}">Roll back this release</button>`
                      : ''
                  }
                </div>
              </div>`;
            })
            .join('')}
        </div>
      `;
    } else {
      const revisions = data.revisions ?? [];
      panel.innerHTML = `
        <h2>History</h2>
        ${tabs}
        <p class="studio-muted sh-intro">The previous state of every published file. Restoring puts the old values back exactly.</p>
        ${
          revisions.length === 0
            ? '<p class="studio-muted">No changes recorded yet. The next publish from the Site Editor or the Assistant will appear here.</p>'
            : `<div class="studio-list">
                ${revisions
                  .map(
                    (revision) => `<div class="studio-row sh-revision">
                      <div class="studio-row-head">
                        <div>
                          <strong>${escapeHtml(shortFile(revision.path))}</strong>
                          <span class="sh-badge sh-quiet">${escapeHtml(
                            SOURCE_LABEL[revision.source] ?? revision.source
                          )}</span>
                        </div>
                        <span class="studio-muted" style="font-size:0.8rem;">${escapeHtml(
                          relativeTime(revision.createdAt)
                        )}</span>
                      </div>
                      <p class="studio-muted sh-meta">${escapeHtml(revision.summary ?? 'Changed')}</p>
                      <div class="sh-actions">
                        <button type="button" class="studio-btn secondary" data-sh-inspect="${escapeHtml(revision.id)}">
                          See what changed
                        </button>
                        ${
                          revision.restorable === false
                            ? '<span class="studio-muted sh-note">First version of this file</span>'
                            : `<button type="button" class="studio-btn secondary" data-sh-restore="${escapeHtml(
                                revision.id
                              )}">Restore this version</button>`
                        }
                      </div>
                    </div>`
                  )
                  .join('')}
              </div>`
        }
      `;
    }

    panel.querySelectorAll<HTMLButtonElement>('[data-sh-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        view = btn.dataset.shView === 'releases' ? 'releases' : 'revisions';
        void draw();
      });
    });

    panel.querySelectorAll<HTMLButtonElement>('[data-sh-inspect]').forEach((btn) => {
      btn.addEventListener('click', () => void inspect(btn.dataset.shInspect ?? ''));
    });

    panel.querySelectorAll<HTMLButtonElement>('[data-sh-restore]').forEach((btn) => {
      btn.addEventListener('click', () => void restoreRevision(btn.dataset.shRestore ?? ''));
    });

    panel.querySelectorAll<HTMLButtonElement>('[data-sh-rollback-release]').forEach((btn) => {
      btn.addEventListener('click', () => void rollbackRelease(btn.dataset.shRollbackRelease ?? ''));
    });
  }

  /** Shows the full field diff for one revision, inline. */
  async function inspect(id: string): Promise<void> {
    const res = await fetch('/api/studio/history', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    const data = (await res.json().catch(() => null)) as
      | {
          ok: boolean;
          revision?: {
            path: string;
            changes: Array<{ field: string; before: string | null; after: string | null }>;
            changeCount: number;
            truncated: boolean;
            restorable: boolean;
          };
          message?: string;
        }
      | null;

    const host = panel.querySelector<HTMLElement>(`[data-sh-inspect="${CSS.escape(id)}"]`)?.closest('.sh-revision');
    if (!host) return;

    host.querySelector('.sh-diff')?.remove();

    if (!data?.ok || !data.revision) {
      host.insertAdjacentHTML(
        'beforeend',
        `<div class="sh-diff studio-alert"><p class="studio-error" style="margin:0;">${escapeHtml(
          data?.message ?? 'Could not read that revision.'
        )}</p></div>`
      );
      return;
    }

    const { revision } = data;
    host.insertAdjacentHTML(
      'beforeend',
      `<div class="sh-diff">
        <p class="sh-diff-title">${revision.changeCount} field${
          revision.changeCount === 1 ? '' : 's'
        } changed in <code>${escapeHtml(shortFile(revision.path))}</code></p>
        <ul class="sh-changes">${revision.changes.map(renderChangeLine).join('')}</ul>
        ${
          revision.truncated
            ? `<p class="studio-muted sh-note">Showing the first ${revision.changes.length} of ${revision.changeCount} changes.</p>`
            : ''
        }
      </div>`
    );
  }

  /** Confirms, then restores one file, then says whether it worked. */
  async function restoreRevision(id: string): Promise<void> {
    // A dry run first: the confirmation states exactly what will be written.
    const preview = await fetch('/api/studio/history/restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ revisionId: id, dryRun: true }),
    });
    const previewData = (await preview.json().catch(() => null)) as
      | { ok: boolean; files?: Array<{ path: string; changed: boolean }>; message?: string }
      | null;

    if (!previewData?.ok) {
      showBanner(previewData?.message ?? 'That version cannot be restored.', 'error');
      return;
    }

    const files = previewData.files ?? [];
    const confirmed = window.confirm(
      `Restore ${files.map((file) => shortFile(file.path)).join(', ')} to the version before the change?\n\n` +
        `The current content is kept in history, so this can be undone.\n\nThe site updates in about two minutes.`
    );
    if (!confirmed) return;

    const res = await fetch('/api/studio/history/restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ revisionId: id }),
    });
    const data = (await res.json().catch(() => null)) as
      | { ok: boolean; message?: string; error?: string; conflicts?: string[] }
      | null;

    if (!res.ok || !data?.ok) {
      showBanner(
        data?.message ??
          (data?.error === 'conflict'
            ? 'A newer version exists. Open the Site Editor to compare, then restore with force if you are sure.'
            : 'The restore did not complete.'),
        'error'
      );
      return;
    }

    showBanner(data.message ?? 'Restored. It will be live shortly.', 'ok');
    void draw();
  }

  /** Rolls a whole release back after a dry run and a confirmation. */
  async function rollbackRelease(id: string): Promise<void> {
    const preview = await fetch('/api/studio/history/restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ releaseId: id, dryRun: true }),
    });
    const previewData = (await preview.json().catch(() => null)) as
      | { ok: boolean; files?: Array<{ path: string }>; message?: string }
      | null;

    if (!previewData?.ok) {
      showBanner(previewData?.message ?? 'That release cannot be rolled back.', 'error');
      return;
    }

    const files = (previewData.files ?? []).map((file) => shortFile(file.path));
    if (!window.confirm(`Roll back ${files.length} file(s) to the state before this release?\n\n${files.join('\n')}`)) {
      return;
    }

    const res = await fetch('/api/studio/history/restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ releaseId: id }),
    });
    const data = (await res.json().catch(() => null)) as { ok: boolean; message?: string } | null;
    showBanner(data?.message ?? (res.ok ? 'Rolled back.' : 'The rollback did not complete.'), res.ok ? 'ok' : 'error');
    void draw();
  }

  /** A dismissible banner at the top of the panel, so results are never silent. */
  function showBanner(message: string, tone: 'ok' | 'error'): void {
    panel.querySelector('[data-sh-banner]')?.remove();
    const banner = document.createElement('div');
    banner.dataset.shBanner = 'true';
    banner.className = `studio-alert sh-banner is-${tone}`;
    banner.innerHTML = `<p class="${tone === 'ok' ? 'studio-muted' : 'studio-error'}" style="margin:0;">${escapeHtml(
      message
    )}</p>`;
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'sh-banner-close';
    close.setAttribute('aria-label', 'Dismiss');
    close.textContent = '×';
    close.addEventListener('click', () => banner.remove());
    banner.appendChild(close);
    panel.prepend(banner);
  }

  void draw();
}
