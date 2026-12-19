import { takeTestingInvite, renderTestingEntry, renderTestingStudio, type TestingSession } from './studio-testing';
import { registerStudioWorker, studioSection } from './studio-install';
const testingInvite = takeTestingInvite();
registerStudioWorker();
interface OverviewAction {
  id: string;
  severity: 'high' | 'medium' | 'low';
  title: string;
  detail: string;
  href: string;
  action: string;
}

interface OverviewResponse {
  ok: boolean;
  user: { login: string; name: string; avatarUrl: string };
  stats: {
    unreadMessages: number;
    totalMessages: number;
    analytics: { views: number; visitors: number; days: number; period: string } | null;
    openRecommendations: number;
    drafts: number | null;
    lastRelease: string | null;
    phonesSignedIn: number;
  };
  actions: OverviewAction[];
  recent: Array<{ action: string; target: string; detail: string | null; at: string }>;
  integrations: {
    d1: boolean;
    resend: boolean;
    turnstile: boolean;
    kvRateLimit: boolean;
    kvNote?: string;
    githubOAuth: boolean;
  };
}

interface StudioMessage {
  id: string;
  name: string;
  email: string;
  subject: string;
  message: string;
  status: 'unread' | 'read' | 'archived';
  created_at: string;
}

interface AuditLog {
  id: string;
  actor: string;
  action: string;
  target: string;
  detail: string | null;
  created_at: string;
}

const loadingEl = document.getElementById('studio-loading') as HTMLElement;
const gateEl = document.getElementById('studio-gate') as HTMLElement;
const appEl = document.getElementById('studio-app') as HTMLElement;
const gateErrorEl = document.getElementById('studio-gate-error') as HTMLElement;
const userEl = document.getElementById('studio-user') as HTMLElement;
const panelEl = document.getElementById('studio-panel') as HTMLElement;
const logoutBtn = document.getElementById('studio-logout') as HTMLButtonElement;
const loginBtn = document.getElementById('studio-login') as HTMLButtonElement | null;
const navButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-studio-tab]'));

interface ContentResponse {
  ok: boolean;
  projects: Array<{
    slug: string;
    name: string;
    status: string;
    year: string;
    featured: boolean;
    technologies: string[];
    url: string;
  }>;
  notes: Array<{
    title: string;
    href: string;
    date: string;
    readingTime: string;
    topic: string;
    tags: string[];
  }>;
}

let currentTab = studioSection(window.location.search);
let messageFilter: 'all' | 'unread' | 'read' | 'archived' = 'all';
let overviewData: OverviewResponse | null = null;
let contentData: ContentResponse | null = null;

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showGateError() {
  const err = new URLSearchParams(window.location.search).get('error');
  if (!err) return;
  const messages: Record<string, string> = {
    unauthorized: 'Access denied: only the owner GitHub account (leomabuku) is permitted.',
    not_configured: 'GitHub OAuth environment variables are not configured in Cloudflare Pages yet.',
    oauth_state: 'OAuth state mismatch. Please try signing in again.',
  };
  gateErrorEl.textContent = messages[err] || `Sign-in error: ${err}`;
  gateErrorEl.hidden = false;
}

async function renderOverview() {
  if (!overviewData) {
    const res = await fetch('/api/studio/overview');
    if (res.ok) overviewData = (await res.json()) as OverviewResponse;
  }
  if (!overviewData) {
    panelEl.innerHTML = '<p class="studio-muted">Unable to load overview.</p>';
    return;
  }
  const { stats } = overviewData;
  const analytics = stats.analytics;
  panelEl.innerHTML = `
    <div class="studio-section-heading"><div><p class="studio-eyebrow">Your workspace</p><h2>Overview</h2></div></div>
    <button type="button" class="studio-card studio-overview-analytics" data-open-analytics aria-label="Open full visitor analytics">
      <div class="studio-section-heading"><strong>Site analytics</strong><span>Full report <i class="ph ph-arrow-up-right" aria-hidden="true"></i></span></div>
      ${analytics ? `<div class="studio-analytics-numbers"><div><strong>${analytics.views.toLocaleString()}</strong><span>Page views</span></div><div><strong>${analytics.visitors.toLocaleString()}</strong><span>Daily unique visitors</span></div></div><p class="studio-muted">${escapeHtml(analytics.period)} · first-party site data</p>` : '<p class="studio-muted">Analytics unavailable. Open the report to check the database and collection status.</p>'}
    </button>
    <div class="studio-grid">
      <button type="button" class="studio-card studio-overview-link" data-open-messages><div class="label">Unread messages</div><div class="value">${stats.unreadMessages}</div><span>Open inbox →</span></button>
      <div class="studio-card"><div class="label">Total messages</div><div class="value">${stats.totalMessages}</div></div>
      <button type="button" class="studio-card studio-overview-link" data-open-assistant><div class="label">Studio assistant</div><p>Research, plan and build</p><span>Start a conversation →</span></button>
    </div>`;
  panelEl.querySelector('[data-open-analytics]')?.addEventListener('click', () => void selectTab('visitors'));
  panelEl.querySelector('[data-open-messages]')?.addEventListener('click', () => void selectTab('messages'));
  panelEl.querySelector('[data-open-assistant]')?.addEventListener('click', () => void selectTab('assistant'));
}

