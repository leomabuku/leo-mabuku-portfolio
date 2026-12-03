import { currentMap } from './_live';
/**
 * What the assistant reads before it answers.
 *
 * The assistant used to know the site only through a pasted summary: the list of
 * projects and notes, and a list of routes. That is enough to write a status line
 * and not enough to answer "why is the contact form dropping submissions" — so the
 * answers to real questions about the code were guesses wearing a confident tone.
 *
 * This module gathers evidence first:
 *
 *   - the repository map, so a question's words become specific file paths
 *   - the text of the few files those paths point at
 *   - the real analytics report, in the period Leo asked about
 *
 * It is deliberately bounded. A question gets at most `MAX_FILES` files, each cut
 * to `MAX_FILE_CHARS`, and every file is labelled with its path and its exact
 * commit so a claim in the reply can be checked against what was actually read.
 *
 * Failure is reported, never hidden: if the map is missing or GitHub is
 * unreachable, the prompt says so and the reply has to say so too. An assistant
 * that silently answers from the summary after failing to read the code is worse
 * than one that admits it could not look.
 */

import { REPO } from '../_lib/github';
import type { StudioEnv } from '../_lib/session';
import { findFiles, type RepoFile, type RepoMap } from '../../../../src/lib/repo-map';
import { onRequestGet as analyticsGet } from '../analytics';
import { onRequestGet as searchConsoleGet } from '../search-console/index';

export interface EvidenceFile {
  path: string;
  /** Why this file was read, in a few words. */
  why: string;
  text: string;
  truncated: boolean;
}

export interface KnownRecommendation {
  title: string;
  status: string;
  reason?: string | null;
}

export interface Investigation {
  /** True when the repository map was available at all. */
  usedMap: boolean;
  commit: string | null;
  stale: boolean | null;
  staleReason: string | null;
  files: EvidenceFile[];
  /** What went wrong, in words the model can repeat to Leo. */
  problems: string[];
  /** The analytics report, already shaped by the analytics route. */
  analytics: unknown | null;
  analyticsDays: number | null;
  /** What has already been decided, so a completed idea is not suggested again. */
  recommendations: KnownRecommendation[];
  /**
   * Google Search Console, when the Studio is connected to it and the question is
   * about search. Kept in its own field so the two measurement systems cannot be
   * summed by accident, here or in the prompt.
   */
  searchConsole: unknown | null;
}

export interface InvestigateInput {
  question: string;
  /** True when the question is about measurement, so the report is worth reading. */
  wantsData: boolean;
  days?: number;
  env: StudioEnv;
  /** The caller's session cookie, forwarded to the analytics route. */
  cookie: string | null;
  authorization?: string | null;
  origin: string;
  /** Injectable for tests. */
  fetchImpl?: typeof fetch;
}

const MAX_FILES = 5;
const MAX_FILE_CHARS = 12000;
const TIMEOUT_MS = 6000;
const MAP_KEY = 'repo-map:v1';

/**
 * Questions about the site's performance, which need the analytics report rather
 * than a file.
 */
const DATA_WORDS =
  /\b(traffic|visitor|visit|analytics|pageview|page view|conversion|clicks?|ctr|impressions?|rank|ranking|search console|trend|growth|drop|spike|bounce|referr|source|audience|engagement|performance)\b/i;

export function wantsAnalytics(question: string): boolean {
  return DATA_WORDS.test(question);
}

/** The days window to use: 30 unless the question names a period. */
export function windowFor(question: string): number {
  const text = question.toLowerCase();
  if (/\b(year|12 months|annual)\b/.test(text)) return 365;
  if (/\b(quarter|90 days|three months|3 months)\b/.test(text)) return 90;
  if (/\b(week|7 days|seven days)\b/.test(text)) return 7;
  return 30;
}

async function readStoredMap(env: StudioEnv): Promise<{ map: RepoMap | null; problem: string | null }> {
  const db = env.STUDIO_DB;
  if (!db) return { map: null, problem: 'D1 is not bound, so repository maps cannot be cached across requests. Live GitHub checks can still run.' };
  try {
    const row = await db
      .prepare('SELECT value FROM studio_state WHERE key = ?')
      .bind(MAP_KEY)
      .first<{ value?: string }>();
    if (!row?.value) {
      return {
        map: null,
        problem:
          'No repository map has been built yet, so the code could not be looked up. Leo can build it in Studio, and until then answers about the code are limited to the published site summary.',
      };
    }
    return { map: JSON.parse(row.value) as RepoMap, problem: null };
  } catch {
    return { map: null, problem: 'The stored repository map could not be read, so no files were consulted.' };
  }
}

