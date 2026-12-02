interface OverviewResponse {
  ok: boolean;
  user: { login: string; name: string; avatarUrl: string };
  stats: { unreadMessages: number; totalMessages: number };
  integrations: {
    d1: boolean;
    resend: boolean;
    turnstile: boolean;
    kvRateLimit: boolean;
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

let currentTab = 'overview';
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
  const { stats, integrations } = overviewData;
  const badge = (on: boolean) =>
    `<span class="studio-badge ${on ? 'ok' : ''}">${on ? 'Connected' : 'Not configured'}</span>`;

  panelEl.innerHTML = `
    <h2>Overview</h2>
    <div class="studio-grid">
      <div class="studio-card">
        <div class="label">Unread Messages</div>
        <div class="value">${stats.unreadMessages}</div>
      </div>
      <div class="studio-card">
        <div class="label">Total Messages</div>
        <div class="value">${stats.totalMessages}</div>
      </div>
      <div class="studio-card">
        <div class="label">D1 Database</div>
        <div class="value" style="font-size:1.1rem;margin-top:0.6rem;">${badge(integrations.d1)}</div>
      </div>
    </div>
    <h2>Integrations</h2>
    <div class="studio-list">
      <div class="studio-row"><div class="studio-row-head"><strong>GitHub OAuth (Owner-Only)</strong>${badge(integrations.githubOAuth)}</div></div>
      <div class="studio-row"><div class="studio-row-head"><strong>Resend Email Delivery</strong>${badge(integrations.resend)}</div></div>
      <div class="studio-row"><div class="studio-row-head"><strong>Cloudflare Turnstile</strong>${badge(integrations.turnstile)}</div></div>
      <div class="studio-row"><div class="studio-row-head"><strong>KV Rate Limiting</strong>${badge(integrations.kvRateLimit)}</div></div>
    </div>
  `;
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
  panelEl.innerHTML = `
    <h2>Messages</h2>
    <div class="studio-list">
      ${data.messages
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
            <div style="display:flex;gap:0.5rem;">
              ${m.status === 'unread' ? `<button type="button" class="studio-btn secondary" data-msg-action="read" data-msg-id="${escapeHtml(m.id)}">Mark read</button>` : ''}
              ${m.status !== 'archived' ? `<button type="button" class="studio-btn secondary" data-msg-action="archived" data-msg-id="${escapeHtml(m.id)}">Archive</button>` : ''}
              <a class="studio-btn secondary" href="mailto:${encodeURIComponent(m.email)}?subject=${encodeURIComponent('Re: ' + m.subject)}">Reply</a>
            </div>
          </div>
        </div>
      `
        )
        .join('')}
    </div>
  `;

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

async function renderAudit() {
  panelEl.innerHTML = '<h2>Audit Log</h2><p class="studio-muted">Loading…</p>';
  const res = await fetch('/api/studio/audit');
  if (!res.ok) {
    panelEl.innerHTML = '<h2>Audit Log</h2><p class="studio-muted">Failed to load audit log.</p>';
    return;
  }
  const data = (await res.json()) as { dbConnected: boolean; logs: AuditLog[] };
  if (!data.dbConnected) {
    panelEl.innerHTML =
      '<h2>Audit Log</h2><p class="studio-muted">D1 database (<code>STUDIO_DB</code>) is not bound yet.</p>';
    return;
  }
  if (data.logs.length === 0) {
    panelEl.innerHTML = '<h2>Audit Log</h2><p class="studio-muted">No audit events recorded yet.</p>';
    return;
  }
  panelEl.innerHTML = `
    <h2>Audit Log</h2>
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

async function selectTab(tab: string) {
  currentTab = tab;
  for (const btn of navButtons) {
    btn.setAttribute('aria-selected', String(btn.dataset.studioTab === tab));
  }
  if (tab === 'overview') await renderOverview();
  else if (tab === 'messages') await renderMessages();
  else if (tab === 'projects') await renderProjects();
  else if (tab === 'notes') await renderNotes();
  else if (tab === 'audit') await renderAudit();
}

async function init() {
  showGateError();
  const res = await fetch('/api/studio/auth/me');
  loadingEl.hidden = true;
  if (!res.ok) {
    gateEl.hidden = false;
    appEl.hidden = true;
    return;
  }
  const me = (await res.json()) as { authenticated: boolean; user: { login: string; name: string } };
  userEl.textContent = `${me.user.name} (@${me.user.login})`;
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

logoutBtn?.addEventListener('click', async () => {
  await fetch('/api/studio/auth/logout', { method: 'POST' });
  window.location.reload();
});

void init();
