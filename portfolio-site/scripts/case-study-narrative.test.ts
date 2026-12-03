import { describe, expect, it } from 'vitest';
import { projectSchema, projects } from '../src/data/site';

const portfolio = projects.find((project) => project.slug === 'portfolio-website')!;

describe('optional case-study narrative', () => {
  it('gives every project its own first-person narrative and keeps all media', () => {
    for (const project of projects) {
      expect(project.narrative?.premise).toMatch(/\bI\b/);
      const indices = project.narrative!.sections.flatMap((chapter) => chapter.mediaIndices ?? (chapter.mediaIndex === undefined ? [] : [chapter.mediaIndex]));
      expect(indices.slice().sort((a, b) => a - b)).toEqual((project.media ?? []).map((_, i) => i));
      expect(project.shortDescription).toMatch(/\bI\b/);
    }
  });

  it('preserves chapters and media references when project data is parsed', () => {
    const parsed = projectSchema.parse(portfolio);
    expect(parsed.narrative).toEqual(portfolio.narrative);
    expect(parsed.narrative?.sections.flatMap((chapter) => chapter.mediaIndex ?? [])).toEqual([0, 1, 2]);
  });

  it('allows legacy project records without narrative data', () => {
    const { narrative, ...legacy } = portfolio;
    expect(projectSchema.safeParse(legacy).success).toBe(true);
  });

  it('rejects duplicate chapter anchors', () => {
    const invalid = structuredClone(portfolio);
    invalid.narrative!.sections[1].id = invalid.narrative!.sections[0].id;
    expect(projectSchema.safeParse(invalid).success).toBe(false);
  });

  it('preserves old chapter links and rejects aliases that collide', () => {
    const aliases = portfolio.narrative!.sections.flatMap((chapter) => chapter.aliases ?? []);
    expect(aliases).toEqual(expect.arrayContaining(['context', 'contribution', 'capabilities', 'evidence', 'engineering', 'reflection']));
    const invalid = structuredClone(portfolio);
    invalid.narrative!.sections[0].aliases = [invalid.narrative!.sections[1].id];
    expect(projectSchema.safeParse(invalid).success).toBe(false);
  });

  it('rejects missing media references and conflicting reference formats', () => {
    const invalid = structuredClone(portfolio);
    invalid.narrative!.sections[1].mediaIndex = 99;
    expect(projectSchema.safeParse(invalid).success).toBe(false);
    invalid.narrative!.sections[1].mediaIndex = 0;
    invalid.narrative!.sections[1].mediaIndices = [0];
    expect(projectSchema.safeParse(invalid).success).toBe(false);
  });

  it('requires readable chapters and valid anchors', () => {
    for (const patch of [{ paragraphs: [] }, { title: '' }, { id: 'not an anchor' }, { mediaIndex: -1 }]) {
      const invalid = structuredClone(portfolio);
      Object.assign(invalid.narrative!.sections[0], patch);
      expect(projectSchema.safeParse(invalid).success).toBe(false);
    }
  });

  it('keeps the new project copy free of em dashes and literal Unicode escapes', () => {
    expect(JSON.stringify(projects)).not.toMatch(/—|\\\\u201/);
  });

  it('supports grouped screenshots, videos and related story links', () => {
    const language = projects.find((project) => project.slug === 'tongalang')!;
    const parsed = projectSchema.parse(language);
    expect(parsed.narrative?.sections.flatMap((chapter) => chapter.mediaIndices ?? [])).toContain(0);
    expect(parsed.media?.[0].type).toBe('video');
    expect(parsed.narrative?.sections.at(-1)?.links?.[0].href).toBe('/notes/from-an-idea-to-tongalang/');
  });

  it('refuses executable story links', () => {
    const invalid = structuredClone(portfolio);
    invalid.narrative!.sections[0].links = [{ href: 'javascript:alert(1)', label: 'Unsafe' }];
    expect(projectSchema.safeParse(invalid).success).toBe(false);
  });

});
