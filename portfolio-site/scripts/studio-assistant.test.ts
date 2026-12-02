/**
 * The assistant can only ever propose edits to four kinds of file, and it can
 * only reach GitHub when a token exists. These tests lock that contract down so
 * a prompt cannot be turned into an arbitrary write.
 */
import { describe, expect, it } from 'vitest';

import {
  findAiBinding,
  listAvailableProviders,
  parseModelJson,
  resolveAi,
  resolveAiWith,
  validateProposal,
} from '../functions/api/studio/ai/_lib';

const profileJson = JSON.stringify(
  { name: 'Leo Mabuku', status: 'Old status', location: 'Lusaka, Zambia', email: 'hello@leomabuku.me' },
  null,
  2
);

const proposal = (changes: unknown, extra: Record<string, unknown> = {}) => ({
  title: 'Update the status line',
  summary: 'Keeps every other field.',
  commitMessage: 'content: update status line',
  changes,
  ...extra,
});

describe('resolveAi', () => {
  it('returns null without a key', () => {
    expect(resolveAi({})).toBeNull();
  });

  it('prefers the explicit provider with a shared key', () => {
    const ai = resolveAi({ AI_PROVIDER: 'anthropic', AI_API_KEY: 'k' });
    expect(ai?.provider).toBe('anthropic');
    expect(ai?.model).toContain('claude');
  });

  it('falls back to a provider-specific key and honours AI_MODEL', () => {
    const ai = resolveAi({ ANTHROPIC_API_KEY: 'k', AI_MODEL: 'claude-haiku-4-5' });
    expect(ai?.provider).toBe('anthropic');
    expect(ai?.model).toBe('claude-haiku-4-5');
  });
});

describe('parseModelJson', () => {
  it('reads plain JSON', () => {
    expect(parseModelJson('{"reply":"hi"}')).toEqual({ reply: 'hi' });
  });

  it('unwraps fenced JSON and surrounding prose', () => {
    expect(parseModelJson('Here you go:\n```json\n{"reply":"hi"}\n```')).toEqual({ reply: 'hi' });
  });

  it('rejects junk', () => {
    expect(parseModelJson('I cannot help with that.')).toBeNull();
  });
});

describe('validateProposal', () => {
  it('accepts a profile edit and keeps the file complete', () => {
    const result = validateProposal(
      proposal([{ path: 'portfolio-site/src/data/profile.json', content: profileJson.replace('Old status', 'New status') }])
    );
    expect(result.issue).toBeNull();
    expect(result.proposal?.changes).toHaveLength(1);
    expect(result.proposal?.changes[0].content).toContain('New status');
  });

  it('normalises a leading slash in the path', () => {
    const result = validateProposal(
      proposal([{ path: '/portfolio-site/src/data/profile.json', content: profileJson }])
    );
    expect(result.proposal?.changes[0].path).toBe('portfolio-site/src/data/profile.json');
  });

  it('blocks configuration, function and workflow files', () => {
    for (const path of [
      'portfolio-site/package.json',
      'portfolio-site/functions/api/contact.ts',
      '.github/workflows/refresh-portfolio.yml',
      'portfolio-site/src/data/site.ts',
    ]) {
      const result = validateProposal(proposal([{ path, content: profileJson }]));
      expect(result.proposal, path).toBeNull();
      expect(result.issue).toContain('not allowed');
    }
  });

  it('blocks path traversal', () => {
    const result = validateProposal(
      proposal([{ path: 'portfolio-site/src/data/../../package.json', content: '{}' }])
    );
    expect(result.proposal).toBeNull();
  });

  it('rejects broken JSON so a bad edit cannot break the build', () => {
    const result = validateProposal(
      proposal([{ path: 'portfolio-site/src/data/profile.json', content: '{ "name": "Leo Mabuku", ' }])
    );
    expect(result.issue).toContain('invalid JSON');
  });

  it('refuses to change the site owner name', () => {
    const result = validateProposal(
      proposal([{ path: 'portfolio-site/src/data/profile.json', content: JSON.stringify({ name: 'Someone Else' }) }])
    );
    expect(result.issue).toContain('owner name');
  });

  it('accepts a new note page plus its index entry', () => {
    const page = `---\nimport BaseLayout from '../../layouts/BaseLayout.astro';\n---\n<BaseLayout title="A note"><p class="prose">Hello.</p></BaseLayout>\n`;
    const notesIndex = `export interface NoteItem {\n  title: string;\n}\n\nexport const notes: NoteItem[] = [];\n`;
    const result = validateProposal(
      proposal([
        { path: 'portfolio-site/src/pages/notes/a-new-note.astro', content: page },
        { path: 'portfolio-site/src/data/notes.ts', content: notesIndex },
      ])
    );
    expect(result.issue).toBeNull();
    expect(result.proposal?.changes).toHaveLength(2);
  });

  it('rejects note pages that load remote scripts', () => {
    const page = `---\n---\n<script src="https://evil.example/x.js"></script>\n`;
    const result = validateProposal(proposal([{ path: 'portfolio-site/src/pages/notes/bad.astro', content: page }]));
    expect(result.proposal).toBeNull();
  });

  it('enforces a file and count budget', () => {
    const many = Array.from({ length: 5 }, (_, i) => ({
      path: `portfolio-site/src/pages/notes/page-${i}.astro`,
      content: '---\n---\n<p>hi</p>\n',
    }));
    expect(validateProposal(proposal(many)).issue).toContain('more than');
    expect(validateProposal(proposal([{ path: 'portfolio-site/src/data/profile.json', content: '' }])).proposal).toBeNull();
    expect(validateProposal(proposal([])).issue).toContain('no files');
  });

  it('drops unknown fields and caps free text', () => {
    const result = validateProposal(
      proposal([{ path: 'portfolio-site/src/data/profile.json', content: profileJson }], {
        title: 'x'.repeat(400),
        commitMessage: '',
      })
    );
    expect(result.proposal?.title.length).toBeLessThanOrEqual(120);
    expect(result.proposal?.commitMessage).toContain('Studio assistant');
  });
});

