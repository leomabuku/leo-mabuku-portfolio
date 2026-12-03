// @vitest-environment jsdom
/**
 * The Analytics screen, rendered in a real DOM.
 *
 * The handler tests prove the numbers are right. These prove the screen says
 * what the numbers mean, which is a different failure: a correct report worded
 * as if it were something else is still a wrong report. In particular:
 *
 * - a comparison against an empty period must not read as a rise;
 * - "unknown" must never be displayed as "direct";
 * - a metric that has never been recorded must show as zero, not as missing.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderAnalytics } from '../src/scripts/studio-analytics';

/** A report shaped like the real one, with every section populated. */
const report = (overrides: Record<string, unknown> = {}) => ({
  ok: true,
  dbConnected: true,
  days: 30,
  period: {
    days: 30,
    current: { from: '30 days ago', to: 'now' },
    previous: { from: '60 days ago', to: '30 days ago' },
  },
  totals: { views: 412, dailyUniqueVisitors: 97, unreadMessages: 3 },
  comparison: {
    views: { previous: 300, current: 412, changePercent: 37.3 },
    visitors: { previous: 80, current: 97, changePercent: 21.3 },
  },
  events: {
    page_view: 380,
    project_view: 22,
    article_view: 10,
    github_click: 14,
    demo_click: 3,
    cv_download: 2,
    contact_submit: 1,
    external_link_click: 9,
  },
  actions: [
    { target: 'tongalang', github_click: 9, demo_click: 2 },
    { target: 'lnkd.in', external_link_click: 4 },
  ],
  projects: [
    { slug: 'tongalang', views: 22, visitors: 18, githubClicks: 9, demoClicks: 2, externalClicks: 1 },
    { slug: 'smartwater-zambia', views: 8, visitors: 7, githubClicks: 2, demoClicks: 0, externalClicks: 0 },
  ],
  articles: [
    { slug: 'from-an-idea-to-tongalang', views: 10, visitors: 8, githubClicks: 1, externalClicks: 0 },
  ],
  acquisition: [
    { source: 'search', views: 120 },
    { source: 'social', views: 60 },
    { source: 'referral', views: 20 },
    { source: 'unknown', views: 212 },
  ],
  definitions: {
    views: 'Page loads recorded by Leo Studio. Not a measure of reading.',
    visits: 'unused',
  },
  trend: [
    { day: '2026-11-01', views: 10, visitors: 8 },
    { day: '2026-11-02', views: 14, visitors: 11 },
  ],
  countries: [{ country: 'ZM', views: 200, visitors: 60 }],
  cities: [{ city: 'Kitwe', region: 'Copperbelt', country: 'ZM', views: 120 }],
  pages: [{ path: '/work/tongalang/', views: 22, visitors: 18 }],
  referrers: [{ host: 'lnkd.in', views: 12 }],
  devices: [{ device: 'mobile', views: 300 }],
  browsers: [{ browser: 'Chrome', views: 280 }],
  ...overrides,
});

let panel: HTMLElement;
const calls: string[] = [];

let posted: Array<Record<string, unknown>> = [];

function stub(reportBody: unknown, recommendations: unknown = null) {
  calls.length = 0;
  posted = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push(url);
      if (url.includes('/api/studio/recommendations')) {
        if (init?.method === 'POST') {
          posted.push(JSON.parse(String(init.body)) as Record<string, unknown>);
          return new Response(JSON.stringify({ ok: true, items: [], summary: {} }));
        }
        return new Response(JSON.stringify(recommendations ?? { ok: true, items: [], summary: {} }));
      }
      return new Response(JSON.stringify(reportBody));
    })
  );
}

/** Opens one of the screen's tabs. */
function tab(id: string) {
  panel.querySelector<HTMLButtonElement>(`[data-analytics-tab="${id}"]`)?.click();
}

const text = () => panel.textContent ?? '';

beforeEach(() => {
  panel = document.createElement('section');
  document.body.replaceChildren(panel);
});

afterEach(() => vi.unstubAllGlobals());

