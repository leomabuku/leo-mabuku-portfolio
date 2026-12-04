import type { AiEnv } from './_lib';
import { guardMutation, jsonResponse, verifyAnySession } from '../_lib/session';
import { REGISTRY_KEY, refreshRegistry, type RegistrySnapshot } from './_registry';
import { getState } from './_memory';
import { WEB_KEYS, webEnabled } from './_web-providers';
import { webSearch } from './_search';
import { readPublicPage } from './_web';
export const onRequestGet: PagesFunction<AiEnv> = async ({ request, env }) => {
  const user = await verifyAnySession(request, env);
  if (!user) return jsonResponse({ ok: false, error: 'unauthorized' }, 401);
  try {
    const registry = await getState<RegistrySnapshot>(env, REGISTRY_KEY);
    const error = await getState<{ at: string; message: string }>(env, 'ai-model-registry:last-error');
    const providers = await Promise.all(Object.entries(WEB_KEYS).map(async ([id, key]) => ({ id, key, configured: Boolean(env[key]?.trim()), enabled: webEnabled(env, id), used: await getState<number>(env, `ai-web-quota:${id}:${new Date().toISOString().slice(0, 10)}`) ?? 0 })));
    return jsonResponse({ ok: true, registry, error, enabled: env.AI_MODEL_DISCOVERY === 'true', openrouterConfigured: Boolean(env.OPENROUTER_API_KEY?.trim()), web: { providers, enabled: providers.filter(p => p.enabled).map(p => p.id), dailyLimit: env.STUDIO_WEB_DAILY_LIMIT ?? '20', browser: { accountConfigured: /^[a-f0-9]{32}$/i.test(env.CF_BROWSER_ACCOUNT_ID ?? ''), hosts: String(env.STUDIO_BROWSER_HOSTS ?? '').split(',').map(s => s.trim()).filter(Boolean), interactive: false } } });
  } catch { return jsonResponse({ ok: false, message: 'Integration status could not be read. Check the STUDIO_DB binding.' }, 503); }
};
export const onRequestPost: PagesFunction<AiEnv> = async ({ request, env }) => {
  const guard = await guardMutation(request, env);
  if (!guard.ok) return guard.response;
  let body: { operation?: string } = {};
  try { body = await request.json(); } catch { /* refresh supports an empty body */ }
  if (body.operation === 'web-test') {
    const [search, page] = await Promise.all([webSearch('Cloudflare Workers documentation', env), readPublicPage('https://leomabuku.me/', fetch, true)]);
    return jsonResponse({ ok: true, search: { ok: search.ok, provider: search.provider, results: search.results.length, attempts: search.attempts, error: search.error }, page: { ok: page.ok, status: page.status, error: page.error, checkedAt: page.checkedAt } });
  }
  if (!env.STUDIO_DB) return jsonResponse({ ok: false, message: 'Bind STUDIO_DB before checking the model catalogue.' }, 503);
  if (!env.OPENROUTER_API_KEY?.trim()) return jsonResponse({ ok: false, message: 'Add OPENROUTER_API_KEY to Pages Production secrets, then redeploy. Worker secrets do not carry over to Pages.' }, 503);
  try { return jsonResponse({ ok: true, report: await refreshRegistry(env) }); }
  catch(error) {
    const status = /HTTP (\d{3})/.exec(error instanceof Error ? error.message : '')?.[1];
    const guidance = status === '401' || status === '403' ? 'OpenRouter rejected the key. Check its permissions and validity in Pages Production, then redeploy.' : status === '429' ? 'OpenRouter is rate limiting catalogue requests. Wait and retry; this is not a retirement.' : 'The official catalogue could not be read completely. Retry later; previous model data is unchanged.';
    return jsonResponse({ ok: false, message: `${status ? `Catalogue HTTP ${status}. ` : ''}${guidance}` }, 503);
  }
};
