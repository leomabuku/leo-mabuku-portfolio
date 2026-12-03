/**
 * The four ways to talk to the assistant, and what each one is allowed to do.
 *
 * The brief is explicit that read-only work must never silently become a
 * modification. That is a property of the system, not of the model's good
 * behaviour, so it is enforced in two places:
 *
 *   1. `modeFor` decides the mode from the request, and `modeRules` writes it into
 *      the prompt. A model that ignores the rules produces text, not a change,
 *      because...
 *   2. `modeAllowsChanges` is checked by `validateProposal` and by the publish
 *      route. A proposal in Research or Analysis mode is refused before a single
 *      byte reaches GitHub, whatever the model said.
 *
 * The modes:
 *
 *   research    Read the repository and answer questions. No proposal.
 *   analysis    Read, measure, and explain: analytics, SEO, technical state.
 *   planning    Produce a written plan with steps and risks. No file changes.
 *   implement   Propose file changes, which Leo reviews and approves separately.
 */

export type Mode = 'research' | 'analysis' | 'planning' | 'implement';

export interface ModeSpec {
  id: Mode;
  label: string;
  /** One line for the picker. */
  blurb: string;
  /** The mode's contract, appended to the system prompt. */
  rules: string;
  /** Whether a file-change proposal is even permitted. */
  changes: boolean;
  /** Whether the repository and analytics should be read before answering. */
  investigates: boolean;
}

export const MODES: ModeSpec[] = [
  {
    id: 'research',
    label: 'Research',
    blurb: 'Read the repository and answer. Cannot change anything.',
    changes: false,
    investigates: true,
    rules: `You are in RESEARCH mode, which Leo uses to ask a question and get it answered.
- Answer the question. That is the whole job. No preamble, no summary of what you are about to say.
- Quote the file path and the line or symbol you are relying on. If you have not read something, say so rather than describing what it probably contains.
- Do not write file contents, diffs or step-by-step instructions. Do not say "I can make this change" or offer to switch modes.
- If the honest answer is that something should change, end with "suggestions": up to three menu items Leo may pick from. Each is an offer that appears as a button, so it must be a complete, self-contained action, not a question back to him. Example: { "label": "Shorten the hero headline", "detail": "One sentence on what would change and why it helps.", "impact": "high"|"medium"|"low" }. Leave it empty when no change is warranted — an empty list is a valid and useful answer.
- Return "changes": [] always.`,
  },
  {
    id: 'analysis',
    label: 'Analysis',
    blurb: 'Read the data and the code, explain what it means. Cannot change anything.',
    changes: false,
    investigates: true,
    rules: `You are in ANALYSIS mode. You may read the repository and the analytics, and you explain what they mean.
- Every finding is structured: Observation, Evidence (the metric with its date range and source, or the file path with the line), Interpretation, Recommendation, Expected impact, Confidence and priority.
- Separate what was measured from what you think. A hypothesis is labelled a hypothesis.
- Clicks and impressions from Google Search Console are a different measurement system from Leo Studio's own visits. Never add them together and never present one as the other.
- If the data is too thin to support a conclusion, say that plainly instead of producing a confident one.
- Also return "findings": an array of the recommendations only, each { "title": the action in one sentence, "evidence": the metric, comparison, date range and source it rests on, "impact": "high"|"medium"|"low", "confidence": "high"|"medium"|"low" }. Leave it empty when there is nothing worth acting on, and never pad it to look useful.
- Do not repeat anything in "Recommendations already decided".
- Return "changes": [] always.`,
  },
  {
    id: 'planning',
    label: 'Planning',
    blurb: 'Work out the steps and the risks. Cannot change anything.',
    changes: false,
    investigates: true,
    rules: `You are in PLANNING mode. You work out how a job would be done, and you do not do it.
- Give numbered steps, each naming the file or route it touches, in the order they must happen.
- Name the risks, the things that could break, how each step is verified, and what would need Leo's approval (a deploy, a secret, a DNS record, a Google authorisation).
- Do not write file contents. A step says what changes, not the whole new file.
- Return "changes": [] always.`,
  },
  {
    id: 'implement',
    label: 'Implementation',
    blurb: 'Propose file changes for Leo to review and publish.',
    changes: true,
    investigates: true,
    rules: `You are in IMPLEMENTATION mode. You may propose complete file changes.
- Propose the smallest set of files that does the job, written whole, never as a diff or a fragment.
- Every change is a proposal. Nothing is published by you: Leo reviews it and publishes it himself, and that path is undoable.
- For any change to something a visitor sees — a page, a wording change, a project record, an article, the hero, a note — also return "preview": the *route* that would show it and the field values that would change. Example: { "route": "/", "fields": [{ "label": "Hero headline", "before": "the current words", "after": "the proposed words" }] }. The Studio opens the real page beside the change, so Leo sees the effect rather than reading a diff. Omit it for changes no visitor can see.
- If the job needs a code path you are not allowed to write, say which one and why, and propose nothing for it.
- Ground every claim about the current code in what you actually read. Do not describe a file from memory.`,
  },
];

