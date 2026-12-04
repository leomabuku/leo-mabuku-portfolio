# TongaLang for Visual Studio Code

Local extension source for TongaLang `.tg` files. It provides:

- `.tg` file association and language ID `tongalang`.
- TextMate highlighting for comments, strings, interpolation, numbers, keywords,
  operators, entry point and native functions.
- Line/block comments, brackets, auto-closing pairs and snippets for verified
  syntax.
- **Run Current TongaLang File**, which calls the installed `tongalang` CLI.
- `tongalang.executablePath` and `tongalang.additionalArguments` settings.

It does **not** provide IntelliSense, a language server, debugging, formatting or
refactoring.

## Build and install locally

Node 22 or newer is required for the packaging tool.

```bash
npm ci
npm ls --all
npm test
npm run check
npm run package
code --install-extension tongalang-0.1.0.vsix
```

Open `examples/hello.tg`, choose the TongaLang language if it is not detected,
and run **TongaLang: Run Current TongaLang File** from the editor title or
context menu.

The extension expects the runtime CLI on `PATH`. Until the package is published,
install the local runtime from `../../../tongalang/` and set
`tongalang.executablePath` to its absolute path.

## Publication status

Prepared locally. **Not published** to the Visual Studio Marketplace. The
proposed publisher ID is `leomabuku`; Leo must confirm that publisher account and
approve publication. The package is marked `UNLICENSED` until an upstream license
is selected.

## Verification

`npm test` checks the manifest, grammar coverage, language configuration,
snippets and run-argument construction. `npm run check` parses the extension
JavaScript, loads the CommonJS entry point with a small `vscode` API stub and
calls `activate()` to exercise registration. The extension and its runtime
helper are CommonJS so VS Code loads the same format that the tests exercise.

`npm run test:cli` additionally starts the command with a VS Code API stub,
requires `TONGALANG_CLI` to point at a clean-installed runtime executable, runs
a real `.tg` program and verifies its actual output and exit status. The CI job
builds the wheel in its Python job, installs that artifact and exercises this
path. It still does not replace installing the VSIX in the desktop application.

A `.vsix` package validates extension structure. Installing and clicking
through VS Code remains a manual owner check because this environment does not
provide the desktop application.

## Package development dependencies

The packaging dependency tree was audited after the local build. It currently
reports zero npm vulnerabilities. The lockfile overrides `minimatch` to the
patched major release because `@vscode/vsce` 4.1.1 still declares an older range;
this is a development-only dependency, not shipped extension runtime code. If
`npm ci`, `npm ls` or `npm run package` fails after an update, inspect that
override rather than silently removing it.
