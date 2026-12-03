import projects from '../../../../src/data/projects.json';
import profile from '../../../../src/data/profile.json';
import hero from '../../../../src/data/hero.json';
import experience from '../../../../src/data/experience.json';
import education from '../../../../src/data/education.json';
import certifications from '../../../../src/data/certifications.json';
import skillGroups from '../../../../src/data/skillGroups.json';
import hackathons from '../../../../src/data/hackathons.json';
import { notes } from '../../../../src/data/notes';

/**
 * GET /api/studio/site/manifest
 * The editor's map of the site: every editable section, the file behind it, and
 * the real records inside that file. Generated from the data itself so the editor
 * can never show a section that does not exist, or miss one that does.
 */

export type SectionKind = 'object' | 'list';

export interface SectionField {
  key: string;
  type: 'string' | 'text' | 'list';
  required: boolean;
}

export interface Section {
  id: string;
  label: string;
  file: string;
  kind: SectionKind;
  /** Pages on the public site that render this section. */
  pages: string[];
  description: string;
  fields: SectionField[];
  records: Array<{ id: string; title: string; subtitle?: string; fields: Record<string, unknown> }>;
}

type Json = Record<string, unknown>;

function inferFields(items: Json[]): SectionField[] {
  const seen = new Map<string, SectionField>();
  for (const item of items) {
    for (const [key, value] of Object.entries(item)) {
      if (seen.has(key)) continue;
      const type: SectionField['type'] = Array.isArray(value)
        ? 'list'
        : typeof value === 'string' && value.length > 90
          ? 'text'
          : 'string';
      seen.set(key, {
        key,
        type,
        required: typeof value === 'string' ? value.trim().length > 0 : value != null,
      });
    }
  }
  return [...seen.values()];
}

function recordTitle(item: Json, ...candidates: string[]): string {
  for (const key of candidates) {
    const value = item[key];
    if (typeof value === 'string' && value.trim()) return value;
  }
  return String(item.slug ?? item.id ?? 'Untitled');
}

function listSection(
  id: string,
  label: string,
  file: string,
  pages: string[],
  description: string,
  items: Json[],
  titleKeys: string[],
  subtitleKeys: string[] = []
): Section {
  return {
    id,
    label,
    file,
    kind: 'list',
    pages,
    description,
    fields: inferFields(items as Json[]),
    records: items.map((item, index) => ({
      id: String(item.slug ?? item.title ?? item.name ?? item.qualification ?? index),
      title: recordTitle(item, ...titleKeys),
      subtitle: subtitleKeys.map((key) => item[key]).filter((v): v is string => typeof v === 'string' && !!v).join(' · '),
      fields: item,
    })),
  };
}

export const onRequestGet: PagesFunction = async () => {
  const projectItems = projects as unknown as Json[];

  const sections: Section[] = [
    {
      id: 'profile',
      label: 'Profile & contact',
      file: 'portfolio-site/src/data/profile.json',
      kind: 'object',
      pages: ['/', '/about/', '/contact/', '/resume/'],
      description: 'Name, title, intro, status line, availability and contact links. Shown in the header, footer and hero.',
      fields: inferFields([profile as unknown as Json]),
      records: [
        {
          id: 'profile',
          title: 'Site identity',
          subtitle: `${(profile as unknown as Json).name} · ${(profile as unknown as Json).title}`,
          fields: profile as unknown as Json,
        },
      ],
    },
    {
      id: 'hero',
      label: 'Hero (home page)',
      file: 'portfolio-site/src/data/hero.json',
      kind: 'object',
      pages: ['/'],
      description:
        'The first thing a visitor sees: eyebrow, two-line headline, description, portrait image, both buttons and the achievement badge. Put a new image in public/images and use its path here.',
      fields: inferFields([hero as unknown as Json]),
      records: [
        {
          id: 'hero',
          title: 'Home hero',
          subtitle: `${(hero as unknown as Json).highlightTitle} · ${(hero as unknown as Json).portrait}`,
          fields: hero as unknown as Json,
        },
      ],
    },
    listSection(
      'experience',
      'Experience',
      'portfolio-site/src/data/experience.json',
      ['/', '/about/', '/resume/'],
      'Roles and organisations, newest first.',
      experience as unknown as Json[],
      ['title'],
      ['organisation', 'period']
    ),
    listSection(
      'education',
      'Education',
      'portfolio-site/src/data/education.json',
      ['/about/', '/resume/'],
      'Qualifications and institutions.',
      education as unknown as Json[],
      ['qualification'],
      ['institution', 'period']
    ),
    listSection(
      'certifications',
      'Certifications',
      'portfolio-site/src/data/certifications.json',
      ['/about/', '/resume/'],
      'Training and certificates.',
      certifications as unknown as Json[],
      ['name'],
      ['issuer', 'period']
    ),
    listSection(
      'skills',
      'Skill groups',
      'portfolio-site/src/data/skillGroups.json',
      ['/', '/about/', '/resume/'],
      'Grouped skills shown on the home page and résumé.',
      skillGroups as unknown as Json[],
      ['title']
    ),
    listSection(
      'hackathons',
      'Hackathons & awards',
      'portfolio-site/src/data/hackathons.json',
      ['/', '/about/'],
      'Recognition records. Keep wording factual and certificate-backed.',
      hackathons as unknown as Json[],
      ['name'],
      ['period', 'result']
    ),
    listSection(
      'projects',
      'Projects',
      'portfolio-site/src/data/projects.json',
      ['/', '/work/', '/work/<slug>/'],
      'Case studies. Each record renders at /work/<slug>/.',
      projectItems,
      ['name'],
      ['year', 'status']
    ),
    listSection(
      'notes',
      'Notes index',
      'portfolio-site/src/data/notes.ts',
      ['/notes/'],
      'The writing index. Individual articles live in src/pages/notes/.',
      notes as unknown as Json[],
      ['title'],
      ['date', 'topic']
    ),
  ];

  return new Response(
    JSON.stringify({
      ok: true,
      generatedAt: new Date().toISOString(),
      sections,
      pages: [
        { path: '/', label: 'Home', sections: ['hero', 'profile', 'skills', 'projects', 'hackathons', 'experience'] },
        { path: '/work/', label: 'Work index', sections: ['projects'] },
        { path: '/work/<slug>/', label: 'Project case study', sections: ['projects'] },
        { path: '/notes/', label: 'Notes index', sections: ['notes'] },
        { path: '/about/', label: 'About', sections: ['profile', 'experience', 'education', 'certifications', 'skills', 'hackathons'] },
        { path: '/resume/', label: 'Résumé', sections: ['profile', 'experience', 'education', 'certifications', 'skills'] },
        { path: '/contact/', label: 'Contact', sections: ['profile'] },
        { path: '/experience/leo-m-suppliers/', label: 'Leo M. Suppliers story', sections: [] },
      ],
    }),
    { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } }
  );
};
