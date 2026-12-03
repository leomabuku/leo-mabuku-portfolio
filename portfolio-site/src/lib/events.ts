/**
 * The event model: what Leo Studio measures, and what each thing means.
 *
 * This file is the single definition. The tracker writes these values, the
 * analytics API groups by them, and the assistant is told to use the same words.
 * When those three drift apart, a report says "0 CV downloads" for a site that
 * has had several, so the definitions live here rather than in three places.
 *
 * Two rules that shape everything below:
 *
 * 1. **A view is not an engagement.** A `page_view` says a page was loaded. It
 *    does not say the page was read, that the reader was interested, or that they
 *    did anything. Nothing here infers interest from time on page, because
 *    nothing collects time on page.
 *
 * 2. **Only record what can be counted honestly.** There is no cookie and the
 *    visitor hash rotates daily, so "returning visitor" and "sessions" are not
 *    measurable. They are absent rather than estimated.
 */

/**
 * Every event the site records.
 *
 * `page_view`, `project_view` and `article_view` are page loads, and the server
 * derives which is which from the path — the client cannot claim a page load is a
 * project view. The rest are deliberate actions and have to be sent explicitly.
 */
export const EVENT_TYPES = [
  'page_view',
  'project_view',
  'article_view',
  'github_click',
  'demo_click',
  'cv_download',
  'contact_submit',
  'external_link_click',
] as const;

export type EventType = (typeof EVENT_TYPES)[number];

/** Where the reader came from, as far as the data can honestly say. */
export const ACQUISITION_SOURCES = [
  'search',
  'social',
  'referral',
  'direct',
  'campaign',
  /** Arrived from another page on this site. */
  'internal',
  /** The browser sent no referrer and nothing else applies. Not the same as direct. */
  'unknown',
] as const;

export type AcquisitionSource = (typeof ACQUISITION_SOURCES)[number];

export function isEventType(value: unknown): value is EventType {
  return typeof value === 'string' && (EVENT_TYPES as readonly string[]).includes(value);
}

/** Events that are page loads rather than actions. */
export function isPageView(event: EventType): boolean {
  return event === 'page_view' || event === 'project_view' || event === 'article_view';
}

/**
 * The page-load event for a path.
 *
 * Derived here, once, so the tracker, a backfill and any test all agree. Article
 * and project pages are recognised from the routes that render them:
 * `/work/<slug>/` and `/notes/<slug>/`.
 */
export function pageEventFor(path: string): { event: EventType; target: string | null } {
  const clean = path.split('?')[0].split('#')[0];
  const project = /^\/work\/([a-z0-9]+(?:-[a-z0-9]+)*)\/$/.exec(clean);
  if (project) return { event: 'project_view', target: project[1] };
  const article = /^\/notes\/([a-z0-9]+(?:-[a-z0-9]+)*)\/$/.exec(clean);
  if (article) return { event: 'article_view', target: article[1] };
  return { event: 'page_view', target: null };
}

/**
 * Hosts that count as a search engine.
 *
 * Matched on the hostname's registrable part, so `www.google.co.uk` and
 * `google.com` both count. Deliberately a fixed list: a site not on it is a
 * referral, which is accurate, rather than being guessed into "search".
 */
const SEARCH_HOSTS = [
  'google',
  'bing',
  'duckduckgo',
  'yahoo',
  'yandex',
  'baidu',
  'ecosia',
  'brave',
  'startpage',
  'qwant',
  'ask',
];

/**
 * Hosts that count as a social platform.
 *
 * Named rather than pattern-matched beyond the platform's own domain, because
 * the point of the report is to answer "did LinkedIn or GitHub send anyone",
 * and a loose match would fold unrelated sites into it.
 */
const SOCIAL_HOSTS: Array<{ host: string; label: string }> = [
  { host: 'linkedin.com', label: 'LinkedIn' },
  { host: 'lnkd.in', label: 'LinkedIn' },
  { host: 'github.com', label: 'GitHub' },
  { host: 'x.com', label: 'X' },
  { host: 'twitter.com', label: 'X' },
  { host: 't.co', label: 'X' },
  { host: 'facebook.com', label: 'Facebook' },
  { host: 'instagram.com', label: 'Instagram' },
  { host: 'reddit.com', label: 'Reddit' },
  { host: 'dev.to', label: 'DEV' },
  { host: 'medium.com', label: 'Medium' },
  { host: 'youtube.com', label: 'YouTube' },
  { host: 'whatsapp.com', label: 'WhatsApp' },
  { host: 't.me', label: 'Telegram' },
  { host: 'discord.com', label: 'Discord' },
];

/**
 * The platform label for a referrer host, if it is one worth naming.
 *
 * The raw host is still stored beside this, so a label can always be checked
 * against the evidence it came from.
 */