describe('the analytics screen', () => {
  it('leads with the comparison, in words, against the previous period', async () => {
    stub(report());
    await renderAnalytics(panel);
    expect(text()).toContain('Web intelligence');
    expect(text()).toContain('up 37.3% on the period before');
  });

  it('says a comparison against nothing is not a trend', async () => {
    stub(
      report({
        comparison: {
          views: { previous: 0, current: 4, changePercent: null },
          visitors: { previous: 0, current: 3, changePercent: null },
        },
      })
    );
    await renderAnalytics(panel);
    // Never "up 100%" from zero: that is arithmetic, not a finding.
    expect(text()).not.toContain('100%');
    expect(text()).toContain('up from none in the period before');
  });

  it('warns when the whole comparison is too small to call a trend', async () => {
    stub(
      report({
        comparison: {
          views: { previous: 4, current: 2, changePercent: -50 },
          visitors: { previous: 3, current: 2, changePercent: -33.3 },
        },
      })
    );
    await renderAnalytics(panel);
    expect(text()).toContain('down 50%');
    expect(text()).toContain('too few visits to call a trend');
  });

  it('never presents unknown referrers as direct traffic', async () => {
    stub(report());
    await renderAnalytics(panel);
    tab('sources');
    expect(text()).toContain('Unknown referrer');
    expect(text()).toContain('not as direct');
    expect(text()).not.toMatch(/\bdirect visits?\b/i);
  });

  it('names the platforms rather than only "social"', async () => {
    stub(report());
    await renderAnalytics(panel);
    tab('sources');
    expect(text()).toContain('Social platforms');
    expect(text()).toContain('Search engines');
  });

  it('shows per-project views with the clicks that followed them', async () => {
    stub(report());
    await renderAnalytics(panel);
    tab('content');
    expect(text()).toContain('tongalang');
    expect(text()).toContain('9 GitHub');
    expect(text()).toContain('2 demo');
  });

  it('shows deliberate actions as their own numbers, not folded into views', async () => {
    stub(report());
    await renderAnalytics(panel);
    tab('actions');
    expect(text()).toContain('GitHub clicks');
    expect(text()).toContain('CV downloads');
    expect(text()).toContain('Contacts sent');
    // And the count itself, not just the label.
    expect(text()).toContain('14');
  });

  it('puts a definition beside a number whose wording is not obvious', async () => {
    stub(report());
    await renderAnalytics(panel);
    expect(text()).toContain('Not a measure of reading');
  });

  it('says the two measurement systems are separate', async () => {
    stub(report());
    await renderAnalytics(panel);
    expect(text()).toContain('Search Console is separate');
    expect(text()).toContain('will not match these totals');
  });

  it('says plainly that returning visitors cannot be measured', async () => {
    stub(report());
    await renderAnalytics(panel);
    expect(text()).toContain('returning visitors');
    expect(text()).toContain('cannot be measured honestly');
  });

  it('still renders a zero for actions that have never happened', async () => {
    stub(report({ events: {}, projects: [], articles: [], actions: [], acquisition: [] }));
    await renderAnalytics(panel);
    tab('actions');
    expect(text()).toContain('CV downloads');
    expect(text()).toContain('0');
    tab('content');
    expect(text()).toContain('No project page has been viewed');
  });

  it('keeps the schema button when the visit table is missing', async () => {
    stub({ ok: false, dbConnected: true, message: 'The visit_events table is missing.' });
    await renderAnalytics(panel);
    expect(panel.querySelector('[data-schema-apply]')).not.toBeNull();
    expect(text()).toContain('missing');
  });

  it('asks the server for the range the button names', async () => {
    stub(report());
    await renderAnalytics(panel);
    expect(calls.some((url) => url.includes('days=30'))).toBe(true);
    const ninety = panel.querySelector<HTMLButtonElement>('[data-range="90"]');
    ninety?.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls.some((url) => url.includes('days=90'))).toBe(true);
  });
});

