/**
 * Web intelligence for Leo Studio.
 *
 * Aggregate-only: no IP addresses, no visitor identifiers, no individual rows.
 *
 * The screen is built around one question, "what changed, and what should I do
 * about it", so it is ordered as: the numbers and their comparison, then where
 * people came from, then what they looked at, then what they did. Definitions and
 * caveats travel with the numbers rather than being left to a footnote, because a
 * count without its meaning is how a report starts lying.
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

interface Change {
  previous: number;
  current: number;
  /** Null when the previous period had nothing: a change from zero says nothing. */
  changePercent: number | null;
}

interface ProjectRow {
  slug: string;
  views: number;
  visitors: number;
  githubClicks: number;
  demoClicks: number;
  externalClicks: number;
}

interface ArticleRow {
  slug: string;
  views: number;
  visitors: number;
  githubClicks: number;
  externalClicks: number;
}

interface AnalyticsResponse {
  ok: boolean;
  dbConnected?: boolean;
  days?: number;
  message?: string;
  period?: { days: number; current: { from: string; to: string }; previous: { from: string; to: string } };
  totals?: { views: number; dailyUniqueVisitors: number; unreadMessages: number };
  comparison?: { views: Change; visitors: Change };
  events?: Record<string, number>;
  actions?: Array<{ target: string } & Record<string, unknown>>;
  projects?: ProjectRow[];
  articles?: ArticleRow[];
  acquisition?: Array<{ source: string; views: number }>;
  definitions?: Record<string, string>;
  trend?: TrendPoint[];
  countries?: Array<CountRow & { country: string }>;
  cities?: Array<{ city: string; region: string | null; country: string | null; views: number }>;
  pages?: Array<CountRow & { path: string }>;
  referrers?: Array<{ host: string; views: number }>;
  devices?: Array<{ device: string; views: number }>;
  browsers?: Array<{ browser: string; views: number }>;
}

const RANGES = [7, 30, 90, 365] as const;

/** How each acquisition source is named on screen. */
const SOURCE_LABELS: Record<string, string> = {
  search: 'Search engines',
  social: 'Social platforms',
  referral: 'Other websites',
  campaign: 'Campaign links',
  internal: 'From another page here',
  direct: 'Direct',
  unknown: 'Unknown referrer',
  unlabelled: 'Not classified',
};

/**
 * A comparison, in words.
 *
 * Below ten measured events the percentage is shown but marked as noise, because
 * "down 50%" over two visits is true arithmetic and useless advice.
 */
function changeLabel(change: Change | undefined): string {
  if (!change) return '';
  const { previous, current, changePercent } = change;
  if (changePercent === null) {
    return previous === 0 && current === 0
      ? 'no visits in either period'
      : `${current} now, up from none in the period before`;
  }
  const direction = changePercent > 0 ? 'up' : changePercent < 0 ? 'down' : 'level';
  const small = previous < 10 && current < 10;
  const text = direction === 'level' ? 'level with the period before' : `${direction} ${Math.abs(changePercent)}% on the period before`;
  return small ? `${text} (too few visits to call a trend)` : text;
}

/** Actions, as a sentence, for a row that has no chart. */
function actionSummary(counts: Record<string, number>): string {
  const parts = [
    ['github_click', 'GitHub'],
    ['demo_click', 'demo'],
    ['external_link_click', 'outbound'],
  ] as const;
  const shown = parts
    .map(([key, label]) => (counts[key] ? `${counts[key]} ${label}` : null))
    .filter(Boolean);
  return shown.length ? shown.join(' · ') : '';
}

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

/** An explicit transport lets the isolated tester use this exact UI with
 * fixture-only data. Never install a global fetch interceptor for testing. */
