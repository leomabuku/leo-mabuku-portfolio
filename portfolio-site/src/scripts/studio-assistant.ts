import { bindStudioBrowser } from './studio-browser';
import { openProposalPreview } from './studio-proposal-preview';
import { renderAssistantMarkdown, downloadArtifact, type TextArtifact } from './studio-markdown';
import { bindAssistantMemory } from './studio-assistant-memory';
/**
 * Leo Studio assistant panel.
 * Talks to /api/studio/ai/* and renders a chat transcript plus a reviewable
 * proposal card. Nothing reaches master without an explicit publish click.
 */

interface ProposedChange {
  path: string;
  content: string;
}

interface Proposal {
  title?: string;
  summary?: string;
  commitMessage?: string;
  changes: ProposedChange[];
}

interface ModelOption {
  id: string;
  label: string;
  provider: string;
  model: string;
  free: boolean;
  optIn?: boolean;
  expiresAt?: string;
  used: number;
  dailyQuota: number | null;
  /** Day unless the provider caps per calendar month (Cohere's trial key). */
  quotaWindow?: 'day' | 'month';
  exhausted: boolean;
  providerAttempts?: number;
  failedAttempts?: number;
  successfulAttempts?: number;
  averageLatencyMs?: number | null;
  telemetryAvailable?: boolean;
  lastProviderError?: string | null;
  lastProviderErrorAt?: string | null;
}

/** A file Leo attached to a message: an image to look at, or text to read. */
interface Attachment {
  name: string;
  type: string;
  /** Base64 payload, no data: prefix. */
  data: string;
  bytes: number;
  previewUrl?: string;
}

/**
 * The four jobs the assistant can be asked to do. The server decides what each
 * one may do; this list only names them for the picker.
 */
interface ModeOption {
  id: string;
  label: string;
  blurb: string;
  canChange: boolean;
}

/** What the answer was built on, so a reply cannot look grounded when it is not. */
interface Evidence {
  files: Array<{ path: string; why: string; truncated: boolean }>;
  commit: string | null;
  usedMap: boolean;
  analytics: { days: number } | null;
  problems: string[];
}

interface ChatEntry {
  role: 'user' | 'assistant';
  content: string;
  /** Which model actually answered. */
  answeredBy?: string;
  /** True when the first choice failed and another model took over. */
  fellBack?: boolean;
  proposal?: Proposal | null;
  /** Menu items the answer ends with, offered rather than performed. */
  suggestions?: Array<{ label: string; detail: string; impact: 'high' | 'medium' | 'low' }>;
  /** The real page this change affects, so the preview shows the site, not a diff. */
  preview?: { route: string; fields: Array<{ label: string; before: string; after: string }> } | null;
  applied?: { prUrl: string | null; prNumber: number | null; files: string[] };
  error?: string;
  hint?: string;
  attachments?: Attachment[];
  /** What the optional web lookup did, so a failed search is never silent. */
  searched?: { ran: boolean; query: string; results: number; error?: string } | null;
  /** Where the answer came from. */
  evidence?: Evidence | null;
  /** Something the server wants Leo to know about this answer, e.g. a mode clash. */
  notice?: string | null;
  mode?: string;
  routing?: { reason: string };
  artifacts?: TextArtifact[];
  imageRequest?: { prompt: string } | null;
  generatedImage?: { url: string; name: string };
  live?: Array<{ url: string; checkedAt: string; ok: boolean; error?: string }>;
  toolReads?: Array<{ type: string; target: string; page?: { ok: boolean; checkedAt: string; provider?: string; attempts?: Array<{ provider: string; status: string }>; browserMs?: number } }>;
  /** Structured recommendations from an analysis, ready to be saved. */
  findings?: Array<{ title: string; evidence?: string; impact?: string; confidence?: string; source?: string }>;
  /** Set once they have been saved, so the button does not invite a duplicate. */
  findingsSaved?: number;
  /** What the recommendation store refused, kept with the answer rather than a toast. */
  findingsSkipped?: string;
}

const MODE_KEY = 'studio-ai-mode-v2';

const MODE_FALLBACK: ModeOption[] = [
  { id: 'research', label: 'Research', blurb: 'Read the repository and answer. Cannot change anything.', canChange: false },
  { id: 'analysis', label: 'Analysis', blurb: 'Read the data and the code, explain what it means. Cannot change anything.', canChange: false },
  { id: 'planning', label: 'Planning', blurb: 'Work out the steps and the risks. Cannot change anything.', canChange: false },
  { id: 'implement', label: 'Implementation', blurb: 'Propose file changes for you to review and publish.', canChange: true },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Puts an image into public/uploads and returns its site path, or null. */
async function uploadImage(base64: string, filename: string): Promise<string | null> {
  try {
    const res = await fetch('/api/studio/media/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename, data: base64 }),
    });
    const data = (await res.json().catch(() => null)) as { ok?: boolean; url?: string } | null;
    return res.ok && data?.ok && data.url ? data.url : null;
  } catch {
    return null;
  }
}

const SUGGESTIONS = [
  'Suggest improvements to my homepage',
  'Research current web development trends',
  'Help me plan a new technical note',
  'Review the SmartWater case study',
];

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function prettyPath(path: string): string {
  return path.replace('portfolio-site/src/data/', 'data/').replace('portfolio-site/src/pages/', 'pages/');
}

function diffStats(content: string): { lines: number; bytes: number } {
  const bytes = new TextEncoder().encode(content).length;
  return { lines: content.split('\n').length, bytes };
}


/**
 * Turns a proposed JSON file into the same markup the public site renders, so
 * Leo can check the words in context before anything is sent to GitHub. Only
 * the shapes the assistant may write are handled; anything else falls back to
 * the raw diff.
 */
export interface AssistantHandle {
  mount(container: HTMLElement): Promise<void>;
  continueBuild(id: string): void;
}

