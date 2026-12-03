/**
 * The repository map, tested against real file text.
 *
 * The point of the map is that the assistant stops guessing about this codebase,
 * so the tests use the actual paths and actual source shapes from this repository
 * rather than invented fixtures: if a route or a table name is extracted wrongly,
 * an answer about the site would be wrong in the same way.
 */

import { describe, expect, it } from 'vitest';
import {
  buildRepoMap,
  describeRepoMap,
  exportsOf,
  findFiles,
  importsOf,
  isReadable,
  kindOf,
  MAX_INDEX_BYTES,
  routeForEndpoint,
  routeForPage,
  shouldIndex,
  tablesInSchema,
  tablesOf,
} from '../src/lib/repo-map';

const SITE = 'portfolio-site/';

describe('what is indexed and what it is', () => {
  it('indexes the site and ignores generated output, dependencies and binaries', () => {
    expect(shouldIndex(`${SITE}src/pages/index.astro`)).toBe(true);
    expect(shouldIndex(`${SITE}functions/api/track.ts`)).toBe(true);
    expect(shouldIndex(`${SITE}node_modules/astro/index.js`)).toBe(false);
    expect(shouldIndex(`${SITE}dist/index.html`)).toBe(false);
    expect(shouldIndex(`${SITE}public/images/portrait.webp`)).toBe(false);
    expect(shouldIndex('leo-studio-android/app/Main.kt')).toBe(false);
    expect(shouldIndex('README.md')).toBe(false);
  });

  it('names the kind of file, most specific rule first', () => {
    expect(kindOf(`${SITE}src/pages/notes/[slug].astro`)).toBe('page');
    expect(kindOf(`${SITE}functions/api/studio/analytics.ts`)).toBe('endpoint');
    expect(kindOf(`${SITE}src/components/SiteHeader.astro`)).toBe('component');
    expect(kindOf(`${SITE}src/layouts/Base.astro`)).toBe('layout');
    expect(kindOf(`${SITE}src/lib/events.ts`)).toBe('lib');
    expect(kindOf(`${SITE}src/scripts/studio-analytics.ts`)).toBe('script');
    expect(kindOf(`${SITE}src/content/notes/tongalang.json`)).toBe('data');
    expect(kindOf(`${SITE}src/styles/studio.css`)).toBe('style');
    expect(kindOf(`${SITE}scripts/studio-analytics.test.ts`)).toBe('test');
    expect(kindOf(`${SITE}db/schema.sql`)).toBe('config');
  });

  it('turns page files into the routes they serve, dynamic segments included', () => {
    expect(routeForPage(`${SITE}src/pages/index.astro`)).toBe('/');
    expect(routeForPage(`${SITE}src/pages/work/index.astro`)).toBe('/work/');
    expect(routeForPage(`${SITE}src/pages/notes/[slug].astro`)).toBe('/notes/:slug/');
    expect(routeForPage(`${SITE}src/pages/about.astro`)).toBe('/about/');
    expect(routeForPage(`${SITE}src/data/profile.json`)).toBeNull();
  });

  it('turns Functions files into the endpoints Cloudflare serves', () => {
    expect(routeForEndpoint(`${SITE}functions/api/track.ts`)).toBe('/api/track');
    expect(routeForEndpoint(`${SITE}functions/api/studio/analytics.ts`)).toBe('/api/studio/analytics');
    expect(routeForEndpoint(`${SITE}functions/api/studio/schema/index.ts`)).toBe('/api/studio/schema');
    expect(routeForEndpoint(`${SITE}src/pages/index.astro`)).toBeNull();
  });
});