async function readFileAtCommit(
  path: string,
  commit: string,
  token: string | undefined,
  fetchImpl: typeof fetch
): Promise<string | null> {
  try {
    const res = await fetchImpl(`https://api.github.com/repos/${REPO}/contents/${path}?ref=${commit}`, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'Leo-Studio-Assistant',
        ...(token?.trim() ? { Authorization: `Bearer ${token.trim()}` } : {}),
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { content?: string };
    if (!data.content) return null;
    const binary = atob(data.content.replace(/\n/g, ''));
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  } catch {
    return null;
  }
}

/** Why a file matched, in the words the model will see next to its text. */
function whyFor(file: RepoFile): string {
  const bits: string[] = [file.kind];
  if (file.routes?.length) bits.push(`serves ${file.routes.join(', ')}`);
  if (file.tables?.length) bits.push(`touches ${file.tables.join(', ')}`);
  return bits.join(', ');
}

/**
 * Reads the evidence for one question.
 *
 * Never throws: a failure to read is a `problem` in the result, because the
 * assistant still has to answer and it has to be able to say what it could not see.
 */
export async function investigate(input: InvestigateInput): Promise<Investigation> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const problems: string[] = [];
  const files: EvidenceFile[] = [];
  let commit: string | null = null;
  let stale: boolean | null = null;
  let staleReason: string | null = null;
  let usedMap = false;

  const stored = await readStoredMap(input.env);
  const { map, problem } = await currentMap(input.env, stored.map, fetchImpl);
  if (problem) { problems.push(problem); stale = true; staleReason = problem; }
  else if (map) stale = false;
  if (stored.problem && (!map || !input.env.STUDIO_DB)) problems.push(stored.problem);

  if (map && Array.isArray(map.files)) {
    usedMap = true;
    commit = map.commit;
    // The map is measured against master by the repo-map route; here the honest
    // thing is to say the commit it describes and let the reply name it.
    const shortlist = findFiles(map, input.question, MAX_FILES);
    if (shortlist.length === 0) {
      problems.push('The repository map had no file matching this question, so nothing was read from GitHub.');
    }
    await Promise.all(shortlist.map(async (file) => {
      const text = await readFileAtCommit(file.path, map.commit, input.env.GITHUB_TOKEN, fetchImpl);
      if (text === null) {
        problems.push(`${file.path} could not be read from GitHub at ${map.commit.slice(0, 7)}.`);
        return;
      }
      files.push({
        path: file.path,
        why: whyFor(file),
        text: text.length > MAX_FILE_CHARS ? text.slice(0, MAX_FILE_CHARS) : text,
        truncated: text.length > MAX_FILE_CHARS,
      });
    }));
  }

  let recommendations: KnownRecommendation[] = [];
  if (input.env.STUDIO_DB) {
    try {
      const row = await input.env.STUDIO_DB.prepare('SELECT value FROM studio_state WHERE key = ?')
        .bind('studio-recommendations:v1')
        .first<{ value?: string }>();
      if (row?.value) {
        const parsed = JSON.parse(row.value) as { items?: Array<{ title?: unknown; status?: unknown; reason?: unknown }> };
        recommendations = (parsed.items ?? [])
          .filter((item) => typeof item.title === 'string' && typeof item.status === 'string')
          .slice(-60)
          .map((item) => ({
            title: String(item.title),
            status: String(item.status),
            reason: typeof item.reason === 'string' ? item.reason : null,
          }));
      }
    } catch {
      // A missing list only costs a repeated suggestion, which the save path then
      // refuses; it is not worth failing the answer over.
    }
  }

  let analytics: unknown | null = null;
  let analyticsDays: number | null = null;
  let searchConsole: unknown | null = null;

  if (input.wantsData && (input.cookie || input.authorization)) {
    analyticsDays = input.days ?? windowFor(input.question);
    try {
      const request = new Request(`${input.origin}/api/studio/analytics?days=${analyticsDays}`, {
        headers: { ...(input.cookie ? { cookie: input.cookie } : {}), ...(input.authorization ? { authorization: input.authorization } : {}) },
      });
      const res = await analyticsGet({ request, env: input.env } as never);
      if (res.ok) {
        analytics = await res.json();
      } else {
        problems.push(`The analytics report answered ${res.status}, so no measured numbers were available.`);
      }
    } catch {
      problems.push('The analytics report could not be produced, so no measured numbers were available.');
    }
  }

  // Search Console is only read when the question is about search, and only when
  // it is connected: the route answers 200 with `connected: false` otherwise, and
  // that answer is passed through rather than turned into empty numbers.
  if (input.wantsData && /search|google|query|queries|impression|ranking|position|seo|sitemap|index/i.test(input.question)) {
    try {
      const res = await searchConsoleGet({
        request: new Request(`${input.origin}/api/studio/search-console?days=${analyticsDays ?? 28}`, {
          headers: { ...(input.cookie ? { cookie: input.cookie } : {}), ...(input.authorization ? { authorization: input.authorization } : {}) },
        }),
        env: input.env,
      } as never);
      if (res.ok) searchConsole = await res.json();
    } catch {
      problems.push('Search Console could not be read for this question.');
    }
  }

  return { usedMap, commit, stale, staleReason, files, problems, analytics, analyticsDays, recommendations, searchConsole };
}

