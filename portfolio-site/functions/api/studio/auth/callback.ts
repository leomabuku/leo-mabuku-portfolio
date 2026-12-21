import type { StudioEnv } from '../_lib/session';
import { createSessionCookie, parseCookies, writeAuditLog } from '../_lib/session';
import { timingSafeEqual } from '../_lib/security';
import { issueToken } from '../_lib/mobile';
import {
  authClientKey,
  MAX_AUTH_ATTEMPTS,
  recentAuthAttempts,
  recordAuthAttempt,
} from '../_lib/auth-rate-limit';

export const onRequestGet: PagesFunction<StudioEnv> = async ({ request, env }) => {
  const url = new URL(request.url);
  const isSecure = url.protocol === 'https:';
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const cookies = parseCookies(request.headers.get('cookie'));

  const clientKey = await authClientKey(request, env);

  if (!code || !state || !cookies.studio_oauth_state || !timingSafeEqual(state, cookies.studio_oauth_state)) {
    await recordAuthAttempt(env, clientKey, 'state mismatch');
    return Response.redirect(`${url.origin}/studio/?error=oauth_state`, 302);
  }

  if ((await recentAuthAttempts(env, clientKey)) >= MAX_AUTH_ATTEMPTS) {
    return Response.redirect(`${url.origin}/studio/?error=rate_limited`, 302);
  }
  await recordAuthAttempt(env, clientKey, 'callback received');

  const clientId = env.GITHUB_CLIENT_ID?.trim();
  const clientSecret = env.GITHUB_CLIENT_SECRET?.trim();
  const sessionSecret = env.STUDIO_SESSION_SECRET?.trim();
  if (!clientId || !clientSecret || !sessionSecret) {
    return Response.redirect(`${url.origin}/studio/?error=not_configured`, 302);
  }

  const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      redirect_uri: `${url.origin}/api/studio/auth/callback`,
    }),
  });

  if (!tokenRes.ok) {
    return Response.redirect(`${url.origin}/studio/?error=oauth_exchange`, 302);
  }

  const tokenData = (await tokenRes.json()) as { access_token?: string };
  if (!tokenData.access_token) {
    return Response.redirect(`${url.origin}/studio/?error=oauth_token`, 302);
  }

  const userRes = await fetch('https://api.github.com/user', {
    headers: {
      Authorization: `Bearer ${tokenData.access_token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'Leo-Studio-Auth',
    },
  });

  if (!userRes.ok) {
    return Response.redirect(`${url.origin}/studio/?error=github_user`, 302);
  }

  const ghUser = (await userRes.json()) as {
    login?: string;
    name?: string | null;
    avatar_url?: string;
  };

  const allowedOwner = (env.STUDIO_OWNER_LOGIN || 'leomabuku').toLowerCase();
  if (!ghUser.login || ghUser.login.toLowerCase() !== allowedOwner) {
    await writeAuditLog(env, ghUser.login || 'unknown', 'auth.denied', 'studio', 'Unauthorized GitHub account');
    return Response.redirect(`${url.origin}/studio/?error=unauthorized`, 302);
  }

  // The phone flow marks its state with a `mobile:` prefix. Consume the server-side
  // record atomically: a missing, malformed or expired record must never result in
  // a token merely because the browser completed a GitHub OAuth exchange.
  if (state.startsWith('mobile:')) {
    const tokenState = state.slice('mobile:'.length);
    let label = 'Android app';
    if (!env.STUDIO_DB) {
      return Response.redirect(`${url.origin}/studio/?error=not_configured`, 302);
    }
    try {
      const row = await env.STUDIO_DB.prepare('DELETE FROM studio_state WHERE key = ? RETURNING value')
        .bind(`mobile_state:${tokenState}`)
        .first<{ value: string }>();
      if (!row) return Response.redirect(`${url.origin}/studio/?error=oauth_state`, 302);
      const record = JSON.parse(row.value) as { label?: unknown; at?: unknown };
      const now = Math.floor(Date.now() / 1000);
      if (
        typeof record.at !== 'number' ||
        record.at > now + 60 ||
        now - record.at > 600
      ) {
        return Response.redirect(`${url.origin}/studio/?error=oauth_state`, 302);
      }
      if (typeof record.label === 'string' && record.label.trim()) label = record.label.trim().slice(0, 60);
    } catch {
      return Response.redirect(`${url.origin}/studio/?error=oauth_state`, 302);
    }

    const issued = await issueToken(
      env,
      { login: ghUser.login, name: ghUser.name || ghUser.login, avatarUrl: ghUser.avatar_url || '', exp: 0 },
      label
    );

    const secure = isSecure ? '; Secure' : '';
    const tokenHeaders = new Headers({
      Location: `${url.origin}/studio/?mobile=${issued.ok ? 'linked' : 'failed'}`,
      'Cache-Control': 'no-store',
    });
    tokenHeaders.append('Set-Cookie', `studio_oauth_state=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`);
    if (issued.ok && issued.token) {
      // The token goes to the app over a custom scheme that only that app can
      // receive. It is deliberately not echoed to the page.
      tokenHeaders.set(
        'Location',
        `leo-studio://auth?token=${encodeURIComponent(issued.token)}&label=${encodeURIComponent(label)}`
      );
      await writeAuditLog(env, ghUser.login, 'auth.mobile_token', label, 'Issued via browser redirect');
    }
    return new Response(null, { status: 302, headers: tokenHeaders });
  }

  const sessionCookie = await createSessionCookie(
    {
      login: ghUser.login,
      name: ghUser.name || ghUser.login,
      avatarUrl: ghUser.avatar_url || '',
    },
    sessionSecret,
    isSecure
  );

  await writeAuditLog(env, ghUser.login, 'auth.login', 'studio', 'Signed in via GitHub OAuth');

  const secureFlag = isSecure ? '; Secure' : '';
  const headers = new Headers({
    Location: `${url.origin}/studio/`,
    'Cache-Control': 'no-store',
  });
  headers.append('Set-Cookie', sessionCookie);
  headers.append('Set-Cookie', `studio_oauth_state=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureFlag}`);

  return new Response(null, { status: 302, headers });
};
