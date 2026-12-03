import type { StudioEnv } from './_lib/session';
import { jsonResponse, verifySession } from './_lib/session';
import { checkPublishingCredentials } from './_lib/github';

interface OverviewEnv extends StudioEnv {
  RESEND_API_KEY?: string;
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  CONTACT_KV?: unknown;
}

export const onRequestGet: PagesFunction<OverviewEnv> = async ({ request, env }) => {
  const session = await verifySession(request, env);
  if (!session) return jsonResponse({ ok: false, error: 'unauthorized' }, 401);

  // The credential check is started before the database work so the two overlap.
  const githubCheck = checkPublishingCredentials(env.GITHUB_TOKEN);

  let unreadMessages = 0;
  let totalMessages = 0;
  let dbConnected = false;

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


  // The token is verified by asking GitHub, in parallel with the database read so
  // the dashboard is not slower for it.
  const github = await githubCheck;

  return jsonResponse({
    ok: true,
    user: session,
    stats: {
      unreadMessages,
      totalMessages,
    },
    integrations: {
      d1: dbConnected,
      resend: Boolean(env.RESEND_API_KEY),
      turnstile: Boolean(env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET_KEY),
      kvRateLimit: Boolean(env.CONTACT_KV),
      githubOAuth: Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET),
      githubPublishing: github,
    },
  });
};