async function renderMessages() {
  panelEl.innerHTML = '<h2>Messages</h2><p class="studio-muted">Loading…</p>';
  const res = await fetch('/api/studio/messages');
  if (!res.ok) {
    panelEl.innerHTML = '<h2>Messages</h2><p class="studio-muted">Failed to load messages.</p>';
    return;
  }
  const data = (await res.json()) as { dbConnected: boolean; messages: StudioMessage[] };
  if (!data.dbConnected) {
    panelEl.innerHTML =
      '<h2>Messages</h2><p class="studio-muted">D1 database (<code>STUDIO_DB</code>) is not bound yet. Bind it in Cloudflare Pages to store and manage messages here.</p>';
    return;
  }
  if (data.messages.length === 0) {
    panelEl.innerHTML = '<h2>Messages</h2><p class="studio-muted">No messages yet.</p>';
    return;
  }
  const filtered = messageFilter === 'all'
    ? data.messages
    : data.messages.filter((m) => m.status === messageFilter);

  panelEl.innerHTML = `
    <h2>Messages (${filtered.length})</h2>
    <div style="display:flex;gap:0.45rem;flex-wrap:wrap;margin-bottom:1rem;">
      ${(['all', 'unread', 'read', 'archived'] as const)
        .map(
          (f) => `<button type="button" class="studio-btn ${messageFilter === f ? '' : 'secondary'}" data-msg-filter="${f}" style="padding:0.35rem 0.75rem;font-size:0.8rem;text-transform:capitalize;">${f}</button>`
        )
        .join('')}
    </div>
    <div class="studio-list">
      ${filtered
        .map(
          (m) => `
        <div class="studio-row">
          <div class="studio-row-head">
            <div><strong>${escapeHtml(m.subject)}</strong> · <span class="studio-muted">${escapeHtml(m.name)} (${escapeHtml(m.email)})</span></div>
            <span class="studio-badge ${m.status === 'unread' ? 'ok' : ''}">${escapeHtml(m.status)}</span>
          </div>
          <p style="margin:0.65rem 0 0.5rem;">${escapeHtml(m.message)}</p>
          <div class="studio-row-head" style="margin-top:0.5rem;">
            <span class="studio-muted" style="font-size:0.8rem;">${escapeHtml(m.created_at)}</span>
            <div style="display:flex;gap:0.5rem;flex-wrap:wrap;">
              ${m.status === 'unread' ? `<button type="button" class="studio-btn secondary" data-msg-action="read" data-msg-id="${escapeHtml(m.id)}">Mark read</button>` : ''}
              ${m.status !== 'archived' ? `<button type="button" class="studio-btn secondary" data-msg-action="archived" data-msg-id="${escapeHtml(m.id)}">Archive</button>` : ''}
              <button type="button" class="studio-btn secondary" data-reply-toggle="${escapeHtml(m.id)}">Reply</button>
            </div>
          </div>
          <form data-reply-form="${escapeHtml(m.id)}" data-reply-to="${escapeHtml(m.email)}" data-reply-subject="${escapeHtml('Re: ' + m.subject)}" hidden style="margin-top:0.85rem;display:flex;flex-direction:column;gap:0.5rem;">
            <textarea rows="3" required placeholder="Write your reply…" style="width:100%;padding:0.6rem;border-radius:8px;border:1px solid var(--st-border);background:var(--st-bg);color:var(--st-text);font-family:inherit;"></textarea>
            <div style="display:flex;gap:0.5rem;align-items:center;">
              <button type="submit" class="studio-btn">Send via Resend</button>
              <span class="studio-muted" data-reply-status style="font-size:0.82rem;"></span>
            </div>
          </form>
        </div>
      `
        )
        .join('')}
    </div>
  `;

  for (const btn of panelEl.querySelectorAll<HTMLButtonElement>('[data-msg-filter]')) {
    btn.addEventListener('click', () => {
      messageFilter = (btn.dataset.msgFilter as typeof messageFilter) || 'all';
      void renderMessages();
    });
  }

  for (const btn of panelEl.querySelectorAll<HTMLButtonElement>('[data-reply-toggle]')) {
    btn.addEventListener('click', () => {
      const id = btn.dataset.replyToggle;
      const form = panelEl.querySelector<HTMLFormElement>(`[data-reply-form="${id}"]`);
      if (form) form.hidden = !form.hidden;
    });
  }

  for (const form of panelEl.querySelectorAll<HTMLFormElement>('[data-reply-form]')) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = form.dataset.replyForm;
      const to = form.dataset.replyTo;
      const subject = form.dataset.replySubject;
      const textarea = form.querySelector('textarea');
      const statusEl = form.querySelector<HTMLElement>('[data-reply-status]');
      const text = textarea?.value.trim();
      if (!id || !to || !subject || !text || !statusEl) return;
      statusEl.textContent = 'Sending…';
      const res = await fetch('/api/studio/reply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, to, subject, text }),
      });
      if (res.ok) {
        statusEl.textContent = 'Sent!';
        overviewData = null;
        setTimeout(() => void renderMessages(), 700);
      } else {
        statusEl.textContent = 'Failed to send.';
      }
    });
  }

  for (const btn of panelEl.querySelectorAll<HTMLButtonElement>('[data-msg-action]')) {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.msgId;
      const status = btn.dataset.msgAction;
      if (!id || !status) return;
      btn.disabled = true;
      await fetch('/api/studio/messages', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, status }),
      });
      overviewData = null;
      await renderMessages();
    });
  }
}

