import { renderTestingInvites } from './studio-testing-invites';
import { renderStudioInstall } from './studio-install';
/**
 * Settings: the page that answers "is the Studio actually working?"
 *
 * Every row here is a live check, not a statement of intent. A feature is only
 * shown as ready if the binding it needs is present on this deployment, so the
 * page cannot claim a database exists when it does not.
 */
import { renderAssistantPreferences } from './studio-assistant-memory';
import { studioFetch } from './studio-api.ts';

interface Overview {
  integrations?: {
    d1?: boolean;
    resend?: boolean;
    turnstile?: boolean;
    kvRateLimit?: boolean;
    kvNote?: string;
    githubOAuth?: boolean;
    githubPublishing?: {
      configured: boolean;
      valid: boolean;
      canPublish: boolean;
      kind: 'fine-grained' | 'classic' | 'app' | 'unknown';
      message: string;
    };
  };
}

interface SchemaState {
  ok: boolean;
  dbConnected: boolean;
  tables: string[];
  expected: string[];
}

const REQUIRED_TABLES = [
  ['studio_messages', 'Contact messages'],
  ['studio_audit_logs', 'Audit log and history trail'],
  ['visit_events', 'Visitor analytics'],
  ['content_revisions', 'Content history (rollback)'],
  ['content_releases', 'Publishing history'],
  ['studio_state', 'Session revocation'],
  ['studio_mobile_tokens', 'Android app sign-in'],
] as const;

