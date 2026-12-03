/**
 * Where each image is actually used.
 *
 * The studio could already list images and delete them. That combination is a
 * trap: deleting an image that the hero still points at leaves the live site with
 * a broken picture and no warning. So usage is computed from the real content
 * files — the same files the editor publishes — rather than from a hand-kept list
 * that would drift the first time something changed.
 *
 * The scan is deliberately blunt: every string in every content file is searched
 * for the image path. That catches a portfolio image referenced from a project
 * record, a note, the profile avatar or the résumé, without needing each file's
 * schema to be taught to this module.
 */
import hero from '../../../../src/data/hero.json';
import profile from '../../../../src/data/profile.json';
import projects from '../../../../src/data/projects.json';
import experience from '../../../../src/data/experience.json';
import education from '../../../../src/data/education.json';
import certifications from '../../../../src/data/certifications.json';
import skillGroups from '../../../../src/data/skillGroups.json';
import hackathons from '../../../../src/data/hackathons.json';
import { notes } from '../../../../src/data/notes';

export interface UsageReference {
  /** Human label for the place the image appears, e.g. "Projects · SmartWater". */
  where: string;
  /** The data file, so a future edit can be pointed at the right place. */
  file: string;
  /** The path on the public site that renders it. */
  pages: string[];
}

interface ContentSource {
  file: string;
  label: string;
  pages: string[];
  value: unknown;
}

const SOURCES: ContentSource[] = [
  { file: 'portfolio-site/src/data/hero.json', label: 'Hero', pages: ['/'], value: hero },
  {
    file: 'portfolio-site/src/data/profile.json',
    label: 'Profile',
    pages: ['/', '/about/', '/contact/', '/resume/'],
    value: profile,
  },
  { file: 'portfolio-site/src/data/projects.json', label: 'Projects', pages: ['/', '/work/', '/work/<slug>/'], value: projects },
  { file: 'portfolio-site/src/data/experience.json', label: 'Experience', pages: ['/', '/about/', '/resume/'], value: experience },
  { file: 'portfolio-site/src/data/education.json', label: 'Education', pages: ['/about/', '/resume/'], value: education },
  {
    file: 'portfolio-site/src/data/certifications.json',
    label: 'Certifications',
    pages: ['/about/', '/resume/'],
    value: certifications,
  },
  { file: 'portfolio-site/src/data/skillGroups.json', label: 'Skills', pages: ['/', '/about/', '/resume/'], value: skillGroups },
  { file: 'portfolio-site/src/data/hackathons.json', label: 'Hackathons', pages: ['/', '/about/'], value: hackathons },
  { file: 'portfolio-site/src/data/notes.ts', label: 'Notes', pages: ['/notes/'], value: notes },
];

/** Collects every string, with a trail describing where it was found. */
function walk(value: unknown, trail: string[], out: Array<{ text: string; trail: string[] }>): void {
  if (typeof value === 'string') {
    out.push({ text: value, trail });
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => walk(item, [...trail, String(index)], out));
    return;
  }
  if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      walk(item, [...trail, key], out);
    }
  }
}

/**
 * Normalises how an image can be written down.
 *
 * The same file may be referenced as `/uploads/x.png`, `uploads/x.png` or a full
 * URL with a cache-busting query. All of those are the same asset, and a usage
 * check that missed one of them would allow exactly the deletion it exists to
 * prevent.
 */
export function referenceKeys(url: string): string[] {
  const clean = url.split('?')[0].split('#')[0].trim();
  const keys = new Set<string>([clean]);
  if (clean.startsWith('/')) keys.add(clean.slice(1));
  else keys.add(`/${clean}`);
  return [...keys];
}

/**
 * A name worth showing a person.
 *
 * The trail for a project image looks like ["2", "image", "src"], so the useful
 * part is the field (`src`) plus the index of the record (`2`). Naming the record
 * by its own title would need to know each file's shape, so the index is used
 * instead: "Projects · record 3 · src" is specific enough to find, and honest
 * about what it knows.
 */
function describe(trail: string[], source: ContentSource): string {
  const parts = trail.filter(Boolean);
  if (parts.length === 0) return source.label;
  const field = parts[parts.length - 1];
  const record = parts.length > 1 ? parts.find((part) => /^\d+$/.test(part)) : undefined;
  return record === undefined
    ? `${source.label} · ${field}`
    : `${source.label} · record ${Number(record) + 1} · ${field}`;
}

export interface UsageIndex {
  /** image url -> references. */
  byUrl: Map<string, UsageReference[]>;
}

/**
 * Builds the index once per request.
 *
 * Cheap enough to compute on demand: nine small data files, a few hundred
 * strings. Caching it would risk serving a stale answer immediately after a
 * publish, which is the exact moment the answer matters most.
 */
export function buildUsageIndex(): UsageIndex {
  const byUrl = new Map<string, UsageReference[]>();
  const allKeys = new Map<string, string>();

  for (const source of SOURCES) {
    const strings: Array<{ text: string; trail: string[] }> = [];
    walk(source.value, [], strings);
    for (const { text, trail } of strings) {
      if (!/\.(png|jpe?g|webp|avif|svg)(\?[^ ]*)?$/i.test(text.trim())) continue;
      const reference: UsageReference = {
        where: describe(trail, source),
        file: source.file,
        pages: source.pages,
      };
      for (const key of referenceKeys(text)) {
        allKeys.set(key, text);
        const list = byUrl.get(key) ?? [];
        list.push(reference);
        byUrl.set(key, list);
      }
    }
  }

  return { byUrl };
}

/** The references for one image, or an empty list. */
export function usageFor(index: UsageIndex, url: string): UsageReference[] {
  const seen = new Set<string>();
  const out: UsageReference[] = [];
  for (const key of referenceKeys(url)) {
    for (const reference of index.byUrl.get(key) ?? []) {
      const id = `${reference.file}|${reference.where}|${reference.pages.join(',')}`;
      if (seen.has(id)) continue;
      seen.add(id);
      out.push(reference);
    }
  }
  return out;
}
