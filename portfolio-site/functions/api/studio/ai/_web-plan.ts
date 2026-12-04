/** Cheap deterministic intent hints, not a substitute for the model's tool plan.
 * Never submit an entire ambiguous/private prompt as a search query. */
export function webPlan(text: string, mode: 'auto' | 'on' | 'off') {
  if (mode === 'off') return { intent: 'off', reason: 'Public web tools disabled by the owner.', query: null };
  const clean = text.trim();
  if (/^(hi|hey|hello|thanks|thank you)[!.\s]*$/i.test(clean) || /^(rewrite|rephrase|translate|summarise|summarize)\b/i.test(clean) && !/https:\/\//.test(clean)) return { intent: 'local', reason: 'Conversation or supplied-text task. No public lookup is needed unless missing facts become relevant.', query: null };
  if (/\b(set ?up|configure|enable|connect|sign ?in|log ?in|dashboard|api key)\b/i.test(clean)) return { intent: 'setup', reason: 'Use current public documentation if needed. Request a fixed provider setup handoff for account-side actions; never ask for credentials in chat.', query: null };
  if (/https:\/\//i.test(clean)) return { intent: 'read', reason: 'Read the supplied public URL first. Render only if extraction is insufficient or the owner explicitly needs JavaScript-rendered content.', query: null };
  const explicit = /^(?:search|look up|browse)(?: the web)?(?: for)?\s+(.+)$/i.exec(clean)?.[1];
  const safe = explicit && explicit.length <= 180 && !/\b(my|our|private|repository|repo|portfolio|studio|memory|password|secret|token|key)\b|@|https?:|[\n{}<>]/i.test(explicit);
  if (safe) return { intent: 'search', reason: 'Explicit standalone public search topic.', query: explicit };
  if (mode === 'on' || /\b(latest|current|today|recent|prices?|pricing|research|sources|documentation|news|compare)\b/i.test(clean)) return { intent: 'research', reason: 'Current outside facts may be needed. The model should form a standalone public query, excluding private context, then request tools.', query: null };
  return { intent: 'auto', reason: 'Answer from supplied/site evidence when sufficient. Use shared public tools only to resolve a real evidence gap.', query: null };
}
