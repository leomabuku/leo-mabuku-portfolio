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

async function renderAssistant() {
  panelEl.innerHTML = '';
  const { createAssistant } = await import('./studio-assistant.ts');
  await createAssistant().mount(panelEl);
}

async function renderEditor() {
  panelEl.innerHTML = '<h2>Site Editor</h2><p class="studio-muted">Loading…</p>';
  const res = await fetch('/api/studio/profile');
  if (!res.ok) {
    panelEl.innerHTML = '<h2>Site Editor</h2><p class="studio-muted">Failed to load site profile.</p>';
    return;
  }
  const data = (await res.json()) as {
    canPublish: boolean;
    profile: { name: string; status: string; location: string; email: string; tagline?: string };
  };
  const p = data.profile;

  panelEl.innerHTML = `
    <h2>Site Editor · Public Profile</h2>
    <p class="studio-muted" style="margin-bottom:1.25rem;">Edit your public site details, preview how they appear on <code>leomabuku.me</code>, and publish directly to GitHub + Cloudflare Pages.</p>
    <div class="studio-grid" style="grid-template-columns:repeat(auto-fit,minmax(290px,1fr));align-items:start;">
      <form id="studio-editor-form" class="studio-card" style="display:flex;flex-direction:column;gap:0.85rem;">
        <label style="display:flex;flex-direction:column;gap:0.3rem;font-size:0.85rem;">
          <span class="studio-muted">Availability Status</span>
          <input name="status" value="${escapeHtml(p.status)}" required style="padding:0.55rem;border-radius:8px;border:1px solid var(--st-border);background:var(--st-bg);color:var(--st-text);" />
        </label>
        <label style="display:flex;flex-direction:column;gap:0.3rem;font-size:0.85rem;">
          <span class="studio-muted">Location</span>
          <input name="location" value="${escapeHtml(p.location)}" required style="padding:0.55rem;border-radius:8px;border:1px solid var(--st-border);background:var(--st-bg);color:var(--st-text);" />
        </label>
        <label style="display:flex;flex-direction:column;gap:0.3rem;font-size:0.85rem;">
          <span class="studio-muted">Public Email</span>
          <input name="email" type="email" value="${escapeHtml(p.email)}" required style="padding:0.55rem;border-radius:8px;border:1px solid var(--st-border);background:var(--st-bg);color:var(--st-text);" />
        </label>
        <div style="display:flex;gap:0.75rem;align-items:center;flex-wrap:wrap;margin-top:0.25rem;">
          <button type="submit" class="studio-btn" ${data.canPublish ? '' : 'disabled'}>Publish to Site</button>
          <span id="studio-editor-status" class="studio-muted" style="font-size:0.84rem;">${data.canPublish ? '' : 'Add GITHUB_TOKEN in Cloudflare Pages to enable publishing.'}</span>
        </div>
      </form>
      <div class="studio-card">
        <div class="label">Live Preview · Footer &amp; Contact</div>
        <h3 style="margin:0.75rem 0 0.35rem;font-size:1.25rem;">${escapeHtml(p.name)}</h3>
        <p id="preview-status" style="margin:0 0 0.5rem;color:var(--st-accent);font-size:0.92rem;">${escapeHtml(p.status)}</p>
        <p class="studio-muted" style="margin:0;font-size:0.86rem;">
          <span id="preview-location">${escapeHtml(p.location)}</span> · <span id="preview-email">${escapeHtml(p.email)}</span>
        </p>
      </div>
    </div>
  `;

  const form = document.getElementById('studio-editor-form') as HTMLFormElement;
  const statusEl = document.getElementById('studio-editor-status') as HTMLElement;
  const prevStatus = document.getElementById('preview-status') as HTMLElement;
  const prevLoc = document.getElementById('preview-location') as HTMLElement;
  const prevEmail = document.getElementById('preview-email') as HTMLElement;

  form.addEventListener('input', () => {
    const fd = new FormData(form);
    prevStatus.textContent = String(fd.get('status') || '');
    prevLoc.textContent = String(fd.get('location') || '');
    prevEmail.textContent = String(fd.get('email') || '');
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    statusEl.textContent = 'Publishing to GitHub…';
    const putRes = await fetch('/api/studio/profile', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: fd.get('status'),
        location: fd.get('location'),
        email: fd.get('email'),
      }),
    });
    statusEl.textContent = putRes.ok ? 'Published! Cloudflare Pages is deploying.' : 'Publish failed.';
  });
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
  else if (tab === 'assistant') await renderAssistant();
  else if (tab === 'messages') await renderMessages();
  else if (tab === 'projects') await renderProjects();
  else if (tab === 'editor') await renderEditor();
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
