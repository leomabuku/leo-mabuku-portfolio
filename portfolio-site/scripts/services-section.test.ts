import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import projects from '../src/data/projects.json';
import { services, servicesCopy } from '../src/data/services';

describe('Services section data and wiring', () => {
  it('defines 4 primary services and 2 additional capabilities', () => {
    expect(services).toHaveLength(6);
    expect(services.filter((s) => s.tier === 'primary')).toHaveLength(4);
    expect(services.filter((s) => s.tier === 'additional')).toHaveLength(2);
  });

  it('links only to verified project routes or documented experience routes', () => {
    const projectRoutes = new Set(projects.map((p) => `/work/${p.slug}/`));
    const allowedRoutes = new Set([...projectRoutes, '/experience/leo-m-suppliers/']);

    for (const service of services) {
      expect(service.evidence.length).toBeGreaterThan(0);
      for (const link of service.evidence) {
        expect(allowedRoutes.has(link.href)).toBe(true);
      }
    }
  });

  it('wires the CTA to the contact page with a project-enquiry subject', () => {
    expect(servicesCopy.ctaLabel).toBe('Discuss a project');
    expect(servicesCopy.ctaHref).toBe('/contact/?subject=Project%20enquiry');
    expect(servicesCopy.secondaryHref).toBe('/work/');
  });

  it('renders ServicesSection and #services story navigation on the homepage', () => {
    const indexSource = readFileSync(resolve(process.cwd(), 'src/pages/index.astro'), 'utf8');
    expect(indexSource).toContain('<ServicesSection />');
    expect(indexSource).toContain('href="#services"');
  });
});
