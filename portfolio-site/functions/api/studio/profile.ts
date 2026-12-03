import type { StudioEnv } from './_lib/session';
import { guardMutation, jsonResponse, unauthorizedMessage, verifyAnySession, writeAuditLog } from './_lib/session';
import profile from '../../../src/data/profile.json';

interface ProfileEnv extends StudioEnv {
  GITHUB_TOKEN?: string;
}

const REPO = 'leomabuku/leo-mabuku-portfolio';
const FILE_PATH = 'portfolio-site/src/data/profile.json';

export const onRequestGet: PagesFunction<ProfileEnv> = async ({ request, env }) => {
  const guard = await guardMutation(request, env);
  if (!guard.ok) return guard.response;
  const session = guard.session;

  return jsonResponse({
    ok: true,
    canPublish: Boolean(env.GITHUB_TOKEN?.trim()),
    profile,
  });
};

export const onRequestPut: PagesFunction<ProfileEnv> = async ({ request, env }) => {
  const session = await verifyAnySession(request, env);
  if (!session) {
    // A phone that was signed out or has an expired token must be told which, so
    // the app can send the user to sign-in with a reason instead of a dead screen.
    return jsonResponse({ ok: false, error: 'unauthorized', message: unauthorizedMessage(request, env) }, 401);
  }

  const token = env.GITHUB_TOKEN?.trim();
  if (!token) {
    return jsonResponse(
      { ok: false, error: 'not_configured', message: 'GITHUB_TOKEN is not configured in Cloudflare Pages.' },
      503
    );
  }

  let updates: Record<string, unknown>;
  try {
    updates = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonResponse({ ok: false, error: 'invalid_json' }, 400);
  }

  const nextProfile = {
    ...profile,
    ...(typeof updates.status === 'string' ? { status: updates.status.trim() } : {}),
    ...(typeof updates.location === 'string' ? { location: updates.location.trim() } : {}),
    ...(typeof updates.email === 'string' ? { email: updates.email.trim() } : {}),
    ...(typeof updates.tagline === 'string' ? { tagline: updates.tagline.trim() } : {}),
  };

  const ghHeaders = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'Leo-Studio-Publisher',
    'Content-Type': 'application/json',
  };

  const getRes = await fetch(`https://api.github.com/repos/${REPO}/contents/${FILE_PATH}`, {
    headers: ghHeaders,
  });
  if (!getRes.ok) {
    return jsonResponse({ ok: false, error: 'github_fetch_failed' }, 502);
  }
  const current = (await getRes.json()) as { sha: string };

  const contentB64 = btoa(unescape(encodeURIComponent(JSON.stringify(nextProfile, null, 2) + '\n')));
  const putRes = await fetch(`https://api.github.com/repos/${REPO}/contents/${FILE_PATH}`, {
    method: 'PUT',
    headers: ghHeaders,
    body: JSON.stringify({
      message: 'Update site profile from Leo Studio',
      content: contentB64,
      sha: current.sha,
      branch: 'master',
    }),
  });

  if (!putRes.ok) {
    return jsonResponse({ ok: false, error: 'github_commit_failed' }, 502);
  }

  await writeAuditLog(env, session.login, 'profile.publish', FILE_PATH, `Updated status/profile via Leo Studio`);
  return jsonResponse({ ok: true, profile: nextProfile });
};
