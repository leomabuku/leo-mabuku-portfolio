/**
 * The repository map.
 *
 * The assistant has to answer questions about this codebase, and it cannot be
 * given the whole repository in a prompt: it is far too large, most of it is
 * irrelevant to any one question, and a model that is handed everything tends to
 * answer from the part it happened to read first.
 *
 * So: build an index of paths and extracted facts from GitHub's tree API (one
 * request for every path in the repository), store it, and let the assistant
 * fetch only the files a question needs.
 *
 * What is extracted is deliberately shallow and static — routes, endpoints, table
 * names, imports, exports. A real parser would mean a build step and a dependency;
 * regexes over the files that matter answer the questions being asked ("what
 * happens when the contact form is submitted", "which file owns the analytics
 * queries") accurately enough, and when they are wrong they are wrong in the
 * direction of showing a file the reader can then open.
 *
 * Everything here is pure: it takes file text and returns facts. The fetching and
 * storing live in the route, so this can be tested without a network.
 */

export type FileKind =
  | 'page'
  | 'endpoint'
  | 'component'
  | 'layout'
  | 'lib'
  | 'script'
  | 'data'
  | 'style'
  | 'test'
  | 'config'
  | 'doc'
  | 'asset'
  | 'other';

export interface RepoFile {
  path: string;
  kind: FileKind;
  bytes: number;
  /** One line saying what this file is, derived from its own contents or path. */
  note?: string;
  /** Facts extracted from the text, only for files that were read. */
  exports?: string[];
  imports?: string[];
  /** API routes this file serves, e.g. "/api/studio/analytics". */
  routes?: string[];
  /** Table names it reads or writes. */
  tables?: string[];
}

export interface RepoMap {
  /** The commit this describes. A map is stale when head is not this. */
  commit: string;
  builtAt: string;
  files: RepoFile[];
  /** Counts by kind, so a summary can be produced without walking the list. */
  counts: Record<string, number>;
}

/** Files not worth indexing: generated output, dependencies, binary assets. */
const IGNORE = [
  /^node_modules\//,
  /^dist\//,
  /^\.astro\//,
  /^\.wrangler\//,
  /^coverage\//,
  /^leo-studio-android\//,
  /^linkedin\//,
  /^ui-directions\//,
  /\.(png|jpe?g|webp|avif|gif|ico|svg|pdf|woff2?|ttf|mp4|zip|apk)$/i,
  /package-lock\.json$/,
];

/** The part of the repository this site is. */
const SITE_ROOT = 'portfolio-site/';

export function shouldIndex(path: string): boolean {
  if (!path.startsWith(SITE_ROOT)) return false;
  const rest = path.slice(SITE_ROOT.length);
  return !IGNORE.some((pattern) => pattern.test(rest));
}

/**
 * What kind of thing a path is.
 *
 * Ordered so the most specific rule wins: an endpoint inside `functions/api` is an
 * endpoint even though it is also a `.ts` file, and a page is a page even though
 * it is under `src/`.
 */
