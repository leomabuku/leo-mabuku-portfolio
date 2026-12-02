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

interface ChatEntry {
  role: 'user' | 'assistant';
  content: string;
  proposal?: Proposal | null;
  applied?: { prUrl: string | null; prNumber: number | null; files: string[] };
  error?: string;
  hint?: string;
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

export interface AssistantHandle {
  mount(container: HTMLElement): Promise<void>;
}

export function createAssistant(): AssistantHandle {
  const entries: ChatEntry[] = [];
  let busy = false;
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
    workersAi?: { bound: boolean; name: string | null };
  } = { configured: false, provider: null, model: null, canPublish: false };

  const SELECTION_KEY = 'studio-ai-selection';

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
              ${entry.error ? `<div class="studio-alert"><p class="studio-error" style="margin:0;">${escapeHtml(entry.error)}</p>${entry.hint ? `<p class="studio-muted" style="margin:0.5rem 0 0;font-size:0.84rem;">${escapeHtml(entry.hint)}</p>` : ''}</div>` : ''}
              ${renderProposal(entry, index)}
            </div>
          </div>`;
      })
      .join('');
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
        }
      | null;

    if (!res.ok || !data?.ok) {
      const where = data?.provider && data?.model ? ` (${data.provider} · ${data.model})` : '';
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

    entries.push({
      role: 'assistant',
      content: data.reply || 'Here is what I would change.',
      proposal: data.proposal ?? null,
    });
    void container;
  }

  async function send(container: HTMLElement, text: string) {
    if (busy || !text.trim()) return;
    busy = true;
    entries.push({ role: 'user', content: text.trim() });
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

  function renderPicker(container: HTMLElement) {
    const wrap = container.querySelector<HTMLElement>('[data-assistant-picker]');
    const providerSelect = container.querySelector<HTMLSelectElement>('[data-assistant-provider]');
    const modelSelect = container.querySelector<HTMLSelectElement>('[data-assistant-model]');
    if (!wrap || !providerSelect || !modelSelect) return;

    const options = status.available ?? [];
    // A single provider with a fixed model list still gets the variant picker.
    if (options.length === 0) {
      wrap.hidden = true;
      return;
    }
    wrap.hidden = false;

    const activeProvider = selection.provider ?? status.provider ?? options[0].provider;
    providerSelect.innerHTML = options
      .map(
        (option) =>
          `<option value="${escapeHtml(option.provider)}" ${option.provider === activeProvider ? 'selected' : ''}>${escapeHtml(
            option.label
          )}</option>`
      )
      .join('');

    const activeOption = options.find((option) => option.provider === activeProvider) ?? options[0];
    const models = activeOption.models.length > 0 ? activeOption.models : [activeOption.model];
    const activeModel =
      selection.provider === activeProvider && selection.model && models.includes(selection.model)
        ? selection.model
        : activeOption.model && models.includes(activeOption.model)
          ? activeOption.model
          : models[0];

    modelSelect.innerHTML = models
      .map(
        (model) =>
          `<option value="${escapeHtml(model)}" ${model === activeModel ? 'selected' : ''}>${escapeHtml(model)}</option>`
      )
      .join('');
    modelSelect.disabled = models.length <= 1;

    providerSelect.onchange = () => {
      selection = { provider: providerSelect.value, model: null };
      saveSelection(selection);
      renderPicker(container);
      const statusEl = container.querySelector<HTMLElement>('[data-assistant-status]');
      if (statusEl) statusEl.textContent = `Using ${providerSelect.value}`;
    };

    modelSelect.onchange = () => {
      selection = { provider: activeProvider, model: modelSelect.value };
      saveSelection(selection);
      const statusEl = container.querySelector<HTMLElement>('[data-assistant-status]');
      if (statusEl) statusEl.textContent = `Using ${activeProvider} · ${modelSelect.value}`;
    };
  }

  async function mount(container: HTMLElement) {
    container.innerHTML = `
      <div class="studio-assistant">
        <header class="studio-assistant-head">
          <div>
            <h2 style="margin:0;">Assistant</h2>
            <p class="studio-muted" style="margin:0.25rem 0 0;font-size:0.86rem;" data-assistant-status>Checking model connection…</p>
          <div class="studio-model-picker" data-assistant-picker hidden>
            <label>
              <span class="studio-muted">Model</span>
              <select data-assistant-provider aria-label="AI provider"></select>
            </label>
            <label>
              <span class="studio-muted">Variant</span>
              <select data-assistant-model aria-label="Model"></select>
            </label>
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
        <form class="studio-assistant-composer" data-assistant-form>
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
        };
        if (data.ok) {
          statusEl.textContent = `Connected · ${data.provider} · ${data.model}`;
        } else {
          statusEl.textContent = data.configured
            ? `Connection failed: ${data.message}${data.hint ? ` — ${data.hint}` : ''}`
            : data.message || 'No AI key configured.';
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
        statusEl.textContent = data.configured
          ? `${data.provider} · ${data.model}${data.canPublish ? '' : ' · add GITHUB_TOKEN to publish'} · press Test connection`
          : 'No AI key configured. Add ANTHROPIC_API_KEY (or another provider key) in Cloudflare Pages.';
      }
    } catch {
      if (statusEl) statusEl.textContent = 'Could not reach the assistant API.';
    }
    bind(container);
    container.querySelector<HTMLTextAreaElement>('[data-assistant-input]')?.focus();
  }

  return { mount };
}
