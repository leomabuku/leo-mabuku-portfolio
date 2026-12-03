import type { StudioEnv } from './_lib/session';
import { guardMutation, jsonResponse, verifySession, writeAuditLog } from './_lib/session';

interface ReplyEnv extends StudioEnv {
  RESEND_API_KEY?: string;
  CONTACT_FROM?: string;
}

export const onRequestPost: PagesFunction<ReplyEnv> = async ({ request, env }) => {
  const guard = await guardMutation(request, env);
  if (!guard.ok) return guard.response;
  const session = guard.session;

  const apiKey = env.RESEND_API_KEY?.trim();
  if (!apiKey) return jsonResponse({ ok: false, error: 'resend_not_configured' }, 503);

  let body: { id?: string; to?: string; subject?: string; text?: string };
  try {
    body = (await request.json()) as { id?: string; to?: string; subject?: string; text?: string };
  } catch {
    return jsonResponse({ ok: false, error: 'invalid_json' }, 400);
  }

  const to = body.to?.trim();
  const subject = body.subject?.trim();
  const text = body.text?.trim();
  if (!to || !subject || !text) {
    return jsonResponse({ ok: false, error: 'missing_fields' }, 400);
  }

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: env.CONTACT_FROM?.trim() || 'Leo Mabuku <hello@leomabuku.me>',
      to: [to],
      reply_to: 'hello@leomabuku.me',
      subject,
      text,
    }),
  });

  if (!res.ok) {
    return jsonResponse({ ok: false, error: 'delivery_failed' }, 502);
  }

  if (env.STUDIO_DB && body.id) {
    try {
      await env.STUDIO_DB.prepare('UPDATE studio_messages SET status = ? WHERE id = ?')
        .bind('read', body.id)
        .run();
    } catch {
      // Non-fatal
    }
  }

  await writeAuditLog(env, session.login, 'message.reply', body.id || to, `Replied to ${to}`);
  return jsonResponse({ ok: true });
};