export function kindOf(path: string): FileKind {
  const rest = path.startsWith(SITE_ROOT) ? path.slice(SITE_ROOT.length) : path;

  if (/^functions\/api\/.*\.ts$/.test(rest)) return 'endpoint';
  if (/^src\/pages\/.*\.(astro|ts|md|mdx)$/.test(rest)) return 'page';
  if (/^src\/layouts\//.test(rest)) return 'layout';
  if (/^src\/components\//.test(rest)) return 'component';
  if (/^src\/content\//.test(rest)) return 'data';
  if (/^src\/data\//.test(rest)) return 'data';
  if (/^src\/lib\//.test(rest)) return 'lib';
  if (/^src\/scripts\//.test(rest)) return 'script';
  if (/\.(css|scss)$/.test(rest)) return 'style';
  if (/^scripts\/.*\.test\.(ts|mjs)$/.test(rest) || /\.test\.(ts|mjs)$/.test(rest)) return 'test';
  if (/^(package\.json|astro\.config|tsconfig|wrangler|vitest\.config)/.test(rest)) return 'config';
  if (/^db\//.test(rest)) return 'config';
  if (/^\.github\//.test(rest)) return 'config';
  if (/\.md$/.test(rest)) return 'doc';
  if (/^public\//.test(rest)) return 'asset';
  return 'other';
}

/**
 * The route a page file serves.
 *
 * Astro's file routing, including the dynamic segment, which is reported as the
 * pattern it is rather than guessed into a concrete URL.
 */
export function routeForPage(path: string): string | null {
  const rest = path.startsWith(SITE_ROOT) ? path.slice(SITE_ROOT.length) : path;
  const match = /^src\/pages\/(.+)\.(astro|ts|md|mdx)$/.exec(rest);
  if (!match) return null;
  let route = `/${match[1]}`;
  route = route.replace(/\/index$/, '/');
  if (!route.endsWith('/')) route += '/';
  return route.replace(/\[([^\]]+)\]/g, ':$1');
}

/**
 * The endpoint a Functions file serves.
 *
 * Cloudflare Pages maps `functions/api/studio/analytics.ts` to
 * `/api/studio/analytics`, and `index.ts` to the directory itself.
 */
export function routeForEndpoint(path: string): string | null {
  const rest = path.startsWith(SITE_ROOT) ? path.slice(SITE_ROOT.length) : path;
  const match = /^functions\/(.+)\.ts$/.exec(rest);
  if (!match) return null;
  let route = `/${match[1]}`;
  route = route.replace(/\/index$/, '');
  return route || '/';
}

/** Every `export` name in a module, including `export const`, `function`, `type`. */
export function exportsOf(text: string): string[] {
  const names = new Set<string>();
  for (const match of text.matchAll(/export\s+(?:async\s+)?(?:const|let|var|function|class|interface|type)\s+([A-Za-z_$][\w$]*)/g)) {
    names.add(match[1]);
  }
  // `export { a, b as c }`
  for (const match of text.matchAll(/export\s*\{([^}]+)\}/g)) {
    for (const part of match[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/).pop()?.trim();
      if (name && /^[A-Za-z_$][\w$]*$/.test(name)) names.add(name);
    }
  }
  return [...names].sort();
}

/** Relative imports, which are the ones that describe coupling inside the repo. */
export function importsOf(text: string): string[] {
  const paths = new Set<string>();
  for (const match of text.matchAll(/from\s+['"](\.[^'"]+)['"]/g)) paths.add(match[1]);
  for (const match of text.matchAll(/import\s*\(\s*['"](\.[^'"]+)['"]\s*\)/g)) paths.add(match[1]);
  for (const match of text.matchAll(/@import\s+['"]([^'"]+)['"]/g)) paths.add(match[1]);
  return [...paths].sort();
}

/**
 * Table names a module touches.
 *
 * Matched against the schema, not guessed: a name only counts if it is in the
 * list of tables the repository actually declares. That way a variable called
 * `projects` in a loop is not mistaken for a table.
 */
export function tablesOf(text: string, knownTables: string[]): string[] {
  const found = new Set<string>();
  for (const table of knownTables) {
    const pattern = new RegExp(`\\b(?:FROM|INTO|UPDATE|JOIN)\\s+${table}\\b`, 'i');
    if (pattern.test(text)) found.add(table);
  }
  return [...found].sort();
}

/** Every table the schema file declares. */
export function tablesInSchema(sql: string): string[] {
  const tables = new Set<string>();
  for (const match of sql.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z_][\w]*)/gi)) {
    tables.add(match[1]);
  }
  return [...tables].sort();
}

/**
 * How much text is worth reading to extract facts.
 *
 * A 300 KB data file has no useful imports and costs a request to read; the map
 * records the path and its size, and the assistant can fetch it if a question is
 * actually about its contents.
 */
export const MAX_INDEX_BYTES = 120_000;

const TEXT_EXTENSIONS = /\.(ts|tsx|mts|js|mjs|astro|json|css|sql|md|yml|yaml|txt)$/i;

export function isReadable(path: string): boolean {
  return TEXT_EXTENSIONS.test(path);
}

/**
 * Builds the map from a tree listing plus whatever file texts were read.
 *
 * Pure: the caller decides which files are worth reading. The map is complete for
 * paths either way, so a question about "where is X" is answerable even for a file
 * whose contents were not read — the answer is the path, and the assistant then
 * fetches it.
 */
export function buildRepoMap(input: {
  commit: string;
  builtAt: string;
  tree: Array<{ path: string; size?: number }>;
  /** File text, keyed by path. Absent files are indexed by path only. */
  texts?: Record<string, string>;
  /** The schema's SQL, if it was read, so table names can be recognised. */
  schemaSql?: string;
}): RepoMap {
  const knownTables = input.schemaSql ? tablesInSchema(input.schemaSql) : [];
  const files: RepoFile[] = [];
  const counts: Record<string, number> = {};

  for (const entry of input.tree) {
    if (!shouldIndex(entry.path)) continue;
    const kind = kindOf(entry.path);
    const text = input.texts?.[entry.path];

    const file: RepoFile = { path: entry.path, kind, bytes: entry.size ?? 0 };
    const route = kind === 'page' ? routeForPage(entry.path) : kind === 'endpoint' ? routeForEndpoint(entry.path) : null;
    if (route) file.routes = [route];

    if (text !== undefined) {
      if (/\.(ts|tsx|mts|js|mjs|astro)$/.test(entry.path)) {
        const exports = exportsOf(text);
        const imports = importsOf(text);
        if (exports.length) file.exports = exports;
        if (imports.length) file.imports = imports;
      }
      const tables = tablesOf(text, knownTables);
      if (tables.length) file.tables = tables;
    }

    counts[kind] = (counts[kind] ?? 0) + 1;
    files.push(file);
  }

  files.sort((a, b) => a.path.localeCompare(b.path));
  return { commit: input.commit, builtAt: input.builtAt, files, counts };
}

/**
 * Files whose relevance to a question is worth reporting, best first.
 *
 * A deliberately plain scorer: a path segment match outranks a name match, and an
 * exact filename match outranks both. It is used as a shortlist for the assistant
 * to look at, not as an answer, so being generous is fine and being silent is not.
 */
export function findFiles(map: Pick<RepoMap, 'files'>, query: string, limit = 12): RepoFile[] {
  const terms = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((term) => term.length > 2);

  if (terms.length === 0) return [];

  const scored = map.files.map((file) => {
    const path = file.path.toLowerCase();
    let score = 0;
    for (const term of terms) {
      if (path.split('/').pop()?.startsWith(term)) score += 6;
      if (path.includes(`/${term}/`)) score += 4;
      if (path.includes(term)) score += 2;
      if (file.exports?.some((name) => name.toLowerCase().includes(term))) score += 3;
      if (file.routes?.some((route) => route.toLowerCase().includes(term))) score += 3;
      if (file.tables?.some((table) => table.toLowerCase().includes(term))) score += 3;
    }
    return { file, score };
  });

  return scored
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.file.path.localeCompare(b.file.path))
    .slice(0, limit)
    .map((entry) => entry.file);
}

/**
 * A compact description of the map for a prompt.
 *
 * Counts and the top-level shape, not the file list: the list is what the
 * search tool is for, and pasting it would use the context the brief says not to
 * waste.
 */
export function describeRepoMap(map: RepoMap): string {
  const byKind = Object.entries(map.counts)
    .sort((a, b) => b[1] - a[1])
    .map(([kind, count]) => `${kind} ${count}`)
    .join(', ');
  return `${map.files.length} files at commit ${map.commit.slice(0, 7)} (${byKind}). Built ${map.builtAt}.`;
}
