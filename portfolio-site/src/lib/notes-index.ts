/**
 * The text of `src/content/notes/_index.generated.ts`.
 *
 * Two things generate this file: the build script (`scripts/generate-notes-index.mjs`,
 * which runs before every build and is checked in CI) and the Studio, when an
 * article is published. Both render it through this one function, so a file
 * written by a publish is byte-identical to the file the build would write. If
 * they could differ, every publish would be followed by a CI failure saying the
 * index is out of date.
 */

/** A file name that `import` can take as an identifier. */
export function moduleNameFor(slug: string): string {
  const name = slug.replace(/-([a-z0-9])/g, (_, character: string) => character.toUpperCase());
  // A slug starting with a digit would make an invalid identifier.
  return /^[0-9]/.test(name) ? `note${name.charAt(0).toUpperCase()}${name.slice(1)}` : name;
}

export function notesIndexSource(slugs: string[]): string {
  const sorted = [...slugs].sort();
  return `/**
 * GENERATED FILE — do not edit by hand.
 *
 * Written by \`scripts/generate-notes-index.mjs\` from the files in this folder.
 * Run \`node scripts/generate-notes-index.mjs\` after adding or removing an
 * article; \`npm run notes:check\` fails the build when this is out of date.
 */
${sorted.map((slug) => `import ${moduleNameFor(slug)} from './${slug}.json';`).join('\n')}

export const records = [
${sorted.map((slug) => `  ${moduleNameFor(slug)},`).join('\n')}
];
`;
}

/** The repository path of that generated file. */
export const NOTES_INDEX_PATH = 'portfolio-site/src/content/notes/_index.generated.ts';

/**
 * The index is a generated file, not a source of truth.
 *
 * That makes two things true, and they are why it is worth naming it here rather
 * than writing the path out again in each route: restoring an old copy of it is
 * always safe (the next build could regenerate a different one, and a stale copy
 * only ever lists files that are missing), and removing an article has to rewrite
 * it, or the build imports a record that is not there.
 */
export function isNotesIndexPath(path: string): boolean {
  return path === NOTES_INDEX_PATH;
}
