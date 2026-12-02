/**
 * Visitor analytics for Leo Studio.
 * Renders aggregate-only reports: no IP addresses, no visitor identifiers.
 */

interface TrendPoint {
  day: string;
  views: number;
  visitors: number;
}

interface CountRow {
  views: number;
  visitors?: number;
}

interface AnalyticsResponse {
  ok: boolean;
  dbConnected?: boolean;
  days?: number;
  message?: string;
  totals?: { views: number; visitors: number; unreadMessages: number };
  trend?: TrendPoint[];
  countries?: Array<CountRow & { country: string }>;
  cities?: Array<{ city: string; region: string | null; country: string | null; views: number }>;
  pages?: Array<CountRow & { path: string }>;
  referrers?: Array<{ host: string; views: number }>;
  devices?: Array<{ device: string; views: number }>;
  browsers?: Array<{ browser: string; views: number }>;
}

const RANGES = [7, 30, 90, 365] as const;

function escapeHtml(str: string): string {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const REGION_NAMES = new Intl.DisplayNames(['en'], { type: 'region' });

function countryName(code: string): string {
  try {
    return REGION_NAMES.of(code.toUpperCase()) ?? code;
  } catch {
    return code;
  }
}

function flag(code: string): string {
  if (!/^[A-Za-z]{2}$/.test(code)) return '🌐';
  return String.fromCodePoint(...[...code.toUpperCase()].map((c) => 127397 + c.charCodeAt(0)));
}

function niceDate(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  return Number.isNaN(date.valueOf())
    ? day
    : date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
}

function barChart(points: TrendPoint[]): string {
  if (points.length === 0) return '<p class="studio-muted">No visits in this range yet.</p>';
  const max = Math.max(...points.map((p) => p.views), 1);
  const width = 100 / points.length;
  return `
    <div class="studio-chart" role="img" aria-label="Visits per day">
      ${points
        .map(
          (p) => `<span class="studio-chart-bar" style="--h:${Math.max(4, Math.round((p.views / max) * 100))}%;--w:${width}%"
             title="${escapeHtml(niceDate(p.day))}: ${p.views} views, ${p.visitors} visitors"></span>`
        )
        .join('')}
    </div>
    <div class="studio-chart-axis"><span>${escapeHtml(niceDate(points[0].day))}</span><span>${escapeHtml(
      niceDate(points[points.length - 1].day)
    )}</span></div>
  `;
}

function table(
  rows: Array<{ label: string; views: number; extra?: string; prefix?: string }>,
  emptyMessage: string
): string {
  if (rows.length === 0) return `<p class="studio-muted">${emptyMessage}</p>`;
  const max = Math.max(...rows.map((r) => r.views), 1);
  return `
    <div class="studio-bars">
      ${rows
        .map(
          (r) => `
        <div class="studio-bar-row">
          <div class="studio-bar-label">
            ${r.prefix ? `<span aria-hidden="true">${r.prefix}</span> ` : ''}<span>${escapeHtml(r.label)}</span>
            ${r.extra ? `<span class="studio-muted" style="font-size:0.78rem;">${escapeHtml(r.extra)}</span>` : ''}
          </div>
          <div class="studio-bar-track"><span style="width:${Math.max(3, Math.round((r.views / max) * 100))}%"></span></div>
          <div class="studio-bar-value">${r.views}</div>
        </div>`
        )
        .join('')}
    </div>
  `;
}

function share(rows: Array<{ device?: string; browser?: string; views: number }>, key: 'device' | 'browser'): string {
  const labelled = rows
    .map((row) => ({ label: row[key] ?? 'unknown', views: row.views }))
    .filter((row) => row.views > 0);
  const total = labelled.reduce((sum, row) => sum + row.views, 0);
  if (total === 0) return '';
  return labelled.map((row) => `${row.label} ${Math.round((row.views / total) * 100)}%`).join(' · ');
}

export async function renderAnalytics(panel: HTMLElement): Promise<void> {
  let days = 30;

  const draw = async () => {
    panel.innerHTML = `<h2>Visitors</h2><p class="studio-muted">Loading visitor reports…</p>`;
    const res = await fetch(`/api/studio/analytics?days=${days}`);
    const data = (await res.json().catch(() => null)) as AnalyticsResponse | null;

    const rangeButtons = RANGES.map(
      (range) =>
        `<button type="button" class="studio-btn ${days === range ? '' : 'secondary'}" data-range="${range}" style="padding:0.35rem 0.75rem;font-size:0.8rem;">${
          range === 365 ? '12 months' : `${range} days`
        }</button>`
    ).join('');

    if (!data?.ok) {
      panel.innerHTML = `
        <h2>Visitors</h2>
        <div style="display:flex;gap:0.45rem;flex-wrap:wrap;margin-bottom:1rem;">${rangeButtons}</div>
        <div class="studio-alert">
          <p class="studio-error" style="margin:0;">${escapeHtml(
            data?.message ?? 'Could not load visitor reports.'
          )}</p>
          <p class="studio-muted" style="margin:0.5rem 0 0.85rem;font-size:0.85rem;">The visit table has not been created in the database yet. This button creates it. Existing messages and audit rows are untouched.</p>
          <button type="button" class="studio-btn" data-schema-apply>Create the visit table</button>
          <span class="studio-muted" data-schema-status style="font-size:0.84rem;margin-left:0.6rem;"></span>
        </div>`;
      bindRange();
      panel.querySelector('[data-schema-apply]')?.addEventListener('click', async (event) => {
        const btn = event.currentTarget as HTMLButtonElement;
        const statusEl = panel.querySelector<HTMLElement>('[data-schema-status]');
        btn.disabled = true;
        if (statusEl) statusEl.textContent = 'Creating tables…';
        const res = await fetch('/api/studio/schema', { method: 'POST' });
        const result = (await res.json().catch(() => null)) as
          | { ok: boolean; applied?: number; failures?: Array<{ error: string }>; message?: string }
          | null;
        if (statusEl) {
          statusEl.textContent = result?.ok
            ? `Created. ${result.applied ?? 0} statements applied.`
            : result?.failures?.[0]?.error ?? result?.message ?? 'Could not create the tables.';
        }
        if (result?.ok) setTimeout(() => void draw(), 900);
        else btn.disabled = false;
      });
      return;
    }

    const totals = data.totals ?? { views: 0, visitors: 0, unreadMessages: 0 };
    const trend = data.trend ?? [];

    panel.innerHTML = `
      <h2>Visitors</h2>
      <div style="display:flex;gap:0.45rem;flex-wrap:wrap;margin-bottom:1.25rem;">${rangeButtons}</div>

      <div class="studio-grid">
        <div class="studio-card"><div class="label">Views</div><div class="value">${totals.views}</div></div>
        <div class="studio-card"><div class="label">Unique visitors</div><div class="value">${totals.visitors}</div></div>
        <div class="studio-card"><div class="label">Countries</div><div class="value">${data.countries?.length ?? 0}</div></div>
        <div class="studio-card"><div class="label">Unread messages</div><div class="value">${totals.unreadMessages}</div></div>
      </div>

      <h2 style="font-size:1.15rem;margin-top:2rem;">Daily trend</h2>
      ${barChart(trend)}

      <h2 style="font-size:1.15rem;margin-top:2rem;">Countries</h2>
      ${table(
        (data.countries ?? []).map((row) => ({
          label: countryName(row.country),
          views: row.views,
          extra: `${row.visitors ?? 0} visitors`,
          prefix: flag(row.country),
        })),
        'No country data yet. Geography appears once Cloudflare starts routing visitors.'
      )}

      <h2 style="font-size:1.15rem;margin-top:2rem;">Cities</h2>
      ${table(
        (data.cities ?? []).map((row) => ({
          label: row.city,
          views: row.views,
          extra: [row.region, row.country ? countryName(row.country) : null].filter(Boolean).join(', '),
        })),
        'No city data yet.'
      )}

      <h2 style="font-size:1.15rem;margin-top:2rem;">Pages</h2>
      ${table(
        (data.pages ?? []).map((row) => ({ label: row.path, views: row.views, extra: `${row.visitors ?? 0} visitors` })),
        'No page views recorded yet.'
      )}

      <h2 style="font-size:1.15rem;margin-top:2rem;">Where they came from</h2>
      ${table(
        (data.referrers ?? []).map((row) => ({ label: row.host, views: row.views })),
        'No external referrers yet. Direct visits are not counted here.'
      )}

      <h2 style="font-size:1.15rem;margin-top:2rem;">Devices</h2>
      ${table(
        (data.devices ?? []).map((row) => ({ label: row.device, views: row.views })),
        'No device data yet.'
      )}
      ${share(data.devices ?? [], 'device') ? `<p class="studio-muted" style="font-size:0.82rem;margin-top:0.5rem;">${escapeHtml(share(data.devices ?? [], 'device'))}</p>` : ''}

      <h2 style="font-size:1.15rem;margin-top:2rem;">Browsers</h2>
      ${table(
        (data.browsers ?? []).map((row) => ({ label: row.browser, views: row.views })),
        'No browser data yet.'
      )}
      ${share(data.browsers ?? [], 'browser') ? `<p class="studio-muted" style="font-size:0.82rem;margin-top:0.5rem;">${escapeHtml(share(data.browsers ?? [], 'browser'))}</p>` : ''}

      <div class="studio-privacy-note">
        <strong>What is stored.</strong> Country, region and city as Cloudflare resolves them, the page path, an optional referring site, a device family and a browser name.
        No IP address, no cookie, no user agent string and no cross-day identifier. Visitors who send Global Privacy Control or Do Not Track are counted with no location at all.
        Own visits to <code>/studio/</code> are never recorded.
      </div>
    `;

    bindRange();
  };

  const bindRange = () => {
    for (const btn of panel.querySelectorAll<HTMLButtonElement>('[data-range]')) {
      btn.addEventListener('click', () => {
        days = Number(btn.dataset.range) || 30;
        void draw();
      });
    }
  };

  await draw();
}
