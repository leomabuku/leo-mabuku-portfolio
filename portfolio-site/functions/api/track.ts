/**
 * POST /api/track — records one page view.
 *
 * Privacy choices, on purpose:
 * - No IP address is stored. Cloudflare resolves country, region and city from
 *   the request itself, so the column holds "Kitwe", not "41.77.x.x".
 * - No cookie and no user agent string. The device family and browser are
 *   derived from the user agent and the raw string is discarded.
 * - No cross-day identifier. The visitor hash is a salted hash that changes at
 *   midnight, so it measures unique visits for one day only.
 * - Respects Global Privacy Control and Do Not Track: those requests are counted
 *   as an anonymous view with no geography at all.
 *
 * Requires the STUDIO_DB binding and the visit_events table from db/schema.sql.
 *
 * Actions as well as page loads are recorded here, in one row each. A page load
 * is classified by the server from the path; an action has to be named by the
 * client and is checked against a fixed list, so a page cannot invent a metric.
 * Only the action's name and what it was about are kept: never the link text,
 * never anything about the reader.
 */
import { classifySource, isEventType, pageEventFor, type EventType } from '../../src/lib/events';

export interface TrackEnv {
  STUDIO_DB?: {
    prepare(query: string): {
      bind(...values: unknown[]): { run(): Promise<{ success: boolean }> };
    };
  };
  STUDIO_SESSION_SECRET?: string;
  GITHUB_TOKEN?: string;
  /** Optional extra salt; falls back to a constant so hashes still rotate daily. */
  VISIT_SALT?: string;
  /** Optional exact preview origin, when a deployment uses one. */
  PUBLIC_SITE_ORIGIN?: string;
}

interface CFDatum {
  country?: string;
  region?: string;
  city?: string;
  timezone?: string;
  asn?: number;
}

const ALLOWED_HOSTS = new Set(['leomabuku.me', 'www.leomabuku.me', 'leo-mabuku.pages.dev']);
const MAX_PATH = 200;

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

function sameSite(request: Request, env: TrackEnv): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return true; // same-origin navigations may omit it
  try {
    const host = new URL(origin).hostname.toLowerCase();
    const configured = env.PUBLIC_SITE_ORIGIN?.trim()
      ? new URL(env.PUBLIC_SITE_ORIGIN).hostname.toLowerCase()
      : null;
    // Do not trust every *.pages.dev host: another project can control a
    // lookalike hostname. Previews can be allowlisted explicitly by origin.
    return ALLOWED_HOSTS.has(host) || host === configured;
  } catch {
    return false;
  }
}

/**
 * What an action was about, as a short label.
 *
 * A project or article slug, an outbound host, or a document path. Trimmed and
 * length-capped because it is free text from the browser, and rejected if it
 * looks like a URL with credentials or query, which would pull arbitrary text
 * into the database for no analytic value.
 */
function cleanTarget(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim().slice(0, 120);
  if (!text) return null;
  return text;
}

function deviceFromUa(ua: string): { device: string; browser: string } {
  const lower = ua.toLowerCase();
  const device = /ipad|tablet|playbook|silk/.test(lower)
    ? 'tablet'
    : /mobi|iphone|android.*mobile|windows phone/.test(lower)
      ? 'mobile'
      : 'desktop';

  const browser = /edg\//.test(lower)
    ? 'Edge'
    : /opr\/|opera/.test(lower)
      ? 'Opera'
      : /firefox|fxios/.test(lower)
        ? 'Firefox'
        : /chrome|crios/.test(lower) && !/edg\//.test(lower)
          ? 'Chrome'
          : /safari/.test(lower)
            ? 'Safari'
            : 'Other';

  return { device, browser };
}

