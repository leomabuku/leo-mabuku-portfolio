import type { StudioEnv } from './_lib/session';
import { jsonResponse, unauthorizedMessage, verifyAnySession } from './_lib/session';
import profile from '../../../src/data/profile.json';
import { saveProfileUpdates } from './site/save';

interface ProfileEnv extends StudioEnv {
  GITHUB_TOKEN?: string;
}

export const onRequestGet: PagesFunction<ProfileEnv> = async ({ request, env }) => {
  const session = await verifyAnySession(request, env);
  if (!session) {
    return jsonResponse({ ok: false, error: 'unauthorized', message: unauthorizedMessage(request, env) }, 401);
  }

  return jsonResponse({
    ok: true,
    canPublish: Boolean(env.GITHUB_TOKEN?.trim()),
    profile,
  });
};

/**
 * Legacy partial-update API. Authentication, validation, conflict protection,
 * history and publishing all live in the Site Editor implementation.
 */
export const onRequestPut: PagesFunction<ProfileEnv> = async ({ request, env }) =>
  saveProfileUpdates(request, env);
