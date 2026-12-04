import { bindStudioBrowser } from './studio-browser';
export interface SavedChat { id: string; title: string; expiresAt: string; taskId?: string; messages?: Array<{ role: 'user' | 'assistant'; content: string; label?: string; mode?: string; artifacts?: Array<{ name: string; format: string; content: string }>; imageRequest?: { prompt: string } | null; generatedImage?: { url: string; name: string } }> }
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]!));
export async function assistantApi(path: string, body?: unknown, method?: string) {
  const response = await fetch('/api/studio/ai/' + path, body !== undefined || method ? { method: method ?? 'POST', headers: { 'Content-Type': 'application/json' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) } : undefined);
  const data = await response.json();
  if (!response.ok || !data.ok) throw new Error(data.message ?? `Request failed (${response.status}).`);
  return data;
}
/** History belongs to navigation. Preferences, provider access and diagnostics
 * live in Settings instead of taking over the conversation. */
export function bindAssistantMemory(container: HTMLElement, open: (chat: SavedChat) => void, isBusy: () => boolean) {
  const globalHost = document.querySelector<HTMLElement>('[data-studio-chat-nav]');
  const drawer = container.querySelector<HTMLDialogElement>('[data-history-dialog]');
  const localHost = container.querySelector<HTMLElement>('[data-assistant-history]');
  const hosts = [globalHost, localHost].filter((h): h is HTMLElement => Boolean(h));
  let sessions: SavedChat[] = [];
  function paint(host: HTMLElement) {
    host.innerHTML = `<div class="studio-history-head"><strong>Conversations</strong><button type="button" class="studio-icon-btn" data-close-history aria-label="Close conversations">×</button></div>
      <button type="button" class="studio-history-new" data-history-new><i class="ph ph-plus" aria-hidden="true"></i> New chat</button>
      <label class="studio-history-search"><span class="sr-only">Search conversations</span><input type="search" data-history-filter placeholder="Search chats…" /></label>
      <div class="studio-history-list" data-history-list></div>
      <div class="studio-history-tools"><button type="button" data-history-pages><i class="ph ph-globe" aria-hidden="true"></i> Web pages</button><button type="button" data-history-settings><i class="ph ph-gear-six" aria-hidden="true"></i> Preferences & integrations</button><small>Chats expire after 30 days.</small></div><p class="studio-muted" data-history-status role="status"></p>`;
    const list = host.querySelector<HTMLElement>('[data-history-list]')!;
    function draw(query = '') {
      const filtered = sessions.filter(c => c.title.toLowerCase().includes(query.toLowerCase()));
      list.innerHTML = filtered.length ? filtered.map(c => `<div class="studio-history-item"><button type="button" data-history-open="${esc(c.id)}" title="${esc(c.title)}">${esc(c.title)}</button><button type="button" data-history-delete="${esc(c.id)}" aria-label="Delete ${esc(c.title)}">×</button></div>`).join('') : '<p class="studio-muted">No conversations yet.</p>';
      list.querySelectorAll<HTMLButtonElement>('[data-history-open]').forEach(button => { button.onclick = async () => {
        if (isBusy()) return;
        try { const data = await assistantApi(`sessions?id=${encodeURIComponent(button.dataset.historyOpen!)}`); open(data.chat); drawer?.close?.(); }
        catch(e) { host.querySelector('[data-history-status]')!.textContent = (e as Error).message; }
      }; });
      list.querySelectorAll<HTMLButtonElement>('[data-history-delete]').forEach(button => { button.onclick = async () => {
        if (isBusy() || !window.confirm('Delete this chat? Preferences and unfinished goals remain in Settings.')) return;
        try { await assistantApi(`sessions?id=${encodeURIComponent(button.dataset.historyDelete!)}`, undefined, 'DELETE'); await refresh(); }
        catch(e) { host.querySelector('[data-history-status]')!.textContent = (e as Error).message; }
      }; });
    }
    draw();
    host.querySelector<HTMLInputElement>('[data-history-filter]')!.oninput = event => draw((event.target as HTMLInputElement).value);
    host.querySelector<HTMLButtonElement>('[data-close-history]')!.onclick = () => drawer?.close?.();
    host.querySelector<HTMLButtonElement>('[data-history-new]')!.onclick = () => { container.querySelector<HTMLButtonElement>('[data-assistant-reset]')?.click(); drawer?.close?.(); };
    host.querySelector<HTMLButtonElement>('[data-history-pages]')!.onclick = () => container.dispatchEvent(new CustomEvent('studio:open-pages'));
    host.querySelector<HTMLButtonElement>('[data-history-settings]')!.onclick = () => { drawer?.close?.(); document.querySelector<HTMLButtonElement>('[data-studio-tab="settings"]')?.click(); };
  }
  async function refresh() {
    try { sessions = (await assistantApi('sessions')).sessions ?? []; for (const host of hosts) paint(host); }
    catch(e) { for (const host of hosts) host.innerHTML = `<p class="studio-muted">${esc((e as Error).message)}</p>`; }
  }
  return { refresh };
}

