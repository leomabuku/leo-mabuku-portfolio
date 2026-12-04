/** Safe text snapshots + durable manual setup. No embedded third-party HTML,
 * tab spying or claim of an authenticated remote browser. */
interface Snapshot { id: string; url: string; provider: string; text: string; links: string[]; checkedAt: string }
interface Handoff { id: string; sessionId?: string; title: string; url: string; instructions: string; status: string; verification?: string; checkedAt?: string; expiresAt: string }
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const safeLink = (raw: string) => { try { const u = new URL(raw); return u.protocol === 'https:' && !u.username && !u.password ? u.href : ''; } catch { return ''; } };
export function bindStudioBrowser(host: HTMLElement, options: {
  view?: 'reader' | 'settings'; sessionId: () => string; webMode: () => string; busy: () => boolean;
  use: (kind: 'snapshot' | 'handoff', id: string, message: string, resume: boolean) => void;
}) {
  host.innerHTML = `<details class="studio-browser"><summary>Browser & setup</summary>
    <p class="studio-muted">Public text browser. The assistant can read these snapshots. JavaScript rendering uses opted-in providers and their allowances. This is not a signed-in interactive browser.</p>
    <form data-browser-read class="studio-browser-read"><label>Public page URL<input type="url" name="url" required maxlength="2000" placeholder="https://…" /></label><label class="studio-policy-choice"><input type="checkbox" name="render" />Need JavaScript rendering (may use provider credits)</label><button class="studio-btn secondary">Read page</button></form>
    <div data-browser-status role="status"></div><div data-browser-snapshots></div>
    <details><summary>Manual provider setup</summary><p class="studio-muted">Open the provider dashboard yourself. Return here and choose Check & continue. A fixed server-side integration test verifies only the capability it reports, not everything in your account. No tab contents or passwords are visible to Studio.</p>
    <form data-browser-setup><label>Integration<select name="provider"><option value="cloudflare">Cloudflare Browser Run</option><option value="brave">Brave</option><option value="tavily">Tavily</option><option value="searchapi">SearchAPI.io</option><option value="jina">Jina</option><option value="firecrawl">Firecrawl</option></select></label><button class="studio-btn secondary">Prepare setup handoff</button></form></details>
    <button type="button" class="studio-btn secondary" data-browser-refresh>Refresh saved steps</button><div data-browser-handoffs></div>
    <p class="studio-muted">Snapshots expire after one hour; handoffs after 24 hours. You can remove either sooner. Stop external actions in the provider dashboard. Studio cannot close your ordinary browser tab.</p>
    </details>`;
  const root = host.querySelector<HTMLDetailsElement>('.studio-browser')!;
  if (options.view) { root.open = true; root.classList.add('studio-browser-detached'); }
  if (options.view === 'reader') {
    host.querySelector('[data-browser-setup]')?.closest('details')?.setAttribute('hidden', '');
    host.querySelector('[data-browser-handoffs]')?.setAttribute('hidden', '');
    host.querySelector('[data-browser-refresh]')!.textContent = 'Refresh pages';
    const note = document.createElement('p'); note.className = 'studio-muted'; note.textContent = 'Provider setup and connection tests are in Settings. Search and page-reader fallbacks run automatically when enabled.'; root.append(note);
  }
  if (options.view === 'settings') {
    host.querySelector('[data-browser-read]')!.setAttribute('hidden', '');
    host.querySelector('[data-browser-snapshots]')!.setAttribute('hidden', '');
    host.querySelector('[data-browser-setup]')!.closest('details')!.open = true;
    host.querySelector('[data-browser-check-intro]')?.remove();
  }
  if (options.view === 'reader') {
    root.querySelector(':scope > p')!.textContent = 'Read a public page and share its text with your next message. Tools select enabled providers and fall back automatically.';
    root.querySelector(':scope > p:last-child')!.textContent = 'Snapshots expire after one hour. Provider configuration and tests are in Settings.';
  } else if (options.view === 'settings') root.querySelector(':scope > p')!.textContent = 'Check individual integrations here. No passwords or API tokens belong in chat. Tests consume provider allowance.';
  const status = host.querySelector<HTMLElement>('[data-browser-status]')!;
  const snapshotsEl = host.querySelector<HTMLElement>('[data-browser-snapshots]')!;
  const handoffsEl = host.querySelector<HTMLElement>('[data-browser-handoffs]')!;
  let working = false;
  let sequence = 0;
  let snapshots: Snapshot[] = [];
  let handoffs: Handoff[] = [];
  function display() {
    host.querySelector('summary')!.textContent = `Browser & setup${snapshots.length || handoffs.length ? ` (${snapshots.length} ${snapshots.length === 1 ? 'page' : 'pages'}, ${handoffs.length} ${handoffs.length === 1 ? 'step' : 'steps'})` : ''}`;
    snapshotsEl.innerHTML = snapshots.map(s => `<details class="studio-browser-card"><summary>${esc(s.url)}</summary><p>${esc(s.provider)} · ${esc(s.checkedAt)} · public snapshot</p><pre data-snapshot-text="${esc(s.id)}"></pre><button type="button" class="studio-btn secondary" data-use-snapshot="${esc(s.id)}">Use in next message</button><button type="button" class="studio-btn secondary" data-forget="${esc(s.id)}">Remove snapshot</button><ul>${s.links.slice(0, 12).filter(safeLink).map(link => `<li><button type="button" class="studio-browser-link" data-follow="${esc(link)}">${esc(link)}</button></li>`).join('')}</ul></details>`).join('');
    for (const pre of snapshotsEl.querySelectorAll<HTMLElement>('[data-snapshot-text]')) pre.textContent = snapshots.find(s => s.id === pre.dataset.snapshotText)?.text ?? '';
    handoffsEl.innerHTML = handoffs.map(h => `<section class="studio-browser-card"><h3>${esc(h.title)}</h3><p>${esc(h.instructions)}</p>${safeLink(h.url) ? `<a class="studio-btn secondary" href="${esc(safeLink(h.url))}" target="_blank" rel="noopener noreferrer">Open provider dashboard</a>` : ''}<p>Status: ${esc(h.status)} · expires ${esc(h.expiresAt)}</p><p>${esc(h.verification ?? 'Waiting for your manual step. Opening the dashboard does not verify completion.')}${h.checkedAt ? ' · ' + esc(h.checkedAt) : ''}</p>${h.status !== 'cancelled' ? `<button type="button" class="studio-btn secondary" data-check="${esc(h.id)}">Check & continue</button><button type="button" class="studio-btn secondary" data-confirm="${esc(h.id)}">Continue with my confirmation (unverified)</button><button type="button" class="studio-btn secondary" data-cancel="${esc(h.id)}">Cancel handoff</button>` : ''}<button type="button" class="studio-btn secondary" data-remove="${esc(h.id)}">Remove</button></section>`).join('');
    if (options.view === 'settings') for (const card of [...handoffsEl.children]) {
      const details = document.createElement('details'); details.className = 'studio-handoff-details';
      const summary = document.createElement('summary'); summary.textContent = card.querySelector('h3')?.textContent ?? 'Saved setup step';
      card.before(details); details.append(summary, card); card.querySelector('h3')?.remove();
    }
  }
  async function refresh() {
    const sessionId = options.sessionId(); const current = ++sequence;
    try {
      const res = await fetch(`/api/studio/ai/browser?sessionId=${encodeURIComponent(sessionId)}${options.view === 'settings' ? '&scope=integrations' : ''}`); const data = await res.json();
      if (options.sessionId() !== sessionId || current !== sequence || !host.isConnected) return;
      if (!res.ok || !data.ok) throw new Error(data.message ?? 'Saved browser steps unavailable.');
      snapshots = data.snapshots ?? []; handoffs = data.handoffs ?? []; display();
    } catch(error) { if (options.sessionId() === sessionId && current === sequence) status.textContent = error instanceof Error ? error.message : 'Saved steps unavailable.'; }
  }
  async function perform(operation: string, extra: Record<string, unknown> = {}) {
    if (working || options.busy()) { status.textContent = 'Wait for the current request to finish.'; return; }
    if (options.webMode() === 'off' && ['read','setup','check','confirm'].includes(operation)) { status.textContent = 'Web tools are off. Choose Auto or On first.'; return; }
    const sessionId = options.sessionId(); working = true; status.textContent = operation === 'check' ? 'Running a bounded live integration check…' : 'Working…';
    host.querySelectorAll<HTMLButtonElement>('button').forEach(b => b.disabled = true);
    try {
      const res = await fetch('/api/studio/ai/browser', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ operation, sessionId: options.view === 'settings' && extra.id ? handoffs.find(h => h.id === extra.id)?.sessionId ?? sessionId : sessionId, webMode: options.webMode(), ...extra }) });
      const data = await res.json();
      if (options.sessionId() !== sessionId || !host.isConnected) return;
      if (!res.ok || !data.ok) throw new Error([data.message ?? 'Request did not complete.', ...(data.page?.attempts ?? []).map((a: { provider: string; status: string }) => `${a.provider}: ${a.status}`)].join(' · '));
      status.textContent = data.handoff?.verification ?? (operation === 'read' ? `Read with ${data.snapshot.provider}. Select Use in next message to share this evidence.` : 'Saved.');
      await refresh();
      if (options.view !== 'settings' && ((operation === 'check' && data.handoff?.status === 'verified') || operation === 'confirm')) options.use('handoff', data.handoff.id, 'Continue the setup task using the saved handoff result. State exactly what was verified and what still needs my intervention.', true);
    } catch(error) { if (options.sessionId() === sessionId) status.textContent = error instanceof Error ? error.message : 'Browser request failed.'; }
    finally { working = false; host.querySelectorAll<HTMLButtonElement>('button').forEach(b => b.disabled = false); }
  }
  host.querySelector<HTMLFormElement>('[data-browser-read]')!.onsubmit = event => { event.preventDefault(); const data = new FormData(event.currentTarget as HTMLFormElement); void perform('read', { url: data.get('url'), render: data.get('render') === 'on' }); };
  host.querySelector<HTMLFormElement>('[data-browser-setup]')!.onsubmit = event => { event.preventDefault(); const data = new FormData(event.currentTarget as HTMLFormElement); void perform('setup', { provider: data.get('provider') }); };
  host.addEventListener('click', event => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button'); if (!button || working) return;
    if (button.hasAttribute('data-browser-refresh')) { void refresh(); return; }
    if (button.dataset.follow) { const input = host.querySelector<HTMLInputElement>('[name="url"]')!; input.value = button.dataset.follow; void perform('read', { url: button.dataset.follow }); return; }
    if (button.dataset.useSnapshot) { if (options.webMode() === 'off') { status.textContent = 'Choose Web Auto or On to share a public snapshot.'; return; } if (options.busy()) { status.textContent = 'Wait for the assistant to finish.'; return; } const s = snapshots.find(s => s.id === button.dataset.useSnapshot); if (s) { options.use('snapshot', s.id, `Read the selected public page snapshot and help me with it: ${s.url}`, false); status.textContent = 'Snapshot selected for your next message. Edit your question below.'; } return; }
    for (const operation of ['check', 'confirm', 'cancel', 'remove', 'forget']) if (button.dataset[operation]) { void perform(operation, { id: button.dataset[operation] }); return; }
  });
  return { refresh, reset() { sequence++; snapshots = []; handoffs = []; status.textContent = ''; display(); void refresh(); } };
}