describe('facts extracted from source text', () => {
  it('finds exported values, functions and types', () => {
    const text = `
      export const REPO = 'leomabuku/leo-mabuku-portfolio';
      export interface CredentialCheck { valid: boolean }
      export type FileKind = 'page' | 'api';
      export async function checkPublishingCredentials() {}
      export class Thing {}
      const helper = 1;
      export { helper as sharedHelper };
    `;
    expect(exportsOf(text)).toEqual([
      'CredentialCheck',
      'FileKind',
      'REPO',
      'Thing',
      'checkPublishingCredentials',
      'sharedHelper',
    ]);
  });

  it('finds relative imports only, since those are the couplings that matter', () => {
    const text = `
      import type { StudioEnv } from './_lib/session';
      import { jsonResponse } from '../lib/http';
      import external from 'astro:content';
      const lazy = () => import('../../src/lib/events');
    `;
    expect(importsOf(text)).toEqual(['../../src/lib/events', '../lib/http', './_lib/session']);
  });

  it('reads the tables a module touches, matched against the schema not guessed', () => {
    const sql = `
      CREATE TABLE IF NOT EXISTS visit_events (id INTEGER PRIMARY KEY);
      CREATE TABLE studio_state (key TEXT PRIMARY KEY);
      create table if not exists notes (slug text);
    `;
    const tables = tablesInSchema(sql);
    expect(tables).toEqual(['notes', 'studio_state', 'visit_events']);

    const endpoint = `
      await db.prepare("SELECT COUNT(*) FROM visit_events").bind().all();
      await db.prepare('SELECT value FROM studio_state WHERE key = ?').bind(key).first();
      const projects = [1, 2, 3];
    `;
    // `projects` is a variable here, not a table, and is not in the schema.
    expect(tablesOf(endpoint, tables)).toEqual(['studio_state', 'visit_events']);
  });

  it('only calls a file readable if its text can be indexed', () => {
    expect(isReadable(`${SITE}src/lib/events.ts`)).toBe(true);
    expect(isReadable(`${SITE}db/schema.sql`)).toBe(true);
    expect(isReadable(`${SITE}public/images/portrait.webp`)).toBe(false);
  });
});

