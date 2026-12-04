import { studioFetch } from './studio-api';
import { renderAssistantMarkdown } from './studio-markdown';
import { openProposalPreview, type PreviewChange } from './studio-proposal-preview';

export interface TestingSession { id: string; label: string; expiresAt: number; requests: number }
interface Section { id: string; label: string; content: string }
interface ChatMessage { role: 'user' | 'assistant'; content: string }
/** Fragments never reach the server/referrer. Remove the secret before any API
 * request, and hold it in memory only until the tester deliberately redeems it. */
export function takeTestingInvite(): string {
  const match = /^#tester=([a-f0-9-]{36}\.[a-f0-9]{64})$/.exec(location.hash);
  if (!location.hash.startsWith('#tester=')) return '';
  const url = new URL(location.href); url.hash = ''; history.replaceState(null, '', url);
  return match?.[1] ?? '';
}
export function renderTestingEntry(host: HTMLElement, token: string, enter: (session: TestingSession) => void) {
  const group = document.createElement('details'); group.className = 'studio-testing-entry'; group.open = Boolean(token);
  group.innerHTML = `<summary>Have a testing invite?</summary><p>Try a private, preview-only workspace for 30 minutes. No GitHub account is needed. Leo can see your name, session times, sections you try, draft validation and Assistant request outcomes, and generate an AI activity summary. Full messages and draft values are not recorded. The first 200 events are kept; logs become eligible for cleanup after about 8 days, when Leo next opens invite management. Do not enter sensitive information. Enter your name to start your own session. Shared links accept new testers for 24 hours; your timer starts when you join.</p><form data-testing-redeem><label>Your name<input name="name" required maxlength="80" autocomplete="name" placeholder="Your name" /></label><label>Testing token<input name="token" required autocomplete="off" spellcheck="false" maxlength="101" placeholder="Paste the token Leo sent you" /></label><button class="studio-btn" type="submit">Start 30-minute testing session</button></form><p role="status" data-testing-entry-status></p>`;
  host.append(group);
  const input = group.querySelector<HTMLInputElement>('[name=token]')!; input.value = token;
  group.querySelector<HTMLFormElement>('form')!.onsubmit = async event => {
    event.preventDefault();
    const button = group.querySelector<HTMLButtonElement>('button')!; const status = group.querySelector<HTMLElement>('[role="status"]')!;
    button.disabled = true; status.textContent = 'Checking your invite…';
    const result = await studioFetch<TestingSession>('/api/studio/testing/redeem', { method: 'POST', body: JSON.stringify({ token: input.value.trim(), name: (group.querySelector<HTMLInputElement>('[name=name]')!).value.trim() }) });
    button.disabled = false;
    if (!result.ok || !result.data) { status.textContent = result.message; return; }
    input.value = ''; group.remove(); enter(result.data);
  };
}
/** Independent UI and cookie: never mounts owner screens or reuses the owner
 * agent. Drafts and conversations live only in this page's memory, not storage. */
