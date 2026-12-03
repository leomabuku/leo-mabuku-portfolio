// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { renderAssistantMarkdown } from '../src/scripts/studio-markdown';
describe('provider-independent safe response rendering', () => {
  it('renders headings, lists, code, tables and links rather than a Markdown wall', () => {
    const host = document.createElement('div');
    host.innerHTML = renderAssistantMarkdown('## Findings\n\n1. **First:** evidence\n2. Second\n\n```ts\nconst x = 1;\n```\n\n| Metric | Value |\n| --- | --- |\n| Visits | 3 |\n\n[Docs](https://developers.cloudflare.com/)');
    expect(host.querySelector('h2')?.textContent).toBe('Findings'); expect(host.querySelectorAll('li')).toHaveLength(2); expect(host.querySelector('strong')).toBeTruthy(); expect(host.querySelector('pre')?.getAttribute('tabindex')).toBe('0'); expect(host.querySelector('table')?.getAttribute('aria-label')).toBe('Data table 2'); expect(host.querySelector('a')?.rel).toBe('noopener noreferrer');
  });
  it('never executes model-supplied HTML, handlers, images or dangerous links', () => {
    const result = renderAssistantMarkdown('<script>alert(1)</script><iframe src="https://evil.example"></iframe><img src=x onerror=alert(1)><a href="javascript:alert(1)" onclick="x()">Click</a>\n\n[x](data:text/html,bad)');
    const host = document.createElement('div'); host.innerHTML = result;
    expect(host.querySelector('script,iframe,img,[onclick],[onerror]')).toBeNull();
    expect([...host.querySelectorAll('a')].some(a => /javascript:|data:/.test(a.getAttribute('href') ?? ''))).toBe(false);
  });
  it('escapes code and does not convert code into active markup', () => expect(renderAssistantMarkdown('```html\n<script>evil()</script>\n```')).toContain('&lt;script&gt;'));
});

import { buildDocx, buildPdf } from '../src/scripts/studio-document';
import { readFileSync } from 'node:fs';
import { PDFDocument } from 'pdf-lib';
describe('real downloadable documents', () => {
  it('creates a DOCX ZIP container rather than renaming plain text', async () => {
    const bytes = await buildDocx('# Build plan\n\nA clear first step.');
    expect([...bytes.slice(0, 2)]).toEqual([0x50, 0x4b]); expect(bytes.length).toBeGreaterThan(1000);
  });
  it('creates a real multipage PDF with the local font', async () => {
    const font = new Uint8Array(readFileSync('node_modules/@fontsource/dm-sans/files/dm-sans-latin-400-normal.woff'));
    const bytes = await buildPdf('# A build plan\n' + 'A clear first step with evidence.\n'.repeat(120), font);
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
    expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThan(1);
  });
});
