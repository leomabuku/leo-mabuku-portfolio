import type { AiEnv } from './_lib';
import { guardMutation, jsonResponse, verifyAnySession } from '../_lib/session';
import { REGISTRY_KEY, refreshRegistry, type RegistrySnapshot } from './_registry';
import { getState } from './_memory';
export const onRequestGet: PagesFunction<AiEnv> = async ({ request, env }) => {
  const user = await verifyAnySession(request, env);
  if (!user) return jsonResponse({ ok: false, error: 'unauthorized' }, 401);
  try {
    const registry = await getState<RegistrySnapshot>(env, REGISTRY_KEY);
    const error = await getState<{ at: string; message: string }>(env, 'ai-model-registry:last-error');
    return jsonResponse({ ok: true, registry, error, enabled: env.AI_MODEL_DISCOVERY === 'true', web: { enabled: String(env.STUDIO_WEB_PROVIDERS ?? '').split(',').filter(Boolean), dailyLimit: env.STUDIO_WEB_DAILY_LIMIT ?? '20' } });
  } catch { return jsonResponse({ ok: false, message: 'Model registry could not be read.' }, 503); }
};
export const onRequestPost: PagesFunction<AiEnv> = async ({ request, env }) => {
  const guard = await guardMutation(request, env);
  if (!guard.ok) return guard.response;
  try { return jsonResponse({ ok: true, report: await refreshRegistry(env) }); }
  catch { return jsonResponse({ ok: false, message: 'Official catalogue refresh failed. Previous registry retained; no new models enabled.' }, 503); }
};
