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
  used: number;
  dailyQuota: number | null;
  exhausted: boolean;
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

interface ChatEntry {
  role: 'user' | 'assistant';
  content: string;
  /** Which model actually answered. */
  answeredBy?: string;
  /** True when the first choice failed and another model took over. */
  fellBack?: boolean;
  proposal?: Proposal | null;
  applied?: { prUrl: string | null; prNumber: number | null; files: string[] };
  error?: string;
  hint?: string;
  attachments?: Attachment[];
  /** What the optional web lookup did, so a failed search is never silent. */
  searched?: { ran: boolean; query: string; results: number; error?: string } | null;
}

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
  'Change my status line to "Building SmartWater Zambia" and keep everything else.',
  'Tighten the intro paragraph so it reads more like an engineer and less like a CV.',
  'Add a note page about what I learned shipping the TongaLang installer.',
  'Update the SmartWater project summary to mention the rural pilot testing.',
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
function previewProposal(file: ProposedChange): string | null {
  if (!file.path.endsWith('.json')) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(file.content);
  } catch {
    return null;
  }
  const section = file.path.split('/').pop()?.replace('.json', '') ?? '';

  const card = (title: string, meta: string, body: string) => `
    <article class="pv-card">
      <div class="pv-card-head"><h4>${escapeHtml(title)}</h4><span>${escapeHtml(meta)}</span></div>
      ${body ? `<p>${escapeHtml(body)}</p>` : ''}
    </article>`;

  if (section === 'profile' && parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const p = parsed as Record<string, string>;
    return `
      <div class="pv-profile">
        <p class="pv-eyebrow">${escapeHtml(p.availability || 'Available')}</p>
        <h3>${escapeHtml(p.name || 'Leo Mabuku')}</h3>
        <p class="pv-title">${escapeHtml(p.title || '')}</p>
        <p class="pv-status">${escapeHtml(p.status || '')}</p>
        <p class="pv-body">${escapeHtml(p.intro || '')}</p>
        <p class="pv-meta">${escapeHtml(p.location || '')}${p.email ? ` · ${escapeHtml(p.email)}` : ''}</p>
      </div>`;
  }

  if (!Array.isArray(parsed)) return null;

  if (section === 'projects') {
    const projects = parsed as Array<Record<string, unknown>>;
    return projects
      .slice(0, 6)
      .map((p) =>
        card(
          String(p.name ?? 'Untitled project'),
          `${String(p.year ?? '')}${p.status ? ` · ${String(p.status)}` : ''}`,
          String(p.shortDescription ?? '')
        )
      )
      .join('');
  }

  if (section === 'experience') {
    const roles = parsed as Array<Record<string, unknown>>;
    return roles
      .slice(0, 6)
      .map((r) => card(String(r.role ?? r.title ?? 'Role'), String(r.company ?? ''), String(r.summary ?? r.description ?? '')))
      .join('');
  }

  if (section === 'skillGroups') {
    const groups = parsed as Array<Record<string, unknown>>;
    return groups
      .map((g) => {
        const skills = Array.isArray(g.skills) ? (g.skills as unknown[]).map(String) : [];
        return card(String(g.title ?? g.name ?? 'Skills'), `${skills.length} skills`, skills.join(', '));
      })
      .join('');
  }

  return parsed
    .slice(0, 6)
    .map((item) => {
      const row = (item ?? {}) as Record<string, unknown>;
      const title = String(row.title ?? row.name ?? row.role ?? row.company ?? 'Entry');
      const meta = String(row.year ?? row.date ?? row.issuer ?? row.organisation ?? row.organization ?? '');
      const body = String(row.description ?? row.summary ?? row.dek ?? '');
      return card(title, meta, body);
    })
    .join('');
}

export interface AssistantHandle {
  mount(container: HTMLElement): Promise<void>;
}

