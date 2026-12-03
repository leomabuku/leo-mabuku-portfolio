/** Documented strengths, not benchmark predictions. See docs/STUDIO_AI_RESEARCH.md.
 * Rank only after cost, modality, context and tier gates. */
export type Intent = 'coding' | 'reasoning' | 'writing' | 'retrieval' | 'chat' | 'vision';
const STRENGTHS: Record<string, Partial<Record<Intent, number>>> = {
  'workers-llama-70b': { writing: 8, retrieval: 7, chat: 8 },
  'workers-gpt-oss-20b': { reasoning: 7, chat: 8, coding: 6 },
  'workers-gpt-oss-120b': { reasoning: 10, coding: 9, retrieval: 8 },
  'workers-llama-4-scout': { vision: 8, retrieval: 8, writing: 7, chat: 7 },
  'workers-vision-11b': { vision: 6 },
  'workers-glm-4.7-flash': { coding: 8, reasoning: 8, writing: 8, retrieval: 8 },
  'workers-qwen3-coder': { coding: 10, reasoning: 6 },
  'workers-mistral-small': { vision: 8, writing: 8, retrieval: 7 },
  'groq-gpt-oss-120b': { reasoning: 10, coding: 9, retrieval: 8 },
  'groq-gpt-oss-20b': { chat: 10, reasoning: 7, writing: 6 },
  'gemini-flash': { coding: 9, reasoning: 9, vision: 10, writing: 9, retrieval: 9 },
  'gemini-flash-lite': { chat: 9, vision: 8, writing: 8, retrieval: 8 },
  'nvidia-nemotron-ultra': { reasoning: 10, coding: 9, retrieval: 9 },
  'nvidia-glm-flash': { coding: 9, reasoning: 8, vision: 9 },
  'nvidia-nemotron-lightning': { chat: 9, coding: 7, retrieval: 7 },
  'sambanova-llama-70b': { writing: 8, retrieval: 7, chat: 8 },
  'sambanova-deepseek-v31': { coding: 8, reasoning: 8 },
  'cohere-command-a-plus': { retrieval: 10, reasoning: 8, writing: 8, vision: 9 },
  'cohere-command-a': { retrieval: 9, writing: 7 },
  'mistral-small': { vision: 8, writing: 8, retrieval: 8 },
  'openrouter-free': { chat: 5, retrieval: 5 },
  'openrouter-gemma': { vision: 9, reasoning: 8, writing: 8, coding: 8 },
};
export function capabilityScore(id: string, intent: Intent): number {
  return STRENGTHS[id]?.[intent] ?? 4;
}
