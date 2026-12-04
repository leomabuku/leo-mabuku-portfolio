const { buildRunArguments, isTongaLangFile, missingInterpreterMessage } = require('./runtime');

let vscode;
let spawn;

function runCurrentFile() {
  const editor = vscode.window.activeTextEditor;
  if (!editor || !isTongaLangFile(editor.document)) {
    vscode.window.showInformationMessage('Open a TongaLang .tg file before running this command.');
    return;
  }
  if (editor.document.isDirty) {
    vscode.window.showInformationMessage('Save the .tg file before running it so TongaLang reads the current code.');
    return;
  }

  const configuration = vscode.workspace.getConfiguration('tongalang');
  const executablePath = configuration.get('executablePath', 'tongalang');
  const additionalArguments = configuration.get('additionalArguments', []);
  const output = vscode.window.createOutputChannel('TongaLang');
  output.show(true);
  output.appendLine(`> ${executablePath} ${buildRunArguments(editor.document.fileName, additionalArguments).join(' ')}`);

  let child;
  try {
    child = spawn(executablePath, buildRunArguments(editor.document.fileName, additionalArguments), {
      shell: false,
      windowsHide: true,
    });
  } catch (error) {
    output.appendLine(error.message);
    vscode.window.showErrorMessage(missingInterpreterMessage(executablePath));
    return;
  }

  child.stdout.on('data', (chunk) => output.append(chunk.toString()));
  child.stderr.on('data', (chunk) => output.append(chunk.toString()));
  child.on('error', () => {
    output.appendLine(missingInterpreterMessage(executablePath));
    vscode.window.showErrorMessage(missingInterpreterMessage(executablePath));
  });
  child.on('close', (code) => {
    output.appendLine(`\nTongaLang exited with code ${code}.`);
  });
}

function activate(api) {
  vscode = api;
  spawn = require('node:child_process').spawn;
  vscode.commands.registerCommand('tongalang.runFile', runCurrentFile);
}

function deactivate() {}

module.exports = { activate, deactivate };
