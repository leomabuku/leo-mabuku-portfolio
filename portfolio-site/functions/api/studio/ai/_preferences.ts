import type { AiEnv } from './_lib';
import { getState, putState, listMemory, memoryKey, type MemoryItem } from './_memory';
export const preferencePolicyKey = (owner: string) => `ai-preference-policy:${owner.toLowerCase()}`;
const ignoredKey = (owner: string) => `ai-preference-ignored:${owner.toLowerCase()}`;
export const normalizedPreference = (text: string) => text.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
/** Deliberately learn stated working/style preferences, not personal attributes,
 * site facts, page instructions, pasted files, secrets or model guesses. */
export function extractPreference(message: string): { text: string; category: string } | null {
  if (message.length > 2000 || /```|https?:|@|password|api.?key|secret|token|medical|religio|politic|health|salary|address|phone|\d{6}|(?:sk-|ghp_|github_pat_|AIza)[a-z0-9_-]+|[a-z0-9_+=-]{32,}|diabet|pregnan|sexual|gender|ethnic|race|disab|diagnos|depress/i.test(message)) return null;
  const sentence = message.trim().split(/[\n.!?]+/)[0].split(/\b(?:because|since|as i|my family|my partner)\b/i)[0].trim();
  if (!sentence || !( /^(?:i prefer|i like|i want (?:you|your responses)|please (?:always )?use|always (?:use|keep|explain)|from now on|remember (?:that )?i prefer)\b/i.test(sentence))) return null;
  if (sentence.length > 240 || /[<>"`]|\b(this (?:page|file|project|task)|for now|just this|example|quoted|says)\b/i.test(message)) return null;
  const categories: Array<[string, RegExp]> = [
    ['language', /\b(british|american|english|french|spanish|tonga|language)\b/i],
    ['length', /\b(concise|brief|detailed|short|thorough|length)\b/i],
    ['tone', /\b(tone|plain (?:english|language)|formal|casual|first.person|em dashes|jargon)\b/i],
    ['appearance', /\b(theme|dark|light|grey|gray|colour|color|layout)\b/i],
    ['workflow', /\b(preview|tests?|testing|explain|step.by.step|code examples|trade.offs)\b/i],
  ];
  const category = categories.find(([, pattern]) => pattern.test(sentence))?.[0];
  return category ? { text: sentence, category } : null;
}
export async function forgetLearned(env: AiEnv, owner: string, item: MemoryItem): Promise<void> {
  if (item.source !== 'learned') return;
  const ignored = await getState<string[]>(env, ignoredKey(owner)) ?? [];
  await putState(env, ignoredKey(owner), [...new Set([...ignored, normalizedPreference(item.text)])].slice(-100));
}
export async function learnPreference(env: AiEnv, owner: string, message: string): Promise<MemoryItem | null> {
  if (!env.STUDIO_DB) return null;
  const policy = await getState<{ learning?: boolean }>(env, preferencePolicyKey(owner));
  if (policy?.learning === false) return null;
  const candidate = extractPreference(message);
  if (!candidate) return null;
  const normalized = normalizedPreference(candidate.text);
  const ignored = await getState<string[]>(env, ignoredKey(owner)) ?? [];
  if (ignored.includes(normalized)) return null;
  const items = await listMemory(env, owner);
  if (items.some(item => normalizedPreference(item.text) === normalized)) return null;
  const existing = items.find(item => item.kind === 'preference' && item.source === 'learned' && item.category === candidate.category);
  if (!existing && (items.length >= 40 || items.filter(i => i.source === 'learned').length >= 20)) return null;
  const item: MemoryItem = { id: existing?.id ?? crypto.randomUUID(), kind: 'preference', text: candidate.text, category: candidate.category,
    source: 'learned', evidence: candidate.text, updatedAt: new Date().toISOString() };
  await putState(env, memoryKey(owner, item.id), item);
  return item;
}
