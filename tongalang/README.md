# TongaLang runtime package

TongaLang was created by **Leo Mabuku**. It is a small interpreted educational
programming language with Tonga-derived keywords, implemented in Python with
PLY.

This directory is a **pinned distribution mirror**, not a competing source of
truth. The canonical repository remains
[leomabuku/TongaLang](https://github.com/leomabuku/TongaLang). Interpreter changes
must land there first and then be synchronised here with
`python scripts/sync-upstream.py /path/to/TongaLang`.

## Current release status

- Interpreter version: **0.2.0**, pinned upstream revision
  `956909b5f64d9114b2796397727be4f665726703`.
- Wheel, source distribution and console command: **prepared and tested locally**.
- PyPI publication: **not published**. The `tongalang` name returned HTTP 404 on
  4 December 2026, but Leo must confirm the name and publishing account before a
  release.
- License: **not selected upstream**. Local builds are for verification only;
  public redistribution or PyPI publication needs an owner-approved license.

## Install from this local checkout

Python 3.10 or newer is required. From this directory:

```bash
python -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
python -m pip install --upgrade pip
python -m pip install .
tongalang --version
tongalang examples/01_mazyina.tg
python -m tongalang examples/06_milimo.tg
```

To build and install the actual wheel in a clean environment:

```bash
python -m pip install build
python -m build
python -m pip install dist/tongalang-0.2.0-py3-none-any.whl
```

After a future approved PyPI release, the intended experience is:

```bash
python -m pip install tongalang
pipx install tongalang       # optional isolated command
uv tool install tongalang    # optional modern Python workflow
```

Those commands are a release target, not a claim that a package is currently
available on PyPI.

## CLI

```text
tongalang [--version] [--max-loop N] [--max-call-depth N] FILE
python -m tongalang [options] FILE
```

Exit codes:

| Code | Meaning |
| --- | --- |
| 0 | Help/version printed, or the program completed. |
| 1 | The source file could not be read or the program failed. |
| 2 | Invalid command-line usage. |
| 130 | Execution was interrupted by the user. |

Both invocation forms execute the same pinned interpreter. The existing
`python main.py examples/01_mazyina.tg` workflow in the canonical repository is
unchanged.

## Tests

```bash
python -m pip install -e ".[test]"
python -m pytest
```

For the prepared mirror, install `pytest` separately:

```bash
python -m pip install pytest
python -m pytest
```

The suite includes copied upstream lexer, parser, interpreter, diagnostics,
error, safety and example-integrity tests, plus CLI tests. GUI and Test Lab tests
stay in the canonical desktop repository and are not part of the runtime wheel.

## Documentation and contribution

- Language reference: https://github.com/leomabuku/TongaLang/blob/main/TONGALANG_LANGUAGE_REFERENCE.md
- Local documentation site: https://leomabuku.me/tongalang/
- Contribution guide: [CONTRIBUTING.md](CONTRIBUTING.md)
- Release policy: [RELEASE.md](RELEASE.md)
- Support policy: [SUPPORT.md](SUPPORT.md)
- License status: [LICENSE-STATUS.md](LICENSE-STATUS.md)

See [PROVENANCE.md](PROVENANCE.md) for exactly which files are upstream and which
are distribution work.