export function createAssistant(): AssistantHandle {
  const entries: ChatEntry[] = [];
  let busy = false;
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

  const SELECTION_KEY = 'studio-ai-selection';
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
        const open = files.length === 1 && stats.lines <= 40;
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

    const previews = files.map(previewProposal).filter((html): html is string => Boolean(html));
    const previewBlock =
      previews.length > 0
        ? `<div class="studio-proposal-preview">
            <p class="studio-eyebrow" style="margin:0 0 0.55rem;">How it will look on the site</p>
            <div class="pv-frame"><div class="pv-page">${previews.join('')}</div></div>
            <p class="studio-muted" style="margin:0.5rem 0 0;font-size:0.78rem;">Live preview of the wording you proposed. The real page also shows layout, which is unchanged by this edit.</p>
          </div>`
        : '';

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
              ? `<a class="studio-btn secondary" href="${escapeHtml(applied.prUrl || 'https://github.com/leomabuku/leo-mabuku-portfolio/pulls')}" target="_blank" rel="noopener">${applied.prUrl ? 'Open pull request' : 'Open GitHub'}</a>`
              : `<button type="button" class="studio-btn" data-apply="${index}" ${status.canPublish ? '' : 'disabled'}>${
                  status.canPublish ? 'Send to GitHub as PR' : 'Add GITHUB_TOKEN to publish'
                }</button>
                 <button type="button" class="studio-btn secondary" data-refine="${index}">Ask for a tweak</button>`
          }
          <span class="studio-muted" data-apply-status="${index}" style="font-size:0.82rem;"></span>
        </div>
      </div>`;
  }

  function renderChat(): string {
    if (entries.length === 0) {
      return `
        <div class="studio-assistant-empty">
          <p class="studio-eyebrow">Leo Studio Assistant</p>
          <h3>Tell me what to change on the site.</h3>
          <p class="studio-muted">Describe the edit in plain language. I read the real project and note data, draft the exact files, and show you every line before anything reaches GitHub.</p>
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
              ${entry.content ? `<p>${escapeHtml(entry.content)}</p>` : ''}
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
              ${entry.error ? `<div class="studio-alert"><p class="studio-error" style="margin:0;">${escapeHtml(entry.error)}</p>${entry.hint ? `<p class="studio-muted" style="margin:0.5rem 0 0;font-size:0.84rem;">${escapeHtml(entry.hint)}</p>` : ''}</div>` : ''}
              ${renderProposal(entry, index)}
            </div>
          </div>`;
      })
      .join('');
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
    if (selection.model) clearFailure(selection.model);

    entries.push({
      role: 'assistant',
      content: data.reply || 'Here is what I would change.',
      answeredBy: data.label || data.model,
      fellBack: Boolean(data.fellBack),
      proposal: data.proposal ?? null,
      searched: data.search ?? null,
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
    pending = [];
    render(container, true);
    try {
      await postChat(container);
    } finally {
      busy = false;
      render(container);
    }
  }

  function render(container: HTMLElement, thinking = false) {
    const transcript = container.querySelector<HTMLElement>('[data-assistant-transcript]');
    if (!transcript) return;
    transcript.innerHTML = renderChat();
    if (thinking) {
      transcript.insertAdjacentHTML(
        'beforeend',
        `<div class="studio-msg assistant"><div class="studio-msg-body studio-thinking"><span></span><span></span><span></span> Drafting the files…</div></div>`
      );
    }
    transcript.scrollTop = transcript.scrollHeight;
    bind(container);
  }

  function bind(container: HTMLElement) {
    const input = container.querySelector<HTMLTextAreaElement>('[data-assistant-input]');
    const sendBtn = container.querySelector<HTMLButtonElement>('[data-assistant-send]');
    if (input && sendBtn) {
      sendBtn.disabled = busy || !status.configured;
      input.disabled = busy || !status.configured;
    }

    container.querySelectorAll<HTMLButtonElement>('[data-suggestion]').forEach((btn) => {
      btn.onclick = () => {
        if (input) input.value = btn.dataset.suggestion || '';
        if (input) input.focus();
      };
    });

    container.querySelectorAll<HTMLButtonElement>('[data-apply]').forEach((btn) => {
      btn.onclick = async () => {
        const index = Number(btn.dataset.apply);
        const entry = entries[index];
        if (!entry?.proposal) return;
        const statusEl = container.querySelector<HTMLElement>(`[data-apply-status="${index}"]`);
        btn.disabled = true;
        if (statusEl) statusEl.textContent = 'Creating branch and pull request…';
        const res = await fetch('/api/studio/ai/apply', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ proposal: entry.proposal }),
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
      };
    });
  }

  function quotaLabel(model: ModelOption): string {
    if (model.dailyQuota === null) return model.free ? 'free tier' : 'paid key';
    return `${model.used} of ${model.dailyQuota} today`;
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

    const models = status.models ?? [];
    if (models.length === 0) {
      wrap.hidden = true;
      return;
    }
    wrap.hidden = false;

    const chosen = selection.model;
    const failed = readFailed();
    const chosenExists = Boolean(chosen && models.some((m) => m.id === chosen || m.model === chosen));
    select.innerHTML =
      `<option value="" ${chosenExists ? '' : 'selected'}>Auto · free models first, then failover</option>` +
      models
        .map(
          (model) =>
            `<option value="${escapeHtml(model.id)}" ${chosenExists && (model.id === chosen || model.model === chosen) ? 'selected' : ''}>${escapeHtml(
              model.label
            )} · ${model.free ? 'free' : 'paid'}${model.optIn ? ' · pick only, never auto' : ''}${
              model.exhausted ? ' · out of quota' : ''
            }${
              failed[model.id] ? ' · failed recently' : ''
            }</option>`
        )
        .join('');

    const active = models.find((m) => m.id === chosen || m.model === chosen);
    if (meter) {
      if (!active) {
        const free = models.filter((m) => m.free && !m.exhausted).length;
        meter.textContent = `${models.length} models available · ${free} free ready · switches automatically if one fails`;
        meter.classList.remove('warn');
      } else {
        const pct =
          active.dailyQuota === null ? null : Math.min(100, Math.round((active.used / Math.max(1, active.dailyQuota)) * 100));
        const failure = failed[active.id];
        meter.innerHTML = `
          <span class="studio-quota-bar" aria-hidden="true"><span style="width:${pct ?? 0}%"></span></span>
          <span>${escapeHtml(active.label)} · ${escapeHtml(quotaLabel(active))}${
            pct !== null ? ` · ${pct}% of the daily allowance used` : ''
          }</span>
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
          : 'Auto: free models first, with automatic failover.';
      }
    };
  }

  async function mount(container: HTMLElement) {
    container.innerHTML = `
      <div class="studio-assistant">
        <header class="studio-assistant-head">
          <div>
            <h2 style="margin:0;">Assistant</h2>
            <p class="studio-muted" style="margin:0.25rem 0 0;font-size:0.86rem;" data-assistant-status>Checking model connection…</p>
            <p class="studio-keys-warn" data-assistant-keys hidden></p>
          <div class="studio-model-picker" data-assistant-picker hidden>
            <label>
              <span class="studio-muted">Model</span>
              <select data-assistant-model aria-label="AI model"></select>
            </label>
            <p class="studio-quota" data-assistant-quota></p>
          </div>
          </div>
          <div style="display:flex;gap:0.5rem;flex-wrap:wrap;">
            <button type="button" class="studio-btn secondary" data-assistant-check title="Send a one-line test prompt to the configured model">
              <i class="ph ph-plugs-connected" aria-hidden="true"></i><span>Test connection</span>
            </button>
            <button type="button" class="studio-btn secondary" data-assistant-reset title="Start a new conversation">
              <i class="ph ph-arrow-counter-clockwise" aria-hidden="true"></i><span>New chat</span>
            </button>
          </div>
        </header>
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
            placeholder="Ask for a change, for example: rewrite the SmartWater summary in one clearer sentence."
            aria-label="Message the site assistant"
          ></textarea>
          <button type="submit" class="studio-btn" data-assistant-send>
            <i class="ph ph-paper-plane-tilt" aria-hidden="true"></i><span>Send</span>
          </button>
        </form>
      </div>
    `;

    const statusEl = container.querySelector<HTMLElement>('[data-assistant-status]');
    const form = container.querySelector<HTMLFormElement>('[data-assistant-form]');
    const input = container.querySelector<HTMLTextAreaElement>('[data-assistant-input]');
    const reset = container.querySelector<HTMLButtonElement>('[data-assistant-reset]');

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
      entries.length = 0;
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
            'No AI model available. Add a Workers AI binding, or one of GROQ_API_KEY, GEMINI_API_KEY, MISTRAL_API_KEY, OPENROUTER_API_KEY in Cloudflare Pages, then redeploy.'
          );
        } else {
          parts.push(freeCount > 0 ? `${freeCount} free model${freeCount === 1 ? '' : 's'} ready` : 'Models configured');
          parts.push(
            detected.length > 0 ? `keys found: ${detected.join(', ')}` : 'no provider keys found, Workers AI only'
          );
          if (!data.canPublish) parts.push('add GITHUB_TOKEN to publish');
        }

        statusEl.textContent = parts.join(' · ');

        // A near-miss variable name is the most common reason a key looks added
        // but never gets used, so it is stated plainly rather than hinted at.
        const warn = container.querySelector<HTMLElement>('[data-assistant-keys]');
        if (warn) {
          warn.hidden = suspicious.length === 0 && (data.keys?.present?.length ?? 0) > 0;
          warn.textContent =
            suspicious.length > 0
              ? `These variables are set but not read: ${suspicious.join(', ')}. The Studio reads GEMINI_API_KEY, GROQ_API_KEY, MISTRAL_API_KEY, OPENROUTER_API_KEY, DEEPSEEK_API_KEY and CEREBRAS_API_KEY exactly.`
              : '';
        }
      }
    } catch {
      if (statusEl) statusEl.textContent = 'Could not reach the assistant API.';
    }
    bind(container);
    container.querySelector<HTMLTextAreaElement>('[data-assistant-input]')?.focus();
  }

  return { mount };
}