export async function renderAssistantPreferences(host: HTMLElement) {
  host.innerHTML = '<p class="studio-muted">Loading assistant settings…</p>';
  const [memory, policy, awareness] = await Promise.all([
    assistantApi('memory').catch(e => ({ items: [], message: e.message })),
    assistantApi('policy').catch(() => null), assistantApi('models').catch(() => null),
  ]);
  const items = memory.items ?? [];
  host.innerHTML = `<section class="studio-settings-section" aria-labelledby="agent-memory-title"><div class="studio-section-heading"><div><h3 id="agent-memory-title">Memory & personalisation</h3><p class="studio-muted">Shared across models. Inspect, edit or forget anything here.</p></div></div>
    ${memory.message ? `<p class="studio-error">${esc(memory.message)}</p>` : `<label class="studio-switch-row"><span><strong>Learn my preferences</strong><small>Remember stated writing, appearance and workflow preferences from your messages. Not model training; no sensitive profiling.</small></span><input type="checkbox" data-learn-preferences ${memory.learning !== false ? 'checked' : ''}></label>`}
    <p role="status" data-preferences-status></p><div class="studio-preference-list">${items.length ? items.map((m: any) => `<article class="studio-preference-item"><div><span class="studio-badge">${m.kind === 'task' ? 'Active build' : m.source === 'learned' ? 'Learned from you' : 'Saved preference'}</span><p>${esc(m.text)}</p>${m.source === 'learned' ? `<small>Learned ${esc(m.updatedAt?.slice(0, 10))}</small>` : ''}${m.progress || m.evidence ? `<details><summary>${m.kind === 'task' ? 'Progress' : 'Why this was remembered'}</summary><p class="studio-memory-progress">${esc(m.progress ?? m.evidence)}</p></details>` : ''}</div><div class="studio-preference-actions">${m.kind === 'task' ? `<button type="button" class="studio-btn secondary" data-continue-build="${esc(m.id)}">Continue</button>` : `<button type="button" class="studio-btn secondary" data-edit-preference="${esc(m.id)}">Edit</button>`}<button type="button" class="studio-btn secondary" data-forget-preference="${esc(m.id)}">${m.kind === 'task' ? 'Goals complete' : 'Forget'}</button></div></article>`).join('') : '<p class="studio-muted">Nothing saved yet. Tell the assistant how you prefer to work, or add a preference below.</p>'}</div>
    <form class="studio-preference-form" data-memory-form><label>New preference or build goal<textarea data-memory-text rows="3" maxlength="2000" required placeholder="For example: I prefer concise answers with code examples."></textarea></label><label>Type<select data-memory-kind><option value="preference">Preference</option><option value="task">Build goal</option></select></label><button class="studio-btn secondary">Save memory</button></form></section>
    <section class="studio-settings-section"><h3>Web tools & model discovery</h3><p class="studio-muted">A configured key is not proof of a successful connection. Tests use a small amount of your API allowance.</p>
    <div class="studio-provider-grid">${(awareness?.web?.providers ?? []).map((p: any) => `<div class="studio-provider-row"><div><strong>${esc(p.id)}</strong><small>${esc(p.key)}</small></div><span class="studio-badge ${p.enabled && p.configured ? 'ok' : ''}">${!p.configured ? 'Key missing' : !p.enabled ? 'Disabled' : 'Configured'}</span><small>${esc(p.used)} / ${esc(awareness.web.dailyLimit)} local calls today</small></div>`).join('') || '<p class="studio-muted">Provider status unavailable.</p>'}</div>
    <p class="studio-muted">Enable providers with STUDIO_WEB_PROVIDERS only after approving their allowance and billing terms. Browser rendering needs CF_BROWSER_API_TOKEN, CF_BROWSER_ACCOUNT_ID and exact public hosts in STUDIO_BROWSER_HOSTS, plus cloudflare in the opt-in list. Redeploy Pages after changes. Local call limits are not a monetary cap. Provider checks below support fixed live integration checks and resumable manual steps; no remote authenticated control.</p>
    <p class="studio-muted">Cloudflare browser account ID: ${awareness?.web?.browser?.accountConfigured ? 'present' : 'missing'}. Approved exact hosts: ${esc((awareness?.web?.browser?.hosts ?? []).join(', ') || 'none')}. Keys and configuration are not a successful live test.</p><div class="studio-settings-actions"><button type="button" class="studio-btn secondary" data-test-web>Test search & site reader</button><button type="button" class="studio-btn secondary" data-refresh-models>Refresh model catalogue</button></div><p role="status" data-integration-status></p>
    <p class="studio-muted">Catalogue: ${esc(awareness?.registry?.checkedAt ?? 'not checked')}. Discovery: ${awareness?.enabled ? 'enabled' : 'off; set AI_MODEL_DISCOVERY=true on Pages and the Worker to enable'}.${awareness?.openrouterConfigured === false ? ' OPENROUTER_API_KEY is missing on Pages.' : ''}</p></section>
    <section class="studio-settings-section"><details><summary>Auto model permissions</summary><p class="studio-muted">Only enable trial providers after checking their account terms and billing limits. Paid-only models stay manual.</p><form data-policy-form>${(policy?.models ?? []).map((m: any) => `<label class="studio-policy-choice"><input type="checkbox" value="${esc(m.id)}" ${policy.approved.includes(m.id) ? 'checked' : ''}>${esc(m.label)}</label>`).join('')}<label class="studio-policy-choice"><input type="checkbox" data-policy-ack required>I checked my account permits automatic use.</label><button class="studio-btn secondary">Save permissions</button></form></details></section>`;
  for (const [index, section] of [...host.querySelectorAll<HTMLElement>(':scope > .studio-settings-section')].entries()) {
    const group = document.createElement('details'); group.className = 'studio-settings-group';
    const summary = document.createElement('summary');
    summary.textContent = ['Memory & personalisation', 'Web connections & diagnostics', 'Automatic model permissions'][index];
    group.append(summary); section.replaceWith(group); group.append(section);
    if (index === 2) { const inner = section.querySelector('details'); if (inner) { inner.querySelector('summary')?.remove(); inner.replaceWith(...inner.childNodes); } }
  }
  const webGroup = host.querySelectorAll('.studio-settings-group')[1];
  const setup = document.createElement('div'); setup.className = 'studio-settings-section'; webGroup.append(setup);
  bindStudioBrowser(setup, { view: 'settings', sessionId: () => 'integration-setup', webMode: () => 'auto', busy: () => false, use: () => {} }).refresh();
  const test = document.createElement('button'); test.type = 'button'; test.className = 'studio-btn secondary'; test.textContent = 'Test model connection';
  const modelStatus = document.createElement('p'); modelStatus.setAttribute('role', 'status'); webGroup.append(test, modelStatus);
  test.onclick = async () => { test.disabled = true; modelStatus.textContent = 'Checking model connection…'; try { const res = await fetch('/api/studio/ai/check'); const data = await res.json(); modelStatus.textContent = data.reply ?? data.message ?? (data.ok ? 'Model connection successful.' : 'Model connection unavailable.'); } catch { modelStatus.textContent = 'Connection check failed. Try again later.'; } finally { test.disabled = false; } };
  const status = host.querySelector<HTMLElement>('[data-preferences-status]')!;
  const perform = async (operation: () => Promise<unknown>) => { try { await operation(); await renderAssistantPreferences(host); } catch(e) { status.textContent = (e as Error).message; } };
  host.querySelector<HTMLInputElement>('[data-learn-preferences]')?.addEventListener('change', event => void perform(() => assistantApi('memory', { operation: 'learning', learning: (event.target as HTMLInputElement).checked })));
  host.querySelectorAll<HTMLButtonElement>('[data-forget-preference]').forEach(button => button.onclick = () => { if (window.confirm('Remove this memory for every model?')) void perform(() => assistantApi('memory', { operation: 'delete', id: button.dataset.forgetPreference })); });
  host.querySelectorAll<HTMLButtonElement>('[data-edit-preference]').forEach(button => button.onclick = () => {
    const item = items.find((m: any) => m.id === button.dataset.editPreference); const text = window.prompt('Edit this preference', item.text);
    if (text?.trim()) void perform(() => assistantApi('memory', { operation: 'save', id: item.id, kind: 'preference', text }));
  });
  host.querySelectorAll<HTMLButtonElement>('[data-continue-build]').forEach(button => button.onclick = () => window.dispatchEvent(new CustomEvent('studio:continue-build', { detail: button.dataset.continueBuild })));
  host.querySelector<HTMLFormElement>('[data-memory-form]')!.onsubmit = event => { event.preventDefault(); void perform(() => assistantApi('memory', { operation: 'save', kind: host.querySelector<HTMLSelectElement>('[data-memory-kind]')!.value, text: host.querySelector<HTMLTextAreaElement>('[data-memory-text]')!.value })); };
  const integrationStatus = host.querySelector<HTMLElement>('[data-integration-status]')!;
  for (const [selector, body] of [['[data-test-web]', { operation: 'web-test' }], ['[data-refresh-models]', {}]] as const) host.querySelector<HTMLButtonElement>(selector)!.onclick = async event => {
    const button = event.currentTarget as HTMLButtonElement; button.disabled = true; integrationStatus.textContent = 'Checking…';
    try {
      const data = await assistantApi('models', body);
      integrationStatus.textContent = data.search ? `Search: ${data.search.ok ? `${data.search.provider}, ${data.search.results} results` : 'unavailable'}. Site reader: ${data.page.ok ? 'working' : data.page.error ?? 'failed'}. ${(data.search.attempts ?? []).map((a: any) => `${a.provider}: ${a.status}`).join(' · ')}` : data.report.skipped ?? `Catalogue checked. ${data.report.activated} tested free models available.`;
    } catch(e) { integrationStatus.textContent = (e as Error).message; } finally { button.disabled = false; }
  };
  host.querySelector<HTMLFormElement>('[data-policy-form]')!.onsubmit = event => { event.preventDefault(); void perform(() => assistantApi('policy', { approved: [...host.querySelectorAll<HTMLInputElement>('[data-policy-form] input[value]:checked')].map(i => i.value), acknowledge: host.querySelector<HTMLInputElement>('[data-policy-ack]')!.checked })); };
}