export async function renderSettings(panel: HTMLElement): Promise<void> {
  panel.innerHTML = '<h2>Settings</h2><p class="studio-muted">Checking the deployment…</p>';

  const [me, schema, overview] = await Promise.all([
    studioFetch<{ authenticated: boolean; configured: boolean; user?: { login: string; name: string } }>(
      '/api/studio/auth/me'
    ),
    studioFetch<SchemaState>('/api/studio/schema'),
    studioFetch<Overview>('/api/studio/overview'),
  ]);

  const github = overview.data?.integrations?.githubPublishing;

  const present = new Set(schema.data?.tables ?? []);
  const missing = REQUIRED_TABLES.filter(([table]) => !present.has(table));
  const dbConnected = schema.data?.dbConnected ?? false;

  panel.innerHTML = `
    <h2>Settings</h2>

    <section class="studio-card" style="margin-bottom:1rem;">
      <div class="label">Signed in as</div>
      <div class="value" style="font-size:1.15rem;">${escapeHtml(me.data?.user?.name ?? 'Not signed in')}</div>
      <p class="studio-muted" style="margin:0.35rem 0 0;font-size:0.85rem;">
        @${escapeHtml(me.data?.user?.login ?? 'unknown')} ·
        owner access is restricted to this account; invited testers use a separate preview-only workspace
      </p>
    </section>

    <div data-assistant-settings></div>
    <h3 style="font-size:1rem;margin:1.5rem 0 0.6rem;">Bindings and keys</h3>
    <p class="studio-muted" style="font-size:0.84rem;margin:0 0 0.6rem;">
      Rows report bindings and configuration on this deployment, not end-to-end connectivity.
      A missing optional service is described by what it costs, not by a red cross.
    </p>
    <div class="studio-list">
      ${[
        ['D1 database (STUDIO_DB)', overview.data?.integrations?.d1, 'Messages, visits, history. Without it nothing is recorded; publishing still works.'],
        ['Resend (RESEND_API_KEY)', overview.data?.integrations?.resend, 'Delivers the contact form to your inbox.'],
        ['Turnstile', overview.data?.integrations?.turnstile, 'Stops bots using the contact form.'],
        ['KV rate limiting (CONTACT_KV)', overview.data?.integrations?.kvRateLimit, overview.data?.integrations?.kvNote ?? ''],
        ['GitHub OAuth', overview.data?.integrations?.githubOAuth, 'Only your approved GitHub account can sign in.'],
      ]
        .map(
          ([label, on, note]) => `
          <div class="studio-row">
            <div>
              <strong>${escapeHtml(String(label))}</strong>
              ${note ? `<p class="studio-muted" style="margin:0.2rem 0 0;font-size:0.82rem;">${escapeHtml(String(note))}</p>` : ''}
            </div>
            <span class="studio-badge ${on ? 'ok' : ''}">${on ? 'Connected' : 'Not configured'}</span>
          </div>`
        )
        .join('')}
    </div>

    <h3 style="font-size:1rem;margin:1.5rem 0 0.6rem;">Publishing to GitHub</h3>
    ${
      !github
        ? `<p class="studio-muted" style="font-size:0.86rem;margin:0;">
             The credential check did not respond, so publishing is unverified.
           </p>`
        : `<div class="studio-row" style="align-items:flex-start;">
             <div>
               <strong>${github.canPublish ? 'Ready to publish' : github.valid ? 'Read only' : 'Not working'}</strong>
               <p class="studio-muted" style="margin:0.2rem 0 0;font-size:0.84rem;">${escapeHtml(github.message)}</p>
             </div>
             <span class="studio-badge ${github.canPublish ? 'ok' : github.valid ? '' : 'bad'}">
               ${github.canPublish ? 'Verified' : 'Check'}
             </span>
           </div>
           <p class="studio-muted" style="margin:0.6rem 0 0;font-size:0.8rem;">
             Checked against GitHub just now${github.kind === 'unknown' ? '' : `, and it is a ${escapeHtml(github.kind)} token`}.
             The token itself is never shown.
           </p>`
    }

    <h3 style="font-size:1rem;margin:1.5rem 0 0.6rem;">Database</h3>
    ${
      !dbConnected
        ? `<div class="studio-alert">
             <p class="studio-error" style="margin:0;">The database is not connected.</p>
             <p class="studio-muted" style="margin:0.5rem 0 0;font-size:0.85rem;">
               Bind <code>STUDIO_DB</code> to the D1 database in Cloudflare Pages → Settings → Functions,
               then redeploy. Publishing still works; only the records and history are unavailable.
             </p>
           </div>`
        : missing.length === 0
          ? `<p class="studio-ok" style="font-size:0.9rem;">
               <i class="ph ph-check-circle" aria-hidden="true"></i>
               All ${REQUIRED_TABLES.length} tables are present.
             </p>`
          : `<div class="studio-alert">
               <p class="studio-error" style="margin:0;">
                 ${missing.length} table${missing.length === 1 ? ' is' : 's are'} missing:
                 ${missing.map(([, label]) => escapeHtml(label)).join(', ')}.
               </p>
               <p class="studio-muted" style="margin:0.5rem 0 0.85rem;font-size:0.85rem;">
                 Creating them only adds empty tables. Existing messages, visits and audit rows are never touched.
               </p>
               <button type="button" class="studio-btn" id="studio-create-tables">Create the missing tables</button>
               <p class="studio-muted" id="studio-create-status" style="margin:0.5rem 0 0;font-size:0.84rem;"></p>
             </div>`
    }

    <div class="studio-list" style="margin-top:0.75rem;">
      ${REQUIRED_TABLES.map(
        ([table, label]) => `
        <div class="studio-row">
          <div>
            <strong>${escapeHtml(label)}</strong>
            <p class="studio-muted" style="margin:0.15rem 0 0;font-size:0.82rem;"><code>${escapeHtml(table)}</code></p>
          </div>
          <span class="studio-badge ${present.has(table) ? 'ok' : ''}">
            ${present.has(table) ? 'Ready' : 'Missing'}
          </span>
        </div>`
      ).join('')}
    </div>

    <h3 style="font-size:1rem;margin:2rem 0 0.6rem;">Android app</h3>
    <p class="studio-muted" style="font-size:0.86rem;margin:0 0 0.75rem;">
      Signing in on the phone takes one code. It works once and expires in five minutes.
      The app never sees your GitHub password.
    </p>
    <button type="button" class="studio-btn" id="studio-mobile-code">Sign in a phone</button>
    <div id="studio-mobile-result" hidden style="margin-top:0.75rem;"></div>

    <h3 style="font-size:1rem;margin:2rem 0 0.6rem;">Sessions</h3>
    <p class="studio-muted" style="font-size:0.86rem;margin:0 0 0.75rem;">
      Signing out everywhere ends every session on every device, including this one.
      Use it if a phone or laptop was lost.
    </p>
    <button type="button" class="studio-btn secondary" id="studio-revoke-all">Sign out everywhere</button>
    <p class="studio-muted" id="studio-revoke-status" style="margin:0.5rem 0 0;font-size:0.84rem;"></p>
  `;

  // Each administrative concern gets one progressively disclosed group.
  for (const heading of [...panel.querySelectorAll<HTMLHeadingElement>(':scope > h3')]) {
    const group = document.createElement('details'); group.className = 'studio-settings-group';
    const summary = document.createElement('summary'); summary.textContent = heading.textContent;
    heading.before(group); group.append(summary);
    let sibling = heading.nextElementSibling;
    while (sibling && sibling.tagName !== 'H3') { const next = sibling.nextElementSibling; group.append(sibling); sibling = next; }
    heading.remove();
  }
  const installation = document.createElement('div'); panel.querySelector('[data-assistant-settings]')!.before(installation); renderStudioInstall(installation);
  const testingAccess = document.createElement('div'); installation.after(testingAccess); renderTestingInvites(testingAccess);
  void renderAssistantPreferences(panel.querySelector<HTMLElement>('[data-assistant-settings]')!);

  panel.querySelector('#studio-create-tables')?.addEventListener('click', async (event) => {
    const button = event.currentTarget as HTMLButtonElement;
    const status = panel.querySelector<HTMLElement>('#studio-create-status');
    button.disabled = true;
    if (status) status.textContent = 'Creating tables…';

    const result = await studioFetch<{ ok: boolean; applied?: number; failures?: Array<{ error: string }> }>(
      '/api/studio/schema',
      { method: 'POST', body: '{}' }
    );
    if (status) {
      status.textContent =
        result.ok && result.data?.ok
          ? `Done. ${result.data.applied ?? 0} statements applied. Publishing history is now on.`
          : (result.data?.failures?.[0]?.error ?? result.message);
    }
    if (result.ok && result.data?.ok) setTimeout(() => void renderSettings(panel), 900);
    else button.disabled = false;
  });

  panel.querySelector('#studio-mobile-code')?.addEventListener('click', async (event) => {
    const button = event.currentTarget as HTMLButtonElement;
    const out = panel.querySelector<HTMLElement>('#studio-mobile-result');
    button.disabled = true;
    const result = await studioFetch<{ code?: string; expiresInSeconds?: number }>('/api/studio/auth/token', {
      method: 'POST',
      body: JSON.stringify({ label: 'Android app' }),
    });
    button.disabled = false;
    if (!out) return;

    out.hidden = false;
    if (result.ok && result.data?.code) {
      // Large, monospace, selectable: the whole point is reading it off this
      // screen and typing it on another device.
      out.innerHTML = `
        <p class="studio-muted" style="margin:0 0 0.4rem;font-size:0.82rem;">
          Type this in the app within ${Math.round((result.data.expiresInSeconds ?? 300) / 60)} minutes:
        </p>
        <p class="studio-mobile-code" data-mobile-code>${escapeHtml(result.data.code)}</p>
        <p class="studio-muted" style="margin:0.5rem 0 0;font-size:0.8rem;">
          It works once. If you close this page it cannot be shown again — tap the button for a new one.
        </p>`;
      const codeEl = out.querySelector<HTMLElement>('[data-mobile-code]');
      codeEl?.addEventListener('click', () => {
        const text = codeEl.textContent ?? '';
        void navigator.clipboard?.writeText(text).catch(() => undefined);
      });
    } else {
      out.innerHTML = `<p class="studio-error" style="margin:0;font-size:0.86rem;">${escapeHtml(result.message)}</p>`;
    }
  });

  panel.querySelector('#studio-revoke-all')?.addEventListener('click', async (event) => {
    const button = event.currentTarget as HTMLButtonElement;
    const status = panel.querySelector<HTMLElement>('#studio-revoke-status');
    if (
      !window.confirm(
        'Sign out on every device, including this one?\n\nAny session that is currently signed in will stop working immediately.'
      )
    ) {
      return;
    }
    button.disabled = true;
    if (status) status.textContent = 'Signing out everywhere…';
    const result = await studioFetch('/api/studio/auth/revoke', { method: 'POST', body: '{}' });
    if (status) status.textContent = result.ok ? 'Done. Signing you out…' : result.message;
    if (result.ok) setTimeout(() => window.location.reload(), 900);
    else button.disabled = false;
  });
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