export function isMode(value: unknown): value is Mode {
  return typeof value === 'string' && MODES.some((mode) => mode.id === value);
}

export function modeSpec(mode: Mode): ModeSpec {
  return MODES.find((entry) => entry.id === mode) ?? MODES[0];
}

/**
 * Whether a proposal may exist at all in this mode.
 *
 * Called by the validator, so a model that answers Implementation-shaped JSON in
 * Research mode gets an empty set of changes rather than a publishable proposal.
 */
export function modeAllowsChanges(mode: Mode): boolean {
  return modeSpec(mode).changes;
}

/** The mode rules, as one block appended to the system prompt. */
export function modeRules(mode: Mode): string {
  return `\n\n## Mode\n${modeSpec(mode).rules}`;
}

/**
 * Words that ask for a change, used only to *warn*, never to decide.
 *
 * A request phrased as an edit arriving in Research mode is almost always Leo
 * having forgotten which mode he is in. The right response is to answer the
 * question and tell him, not to switch modes on his behalf.
 */
const CHANGE_WORDS = /\b(add|create|write|draft|change|update|replace|remove|delete|rename|rewrite|fix|edit|apply)\b/i;

export function looksLikeChangeRequest(text: string): boolean {
  return CHANGE_WORDS.test(text);
}

/**
 * A note to attach to the reply when the mode and the request disagree.
 *
 * Null when they agree, so the common case adds nothing to the transcript.
 */
export function modeMismatch(mode: Mode, request: string): string | null {
  if (modeSpec(mode).changes) return null;
  if (!looksLikeChangeRequest(request)) return null;
  return `This request sounds like a change, and the assistant is in ${modeSpec(mode).label} mode, where it cannot change anything. Switch to Implementation to propose the edit.`;
}


/** Auto is conservative: discussing a change is not permission to implement it.
 * Explicit picks always win. This rule router is inspectable, not an LLM guess. */
export function resolveMode(requested: unknown, text: string): { mode: Mode; automatic: boolean; reason: string } {
  if (isMode(requested)) return { mode: requested, automatic: false, reason: 'You selected this mode.' };
  const t = text.trim().toLowerCase();
  let mode: Mode = 'research';
  let reason = 'Answering a question without proposing file changes.';
  if (/\b(plan|roadmap|milestones?|steps|approach|before (we|you)|how (would|could|should)|how to)\b/.test(t)) {
    mode = 'planning'; reason = 'The request asks for an approach or sequence of work.';
  } else if (/\b(analy[sz]e|audit|review|recommend|recommendations?|compare|evaluate|why|improve|improvements?|traffic|analytics|seo|performance)\b/.test(t)) {
    mode = 'analysis'; reason = 'The request asks for evaluation, evidence or recommendations.';
  } else if (!/\b(don.t|do not|without|should|could|would|can you explain)\b/.test(t) &&
    /^(please\s+)?(can you\s+|could you\s+)?(add|create|write|draft|make|change|update|replace|remove|delete|rename|rewrite|fix|edit|implement|build|apply)\b/.test(t)) {
    mode = 'implement'; reason = 'The request directly asks to prepare a change; publishing still requires approval.';
  }
  return { mode, automatic: true, reason };
}
