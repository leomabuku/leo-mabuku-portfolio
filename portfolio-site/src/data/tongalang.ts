/**
 * Documentation content for the isolated TongaLang product section.
 *
 * Facts here are tied to the pinned v0.2.0 source in `tongalang/src/tongalang`.
 * Keep publication status explicit: a prepared package is not a published one.
 */
export const tongaLang = {
  name: 'TongaLang',
  version: '0.2.0',
  revision: '956909b5f64d9114b2796397727be4f665726703',
  currentMainRevision: 'e94ecf8143736687790f8c10adb9b550ac8e9f80',
  python: 'Python 3.10+',
  source: 'https://github.com/leomabuku/TongaLang',
  releases: 'https://github.com/leomabuku/TongaLang/releases',
  issues: 'https://github.com/leomabuku/TongaLang/issues',
  reference:
    'https://github.com/leomabuku/TongaLang/blob/main/TONGALANG_LANGUAGE_REFERENCE.md',
  creator: 'Leo Mabuku',
  packageStatus: 'Prepared and locally verified. Not published to PyPI.',
  extensionStatus: 'Prepared and locally packaged. Not published to Marketplace.',
  domainStatus: 'Available at /tongalang/ in this build. Subdomain deployment is pending owner approval.',
} as const;

export const tongaLangNavigation = [
  {
    label: 'Start here',
    items: [
      { href: '/tongalang/learn/', label: 'Learn' },
      { href: '/tongalang/examples/', label: 'Examples' },
      { href: '/playground/', label: 'Playground', external: false },
    ],
  },
  {
    label: 'Documentation',
    items: [
      { href: '/tongalang/docs/', label: 'Overview' },
      { href: '/tongalang/docs/installation/', label: 'Installation' },
      { href: '/tongalang/docs/language/', label: 'Language reference' },
      { href: '/tongalang/docs/cli/', label: 'CLI reference' },
      { href: '/tongalang/docs/runtime/', label: 'Runtime architecture' },
      { href: '/tongalang/docs/errors/', label: 'Errors and troubleshooting' },
      { href: '/tongalang/docs/features/', label: 'Feature matrix' },
    ],
  },
  {
    label: 'Project',
    items: [
      { href: '/tongalang/ecosystem/', label: 'Ecosystem' },
      { href: '/tongalang/about/', label: 'About' },
      { href: '/tongalang/contribute/', label: 'Contribute' },
      { href: '/tongalang/roadmap/', label: 'Roadmap' },
    ],
  },
] as const;

export type DocBlock =
  | { type: 'paragraph'; text: string }
  | { type: 'heading'; text: string; id?: string }
  | { type: 'list'; items: string[]; ordered?: boolean }
  | { type: 'code'; language: 'tongalang' | 'bash' | 'text'; code: string; label?: string }
  | { type: 'note'; title: string; text: string }
  | { type: 'table'; headers: string[]; rows: string[][] }
  | { type: 'links'; items: Array<{ href: string; label: string }> };

export interface TongaLangDoc {
  slug: string;
  title: string;
  description: string;
  summary: string;
  blocks: DocBlock[];
}

