import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { tongaLang, tongaLangDocs, tongaLangNavigation } from '../src/data/tongalang';
import grammar from '../../integrations/vscode/syntaxes/tongalang.tmLanguage.json';

describe('TongaLang product foundations', () => {
  it('keeps the canonical source and creator attribution explicit', () => {
    expect(tongaLang.source).toBe('https://github.com/leomabuku/TongaLang');
    expect(tongaLang.creator).toBe('Leo Mabuku');
    expect(tongaLang.revision).toMatch(/^[a-f0-9]{40}$/);
    expect(tongaLang.currentMainRevision).toMatch(/^[a-f0-9]{40}$/);
    expect(tongaLang.currentMainRevision).not.toBe(tongaLang.revision);
  });

  it('records why the release pin differs from current main', () => {
    const runtime = tongaLangDocs.find((doc) => doc.slug === 'runtime');
    const sourcePin = runtime?.blocks.find((block) => block.type === 'heading' && block.id === 'source-pin');
    expect(sourcePin).toBeDefined();
    const prose = runtime?.blocks.filter((block) => block.type === 'paragraph').map((block) => block.text).join(' ');
    expect(prose).toContain(tongaLang.revision);
    expect(prose).toContain(tongaLang.currentMainRevision);
    expect(prose).toContain('reproducible');
  });

  it('never claims prepared channels are published', () => {
    expect(tongaLang.packageStatus).toContain('Not published to PyPI');
    expect(tongaLang.extensionStatus).toContain('Not published to Marketplace');
    expect(tongaLang.domainStatus).toContain('pending owner approval');
  });

  it('has unique, substantive documentation pages', () => {
    expect(tongaLangDocs).toHaveLength(6);
    expect(new Set(tongaLangDocs.map((doc) => doc.slug)).size).toBe(tongaLangDocs.length);
    for (const doc of tongaLangDocs) {
      expect(doc.title.length).toBeGreaterThan(2);
      expect(doc.description.length).toBeGreaterThan(40);
      expect(doc.blocks.length).toBeGreaterThanOrEqual(3);
    }
  });

  it('links navigation to real source routes or the existing playground', () => {
    const routes = new Set(['/', '/playground/', '/tongalang/', '/tongalang/learn/', '/tongalang/docs/', '/tongalang/examples/', '/tongalang/ecosystem/', '/tongalang/about/', '/tongalang/contribute/', '/tongalang/roadmap/']);
    for (const doc of tongaLangDocs) routes.add(`/tongalang/docs/${doc.slug}/`);
    for (const group of tongaLangNavigation) {
      for (const item of group.items) expect(routes.has(item.href), item.href).toBe(true);
    }
  });

  it('documents the required feature-matrix columns and honest limitations', () => {
    const features = tongaLangDocs.find((doc) => doc.slug === 'features');
    const table = features?.blocks.find((block) => block.type === 'table');
    expect(table?.type).toBe('table');
    if (table?.type === 'table') {
      expect(table.headers).toEqual(['Feature', 'Implemented?', 'Verified by test?', 'Documentation', 'Known limitation', 'Plan']);
      expect(table.rows.some((row) => row[0] === 'Arrays and dictionaries' && row[1] === 'No')).toBe(true);
      expect(table.rows.some((row) => row[0] === 'Console CLI and python -m' && row[1] === 'Yes')).toBe(true);
    }
  });

  it('uses one shared grammar for the website and VS Code extension', () => {
    const extensionGrammar = JSON.parse(readFileSync(new URL('../../integrations/vscode/syntaxes/tongalang.tmLanguage.json', import.meta.url), 'utf8'));
    expect(grammar).toEqual(extensionGrammar);
    expect(grammar.scopeName).toBe('source.tongalang');
  });

  it('keeps the package entry point and provenance in place', () => {
    const pyproject = readFileSync(new URL('../../tongalang/pyproject.toml', import.meta.url), 'utf8');
    const provenance = readFileSync(new URL('../../tongalang/PROVENANCE.md', import.meta.url), 'utf8');
    expect(pyproject).toContain('tongalang = "tongalang.cli:main"');
    expect(pyproject).toContain('requires-python = ">=3.10"');
    expect(provenance).toContain(tongaLang.revision);
    expect(provenance).toContain('not a competing source of truth');
  });
});