describe('the map as a whole', () => {
  const tree = [
    { path: `${SITE}src/pages/index.astro`, size: 4000 },
    { path: `${SITE}src/pages/notes/[slug].astro`, size: 3000 },
    { path: `${SITE}functions/api/track.ts`, size: 5000 },
    { path: `${SITE}functions/api/studio/analytics.ts`, size: 12000 },
    { path: `${SITE}src/lib/events.ts`, size: 6000 },
    { path: `${SITE}db/schema.sql`, size: 1500 },
    { path: `${SITE}public/images/portrait.webp`, size: 90000 },
    { path: `${SITE}node_modules/astro/index.js`, size: 500 },
  ];

  const texts: Record<string, string> = {
    [`${SITE}db/schema.sql`]: 'CREATE TABLE visit_events (id INTEGER PRIMARY KEY); CREATE TABLE studio_state (key TEXT);',
    [`${SITE}functions/api/studio/analytics.ts`]:
      "import { jsonResponse } from '../_lib/session';\nexport async function onRequestGet() { await db.prepare('SELECT * FROM visit_events').all(); }",
    [`${SITE}src/lib/events.ts`]: 'export const EVENT_TYPES = [];\nexport function classifySource() {}',
  };

  const map = buildRepoMap({
    commit: 'abcdef1234567890',
    builtAt: '2026-12-02T10:00:00.000Z',
    tree,
    texts,
    // Without the schema, no table name can be recognised — which is the point of
    // passing it: tables are confirmed, never inferred from a variable name.
    schemaSql: texts[`${SITE}db/schema.sql`],
  });

  it('keeps every indexable path, even the ones whose text was not read', () => {
    const paths = map.files.map((file) => file.path);
    expect(paths).toContain(`${SITE}src/pages/index.astro`);
    expect(paths).toContain(`${SITE}src/pages/notes/[slug].astro`);
    expect(paths).not.toContain(`${SITE}public/images/portrait.webp`);
    expect(paths).not.toContain(`${SITE}node_modules/astro/index.js`);
    expect(map.files).toHaveLength(6);
  });

  it('records routes for pages and endpoints, so "which file answers /api/track" is answerable', () => {
    const byPath = Object.fromEntries(map.files.map((file) => [file.path, file]));
    expect(byPath[`${SITE}functions/api/track.ts`].routes).toEqual(['/api/track']);
    expect(byPath[`${SITE}src/pages/notes/[slug].astro`].routes).toEqual(['/notes/:slug/']);
    expect(byPath[`${SITE}src/lib/events.ts`].routes).toBeUndefined();
  });

  it('attaches extracted facts only to files that were actually read', () => {
    const byPath = Object.fromEntries(map.files.map((file) => [file.path, file]));
    expect(byPath[`${SITE}src/lib/events.ts`].exports).toEqual(['EVENT_TYPES', 'classifySource']);
    expect(byPath[`${SITE}functions/api/studio/analytics.ts`].tables).toEqual(['visit_events']);
    expect(byPath[`${SITE}functions/api/studio/analytics.ts`].imports).toEqual(['../_lib/session']);
    // Not read: the path is known, the facts are not, and nothing is invented.
    expect(byPath[`${SITE}src/pages/index.astro`].exports).toBeUndefined();
    expect(byPath[`${SITE}src/pages/index.astro`].tables).toBeUndefined();
  });

  it('counts files by kind and describes itself without listing every path', () => {
    expect(map.counts).toEqual({ page: 2, endpoint: 2, lib: 1, config: 1 });
    const description = describeRepoMap(map);
    expect(description).toContain('6 files');
    expect(description).toContain('abcdef1');
    expect(description).not.toContain('src/pages/index.astro');
  });

  it('does not let a huge data file be indexed as if it were source', () => {
    const huge = buildRepoMap({
      commit: 'x',
      builtAt: 'y',
      tree: [{ path: `${SITE}src/data/notes.json`, size: MAX_INDEX_BYTES + 1 }],
    });
    expect(huge.files).toHaveLength(1);
    expect(huge.files[0].bytes).toBeGreaterThan(MAX_INDEX_BYTES);
  });
});

describe('finding the files a question is about', () => {
  const map = buildRepoMap({
    commit: 'c',
    builtAt: 'now',
    tree: [
      { path: `${SITE}functions/api/studio/analytics.ts` },
      { path: `${SITE}functions/api/track.ts` },
      { path: `${SITE}src/scripts/studio-analytics.ts` },
      { path: `${SITE}src/lib/events.ts` },
      { path: `${SITE}src/pages/contact.astro` },
      { path: `${SITE}src/pages/resume.astro` },
      { path: `${SITE}src/styles/studio.css` },
    ],
    texts: {
      [`${SITE}src/lib/events.ts`]: 'export function classifySource() {}\nexport const EVENT_TYPES = [];',
    },
  });

  it('ranks a name match above a mere path mention', () => {
    const found = findFiles(map, 'analytics', 5).map((file) => file.path);
    expect(found[0]).toBe(`${SITE}functions/api/studio/analytics.ts`);
    expect(found).toContain(`${SITE}src/scripts/studio-analytics.ts`);
  });

  it('finds a file by what it exports when the path does not name the thing', () => {
    const found = findFiles(map, 'classify source', 5).map((file) => file.path);
    expect(found[0]).toBe(`${SITE}src/lib/events.ts`);
  });

  it('answers with nothing rather than everything when the question is empty', () => {
    expect(findFiles(map, '', 5)).toEqual([]);
    expect(findFiles(map, 'a an of', 5)).toEqual([]);
    expect(findFiles(map, 'kubernetes', 5)).toEqual([]);
  });

  it('never returns more than the limit, however broad the question', () => {
    const found = findFiles(map, 'src studio pages', 2);
    expect(found).toHaveLength(2);
  });
});
