const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { buildRunArguments, isTongaLangFile, missingInterpreterMessage } = require('../runtime');

const root = path.resolve(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const grammar = JSON.parse(fs.readFileSync(path.join(root, 'syntaxes/tongalang.tmLanguage.json'), 'utf8'));
const configuration = JSON.parse(fs.readFileSync(path.join(root, 'language-configuration.json'), 'utf8'));
const snippets = JSON.parse(fs.readFileSync(path.join(root, 'snippets/tongalang.json'), 'utf8'));

test('registers .tg and the TextMate grammar', () => {
  assert.equal(manifest.contributes.languages[0].id, 'tongalang');
  assert.deepEqual(manifest.contributes.languages[0].extensions, ['.tg']);
  assert.equal(manifest.contributes.grammars[0].scopeName, grammar.scopeName);
  assert.equal(grammar.scopeName, 'source.tongalang');
});

test('grammar covers every keyword family and native function', () => {
  const serialized = JSON.stringify(grammar);
  for (const token of ['zina', 'amba', 'bala', 'kuti', 'naaba', 'nakunyina', 'kufumbwa', 'induluka', 'kuzwa', 'kusika', 'cita', 'kusikila', 'leka', 'mulimo', 'matalikilo', 'pilula', 'iiyi', 'pepe', 'mpati', 'inini', 'ngamabala', 'ninamba', 'namba', 'mabala']) {
    assert.ok(serialized.includes(token), `missing grammar token ${token}`);
  }
});

test('language configuration matches the no-semicolon brace syntax', () => {
  assert.deepEqual(configuration.comments.lineComment, '//');
  assert.deepEqual(configuration.brackets, [['{', '}'], ['(', ')']]);
});

test('snippets use verified TongaLang constructs', () => {
  assert.ok(snippets['TongaLang main function'].body[0].startsWith('mulimo matalikilo()'));
  assert.ok(snippets['If statement'].body.some((line) => line.includes('nakunyina')));
  assert.ok(snippets['Inclusive range loop'].body[0].includes('kusika'));
  assert.ok(snippets['Do-until loop'].body.at(-1).startsWith('} kusikila'));
});

test('run arguments keep the file last and preserve limits', () => {
  assert.deepEqual(buildRunArguments('/tmp/main.tg', ['--max-loop', '100']), ['--max-loop', '100', '/tmp/main.tg']);
  assert.throws(() => buildRunArguments('', []), TypeError);
  assert.throws(() => buildRunArguments('/tmp/main.tg', [1]), TypeError);
});

test('only .tg documents are runnable', () => {
  assert.equal(isTongaLangFile({ fsPath: '/tmp/MAIN.TG' }), true);
  assert.equal(isTongaLangFile({ fsPath: '/tmp/main.py' }), false);
  assert.equal(isTongaLangFile(undefined), false);
});

test('missing interpreter guidance names the setting', () => {
  assert.match(missingInterpreterMessage('/opt/tongalang'), /tongalang\.executablePath/);
});
