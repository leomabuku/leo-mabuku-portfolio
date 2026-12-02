import type { StudioEnv } from '../_lib/session';
import { createSessionCookie, parseCookies, writeAuditLog } from '../_lib/session';

export const onRequestGet: PagesFunction<StudioEnv> = async ({ request, env }) => {
  const url = new URL(request.url);
  const isSecure = url.protocol === 'https:';
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const cookies = parseCookies(request.headers.get('cookie'));

  if (!code || !state || !cookies.studio_oauth_state || state !== cookies.studio_oauth_state) {
    return Response.redirect(`${url.origin}/studio/?error=oauth_state`, 302);
  }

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
