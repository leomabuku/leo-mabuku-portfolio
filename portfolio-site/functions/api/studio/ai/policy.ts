import { registryEnv } from './_registry';
import type { AiEnv } from './_lib';
import { usableModels } from './_lib';
import { guardMutation, jsonResponse, verifyAnySession } from '../_lib/session';
import { getState, putState } from './_memory';
export const policyKey = (owner: string) => `ai-auto-policy:${owner.toLowerCase()}`;
export async function approvedAutoEnv(env: AiEnv, owner: string): Promise<AiEnv> {
  env = await registryEnv(env);
  let saved: string[] = [];
  try { saved = await getState<string[]>(env, policyKey(owner)) ?? []; } catch { /* no additional consent on failure */ }
  const allowed = usableModels(env).filter(m => m.free && m.optIn).map(m => m.id);
  return { ...env, AI_AUTO_APPROVED_MODELS: [...String(env.AI_AUTO_APPROVED_MODELS ?? '').split(','), ...saved.filter(id => allowed.includes(id))].join(',') };
}
export const onRequestGet: PagesFunction<AiEnv> = async ({ request, env }) => {
  const user = await verifyAnySession(request, env);
  if (!user) return jsonResponse({ ok: false, error: 'unauthorized' }, 401);
  const effective = await approvedAutoEnv(env, user.login);
  return jsonResponse({ ok: true, approved: String(effective.AI_AUTO_APPROVED_MODELS ?? '').split(','), models: usableModels(env).filter(m => m.free && m.optIn).map(m => ({ id: m.id, label: m.label })), canSave: Boolean(env.STUDIO_DB) });
};
export const onRequestPost: PagesFunction<AiEnv> = async ({ request, env }) => {
  const guard = await guardMutation(request, env);
  if (!guard.ok) return guard.response;
  try {
    const body = await request.json() as { approved?: unknown; acknowledge?: unknown };
    if (!Array.isArray(body.approved) || body.acknowledge !== true) return jsonResponse({ ok: false, error: 'confirmation_required' }, 400);
    const allowed = usableModels(env).filter(m => m.free && m.optIn).map(m => m.id);
    const approved = [...new Set(body.approved.filter((id): id is string => typeof id === 'string' && allowed.includes(id)))];
    await putState(env, policyKey(guard.session.login), approved);
    return jsonResponse({ ok: true, approved });
  } catch { return jsonResponse({ ok: false, message: 'Auto policy could not be saved. Check D1.' }, 503); }
};