async function loadContent() {
  if (contentData) return contentData;
  const res = await fetch('/api/studio/content');
  if (res.ok) contentData = (await res.json()) as ContentResponse;
  return contentData;
}

async function renderProjects() {
  panelEl.innerHTML = '<h2>Projects</h2><p class="studio-muted">Loading…</p>';
  const data = await loadContent();
  if (!data) {
    panelEl.innerHTML = '<h2>Projects</h2><p class="studio-muted">Failed to load projects.</p>';
    return;
  }
  panelEl.innerHTML = `
    <h2>Projects (${data.projects.length})</h2>
    <div class="studio-list">
      ${data.projects
        .map(
          (p) => `
        <div class="studio-row">
          <div class="studio-row-head">
            <div><strong>${escapeHtml(p.name)}</strong> · <span class="studio-muted">${escapeHtml(p.year)} · ${escapeHtml(p.status)}</span></div>
            <div style="display:flex;gap:0.5rem;align-items:center;">
              ${p.featured ? '<span class="studio-badge ok">Featured</span>' : ''}
              <a class="studio-btn secondary" href="${escapeHtml(p.url)}" target="_blank">Open</a>
            </div>
          </div>
          <div class="studio-muted" style="font-size:0.82rem;margin-top:0.4rem;">${escapeHtml(p.technologies.join(' · '))}</div>
        </div>
      `
        )
        .join('')}
    </div>
  `;
}

let assistant: import('./studio-assistant').AssistantHandle | null = null;
async function renderAssistant() {
  panelEl.innerHTML = '';
  const { createAssistant } = await import('./studio-assistant.ts');
  assistant ??= createAssistant();
  await assistant.mount(panelEl);
}

async function renderEditor() {
  const { renderSiteEditor } = await import('./studio-editor.ts');
  await renderSiteEditor(panelEl);
}

