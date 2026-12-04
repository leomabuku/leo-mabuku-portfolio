import { studioFetch } from './studio-api';
interface Invite { reusable?: boolean; parentId?: string; id: string; label: string; createdAt: number; inviteExpiresAt: number; redeemedAt?: number; expiresAt?: number; revokedAt?: number; requests: number }
/** Owner-only controls. Invite secrets are shown once and never saved locally. */
export function renderTestingInvites(host: HTMLElement) {
  host.innerHTML = `<details class="studio-settings-group"><summary>Temporary testing access</summary><div class="studio-settings-section"><p>Create a shared link for a group, or a single-use invite, without sharing GitHub access. Links expire after 24 hours. Each tester enters their name and gets an independent <strong>30-minute session</strong>. Shared links support up to 1,000 sessions; names are self-reported, not verified identities.</p><p>Testers get the full Studio navigation with fictional inbox/analytics screens, their own in-tab Assistant conversations, and preview-only public-content editing. They cannot publish, open PRs, upload files or view your inbox, chats, analytics, memory or integrations. Each testing session allows up to 10 AI requests using your eligible free Auto models. Provider-side billing limits still apply. View each named session below for its activity timeline and an on-demand AI summary. Logs record actions and section names, not full chats or draft values.</p><form data-invite-form><label>Invite label<input name="label" maxlength="80" required placeholder="e.g. Mobile testing with a friend" autocomplete="off" /></label><label>Invite type<select name="reusable"><option value="true">Shared link — multiple testers</option><option value="false">Single-use link — one tester</option></select></label><button type="submit" class="studio-btn">Generate testing invite</button></form><p role="status" data-invite-status></p><div data-invite-created hidden><label>Share this testing link<input data-invite-link readonly spellcheck="false" autocomplete="off" /></label><label>Or share just the token<input data-invite-token readonly spellcheck="false" autocomplete="off" /></label><button type="button" class="studio-btn secondary" data-copy-invite>Copy invitation message</button><label>Invitation message<textarea data-invite-message readonly rows="6"></textarea></label><p class="studio-muted">Treat this link like a password. It is shown only now. Use a private/incognito window to test it yourself without your owner session. Shared links let each person start their own session. Single-use links admit only the first person.</p></div><button type="button" class="studio-btn secondary" data-refresh-invites>Refresh invites</button><div data-invite-list></div></div></details>`;
  const status = host.querySelector<HTMLElement>('[data-invite-status]')!;
  const list = host.querySelector<HTMLElement>('[data-invite-list]')!;
  const link = host.querySelector<HTMLInputElement>('[data-invite-link]')!;
  const message = host.querySelector<HTMLTextAreaElement>('[data-invite-message]')!;
  const token = host.querySelector<HTMLInputElement>('[data-invite-token]')!;
  const date = (time: number) => new Date(time).toLocaleString();
  async function refresh() {
    const result = await studioFetch<{ invites: Invite[] }>('/api/studio/testing/invites');
    if (!host.isConnected) return;
    if (!result.ok) { status.textContent = result.message; return; }
    list.replaceChildren();
    for (const invite of result.data?.invites ?? []) {
      const row = document.createElement('section'); row.className = 'studio-row';
      const title = document.createElement('strong'); title.textContent = invite.label + (invite.parentId ? ' · via ' + (result.data?.invites.find(parent => parent.id === invite.parentId)?.label ?? 'shared link') : '');
      const state = document.createElement('p'); const expired = (invite.expiresAt ?? invite.inviteExpiresAt) <= Date.now();
      const parentRevoked = invite.parentId && result.data?.invites.find(parent => parent.id === invite.parentId)?.revokedAt;
      state.textContent = invite.revokedAt || parentRevoked ? 'Revoked' : expired ? 'Expired' : invite.reusable ? `Shared link · join by ${date(invite.inviteExpiresAt)} · up to 1,000 independent sessions` : invite.redeemedAt ? `Active until ${date(invite.expiresAt!)} · ${invite.requests}/10 AI requests` : `Not used · redeem by ${date(invite.inviteExpiresAt)}`;
      row.append(title, state);
      if (!invite.revokedAt && !parentRevoked && (!expired || invite.reusable)) {
        const revoke = document.createElement('button'); revoke.type = 'button'; revoke.className = 'studio-btn secondary'; revoke.textContent = 'Revoke access';
        revoke.onclick = async () => { revoke.disabled = true; const res = await studioFetch('/api/studio/testing/invites', { method: 'POST', body: JSON.stringify({ operation: 'revoke', id: invite.id }) }); status.textContent = res.ok ? 'Invite revoked. Further tester requests are blocked immediately.' : res.message; if (res.ok) await refresh(); else revoke.disabled = false; };
        row.append(revoke);
      }
      if (invite.redeemedAt) {
        const details = document.createElement('details'); details.className = 'studio-testing-report';
        const heading = document.createElement('summary'); heading.textContent = 'Testing activity & AI summary'; details.append(heading);
        const content = document.createElement('div'); details.append(content); let loaded = false;
        details.addEventListener('toggle', async () => {
          if (!details.open || loaded) return; loaded = true; content.textContent = 'Loading activity…';
          const report = await studioFetch<{ activities: Array<{at:number;description:string}>; limit:number }>('/api/studio/testing/activity?id=' + encodeURIComponent(invite.id));
          if (!report.ok || !report.data) { content.textContent = report.message; loaded = false; return; }
          content.replaceChildren();
          const note = document.createElement('p'); note.textContent = 'Recorded sandbox actions only, not public-site browsing or full conversations. UI opens are client-reported. Logs may be incomplete; the first 200 events are kept. Nothing was published.'; content.append(note);
          const timeline = document.createElement('ol');
          for (const event of report.data.activities) { const item = document.createElement('li'); item.textContent = date(event.at) + ' — ' + event.description; timeline.append(item); }
          if (!timeline.childElementCount) note.textContent = 'No recorded activity. This session may predate activity recording.';
          content.append(timeline);
          const summary = document.createElement('p'); summary.setAttribute('role','status');
          const generate = document.createElement('button'); generate.type = 'button'; generate.className = 'studio-btn secondary'; generate.textContent = 'Generate AI summary';
          generate.onclick = async () => { generate.disabled = true; summary.textContent = 'Summarising recorded actions…';
            const res = await studioFetch<{summary:string;answeredBy:string}>('/api/studio/testing/activity', {method:'POST', body:JSON.stringify({id:invite.id})});
            summary.textContent = res.ok && res.data ? 'AI summary (' + res.data.answeredBy + '): ' + res.data.summary : res.message; generate.disabled = false;
          };
          content.append(generate, summary);
        }); row.append(details);
      }
      list.append(row);
    }
    if (!list.childElementCount) list.textContent = 'No recent testing invites.';
  }
  host.querySelector<HTMLFormElement>('[data-invite-form]')!.onsubmit = async event => {
    event.preventDefault(); const form = event.currentTarget as HTMLFormElement; const button = form.querySelector<HTMLButtonElement>('button')!; button.disabled = true;
    // Remove any older one-time secret even if this generation fails.
    link.value = ''; token.value = ''; message.value = ''; host.querySelector<HTMLElement>('[data-invite-created]')!.hidden = true;
    const result = await studioFetch<{ token: string }>('/api/studio/testing/invites', { method: 'POST', body: JSON.stringify({ operation: 'create', label: new FormData(form).get('label'), reusable: new FormData(form).get('reusable') === 'true' }) });
    button.disabled = false;
    if (!host.isConnected) return;
    status.textContent = result.ok ? 'Invite created. Copy it now; the secret cannot be retrieved later.' : result.message;
    if (result.ok && result.data?.token) { const url = new URL('/studio/', location.origin); url.hash = 'tester=' + result.data.token; link.value = url.href; token.value = result.data.token;
      message.value = `I'd like you to help me test Leo Studio, my workspace for managing my portfolio with an AI Assistant and Site Editor. See my portfolio at https://leomabuku.me. Enter your name to get your own 30-minute session. You can explore Studio with demo messages and analytics, use your own testing Assistant chats, and preview changes to my public portfolio. You can't publish, change my live site, or access my GitHub or private data. This invite link expires in 24 hours. I'll be able to see a log and AI summary of the actions you try, but not full chats or draft text. Please don't enter passwords or sensitive information.\n\n${url.href}`; host.querySelector<HTMLElement>('[data-invite-created]')!.hidden = false; form.reset(); await refresh(); }
  };
  host.querySelector<HTMLButtonElement>('[data-copy-invite]')!.onclick = async () => { try { await navigator.clipboard.writeText(message.value); status.textContent = 'Invitation message and link copied.'; } catch { message.select(); status.textContent = 'Select and copy the invitation message above.'; } };
  host.querySelector<HTMLButtonElement>('[data-refresh-invites]')!.onclick = () => { void refresh(); };
  // Do not query management endpoints until the owner opens this group.
  host.querySelector('details')!.addEventListener('toggle', event => { if ((event.currentTarget as HTMLDetailsElement).open) void refresh(); });
}
