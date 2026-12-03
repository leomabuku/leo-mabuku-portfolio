/**
 * Generates the list of article files.
 *
 * Why a generated file rather than `import.meta.glob`: the glob is an Astro/Vite
 * transform. It exists when Astro builds the site, and it does not exist when
 * Cloudflare bundles `functions/`, where a plain bundler leaves it as
 * `undefined` and calling it throws. That threw in every Studio API route,
 * because the article data is read there too.
 *
 * The generated file is a plain list of static imports, which works in all three
 * places the articles are read: the Astro build, the Functions bundle, and
 * `vitest`. It is committed, so a clean checkout builds without running this
 * script first, and CI runs it in `--check` mode so a forgotten article cannot
 * quietly go missing from the site.
 *
 *   node scripts/generate-notes-index.mjs           rewrite the file
 *   node scripts/generate-notes-index.mjs --check   fail if it is out of date
 *
 * The text itself is built by `src/lib/notes-index.ts`, which the Studio's
 * publish path imports too. One renderer, so the file a publish writes is the
 * file this script would write.
 */
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { notesIndexSource } from '../src/lib/notes-index.ts';

const NOTES_DIR = join(process.cwd(), 'src', 'content', 'notes');
const OUT = join(NOTES_DIR, '_index.generated.ts');
const CHECK = process.argv.includes('--check');

/** Files that are not articles. */
const RESERVED = new Set(['_index.generated.ts']);

const slugs = (await readdir(NOTES_DIR))
  .filter((name) => name.endsWith('.json') && !RESERVED.has(name) && !name.startsWith('.'))
  .map((name) => name.replace(/\.json$/, ''));

const contents = notesIndexSource(slugs);

let existing = '';
try {
  existing = await readFile(OUT, 'utf8');
} catch {
  existing = '';
}

if (existing === contents) {
  console.log(`✔ ${slugs.length} article files, index already up to date`);
  process.exit(0);
}

if (CHECK) {
  console.error(
    `✘ src/content/notes/_index.generated.ts is out of date.\n  Run: node scripts/generate-notes-index.mjs`
  );
  process.exit(1);
}

await writeFile(OUT, contents, 'utf8');
console.log(`✔ wrote the list of ${slugs.length} article files`);
