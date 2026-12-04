const test = require('node:test');
const assert = require('node:assert/strict');

function loadExtension() {
  const extensionPath = require.resolve('../extension.js');
  delete require.cache[extensionPath];
  return require(extensionPath);
}

test('loads as CommonJS and registers the run command', () => {
  const registered = [];
  let disposed = false;
  const vscode = {
    window: {
      activeTextEditor: undefined,
      showInformationMessage() {},
    },
    commands: {
      registerCommand(id, handler) {
        registered.push({ id, handler });
        return { dispose() { disposed = true; } };
      },
    },
  };
  const extension = loadExtension();
  assert.equal(typeof extension.activate, 'function');
  assert.equal(typeof extension.deactivate, 'function');
  extension.activate(vscode);
  assert.deepEqual(registered.map((entry) => entry.id), ['tongalang.runFile']);
  registered[0].handler();
  assert.equal(disposed, false);
});

test('run command passes a real clean-installed CLI and streams its output', async () => {
  assert.ok(process.env.TONGALANG_CLI, 'TONGALANG_CLI must name the clean-installed executable');
  const registered = [];
  const messages = [];
  const errors = [];
  const appended = [];
  const shown = [];
  let invocation;
  const window = {
    activeTextEditor: {
      document: {
        isDirty: false,
        fileName: '/tmp/tongalang-extension-example.tg',
        fsPath: '/tmp/tongalang-extension-example.tg',
      },
    },
    getConfiguration() {
      return {
        get(key, fallback) {
          return key === 'executablePath' ? process.env.TONGALANG_CLI : fallback;
        },
      };
    },
    createOutputChannel() {
      return {
        show(value) { shown.push(value); },
        appendLine(line) { appended.push(line); },
        append(chunk) { appended.push(chunk.toString()); },
      };
    },
    showInformationMessage(message) { messages.push(message); },
    showErrorMessage(message) { errors.push(message); },
  };
  const vscode = {
    window,
    workspace: { getConfiguration() { return window.getConfiguration(); } },
    commands: {
      registerCommand(id, handler) { registered.push(handler); return { dispose() {} }; },
    },
  };
  const extension = loadExtension();
  const originalSpawn = require('node:child_process').spawn;
  require('node:child_process').spawn = function (command, args, options) {
    invocation = { command, args, options };
    return originalSpawn.call(this, command, args, options);
  };
  extension.activate(vscode);
  try {
    registered[0]();
    await new Promise((resolve, reject) => {
      const deadline = setTimeout(() => reject(new Error(`CLI did not finish: ${errors.join('; ')}`)), 10000);
      const poll = setInterval(() => {
        if (appended.some((line) => line.includes('TongaLang exited with code 0.'))) {
          clearTimeout(deadline);
          clearInterval(poll);
          resolve();
        }
      }, 25);
    });
  } finally {
    require('node:child_process').spawn = originalSpawn;
  }
  assert.equal(invocation.command, process.env.TONGALANG_CLI);
  assert.deepEqual(invocation.args, ['/tmp/tongalang-extension-example.tg']);
  assert.equal(invocation.options.shell, false);
  assert.equal(invocation.options.windowsHide, true);
  assert.deepEqual(shown, [true]);
  assert.deepEqual(messages, []);
  assert.deepEqual(errors, []);
  assert.ok(appended.some((line) => line.includes('Mulimo: TongaLang')));
});
