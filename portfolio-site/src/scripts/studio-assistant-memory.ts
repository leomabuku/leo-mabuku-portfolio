interface SavedChat { id: string; title: string; expiresAt: string; taskId?: string; messages?: Array<{ role: 'user' | 'assistant'; content: string; label?: string; mode?: string; artifacts?: Array<{ name: string; format: string; content: string }>; imageRequest?: { prompt: string } | null; generatedImage?: { url: string; name: string } }> }
interface Memory { id: string; kind: 'preference' | 'task'; text: string; progress?: string; sessionId?: string; updatedAt: string }
const escape = (s: string) => s.replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]!));
async function api(path: string, body?: unknown, method?: string) {
  const response = await fetch('/api/studio/ai/' + path, body || method ? { method: method ?? 'POST', headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) } : undefined);
  const data = await response.json();
  if (!response.ok || !data.ok) throw new Error(data.message ?? `Request failed (${response.status}).`);
  return data;
}
export function bindAssistantMemory(container: HTMLElement, open: (chat: SavedChat) => void, isBusy: () => boolean) {
  const host = container.querySelector<HTMLElement>('[data-assistant-memory]');
  if (!host) return { refresh: async () => {} };
  host.innerHTML = `<details class="studio-chat-library"><summary>Chats &amp; shared memory</summary>
    <p class="studio-muted">Chats expire 30 days after creation. Approved preferences stay until you remove them. Build progress stays until you mark its goals complete. Every model uses the same memory.</p>
    <p role="status" data-memory-status></p>
    <div data-model-awareness></div>
    <div data-auto-policy></div>
    <h3>Recent chats</h3><div data-chat-list></div>
    <h3>Preferences &amp; active builds</h3><div data-memory-list></div>
    <form data-memory-form><label>Remember an approved preference or build goal<textarea data-memory-text rows="3" maxlength="2000" required placeholder="For example: Use British English and explain trade-offs."></textarea></label>
      <label>Memory type<select data-memory-kind><option value="preference">Preference (keep)</option><option value="task">Build goal (until complete)</option></select></label>
      <button class="studio-btn secondary" type="submit">Approve &amp; save memory</button></form>
    <p class="studio-muted">Memory is context, not model training. Do not save passwords, API keys or other secrets.</p>
  </details>`;
  const status = host.querySelector<HTMLElement>('[data-memory-status]')!;
  async function refresh() {
    try {
      const [history, memory, policy, awareness] = await Promise.all([api('sessions'), api('memory'), api('policy').catch(() => null), api('models').catch(() => null)]);
      const awarenessHost = host!.querySelector<HTMLElement>('[data-model-awareness]')!;
      if (awareness) {
        const registry = awareness.registry;
        const soon = Object.entries(registry?.expirations ?? {}).filter(([, date]) => { const remaining = Date.parse(String(date)) - Date.now(); return remaining > 0 && remaining <= 14 * 86400000; });
        awarenessHost.innerHTML = `<details><summary>Web &amp; model awareness</summary><p>Shared web providers: ${escape((awareness.web?.enabled ?? []).join(', ') || 'key-free fallback only')}. Local API limit: ${escape(String(awareness.web?.dailyLimit ?? 20))} calls per enabled provider per UTC day.</p><p>Official OpenRouter catalogue: ${escape(registry?.checkedAt ?? 'not checked yet')}. New free-model activation: ${awareness.enabled ? 'enabled after a successful smoke test' : 'disabled until configured'}. Other providers still use the reviewed catalogue and temporary failure cooldowns.</p>${soon.map(([id, date]) => `<p>Retiring soon: ${escape(id)} on ${escape(String(date))}</p>`).join('')}${awareness.error ? `<p>Last refresh problem: ${escape(awareness.error.message)}</p>` : ''}<button type="button" class="studio-btn secondary" data-refresh-models>Check official model catalogue</button><p data-model-refresh-status role="status"></p></details>`;
        awarenessHost.querySelector<HTMLButtonElement>('[data-refresh-models]')!.onclick = async event => {
          if (isBusy()) return;
          const button = event.currentTarget as HTMLButtonElement; button.disabled = true;
          const output = awarenessHost.querySelector<HTMLElement>('[data-model-refresh-status]')!;
          try { const result = await api('models', {}); output.textContent = result.report.skipped ?? `Catalogue checked; ${result.report.activated} tested free models available. Reload to refresh the model picker.`; }
          catch(e) { output.textContent = (e as Error).message; }
          finally { button.disabled = false; }
        };
      }
      const policyHost = host!.querySelector<HTMLElement>('[data-auto-policy]')!;
      if (policy?.models?.length) {
        policyHost.innerHTML = `<details><summary>Free-tier providers allowed in Auto</summary><p>These endpoints offer trial or free access but may bill on another account plan. Enable only after checking your provider dashboard and terms. Paid-only models remain manual. Server-configured approvals stay enabled until their environment setting is removed.</p><form data-policy-form>${policy.models.map((m: {id: string; label: string}) => `<label class="studio-policy-choice"><input type="checkbox" value="${escape(m.id)}" ${policy.approved.includes(m.id) ? 'checked' : ''}>${escape(m.label)}</label>`).join('')}<label><input type="checkbox" data-policy-ack required> I checked that these models may be used automatically on my account.</label><button class="studio-btn secondary">Save Auto permissions</button></form></details>`;
        policyHost.querySelector<HTMLFormElement>('[data-policy-form]')!.onsubmit = async event => {
          event.preventDefault(); if (isBusy()) return;
          try { await api('policy', { approved: [...policyHost.querySelectorAll<HTMLInputElement>('input[value]:checked')].map(i => i.value), acknowledge: policyHost.querySelector<HTMLInputElement>('[data-policy-ack]')!.checked }); status.textContent = 'Auto permissions saved. Reload to refresh picker labels.'; }
          catch(e) { status.textContent = (e as Error).message; }
        };
      }
      const chats = history.sessions as SavedChat[] ?? [];
      const items = memory.items as Memory[] ?? [];
      host!.querySelector('[data-chat-list]')!.innerHTML = chats.length ? chats.map(chat => `<div class="studio-memory-row"><button type="button" class="studio-btn secondary" data-open-chat="${escape(chat.id)}">${escape(chat.title)}</button><small>Expires ${escape(chat.expiresAt.slice(0,10))}</small><button type="button" class="studio-btn secondary" data-delete-chat="${escape(chat.id)}" aria-label="Delete chat ${escape(chat.title)}">Delete</button></div>`).join('') : '<p class="studio-muted">No saved chats yet.</p>';
      host!.querySelector('[data-memory-list]')!.innerHTML = items.length ? items.map(item => `<article class="studio-memory-row"><div><span class="studio-badge">${item.kind === 'preference' ? 'Approved preference' : 'Active build goal'}</span><p>${escape(item.text)}</p>${item.progress ? `<details><summary>Latest progress (not deployment proof)</summary><p class="studio-memory-progress">${escape(item.progress)}</p></details>` : ''}</div>${item.kind === 'task' ? `<button type="button" class="studio-btn secondary" data-continue-task="${escape(item.id)}">Continue build</button>` : ''}<button type="button" class="studio-btn secondary" data-remove-memory="${escape(item.id)}">${item.kind === 'task' ? 'Goals complete · clear' : 'Forget'}</button></article>`).join('') : '<p class="studio-muted">No approved preferences or active builds.</p>';
      host!.querySelectorAll<HTMLButtonElement>('[data-open-chat]').forEach(button => { button.onclick = async () => {
        if (isBusy()) return;
        try { const data = await api(`sessions?id=${encodeURIComponent(button.dataset.openChat!)}`); open(data.chat); status.textContent = 'Chat resumed. Its original expiry is unchanged. Old replies are shown as history, not new live checks.'; }
        catch(e) { status.textContent = (e as Error).message; }
      }; });
      host!.querySelectorAll<HTMLButtonElement>('[data-delete-chat]').forEach(button => { button.onclick = async () => {
        if (isBusy() || !window.confirm('Delete this transcript? Approved preferences and unfinished goals remain separately.')) return;
        try { await api(`sessions?id=${encodeURIComponent(button.dataset.deleteChat!)}`, undefined, 'DELETE'); await refresh(); }
        catch(e) { status.textContent = (e as Error).message; }
      }; });
      host!.querySelectorAll<HTMLButtonElement>('[data-continue-task]').forEach(button => { button.onclick = () => {
        if (isBusy()) return;
        open({ id: crypto.randomUUID(), title: 'Continue build', taskId: button.dataset.continueTask, expiresAt: '', messages: [] });
        status.textContent = 'Continuing this build in a new chat. Its goal and progress are in shared memory.';
      }; });
      host!.querySelectorAll<HTMLButtonElement>('[data-remove-memory]').forEach(button => { button.onclick = async () => {
        if (isBusy()) return;
        try { await api('memory', { operation: 'delete', id: button.dataset.removeMemory }); await refresh(); status.textContent = 'Memory removed for all models.'; }
        catch(e) { status.textContent = (e as Error).message; }
      }; });
      status.textContent = '';
    } catch(e) { status.textContent = (e as Error).message; }
  }
  host.querySelector<HTMLFormElement>('[data-memory-form]')!.onsubmit = async event => {
    event.preventDefault();
    if (isBusy()) return;
    const input = host.querySelector<HTMLTextAreaElement>('[data-memory-text]')!;
    const kind = host.querySelector<HTMLSelectElement>('[data-memory-kind]')!.value;
    try { await api('memory', { operation: 'save', kind, text: input.value }); input.value = ''; await refresh(); status.textContent = 'Approved memory saved for every model.'; }
    catch(e) { status.textContent = (e as Error).message; }
  };
  return { refresh };
}