async function renderNotes() {
  panelEl.innerHTML = '<h2>Notes</h2><p class="studio-muted">Loading…</p>';
  const data = await loadContent();
  if (!data) {
    panelEl.innerHTML = '<h2>Notes</h2><p class="studio-muted">Failed to load notes.</p>';
    return;
  }
  panelEl.innerHTML = `
    <h2>Notes (${data.notes.length})</h2>
    <div class="studio-list">
      ${data.notes
        .map(
          (n) => `
        <div class="studio-row">
          <div class="studio-row-head">
            <div><strong>${escapeHtml(n.title)}</strong></div>
            <a class="studio-btn secondary" href="${escapeHtml(n.href)}" target="_blank">Read</a>
          </div>
          <div class="studio-muted" style="font-size:0.82rem;margin-top:0.35rem;">${escapeHtml(n.date)} · ${escapeHtml(n.topic)} · ${escapeHtml(n.tags.map((t) => '#' + t).join(' '))}</div>
        </div>
      `
        )
        .join('')}
    </div>
  `;
}

/**
 * The Audit Log tab now leads with History: changes you can actually reverse,
 * then the raw accountability trail underneath. The log alone told Leo what
 * happened without letting him do anything about it.
 */
async function renderAudit() {
  const { renderHistory } = await import('./studio-history.ts');
  const host = document.createElement('div');
  host.className = 'studio-history-host';
  panelEl.innerHTML = '';
  panelEl.appendChild(host);
  await renderHistory(host);
  const trail = document.createElement('section');
  trail.className = 'studio-audit-trail';
  panelEl.appendChild(trail);
  await renderAuditTrail(trail);
}

async function renderAuditTrail(panelEl: HTMLElement) {
  panelEl.innerHTML = '<h2>Audit trail</h2><p class="studio-muted">Loading…</p>';
  const res = await fetch('/api/studio/audit');
  if (!res.ok) {
    panelEl.innerHTML = '<h2>Audit trail</h2><p class="studio-muted">Failed to load audit log.</p>';
    return;
  }
  const data = (await res.json()) as { dbConnected: boolean; logs: AuditLog[] };
  if (!data.dbConnected) {
    panelEl.innerHTML =
      '<h2>Audit trail</h2><p class="studio-muted">D1 database (<code>STUDIO_DB</code>) is not bound yet.</p>';
    return;
  }
  if (data.logs.length === 0) {
    panelEl.innerHTML = '<h2>Audit trail</h2><p class="studio-muted">No audit events recorded yet.</p>';
    return;
  }
  panelEl.innerHTML = `
    <h2>Audit trail</h2>
    <div class="studio-list">
      ${data.logs
        .map(
          (l) => `
        <div class="studio-row">
          <div class="studio-row-head">
            <div><strong>${escapeHtml(l.action)}</strong> · <span class="studio-muted">${escapeHtml(l.target)}</span></div>
            <span class="studio-muted" style="font-size:0.8rem;">${escapeHtml(l.created_at)}</span>
          </div>
          ${l.detail ? `<p class="studio-muted" style="margin:0.35rem 0 0;font-size:0.88rem;">${escapeHtml(l.detail)}</p>` : ''}
        </div>
      `
        )
        .join('')}
    </div>
  `;
}

function closeMoreSheet() {
  const sheet = document.getElementById('studio-more-sheet');
  const moreBtn = document.querySelector<HTMLButtonElement>('[data-studio-more]');
  if (sheet) sheet.hidden = true;
  moreBtn?.setAttribute('aria-expanded', 'false');
  document.body.style.removeProperty('overflow');
}

function openMoreSheet() {
  const sheet = document.getElementById('studio-more-sheet');
  const moreBtn = document.querySelector<HTMLButtonElement>('[data-studio-more]');
  if (!sheet) return;
  sheet.hidden = false;
  moreBtn?.setAttribute('aria-expanded', 'true');
  document.body.style.setProperty('overflow', 'hidden');
  sheet.querySelector<HTMLButtonElement>('button, a')?.focus();
}