describe('resolveAi with an OpenAI-compatible endpoint', () => {
  it('uses AI_BASE_URL as its own provider', () => {
    const ai = resolveAi({ AI_BASE_URL: 'https://api.groq.com/openai/v1', AI_API_KEY: 'gsk_x', AI_MODEL: 'llama-3.3-70b-versatile' });
    expect(ai).toMatchObject({ provider: 'compatible', model: 'llama-3.3-70b-versatile' });
  });

  it('needs a base URL when compatible is requested explicitly', () => {
    expect(resolveAi({ AI_PROVIDER: 'compatible', AI_API_KEY: 'k' })).toBeNull();
  });

  it('leaves the named providers unchanged', () => {
    expect(resolveAi({ AI_PROVIDER: 'gemini', AI_API_KEY: 'k' })?.provider).toBe('gemini');
  });
});

describe('Anthropic model handling', () => {
  it('defaults to a current model, not a retired one', () => {
    expect(resolveAi({ ANTHROPIC_API_KEY: 'k' })?.model).toBe('claude-sonnet-5-5');
  });

  it('upgrades model IDs that are retired or retiring', () => {
    const cases: Record<string, string> = {
      'claude-sonnet-4-5': 'claude-sonnet-5-5',
      'claude-sonnet-4-5-20250929': 'claude-sonnet-5-5',
      'claude-opus-4-5': 'claude-opus-5-5',
      'claude-opus-4-1': 'claude-opus-5-5',
      'claude-3-5-haiku': 'claude-haiku-5-5',
    };
    for (const [from, to] of Object.entries(cases)) {
      expect(resolveAi({ ANTHROPIC_API_KEY: 'k', AI_MODEL: from })?.model, from).toBe(to);
    }
  });

  it('leaves a current model ID alone', () => {
    expect(resolveAi({ ANTHROPIC_API_KEY: 'k', AI_MODEL: 'claude-opus-5-5' })?.model).toBe('claude-opus-5-5');
    expect(resolveAi({ ANTHROPIC_API_KEY: 'k', AI_MODEL: 'claude-haiku-4-5' })?.model).toBe('claude-haiku-4-5');
  });

  it('carries the token ceiling through', () => {
    expect(resolveAi({ ANTHROPIC_API_KEY: 'k', AI_MAX_TOKENS: '8000' })?.maxTokens).toBe('8000');
  });
});