/**
 * The evidence, as a block of prompt text.
 *
 * Written to be quoted from: each file carries its path and commit, the analytics
 * carries its own period and definitions, and the problems are stated first so a
 * model that skims still sees what was missing.
 */
export function evidencePrompt(investigation: Investigation): string {
  const parts: string[] = ['\n\n## Evidence consulted for this request'];

  if (investigation.problems.length > 0) {
    parts.push(`Read failures and gaps (say these to Leo if they affect the answer):\n${investigation.problems.map((p) => `- ${p}`).join('\n')}`);
  }

  if (investigation.files.length > 0) {
    parts.push(
      `Repository files at commit ${investigation.commit?.slice(0, 7) ?? 'unknown'} — quote these paths exactly, and do not claim anything about a file that is not listed here:\n` +
        investigation.files
          .map(
            (file) =>
              `\n### ${file.path}\n(${file.why}${file.truncated ? '; truncated to the first 12,000 characters' : ''})\n\`\`\`\n${file.text}\n\`\`\``
          )
          .join('\n')
    );
  } else if (investigation.usedMap) {
    parts.push('No repository file was read for this request.');
  }

  if (investigation.analytics) {
    parts.push(
      `\n### Leo Studio analytics, last ${investigation.analyticsDays} days\nThis is this site's own visit data, measured by its own tracker. It is not Search Console data.\n\`\`\`json\n${JSON.stringify(investigation.analytics, null, 2)}\n\`\`\``
    );
  }

  if (investigation.searchConsole) {
    const sc = investigation.searchConsole as { connected?: boolean; message?: string; totals?: unknown };
    parts.push(
      sc.connected
        ? `\n### Google Search Console, separate from the analytics above\nMeasured by Google for queries that showed the site in search results. These are not visits to the site, must never be added to the analytics totals, and will not match them. Do not compare a Search Console click with a Leo Studio page view.\n\`\`\`json\n${JSON.stringify(
            investigation.searchConsole,
            null,
            2
          )}\n\`\`\``
        : `\n### Google Search Console\nNot available for this question. ${sc.message ?? 'It is not connected.'} Do not estimate search data.`
    );
  }

  if (investigation.recommendations.length > 0) {
    const decided = investigation.recommendations.filter((item) => item.status !== 'open');
    if (decided.length > 0) {
      parts.push(
        `\n### Recommendations already decided\nDo not propose these again, and do not propose a variation that would have the same effect. If one of them is the right answer, say it is already ${decided[0].status} and what happened.\n${decided
          .map((item) => `- [${item.status}] ${item.title}${item.reason ? ` — reason: ${item.reason}` : ''}`)
          .join('\n')}`
      );
    }
  }

  if (parts.length === 1) return '';
  parts.push(
    '\nUse this evidence as the basis of the answer. Where it does not cover the question, say what you could not see. Never fill a gap with something plausible.'
  );
  return parts.join('\n');
}

/**
 * A short public description of what was read, for the transcript.
 *
 * Leo should be able to see which files an answer stood on without reading the
 * prompt: a reply built on nothing looks exactly like a reply built on four files.
 */
export function describeInvestigation(investigation: Investigation): {
  files: Array<{ path: string; why: string; truncated: boolean }>;
  commit: string | null;
  usedMap: boolean;
  analytics: { days: number } | null;
  problems: string[];
  stale: boolean | null;
  checkedAt: string;
  recommendationsConsidered: number;
  searchConsole: boolean;
} {
  return {
    files: investigation.files.map((file) => ({ path: file.path, why: file.why, truncated: file.truncated })),
    commit: investigation.commit,
    usedMap: investigation.usedMap,
    analytics: investigation.analyticsDays === null ? null : { days: investigation.analyticsDays },
    problems: investigation.problems,
    stale: investigation.stale,
    checkedAt: new Date().toISOString(),
    recommendationsConsidered: investigation.recommendations.filter((item) => item.status !== 'open').length,
    searchConsole: Boolean(investigation.searchConsole),
  };
}
