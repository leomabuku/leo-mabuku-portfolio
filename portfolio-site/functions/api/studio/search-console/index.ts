import type { StudioEnv } from '../_lib/session';
import { jsonResponse, unauthorizedMessage, verifyAnySession } from '../_lib/session';
import {
  accessTokenFor,
  googleConnectionStatus,
  loadGoogleToken,
  missingGoogleSecrets,
} from '../_lib/google';

/**
 * GET /api/studio/search-console?days=28&site=sc-domain:leomabuku.me
 *
 * Google Search Console, reported as its own measurement system.
 *
 * The brief's hardest constraint about this data is that it must stay visibly
 * separate from the site's own visits, so the separation is structural rather
 * than editorial:
 *
 * - it has its own route, so nothing can fold these numbers into the
 *   `analytics` payload by accident;
 * - the response carries `source: 'search-console'` and a note naming the
 *   system, which the screen and the assistant both quote;
 * - the date range is Google's, not the site's: Search Console finalises data
 *   two to three days late, so the response says which dates are final.
 *
 * Nothing is invented when the connection is missing. A disconnected Studio gets
 * a 200 with `connected: false` and the exact next step, not an empty chart that
 * looks like zero traffic.
 */

const API = 'https://searchconsole.googleapis.com/webmasters/v3';

/**
 * Google's failures are not interchangeable, and the old message ("Google refused
 * the request") sent Leo looking at the wrong setting. These are the four that
 * happen in practice, each with the one thing that fixes it.
 */
export type GoogleProblem = 'api_disabled' | 'no_access' | 'consent_testing' | 'unavailable';

export interface Diagnosis {
  problem: GoogleProblem;
  message: string;
  /** Where the fix is, when there is a page for it. */
  fixUrl: string | null;
}

export function diagnoseGoogleFailure(status: number, body: string): Diagnosis {
  const text = body.toLowerCase();

  // A disabled Search Console API answers 403 with SERVICE_DISABLED and a link.
  if (text.includes('service_disabled') || text.includes('has not been used in project') || text.includes('access_not_configured')) {
    return {
      problem: 'api_disabled',
      message:
        'The Search Console API is not enabled on the Google Cloud project. Creating the OAuth client does not enable it.',
      fixUrl: 'https://console.cloud.google.com/apis/library/searchconsole.googleapis.com',
    };
  }

  if (status === 403) {
    return {
      problem: 'no_access',
      message:
        'The Google account that authorised this Studio cannot read that Search Console property. The property must be verified for that account, and the account must be added to it.',
      fixUrl: 'https://search.google.com/search-console',
    };
  }

  if (status === 401) {
    return {
      problem: 'consent_testing',
      message:
        'Google rejected the token. If the OAuth consent screen is still in Testing, refresh tokens expire after 7 days: publish the app, or add this account as a test user and reconnect.',
      fixUrl: 'https://console.cloud.google.com/auth/audience',
    };
  }

  return {
    problem: 'unavailable',
    message: `Search Console answered ${status}. ${body.slice(0, 200)}`,
    fixUrl: null,
  };
}

/** The property list, asked once, so "no sites" can be stated rather than guessed. */
async function listSites(token: string, fetchImpl: typeof fetch): Promise<{ ok: boolean; sites: string[]; diagnosis?: Diagnosis }> {
  try {
    const res = await fetchImpl(`${API}/sites`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      return { ok: false, sites: [], diagnosis: diagnoseGoogleFailure(res.status, text) };
    }
    const data = (await res.json()) as { siteEntry?: Array<{ siteUrl?: string }> };
    return { ok: true, sites: (data.siteEntry ?? []).map((entry) => entry.siteUrl ?? '').filter(Boolean) };
  } catch {
    return { ok: false, sites: [], diagnosis: diagnoseGoogleFailure(0, '') };
  }
}
const TIMEOUT_MS = 12_000;
const ALLOWED_DAYS = new Set([7, 28, 90]);

interface Row {
  [key: string]: unknown;
}