/** The fifth tab: decisions, not another report. */
describe('the recommendations tab', () => {
  const item = (overrides: Record<string, unknown> = {}) => ({
    id: 'rec-1',
    title: 'Add a title tag to the notes index',
    evidence: 'GSC: 412 impressions, 0 clicks, 1 Nov to 2 Dec.',
    source: 'analysis',
    impact: 'high',
    confidence: 'medium',
    status: 'open',
    createdAt: '2026-12-01T09:00:00.000Z',
    ...overrides,
  });

  const open = async (recommendations: unknown) => {
    stub(report(), recommendations);
    await renderAnalytics(panel);
    tab('recommendations');
    await vi.waitFor(() => {
      if ((panel.textContent ?? '').includes('Loading recommendations')) throw new Error('still loading');
    });
  };

  it('says nothing has been suggested rather than showing an empty box', async () => {
    await open({ ok: true, items: [], summary: {} });
    expect(text()).toContain('Nothing has been suggested yet');
    expect(text()).toContain('Analysis mode');
  });

  it('shows the decision each row needs, not just the idea', async () => {
    await open({ ok: true, items: [item()], summary: { open: 1 } });
    expect(text()).toContain('Needs a decision');
    expect(text()).toContain('412 impressions');
    expect(panel.querySelector('[data-rec-plan]')).not.toBeNull();
    expect(panel.querySelector('[data-rec-dismiss]')).not.toBeNull();
  });

  it('keeps the reason a recommendation was dismissed', async () => {
    await open({
      ok: true,
      items: [item({ status: 'dismissed', reason: 'The layout already sets a title tag.' })],
      summary: { dismissed: 1 },
    });
    expect(text()).toContain('already sets a title tag');
    expect(panel.querySelector('[data-rec-reopen]')).not.toBeNull();
  });

  it('shows the baseline an implemented change will be measured against', async () => {
    await open({
      ok: true,
      items: [item({ status: 'implemented', baseline: { metric: 'github_click', value: 14 } })],
      summary: { implemented: 1 },
    });
    expect(text()).toContain('Measured from');
    expect(text()).toContain('github_click = 14');
    expect(panel.querySelector('[data-rec-outcome]')).not.toBeNull();
  });

  it('asks for the number at implementation, so a result can be measured later', async () => {
    await open({ ok: true, items: [item({ status: 'planned' })], summary: { planned: 1 } });
    vi.stubGlobal('prompt', vi.fn(() => 'views=412'));
    const btn = panel.querySelector<HTMLButtonElement>('[data-rec-implement]')!;
    btn.click();
    await vi.waitFor(() => {
      if (posted.length === 0) throw new Error('not posted yet');
    });
    const body = posted[0];
    expect(body.action).toBe('implement');
    expect(body.baseline).toMatchObject({ metric: 'views', value: 412, period: 'last 30 days' });
  });

  it('will not dismiss without a reason, because the prompt is cancelled', async () => {
    await open({ ok: true, items: [item()], summary: { open: 1 } });
    const before = calls.length;
    vi.stubGlobal('prompt', vi.fn(() => null));
    panel.querySelector<HTMLButtonElement>('[data-rec-dismiss]')!.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls.length).toBe(before);
  });
});

/** Search Console has its own tab, and its own warning. */
describe('the search console tab', () => {
  const stubSearch = (payload: unknown) => {
    stub(report());
    const original = globalThis.fetch;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).includes('/api/studio/search-console')) return new Response(JSON.stringify(payload));
        return original(input as RequestInfo, init);
      })
    );
  };

  it('says Google is not connected, and offers the connect step, rather than showing zeros', async () => {
    stubSearch({ ok: true, connected: false, configured: true, source: 'search-console', message: 'Search Console is not connected yet.', note: 'x' });
    await renderAnalytics(panel);
    tab('search');
    await vi.waitFor(() => {
      if ((panel.textContent ?? '').includes('Loading Search Console')) throw new Error('still loading');
    });
    expect(text()).toContain('not connected');
    expect(panel.querySelector('a[href="/api/studio/google/connect?service=search-console"]')).not.toBeNull();
  });

  it('names the missing secrets when Google is not configured', async () => {
    stubSearch({
      ok: true,
      connected: false,
      configured: false,
      missing: ['GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET'],
      message: 'Google is not configured on this deployment.',
      note: 'x',
    });
    await renderAnalytics(panel);
    tab('search');
    await vi.waitFor(() => {
      if ((panel.textContent ?? '').includes('Loading Search Console')) throw new Error('still loading');
    });
    expect(text()).toContain('GOOGLE_OAUTH_CLIENT_ID');
    expect(panel.querySelector('a[href*="google/connect"]')).toBeNull();
  });

  it('shows Google numbers with their own dates and says they are not visit data', async () => {
    stubSearch({
      ok: true,
      connected: true,
      configured: true,
      source: 'search-console',
      site: 'sc-domain:leomabuku.me',
      days: 28,
      note: "Search Console data is measured by Google. It is not this site's own visit data.",
      period: { startDate: '2026-11-01', endDate: '2026-11-29', note: 'Search Console finalises data about 3 days late.' },
      totals: { clicks: 12, impressions: 400, ctr: 3, position: 11.2 },
      previous: { clicks: 6, impressions: 200, ctr: 3, position: 12, period: { startDate: '2026-10-04', endDate: '2026-10-31' } },
      queries: [{ key: 'tongalang', clicks: 5, impressions: 100, ctr: 5, position: 8 }],
      pages: [],
      countries: [],
      devices: [],
      definitions: { clicks: 'Clicks on a leomabuku.me result in Google Search. Not visits to the site.' },
      sitemaps: { state: 'read', items: [{ path: 'https://leomabuku.me/sitemap.xml', lastSubmitted: '2026-11-20T00:00:00Z', errors: 0, warnings: 1 }], note: 'What Google knows about the submitted sitemaps.' },
    });
    await renderAnalytics(panel);
    tab('search');
    await vi.waitFor(() => {
      if ((panel.textContent ?? '').includes('Loading Search Console')) throw new Error('still loading');
    });
    expect(text()).toContain('sc-domain:leomabuku.me');
    expect(text()).toContain('2026-11-01');
    expect(text()).toContain('measured by Google');
    expect(text()).toContain('not your visit data');
    expect(text()).toContain('up 100% on the period before');
    expect(text()).toContain('tongalang');
    expect(text()).toContain('sitemap.xml');
  });

  it('never folds Google numbers into the site totals on Overview', async () => {
    stubSearch({
      ok: true,
      connected: true,
      configured: true,
      site: 'sc-domain:leomabuku.me',
      note: 'measured by Google',
      period: { startDate: '2026-11-01', endDate: '2026-11-29' },
      totals: { clicks: 9999, impressions: 9999, ctr: 1, position: 5 },
      queries: [],
      pages: [],
      countries: [],
      devices: [],
    });
    await renderAnalytics(panel);
    tab('search');
    await vi.waitFor(() => {
      if ((panel.textContent ?? '').includes('Loading Search Console')) throw new Error('still loading');
    });
    tab('overview');
    // 412 is the report's own views; the 9999 clicks must not appear here.
    expect(text()).toContain('412');
    expect(text()).not.toContain('9999');
  });
});