export const tongaLangDocs: TongaLangDoc[] = [
  {
    slug: 'installation',
    title: 'Installation',
    description:
      'Install and run the pinned TongaLang interpreter on Windows, macOS or Linux, with honest package and release status.',
    summary: 'Python 3.10+, a local wheel, source installation and release status.',
    blocks: [
      {
        type: 'note',
        title: 'Publication status',
        text: 'The Python package and CLI are prepared and locally verified in this repository. They are not on PyPI yet. The existing TongaLang 0.2.0 desktop release is public on GitHub; the commands below for the new CLI use a local build until Leo approves publication.',
      },
      { type: 'heading', text: 'Requirements', id: 'requirements' },
      {
        type: 'list',
        items: [
          'Python 3.10 or newer. The source uses modern type syntax such as int | None.',
          'PLY 3.11, installed automatically by the package.',
          'A terminal. The desktop IDE additionally needs Python Tkinter.',
        ],
      },
      { type: 'heading', text: 'Install the local runtime package', id: 'local-package' },
      {
        type: 'paragraph',
        text: 'From the tongalang/ distribution directory in this portfolio repository, build and install the wheel in a virtual environment. This is the reproducible path that works before PyPI publication.',
      },
      {
        type: 'code',
        language: 'bash',
        label: 'Build and install locally',
        code: `python -m venv .venv
source .venv/bin/activate
# Windows PowerShell: .venv\\Scripts\\Activate.ps1
python -m pip install --upgrade pip build
python -m build
python -m pip install dist/tongalang-0.2.0-py3-none-any.whl
tongalang --version
tongalang examples/01_mazyina.tg`,
      },
      { type: 'heading', text: 'Install from the canonical source', id: 'source' },
      {
        type: 'paragraph',
        text: 'The canonical repository keeps the existing main.py workflow. It does not yet contain the new packaging overlay, so use its documented source installation until that work is merged upstream or the package is published.',
      },
      {
        type: 'code',
        language: 'bash',
        label: 'Canonical source checkout',
        code: `git clone https://github.com/leomabuku/TongaLang
cd TongaLang
python -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python main.py examples/01_mazyina.tg`,
      },
      { type: 'heading', text: 'Platform notes', id: 'platforms' },
      {
        type: 'table',
        headers: ['Platform', 'Runtime CLI', 'Desktop IDE'],
        rows: [
          ['Windows', 'Use py -3 if python is not on PATH. Activate with .venv\\Scripts\\activate.', 'The public v0.2.0 per-user installer is available from GitHub Releases. It is not code-signed.'],
          ['macOS', 'Use python3 and source .venv/bin/activate.', 'Source installation requires Python with Tkinter.'],
          ['Linux', 'Use python3 and source .venv/bin/activate.', 'Install your distribution’s Python Tkinter package before launching the GUI.'],
        ],
      },
      { type: 'heading', text: 'After an approved PyPI release', id: 'pypi' },
      {
        type: 'paragraph',
        text: 'The intended commands are below. They are a release target, not currently working distribution claims. The tongalang name returned HTTP 404 from PyPI on 4 December 2026, but Leo must confirm the name and publishing account before release.',
      },
      {
        type: 'code',
        language: 'bash',
        label: 'Planned commands after publication',
        code: `python -m pip install tongalang
tongalang --version
tongalang run hello.tg

# Optional isolated tool installation
pipx install tongalang
uv tool install tongalang`,
      },
      {
        type: 'note',
        title: 'License gate',
        text: 'The canonical repository has no declared license yet. Local builds verify the software; they do not grant redistribution rights. A public package release needs an owner-approved license first.',
      },
      {
        type: 'links',
        items: [
          { href: '/tongalang/docs/cli/', label: 'CLI reference' },
          { href: tongaLang.releases, label: 'Existing GitHub releases' },
          { href: '/tongalang/ecosystem/', label: 'Distribution channel status' },
        ],
      },
    ],
  },
  {
    slug: 'cli',
    title: 'CLI reference',
    description: 'Use the tongalang command and python -m tongalang with verified options, exit codes and examples.',
    summary: 'One command, two invocation forms and predictable exit codes.',
    blocks: [
      {
        type: 'paragraph',
        text: 'The package exposes the same CLI through the tongalang console script and python -m tongalang. Both execute the pinned interpreter. The existing python main.py FILE.tg workflow in the canonical repository remains unchanged.',
      },
      {
        type: 'code',
        language: 'bash',
        label: 'Usage',
        code: `tongalang [--version] [--max-loop N] [--max-call-depth N] FILE
python -m tongalang [options] FILE`,
      },
      {
        type: 'table',
        headers: ['Option', 'Meaning', 'Default'],
        rows: [
          ['--version', 'Print TongaLang 0.2.0 and exit.', 'None'],
          ['--max-loop N', 'Maximum iterations for each loop. N must be at least 1.', '10000'],
          ['--max-call-depth N', 'Maximum nested function calls. N must be at least 1.', '250'],
          ['--help', 'Print command help.', 'None'],
        ],
      },
      { type: 'heading', text: 'Run a program', id: 'run' },
      {
        type: 'code',
        language: 'bash',
        label: 'Examples',
        code: `tongalang examples/01_mazyina.tg
python -m tongalang examples/06_milimo.tg
tongalang --max-loop 1000 examples/03_kuinduluka_kufumbwa.tg`,
      },
      { type: 'heading', text: 'Exit codes', id: 'exit-codes' },
      {
        type: 'table',
        headers: ['Code', 'Meaning'],
        rows: [
          ['0', 'Help or version printed, or the program completed successfully.'],
          ['1', 'The source file could not be read, or the program failed.'],
          ['2', 'Invalid command-line usage.'],
          ['130', 'Execution was interrupted by the user.'],
        ],
      },
      {
        type: 'note',
        title: 'Resource limits are not a sandbox',
        text: 'Loop and call-depth limits prevent accidental runaway programs. The CLI still runs with the permissions of your user account. Do not execute untrusted .tg files as if they were sandboxed.',
      },
      {
        type: 'code',
        language: 'tongalang',
        label: 'hello.tg',
        code: `mulimo matalikilo() {
    amba("Mulibwanji, TongaLang!")
}`,
      },
    ],
  },
  {
    slug: 'language',
    title: 'Language reference',
    description: 'The verified TongaLang 0.2.0 grammar, values, operators, control flow, functions, input and built-ins.',
    summary: 'A compact tour of the syntax the interpreter actually implements.',
    blocks: [
      {
        type: 'paragraph',
        text: 'TongaLang is a small interpreted language. It uses Tonga-derived keywords, C-style braces and no semicolons. Every program starts at mulimo matalikilo(). This page describes the pinned 0.2.0 implementation, not a proposed future language.',
      },
      { type: 'heading', text: 'Program structure', id: 'structure' },
      {
        type: 'code',
        language: 'tongalang',
        label: 'hello.tg',
        code: `mulimo matalikilo() {
    zina zyina = "Leo"
    amba("Mulibwanji, " + zyina)
}`,
      },
      {
        type: 'list',
        items: [
          'Function declarations and global variable declarations may appear at top level.',
          'Executable statements such as amba() must be inside matalikilo() or another function.',
          'Identifiers and keywords are case-insensitive. AGE, Age and age refer to the same identifier.',
          'Line comments start with //. Block comments use /* ... */.',
        ],
      },
      { type: 'heading', text: 'Values and variables', id: 'values' },
      {
        type: 'table',
        headers: ['Kind', 'Syntax', 'Notes'],
        rows: [
          ['Number', '42, 3.14', 'Integers and decimals share the number type.'],
          ['Text', '"hello"', 'Double quotes. Escapes: \\n, \\t, \\r, \\\\ and \\".'],
          ['Boolean', 'iiyi, pepe', 'Printed as True and False.'],
          ['Nothing', 'pilula with no value', 'A function can return nothing.'],
        ],
      },
      {
        type: 'code',
        language: 'tongalang',
        label: 'Variables and interpolation',
        code: `zina izina = "Leo"
zina myaka = 20

mulimo matalikilo() {
    amba("Zyina: $izina")
    amba("Myaka: \${myaka}")
}`,
      },
      {
        type: 'paragraph',
        text: 'Use zina to declare a variable and = to assign a new value. Variables are lexically scoped. Global variables are declared outside functions; each loop iteration receives a fresh local scope.',
      },
      { type: 'heading', text: 'Operators', id: 'operators' },
      {
        type: 'table',
        headers: ['Group', 'Operators'],
        rows: [
          ['Arithmetic', '+  -  *  /  %'],
          ['Comparison', '> or inda, < or ceya, >=, <=, == or eelana, !='],
          ['Logic', '&& or aa, || or naa, ! or tee'],
          ['Grouping', '( ... ), commas between arguments'],
        ],
      },
      {
        type: 'list',
        items: [
          '+ adds numbers or concatenates when either side is text.',
          'Ordering comparisons require numbers. Equality works across the implemented value types.',
          'Boolean operators return Boolean values and evaluate both operands; they do not use Python-style short-circuiting.',
          'Precedence, lowest to highest: ||, &&, equality, comparison, +/-, */%, unary ! and unary -.',
        ],
      },
      { type: 'heading', text: 'Conditions', id: 'conditions' },
      {
        type: 'code',
        language: 'tongalang',
        label: 'Conditionals',
        code: `mulimo matalikilo() {
    zina namba = 18

    kuti (namba ceya 13) {
        amba("Mwana")
    } naaba (namba ceya 20) {
        amba("Sukulu")
    } nakunyina {
        amba("Mukululu")
    }
}`,
      },
      { type: 'heading', text: 'Loops', id: 'loops' },
      {
        type: 'code',
        language: 'tongalang',
        label: 'While and inclusive range',
        code: `mulimo matalikilo() {
    zina i = 1
    kufumbwa (i ceya 4) {
        amba(i)
        i = i + 1
    }

    induluka j kuzwa 5 kusika 2 {
        amba(j)
    }
}`,
      },
      {
        type: 'list',
        items: [
          'kufumbwa (condition) { ... } repeats while the condition is truthy.',
          'induluka i kuzwa start kusika end { ... } includes both ends and supports descending ranges. There is no step expression.',
          'cita { ... } kusikila (condition) executes at least once, then stops when the condition becomes true.',
          'leka breaks out of the nearest loop.',
        ],
      },
      { type: 'heading', text: 'Functions', id: 'functions' },
      {
        type: 'code',
        language: 'tongalang',
        label: 'Functions',
        code: `mulimo yungizya(a, b) {
    pilula a + b
}

mulimo matalikilo() {
    amba(yungizya(10, 20))
}`,
      },
      {
        type: 'paragraph',
        text: 'Functions may be called before their declaration. Argument count is checked at runtime. matalikilo must exist and must not take parameters. Recursion is bounded by the CLI or embedding configuration.',
      },
      { type: 'heading', text: 'Input and output', id: 'io' },
      {
        type: 'code',
        language: 'tongalang',
        label: 'Input',
        code: `mulimo matalikilo() {
    amba("Lemba zyina:")
    zina zyina = bala()
    amba("Mulibwanji, " + zyina)
}`,
      },
      {
        type: 'paragraph',
        text: 'amba(value) prints a value and amba() prints a blank line. bala() reads one line; bala("prompt") prints the prompt without adding a newline. Numeric input is converted to a number when possible, while other input remains text. EOF raises an error.',
      },
      { type: 'heading', text: 'Native functions', id: 'builtins' },
      {
        type: 'table',
        headers: ['Function', 'Behaviour'],
        rows: [
          ['mpati(a, b)', 'Return the larger value.'],
          ['inini(a, b)', 'Return the smaller value.'],
          ['ngamabala(x)', 'Return true when x is text.'],
          ['ninamba(x)', 'Return true when x is a number, excluding Boolean values.'],
          ['namba(x)', 'Convert a number or numeric text to a number.'],
          ['mabala(x)', 'Convert a value to text.'],
        ],
      },
      {
        type: 'code',
        language: 'tongalang',
        label: 'Native functions',
        code: `mulimo matalikilo() {
    zina namba = namba("42")
    amba(mpati(namba, 10))
    amba(ngamabala("TongaLang"))
    amba(ninamba(iiyi))
}`,
      },
      { type: 'heading', text: 'Not implemented in 0.2.0', id: 'limitations' },
      {
        type: 'list',
        items: [
          'Arrays, lists, dictionaries and other collection literals.',
          'Modules, imports, packages and a public package registry.',
          'Classes, objects, inheritance and methods.',
          'Try/catch/finally and user-defined exceptions.',
          'File-system or network access from language code.',
          'A step expression in range loops.',
          'String ordering comparisons.',
        ],
      },
      {
        type: 'links',
        items: [
          { href: '/tongalang/docs/features/', label: 'Verified feature matrix' },
          { href: tongaLang.reference, label: 'Upstream complete language reference' },
          { href: '/tongalang/examples/', label: 'Run the bundled examples' },
        ],
      },
    ],
  },
  {
    slug: 'runtime',
    title: 'Runtime architecture',
    description: 'How the TongaLang lexer, PLY parser, AST, environments and interpreter execute a program.',
    summary: 'A readable pipeline with a stable Python API and explicit limits.',
    blocks: [
      {
        type: 'code',
        language: 'text',
        label: 'Execution pipeline',
        code: `source text
  -> lexer tokens
  -> PLY parser
  -> typed AST
  -> function collection and global declarations
  -> matalikilo()
  -> interpreter evaluation and output`,
      },
      { type: 'heading', text: 'Components', id: 'components' },
      {
        type: 'table',
        headers: ['File', 'Responsibility'],
        rows: [
          ['lexer.py', 'Recognises comments, literals, identifiers, keywords and operators; tracks line and column.'],
          ['parser.py', 'Defines grammar and precedence with PLY and creates typed AST nodes.'],
          ['ast_nodes.py', 'Data structures for statements and expressions.'],
          ['environment.py', 'Lexical scopes, declaration and assignment rules.'],
          ['interpreter.py', 'Evaluates expressions, executes statements and manages calls and loops.'],
          ['native_functions.py', 'The six built-in conversion, type and min/max functions.'],
          ['diagnostics.py', 'Side-effect-free diagnostics and guarded source fixes.'],
          ['errors.py', 'Bilingual error types with codes, locations and hints.'],
          ['runner.py', 'Public run_source, run_file and safe_* helpers.'],
        ],
      },
      { type: 'heading', text: 'Python API', id: 'api' },
      {
        type: 'code',
        language: 'text',
        label: 'Public API',
        code: `from tongalang import run_source, run_file, analyze_source

run_file("examples/01_mazyina.tg")
run_source('mulimo matalikilo() { amba("Hello") }')
diagnostics = analyze_source('mulimo matalikilo( {')`,
      },
      {
        type: 'paragraph',
        text: 'The importable API is part of the pinned package. run_source and run_file raise TongaLangError subclasses on language failures. The safe_* helpers print a formatted diagnostic and return False instead. Internal modules are implementation details unless documented upstream.',
      },
      { type: 'heading', text: 'Execution model', id: 'execution' },
      {
        type: 'list',
        items: [
          'The interpreter collects all function declarations before execution, allowing forward calls.',
          'Global variable declarations run before matalikilo(). Other top-level executable statements are rejected.',
          'Main and each user function receive a local scope. Blocks and loop bodies use child scopes.',
          'Loop iteration and call-depth limits raise typed errors rather than hanging silently.',
          'bala() uses standard input. The desktop IDE supplies a thread-safe queue; the browser worker supplies bounded lines.',
        ],
      },
      { type: 'heading', text: 'Source pin and distribution', id: 'source-pin' },
      {
        type: 'paragraph',
        text: 'The browser runtime and distribution mirror use the v0.2.0 release commit 956909b5f64d9114b2796397727be4f665726703. Canonical main was checked at e94ecf8143736687790f8c10adb9b550ac8e9f80 on 4 December 2026; its newer commits change attribution, links, the desktop GUI and installer, not the interpreter files copied into this package. Keeping the release pin makes local results reproducible.',
      },
      { type: 'heading', text: 'Browser playground', id: 'browser' },
      {
        type: 'paragraph',
        text: 'The existing /playground/ route runs this same pinned Python implementation through Pyodide in a dedicated Web Worker. It is not a second interpreter. Source and input stay in the browser; the worker limits source size, input, output, iterations, call depth and cooperative execution time.',
      },
      {
        type: 'note',
        title: 'Different trust boundary',
        text: 'The browser worker is bounded but is not a general-purpose untrusted-code sandbox. The desktop and CLI runtime execute with the user’s operating-system permissions.',
      },
      {
        type: 'links',
        items: [
          { href: '/playground/', label: 'Open the real browser playground' },
          { href: tongaLang.source, label: 'Inspect canonical source' },
          { href: '/tongalang/docs/errors/', label: 'Errors and diagnostics' },
        ],
      },
    ],
  },
  {
    slug: 'errors',
    title: 'Errors and troubleshooting',
    description: 'Read TongaLang diagnostics, fix common mistakes and distinguish language errors from setup problems.',
    summary: 'Bilingual messages, source locations and practical next steps.',
    blocks: [
      {
        type: 'paragraph',
        text: 'TongaLang errors carry a Tonga message, an English message, a stable code where available, a hint and a source line/column when the error is tied to source code. The desktop IDE adds side-effect-free analysis and guarded fixes; the CLI prints the formatted error and exits nonzero.',
      },
      {
        type: 'code',
        language: 'text',
        label: 'Example diagnostic shape',
        code: `Error: Unexpected token "{" of type LBRACE.
Location: line 1, column 22
Code: TL-S102
Hint: Check the statement grammar near this location.`,
      },
      { type: 'heading', text: 'Common problems', id: 'common-problems' },
      {
        type: 'table',
        headers: ['Problem', 'Likely cause', 'Next step'],
        rows: [
          ['Missing main function', 'No mulimo matalikilo() declaration.', 'Add the required zero-parameter entry point.'],
          ['Unexpected semicolon', 'TongaLang does not use semicolons.', 'Remove the semicolon.'],
          ['Unexpected end of file', 'A brace, parenthesis or expression is incomplete.', 'Check delimiters near the reported final line.'],
          ['Undefined variable', 'The name is not declared in the current or parent scope.', 'Check spelling, case and scope.'],
          ['Wrong argument count', 'The call does not match the function parameters.', 'Pass the exact number of arguments.'],
          ['bala() input exhausted', 'The program requested more lines than were supplied.', 'Provide one input line per bala() call.'],
          ['Loop limit exceeded', 'A loop ran to the configured safety limit.', 'Check the condition or raise --max-loop intentionally.'],
          ['CLI not found in VS Code', 'The extension cannot find tongalang on PATH.', 'Set tongalang.executablePath to the absolute command path.'],
        ],
      },
      { type: 'heading', text: 'Setup troubleshooting', id: 'setup' },
      {
        type: 'list',
        items: [
          'If python is not recognised on Windows, try py -3 and use the Python launcher for venv creation.',
          'If imports fail after installation, verify that the virtual environment is active and run python -m pip show tongalang.',
          'If the GUI does not open, install the platform’s Tkinter package. The CLI does not need Tkinter.',
          'If PowerShell blocks venv activation, follow the official Python virtual-environment guidance for your installation rather than disabling all execution controls.',
          'If a browser run reaches a limit, reduce output or loop work before increasing any limit.',
        ],
      },
      {
        type: 'note',
        title: 'Report a useful bug',
        text: 'Include the TongaLang version, operating system, Python version, invocation, minimal .tg program, full diagnostic and expected result. Never include credentials or private learner data.',
      },
      {
        type: 'links',
        items: [
          { href: tongaLang.issues, label: 'Open a canonical GitHub issue' },
          { href: '/tongalang/contribute/', label: 'Contribution guide' },
          { href: '/tongalang/docs/features/', label: 'Check whether a feature exists' },
        ],
      },
    ],
  },
  {
    slug: 'features',
    title: 'Feature matrix',
    description: 'A source-backed matrix of implemented TongaLang features, test coverage, documentation and known limits.',
    summary: 'What works in 0.2.0, what is tested and what is not planned yet.',
    blocks: [
      {
        type: 'paragraph',
        text: 'Implemented means present in the pinned source. Verified means covered by the copied upstream runtime tests, the added CLI tests or the existing real-browser execution tests. Planned means proposed, not available today.',
      },
      {
        type: 'table',
        headers: ['Feature', 'Implemented?', 'Verified by test?', 'Documentation', 'Known limitation', 'Plan'],
        rows: [
          ['Required matalikilo entry point', 'Yes', 'Yes', 'Language reference', 'Must have zero parameters.', 'Maintain'],
          ['Variables and lexical scope', 'Yes', 'Yes', 'Language reference', 'No references or pointer types.', 'Maintain'],
          ['Numbers, text and Booleans', 'Yes', 'Yes', 'Language reference', 'No collection or null literal.', 'Maintain'],
          ['String interpolation', 'Yes', 'Yes', 'Language reference', '$name and ${name} only.', 'Maintain'],
          ['Arithmetic and comparison', 'Yes', 'Yes', 'Language reference', 'Ordering comparisons are numeric only.', 'Maintain'],
          ['Boolean logic', 'Yes', 'Yes', 'Language reference', 'Both operands are evaluated.', 'Review later'],
          ['If / else-if / else', 'Yes', 'Yes', 'Language reference', 'No pattern matching.', 'Maintain'],
          ['While loop', 'Yes', 'Yes', 'Language reference', 'Configurable iteration limit.', 'Maintain'],
          ['Inclusive range loop', 'Yes', 'Yes', 'Language reference', 'Ascending/descending only; no step.', 'Step not scheduled'],
          ['Do-until and break', 'Yes', 'Yes', 'Language reference', 'Break applies to nearest loop.', 'Maintain'],
          ['Functions, parameters and return', 'Yes', 'Yes', 'Language reference', 'No closures, lambdas or methods.', 'Maintain'],
          ['Input with bala()', 'Yes', 'Yes', 'Language reference', 'One line per call; numeric auto-conversion.', 'Maintain'],
          ['Six native functions', 'Yes', 'Yes', 'Language reference', 'No modules or user package imports.', 'Maintain'],
          ['Bilingual diagnostics', 'Yes', 'Yes', 'Errors', 'Some internal errors have no stable code.', 'Improve incrementally'],
          ['Importable Python API', 'Yes', 'Yes', 'Runtime architecture', 'Internal modules are not a stability promise.', 'Document public surface'],
          ['Console CLI and python -m', 'Yes', 'Yes', 'CLI reference', 'Package is not published to PyPI.', 'Publish after approval'],
          ['Browser execution', 'Yes', 'Yes', 'Playground', 'Bounded worker; no desktop IDE tools.', 'Maintain'],
          ['Arrays and dictionaries', 'No', 'No', 'Language limitations', 'Not applicable', 'Not currently planned'],
          ['Modules and imports', 'No', 'No', 'Language limitations', 'Not applicable', 'Later, if there is user need'],
          ['Classes and objects', 'No', 'No', 'Language limitations', 'Not applicable', 'Not currently planned'],
          ['Exception syntax', 'No', 'No', 'Language limitations', 'Runtime errors stop execution.', 'Not currently planned'],
          ['File and network access', 'No', 'No', 'Language limitations', 'Not applicable', 'Not currently planned'],
        ],
      },
      {
        type: 'note',
        title: 'Evidence scope',
        text: 'The local distribution suite runs 156 tests, including copied lexer, parser, interpreter, diagnostics, safety and example-integrity tests plus seven CLI tests. The portfolio suite separately executes all 17 examples in real WebAssembly Python. GUI tests remain in the canonical desktop repository.',
      },
    ],
  },
];

export const tongaLangRoadmap = {
  now: [
    'Keep the pinned runtime, CLI, examples and documentation reproducible.',
    'Confirm the PyPI package name and select an upstream license before publication.',
    'Preserve bilingual diagnostics and regression coverage.',
    'Validate the local VS Code highlighting and run-file workflow.',
  ],
  next: [
    'Publish the first approved Python runtime package and GitHub release.',
    'Add release CI that builds and tests wheel and sdist artifacts.',
    'Add lightweight Neovim and Vim syntax support after VS Code stabilises.',
    'Publish a GitHub Linguist definition for .tg files.',
  ],
  later: [
    'Evaluate progressive lessons, autocomplete and a variable inspector.',
    'Consider a language server only with a maintainer and demonstrated need.',
    'Review educational impact with Tonga educators rather than assuming it.',
  ],
  notPlanned: [
    'Replacing Python, JavaScript or other established languages.',
    'A JavaScript rewrite whose main purpose is an npm presence.',
    'Unrestricted server-side execution of submitted playground code.',
  ],
} as const;