export async function renderTestingStudio(host: HTMLElement, session: TestingSession): Promise<() => void> {
  host.innerHTML = `<div class="studio-shell studio-testing-shell"><aside class="studio-sidebar"><div class="studio-monogram" hidden><img class="brand-mark" src="/icons/leo-studio-192.png" alt="" width="34" height="34" /><span><strong>Leo Studio</strong><span>Temporary tester · preview only</span></span></div><div class="studio-testing-timer"><span data-testing-label></span><strong data-testing-countdown role="timer" aria-label="Testing time remaining"></strong></div><nav class="studio-nav" aria-label="Testing workspace"><button type="button" data-testing-tab="assistant" aria-selected="true"><i class="ph ph-sparkle" aria-hidden="true"></i><span>Assistant</span></button><button type="button" data-testing-tab="editor" aria-selected="false"><i class="ph ph-pencil-simple-line" aria-hidden="true"></i><span>Site Editor</span></button><button type="button" data-testing-end><i class="ph ph-sign-out" aria-hidden="true"></i><span>End session</span></button></nav><p class="studio-muted studio-testing-privacy">Public content only. No publishing, GitHub access, uploads or owner data.</p></aside><main class="studio-main studio-testing-main"><header><p class="studio-eyebrow">Testing sandbox</p><h1 data-testing-title>Assistant</h1><p class="studio-muted">Explore public content and preview draft changes. Nothing you do here can change the live portfolio.</p><p class="studio-alert" role="status" data-testing-status>Loading public sections…</p></header><section data-testing-workspace hidden><div class="studio-testing-selectors"><label>Public section<select data-testing-section></select></label><label>Record<select data-testing-record></select></label></div><section data-testing-chat><div class="studio-assistant-transcript studio-testing-transcript" data-testing-transcript aria-live="polite"></div><form data-testing-chat-form><label>Your message<textarea name="message" rows="3" maxlength="6000" required placeholder="Try: make this introduction more concise"></textarea></label><div class="studio-testing-actions"><small data-testing-allowance></small><button class="studio-btn secondary" type="button" data-testing-reset-chat>New chat</button><button class="studio-btn" type="submit">Send</button></div></form></section><section data-testing-editor hidden><p class="studio-muted">Edit the selected public record below, then validate and preview. Drafts are kept only in this tab and disappear on reload or expiry.</p><form data-testing-editor-form><div data-testing-fields class="studio-testing-fields"></div><div class="studio-testing-actions"><button class="studio-btn" type="submit">Validate & preview draft</button><button class="studio-btn secondary" type="button" data-testing-reset-draft>Reset section</button></div></form></section><section class="studio-testing-preview" data-testing-preview hidden aria-label="Unpublished content preview"><h2>Draft preview <span class="studio-badge">Not published</span></h2><p class="studio-muted">Content preview, not a full site build. Review the exact draft below. Only the homepage hero supports a real page-layout overlay.</p><div class="pv-frame"><div class="pv-page" data-testing-preview-content></div></div><button class="studio-btn secondary" data-testing-layout type="button" hidden>Preview in homepage layout</button><details><summary>Before / after</summary><h3>Original selected record</h3><pre data-testing-before tabindex="0"></pre><h3>Proposed selected record</h3><pre data-testing-after tabindex="0"></pre></details><p class="studio-muted">Publishing and pull-request creation are unavailable to testers.</p></section></section></main></div>`;
  host.querySelector('[data-testing-label]')!.textContent = session.label;
  const status = host.querySelector<HTMLElement>('[data-testing-status]')!;
  const workspace = host.querySelector<HTMLElement>('[data-testing-workspace]')!;
  const sectionSelect = host.querySelector<HTMLSelectElement>('[data-testing-section]')!;
  const recordSelect = host.querySelector<HTMLSelectElement>('[data-testing-record]')!;
  const fields = host.querySelector<HTMLElement>('[data-testing-fields]')!;
  const transcript = host.querySelector<HTMLElement>('[data-testing-transcript]')!;
  const editorForm = host.querySelector<HTMLFormElement>('[data-testing-editor-form]')!;
  const chatForm = host.querySelector<HTMLFormElement>('[data-testing-chat-form]')!;
  const preview = host.querySelector<HTMLElement>('[data-testing-preview]')!;
  let sections: Section[] = [];
  const drafts = new Map<string, string>();
  let messages: ChatMessage[] = [];
  let busy = false; let ended = false; let used = session.requests;
  let latestChange: PreviewChange | null = null;
  let lastCheck = Date.now();
  let timer: ReturnType<typeof setInterval> | undefined;
  const currentSection = () => sections.find(s => s.id === sectionSelect.value)!;
  const data = () => JSON.parse(drafts.get(currentSection().id) ?? currentSection().content);
  const index = () => Number(recordSelect.value || 0);
  const recordOf = (value: unknown) => Array.isArray(value) ? value[index()] : value;
  const record = () => recordOf(data()) as Record<string, unknown>;
  const label = (key: string) => key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, x => x.toUpperCase());
  const controls = () => host.querySelectorAll<HTMLInputElement | HTMLButtonElement | HTMLTextAreaElement | HTMLSelectElement>('input,button,textarea,select');
  function allowance() { host.querySelector('[data-testing-allowance]')!.textContent = `${used}/10 AI requests used · Auto free models`; }
  function setBusy(value: boolean) { busy = value; for (const control of controls()) if (!control.hasAttribute('data-testing-end')) control.disabled = value || ended; }
  function closePreviews() { for (const dialog of document.querySelectorAll<HTMLDialogElement>('dialog.studio-rendered-preview')) { dialog.close(); dialog.remove(); } }
  function finish(message: string) {
    if (ended) return; ended = true; if (timer) clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); closePreviews();
    messages = []; drafts.clear(); sections = []; latestChange = null; setBusy(false);
    workspace.replaceChildren(); workspace.hidden = true; status.textContent = message;
    host.querySelector('[data-testing-countdown]')!.textContent = 'Session ended';
    const reload = document.createElement('a'); reload.href = '/studio/'; reload.className = 'studio-btn secondary'; reload.textContent = 'Use another invite'; status.after(reload);
  }
  function logActivity(action: string) { if (!ended) void studioFetch('/api/studio/testing/events', { method: 'POST', body: JSON.stringify({ action, section: sections.length ? currentSection().id : undefined }) }); }
  function acceptFailure(result: { status: number; message: string }) { if (result.status === 401) finish(result.message); else status.textContent = result.message; }
  async function verify() {
    if (ended) return;
    const result = await studioFetch<TestingSession>('/api/studio/testing/session');
    if (ended) return;
    if (result.status === 401) finish('Testing access has expired or was revoked. Ask Leo for a new invite.');
    else if (result.ok && result.data) { used = result.data.requests; allowance(); }
    else status.textContent = 'Unable to verify testing access. New actions still require a valid server session.';
  }
  function onVisible() { if (document.visibilityState === 'visible') { tick(); void verify(); } }
  function tick() {
    if (ended) return;
    const remaining = Math.ceil((session.expiresAt - Date.now()) / 1000);
    if (remaining <= 0) { finish('Your 30-minute testing session has ended. Drafts and chat have been cleared from this page. Ask Leo for a new invite.'); return; }
    host.querySelector('[data-testing-countdown]')!.textContent = `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')} remaining`;
    if (Date.now() - lastCheck >= 30000) { lastCheck = Date.now(); void verify(); }
  }
  host.querySelector<HTMLButtonElement>('[data-testing-end]')!.onclick = async () => {
    const result = await studioFetch('/api/studio/testing/session', { method: 'DELETE' });
    if (result.ok) finish('Testing session ended. This invite cannot be used again.'); else acceptFailure(result);
  };
  function clearPreview() { latestChange = null; preview.hidden = true; host.querySelector('[data-testing-preview-content]')!.replaceChildren(); host.querySelector('[data-testing-before]')!.textContent = ''; host.querySelector('[data-testing-after]')!.textContent = ''; }
  function resetChat() { messages = []; transcript.replaceChildren(); clearPreview(); }
  function fillFields() {
    fields.replaceChildren();
    for (const [key, value] of Object.entries(record())) {
      const wrapper = document.createElement('label'); wrapper.textContent = label(key);
      let input: HTMLInputElement | HTMLTextAreaElement;
      if (typeof value === 'boolean') { input = document.createElement('input'); input.type = 'checkbox'; input.checked = value; }
      else { input = document.createElement('textarea'); input.rows = typeof value === 'object' ? 5 : String(value).length > 160 ? 4 : 2; input.value = typeof value === 'object' ? JSON.stringify(value, null, 2) : String(value ?? ''); input.maxLength = 100000; }
      input.dataset.field = key; if (typeof value === 'object') { const hint = document.createElement('small'); hint.textContent = 'Structured field — valid JSON required'; wrapper.append(hint); }
      wrapper.append(input); fields.append(wrapper);
    }
  }
  function fillRecords() {
    const values = data(); const records = Array.isArray(values) ? values : [values]; recordSelect.replaceChildren();
    recordSelect.closest('label')!.hidden = records.length <= 1;
    host.querySelector('.studio-testing-selectors')!.classList.toggle('studio-testing-single-record', records.length <= 1);
    records.forEach((r, i) => { const option = document.createElement('option'); option.value = String(i); option.textContent = String(r.name ?? r.title ?? r.qualification ?? r.id ?? currentSection().label + ` ${i+1}`); recordSelect.append(option); });
    if (!records.length) { status.textContent = 'No public records in this section.'; return; }
    fillFields(); resetChat();
  }
  function draftFromFields(): string {
    const original = record(); const next = { ...original };
    for (const input of fields.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('[data-field]')) {
      const key = input.dataset.field!; const previous = original[key];
      if (typeof previous === 'boolean') next[key] = (input as HTMLInputElement).checked;
      else if (typeof previous === 'number') { if (!input.value.trim() || !Number.isFinite(Number(input.value))) throw new Error(`${label(key)} must be a number.`); next[key] = Number(input.value); }
      else if (typeof previous === 'object') { try { next[key] = JSON.parse(input.value); } catch { throw new Error(`${label(key)} must contain valid JSON.`); } }
      else next[key] = input.value;
    }
    const values = data(); return JSON.stringify(Array.isArray(values) ? values.map((r,i) => i === index() ? next : r) : next, null, 2) + '\n';
  }
  function showPreview(change: PreviewChange) {
    latestChange = change; preview.hidden = false;
    const draftRecord = recordOf(JSON.parse(change.content)) as Record<string, unknown>;
    const original = recordOf(JSON.parse(currentSection().content));
    host.querySelector('[data-testing-before]')!.textContent = JSON.stringify(original, null, 2);
    host.querySelector('[data-testing-after]')!.textContent = JSON.stringify(draftRecord, null, 2);
    const content = host.querySelector<HTMLElement>('[data-testing-preview-content]')!; content.replaceChildren();
    // Plain DOM only: never inject draft/model HTML, load their images or follow
    // their URLs. The separate hero overlay uses the validated existing helper.
    for (const [key, value] of Object.entries(draftRecord)) {
      const item = document.createElement('section'); const title = document.createElement('strong'); title.textContent = label(key); const text = document.createElement('p'); text.textContent = typeof value === 'object' ? JSON.stringify(value, null, 2) : String(value); item.append(title, text); content.append(item);
    }
    host.querySelector<HTMLButtonElement>('[data-testing-layout]')!.hidden = currentSection().id !== 'hero';
  }
  host.querySelector<HTMLButtonElement>('[data-testing-layout]')!.onclick = () => { if (!ended && latestChange && Date.now() < session.expiresAt) { logActivity('layout_preview'); openProposalPreview([latestChange]); } else tick(); };
  sectionSelect.onchange = () => { if (!busy && !ended) { fillRecords(); logActivity('selected_section'); status.textContent = 'Selected public section. No live changes are made.'; } };
  recordSelect.onchange = () => { if (!busy && !ended) { fillFields(); resetChat(); } };
  fields.addEventListener('input', clearPreview);
  editorForm.onsubmit = async event => {
    event.preventDefault(); if (busy || ended) return; clearPreview();
    let content: string; try { content = draftFromFields(); } catch (error) { status.textContent = (error as Error).message; return; }
    setBusy(true); status.textContent = 'Validating preview-only draft…';
    const result = await studioFetch<{ change: PreviewChange }>('/api/studio/testing/preview', { method: 'POST', body: JSON.stringify({ section: currentSection().id, content }) });
    if (ended) return; setBusy(false);
    if (!result.ok || !result.data) { acceptFailure(result); return; }
    drafts.set(currentSection().id, result.data.change.content); showPreview(result.data.change); status.textContent = 'Draft preview ready. Nothing was saved or published.';
  };
  host.querySelector<HTMLButtonElement>('[data-testing-reset-draft]')!.onclick = () => { if (busy || ended) return; drafts.delete(currentSection().id); fillRecords(); logActivity('reset_draft'); status.textContent = 'Section reset to public content.'; };
  host.querySelector<HTMLButtonElement>('[data-testing-reset-chat]')!.onclick = () => { if (!busy && !ended) { resetChat(); logActivity('reset_chat'); status.textContent = 'New testing conversation. Earlier messages were cleared from this page.'; } };
  function drawChat() {
    transcript.replaceChildren(); for (const message of messages) { const item = document.createElement('article'); item.className = `studio-msg ${message.role}`; const body = document.createElement('div'); body.className = 'studio-markdown'; body.innerHTML = renderAssistantMarkdown(message.content); item.append(body); transcript.append(item); }
    transcript.scrollTop = transcript.scrollHeight;
  }
  chatForm.onsubmit = async event => {
    event.preventDefault(); if (busy || ended) return;
    const input = chatForm.querySelector<HTMLTextAreaElement>('textarea')!; const content = input.value.trim(); if (!content) return;
    // Keep a small bounded conversation; no transcript is written to D1/localStorage.
    const proposedMessages = [...messages.slice(-4), { role: 'user' as const, content }];
    if (proposedMessages.reduce((sum,m) => sum + m.content.length, 0) > 16000) { status.textContent = 'This testing conversation is too long. Start a new chat.'; return; }
    setBusy(true); clearPreview(); status.textContent = 'Preparing an unpublished answer with Auto models…';
    const result = await studioFetch<{ reply: string; change?: PreviewChange; answeredBy: string; fellBack?: boolean }>('/api/studio/testing/chat', { method: 'POST', body: JSON.stringify({ section: currentSection().id, recordIndex: index(), content: drafts.get(currentSection().id) ?? currentSection().content, messages: proposedMessages }) });
    if (ended) return; setBusy(false); void verify();
    if (!result.ok || !result.data) { acceptFailure(result); return; }
    messages = [...proposedMessages, { role: 'assistant', content: result.data.reply }]; input.value = ''; drawChat();
    if (result.data.change) { drafts.set(currentSection().id, result.data.change.content); fillFields(); showPreview(result.data.change); }
    status.textContent = `${result.data.answeredBy}${result.data.fellBack ? ' · used automatic fallback' : ''} · Preview only. Nothing was saved or published.`;
  };
  for (const button of host.querySelectorAll<HTMLButtonElement>('[data-testing-tab]')) button.onclick = () => {
    if (busy || ended) return; const editor = button.dataset.testingTab === 'editor';
    logActivity(button.dataset.testingTab === 'editor' ? 'opened_editor' : 'opened_assistant');
    for (const tab of host.querySelectorAll('[data-testing-tab]')) tab.setAttribute('aria-selected', String(tab === button));
    host.querySelector<HTMLElement>('[data-testing-chat]')!.hidden = editor; host.querySelector<HTMLElement>('[data-testing-editor]')!.hidden = !editor; host.querySelector('[data-testing-title]')!.textContent = editor ? 'Site Editor' : 'Assistant';
  };
  allowance(); tick();
  if (ended) return () => {};
  timer = setInterval(tick, 1000); document.addEventListener('visibilitychange', onVisible);
  const result = await studioFetch<{ sections: Section[] }>('/api/studio/testing/sandbox');
  if (!ended) {
    if (!result.ok || !result.data) acceptFailure(result);
    else { sections = result.data.sections; if (sections.length) { sections.forEach(section => { const option = document.createElement('option'); option.value = section.id; option.textContent = section.label; sectionSelect.append(option); }); fillRecords(); workspace.hidden = false; status.textContent = 'Preview-only testing is active. Your time limit cannot be extended by activity.'; } else status.textContent = 'No public sections are available.'; }
  }
  return () => { if (timer) clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); closePreviews(); messages = []; drafts.clear(); host.replaceChildren(); ended = true; };
}