export function platformFor(host: string | null): string | null {
  if (!host) return null;
  const lower = host.toLowerCase();
  const social = SOCIAL_HOSTS.find((entry) => lower === entry.host || lower.endsWith(`.${entry.host}`));
  if (social) return social.label;
  /*
   * A search engine's name followed by a dot: `google.com`, `google.co.uk`,
   * `www.google.com`. The dot matters — `notgoogle.com` is a different website,
   * and matching on a bare suffix would call it a search engine.
   */
  const engine = SEARCH_HOSTS.find((name) => lower.includes(`${name}.`));
  if (engine) return `${engine.charAt(0).toUpperCase()}${engine.slice(1)}`;
  return null;
}

export interface AcquisitionInput {
  referrerHost: string | null;
  utmSource?: string | null;
  utmMedium?: string | null;
}

/**
 * Classifies where a visit came from.
 *
 * Order matters, and each step is a fact rather than a guess:
 *
 * - A campaign means a UTM parameter was set. That is the site's own marker, so
 *   it wins: it is the one signal that is not the browser's opinion.
 * - A search engine or social host is matched by name.
 * - Any other external host is a referral.
 * - No host and no campaign is `unknown`, **not** `direct`. A browser that strips
 *   the referrer and a person typing the address look identical in the data, so
 *   calling it direct would be inventing an origin. `unknown` is counted and
 *   labelled; it is never folded into direct.
 */
export function classifySource({ referrerHost, utmSource, utmMedium }: AcquisitionInput): {
  source: AcquisitionSource;
  platform: string | null;
} {
  if ((utmSource && utmSource.trim()) || (utmMedium && utmMedium.trim())) {
    return { source: 'campaign', platform: utmSource?.trim() ? utmSource.trim().slice(0, 60) : null };
  }
  if (!referrerHost) return { source: 'unknown', platform: null };

  const lower = referrerHost.toLowerCase();
  if (lower === 'leomabuku.me' || lower.endsWith('.leomabuku.me')) return { source: 'internal', platform: null };

  const platform = platformFor(referrerHost);
  if (!platform) return { source: 'referral', platform: null };

  const isSocial = SOCIAL_HOSTS.some((entry) => lower === entry.host || lower.endsWith(`.${entry.host}`));
  return { source: isSocial ? 'social' : 'search', platform };
}

/** Human wording for each event, used in reports and in the assistant's brief. */
export const EVENT_LABELS: Record<EventType, string> = {
  page_view: 'Page view',
  project_view: 'Project viewed',
  article_view: 'Article read',
  github_click: 'GitHub click',
  demo_click: 'Live demo click',
  cv_download: 'CV downloaded',
  contact_submit: 'Contact sent',
  external_link_click: 'Outbound link click',
};

/**
 * How each metric should be described to a reader or to the model.
 *
 * The brief requires every metric to be defined where it is shown. Keeping the
 * wording here means the UI and the AI cannot describe the same number two ways.
 */
export const METRIC_DEFINITIONS: Record<string, string> = {
  views:
    'Page loads recorded by Leo Studio. One row per route load. Not a measure of reading, interest or satisfaction.',
  visitors:
    'Distinct daily visitor hashes. Because the hash rotates at midnight, this counts unique visitors within one day; summing it across days is not a count of unique people.',
  project_views: 'Loads of a /work/<slug>/ page, by project.',
  article_views: 'Loads of a /notes/<slug>/ page, by article.',
  github_clicks: 'Clicks on a link that opens a GitHub repository from the site.',
  demo_clicks: 'Clicks on a link that opens a live demonstration of a project.',
  cv_downloads: 'Clicks on the download link for the CV PDF.',
  contact_submits: 'A contact form that was accepted by the server. Not a count of people who opened the form.',
  external_link_clicks: 'Clicks on an outbound link that is not a repository, a demo or the CV.',
  source_search: 'Visits whose referrer is a recognised search engine.',
  source_social: 'Visits whose referrer is a recognised social platform.',
  source_referral: 'Visits whose referrer is another website that is neither search nor social.',
  source_campaign: 'Visits that arrived with a UTM parameter set.',
  source_internal: 'Visits that arrived from another page on this site.',
  source_unknown:
    'Visits with no referrer and no campaign. A browser that hides the referrer looks the same as someone typing the address, so this is not the same as direct and is not treated as it.',
  search_console_impressions:
    'How many times a page appeared in Google search results. Measured by Google, not by this site, and not comparable with page views.',
  search_console_clicks:
    'Clicks on a search result in Google. Measured by Google. Some clicks never become a recorded visit here, so the two will not match.',
};
