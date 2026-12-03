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
 */
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const NOTES_DIR = join(process.cwd(), 'src', 'content', 'notes');
const OUT = join(NOTES_DIR, '_index.generated.ts');
const CHECK = process.argv.includes('--check');

/** Files that are not articles: the generated list itself. */
const RESERVED = new Set(['_index.generated.ts']);

const slugs = (await readdir(NOTES_DIR))
  .filter((name) => name.endsWith('.json') && !RESERVED.has(name) && !name.startsWith('.'))
  .map((name) => name.replace(/\.json$/, ''))
  .sort();

const contents = `/**
 * GENERATED FILE — do not edit by hand.
 *
 * Written by \`scripts/generate-notes-index.mjs\` from the files in this folder.
 * Run \`node scripts/generate-notes-index.mjs\` after adding or removing an
 * article; \`npm run notes:check\` fails the build when this is out of date.
 */
${slugs.map((slug) => `import ${slug.replace(/-([a-z0-9])/g, (_, c) => c.toUpperCase())} from './${slug}.json';`).join('\n')}

export const records = [
${slugs.map((slug) => `  ${slug.replace(/-([a-z0-9])/g, (_, c) => c.toUpperCase())},`).join('\n')}
];
`;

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