function isoDaysAgo(days: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

/**
 * Search Console's final data lags. Three days is the conservative end of the
 * documented two-to-three; using the conservative end means a number is never
 * presented while it is still moving.
 */
const LAG_DAYS = 3;

async function queryRange(
  token: string,
  site: string,
  body: Record<string, unknown>,
  fetchImpl: typeof fetch
): Promise<{ ok: true; rows: Row[] } | { ok: false; status: number; message: string; body: string }> {
  try {
    const res = await fetchImpl(`${API}/sites/${encodeURIComponent(site)}/searchAnalytics/query`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      return { ok: false, status: res.status, message: `Search Console answered ${res.status}. ${text.slice(0, 200)}`, body: text };
    }
    const data = (await res.json()) as { rows?: Row[] };
    return { ok: true, rows: data.rows ?? [] };
  } catch {
    return { ok: false, status: 0, message: 'Search Console could not be reached.', body: '' };
  }
}

/** Aggregates a metric across rows, so a total is a sum of what Google returned. */
function sum(rows: Row[], key: string): number {
  return rows.reduce((total, row) => total + Number(row[key] ?? 0), 0);
}

function average(rows: Row[], key: string): number {
  if (rows.length === 0) return 0;
  return Math.round((sum(rows, key) / rows.length) * 10) / 10;
}

/** What this route will and will not do, quoted by the screen. */
export const SOURCE_NOTE =
  'Search Console data is measured by Google for queries that show leomabuku.me in search results. It is not this site\'s own visit data: a click here is a search result click, and these numbers will not match Leo Studio\'s visitor counts.';

export async function onRequestGet(context: { request: Request; env: StudioEnv; fetchImpl?: typeof fetch }): Promise<Response> {
  const { request, env } = context;
  const fetchImpl = context.fetchImpl ?? fetch;

  const session = await verifyAnySession(request, env);
  if (!session) return jsonResponse({ ok: false, error: 'unauthorized', message: unauthorizedMessage(request, env) }, 401);

  const url = new URL(request.url);
  const requested = Number.parseInt(url.searchParams.get('days') ?? '28', 10);
  const days = ALLOWED_DAYS.has(requested) ? requested : 28;

  const status = await googleConnectionStatus(env, 'search-console');
  const missing = missingGoogleSecrets(env);

  if (missing.length > 0) {
    return jsonResponse({
      ok: true,
      connected: false,
      configured: false,
      source: 'search-console',
      note: SOURCE_NOTE,
      days,
      message: `Google is not configured on this deployment. Add ${missing.join(' and ')} in Cloudflare Pages, then connect.`,
      missing,
      sites: [],
    });
  }

  if (!status.connected) {
    return jsonResponse({
      ok: true,
      connected: false,
      configured: true,
      source: 'search-console',
      note: SOURCE_NOTE,
      days,
      message: 'Search Console is not connected yet. Connecting asks Google for read-only access to search performance.',
      missing: [],
      sites: [],
    });
  }

  // A connection Google has put a deadline on. Saying this at the top means Leo can
  // see the clock while it is still running, not only after it stops.
  const deadline =
    status.expiresInDays === null
      ? null
      : {
          days: status.expiresInDays,
          expired: status.expired,
          message: status.expired
            ? 'The Google connection has expired. Connect again to continue.'
            : `Google set this connection to expire in ${status.expiresInDays} day${
                status.expiresInDays === 1 ? '' : 's'
              }, because the OAuth app is in Testing. Publishing the app removes the deadline.`,
        };

  if (deadline?.expired) {
    return jsonResponse({
      ok: true,
      connected: false,
      configured: true,
      source: 'search-console',
      note: SOURCE_NOTE,
      days,
      deadline,
      message: deadline.message,
      missing: [],
      sites: [],
    });
  }

  const record = await loadGoogleToken(env, 'search-console');
  if (!record) {
    return jsonResponse({
      ok: true,
      connected: false,
      configured: true,
      source: 'search-console',
      note: SOURCE_NOTE,
      days,
      message: 'The stored Google connection could not be read, so it must be made again.',
      missing: [],
      sites: [],
    });
  }

  const access = await accessTokenFor({
    refreshToken: record.refreshToken,
    clientId: env.GOOGLE_OAUTH_CLIENT_ID!.trim(),
    clientSecret: env.GOOGLE_OAUTH_CLIENT_SECRET!.trim(),
    fetchImpl,
  });

  if (!access.ok) {
    return jsonResponse(
      {
        ok: true,
        connected: false,
        configured: true,
        source: 'search-console',
        note: SOURCE_NOTE,
        days,
        message: access.message,
        error: access.error,
        missing: [],
        sites: [],
      },
      200
    );
  }

  // The property. Google requires the exact string it knows: a domain property is
  // `sc-domain:example.com`, a URL-prefix property is the URL with its slash.
  const listed = await listSites(access.token, fetchImpl);
  const sites = listed.sites;

  // If Google will not even list sites, that is the answer: a query would fail in
  // the same way and produce a report that looks empty instead of unreadable.
  if (!listed.ok && !url.searchParams.get('site')) {
    return jsonResponse({
      ok: true,
      connected: true,
      configured: true,
      source: 'search-console',
      note: SOURCE_NOTE,
      days,
      sites: [],
      diagnosis: listed.diagnosis,
      message: listed.diagnosis?.message ?? 'Search Console could not be read.',
    });
  }

  // Connected, but leomabuku.me is not in the list Google returns. An empty list
  // and a list of other people's properties are the same problem for this account:
  // the property is not verified for it. Saying so beats an empty table that reads
  // as "no traffic".
  const readableForUs = sites.some((site) => site.includes('leomabuku.me'));
  if (listed.ok && !readableForUs) {
    return jsonResponse({
      ok: true,
      connected: true,
      configured: true,
      source: 'search-console',
      note: SOURCE_NOTE,
      days,
      sites,
      diagnosis: {
        problem: 'no_access',
        message:
          sites.length === 0
            ? 'Google returned no Search Console properties for the authorised account. Verify leomabuku.me in Search Console with that same Google account, then reload.'
            : `The authorised Google account can see ${sites.length} Search Console propert${
                sites.length === 1 ? 'y' : 'ies'
              }, but none for leomabuku.me. Verify leomabuku.me for that account, or connect the account that owns it.`,
        fixUrl: 'https://search.google.com/search-console',
      },
      message: 'leomabuku.me is not among the properties this account can read.',
    });
  }

  const explicit = url.searchParams.get('site');
  const preferred = explicit ?? sites.find((site) => site.includes('leomabuku.me')) ?? sites[0];

  // Search Console data is final up to about three days ago, so the window ends
  // there. Presenting today's number would show a figure that is still moving.
  const endDate = isoDaysAgo(LAG_DAYS);
  const startDate = isoDaysAgo(LAG_DAYS + days - 1);
  const previousEnd = isoDaysAgo(LAG_DAYS + days);
  const previousStart = isoDaysAgo(LAG_DAYS + days * 2 - 1);

  const base = { startDate, endDate, dataState: 'final' } as const;

  const [totals, previous, queries, pages, countries, devices] = await Promise.all([
    queryRange(access.token, preferred, { ...base, dimensions: [] }, fetchImpl),
    queryRange(access.token, preferred, { startDate: previousStart, endDate: previousEnd, dataState: 'final', dimensions: [] }, fetchImpl),
    queryRange(access.token, preferred, { ...base, dimensions: ['query'], rowLimit: 25 }, fetchImpl),
    queryRange(access.token, preferred, { ...base, dimensions: ['page'], rowLimit: 25 }, fetchImpl),
    queryRange(access.token, preferred, { ...base, dimensions: ['country'], rowLimit: 10 }, fetchImpl),
    queryRange(access.token, preferred, { ...base, dimensions: ['device'], rowLimit: 5 }, fetchImpl),
  ]);

  // Sitemaps are read from their own endpoint: presence, last submission and any
  // errors Google reported. This is a fact about the property, not a guess about
  // indexing, and it says so.
  let sitemaps: { state: string; items: Array<{ path: string; lastSubmitted: string | null; errors: number; warnings: number }>; note: string } = {
    state: 'unavailable',
    items: [],
    note: 'Google did not return the sitemap list.',
  };
  try {
    const res = await fetchImpl(`${API}/sites/${encodeURIComponent(preferred)}/sitemaps`, {
      headers: { Authorization: `Bearer ${access.token}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.ok) {
      const data = (await res.json()) as { sitemap?: Array<Record<string, unknown>> };
      const items = (data.sitemap ?? []).map((entry) => ({
        path: String(entry.path ?? ''),
        lastSubmitted: typeof entry.lastSubmitted === 'string' ? entry.lastSubmitted : null,
        errors: Number(entry.errors ?? 0),
        warnings: Number(entry.warnings ?? 0),
      }));
      sitemaps = {
        state: items.length > 0 ? 'read' : 'none',
        items,
        note:
          items.length > 0
            ? 'What Google knows about the submitted sitemaps. Errors and warnings are Google\'s counts, not a crawl diagnosis.'
            : 'Google has no sitemap on record for this property.',
      };
    }
  } catch {
    // Left as unavailable, and reported as such.
  }

  if (!totals.ok) {
    return jsonResponse({
      ok: true,
      connected: true,
      configured: true,
      source: 'search-console',
      note: SOURCE_NOTE,
      days,
      deadline,
      site: preferred,
      sites,
      period: { startDate, endDate },
      message: totals.message,
      error: 'query_failed',
      diagnosis: diagnoseGoogleFailure(totals.status, totals.body),
    });
  }

  const label = (rows: Row[], index = 0) =>
    rows.map((row) => {
      const keys = (row.keys as string[] | undefined) ?? [];
      return {
        key: keys[index] ?? '',
        clicks: Number(row.clicks ?? 0),
        impressions: Number(row.impressions ?? 0),
        ctr: Math.round(Number(row.ctr ?? 0) * 1000) / 10,
        position: Math.round(Number(row.position ?? 0) * 10) / 10,
      };
    });

  return jsonResponse({
    ok: true,
    connected: true,
    configured: true,
    source: 'search-console',
    note: SOURCE_NOTE,
    days,
    site: preferred,
    sites,
    // The range is Google's, and it ends before today because Google's data is
    // still settling. Said here so no screen has to guess.
    period: {
      startDate,
      endDate,
      finalThrough: endDate,
      lagDays: LAG_DAYS,
      note: `Search Console finalises data about ${LAG_DAYS} days late, so this range ends on ${endDate}.`,
    },
    totals: {
      clicks: sum(totals.rows, 'clicks'),
      impressions: sum(totals.rows, 'impressions'),
      ctr: Math.round(sum(totals.rows, 'ctr') * 1000) / 10,
      position: average(totals.rows, 'position'),
    },
    previous: previous.ok
      ? {
          clicks: sum(previous.rows, 'clicks'),
          impressions: sum(previous.rows, 'impressions'),
          ctr: Math.round(sum(previous.rows, 'ctr') * 1000) / 10,
          position: average(previous.rows, 'position'),
          period: { startDate: previousStart, endDate: previousEnd },
        }
      : null,
    queries: queries.ok ? label(queries.rows) : [],
    pages: pages.ok ? label(pages.rows) : [],
    countries: countries.ok ? label(countries.rows) : [],
    devices: devices.ok ? label(devices.rows) : [],
    definitions: {
      clicks: 'Clicks on a leomabuku.me result in Google Search. Not visits to the site.',
      impressions: 'Times a leomabuku.me result was shown in Google Search, whether or not it was clicked.',
      ctr: 'Clicks divided by impressions, as Google reports it.',
      position: 'Average position in search results. Lower is better; 1 is the top result.',
    },
    sitemaps,
  });
}