describe('when Google is connected but cannot read the property', () => {
  const stubDiagnosis = (diagnosis: unknown, extra: Record<string, unknown> = {}) => {
    stub(report());
    const original = globalThis.fetch;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).includes('/api/studio/search-console')) {
          return new Response(
            JSON.stringify({
              ok: true,
              connected: true,
              configured: true,
              source: 'search-console',
              note: "Search Console data is measured by Google. It is not this site's own visit data.",
              diagnosis,
              ...extra,
            })
          );
        }
        return original(input as RequestInfo, init);
      })
    );
  };

  const openTab = async () => {
    await renderAnalytics(panel);
    tab('search');
    await vi.waitFor(() => {
      if ((panel.textContent ?? '').includes('Loading Search Console')) throw new Error('still loading');
    });
  };

  it('shows the disabled API with a link to the library page', async () => {
    stubDiagnosis({
      problem: 'api_disabled',
      message: 'The Search Console API is not enabled on the Google Cloud project. Creating the OAuth client does not enable it.',
      fixUrl: 'https://console.cloud.google.com/apis/library/searchconsole.googleapis.com',
    });
    await openTab();
    expect(panel.querySelector('[data-sc-diagnosis="api_disabled"]')).not.toBeNull();
    expect(text()).toContain('Creating the OAuth client does not enable it');
    expect(panel.querySelector('a[href*="searchconsole.googleapis.com"]')).not.toBeNull();
    // And it offers the reconnect, because that is the next step after the fix.
    expect(panel.querySelector('a[href*="google/connect"]')).not.toBeNull();
    expect(text()).not.toContain('0 impressions');
  });

  it('shows a verification problem as a verification problem', async () => {
    stubDiagnosis({
      problem: 'no_access',
      message: 'Google returned no Search Console properties for the authorised account. Verify leomabuku.me in Search Console with that same Google account, then reload.',
      fixUrl: 'https://search.google.com/search-console',
    });
    await openTab();
    expect(text()).toContain('Verify leomabuku.me');
    expect(panel.querySelector('a[href*="search.google.com/search-console"]')).not.toBeNull();
  });
});

