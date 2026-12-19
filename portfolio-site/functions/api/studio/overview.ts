import type { StudioEnv } from './_lib/session';
import { jsonResponse, unauthorizedMessage, verifyAnySession } from './_lib/session';
import { checkPublishingCredentials } from './_lib/github';
import { getOverviewCounts } from './recommendations';

interface OverviewEnv extends StudioEnv {
  RESEND_API_KEY?: string;
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  CONTACT_KV?: unknown;
}

export const onRequestGet: PagesFunction<OverviewEnv> = async ({ request, env }) => {
  const session = await verifyAnySession(request, env);
  if (!session) {
    // A phone that was signed out or has an expired token must be told which, so
    // the app can send the user to sign-in with a reason instead of a dead screen.
    return jsonResponse({ ok: false, error: 'unauthorized', message: unauthorizedMessage(request, env) }, 401);
  }

  // The credential check is started before the database work so the two overlap.
  const githubCheck = checkPublishingCredentials(env.GITHUB_TOKEN);

  let unreadMessages = 0;
  let totalMessages = 0;
  let dbConnected = false;
  /** Everything below is read together, and each section fails on its own. */
  const actions: Array<Record<string, unknown>> = [];
  const recent: Array<Record<string, unknown>> = [];
  let analytics: Record<string, unknown> | null = null;

  if (env.STUDIO_DB) {
    try {
      const row = await env.STUDIO_DB.prepare(
        "SELECT COUNT(*) AS total, SUM(CASE WHEN status = 'unread' THEN 1 ELSE 0 END) AS unread FROM studio_messages"
      )
        .bind()
        .first<{ total: number; unread: number | null }>();
      if (row) {
        dbConnected = true;
        totalMessages = row.total || 0;
        unreadMessages = row.unread || 0;
      }
    } catch {
      dbConnected = false;
    }
  }


  let result: Record<string, unknown> | null = null;
  // Await the credential check before building the payload: the object refers to
  // it, and a temporal-dead-zone reference would throw at runtime only when a
  // database happened to be bound.
  const github = await githubCheck;

  if (env.STUDIO_DB && dbConnected) {
    const query = async <T>(sql: string, ...binds: unknown[]): Promise<T[]> => {
      try {
        const { results } = await env.STUDIO_DB!.prepare(sql).bind(...binds).all<T>();
        return results ?? [];
      } catch {
        return [];
      }
    };

    /*
     * The overview exists to answer "what needs me now". Integrations used to sit
     * here, but a list of green ticks is not a task — it belongs in Settings,
     * where a missing binding is something to fix rather than something to glance
     * at. What replaces it is the handful of facts that change what Leo does next.
     */
    const [visits, unreadOld, recommendationCounts, lastRelease, mobileTokens] = await Promise.all([
      query<{ views: number; visitors: number; days: number }>(
        `SELECT COUNT(*) AS views, COUNT(DISTINCT visitor_hash) AS visitors, COUNT(DISTINCT day) AS days
           FROM visit_events WHERE created_at >= datetime('now', '-7 days')`
      ),
      query<{ count: number }>(
        `SELECT COUNT(*) AS count FROM studio_messages
          WHERE status = 'unread' AND created_at <= datetime('now', '-2 days')`
      ),
      getOverviewCounts(env).catch(() => ({
        open: 0,
        due: 0,
        problem: 'The stored recommendations could not be read.',
      })),
      query<{ created_at: string }>(`SELECT created_at FROM content_releases ORDER BY created_at DESC LIMIT 1`),
      query<{ count: number }>(`SELECT COUNT(*) AS count FROM studio_mobile_tokens WHERE revoked_at IS NULL AND expires_at > unixepoch()`),
    ]);

    const week = visits[0] ?? { views: 0, visitors: 0, days: 0 };
    if (week.views > 0) {
      analytics = { views: week.views, visitors: week.visitors, days: week.days, period: 'last 7 days' };
    }

    // Ordered by what is going stale: a message that has waited two days is more
    // urgent than a recommendation without a number. Each carries the reason it is
    // here, so the list is a set of instructions rather than a dashboard.
    if ((unreadOld[0]?.count ?? 0) > 0) {
      actions.push({
        id: 'messages_old',
        severity: 'high',
        title: `${unreadOld[0].count} message${unreadOld[0].count === 1 ? '' : 's'} unread for over 2 days`,
        detail: 'Somebody wrote to you and has not heard back.',
        href: '/studio/?section=messages',
        action: 'Open messages',
      });
    }
    if (recommendationCounts.due > 0) {
      actions.push({
        id: 'recommendations_due',
        severity: 'medium',
        title: `${recommendationCounts.due} shipped change${recommendationCounts.due === 1 ? '' : 's'} ready to measure`,
        detail: 'Enough time has passed to compare against the number recorded when it went live.',
        href: '/studio/?section=analytics&tab=recommendations',
        action: 'Measure it',
      });
    }
    if (recommendationCounts.open > 0) {
      actions.push({
        id: 'recommendations_open',
        severity: 'low',
        title: `${recommendationCounts.open} suggestion${recommendationCounts.open === 1 ? '' : 's'} neither started nor dismissed`,
        detail: 'An undecided list grows until it is ignored. Decide on each one.',
        href: '/studio/?section=analytics&tab=recommendations',
        action: 'Review',
      });
    }
    if (recommendationCounts.problem) {
      actions.push({
        id: 'recommendations_unavailable',
        severity: 'medium',
        title: 'Recommendations could not be read',
        detail: recommendationCounts.problem,
        href: '/studio/?section=analytics&tab=recommendations',
        action: 'Check recommendations',
      });
    }
    if (week.views === 0) {
      actions.push({
        id: 'no_traffic',
        severity: 'medium',
        title: 'No visits recorded in the last 7 days',
        detail: dbConnected
          ? 'Either nobody visited, or the visit counter is not running. Settings checks the binding.'
          : 'The database is not connected, so visits cannot be counted at all.',
        href: '/studio/?section=settings',
        action: 'Check settings',
      });
    }

    for (const row of await query<{ action: string; target: string; detail: string | null; created_at: string }>(
      `SELECT action, target, detail, created_at FROM studio_audit_logs ORDER BY created_at DESC LIMIT 6`
    )) {
      recent.push({ action: row.action, target: row.target, detail: row.detail, at: row.created_at });
    }

    result = {
      ok: true,
      user: session,
      stats: {
        unreadMessages,
        totalMessages,
        // Named for what it is: this is a count of days on which something was
        // recorded, not a claim that the site was working.
        analytics: analytics,
        openRecommendations: recommendationCounts.open,
        // Editor drafts are local browser state, not a D1 collection. Do not
        // invent a server-side count or query a column that does not exist.
        drafts: null,
        lastRelease: lastRelease[0]?.created_at ?? null,
        phonesSignedIn: mobileTokens[0]?.count ?? 0,
      },
      actions,
      recent,
      integrations: {
        d1: dbConnected,
        resend: Boolean(env.RESEND_API_KEY),
        turnstile: Boolean(env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET_KEY),
        kvRateLimit: Boolean(env.CONTACT_KV),
        // Said plainly: Cloudflare KV is optional here. Without it the contact form
        // has no per-address limit of its own; any edge rule is deployment-specific,
        // not something this endpoint can claim to have verified.
        kvNote: env.CONTACT_KV
          ? 'KV is bound, so contact submissions are rate-limited to five an hour per address.'
          : 'KV is not bound, so the form has no per-address limit of its own. Turnstile still filters bots, and Cloudflare can apply a rate-limiting rule at the edge. Without either, the form is open to being flooded.',
        githubOAuth: Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET),
        githubPublishing: github,
      },
    };
  }

  // The token was verified by asking GitHub, in parallel with the database reads,
  // so the dashboard is not slower for it.
  // Without a database there is nothing to count, but the screen still has to say
  // something true: which binding is missing and what it costs.
  if (!result) {
    result = {
      ok: true,
      user: session,
      stats: {
        unreadMessages,
        totalMessages,
        analytics: null,
        openRecommendations: 0,
        drafts: null,
        lastRelease: null,
        phonesSignedIn: 0,
      },
      actions: [
        {
          id: 'db_missing',
          severity: 'high',
          title: 'The database is not connected',
          detail: 'Messages, visits, history and the health histogram all need STUDIO_DB. Publishing still works.',
          href: '/studio/?section=settings',
          action: 'Open settings',
        },
      ],
      recent: [],
      integrations: {
        d1: false,
        resend: Boolean(env.RESEND_API_KEY),
        turnstile: Boolean(env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET_KEY),
        kvRateLimit: Boolean(env.CONTACT_KV),
        kvNote: env.CONTACT_KV
          ? 'KV is bound, so contact submissions are rate-limited per address.'
          : 'KV is not bound, so the form has no per-address limit of its own. Turnstile still filters bots, and Cloudflare can apply a rate-limiting rule at the edge. Without either, the form is open to being flooded.',
        githubOAuth: Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET),
        githubPublishing: github,
      },
    };
  }

  return jsonResponse(result);
};
