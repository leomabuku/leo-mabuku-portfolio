import { createTestingDemo, TESTING_TABS, type TestingTab } from './studio-testing-demo';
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
  const navItems = TESTING_TABS.map(([id,title,icon]) => `<button type="button" data-testing-tab="${id}" aria-selected="${id==='overview'}" ${['overview','messages','assistant'].includes(id)?'':'data-nav-primary="false"'}><i class="ph ph-${icon}" aria-hidden="true"></i><span>${title}</span></button>`).join('');
  host.innerHTML = `<div class="studio-shell studio-testing-shell"><aside class="studio-sidebar"><div class="studio-monogram" hidden><img class="brand-mark" src="/icons/leo-studio-192.png" alt="" width="34" height="34" /><span><strong>Leo Studio</strong><span>Temporary tester · preview only</span></span></div><div class="studio-testing-timer"><span data-testing-label></span><strong data-testing-countdown role="timer" aria-label="Testing time remaining"></strong></div><nav class="studio-nav" aria-label="Testing workspace">${navItems}<button type="button" class="studio-nav-more" data-testing-more aria-haspopup="dialog"><i class="ph ph-dots-three-vertical" aria-hidden="true"></i><span>More</span></button></nav><button type="button" class="studio-btn secondary studio-testing-end-desktop" data-testing-end>End session</button><p class="studio-muted studio-testing-privacy">Public content only. Same Studio navigation. Demo private screens; public-content previews only. No owner data or publishing.</p></aside><main class="studio-main studio-testing-main"><header><p class="studio-eyebrow">Temporary tester · preview only</p><h1 data-testing-title>Assistant</h1><p class="studio-muted">Explore Leo Studio safely. Private screens contain fictional demo data; public content can be previewed, never published.</p></header><p class="studio-alert studio-testing-status" role="status" data-testing-status>Loading public sections…</p><section data-testing-workspace hidden><section data-testing-demo></section><div data-testing-interactive hidden><details data-testing-context open><summary>Public content context</summary><div class="studio-testing-selectors"><label>Public section<select data-testing-section></select></label><label>Record<select data-testing-record></select></label></div></details><section class="studio-assistant" data-testing-chat><header class="studio-assistant-head"><div class="studio-chat-heading"><button type="button" class="studio-icon-btn" data-testing-history aria-label="Open your testing conversations"><i class="ph ph-sidebar-simple" aria-hidden="true"></i></button><h2>Assistant <span class="studio-badge">Your test session</span></h2></div><button type="button" class="studio-icon-btn" data-testing-reset-chat aria-label="New chat"><i class="ph ph-note-pencil" aria-hidden="true"></i></button></header><div class="studio-assistant-transcript studio-testing-transcript" data-testing-transcript aria-live="polite"></div><form class="studio-assistant-composer" data-testing-chat-form><button type="button" class="studio-btn secondary studio-attach-btn" disabled data-testing-unavailable title="Uploads are unavailable in testing" aria-label="Attachments unavailable in testing"><i class="ph ph-paperclip" aria-hidden="true"></i></button><textarea name="message" rows="2" maxlength="6000" required placeholder="Message your assistant…" aria-label="Your message"></textarea><div class="studio-composer-pickers"><label class="studio-model-picker"><span>Model</span><select aria-label="Testing model"><option>Auto · free</option></select></label><label><span>Mode</span><select data-testing-mode aria-label="Assistant mode"><option value="auto">Auto</option><option value="plan">Plan</option><option value="edit">Edit</option><option value="research">Research</option></select></label><label class="studio-web-picker"><span>Web</span><select disabled data-testing-unavailable aria-label="Web tools unavailable in testing"><option>Off</option></select></label></div><button class="studio-btn" type="submit" data-assistant-send aria-label="Send"><i class="ph ph-paper-plane-tilt" aria-hidden="true"></i><span>Send</span></button></form><small data-testing-allowance></small><p class="studio-chat-disclaimer">Only your testing chats, not Leo’s history or memory. Public portfolio context only; no live web tools or uploads.</p></section><section data-testing-editor hidden><p class="studio-muted">Edit the selected public record below, then validate and preview. Drafts are kept only in this tab and disappear on reload or expiry.</p><form data-testing-editor-form><div data-testing-fields class="studio-testing-fields"></div><div class="studio-testing-actions"><button class="studio-btn" type="submit">Validate & preview draft</button><button class="studio-btn secondary" type="button" data-testing-reset-draft>Reset section</button></div></form></section><section class="studio-testing-preview" data-testing-preview hidden aria-label="Unpublished content preview"><h2>Draft preview <span class="studio-badge">Not published</span></h2><p class="studio-muted">Content preview, not a full site build. Review the exact draft below. Only the homepage hero supports a real page-layout overlay.</p><div class="pv-frame"><div class="pv-page" data-testing-preview-content></div></div><button class="studio-btn secondary" data-testing-layout type="button" hidden>Preview in homepage layout</button><details><summary>Before / after</summary><h3>Original selected record</h3><pre data-testing-before tabindex="0"></pre><h3>Proposed selected record</h3><pre data-testing-after tabindex="0"></pre></details><p class="studio-muted">Publishing and pull-request creation are unavailable to testers.</p></section></div></section><dialog class="studio-tool-dialog studio-testing-more" data-testing-more-dialog aria-label="More testing sections"><header><h2>More</h2><button type="button" class="studio-icon-btn" data-testing-dialog-close aria-label="Close More">×</button></header><div class="studio-list">${TESTING_TABS.map(([id,title,icon])=>`<button type="button" class="studio-btn secondary" data-testing-go="${id}"><i class="ph ph-${icon}" aria-hidden="true"></i>${title}</button>`).join('')}<button type="button" class="studio-btn secondary" data-testing-end-secondary>End session</button></div></dialog><dialog class="studio-history-dialog" data-testing-history-dialog aria-label="Your testing conversations"><header><h2>Your testing conversations</h2><button type="button" class="studio-icon-btn" data-testing-dialog-close aria-label="Close conversations">×</button></header><p class="studio-muted">Only chats you start in this tab. Leo’s history is never loaded. Cleared on reload or session end.</p><div data-testing-history-list></div></dialog></main></div>`;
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
  let chats: Array<{messages: ChatMessage[];section:string;index:number}> = [];
  let activeTab: TestingTab = 'overview';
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
  function setBusy(value: boolean) { busy = value; for (const control of controls()) if (!control.hasAttribute('data-testing-end') && !control.hasAttribute('data-testing-end-secondary') && !control.closest('.studio-composer-pickers') && !control.hasAttribute('data-testing-unavailable')) control.disabled = value || ended; }
  function closePreviews() { for (const dialog of document.querySelectorAll<HTMLDialogElement>('dialog.studio-rendered-preview')) { dialog.close(); dialog.remove(); } }
  function finish(message: string) {
    if (ended) return; ended = true; if (timer) clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); closePreviews();
    messages = []; chats = []; drafts.clear(); sections = []; latestChange = null; demo.dispose(); setBusy(false);
    for (const dialog of host.querySelectorAll<HTMLDialogElement>('dialog')) { if (dialog.open) dialog.close(); dialog.replaceChildren(); }
    workspace.replaceChildren(); workspace.hidden = true; status.textContent = message;
    host.querySelector('[data-testing-countdown]')!.textContent = 'Session ended';
    const reload = document.createElement('a'); reload.href = '/studio/'; reload.className = 'studio-btn secondary'; reload.textContent = 'Use another invite'; status.after(reload);
  }
  function logActivity(action: string, page?: TestingTab) { if (!ended) void studioFetch('/api/studio/testing/events', { method: 'POST', body: JSON.stringify({ action, page, section: sections.length && (!page || page === 'assistant' || page === 'editor') ? currentSection().id : undefined }) }); }
  function acceptFailure(result: { status: number; message: string }) { if (result.status === 401) finish(result.message); else status.textContent = result.message; }
  async function verify() {
    if (ended) return;
    const result = await studioFetch<TestingSession>('/api/studio/testing/session');
    if (ended) return;
    if (result.status === 401) finish('Testing access has expired or was revoked. Ask Leo for a new invite.');
    else if (result.ok && result.data) { if (result.data.id && result.data.id !== session.id) { finish('Your testing session changed in another tab. Reload to continue safely.'); return; } used = result.data.requests; allowance(); }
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
  const endSession = async () => {
    const result = await studioFetch('/api/studio/testing/session', { method: 'DELETE' });
    if (result.ok) finish('Testing session ended. Use a valid invite to start another session.'); else acceptFailure(result);
  };
  for (const button of host.querySelectorAll<HTMLButtonElement>('[data-testing-end], [data-testing-end-secondary]')) button.onclick = () => { void endSession(); };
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
  host.querySelector<HTMLButtonElement>('[data-testing-reset-chat]')!.onclick = () => { if (!busy && !ended) { if(messages.length) chats=[{messages:messages.map(m=>({...m})),section:currentSection().id,index:index()},...chats].slice(0,5); resetChat(); drawChat(); logActivity('reset_chat'); status.textContent = 'New testing conversation. Your last five chats are available only in this tab.'; } };
  function drawChat() {
    transcript.replaceChildren();
    if (!messages.length) {
      const empty=document.createElement('div');empty.className='studio-assistant-empty';empty.innerHTML='<div class="studio-agent-mark"><i class="ph ph-sparkle" aria-hidden="true"></i></div><h3>What are we working on?</h3><p>Explore an idea or preview improvements to the public portfolio.</p><div class="studio-assistant-suggestions"></div>';
      for(const prompt of ['Suggest improvements to my homepage','Help me plan a technical note','Review the selected public record','Make this introduction more concise']) { const button=document.createElement('button');button.type='button';button.className='studio-btn secondary';button.textContent=prompt;button.onclick=()=>{if(!ended){chatForm.querySelector('textarea')!.value=prompt;chatForm.querySelector('textarea')!.focus();}};empty.querySelector('.studio-assistant-suggestions')!.append(button); } transcript.append(empty);
    }
    for (const message of messages) { const item = document.createElement('article'); item.className = `studio-msg ${message.role}`; const body = document.createElement('div'); body.className = 'studio-markdown'; body.innerHTML = renderAssistantMarkdown(message.content); item.append(body); transcript.append(item); }
    transcript.scrollTop = transcript.scrollHeight;
  }
  chatForm.onsubmit = async event => {
    event.preventDefault(); if (busy || ended) return;
    const input = chatForm.querySelector<HTMLTextAreaElement>('textarea')!; const content = input.value.trim(); if (!content) return;
    const mode = host.querySelector<HTMLSelectElement>('[data-testing-mode]')!.value;
    // Keep a small bounded conversation; no transcript is written to D1/localStorage.
    const proposedMessages = [...messages.slice(-4), { role: 'user' as const, content }];
    if (proposedMessages.reduce((sum,m) => sum + m.content.length, 0) > 16000) { status.textContent = 'This testing conversation is too long. Start a new chat.'; return; }
    setBusy(true); clearPreview(); status.textContent = 'Preparing an unpublished answer with Auto models…';
    const result = await studioFetch<{ reply: string; change?: PreviewChange; answeredBy: string; fellBack?: boolean }>('/api/studio/testing/chat', { method: 'POST', body: JSON.stringify({ section: currentSection().id, recordIndex: index(), content: drafts.get(currentSection().id) ?? currentSection().content, mode, messages: proposedMessages }) });
    if (ended) return; setBusy(false); void verify();
    if (!result.ok || !result.data) { acceptFailure(result); return; }
    messages = [...proposedMessages, { role: 'assistant', content: result.data.reply }]; input.value = ''; drawChat();
    if (result.data.change) { drafts.set(currentSection().id, result.data.change.content); fillFields(); showPreview(result.data.change); }
    status.textContent = `${result.data.answeredBy}${result.data.fellBack ? ' · used automatic fallback' : ''} · Preview only. Nothing was saved or published.`;
  };
  const demo = createTestingDemo(host.querySelector('[data-testing-demo]')!, () => sections, selectTab, () => !ended && Date.now() < session.expiresAt, logActivity);
  function selectTab(tab: TestingTab) {
    if (busy || ended || Date.now() >= session.expiresAt) { tick(); return; }
    if (!TESTING_TABS.some(([id])=>id===tab)) return;
    activeTab = tab;
    host.querySelector<HTMLDetailsElement>('[data-testing-context]')!.open = tab === 'editor';
    host.querySelector<HTMLElement>('.studio-testing-main > header')!.hidden = tab !== 'overview' && tab !== 'editor';
    for (const dialog of host.querySelectorAll<HTMLDialogElement>('dialog[open]')) dialog.close();
    for (const button of host.querySelectorAll<HTMLElement>('[data-testing-tab]')) button.setAttribute('aria-selected', String(button.dataset.testingTab === tab));
    host.querySelector('[data-testing-more]')!.setAttribute('aria-selected',String(!['overview','messages','assistant'].includes(tab)));
    const interactive = tab === 'assistant' || tab === 'editor';
    host.querySelector<HTMLElement>('[data-testing-interactive]')!.hidden = !interactive;
    host.querySelector<HTMLElement>('[data-testing-demo]')!.hidden = interactive;
    host.querySelector<HTMLElement>('[data-testing-chat]')!.hidden = tab !== 'assistant';
    host.querySelector<HTMLElement>('[data-testing-editor]')!.hidden = tab !== 'editor';
    host.querySelector<HTMLElement>('.studio-monogram')!.hidden = tab !== 'overview';
    host.querySelector('[data-testing-title]')!.textContent = TESTING_TABS.find(([id])=>id===tab)![1];
    host.querySelector('.studio-testing-shell')!.setAttribute('data-testing-page',tab);
    if(tab !== 'editor') clearPreview();
    if (interactive) { if (tab==='assistant' && !messages.length) drawChat(); }
    else void demo.render(tab);
    logActivity(tab === 'assistant' ? 'opened_assistant' : tab === 'editor' ? 'opened_editor' : 'opened_page',tab);
  }
  for (const button of host.querySelectorAll<HTMLButtonElement>('[data-testing-tab], [data-testing-go]')) button.onclick = () => selectTab((button.dataset.testingTab ?? button.dataset.testingGo) as TestingTab);
  host.querySelector<HTMLButtonElement>('[data-testing-more]')!.onclick = () => { if(!ended) host.querySelector<HTMLDialogElement>('[data-testing-more-dialog]')!.showModal(); };
  for(const button of host.querySelectorAll<HTMLButtonElement>('[data-testing-dialog-close]')) button.onclick=()=>button.closest('dialog')!.close();
  host.querySelector<HTMLButtonElement>('[data-testing-history]')!.onclick=()=>{
    if(ended)return;
    const list=host.querySelector('[data-testing-history-list]')!;list.replaceChildren();
    if(!chats.length) { const p=document.createElement('p');p.textContent='No earlier testing conversations in this tab. Start a new chat to keep the current conversation here.';list.append(p); }
    chats.forEach((chat)=>{ const button=document.createElement('button');button.type='button';button.className='studio-history-new';button.textContent=chat.messages.find(m=>m.role==='user')?.content.slice(0,80)??'Testing chat';button.onclick=()=>{if(ended || busy || Date.now() >= session.expiresAt){ tick(); return; }sectionSelect.value=chat.section;fillRecords();recordSelect.value=String(chat.index);fillFields();messages=chat.messages.map(m=>({...m}));drawChat();host.querySelector<HTMLDialogElement>('[data-testing-history-dialog]')!.close();};list.append(button); });
    host.querySelector<HTMLDialogElement>('[data-testing-history-dialog]')!.showModal();
  };
  allowance(); tick();
  if (ended) return () => {};
  timer = setInterval(tick, 1000); document.addEventListener('visibilitychange', onVisible);
  const result = await studioFetch<{ sections: Section[] }>('/api/studio/testing/sandbox');
  if (!ended) {
    if (!result.ok || !result.data) acceptFailure(result);
    else { sections = result.data.sections; if (sections.length) { sections.forEach(section => { const option = document.createElement('option'); option.value = section.id; option.textContent = section.label; sectionSelect.append(option); }); fillRecords(); workspace.hidden = false; selectTab(activeTab); status.textContent = 'Preview-only testing · 30 minutes from joining.'; } else status.textContent = 'No public sections are available.'; }
  }
  return () => { if (timer) clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); closePreviews(); for(const dialog of host.querySelectorAll<HTMLDialogElement>('dialog[open]')) dialog.close(); demo.dispose(); messages = []; chats = []; drafts.clear(); host.replaceChildren(); ended = true; };
}