export function createAssistant(): AssistantHandle {
  const entries: ChatEntry[] = [];
  let sessionId: string = crypto.randomUUID();
  let taskId: string | undefined;
  let library: { refresh(): Promise<void> } | null = null;
  let busy = false;
  let webMode = 'auto';
  let snapshotId: string | undefined;
  let handoffId: string | undefined;
  let browser: ReturnType<typeof bindStudioBrowser> | undefined;
  let draft = '';
  let activeContainer: HTMLElement | null = null;
  let pagesController: AbortController | undefined;
  /** Staged files for the next message. */
  let pending: Attachment[] = [];
  interface ProviderOption {
    provider: string;
    label: string;
    model: string;
    models: string[];
  }

  let status: {
    configured: boolean;
    provider: string | null;
    model: string | null;
    canPublish: boolean;
    available?: ProviderOption[];
    models?: ModelOption[];
    keys?: { present: string[]; missing: string[]; unexpected: string[] };
    workersAi?: { bound: boolean; name: string | null };
  } = { configured: false, provider: null, model: null, canPublish: false };

  const SELECTION_KEY = 'studio-ai-selection-v2';
  const FAILED_KEY = 'studio-ai-failed';
  const FAILED_TTL = 30 * 60 * 1000;

  /** Models that answered with an error recently, with the reason. */
  function readFailed(): Record<string, { at: number; reason: string }> {
    try {
      const raw = localStorage.getItem(FAILED_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw) as Record<string, { at?: unknown; reason?: unknown }>;
      const now = Date.now();
      const out: Record<string, { at: number; reason: string }> = {};
      for (const [id, value] of Object.entries(parsed)) {
        const at = typeof value?.at === 'number' ? value.at : 0;
        if (now - at < FAILED_TTL) out[id] = { at, reason: String(value?.reason ?? 'failed') };
      }
      return out;
    } catch {
      return {};
    }
  }

  function rememberFailure(id: string, reason: string) {
    const failed = readFailed();
    failed[id] = { at: Date.now(), reason };
    try {
      localStorage.setItem(FAILED_KEY, JSON.stringify(failed));
    } catch {
      /* storage disabled: the badge just does not persist */
    }
  }

  function clearFailure(id: string) {
    const failed = readFailed();
    if (!(id in failed)) return;
    delete failed[id];
    try {
      localStorage.setItem(FAILED_KEY, JSON.stringify(failed));
    } catch {
      /* ignore */
    }
  }

  function readSelection(): { provider: string | null; model: string | null } {
    try {
      const raw = localStorage.getItem(SELECTION_KEY);
      if (!raw) return { provider: null, model: null };
      const parsed = JSON.parse(raw) as { provider?: unknown; model?: unknown };
      return {
        provider: typeof parsed.provider === 'string' ? parsed.provider : null,
        model: typeof parsed.model === 'string' ? parsed.model : null,
      };
    } catch {
      return { provider: null, model: null };
    }
  }

  function saveSelection(next: { provider: string | null; model: string | null }) {
    try {
      localStorage.setItem(SELECTION_KEY, JSON.stringify(next));
    } catch {
      /* private mode or storage disabled: selection just does not persist */
    }
  }

  // Remembered across reloads so a provider choice sticks.
  let selection = readSelection();

  /** The job this conversation is doing. Implementation by default, as before. */
  let mode = (() => {
    try {
      const stored = localStorage.getItem(MODE_KEY);
      return MODE_FALLBACK.some((entry) => entry.id === stored) ? String(stored) : 'auto';
    } catch {
      return 'auto';
    }
  })();

  let modes: ModeOption[] = MODE_FALLBACK;

  function modeSpec(): ModeOption {
    return modes.find((entry) => entry.id === mode) ?? { id: 'auto', label: 'Auto', blurb: 'Auto selects the mode and best eligible free model for each request. Publishing always needs your approval.', canChange: false };
  }

  function setMode(next: string) {
    if (next !== 'auto' && !modes.some((entry) => entry.id === next)) return;
    mode = next;
    try {
      localStorage.setItem(MODE_KEY, mode);
    } catch {
      /* storage disabled: the choice just does not persist */
    }
  }

  /**
   * Findings, as rows that can be kept.
   *
   * The findings come back structured so they can be saved as recommendations
   * rather than retyped from prose. Saving is the only action here, and it is
   * explicit: an analysis never writes to the recommendation list on its own.
   */
  function renderFindings(entry: ChatEntry, index: number): string {
    const findings = entry.findings ?? [];
    if (findings.length === 0) return '';
    if (entry.findingsSaved !== undefined) {
      return `<p class="studio-muted" style="margin:0.6rem 0 0;font-size:0.82rem;">Saved ${entry.findingsSaved} recommendation${
        entry.findingsSaved === 1 ? '' : 's'
      } to the Recommendations tab in Analytics.${entry.findingsSkipped ? ` ${escapeHtml(entry.findingsSkipped)}` : ''}</p>`;
    }
    return `
      <div class="studio-findings" data-findings="${index}">
        <p class="studio-eyebrow" style="margin:0 0 0.4rem;">Recommendations from this analysis</p>
        <ol style="margin:0;padding-left:1.2rem;font-size:0.86rem;">
          ${findings
            .map(
              (finding) =>
                `<li style="margin-bottom:0.3rem;">${escapeHtml(finding.title)}${
                  finding.evidence ? `<span class="studio-muted"> ${escapeHtml(finding.evidence)}</span>` : ''
                } <span class="studio-badge">${escapeHtml(finding.impact ?? 'medium')} impact</span></li>`
            )
            .join('')}
        </ol>
        <button type="button" class="studio-btn secondary" data-save-findings="${index}" style="margin-top:0.6rem;font-size:0.78rem;padding:0.3rem 0.6rem;">
          Keep these as recommendations
        </button>
        <span class="studio-muted" data-findings-status="${index}" style="font-size:0.78rem;margin-left:0.5rem;"></span>
      </div>`;
  }

  /** How the answer was grounded, as one quiet line plus any gaps. */
  function renderEvidence(entry: ChatEntry): string {
    const evidence = entry.evidence;
    if (!evidence) return '';
    const bits: string[] = [];
    if (evidence.files.length > 0) {
      bits.push(
        `Read ${evidence.files.length} file${evidence.files.length === 1 ? '' : 's'}${evidence.commit ? ` at ${escapeHtml(evidence.commit.slice(0, 7))}` : ''}`
      );
    } else if (evidence.usedMap) {
      bits.push('No repository files used');
    }
    if (evidence.analytics) bits.push(`Leo Studio analytics, last ${evidence.analytics.days} days`);
    const problems = evidence.problems.length
      ? `<p class="studio-evidence-gap">${evidence.problems.map((problem) => escapeHtml(problem)).join(' ')}</p>`
      : '';
    const fileList = evidence.files.length
      ? `<ul class="studio-evidence-files">${evidence.files
          .map(
            (file) =>
              `<li><code>${escapeHtml(file.path)}</code>${file.why ? ` <span class="studio-muted">${escapeHtml(file.why)}</span>` : ''}${
                file.truncated ? ' <span class="studio-badge">truncated</span>' : ''
              }</li>`
          )
          .join('')}</ul>`
      : '';
    if (bits.length === 0 && !problems) return '';
    return `
      <details class="studio-evidence">
        <summary><i class="ph ph-magnifying-glass" aria-hidden="true"></i> ${escapeHtml(bits.join(' · ') || 'What was read')}</summary>
        ${fileList}
        ${problems}
      </details>`;
  }

  function renderProposal(entry: ChatEntry, index: number): string {
    const proposal = entry.proposal;
    if (!proposal) return '';
    const files = proposal.changes || [];
    // An empty proposal is not an action; the reply text already explains why.
    if (files.length === 0) return '';

    const applied = entry.applied;
    const body = files
      .map((change, fileIndex) => {
        const stats = diffStats(change.content);
        const open = false; // Rendered preview comes first; files remain inspectable.
        return `
        <details class="studio-diff" ${open ? 'open' : ''}>
          <summary>
            <span class="studio-diff-path">${escapeHtml(prettyPath(change.path))}</span>
            <span class="studio-diff-meta">${stats.lines} lines · ${stats.bytes} bytes</span>
          </summary>
          <pre class="studio-diff-body"><code>${escapeHtml(change.content.slice(0, 12000))}${
            change.content.length > 12000 ? '\n… truncated in preview' : ''
          }</code></pre>
        </details>`;
      })
      .join('');

    const previewBlock = `<div class="studio-proposal-preview-action"><button type="button" class="studio-btn secondary" data-render-proposal="${index}"><i class="ph ph-eye" aria-hidden="true"></i> Preview change</button><small>See unpublished hero edits in the real site layout. Other files need the Cloudflare PR build.</small></div>`;

    return `
      <div class="studio-proposal" data-proposal="${index}">
        <div class="studio-proposal-head">
          <div>
            <p class="studio-eyebrow" style="margin:0 0 0.35rem;">Proposed change</p>
            <strong>${escapeHtml(proposal.title || 'Site update')}</strong>
          </div>
          <span class="studio-badge ${applied ? 'ok' : ''}">${
            applied ? 'Sent to GitHub' : `${files.length} file${files.length === 1 ? '' : 's'}`
          }</span>
        </div>
        ${proposal.summary ? `<p class="studio-muted" style="margin:0.6rem 0 0.85rem;font-size:0.88rem;">${escapeHtml(proposal.summary)}</p>` : ''}
        ${previewBlock}
        ${body}
        <p class="studio-muted" style="margin:0.85rem 0 0;font-size:0.8rem;">${
          applied
            ? applied.prUrl
              ? `Opened pull request #${applied.prNumber ?? '?'} · Cloudflare Pages will preview it before merge.`
              : 'Committed to a branch. Open GitHub to review it.'
            : 'Review the files above. Publishing creates a branch and pull request on GitHub, never a direct push to master.'
        }</p>
        <div style="display:flex;gap:0.6rem;align-items:center;flex-wrap:wrap;margin-top:0.9rem;">
          ${
            applied
              ? `<a class="studio-btn secondary" href="${escapeHtml(applied.prUrl || 'https://github.com/leomabuku/leo-mabuku-portfolio/pulls')}" target="_blank" rel="noopener">${applied.prUrl ? 'Open pull request' : 'Open GitHub'}</a>${applied.prNumber ? `<button type="button" class="studio-btn secondary" data-pr-build="${index}">Preview PR build</button>` : ''}`
              : `<button type="button" class="studio-btn" data-apply="${index}" ${status.canPublish ? '' : 'disabled'}>${
                  status.canPublish ? 'Send to GitHub as PR' : 'Add GITHUB_TOKEN to publish'
                }</button>
                 <button type="button" class="studio-btn secondary" data-refine="${index}">Ask for a tweak</button>`
          }
          <span class="studio-muted" data-apply-status="${index}" role="status" style="font-size:0.82rem;"></span>
        </div>
      </div>`;
  }

  /**
   * Whether the repository map is present, and whether it still matches master.
   *
   * The assistant reads files through this map, so a stale or absent map changes
   * what an answer is worth. It says so here rather than in a settings page nobody
   * opens, and offers the rebuild next to the warning.
   */
  async function refreshMapStatus(container: HTMLElement) {
    const target = container.querySelector<HTMLElement>('[data-map-status]');
    if (!target) return;
    target.textContent = 'Checking the repository map…';
    try {
      const res = await fetch('/api/studio/repo-map');
      const data = (await res.json().catch(() => null)) as
        | {
            ok: boolean;
            built?: boolean;
            message?: string;
            commit?: string;
            head?: string | null;
            stale?: boolean | null;
            staleReason?: string | null;
            counts?: Record<string, number>;
            read?: number | null;
          }
        | null;
      if (!data?.ok) {
        target.textContent = 'The repository map could not be checked, so answers about the code may be limited.';
        return;
      }
      if (!data.built) {
        target.innerHTML = `No repository map yet, so answers about the code are limited. <button type="button" class="studio-btn secondary" data-map-build style="font-size:0.76rem;padding:0.2rem 0.5rem;">Build it</button>`;
        target.querySelector<HTMLButtonElement>('[data-map-build]')?.addEventListener('click', () => void buildMap(container));
        return;
      }
      const total = Object.values(data.counts ?? {}).reduce((sum, count) => sum + count, 0);
      const head = data.commit ? data.commit.slice(0, 7) : 'unknown';
      if (data.stale === true) {
        target.innerHTML = `Repository map is out of date: built at <code>${escapeHtml(head)}</code>, master is at <code>${escapeHtml(
          (data.head ?? '').slice(0, 7)
        )}</code>. ${escapeHtml(data.staleReason ?? '')} <button type="button" class="studio-btn secondary" data-map-build style="font-size:0.76rem;padding:0.2rem 0.5rem;">Rebuild</button>`;
        target.querySelector<HTMLButtonElement>('[data-map-build]')?.addEventListener('click', () => void buildMap(container));
        return;
      }
      if (data.stale === null) {
        target.textContent = `Repository map built at ${head} (${total} files). Could not check master, so it is not known whether this is current.`;
        return;
      }
      target.textContent = `Repository map is current at ${head} (${total} files).`;
    } catch {
      target.textContent = 'The repository map could not be checked, so answers about the code may be limited.';
    }
  }

  async function buildMap(container: HTMLElement) {
    const target = container.querySelector<HTMLElement>('[data-map-status]');
    if (target) target.textContent = 'Reading the file list and source from GitHub… this takes a moment.';
    try {
      const res = await fetch('/api/studio/repo-map', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; message?: string; read?: number } | null;
      if (!res.ok || !data?.ok) {
        if (target) target.textContent = data?.message || 'The map could not be built.';
        return;
      }
      addNotice(container, `Repository map built from ${data.read ?? 0} source files.`, 'ok');
    } catch {
      if (target) target.textContent = 'The map could not be built: the request failed.';
      return;
    }
    await refreshMapStatus(container);
  }

  /** The four modes, with the note that matters: what the current one may not do. */
  function renderModeBar(container: HTMLElement) {
    const bar = container.querySelector<HTMLElement>('[data-assistant-modes]');
    const hint = container.querySelector<HTMLElement>('[data-assistant-mode-hint]');
    const input = container.querySelector<HTMLTextAreaElement>('[data-assistant-input]');
    if (!bar) return;
    bar.innerHTML = `<label><span class="studio-muted">Mode</span><select data-assistant-mode aria-label="Assistant mode"><option value="auto" ${mode === 'auto' ? 'selected' : ''}>Auto</option>${modes.map(entry => `<option value="${escapeHtml(entry.id)}" ${mode === entry.id ? 'selected' : ''}>${escapeHtml(entry.label)}</option>`).join('')}</select></label>`;
    bar.querySelector<HTMLSelectElement>('[data-assistant-mode]')!.disabled = busy;
    bar.querySelector<HTMLSelectElement>('[data-assistant-mode]')!.onchange = event => {
      if (busy) return;
      setMode((event.target as HTMLSelectElement).value); renderModeBar(container);
    };
    if (hint) {
      const spec = modeSpec();
      hint.textContent = spec.canChange
        ? spec.blurb
        : `${spec.blurb} Changes are refused by the server, not just by the prompt.`;
    }
    if (input) {
      input.placeholder = mode === 'auto' ? 'Message your assistant…' : modeSpec().canChange
        ? 'Ask for a change, for example: rewrite the SmartWater summary in one clearer sentence.'
        : 'Ask a question, for example: where does the contact form send submissions?';
    }
  }

  function renderChat(): string {
    if (entries.length === 0) {
      return `
        <div class="studio-assistant-empty">
          <div class="studio-agent-mark" aria-hidden="true"><i class="ph ph-sparkle"></i></div>
          <h3>What are we working on?</h3>
          <p class="studio-muted">Explore an idea, research the web or improve your site.<br>Changes always come back to you for review.</p>
          <div class="studio-suggestions">
            ${SUGGESTIONS.map((s) => `<button type="button" data-suggestion="${escapeHtml(s)}">${escapeHtml(s)}</button>`).join('')}
          </div>
        </div>`;
    }

    return entries
      .map((entry, index) => {
        if (entry.role === 'user') {
          return `<div class="studio-msg user"><div class="studio-msg-body">${escapeHtml(entry.content)}</div></div>`;
        }
        return `
          <div class="studio-msg assistant">
            <div class="studio-msg-body">
              ${entry.content ? `<div class="studio-markdown">${renderAssistantMarkdown(entry.content)}</div>` : ''}
              <details class="studio-response-details"><summary>Sources & run details${(entry.live ?? []).some(p => !p.ok) || entry.evidence?.problems.length ? ' · check gaps' : ''}</summary>${entry.mode ? `<p class="studio-answered-by">${escapeHtml(entry.mode)}${entry.routing ? ` · ${escapeHtml(entry.routing.reason)}` : ''}</p>` : ''}
              ${(entry.live ?? []).map(page => `<p class="studio-source-read">${page.ok ? 'Checked' : 'Could not read'} ${escapeHtml(page.url)} · ${escapeHtml(page.checkedAt)}${page.error ? ' · ' + escapeHtml(page.error) : ''}</p>`).join('')}
              ${(entry.toolReads ?? []).map(read => `<p class="studio-source-read">${escapeHtml(read.type)}: ${escapeHtml(read.target)}${read.page ? ' · ' + escapeHtml(read.page.provider ?? 'reader') + ' · ' + escapeHtml(read.page.checkedAt) + (!read.page.ok ? ' (read failed)' : '') + (read.page.attempts ?? []).map(a => ' · ' + escapeHtml(a.provider) + ': ' + escapeHtml(a.status)).join('') + (read.page.browserMs ? ' · ' + escapeHtml(String(read.page.browserMs)) + ' browser ms reported' : '') : ''}</p>`).join('')}
              ${entry.answeredBy ? `<p class="studio-answered-by"><i class="ph ph-cpu" aria-hidden="true"></i> ${escapeHtml(entry.answeredBy)}${entry.fellBack ? ' · answered after switching from a model that did not respond' : ''}</p>` : ''}
              ${
                entry.searched
                  ? `<p class="studio-answered-by"><i class="ph ph-globe" aria-hidden="true"></i> ${
                      entry.searched.ran
                        ? `Searched the web for “${escapeHtml(entry.searched.query)}” (${entry.searched.results} results)`
                        : `Web search did not run (${escapeHtml(entry.searched.error || 'unavailable')}), so this is from what the model already knows`
                    }</p>`
                  : ''
              }
              ${renderEvidence(entry)}</details>
              ${entry.error ? `<div class="studio-alert"><p class="studio-error" style="margin:0;">${escapeHtml(entry.error)}</p>${entry.hint ? `<p class="studio-muted" style="margin:0.5rem 0 0;font-size:0.84rem;">${escapeHtml(entry.hint)}</p>` : ''}</div>` : ''}
              ${
                entry.notice
                  ? `<p class="studio-notice is-info" style="margin:0.6rem 0 0;">${escapeHtml(entry.notice)}</p>`
                  : ''
              }

              ${(entry.artifacts ?? []).map((a, ai) => `<button type="button" class="studio-btn secondary" data-artifact="${index}:${ai}">Download ${escapeHtml(a.name)} (${escapeHtml(a.format)})</button>`).join('')}
              ${entry.imageRequest ? `<div class="studio-image-request"><p>Image brief: ${escapeHtml(entry.imageRequest.prompt)}</p><button type="button" class="studio-btn secondary" data-generate-image="${index}">Generate image with Workers AI</button><small>Uses your Workers AI allocation. If your account allows paid overage, charges may apply. Generated media is not placed on a page.</small><p role="status" data-image-status="${index}"></p></div>` : ''}
              ${entry.generatedImage ? `<figure><img class="studio-generated-image" src="${escapeHtml(entry.generatedImage.url)}" alt="AI-generated image from the requested brief"/><figcaption>AI-generated · <a href="${escapeHtml(entry.generatedImage.url)}" download="${escapeHtml(entry.generatedImage.name)}">Download image</a></figcaption></figure>` : ''}

              ${renderFindings(entry, index)}
              ${renderPreview(entry, index)}
              ${renderSuggestions(entry, index)}
              ${renderProposal(entry, index)}
            </div>
          </div>`;
      })
      .join('');
  }

  /**
   * What a visitor would actually see.
   *
   * A diff is not a preview: it shows the file, not the effect. This frames the
   * real page beside the changed wording, so a decision is made on the site rather
   * than on the source. The page is loaded in an iframe to the same origin, so it
   * is the site itself — not a mock the client invented.
   */
  function renderPreview(entry: ChatEntry, index: number): string {
    const preview = entry.preview;
    if (!preview || entry.proposal) return '';
    const route = preview.route || '/';

    const fields = preview.fields
      .map(
        (field) => `
        <div class="pv-change">
          <span class="pv-change-label">${escapeHtml(field.label)}</span>
          ${field.before ? `<p class="pv-before"><span>Now</span> ${escapeHtml(field.before)}</p>` : ''}
          <p class="pv-after"><span>After</span> ${escapeHtml(field.after)}</p>
        </div>`
      )
      .join('');

    return `
      <div class="studio-preview" data-preview="${index}">
        <div class="studio-preview-head">
          <p class="studio-eyebrow" style="margin:0;">Published page comparison</p>
          <div class="studio-preview-tools">
            <button type="button" class="studio-btn secondary" data-preview-width="phone" aria-pressed="false">Phone</button>
            <button type="button" class="studio-btn secondary" data-preview-width="desktop" aria-pressed="true">Desktop</button>
            <a class="studio-plain-link" href="${escapeHtml(route)}" target="_blank" rel="noopener" style="font-size:0.78rem;">Open the page</a>
          </div>
        </div>
        <div class="studio-preview-body">
          <div class="studio-preview-frame" data-preview-frame data-mode="desktop">
            <iframe src="${escapeHtml(route)}" title="Preview of ${escapeHtml(route)}" loading="lazy" sandbox="allow-same-origin"></iframe>
          </div>
          <div class="studio-preview-fields">${fields || '<p class="studio-muted" style="font-size:0.82rem;margin:0;">No wording changes to compare.</p>'}</div>
        </div>
        <p class="studio-muted" style="margin:0.5rem 0 0;font-size:0.78rem;">
          The frame shows the live ${escapeHtml(route)} as it is published now. The wording below is what this change would put there;
          nothing has been published, and the page itself is unchanged until you do.
        </p>
      </div>`;
  }

  /**
   * Offers, not actions.
   *
   * A read-only answer that ends with "you could do X" makes Leo retype X into a
   * new message. These turn each offer into a click that asks for it properly, in
   * Implementation mode, where a preview and an undoable publish exist.
   */
  function renderSuggestions(entry: ChatEntry, index: number): string {
    const list = entry.suggestions ?? [];
    if (list.length === 0) return '';
    return `
      <div class="studio-suggestions is-menu" data-suggestions="${index}">
        <p class="studio-muted" style="margin:0 0 0.4rem;font-size:0.8rem;">I could do one of these. Pick one and I will prepare it for review:</p>
        ${list
          .map(
            (s, i) => `
          <button type="button" class="studio-suggestion" data-suggestion-index="${i}" data-suggestion-label="${escapeHtml(s.label)}">
            <strong>${escapeHtml(s.label)}</strong>
            ${s.detail ? `<span>${escapeHtml(s.detail)}</span>` : ''}
            <em data-impact="${escapeHtml(s.impact)}">${escapeHtml(s.impact)} impact</em>
          </button>`
          )
          .join('')}
      </div>`;
  }

  /** Short inline status above the composer, so failures are never bare. */
  function addNotice(container: HTMLElement, message: string, tone: 'info' | 'ok' | 'error' = 'info') {
    const tray = container.querySelector<HTMLElement>('[data-assistant-tray]');
    if (!tray) return;
    tray.hidden = false;
    const note = document.createElement('p');
    note.className = `studio-notice is-${tone}`;
    note.textContent = message;
    tray.appendChild(note);
    window.setTimeout(() => note.remove(), tone === 'error' ? 12000 : 7000);
  }

  async function postChat(container: HTMLElement) {
    const res = await fetch('/api/studio/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: selection.provider ?? undefined,
        model: selection.model ?? undefined,
        mode, sessionId, taskId, webMode, snapshotId, handoffId,
        messages: entries
          .filter((e) => !e.applied)
          .slice(-10)
          .map((e) => ({ role: e.role, content: e.content || (e.proposal ? `Proposed: ${e.proposal.title}` : '') })),
        // Only the last turn's files travel: older base64 would blow the body size.
        attachments: (entries[entries.length - 1]?.attachments ?? [])
          .slice(0, 3)
          .map((a) => ({ name: a.name, type: a.type, data: a.data })),
      }),
    });
    const data = (await res.json().catch(() => null)) as
      | {
          ok: boolean;
          reply?: string;
          proposal?: Proposal | null;
          message?: string;
          hint?: string | null;
          error?: string;
          provider?: string;
          model?: string;
          label?: string;
          fellBack?: boolean;
          search?: { ran: boolean; query: string; results: number; error?: string } | null;
          mode?: { id: string; label: string; canChange: boolean };
          routing?: ChatEntry['routing']; artifacts?: TextArtifact[]; imageRequest?: ChatEntry['imageRequest']; live?: ChatEntry['live']; toolReads?: ChatEntry['toolReads'];
          learnedPreference?: { text: string } | null;
          evidence?: Evidence;
          notice?: string | null;
          findings?: ChatEntry['findings'];
          suggestions?: ChatEntry['suggestions'];
          preview?: ChatEntry['preview'];
        }
      | null;

    if (!res.ok || !data?.ok) {
      const where = data?.provider && data?.model ? ` (${data.provider} · ${data.model})` : '';
      // Remember the failure against the chosen model so the picker can show it.
      if (selection.model) rememberFailure(selection.model, data?.message || `HTTP ${res.status}`);
      entries.push({
        role: 'assistant',
        content: '',
        error: data?.message
          ? `${data.message}${where}`
          : `The assistant could not answer (${data?.error || res.status}).`,
        hint: data?.hint ?? undefined,
      });
      return;
    }
    snapshotId = undefined; handoffId = undefined;
    if (data.learnedPreference) addNotice(container, `Preference remembered: ${data.learnedPreference.text}. Manage or forget it in Settings.`, 'ok');
    if (selection.model) clearFailure(selection.model);

    entries.push({
      role: 'assistant',
      content: data.reply || 'Here is what I would change.',
      answeredBy: data.label || data.model,
      fellBack: Boolean(data.fellBack),
      proposal: data.proposal ?? null,
      searched: data.search ?? null,
      evidence: data.evidence ?? null,
      notice: data.notice ?? null,
      findings: data.findings ?? [],
      suggestions: data.suggestions ?? [],
      preview: data.preview ?? null,
      mode: data.mode?.id ?? mode,
      routing: data.routing, artifacts: data.artifacts ?? [], imageRequest: data.imageRequest, live: data.live, toolReads: data.toolReads,
    });
    void container;
  }

  async function send(container: HTMLElement, text: string) {
    if (busy) return;
    const attachments = pending;
    const images = attachments.filter((a) => a.type.startsWith('image/'));
    if (!text.trim() && attachments.length === 0) return;

    busy = true;
    entries.push({
      role: 'user',
      content: text.trim() || (images.length ? 'Replace the hero portrait with this image.' : 'Use the attached file.'),
      attachments,
    });
    pending = []; draft = '';
    render(container, true);
    try {
      await postChat(container);
    } catch { entries.push({ role: 'assistant', content: '', error: 'The request was interrupted. Your message is still here. Please retry.', hint: 'If this repeats, run Test connection from the conversations sidebar.' });
    } finally {
      busy = false;
      render(container); renderModeBar(container); renderPicker(container);
      void library?.refresh();
      void browser?.refresh();
    }
  }

  function render(container: HTMLElement, thinking = false) {
    const transcript = container.querySelector<HTMLElement>('[data-assistant-transcript]');
    if (!transcript) return;
    const follow = thinking || transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight < 120;
    const previousTop = transcript.scrollTop;
    transcript.innerHTML = renderChat();
    if (thinking) {
      transcript.insertAdjacentHTML(
        'beforeend',
        `<div class="studio-msg assistant"><div class="studio-msg-body studio-thinking"><span></span><span></span><span></span> Checking sources and preparing the answer…</div></div>`
      );
    }
    transcript.scrollTop = follow ? transcript.scrollHeight : previousTop;
    bind(container);
    bindFindings(container);
  }

  /**
   * Keeping an analysis's findings.
   *
   * It posts to the recommendations route and reports what was kept and what was
   * skipped, because "already implemented" is exactly the duplicate the brief says
   * not to produce again.
   */
  function bindFindings(container: HTMLElement) {
    for (const btn of container.querySelectorAll<HTMLButtonElement>('[data-save-findings]')) {
      btn.addEventListener('click', async () => {
        const index = Number(btn.dataset.saveFindings);
        const entry = entries[index];
        const findings = entry?.findings ?? [];
        if (!findings.length) return;
        const statusEl = container.querySelector<HTMLElement>(`[data-findings-status="${index}"]`);
        btn.disabled = true;
        if (statusEl) statusEl.textContent = 'Saving…';
        try {
          const res = await fetch('/api/studio/recommendations', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ operation: 'add', items: findings }),
          });
          const data = (await res.json().catch(() => null)) as
            | { ok: boolean; added?: unknown[]; skipped?: Array<{ title: string; why: string }>; message?: string }
            | null;
          if (!res.ok || !data?.ok) {
            if (statusEl) statusEl.textContent = data?.message ?? 'Could not save them.';
            btn.disabled = false;
            return;
          }
          entry.findingsSaved = data.added?.length ?? 0;
          const skipped = data.skipped ?? [];
          entry.findingsSkipped =
            skipped.length > 0 ? `${skipped.length} already decided: ${skipped.map((item) => item.why).join(', ')}.` : undefined;
          render(container);
          addNotice(container, `Kept ${data.added?.length ?? 0} recommendation(s). They are in Analytics → Recommendations.`, 'ok');
        } catch {
          if (statusEl) statusEl.textContent = 'Could not save them: the request failed.';
          btn.disabled = false;
        }
      });
    }
  }

  function bind(container: HTMLElement) {
    container.querySelectorAll<HTMLButtonElement>('[data-artifact]').forEach(button => {
      button.onclick = async () => { const [i, j] = button.dataset.artifact!.split(':').map(Number); const artifact = entries[i]?.artifacts?.[j]; if (!artifact) return; button.disabled = true; const label = button.textContent; button.textContent = 'Preparing document…'; try { await downloadArtifact(artifact); button.textContent = label; } catch (e) { button.textContent = (e as Error).message; } finally { button.disabled = false; } };
    });
    container.querySelectorAll<HTMLButtonElement>('[data-generate-image]').forEach(button => {
      button.onclick = async () => {
        const index = Number(button.dataset.generateImage); const entry = entries[index];
        if (!entry?.imageRequest || busy) return;
        const status = container.querySelector<HTMLElement>(`[data-image-status="${index}"]`);
        button.disabled = true; if (status) status.textContent = 'Generating an image…';
        try {
          const response = await fetch('/api/studio/ai/images', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: entry.imageRequest.prompt, sessionId }) });
          const image = await response.json();
          if (!response.ok || !image.ok) throw new Error(image.message ?? 'Image generation failed.');
          entry.generatedImage = { url: image.url ?? `data:image/jpeg;base64,${image.data}`, name: image.name };
          entry.imageRequest = null; render(container);
        } catch (error) { if (status) status.textContent = (error as Error).message; button.disabled = false; }
      };
    });

    const input = container.querySelector<HTMLTextAreaElement>('[data-assistant-input]');
    const sendBtn = container.querySelector<HTMLButtonElement>('[data-assistant-send]');
    if (input && sendBtn) {
      sendBtn.disabled = busy || !status.configured;
      input.disabled = busy || !status.configured;
    }

    // A suggestion is an offer, so picking one asks for it properly: switch to
    // Implementation, where a proposal and an undoable publish exist, and send it as
    // a request rather than filling the box for Leo to press send himself.
    container.querySelectorAll<HTMLButtonElement>('[data-suggestion-index]').forEach((btn) => {
      btn.onclick = () => {
        const label = btn.dataset.suggestionLabel ?? '';
        if (!label || busy) return;
        if (mode !== 'implement') {
          setMode('implement');
          renderModeBar(container);
        }
        void send(container, `${label}. Show me the change as a preview first, then the files.`);
      };
    });

    // Preview width: the same page, framed the way the reader will see it.
    container.querySelectorAll<HTMLButtonElement>('[data-preview-width]').forEach((btn) => {
      btn.onclick = () => {
        const host = btn.closest('.studio-preview');
        const frame = host?.querySelector<HTMLElement>('[data-preview-frame]');
        const next = btn.dataset.previewWidth ?? 'desktop';
        if (frame) frame.dataset.mode = next;
        host?.querySelectorAll<HTMLButtonElement>('[data-preview-width]').forEach((other) => {
          other.setAttribute('aria-pressed', String(other === btn));
        });
      };
    });

    container.querySelectorAll<HTMLButtonElement>('[data-suggestion]').forEach((btn) => {
      btn.onclick = () => {
        if (input) input.value = btn.dataset.suggestion || '';
        if (input) input.focus();
      };
    });

    container.querySelectorAll<HTMLButtonElement>('[data-pr-build]').forEach(button => {
      button.onclick = async () => {
        const index = Number(button.dataset.prBuild); const pr = entries[index]?.applied?.prNumber;
        const output = container.querySelector<HTMLElement>(`[data-apply-status="${index}"]`);
        if (!pr || !output) return;
        button.disabled = true; output.textContent = 'Checking Cloudflare preview…';
        try {
          const response = await fetch(`/api/studio/ai/preview?pr=${pr}`); const data = await response.json();
          if (!response.ok || !data.ok || !data.url) output.textContent = data.message ?? 'Preview not ready.';
          else if (/^https:\/\/[a-z0-9-]+\.leo-mabuku-portfolio\.pages\.dev$/i.test(data.url)) {
            const link = document.createElement('a'); link.href = data.url; link.target = '_blank'; link.rel = 'noopener noreferrer'; link.textContent = 'Open the actual PR site preview ↗'; link.className = 'studio-plain-link'; output.replaceChildren(link);
          } else output.textContent = 'The preview URL was not recognised. Review the Cloudflare check on GitHub.';
        } catch { output.textContent = 'Could not check the build. Open the Cloudflare check on the pull request.'; }
        finally { button.disabled = false; }
      };
    });

    container.querySelectorAll<HTMLButtonElement>('[data-render-proposal]').forEach(button => {
      button.onclick = () => { const entry = entries[Number(button.dataset.renderProposal)]; if (entry?.proposal) openProposalPreview(entry.proposal.changes); };
    });

    container.querySelectorAll<HTMLButtonElement>('[data-apply]').forEach((btn) => {
      btn.onclick = async () => {
        const index = Number(btn.dataset.apply);
        const entry = entries[index];
        if (!entry?.proposal) return;
        const statusEl = container.querySelector<HTMLElement>(`[data-apply-status="${index}"]`);
        btn.disabled = true;
        if (statusEl) statusEl.textContent = 'Creating branch and pull request…';
        try {
        const res = await fetch('/api/studio/ai/apply', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          // The mode travels with the proposal so the publish route can refuse a
          // read-only one. It defaults to Implementation for older tabs.
          body: JSON.stringify({ proposal: entry.proposal, mode: entry.mode ?? (mode === 'auto' ? 'research' : mode) }),
        });
        const data = (await res.json().catch(() => null)) as
          | { ok: boolean; prUrl?: string | null; prNumber?: number | null; files?: string[]; message?: string; error?: string }
          | null;
        if (res.ok && data?.ok) {
          entry.applied = {
            prUrl: data.prUrl ?? null,
            prNumber: data.prNumber ?? null,
            files: data.files ?? [],
          };
        } else {
          if (statusEl) statusEl.textContent = data?.message || data?.error || 'Could not publish.';
          btn.disabled = false;
          return;
        }
        render(container);
        } catch { if (statusEl) statusEl.textContent = 'Could not confirm the GitHub result. Check your pull requests before retrying; the request may have reached GitHub.'; btn.disabled = false; }
      };
    });
  }

  function quotaLabel(model: ModelOption): string {
    if (model.dailyQuota === null) return model.free ? 'free tier' : 'paid key';
    return model.quotaWindow === 'month'
      ? `${model.used} of ${model.dailyQuota} this month`
      : `${model.used} of ${model.dailyQuota} today`;
  }

  /**
   * The model picker. Every model the deployment can reach is listed with its
   * free/paid status and how much of today's allowance is used, so Leo can pick
   * one and can see why a model stopped answering. Auto picks free-first and
   * fails over, which is the default.
   */
  function renderPicker(container: HTMLElement) {
    const wrap = container.querySelector<HTMLElement>('[data-assistant-picker]');
    const select = container.querySelector<HTMLSelectElement>('[data-assistant-model]');
    const meter = container.querySelector<HTMLElement>('[data-assistant-quota]');
    if (!wrap || !select) return;

    const models = (status.models ?? []).filter(m => !m.expiresAt || Date.parse(m.expiresAt) > Date.now());
    if (models.length === 0) {
      selection = { provider: null, model: null }; saveSelection(selection);
      wrap.hidden = true;
      return;
    }
    wrap.hidden = false;

    select.disabled = busy;
    const chosen = selection.model;
    const failed = readFailed();
    const chosenExists = Boolean(chosen && models.some((m) => m.id === chosen || m.model === chosen));
    if (chosen && !chosenExists) { selection = { provider: null, model: null }; saveSelection(selection); }
    select.innerHTML =
      `<option value="" ${chosenExists ? '' : 'selected'}>Auto · best free fit</option>` +
      models
        .map(
          (model) =>
            `<option value="${escapeHtml(model.id)}" ${chosenExists && (model.id === chosen || model.model === chosen) ? 'selected' : ''}>${escapeHtml(
              model.label
            )} · ${model.free ? 'free' : 'paid'}${model.expiresAt ? ' · retires ' + escapeHtml(model.expiresAt.slice(0, 10)) : ''}${model.optIn ? ' · pick only, never auto' : ''}${
              model.exhausted ? ' · out of quota' : ''
            }${
              failed[model.id] ? ' · failed recently' : ''
            }</option>`
        )
        .join('');

    const active = models.find((m) => m.id === chosen || m.model === chosen);
    if (meter) {
      if (!active) {
        const free = models.filter((m) => m.free && !m.optIn && !m.exhausted).length;
        meter.textContent = `${models.length} models available · ${free} eligible free-tier models · Auto never adds paid-only models`;
        meter.classList.remove('warn');
      } else {
        const pct =
          active.dailyQuota === null ? null : Math.min(100, Math.round((active.used / Math.max(1, active.dailyQuota)) * 100));
        const failure = failed[active.id];
        const providerAttempts = active.providerAttempts ?? 0;
        const failedAttempts = active.failedAttempts ?? 0;
        const averageLatency = active.averageLatencyMs;
        const diagnostics = providerAttempts > 0
          ? ` · ${failedAttempts} failed of ${providerAttempts} local provider attempts${
              averageLatency !== null && averageLatency !== undefined ? ` · avg ${averageLatency} ms` : ''
            }`
          : '';
        meter.innerHTML = `
          <span class="studio-quota-bar" aria-hidden="true"><span style="width:${pct ?? 0}%"></span></span>
          <span>${escapeHtml(active.label)} · ${escapeHtml(quotaLabel(active))}${
            pct !== null ? ` · ${pct}% of the local ${active.quotaWindow === 'month' ? 'monthly' : 'daily'} call allowance used` : ''
          }${escapeHtml(diagnostics)}</span>
          ${
            failure
              ? `<span class="studio-quota-error">Last attempt failed: ${escapeHtml(failure.reason.slice(0, 160))}. Auto mode skips it.</span>`
              : ''
          }`;
        meter.classList.toggle('warn', Boolean(active.exhausted) || Boolean(failure));
      }
    }

    select.onchange = () => {
      const picked = select.value || null;
      selection = { provider: picked ? models.find((m) => m.id === picked)?.provider ?? null : null, model: picked };
      saveSelection(selection);
      renderPicker(container);
      const statusEl = container.querySelector<HTMLElement>('[data-assistant-status]');
      if (statusEl) {
        const chosenModel = picked ? models.find((m) => m.id === picked) : null;
        statusEl.textContent = chosenModel
          ? `Using ${chosenModel.label}. If it fails or runs out, the next model takes over.`
          : 'Auto selects a capable free model for the request, with free-only failover.';
      }
    };
  }

  async function mount(container: HTMLElement) {
    container.innerHTML = `
      <div class="studio-assistant">
        <header class="studio-assistant-head">
          <div class="studio-chat-heading"><button type="button" class="studio-icon-btn" data-open-history aria-label="Open conversations"><i class="ph ph-sidebar-simple" aria-hidden="true"></i></button><h2>Assistant <span class="studio-badge">Private</span></h2></div>
          <div class="studio-chat-head-actions"><button type="button" class="studio-icon-btn" data-assistant-reset title="New chat" aria-label="New chat"><i class="ph ph-note-pencil" aria-hidden="true"></i></button><button type="button" class="studio-icon-btn" data-agent-settings title="Assistant settings" aria-label="Assistant settings"><i class="ph ph-sliders-horizontal" aria-hidden="true"></i></button></div>
        </header>
        <details class="studio-agent-diagnostics" data-agent-diagnostics hidden><summary>Connection & source status</summary><p data-assistant-status role="status">Checking configuration…</p><p data-map-status></p><p data-assistant-keys hidden></p><p class="studio-mode-hint" data-assistant-mode-hint></p><p class="studio-quota" data-assistant-quota></p><button type="button" class="studio-btn secondary" data-assistant-check>Test model connection</button></details>
        <dialog class="studio-history-dialog" data-history-dialog aria-label="Conversations"><div data-assistant-history></div></dialog>
        <dialog class="studio-tool-dialog" data-browser-dialog aria-label="Web pages"><header><h2>Web pages</h2><button type="button" class="studio-icon-btn" data-close-browser aria-label="Close web pages">×</button></header><div data-studio-browser></div></dialog>
        <div class="studio-assistant-transcript" data-assistant-transcript aria-live="polite"></div>
        <div class="studio-attachment-tray" data-assistant-tray hidden></div>
        <form class="studio-assistant-composer" data-assistant-form>
          <button
            type="button"
            class="studio-btn secondary studio-attach-btn"
            data-assistant-attach
            title="Attach an image or a text file"
            aria-label="Attach an image or a text file"
          >
            <i class="ph ph-paperclip" aria-hidden="true"></i>
          </button>
          <input type="file" data-assistant-file multiple hidden accept="image/jpeg,image/png,image/webp,image/avif,text/plain,text/markdown,.md,.txt,.json,.astro,.ts,.css,.js,.yml" />
          <textarea
            data-assistant-input
            rows="2"
            placeholder="Message your assistant…"
            aria-label="Message the site assistant"
          ></textarea>
          <div class="studio-composer-pickers">
            <div class="studio-model-picker" data-assistant-picker hidden><label><span class="studio-muted">Model</span><select data-assistant-model aria-label="AI model"></select></label></div>
            <div class="studio-mode-bar" data-assistant-modes></div>
            <label class="studio-web-picker"><span>Web</span><select data-web-mode aria-label="Web tools"><option value="auto">Auto</option><option value="on">On</option><option value="off">Off</option></select></label>
          </div>
          <button type="submit" class="studio-btn" data-assistant-send>
            <i class="ph ph-paper-plane-tilt" aria-hidden="true"></i><span>Send</span>
          </button>
        </form>
        <p class="studio-chat-disclaimer">Review important details. Nothing is published without your approval.</p>
      </div>
    `;

    activeContainer = container;
    const webSelect = container.querySelector<HTMLSelectElement>('[data-web-mode]')!;
    webSelect.value = webMode;
    webSelect.onchange = () => { webMode = webSelect.value; };
    const historyDialog = container.querySelector<HTMLDialogElement>('[data-history-dialog]')!;
    const browserDialog = container.querySelector<HTMLDialogElement>('[data-browser-dialog]')!;
    container.querySelector<HTMLButtonElement>('[data-close-browser]')!.onclick = () => browserDialog.close();
    browserDialog.addEventListener('click', event => { if (event.target === browserDialog) browserDialog.close(); });
    pagesController?.abort(); pagesController = new AbortController();
    container.addEventListener('studio:open-pages', () => { historyDialog.close(); browserDialog.showModal(); void browser?.refresh(); }, { signal: pagesController.signal });
    container.querySelector<HTMLButtonElement>('[data-open-history]')!.onclick = () => historyDialog.showModal();
    historyDialog.addEventListener('click', event => { if (event.target === historyDialog) historyDialog.close(); });
    container.querySelector<HTMLButtonElement>('[data-agent-settings]')!.onclick = () => document.querySelector<HTMLButtonElement>('[data-studio-tab="settings"]')?.click();
    const statusEl = container.querySelector<HTMLElement>('[data-assistant-status]');
    const form = container.querySelector<HTMLFormElement>('[data-assistant-form]');
    const input = container.querySelector<HTMLTextAreaElement>('[data-assistant-input]');
    browser = bindStudioBrowser(container.querySelector<HTMLElement>('[data-studio-browser]')!, {
      view: 'reader', sessionId: () => sessionId, webMode: () => webMode, busy: () => busy,
      use(kind, id, message, resume) {
        if (busy) return;
        browserDialog.close();
        if (kind === 'snapshot') snapshotId = id; else handoffId = id;
        if (resume && !input?.value.trim() && pending.length === 0) void send(container, message);
        else { if (input && !input.value.trim()) input.value = message; input?.focus(); addNotice(container, 'Saved browser evidence selected for your next message.'); }
      },
    });
    void browser.refresh();
    const reset = container.querySelector<HTMLButtonElement>('[data-assistant-reset]');
    if (input) { input.value = draft; input.addEventListener('input', () => { draft = input.value; input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 200) + 'px'; }); }

    // Switching modes must not redraw the transcript: a half-written message and
    // the scroll position belong to Leo, not to the picker.
    renderModeBar(container);

    container.querySelector<HTMLElement>('[data-assistant-modes]')?.addEventListener('click', (event) => {
      const button = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-mode]');
      const next = button?.dataset.mode;
      if (!next) return;
      setMode(next);
      renderModeBar(container);
      addNotice(
        container,
        modeSpec().canChange
          ? `${modeSpec().label} mode: I can propose changes for you to review.`
          : `${modeSpec().label} mode: I can read and answer, and cannot change anything.`,
        'info'
      );
    });

    render(container);

    form?.addEventListener('submit', (event) => {
      event.preventDefault();
      if (!input) return;
      const text = input.value;
      input.value = '';
      void send(container, text);
    });

    input?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        form?.requestSubmit();
      }
    });

    const attachBtn = container.querySelector<HTMLButtonElement>('[data-assistant-attach]');
    const fileInput = container.querySelector<HTMLInputElement>('[data-assistant-file]');
    const tray = container.querySelector<HTMLElement>('[data-assistant-tray]');

    function renderTray() {
      if (!tray) return;
      tray.hidden = pending.length === 0;
      tray.innerHTML = pending
        .map(
          (file, index) => `
            <span class="studio-chip${file.previewUrl ? ' has-image' : ''}">
              ${file.previewUrl ? `<img src="${file.previewUrl}" alt="" />` : '<i class="ph ph-file-text" aria-hidden="true"></i>'}
              <span>${escapeHtml(file.name)}</span>
              <span class="studio-chip-size">${formatBytes(file.bytes)}</span>
              <button type="button" data-detach="${index}" aria-label="Remove ${escapeHtml(file.name)}">×</button>
            </span>`
        )
        .join('');
      tray.querySelectorAll<HTMLButtonElement>('[data-detach]').forEach((btn) => {
        btn.addEventListener('click', () => {
          pending.splice(Number(btn.dataset.detach), 1);
          renderTray();
        });
      });
    }

    attachBtn?.addEventListener('click', () => fileInput?.click());

    fileInput?.addEventListener('change', async () => {
      const files = Array.from(fileInput.files ?? []);
      fileInput.value = '';
      for (const file of files) {
        if (pending.length >= 3) {
          addNotice(container, 'Three files at a time is the limit. Send these first.');
          break;
        }
        const limit = file.type.startsWith('image/') ? 5 * 1024 * 1024 : 200 * 1024;
        if (file.size > limit) {
          addNotice(
            container,
            `${file.name} is ${formatBytes(file.size)} and the limit for ${file.type.startsWith('image/') ? 'images is 5 MB' : 'text files is 200 KB'}.`
          );
          continue;
        }
        const dataUrl: string = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result ?? ''));
          reader.onerror = () => reject(new Error('read failed'));
          reader.readAsDataURL(file);
        });
        const type = file.type || (file.name.endsWith('.md') ? 'text/markdown' : 'text/plain');
        const base64 = dataUrl.replace(/^data:[^;]+;base64,/, '');
        // An image attached with a small note is usually "put this on the site",
        // so it is uploaded immediately and the path is handed to the model.
        let previewUrl: string | undefined;
        if (type.startsWith('image/')) {
          previewUrl = dataUrl;
          addNotice(container, `Uploading ${file.name} to the site…`);
          const uploaded = await uploadImage(base64, file.name);
          if (uploaded) {
            pending.push({ name: file.name, type, data: base64, bytes: file.size, previewUrl });
            entries.push({
              role: 'user',
              content: `(Uploaded ${file.name} to the site at ${uploaded}. Use that path, no need to re-upload.)`,
            });
            addNotice(container, `${file.name} is now at ${uploaded}. Say what to do with it, or send.`, 'ok');
            renderTray();
            continue;
          }
          addNotice(container, `${file.name} could not be uploaded, so I will read it from this message instead.`);
        }
        pending.push({ name: file.name, type, data: base64, bytes: file.size, previewUrl });
        renderTray();
      }
      updateSendState(container);
    });

    function updateSendState(target: HTMLElement) {
      const button = target.querySelector<HTMLButtonElement>('[data-assistant-send]');
      if (button) button.disabled = busy || !status.configured || (pending.length === 0 && !input?.value.trim());
    }
    input?.addEventListener('input', () => updateSendState(container));
    renderTray();

    const checkBtn = container.querySelector<HTMLButtonElement>('[data-assistant-check]');
    checkBtn?.addEventListener('click', async () => {
      if (!statusEl) return;
      checkBtn.disabled = true;
      statusEl.textContent = 'Testing the model connection…';
      try {
        const params = new URLSearchParams();
        if (selection.provider) params.set('provider', selection.provider);
        if (selection.model) params.set('model', selection.model);
        const res = await fetch(`/api/studio/ai/check${params.size ? `?${params}` : ''}`);
        const data = (await res.json()) as {
          ok: boolean;
          configured?: boolean;
          provider?: string | null;
          model?: string | null;
          message?: string;
          hint?: string | null;
          attempts?: Array<{ label: string; error?: string }>;
        };
        if (data.ok) {
          statusEl.textContent = `Connected · ${data.provider} · ${data.model}`;
        } else {
          const trail = (data.attempts ?? [])
            .filter((a) => a.error)
            .map((a) => `${a.label}: ${a.error}`)
            .slice(0, 3)
            .join(' · ');
          statusEl.textContent = data.configured
            ? `Not answering. ${trail || data.message || 'all models failed'}${data.hint ? ` ${data.hint}` : ''}`
            : data.message || 'No AI model available.';
        }
      } catch {
        statusEl.textContent = 'Could not reach the check endpoint.';
      } finally {
        checkBtn.disabled = false;
      }
    });

    reset?.addEventListener('click', () => {
      if (busy) return;
      entries.length = 0; sessionId = crypto.randomUUID(); taskId = undefined; snapshotId = undefined; handoffId = undefined; browser?.reset(); draft = ''; if (input) input.value = '';
      selection = { provider: null, model: null }; setMode('auto');
      saveSelection(selection); renderModeBar(container); renderPicker(container);
      render(container);
      input?.focus();
    });

    try {
      const res = await fetch('/api/studio/ai/chat');
      const data = (await res.json()) as typeof status;
      status = data;
      renderPicker(container);
      if (statusEl) {
        const freeCount = (status.models ?? []).filter((m) => m.free && !m.exhausted).length;
        const detected = data.keys?.present ?? [];
        const suspicious = data.keys?.unexpected ?? [];
        const parts: string[] = [];

        if (!data.configured) {
          parts.push(
            'No AI model available. Add a Workers AI binding, or one of GROQ_API_KEY, GEMINI_API_KEY, MISTRAL_API_KEY, OPENROUTER_API_KEY, NVIDIA_API_KEY, SAMBANOVA_API_KEY, COHERE_API_KEY in Cloudflare Pages, then redeploy.'
          );
        } else {
          parts.push(freeCount > 0 ? `${freeCount} free-tier model${freeCount === 1 ? '' : 's'} configured (availability checked on use)` : 'Models configured');
          parts.push(
            detected.length > 0 ? `keys found: ${detected.join(', ')}` : 'no provider keys found, Workers AI only'
          );
          if (!data.canPublish) parts.push('add GITHUB_TOKEN to publish');
        }

        statusEl.textContent = parts.join(' · ');

        // A near-miss variable name is the most common reason a key looks added
        // but never gets used, so it is stated plainly rather than hinted at.
        if (Array.isArray((data as { modes?: ModeOption[] }).modes)) {
        const reported = (data as { modes?: ModeOption[] }).modes ?? [];
        const known = reported.filter((entry) => MODE_FALLBACK.some((fallback) => fallback.id === entry.id));
        if (known.length > 0) modes = known;
        if (mode !== 'auto' && !modes.some((entry) => entry.id === mode)) setMode('auto');
        renderModeBar(container);
      }

      const warn = container.querySelector<HTMLElement>('[data-assistant-keys]');
        if (warn) {
          warn.hidden = suspicious.length === 0 && (data.keys?.present?.length ?? 0) > 0;
          warn.textContent =
            suspicious.length > 0
              ? `These variables are set but not read: ${suspicious.join(', ')}. The Studio reads GEMINI_API_KEY, GROQ_API_KEY, MISTRAL_API_KEY, OPENROUTER_API_KEY, DEEPSEEK_API_KEY, CEREBRAS_API_KEY, NVIDIA_API_KEY, SAMBANOVA_API_KEY and COHERE_API_KEY exactly.`
              : '';
        }
      }
    } catch {
      if (statusEl) statusEl.textContent = 'Could not reach the assistant API.';
    }
    const mapStatus = container.querySelector<HTMLElement>('[data-map-status]');
    if (mapStatus) mapStatus.textContent = 'GitHub head and the published portfolio are checked automatically with each message. Sources show their check time.';
    library = bindAssistantMemory(container, chat => {
      entries.length = 0; draft = ''; if (input) input.value = ''; sessionId = chat.id; taskId = chat.taskId; snapshotId = undefined; handoffId = undefined; browser?.reset();
      entries.push(...(chat.messages ?? []).map(m => ({ role: m.role, content: m.content, answeredBy: m.label, mode: m.mode, artifacts: m.artifacts, imageRequest: m.imageRequest, generatedImage: m.generatedImage })));
      render(container);
    }, () => busy);
    void library.refresh();
    void fetch('/api/studio/ai/context').then(r => r.json()).then(data => {
      if (!mapStatus || !data.ok || !data.evidence) return;
      const at = data.evidence.checkedAt ?? '';
      mapStatus.textContent = `Automatic source check ${at}: GitHub ${data.evidence.commit?.slice(0, 7) ?? 'unavailable'}${data.evidence.stale ? ' (freshness not confirmed)' : ''}; published portfolio ${data.live?.[0]?.ok ? 'read' : 'unavailable'}. Checked again for every message.`;
    }).catch(() => { if (mapStatus) mapStatus.textContent = 'Automatic source check unavailable. Each message retries and reports any gaps.'; });

    render(container);
    if (window.matchMedia?.('(min-width: 768px)')?.matches) container.querySelector<HTMLTextAreaElement>('[data-assistant-input]')?.focus();
  }

  return { mount, continueBuild(id: string) { if (busy) return; activeContainer?.querySelector<HTMLButtonElement>('[data-assistant-reset]')?.click(); taskId = id; if (activeContainer?.isConnected) addNotice(activeContainer, 'Build goal loaded. Tell me what to work on next.'); } };
}
