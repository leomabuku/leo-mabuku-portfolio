import type { StudioEnv } from '../_lib/session';
import { jsonResponse, verifySession } from '../_lib/session';
import { listReleases } from '../_lib/history';

/**
 * GET /api/studio/history/releases
 *
 * The publishing history: one row per publish, with its commit and how far it
 * got. Status is advanced by `sync.ts`, which asks GitHub what actually happened
 * rather than assuming a commit means a live site.
 */
export const onRequestGet: PagesFunction<StudioEnv> = async ({ request, env }) => {
  const session = await verifySession(request, env);
  if (!session) return jsonResponse({ ok: false, error: 'unauthorized' }, 401);

  const releases = await listReleases(env, 25);
  return jsonResponse({
    ok: true,
    dbConnected: Boolean(env.STUDIO_DB),
    releases,
    hint:
      releases.length === 0
        ? 'Publishes made from now on are recorded here. Older edits predate this table.'
        : undefined,
  });
};
