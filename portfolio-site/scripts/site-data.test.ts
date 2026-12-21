import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { experience, profile, projectSchema, projects } from '../src/data/site';
import { services } from '../src/data/services';

describe('curated portfolio data', () => {
  it('keeps completed experience dated rather than presenting it as current', () => {
    const codeAlpha = experience.find((item) => item.organisation === 'CodeAlpha');
    expect(codeAlpha?.period).toBe('Oct–Nov 2026');
    expect(codeAlpha?.period).not.toMatch(/present/i);
    expect(codeAlpha?.summary).toContain('completed');
    expect(codeAlpha?.summary).toContain('20 October to 20 November 2026');
    expect(codeAlpha?.summary).not.toMatch(/scheduled|joined/i);
  });

  it('uses the canonical SmartWater Zambia name in service evidence', () => {
    const labels = services.flatMap((service) => service.evidence.map((link) => link.label));
    expect(labels).toContain('SmartWater Zambia');
    expect(labels).not.toContain('Smart Water Zambia');
  });

  it('keeps project artwork local and describes diagrams honestly', () => {
    for (const project of projects) {
      if (project.cover) expect(existsSync(`public${project.cover}`), project.slug).toBe(true);
    }
    const subtrack = projects.find((project) => project.slug === 'subtrack-bh');
    expect(subtrack?.status).toBe('In active development');
    expect(subtrack?.type).toBe('Active-development product');
    const diagram = subtrack?.media?.[0];
    expect(diagram?.src).toBe('/images/projects/subtrack-bh/architecture.svg');
    expect(diagram?.caption).toContain('not an interface screenshot');
    expect(diagram?.caption).toContain('no subscriber data');
  });

  it('keeps the profile location explicit for public structured data', () => {
    expect(profile.location).toMatch(/^[^,]+,\s*Zambia/);
    expect(profile.location.split(',')[0].trim().length).toBeGreaterThan(2);
    expect(profile.location).toContain('Zambia');
  });

  it('uses unique project slugs', () => {
    const slugs = projects.map((project) => project.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
  });

  it('never exposes links for private repositories', () => {
    const privateProjects = projects.filter((project) => project.repositoryVisibility === 'private');
    privateProjects.forEach((project) => expect(project.repository).toBeNull());
  });

  it('keeps every public repository on Leo Mabuku’s GitHub account', () => {
    const repositoryUrls = projects.flatMap((project) => [
      ...(project.repository ? [project.repository] : []),
      ...(project.additionalRepositories ?? []).map((repository) => repository.url),
    ]);
    repositoryUrls.forEach((repository) => expect(repository).toMatch(/^https:\/\/github\.com\/leomabuku\//));
  });

  it('links every public project to public source', () => {
    projects
      .filter((project) => project.repositoryVisibility === 'public')
      .forEach((project) => expect(project.repository).toBeTruthy());
  });

  it('states plainly when a project has no public source', () => {
    projects
      .filter((project) => project.repositoryVisibility === 'private')
      .forEach((project) => {
        expect(project.repository).toBeNull();
        expect(project.evidence.toLowerCase()).toContain('not public');
      });
  });

  it('does not reference the deleted TongaLang repository', () => {
    expect(JSON.stringify(projects)).not.toContain('Final-year-project-TongaLang-');
  });

  it('keeps dated project updates complete and machine-readable', () => {
    projects.filter((project) => project.updatedOn).forEach((project) => {
      expect(project.updatedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(project.updateSummary?.trim().length).toBeGreaterThan(40);
    });
  });

  it('keeps project media local, described and supported', () => {
    projects.flatMap((project) => project.media ?? []).forEach((item) => {
      expect(item.src).toMatch(/^\/images\/projects\//);
      expect(['image', 'video']).toContain(item.type);
      expect(item.alt.trim().length).toBeGreaterThan(10);
      expect(item.caption.trim().length).toBeGreaterThan(20);
    });
  });
});

/**
 * `updatedOn` is formatted by Intl on the case study page. A human-written date
 * there builds a page whose date reads "Invalid time value" — the build stays
 * green, so nothing catches it but this.
 */
describe('the updated date on a case study', () => {
  it('is an ISO date for every project that has one', () => {
    for (const project of projects) {
      if (!project.updatedOn) continue;
      expect(project.updatedOn, project.slug).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(Number.isNaN(Date.parse(`${project.updatedOn}T00:00:00`)), project.slug).toBe(false);
    }
  });

  it('refuses a human-written date at the schema, not at the formatter', () => {
    const base = projects[0];
    const result = projectSchema.safeParse({ ...base, updatedOn: '3 December 2026' });
    expect(result.success).toBe(false);
  });
});