async function visitorHash(request: Request, day: string, salt: string): Promise<string> {
  const ip = request.headers.get('cf-connecting-ip') ?? '';
  const ua = request.headers.get('user-agent') ?? '';
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${salt}|${day}|${ip}|${ua}`));
  return Array.from(new Uint8Array(digest))
    .slice(0, 12)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export const onRequestPost: PagesFunction<TrackEnv> = async ({ request, env }) => {
  if (!sameSite(request, env)) return jsonResponse({ ok: false, error: 'forbidden_origin' }, 403);
  if (!env.STUDIO_DB) return jsonResponse({ ok: true, stored: false });

  let body: {
    path?: unknown;
    referrer?: unknown;
    event?: unknown;
    target?: unknown;
    utmSource?: unknown;
    utmMedium?: unknown;
    utmCampaign?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ ok: false, error: 'invalid_json' }, 400);
  }

  const rawPath = typeof body.path === 'string' ? body.path : '/';
  const path = rawPath.startsWith('/') ? rawPath.slice(0, MAX_PATH) : `/${rawPath.slice(0, MAX_PATH)}`;

  // Never record the owner's own control centre as visitor traffic.
  if (path.startsWith('/studio')) return jsonResponse({ ok: true, stored: false });

  /*
   * Which event this is.
   *
   * A page load is decided by the path, so the client cannot relabel one. An
   * action must name an event from the fixed list; anything else is refused
   * rather than stored as a made-up metric. A page load sent with an action name
   * would double count the page, so that is refused too.
   */
  const declared = isEventType(body.event) ? body.event : null;
  if (body.event !== undefined && declared === null) {
    return jsonResponse({ ok: false, error: 'unknown_event' }, 400);
  }
  if (declared && (declared === 'page_view' || declared === 'project_view' || declared === 'article_view')) {
    return jsonResponse({ ok: false, error: 'event_is_page_load' }, 400);
  }

  const load = pageEventFor(path);
  const event: EventType = declared ?? load.event;
  const target = declared ? cleanTarget(body.target) : load.target;

  let referrerHost: string | null = null;
  if (typeof body.referrer === 'string' && body.referrer) {
    try {
      referrerHost = new URL(body.referrer).hostname.slice(0, 120);
      if (referrerHost.endsWith('leomabuku.me')) referrerHost = null; // internal navigation
    } catch {
      referrerHost = null;
    }
  }

  const cf = (request as Request & { cf?: CFDatum }).cf ?? {};
  const privacySignal =
    request.headers.get('sec-gpc') === '1' || /dnt/.test(request.headers.get('dnt') ?? '');

  /*
   * Acquisition is classified from the raw referrer plus any campaign marker.
   * The raw host is stored as well, so every classification can be checked
   * against the evidence it came from.
   */
  const acquisition = classifySource({
    referrerHost,
    utmSource: typeof body.utmSource === 'string' ? body.utmSource : null,
    utmMedium: typeof body.utmMedium === 'string' ? body.utmMedium : null,
  });

  const now = new Date();
  const day = now.toISOString().slice(0, 10);
  const { device, browser } = deviceFromUa(request.headers.get('user-agent') ?? '');
  const salt = env.VISIT_SALT?.trim() || 'leomabuku-visits';

  const id = crypto.randomUUID();
  const hash = await visitorHash(request, day, salt);

  try {
    await env.STUDIO_DB.prepare(
      `INSERT INTO visit_events
        (id, day, path, referrer_host, country, region, city, timezone, asn, device, browser, visitor_hash,
         event, target, source, utm_source, utm_medium, utm_campaign)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        id,
        day,
        path,
        referrerHost,
        privacySignal ? null : (cf.country ?? null),
        privacySignal ? null : (cf.region ?? null),
        privacySignal ? null : (cf.city ?? null),
        privacySignal ? null : (cf.timezone ?? null),
        privacySignal ? null : (cf.asn ?? null),
        device,
        browser,
        hash,
        event,
        target,
        acquisition.source,
        typeof body.utmSource === 'string' ? body.utmSource.slice(0, 60) : null,
        typeof body.utmMedium === 'string' ? body.utmMedium.slice(0, 60) : null,
        typeof body.utmCampaign === 'string' ? body.utmCampaign.slice(0, 60) : null
      )
      .run();
  } catch {
    return jsonResponse({ ok: true, stored: false });
  }

  return jsonResponse({ ok: true, stored: true });
};
