import type { AiEnv } from './_lib';
import { getState, putState, deleteState, validId } from './_memory';
import { providerSearch, renderedPage, webEnabled, WEB_KEYS, type SearchProvider } from './_web-providers';
export const SETUP_ACTIONS = {
  cloudflare: { title: 'Set up Cloudflare browser rendering', url: 'https://dash.cloudflare.com/', instructions: 'Enable Browser Run on the intended account. Add CF_BROWSER_ACCOUNT_ID and a narrowly scoped CF_BROWSER_API_TOKEN (Browser Run Edit) to Pages Production. Add cloudflare to STUDIO_WEB_PROVIDERS and approved exact public hostnames to STUDIO_BROWSER_HOSTS, then redeploy Pages. Never share the token in chat.' },
  brave: { title: 'Set up Brave Search', url: 'https://api-dashboard.search.brave.com/', instructions: 'Check your search account allowance. Add BRAVE_SEARCH_API_KEY to Pages Production secrets, enable brave in STUDIO_WEB_PROVIDERS, and redeploy. Keep the secret out of chat.' },
  tavily: { title: 'Set up Tavily', url: 'https://app.tavily.com/', instructions: 'Check the account allowance. Add TAVILY_API_KEY to Pages Production secrets, enable tavily in STUDIO_WEB_PROVIDERS, and redeploy. Keep the secret out of chat.' },
  searchapi: { title: 'Set up SearchAPI.io', url: 'https://www.searchapi.io/dashboard', instructions: 'Use a SearchAPI.io account. Add SEARCHAPI_API_KEY to Pages Production secrets, enable searchapi in STUDIO_WEB_PROVIDERS, and redeploy. Keep the secret out of chat.' },
  jina: { title: 'Set up Jina search and reader', url: 'https://jina.ai/reader/', instructions: 'Check Jina account limits. Add JINA_API_KEY to Pages Production secrets, enable jina in STUDIO_WEB_PROVIDERS, and redeploy. Keep the secret out of chat.' },
  firecrawl: { title: 'Set up Firecrawl', url: 'https://www.firecrawl.dev/app', instructions: 'Check Firecrawl credits. Add FIRECRAWL_API_KEY to Pages Production secrets, enable firecrawl in STUDIO_WEB_PROVIDERS, and redeploy. Keep the secret out of chat.' },
} as const;
export type SetupProvider = keyof typeof SETUP_ACTIONS;
export const isSetupProvider = (value: unknown): value is SetupProvider => typeof value === 'string' && Object.hasOwn(SETUP_ACTIONS, value);
export interface Handoff { id: string; sessionId: string; provider: SetupProvider; title: string; url: string; instructions: string; status: 'waiting' | 'verified' | 'confirmed' | 'cancelled'; createdAt: string; expiresAt: string; checkedAt?: string; verification?: string }
export interface WebSnapshot { id: string; sessionId: string; url: string; provider: string; text: string; links: string[]; checkedAt: string; expiresAt: string }
const prefix = (owner: string, kind: string) => `ai-workflow:${owner.toLowerCase()}:${kind}:`;
export async function workflowItem<T extends { expiresAt: string }>(env: AiEnv, owner: string, kind: string, id: unknown): Promise<T | null> {
  if (!validId(id)) return null;
  const item = await getState<T>(env, prefix(owner, kind) + id);
  if (item && Date.parse(item.expiresAt) <= Date.now()) { await deleteState(env, prefix(owner, kind) + id); return null; }
  return item;
}
export async function workflowList<T extends { expiresAt: string }>(env: AiEnv, owner: string, kind: string): Promise<T[]> {
  if (!env.STUDIO_DB) return [];
  const rows = await env.STUDIO_DB.prepare('SELECT key, value FROM studio_state WHERE key LIKE ? ORDER BY updated_at DESC LIMIT 100').bind(prefix(owner, kind) + '%').all<{ key: string; value: string }>();
  const items: T[] = [];
  for (const row of rows.results ?? []) {
    try { const item = JSON.parse(row.value) as T; if (Date.parse(item.expiresAt) > Date.now() && items.length < 12) items.push(item); else await deleteState(env, row.key); } catch { await deleteState(env, row.key); }
  }
  return items;
}
export async function createHandoff(env: AiEnv, owner: string, sessionId: string, provider: SetupProvider): Promise<Handoff> {
  if (!env.STUDIO_DB || !validId(sessionId)) throw new Error('History storage and a valid conversation are required for a resumable handoff.');
  const items = await workflowList<Handoff>(env, owner, 'handoff');
  const existing = items.find(i => i.sessionId === sessionId && i.provider === provider && i.status === 'waiting');
  if (existing) return existing;
  if (items.length >= 10) throw new Error('Remove an older handoff before adding another.');
  const item: Handoff = { id: crypto.randomUUID(), sessionId, provider, ...SETUP_ACTIONS[provider], status: 'waiting', createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 86400000).toISOString() };
  await putState(env, prefix(owner, 'handoff') + item.id, item); return item;
}
export async function updateHandoff(env: AiEnv, owner: string, item: Handoff, operation: string): Promise<Handoff> {
  if (operation === 'cancel') item.status = 'cancelled';
  else if (operation === 'confirm') { item.status = 'confirmed'; item.verification = 'Owner reports this step is complete. Not independently verified.'; }
  else if (operation === 'check') {
    item.checkedAt = new Date().toISOString();
    item.status = 'waiting';
    const provider = item.provider;
    if (!webEnabled(env, provider) || !env[WEB_KEYS[provider]]?.trim()) item.verification = 'Key missing or provider not opted in on this Pages deployment. Redeploy after changing settings.';
    else {
      try {
        if (provider === 'cloudflare' || provider === 'firecrawl' || provider === 'jina') {
          const page = await renderedPage('https://developers.cloudflare.com/browser-run/', env, provider);
          if (!page.ok) throw new Error(page.error);
          item.status = 'verified'; item.verification = `${provider} retrieved readable content from a fixed public documentation URL at ${page.checkedAt}. This does not prove other account settings or websites work.`;
        } else {
          const results = await providerSearch(provider as SearchProvider, 'Cloudflare Browser Run documentation', env);
          if (!results.length) throw new Error('No usable search results');
          item.status = 'verified'; item.verification = `${provider} returned ${results.length} public search results. This does not prove other account settings or future availability.`;
        }
      } catch { item.verification = 'The live check did not succeed. Check the key, provider opt-in, exact browser hostname permission, allowance and provider dashboard. It is safe to retry later.'; }
    }
  } else throw new Error('Unsupported handoff operation.');
  await putState(env, prefix(owner, 'handoff') + item.id, item); return item;
}
export async function saveSnapshot(env: AiEnv, owner: string, item: Omit<WebSnapshot, 'id' | 'expiresAt'>): Promise<WebSnapshot> {
  if (!env.STUDIO_DB) throw new Error('D1 is required to share a page read with the assistant.');
  const old = await workflowList<WebSnapshot>(env, owner, 'snapshot');
  if (old.length >= 10) await deleteState(env, prefix(owner, 'snapshot') + old[old.length - 1].id);
  const snapshot: WebSnapshot = { ...item, text: item.text.slice(0, 16000), links: item.links.slice(0, 30), id: crypto.randomUUID(), expiresAt: new Date(Date.now() + 3600000).toISOString() };
  await putState(env, prefix(owner, 'snapshot') + snapshot.id, snapshot); return snapshot;
}