describe('the health tab', () => {
  const health = (overrides: Record<string, unknown> = {}) => ({
    ok: true,
    measuredAt: '2026-12-03T15:00:00.000Z',
    origin: 'https://leomabuku.me',
    serverTiming: [
      { id: 'p50', label: 'Typical response (p50)', value: 84, unit: 'ms', basis: 'scheduled', source: 'Recorded by this Worker on 120 requests.' },
      { id: 'p95', label: 'Slow tail (p95)', value: 920, unit: 'ms', basis: 'scheduled', source: 'Estimated from the same histogram.' },
      { id: 'mean', label: 'Average', value: 210, unit: 'ms', basis: 'scheduled', source: 'Recorded by this Worker.' },
    ],
    latency: { samples: 120, daysRecorded: 3 },
    vitals: {
      basis: 'unavailable',
      reason: 'Chrome has not collected enough visits to this origin to publish field data.',
      unlocks: 'Nothing to fix. The reading appears on its own once traffic is high enough.',
      readings: [
        { id: 'lcp', label: 'Largest Contentful Paint', value: null, unit: 'ms', basis: 'unavailable', source: '' },
        { id: 'inp', label: 'Interaction to Next Paint', value: null, unit: 'ms', basis: 'unavailable', source: '' },
        { id: 'cls', label: 'Cumulative Layout Shift', value: null, unit: 'score', basis: 'unavailable', source: '' },
      ],
    },
    uptime: {
      id: 'uptime',
      label: 'Uptime',
      value: null,
      unit: '%',
      basis: 'unavailable',
      source: 'Nothing observes the site when nobody is visiting.',
      reason: 'This Worker only runs when a request arrives, so it cannot see downtime.',
      unlocks: 'A scheduled check from outside the site. Planned with Goal 6, not faked here.',
    },
    sitemap: {
      basis: 'unavailable',
      reason: 'The sitemap and link check fetches every URL in the sitemap, so it runs only when asked.',
      unlocks: 'Press "Check now" on this screen.',
    },
    ...overrides,
  });

  const stubHealth = (body: unknown) => {
    // Every endpoint the screen calls needs an answer, not just health: the other
    // tabs and the recommendations panel would otherwise receive null.
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/studio/health')) return new Response(JSON.stringify(body));
        if (url.includes('/api/studio/recommendations')) return new Response(JSON.stringify({ ok: true, items: [], summary: {} }));
        return new Response(JSON.stringify(report()));
      })
    );
  };

  const openHealth = async () => {
    await renderAnalytics(panel);
    tab('health');
    await vi.waitFor(() => {
      if ((panel.textContent ?? '').includes('Loading health')) throw new Error('still loading');
    });
  };

  it('shows measured response times with their basis, not as bare numbers', async () => {
    stubHealth(health());
    await openHealth();
    expect(text()).toContain('84 ms');
    expect(text()).toContain('scheduled');
    expect(text()).toContain('120 requests');
  });

  it('shows a dash and the reason for a figure nothing measured', async () => {
    stubHealth(health());
    await openHealth();
    // Uptime must never read as 100%, or as 0%: it is simply not known.
    expect(text()).toContain('not measured');
    expect(text()).toContain('cannot see downtime');
    expect(text()).not.toContain('100%');
  });

  it('says why field data is missing instead of showing a placeholder score', async () => {
    stubHealth(health());
    await openHealth();
    expect(text()).toContain('enough visits');
    expect(text()).toContain('Nothing to fix');
  });

  it('runs the crawl only when the button is pressed, and reports the result', async () => {
    let asked = 0;
    stub(report());
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/studio/health')) {
          asked += 1;
          if (url.includes('deep=1')) {
            return new Response(
              JSON.stringify(
                health({
                  sitemap: {
                    basis: 'scheduled',
                    checkedAt: '2026-12-03T15:02:00.000Z',
                    brokenCount: 1,
                    sitemap: { url: 'https://leomabuku.me/sitemap-index.xml', ok: true },
                    urls: [
                      { url: 'https://leomabuku.me/', status: 200, ok: true },
                      { url: 'https://leomabuku.me/old/', status: 404, ok: false, problem: 'answered 404' },
                    ],
                  },
                })
              )
            );
          }
          return new Response(JSON.stringify(health()));
        }
        return new Response(JSON.stringify(report()));
      })
    );

    await openHealth();
    expect(asked).toBe(1);
    expect(text()).toContain('Check now');

    panel.querySelector<HTMLButtonElement>('[data-health-check]')?.click();
    await vi.waitFor(() => {
      if (!(panel.textContent ?? '').includes('broken')) throw new Error('crawl not rendered');
    });
    expect(asked).toBe(2);
    // The broken URL is named, not merely counted.
    expect(text()).toContain('https://leomabuku.me/old/');
    expect(text()).toContain('answered 404');
  });
});