export async function renderAnalytics(panel: HTMLElement, request: typeof fetch = (input, init) => globalThis.fetch(input, init)): Promise<void> {
  let days = 30;

  const draw = async () => {
    panel.innerHTML = `<h2>Visitors</h2><p class="studio-muted">Loading visitor reports…</p>`;
    const res = await request(`/api/studio/analytics?days=${days}`);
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
        const res = await request('/api/studio/schema', { method: 'POST' });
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

    const totals = data.totals ?? { views: 0, dailyUniqueVisitors: 0, unreadMessages: 0 };
    const trend = data.trend ?? [];
    const events = data.events ?? {};
    const projects = data.projects ?? [];
    const articles = data.articles ?? [];
    const acquisition = data.acquisition ?? [];
    const definitions = data.definitions ?? {};

    /** A count, with the definition beside it where the wording is not obvious. */
    const metric = (label: string, value: number | string, definition?: string) => `
      <div class="studio-card" ${definition ? `title="${escapeHtml(definition)}"` : ''}>
        <div class="label">${escapeHtml(label)}</div>
        <div class="value">${value}</div>
        ${definition ? `<div class="studio-muted" style="font-size:0.72rem;line-height:1.35;margin-top:0.35rem;">${escapeHtml(definition)}</div>` : ''}
      </div>`;

    /*
     * Actions, grouped by what they were about.
     *
     * A project link and an article link are the same `github_click` event with a
     * different target, so the table reads as one column of things and a set of
     * action counts, which is how the question is actually asked.
     */
    const actionRows = (data.actions ?? []).slice(0, 12);

    const projectTable = projects.length
      ? `<div class="studio-bars">${projects
          .slice(0, 12)
          .map(
            (row) => `
          <div class="studio-bar-row">
            <div class="studio-bar-label">
              <a href="/studio/?section=editor" class="studio-plain-link">${escapeHtml(row.slug)}</a>
              <span class="studio-muted" style="font-size:0.78rem;">${actionSummary({
                github_click: row.githubClicks,
                demo_click: row.demoClicks,
                external_link_click: row.externalClicks,
              })}</span>
            </div>
            <div class="studio-bar-track"><span style="width:${Math.max(
              3,
              Math.round((row.views / Math.max(...projects.map((p) => p.views), 1)) * 100)
            )}%"></span></div>
            <div class="studio-bar-value">${row.views}</div>
          </div>`
          )
          .join('')}</div>
        <p class="studio-muted" style="font-size:0.8rem;margin-top:0.6rem;">${escapeHtml(
          definitions.project_views ?? ''
        )}</p>`
      : '<p class="studio-muted">No project page has been viewed in this range yet.</p>';

    const articleTable = articles.length
      ? `<div class="studio-bars">${articles
          .slice(0, 12)
          .map(
            (row) => `
          <div class="studio-bar-row">
            <div class="studio-bar-label">
              <span>${escapeHtml(row.slug)}</span>
              <span class="studio-muted" style="font-size:0.78rem;">${actionSummary({
                github_click: row.githubClicks,
                external_link_click: row.externalClicks,
              })}</span>
            </div>
            <div class="studio-bar-track"><span style="width:${Math.max(
              3,
              Math.round((row.views / Math.max(...articles.map((a) => a.views), 1)) * 100)
            )}%"></span></div>
            <div class="studio-bar-value">${row.views}</div>
          </div>`
          )
          .join('')}</div>
        <p class="studio-muted" style="font-size:0.8rem;margin-top:0.6rem;">${escapeHtml(
          definitions.article_views ?? ''
        )}</p>`
      : '<p class="studio-muted">No article has been read in this range yet.</p>';

    const acquisitionTable = table(
      acquisition.map((row) => ({
        label: SOURCE_LABELS[row.source] ?? row.source,
        views: row.views,
        extra: definitions[`source_${row.source}`] ? undefined : undefined,
      })),
      'No acquisition data yet.'
    );

    const actionTable = actionRows.length
      ? `<div class="studio-bars">${actionRows
          .map(
            (row) => `
          <div class="studio-bar-row">
            <div class="studio-bar-label"><span>${escapeHtml(String(row.target))}</span></div>
            <div class="studio-bar-track"><span style="width:${Math.max(
              3,
              Math.round(
                ((Object.values(row).reduce<number>((sum, v) => sum + (typeof v === 'number' ? v : 0), 0) as number) /
                  Math.max(
                    1,
                    ...actionRows.map((r) =>
                      Object.values(r).reduce<number>((sum, v) => sum + (typeof v === 'number' ? v : 0), 0)
                    )
                  )) *
                  100
              )
            )}%"></span></div>
            <div class="studio-bar-value">${Object.entries(row)
              .filter(([key, value]) => key !== 'target' && typeof value === 'number' && value > 0)
              .map(([key, value]) => `<span title="${escapeHtml(key)}">${value}</span>`)
              .join(' ')}</div>
          </div>`
          )
          .join('')}</div>`
      : '<p class="studio-muted">No clicks on project links, demos, the CV or outbound links in this range yet. These appear once a reader clicks one.</p>';

    /*
     * Three views of the same data, because one long page of tables is unreadable
     * on a phone and the questions are different: what is happening, where from,
     * and what did people do.
     */
    const tabs: Array<{ id: string; label: string; body: string }> = [
      {
        id: 'overview',
        label: 'Overview',
        body: `
          <h2 style="font-size:1.15rem;margin-top:1.6rem;">How it compares</h2>
          <p class="studio-muted" style="margin-top:0;">
            Against the ${days} days immediately before this range.
            ${escapeHtml(changeLabel(data.comparison?.views))}.
          </p>
          <div class="studio-grid">
            ${metric('Views', totals.views, definitions.views)}
            ${metric('Daily unique visitors', totals.dailyUniqueVisitors, definitions.visitors)}
            ${metric('Project views', events.project_view ?? 0, definitions.project_views)}
            ${metric('Article reads', events.article_view ?? 0, definitions.article_views)}
          </div>
          <h2 style="font-size:1.15rem;margin-top:2rem;">Daily trend</h2>
          ${barChart(trend)}`,
      },
      {
        id: 'sources',
        label: 'Where from',
        body: `
          <h2 style="font-size:1.15rem;">Acquisition</h2>
          <p class="studio-muted" style="margin-top:0;">
            Classified by the server from the referring site, or from a campaign parameter.
            Visits with no referrer are counted as <strong>unknown</strong>, not as direct:
            a browser that hides the referrer and someone typing the address look identical,
            so calling it direct would be inventing an origin.
          </p>
          ${acquisitionTable}
          <h2 style="font-size:1.15rem;margin-top:2rem;">Referring sites</h2>
          ${table(
            (data.referrers ?? []).map((row) => ({ label: row.host, views: row.views })),
            'No external referrers yet.'
          )}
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
          )}`,
      },
      {
        id: 'content',
        label: 'Content',
        body: `
          <h2 style="font-size:1.15rem;">Projects</h2>
          ${projectTable}
          <h2 style="font-size:1.15rem;margin-top:2rem;">Articles</h2>
          ${articleTable}
          <h2 style="font-size:1.15rem;margin-top:2rem;">All pages</h2>
          ${table(
            (data.pages ?? []).map((row) => ({ label: row.path, views: row.views, extra: `${row.visitors ?? 0} visitors` })),
            'No page views recorded yet.'
          )}`,
      },
      {
        id: 'actions',
        label: 'What they did',
        body: `
          <h2 style="font-size:1.15rem;">Deliberate actions</h2>
          <p class="studio-muted" style="margin-top:0;">
            A page view says a page loaded. These say somebody chose to do something.
            They are counted from clicks on this site, so a download that a browser
            completed without a click is not included.
          </p>
          <div class="studio-grid">
            ${metric('GitHub clicks', events.github_click ?? 0, definitions.github_clicks)}
            ${metric('Demo clicks', events.demo_click ?? 0, definitions.demo_clicks)}
            ${metric('CV downloads', events.cv_download ?? 0, definitions.cv_downloads)}
            ${metric('Contacts sent', events.contact_submit ?? 0, definitions.contact_submits)}
          </div>
          <h2 style="font-size:1.15rem;margin-top:2rem;">By what was clicked</h2>
          ${actionTable}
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
          ${share(data.browsers ?? [], 'browser') ? `<p class="studio-muted" style="font-size:0.82rem;margin-top:0.5rem;">${escapeHtml(share(data.browsers ?? [], 'browser'))}</p>` : ''}`,
      },
      {
        id: 'search',
        label: 'Search Console',
        body: `
          <h2 style="font-size:1.15rem;">Search Console</h2>
          <div data-search-console>
            <p class="studio-muted">Loading Search Console…</p>
          </div>`,
      },
      {
        id: 'health',
        label: 'Health',
        body: `
          <h2 style="font-size:1.15rem;">Technical health</h2>
          <p class="studio-muted" style="margin-top:0;">
            Each figure below says how it was obtained. <strong>Measured</strong> is observed directly,
            <strong>sampled</strong> is a real measurement of a subset, <strong>scheduled</strong> is recorded
            by a job that runs on a timer, and <strong>unavailable</strong> means nothing measured it — which is
            different from a good result.
          </p>
          <div data-health>
            <p class="studio-muted">Loading health…</p>
          </div>`,
      },
      {
        id: 'recommendations',
        label: 'Recommendations',
        body: `
          <h2 style="font-size:1.15rem;">What was suggested, and what was decided</h2>
          <p class="studio-muted" style="margin-top:0;">
            Every finding the AI analysis produces is saved here as a row. Nothing is marked done until it is done, and a
            dismissed idea keeps the reason it was dismissed. After something ships, the result is measured against the
            number recorded when it went live, once enough time has passed for the change to show.
          </p>
          <div data-recommendations>
            <p class="studio-muted">Loading recommendations…</p>
          </div>`,
      },
    ];

    /**
     * Health renders exactly what the route measured, including the gaps. The basis
     * badge is not decoration: it is the difference between "we measured 240ms" and
     * "nothing looked", and the two must never look alike on a screen.
     */
    const drawHealth = async (host: HTMLElement) => {
      // Query the panel, not the tab body: the body element is the one the tab just
      // wrote its markup into, and on this screen it is passed in as the host itself.
      const target = panel.querySelector<HTMLElement>('[data-health]');
      if (!target) return;

      interface Reading {
        id: string;
        label: string;
        value: number | null;
        unit: string | null;
        basis: 'measured' | 'sampled' | 'scheduled' | 'unavailable';
        source: string;
        reason?: string;
        unlocks?: string;
        rating?: 'good' | 'needs-improvement' | 'poor' | null;
      }
      interface HealthData {
        ok: boolean;
        measuredAt: string;
        origin: string;
        serverTiming: Reading[];
        latency: { samples: number; daysRecorded: number };
        vitals: { basis: string; reason?: string; unlocks?: string; readings: Reading[] };
        uptime: Reading;
        sitemap: {
          basis: string;
          reason?: string;
          unlocks?: string;
          checkedAt?: string;
          brokenCount?: number;
          urls?: Array<{ url: string; status: number | null; ok: boolean; problem?: string; detail?: string }>;
          reachable?: boolean;
          unreachableCount?: number;
          sitemap?: { url: string; ok: boolean; reason?: string };
        };
        message?: string;
      }

      const basisBadge = (basis: string) => {
        const label =
          basis === 'measured' ? 'measured' : basis === 'sampled' ? 'sampled' : basis === 'scheduled' ? 'scheduled' : 'not measured';
        return `<span class="health-basis" data-basis="${escapeHtml(basis)}">${escapeHtml(label)}</span>`;
      };

      const number = (reading: Reading) => {
        if (reading.value === null) return '<strong class="health-none">—</strong>';
        const value = reading.unit === 'ms' ? `${reading.value} ms` : reading.unit === '%' ? `${reading.value}%` : String(reading.value);
        return `<strong>${escapeHtml(value)}</strong>`;
      };

      const card = (reading: Reading) => `
        <div class="health-card">
          <div class="health-card-head">
            <span class="studio-muted" style="font-size:0.78rem;">${escapeHtml(reading.label)}</span>
            ${basisBadge(reading.basis)}
          </div>
          ${number(reading)}
          <p class="studio-muted health-source">${escapeHtml(reading.source)}</p>
          ${reading.reason ? `<p class="health-gap">${escapeHtml(reading.reason)}</p>` : ''}
          ${reading.unlocks ? `<p class="health-unlock">${escapeHtml(reading.unlocks)}</p>` : ''}
        </div>`;

      const load = async (deep: boolean) => {
        try {
          const res = await request(`/api/studio/health${deep ? '?deep=1' : ''}`);
          return (await res.json().catch(() => null)) as HealthData | null;
        } catch {
          return { ok: false, message: 'Health could not be reached. Check the connection and reload.' } as HealthData;
        }
      };

      const render = (data: HealthData | null, deep: boolean) => {
        if (!data?.ok) {
          target.innerHTML = `<div class="studio-alert"><p class="studio-error" style="margin:0;">${escapeHtml(
            data?.message ?? 'Health could not be loaded.'
          )}</p></div>`;
          return;
        }

        const vitalCards = data.vitals.readings
          .map(
            (v) => `
            <div class="health-card">
              <div class="health-card-head">
                <span class="studio-muted" style="font-size:0.78rem;">${escapeHtml(v.label)}</span>
                ${basisBadge(v.value === null ? 'unavailable' : 'sampled')}
              </div>
              ${number(v)}
              ${v.rating ? `<span class="health-rating" data-rating="${v.rating}">${escapeHtml(v.rating)}</span>` : ''}
              ${
                v.value !== null
                  ? `<p class="studio-muted health-source">p75 across real Chrome visits in the last 28 days. Good ≤ ${
                      v.id === 'cls' ? '0.1' : v.id === 'lcp' ? '2500 ms' : '200 ms'
                    }.</p>`
                  : ''
              }
            </div>`
          )
          .join('');

        const broken = (data.sitemap.urls ?? []).filter((row) => !row.ok);

        target.innerHTML = `
          <h3 style="font-size:0.95rem;margin:1.4rem 0 0.6rem;">Response time</h3>
          <p class="studio-muted" style="margin-top:0;font-size:0.82rem;">
            Recorded by this Worker on ${data.latency.samples} request${data.latency.samples === 1 ? '' : 's'}
            across ${data.latency.daysRecorded} day${data.latency.daysRecorded === 1 ? '' : 's'}.
            Only bucket counts are stored — no path, no address, no per-request row.
          </p>
          <div class="health-grid">${data.serverTiming.map(card).join('')}</div>

          <h3 style="font-size:0.95rem;margin:1.8rem 0 0.6rem;">Core Web Vitals</h3>
          ${
            data.vitals.basis !== 'sampled'
              ? `<div class="studio-alert"><p style="margin:0;font-size:0.86rem;">${escapeHtml(
                  data.vitals.reason ?? 'No field data.'
                )}</p>${
                  data.vitals.unlocks
                    ? `<p class="studio-muted" style="margin:0.4rem 0 0;font-size:0.82rem;">${escapeHtml(data.vitals.unlocks)}</p>`
                    : ''
                }</div>`
              : ''
          }
          <div class="health-grid">${vitalCards}</div>

          <h3 style="font-size:0.95rem;margin:1.8rem 0 0.6rem;">Uptime</h3>
          ${card(data.uptime)}

          <h3 style="font-size:0.95rem;margin:1.8rem 0 0.6rem;">Sitemap and links</h3>
          ${
            data.sitemap.basis === 'scheduled'
              ? `
                <p class="studio-muted" style="margin-top:0;font-size:0.82rem;">
                  Checked ${escapeHtml(data.sitemap.checkedAt ?? '')}.
                  ${
                    !data.sitemap.sitemap?.ok
                      ? `<span class="health-gap">The sitemap itself failed: ${escapeHtml(data.sitemap.sitemap?.reason ?? 'no reason given')}</span>`
                      : data.sitemap.reachable === false
                        ? `<span class="health-gap">${escapeHtml(data.sitemap.reason ?? 'Nothing could be reached, so nothing was checked.')}</span>`
                        : `${(data.sitemap.urls ?? []).length} URL${(data.sitemap.urls ?? []).length === 1 ? '' : 's'} checked, ${data.sitemap.brokenCount ?? 0} broken.`
                  }
                </p>
                ${
                  broken.length > 0
                    ? `<ul class="health-broken">${broken
                        .map((row) => `<li><code>${escapeHtml(row.url)}</code> — ${escapeHtml(row.detail ?? row.problem ?? 'failed')}</li>`)
                        .join('')}</ul>`
                    : data.sitemap.sitemap?.ok
                      ? '<p class="studio-muted" style="font-size:0.82rem;">Every URL in the sitemap answered.</p>'
                      : ''
                }
                <button type="button" class="studio-btn secondary" data-health-check style="font-size:0.8rem;">Check again</button>`
              : `
                ${card({
                  id: 'sitemap',
                  label: 'Sitemap and links',
                  value: null,
                  unit: null,
                  basis: 'unavailable',
                  source: 'Fetches every URL in the sitemap, so it runs only when asked.',
                  reason: data.sitemap.reason,
                  unlocks: data.sitemap.unlocks,
                })}
                <button type="button" class="studio-btn" data-health-check style="font-size:0.8rem;">Check now</button>`
          }

          <p class="studio-muted" style="font-size:0.76rem;margin-top:1.6rem;">
            Measured at ${escapeHtml(data.measuredAt)} for ${escapeHtml(data.origin)}.
          </p>`;

        target.querySelector<HTMLButtonElement>('[data-health-check]')?.addEventListener('click', async () => {
          const button = target.querySelector<HTMLButtonElement>('[data-health-check]');
          if (button) {
            button.disabled = true;
            button.textContent = 'Checking every URL…';
          }
          render(await load(true), true);
        });
      };

      // First paint asks for the cheap readings only; the crawl waits for a click.
      render(await load(false), false);
    };

    let active = tabs[0].id;

    const drawTabs = () => {
      const current = tabs.find((t) => t.id === active) ?? tabs[0];
      const host = panel.querySelector<HTMLElement>('[data-analytics-body]');
      if (!host) return;
      host.innerHTML = current.body;
      if (current.id === 'recommendations') void drawRecommendations(host);
      if (current.id === 'search') void drawSearchConsole(host);
      if (current.id === 'health') void drawHealth(host);
    };

    panel.innerHTML = `
      <h2>Web intelligence</h2>
      <div style="display:flex;gap:0.45rem;flex-wrap:wrap;margin-bottom:1rem;align-items:center;">
        ${rangeButtons}
        <span class="studio-muted" style="font-size:0.8rem;margin-left:0.35rem;">
          ${escapeHtml(data.period ? `last ${data.period.days} days` : 'last 30 days')}
        </span>
      </div>

      <div class="studio-analytics-tabs" role="tablist" aria-label="Analytics views">
        ${tabs
          .map(
            (tab) =>
              `<button type="button" role="tab" data-analytics-tab="${tab.id}" aria-pressed="${tab.id === active}">${escapeHtml(
                tab.label
              )}</button>`
          )
          .join('')}
      </div>

      <div data-analytics-body></div>

      <details class="studio-privacy-note"><summary>What is stored</summary><p> Country, region and city as Cloudflare resolves them, the page path, the referring site, a device family, a browser name,
        and the actions above. No IP address, no cookie, no user agent string and no cross-day identifier, which is why there is no "returning visitors" figure here:
        it cannot be measured honestly with this data. Visitors who send Global Privacy Control or Do Not Track are counted with no location at all.
        Public-site analytics exclude <code>/studio/</code>. Temporary testing activity is recorded separately and disclosed before joining.
      </p></details>
      <details class="studio-privacy-note"><summary>Search Console is separate</summary><p> Google's impressions and clicks are measured by Google, not by this site, and are reported on their own screen once
        the property is authorised. They will not match these totals and are not added to them.
      </p></details>
    `;

    drawTabs();
    for (const btn of panel.querySelectorAll<HTMLButtonElement>('[data-analytics-tab]')) {
      btn.addEventListener('click', () => {
        active = btn.dataset.analyticsTab ?? 'overview';
        for (const other of panel.querySelectorAll<HTMLButtonElement>('[data-analytics-tab]')) {
          other.setAttribute('aria-pressed', String(other === btn));
        }
        drawTabs();
      });
    }

    bindRange();
  };

  /**
   * Google's numbers, on their own screen.
   *
   * This is a separate tab rather than a card inside Overview for one reason: the
   * brief requires that Search Console data never be mistaken for the site's own
   * visits. Separate route, separate screen, its own dates, and a note that says
   * the two will not match. The connect flow lives here too, because it is the
   * only place that needs it.
   */
  const drawSearchConsole = async (host: HTMLElement) => {
    const target = host.querySelector<HTMLElement>('[data-search-console]');
    if (!target) return;

    interface ScRow {
      key: string;
      clicks: number;
      impressions: number;
      ctr: number;
      position: number;
    }
    interface ScPayload {
      ok: boolean;
      connected?: boolean;
      configured?: boolean;
      message?: string;
      missing?: string[];
      note?: string;
      site?: string;
      sites?: string[];
      days?: number;
      period?: { startDate: string; endDate: string; note?: string };
      totals?: { clicks: number; impressions: number; ctr: number; position: number };
      previous?: { clicks: number; impressions: number; ctr: number; position: number; period: { startDate: string; endDate: string } } | null;
      queries?: ScRow[];
      pages?: ScRow[];
      countries?: ScRow[];
      devices?: ScRow[];
      definitions?: Record<string, string>;
      sitemaps?: { state: string; items: Array<{ path: string; lastSubmitted: string | null; errors: number; warnings: number }>; note: string };
      diagnosis?: { problem: string; message: string; fixUrl: string | null };
      deadline?: { days: number; expired: boolean; message: string } | null;
    }

    // Search Console allows 7, 28 or 90 days. The range buttons offer 7/30/90/365,
    // so the nearest allowed window is used and the tab prints the dates Google
    // actually covered, rather than leaving 30 to look like 28.
    const scDays = days <= 7 ? 7 : days <= 30 ? 28 : 90;

    const load = async () => {
      const res = await request(`/api/studio/search-console?days=${scDays}`);
      return (await res.json().catch(() => null)) as ScPayload | null;
    };

    const rowTable = (rows: ScRow[] | undefined, label: string, empty: string) => {
      if (!rows || rows.length === 0) return `<p class="studio-muted">${escapeHtml(empty)}</p>`;
      return `<div class="studio-table-wrap" tabindex="0" role="region" aria-label="Scrollable report table"><table class="studio-table">
        <thead><tr><th>${escapeHtml(label)}</th><th>Clicks</th><th>Impressions</th><th>CTR</th><th>Position</th></tr></thead>
        <tbody>${rows
          .map(
            (row) =>
              `<tr><td>${escapeHtml(row.key)}</td><td>${row.clicks}</td><td>${row.impressions}</td><td>${row.ctr}%</td><td>${
                row.position || '—'
              }</td></tr>`
          )
          .join('')}</tbody></table></div>`;
    };

    const delta = (current: number | undefined, previous: number | undefined) => {
      if (current === undefined || previous === undefined) return '';
      if (previous === 0) return current > 0 ? 'no clicks in the period before' : '';
      const change = Math.round(((current - previous) / previous) * 1000) / 10;
      return `${change >= 0 ? 'up' : 'down'} ${Math.abs(change)}% on the period before`;
    };

    const render = (data: ScPayload | null) => {
      if (!data?.ok) {
        target.innerHTML = `<div class="studio-alert"><p class="studio-error" style="margin:0;">${escapeHtml(
          data?.message ?? 'Search Console could not be loaded.'
        )}</p></div>`;
        return;
      }

      // A connected Google account can still be unable to read the property. That
      // is a different problem from "not connected", and the fix is different, so
      // it gets its own block rather than a generic failure.
      // A connection with a deadline still works; the warning is shown with the data,
      // not instead of it, so the numbers are never withheld over a metadata issue.
      const deadlineNote = data.deadline
        ? `<div class="studio-alert" data-sc-deadline="${data.deadline.expired ? 'expired' : 'running'}">
             <p style="margin:0;font-size:0.86rem;">${escapeHtml(data.deadline.message)}</p>
             ${
               data.deadline.expired
                 ? ''
                 : '<p style="margin:0.4rem 0 0;font-size:0.82rem;"><a href="https://console.cloud.google.com/auth/audience?project=portfolio-516612" target="_blank" rel="noopener">Publish the app to remove it</a></p>'
             }
           </div>`
        : '';

      if (data.diagnosis && !data.totals) {
        target.innerHTML = `
          <div class="studio-alert" data-sc-diagnosis="${escapeHtml(data.diagnosis.problem)}">
            <p class="studio-error" style="margin:0;">${escapeHtml(data.diagnosis.message)}</p>
            ${
              data.diagnosis.fixUrl
                ? `<p style="margin:0.5rem 0 0;font-size:0.86rem;"><a href="${escapeHtml(
                    data.diagnosis.fixUrl
                  )}" target="_blank" rel="noopener">Open the setting that fixes this</a></p>`
                : ''
            }
          </div>
          <p class="studio-muted" style="font-size:0.82rem;">${escapeHtml(data.note ?? '')}</p>
          <p style="margin-top:1rem;">
            <a class="studio-btn secondary" href="/api/studio/google/connect?service=search-console" style="font-size:0.8rem;">Reconnect Google</a>
            <span class="studio-muted" style="font-size:0.8rem;margin-left:0.5rem;">Use this after changing the Google settings.</span>
          </p>`;
        return;
      }

      if (!data.configured || !data.connected) {
        if (data.deadline?.expired) {
          target.innerHTML = `
            ${deadlineNote}
            <p style="margin-top:1rem;">
              <a class="studio-btn" href="/api/studio/google/connect?service=search-console">Connect Search Console again</a>
            </p>
            <p class="studio-muted" style="font-size:0.82rem;">${escapeHtml(data.note ?? '')}</p>`;
          return;
        }
        target.innerHTML = `
          <p class="studio-muted" style="margin-top:0;">${escapeHtml(data.message ?? '')}</p>
          ${
            data.missing && data.missing.length > 0
              ? `<div class="studio-alert"><p style="margin:0;font-size:0.86rem;">Add these in Cloudflare Pages, then reload:
                  <code>${data.missing.map((name) => escapeHtml(name)).join('</code> <code>')}</code></p></div>`
              : ''
          }
          ${
            data.configured
              ? `<p class="studio-muted" style="font-size:0.85rem;">Connecting opens Google in a new page and asks for read-only access to search performance. The token is stored encrypted on the server; it is never sent to this page.</p>
                 <p class="studio-muted" style="font-size:0.82rem;">Before connecting, the Search Console API must be enabled on the Google Cloud project, and the OAuth consent screen must be published (a project in Testing expires refresh tokens after 7 days).</p>
                 <a class="studio-btn" href="/api/studio/google/connect?service=search-console">Connect Search Console</a>
                 <a class="studio-btn secondary" href="https://console.cloud.google.com/apis/library/searchconsole.googleapis.com" target="_blank" rel="noopener" style="margin-left:0.5rem;">Enable the API</a>`
              : ''
          }
          <p class="studio-muted" style="font-size:0.82rem;margin-top:1rem;">${escapeHtml(data.note ?? '')}</p>`;
        return;
      }

      const totals = data.totals ?? { clicks: 0, impressions: 0, ctr: 0, position: 0 };
      const previous = data.previous;
      const definitions = data.definitions ?? {};

      target.innerHTML = `
        ${deadlineNote}
        <p class="studio-muted" style="margin-top:0;font-size:0.85rem;">
          <strong>${escapeHtml(data.site ?? '')}</strong> · ${escapeHtml(data.period?.startDate ?? '')} to ${escapeHtml(
            data.period?.endDate ?? ''
          )} · measured by Google
        </p>
        <p class="studio-muted" style="font-size:0.82rem;">${escapeHtml(data.period?.note ?? '')}</p>
        <div class="studio-grid">
          ${['clicks', 'impressions', 'ctr', 'position']
            .map(
              (key) => `
            <div class="studio-card" title="${escapeHtml(definitions[key] ?? '')}">
              <div class="label">${escapeHtml(key === 'ctr' ? 'CTR' : key.charAt(0).toUpperCase() + key.slice(1))}</div>
              <div class="value">${
                key === 'ctr' ? `${totals.ctr}%` : key === 'position' ? totals.position || '—' : totals[key]
              }</div>
              ${
                previous && key !== 'position'
                  ? `<div class="studio-muted" style="font-size:0.72rem;">${escapeHtml(
                      delta(totals[key], previous[key as keyof typeof previous] as number)
                    )}</div>`
                  : previous && key === 'position'
                    ? `<div class="studio-muted" style="font-size:0.72rem;">was ${previous.position || '—'}</div>`
                    : ''
              }
            </div>`
            )
            .join('')}
        </div>
        <div class="studio-privacy-note">
          <strong>This is not your visit data.</strong> ${escapeHtml(data.note ?? '')}
        </div>
        <h2 style="font-size:1.1rem;margin-top:1.6rem;">Queries</h2>
        ${rowTable(data.queries, 'Query', 'Google reported no queries in this range. That can mean the site is not being shown, not that nobody searched.')}
        <h2 style="font-size:1.1rem;margin-top:1.6rem;">Pages</h2>
        ${rowTable(data.pages, 'Page', 'Google reported no pages in this range.')}
        <h2 style="font-size:1.1rem;margin-top:1.6rem;">Countries</h2>
        ${rowTable(data.countries, 'Country', 'No country data in this range.')}
        <h2 style="font-size:1.1rem;margin-top:1.6rem;">Devices</h2>
        ${rowTable(data.devices, 'Device', 'No device data in this range.')}
        <h2 style="font-size:1.1rem;margin-top:1.6rem;">Sitemaps</h2>
        <p class="studio-muted" style="margin-top:0;font-size:0.85rem;">${escapeHtml(data.sitemaps?.note ?? '')}</p>
        ${
          data.sitemaps && data.sitemaps.items.length > 0
            ? `<ul style="font-size:0.85rem;">${data.sitemaps.items
                .map(
                  (item) =>
                    `<li><code>${escapeHtml(item.path)}</code> · submitted ${escapeHtml(
                      item.lastSubmitted ? item.lastSubmitted.slice(0, 10) : 'unknown'
                    )} · ${item.errors} errors, ${item.warnings} warnings</li>`
                )
                .join('')}</ul>`
            : ''
        }
        <p style="margin-top:1.2rem;"><button type="button" class="studio-btn secondary" data-sc-disconnect style="font-size:0.8rem;">Disconnect Google</button>
        <span class="studio-muted" data-sc-status style="font-size:0.8rem;margin-left:0.5rem;"></span></p>`;

      target.querySelector<HTMLButtonElement>('[data-sc-disconnect]')?.addEventListener('click', async () => {
        const statusEl = target.querySelector<HTMLElement>('[data-sc-status]');
        if (statusEl) statusEl.textContent = 'Disconnecting…';
        const res = await request('/api/studio/google/connect', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ service: 'search-console' }),
        });
        const result = (await res.json().catch(() => null)) as { ok?: boolean; message?: string } | null;
        if (!res.ok || !result?.ok) {
          if (statusEl) statusEl.textContent = result?.message ?? 'Could not disconnect.';
          return;
        }
        render(await load());
      });
    };

    render(await load());
  };

  /**
   * The recommendation list, drawn where it can be acted on.
   *
   * Each row shows the decision that is possible next, and nothing is a one-click
   * irreversible action: a dismissal asks for its reason, an implementation asks
   * for the number it will be measured against.
   */
  const drawRecommendations = async (host: HTMLElement) => {
    const target = host.querySelector<HTMLElement>('[data-recommendations]');
    if (!target) return;

    interface Rec {
      id: string;
      title: string;
      evidence?: string;
      source?: string;
      impact?: string;
      confidence?: string;
      status: 'open' | 'planned' | 'implemented' | 'dismissed';
      reason?: string | null;
      createdAt: string;
      plan?: string | null;
      implementedAt?: string | null;
      baseline?: { metric: string; value: number } | null;
      outcome?: string | null;
    }

    const load = async (): Promise<{
      ok: boolean;
      items?: Rec[];
      summary?: Record<string, number>;
      problem?: string;
      message?: string;
    } | null> => {
      try {
        const res = await request('/api/studio/recommendations');
        return await res.json().catch(() => null);
      } catch {
        // The panel says what happened rather than leaving a rejection loose.
        return { ok: false, message: 'Recommendations could not be reached. Check the connection and reload.' };
      }
    };

    const post = async (body: Record<string, unknown>): Promise<{ ok: boolean; message?: string } | null> => {
      try {
        const res = await request('/api/studio/recommendations', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        return await res.json().catch(() => null);
      } catch {
        return { ok: false, message: 'That change could not be saved. Check the connection and try again.' };
      }
    };

    const render = (data: Awaited<ReturnType<typeof load>>) => {
      if (!data?.ok) {
        target.innerHTML = `<div class="studio-alert"><p class="studio-error" style="margin:0;">${escapeHtml(
          data?.message ?? 'Recommendations could not be loaded.'
        )}</p></div>`;
        return;
      }
      const items = data.items ?? [];
      if (items.length === 0) {
        target.innerHTML = `
          <p class="studio-muted">
            Nothing has been suggested yet. Run an analysis in the Assistant (Analysis mode, with this report in view) and its
            findings are saved here.
          </p>`;
        return;
      }

      const statusLabel: Record<Rec['status'], string> = {
        open: 'Needs a decision',
        planned: 'Planned',
        implemented: 'Implemented',
        dismissed: 'Dismissed',
      };

      target.innerHTML = `
        <p class="studio-muted" style="margin-top:0;font-size:0.85rem;">
          ${Object.entries(data.summary ?? {})
            .filter(([, count]) => count > 0)
            .map(([status, count]) => `${count} ${statusLabel[status as Rec['status']].toLowerCase()}`)
            .join(' · ') || 'Nothing yet'}
        </p>
        ${items
          .map(
            (item) => `
          <div class="studio-card" data-rec="${escapeHtml(item.id)}" style="margin-bottom:0.7rem;">
            <div style="display:flex;justify-content:space-between;gap:0.75rem;align-items:flex-start;flex-wrap:wrap;">
              <strong style="font-size:0.95rem;">${escapeHtml(item.title)}</strong>
              <span class="studio-badge ${item.status === 'implemented' ? 'ok' : ''}">${statusLabel[item.status]}</span>
            </div>
            ${
              item.evidence
                ? `<p class="studio-muted" style="margin:0.45rem 0 0;font-size:0.83rem;">${escapeHtml(item.evidence)}</p>`
                : ''
            }
            <p class="studio-muted" style="margin:0.35rem 0 0;font-size:0.76rem;">
              ${escapeHtml(item.source ?? 'assistant')} · impact ${escapeHtml(item.impact ?? 'medium')} · confidence
              ${escapeHtml(item.confidence ?? 'medium')} · added ${escapeHtml(item.createdAt.slice(0, 10))}
            </p>
            ${
              item.status === 'dismissed' && item.reason
                ? `<p class="studio-muted" style="margin:0.35rem 0 0;font-size:0.8rem;"><em>Dismissed:</em> ${escapeHtml(item.reason)}</p>`
                : ''
            }
            ${item.plan ? `<p class="studio-muted" style="margin:0.35rem 0 0;font-size:0.8rem;"><em>Plan:</em> ${escapeHtml(item.plan)}</p>` : ''}
            ${
              item.baseline
                ? `<p class="studio-muted" style="margin:0.35rem 0 0;font-size:0.8rem;"><em>Measured from:</em> ${escapeHtml(
                    item.baseline.metric
                  )} = ${item.baseline.value} at implementation</p>`
                : ''
            }
            ${
              item.outcome
                ? `<p class="studio-muted" style="margin:0.35rem 0 0;font-size:0.8rem;"><em>Result:</em> ${escapeHtml(item.outcome)}</p>`
                : ''
            }
            <div style="display:flex;gap:0.45rem;flex-wrap:wrap;margin-top:0.7rem;">
              ${
                item.status === 'open' || item.status === 'dismissed'
                  ? `<button type="button" class="studio-btn secondary" data-rec-plan="${escapeHtml(item.id)}" style="font-size:0.78rem;padding:0.3rem 0.6rem;">Plan it</button>`
                  : ''
              }
              ${
                item.status === 'planned'
                  ? `<button type="button" class="studio-btn secondary" data-rec-implement="${escapeHtml(item.id)}" style="font-size:0.78rem;padding:0.3rem 0.6rem;">Mark implemented</button>`
                  : ''
              }
              ${
                item.status === 'implemented'
                  ? `<button type="button" class="studio-btn secondary" data-rec-outcome="${escapeHtml(item.id)}" style="font-size:0.78rem;padding:0.3rem 0.6rem;">Record the result</button>`
                  : ''
              }
              ${
                item.status !== 'dismissed'
                  ? `<button type="button" class="studio-btn secondary" data-rec-dismiss="${escapeHtml(item.id)}" style="font-size:0.78rem;padding:0.3rem 0.6rem;">Dismiss</button>`
                  : `<button type="button" class="studio-btn secondary" data-rec-reopen="${escapeHtml(item.id)}" style="font-size:0.78rem;padding:0.3rem 0.6rem;">Reopen</button>`
              }
              <span class="studio-muted" data-rec-status="${escapeHtml(item.id)}" style="font-size:0.78rem;"></span>
            </div>
          </div>`
          )
          .join('')}`;

      const note = (id: string, message: string) => {
        const el = target.querySelector<HTMLElement>(`[data-rec-status="${id}"]`);
        if (el) el.textContent = message;
      };

      target.querySelectorAll<HTMLButtonElement>('[data-rec-plan]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const plan = window.prompt('What are the steps? This is kept with the recommendation.');
          if (!plan?.trim()) return;
          const result = await post({ operation: 'decide', id: btn.dataset.recPlan, action: 'plan', plan });
          if (!result?.ok) return note(btn.dataset.recPlan ?? '', result?.message ?? 'Could not save the plan.');
          void refresh();
        });
      });

      target.querySelectorAll<HTMLButtonElement>('[data-rec-dismiss]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          // The reason is required by the route as well, which is the point: a
          // dismissal with no reason cannot be reviewed later.
          const reason = window.prompt('Why are you dismissing this?');
          if (!reason?.trim()) return;
          const result = await post({ operation: 'decide', id: btn.dataset.recDismiss, action: 'dismiss', reason });
          if (!result?.ok) return note(btn.dataset.recDismiss ?? '', result?.message ?? 'Could not dismiss it.');
          void refresh();
        });
      });

      target.querySelectorAll<HTMLButtonElement>('[data-rec-reopen]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const result = await post({ operation: 'decide', id: btn.dataset.recReopen, action: 'reopen' });
          if (!result?.ok) return note(btn.dataset.recReopen ?? '', result?.message ?? 'Could not reopen it.');
          void refresh();
        });
      });

      target.querySelectorAll<HTMLButtonElement>('[data-rec-implement]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          // The number is Leo's to supply: this tab does not hold the report, and
          // guessing a baseline from another tab would be inventing the thing the
          // result will later be measured against.
          const metric = window.prompt(
            'Which number will this be measured on, and what is it now? Write it as name=value, for example github_click=14.',
            'views='
          );
          if (!metric?.trim()) return;
          const [name, raw] = metric.split('=');
          const value = Number(raw);
          if (!name?.trim() || !Number.isFinite(value)) {
            return note(btn.dataset.recImplement ?? '', 'Use the form name=value, for example views=412.');
          }
          const result = await post({
            operation: 'decide',
            id: btn.dataset.recImplement,
            action: 'implement',
            baseline: { metric: name.trim(), value, period: `last ${days} days` },
          });
          if (!result?.ok) return note(btn.dataset.recImplement ?? '', result?.message ?? 'Could not save it.');
          void refresh();
        });
      });

      target.querySelectorAll<HTMLButtonElement>('[data-rec-outcome]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const outcome = window.prompt('What happened, measured against the baseline? Put the numbers in.');
          if (!outcome?.trim()) return;
          const result = await post({ operation: 'decide', id: btn.dataset.recOutcome, action: 'record-outcome', outcome });
          if (!result?.ok) return note(btn.dataset.recOutcome ?? '', result?.message ?? 'Could not save the result.');
          void refresh();
        });
      });
    };

    const refresh = async () => render(await load());
    render(await load());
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