async function selectTab(tab: string) {
  currentTab = tab;
  appEl.dataset.section = tab;
  const brand = appEl.querySelector<HTMLElement>('.studio-monogram');
  if (brand) brand.hidden = tab !== 'overview';
  const brandContainer = appEl.querySelector<HTMLElement>('.studio-brand');
  if (brandContainer) brandContainer.hidden = tab !== 'overview';
  const sectionUrl = new URL(window.location.href); sectionUrl.searchParams.set('section', tab); history.replaceState(null, '', sectionUrl);
  for (const btn of navButtons) {
    btn.setAttribute('aria-selected', String(btn.dataset.studioTab === tab));
  }
  // Keep the More button highlighted while a sheet-only section is open.
  const inSheet = navButtons.some(
    (btn) => btn.dataset.studioTab === tab && btn.closest('#studio-more-sheet')
  );
  document
    .querySelector('[data-studio-more]')
    ?.setAttribute('aria-selected', String(inSheet));
  closeMoreSheet();
  panelEl.classList.toggle('studio-main-chat', tab === 'assistant');
  const chatNav = document.querySelector<HTMLElement>('[data-studio-chat-nav]');
  if (chatNav) chatNav.hidden = tab !== 'assistant';
  if (tab === 'overview') await renderOverview();
  else if (tab === 'assistant') await renderAssistant();
  else if (tab === 'messages') await renderMessages();
  else if (tab === 'projects') await renderProjects();
  else if (tab === 'editor') await renderEditor();
  else if (tab === 'visitors') {
    const { renderAnalytics } = await import('./studio-analytics.ts');
    await renderAnalytics(panelEl);
  }
  else if (tab === 'notes') await renderNotes();
  else if (tab === 'audit') await renderAudit();
  else if (tab === 'media') {
    const { renderMedia } = await import('./studio-media.ts');
    await renderMedia(panelEl);
  }
  else if (tab === 'settings') {
    const { renderSettings } = await import('./studio-settings.ts');
    await renderSettings(panelEl);
  }
}

async function init() {
  const enterTesting = (session: TestingSession) => {
    gateEl.hidden = true; appEl.hidden = true; loadingEl.hidden = true;
    let testingHost = document.getElementById('studio-testing-app');
    if (!testingHost) { testingHost = document.createElement('div'); testingHost.id = 'studio-testing-app'; document.body.append(testingHost); }
    void renderTestingStudio(testingHost, session);
  };
  renderTestingEntry(gateEl.querySelector('.studio-gate-card')!, testingInvite, enterTesting);
  showGateError();
  const res = await fetch('/api/studio/auth/me').catch(() => null);
  loadingEl.hidden = true;
  if (!res?.ok) {
    // Tester identity is deliberately never accepted by owner endpoints.
    const tester = await fetch('/api/studio/testing/session').catch(() => null);
    if (tester?.ok && !testingInvite) { enterTesting(await tester.json()); return; }
    gateEl.hidden = false;
    appEl.hidden = true;
    return;
  }
  const me = (await res.json()) as { authenticated: boolean; user: { login: string; name: string } };
  userEl.textContent = `${me.user.name} (@${me.user.login})`;
  if (testingInvite) {
    const notice = document.createElement('p'); notice.className = 'studio-alert'; notice.textContent = 'You are signed in as the owner. Open the testing invite in a private/incognito window to try the restricted tester workspace. The invite has not been redeemed.'; appEl.querySelector('.studio-sidebar')!.prepend(notice);
  }
  gateEl.hidden = true;
  appEl.hidden = false;
  await selectTab(currentTab);
}

for (const btn of navButtons) {
  btn.addEventListener('click', () => {
    const tab = btn.dataset.studioTab;
    if (tab) void selectTab(tab);
  });
}

loginBtn?.addEventListener('click', () => {
  window.location.href = '/api/studio/auth/login';
});

async function signOut() {
  // Sent through studioFetch so it carries the headers the server now requires.
  // A bare POST with no body was refused once the origin check was added, and
  // sign-out silently stopped working — exactly the kind of failure that looks
  // like success.
  const { studioFetch } = await import('./studio-api.ts');
  await studioFetch('/api/studio/auth/logout', { method: 'POST', body: '{}' });
  window.location.reload();
}

logoutBtn?.addEventListener('click', () => void signOut());
document.getElementById('studio-logout-sheet')?.addEventListener('click', () => void signOut());

document.querySelector('[data-studio-more]')?.addEventListener('click', () => {
  const sheet = document.getElementById('studio-more-sheet');
  if (sheet?.hidden === false) closeMoreSheet();
  else openMoreSheet();
});

for (const el of document.querySelectorAll('[data-studio-more-close]')) {
  el.addEventListener('click', () => closeMoreSheet());
}

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeMoreSheet();
});

void init();

window.addEventListener('studio:continue-build', async (event) => { await selectTab('assistant'); assistant?.continueBuild((event as CustomEvent<string>).detail); });