describe('switching between configured providers', () => {
  const both = { ANTHROPIC_API_KEY: 'sk-ant', OPENAI_API_KEY: 'sk-openai' };

  it('lists every provider that has a key', () => {
    const list = listAvailableProviders(both);
    expect(list.map((p) => p.provider)).toEqual(['anthropic', 'openai']);
    expect(list[0].models).toContain('claude-sonnet-5-5');
    expect(list[1].models).toContain('gpt-5.6-terra');
  });

  it('defaults to Claude when both keys exist', () => {
    expect(resolveAiWith(both)?.provider).toBe('anthropic');
  });

  it('can be switched per request', () => {
    const openai = resolveAiWith(both, { provider: 'openai' });
    expect(openai?.provider).toBe('openai');
    expect(openai?.model).toBe('gpt-5.6-terra');
  });

  it('accepts a model override on the default provider', () => {
    expect(resolveAiWith(both, { provider: 'openai', model: 'gpt-5.6-luna' })?.model).toBe('gpt-5.6-luna');
    expect(resolveAiWith(both, { provider: 'anthropic', model: 'claude-opus-5-5' })?.model).toBe('claude-opus-5-5');
  });

  it('refuses a provider without a key', () => {
    expect(resolveAiWith({ ANTHROPIC_API_KEY: 'sk-ant' }, { provider: 'openai' })).toBeNull();
  });

  it('remaps OpenAI models that retire', () => {
    const cases: Record<string, string> = {
      'gpt-4.1-mini': 'gpt-5.6-terra',
      'gpt-4.1': 'gpt-5.6-sol',
      'gpt-4o-mini': 'gpt-5.6-terra',
      'gpt-5-mini': 'gpt-5.6-terra',
    };
    for (const [from, to] of Object.entries(cases)) {
      expect(resolveAiWith(both, { provider: 'openai', model: from })?.model, from).toBe(to);
    }
  });

  it('leaves a current OpenAI model alone', () => {
    expect(resolveAiWith(both, { provider: 'openai', model: 'gpt-5.6-sol' })?.model).toBe('gpt-5.6-sol');
  });
});

describe('Workers AI (free daily allocation)', () => {
  const runner = async () => ({ response: '{"ok":true}' });

  it('needs only the binding, no API key', () => {
    const ai = resolveAiWith({ AI: { run: runner } }, { provider: 'workers-ai' });
    expect(ai?.provider).toBe('workers-ai');
    expect(ai?.model).toBe('@cf/meta/llama-3.3-70b-instruct-fp8-fast');
  });

  it('is refused when the binding is absent', () => {
    expect(resolveAiWith({ ANTHROPIC_API_KEY: 'k' }, { provider: 'workers-ai' })).toBeNull();
  });

  it('appears in the provider list as free', () => {
    const list = listAvailableProviders({ AI: { run: runner } });
    expect(list).toHaveLength(1);
    expect(list[0].label).toContain('free');
  });

  it('does not hijack the default when paid keys exist', () => {
    expect(resolveAiWith({ AI: { run: runner }, ANTHROPIC_API_KEY: 'k' })?.provider).toBe('anthropic');
  });
});

describe('Gemini model handling', () => {
  it('defaults to a current model', () => {
    expect(resolveAiWith({ GEMINI_API_KEY: 'k' })?.model).toBe('gemini-3.8-flash');
  });

  it('remaps the deprecated 2.5 models', () => {
    expect(resolveAiWith({ GEMINI_API_KEY: 'k', AI_MODEL: 'gemini-2.5-flash' })?.model).toBe('gemini-3.8-flash');
    expect(resolveAiWith({ GEMINI_API_KEY: 'k', AI_MODEL: 'gemini-2.5-pro' })?.model).toBe('gemini-3.8-flash');
  });
});

describe('Workers AI binding names', () => {
  const runner = async () => ({ response: '{}' });

  it('finds a binding called "Cloudflare-ai"', () => {
    const ai = resolveAiWith({ 'Cloudflare-ai': { run: runner } }, { provider: 'workers-ai' });
    expect(ai?.provider).toBe('workers-ai');
  });

  it('finds the other accepted spellings', () => {
    for (const name of ['AI', 'CLOUDFLARE_AI', 'Cloudflare_AI', 'Cloudflare-AI', 'AI_BINDING']) {
      expect(resolveAiWith({ [name]: { run: runner } }, { provider: 'workers-ai' })?.provider, name).toBe('workers-ai');
    }
  });

  it('reports which name was found', () => {
    expect(findAiBinding({ 'Cloudflare-ai': { run: runner } })?.name).toBe('Cloudflare-ai');
    expect(findAiBinding({ AI: { run: runner } })?.name).toBe('AI');
    expect(findAiBinding({})).toBeNull();
  });

  it('ignores a value that is not a binding', () => {
    expect(findAiBinding({ 'Cloudflare-ai': 'oops' })).toBeNull();
  });
});
