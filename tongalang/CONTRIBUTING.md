# Contributing to TongaLang

TongaLang was created by Leo Mabuku. Contributions are welcome once the owner
has approved a public license and support policy. Until then, use issues for
concrete bug reports and proposals, and do not assume redistribution rights.

## Where changes belong

The canonical source is https://github.com/leomabuku/TongaLang. The runtime
mirror in this portfolio repository is for packaging and website integration.
Language changes belong upstream first.

## Development setup

Use Python 3.10 or newer.

```bash
git clone https://github.com/leomabuku/TongaLang
cd TongaLang
python -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt -r requirements-dev.txt
python -m pytest -q
```

Run an example without opening the desktop IDE:

```bash
python main.py examples/01_mazyina.tg
```

## What makes a good first change

- Reproduce a lexer, parser, runtime or CLI bug with a small `.tg` program.
- Improve an error message without changing the error contract.
- Add an example that demonstrates existing behaviour.
- Improve installation or documentation where the current instructions fail.
- Add a regression test beside the fix.

There is no maintained list of "good first issues" yet. Ask in an issue before
starting a large syntax or runtime change.

## Pull request guide

1. Open or link an issue describing the behaviour.
2. Keep the change focused and avoid unrelated formatting.
3. Add tests for new behaviour and regressions.
4. Update the language reference and changelog when the language changes.
5. Run `python -m pytest -q` and report the result.
6. State compatibility impact for Python and `.tg` programs.
7. Do not include credentials, private learner data or generated build output.

Every change is reviewed by the maintainer. There is no automatic merge or
release path.
