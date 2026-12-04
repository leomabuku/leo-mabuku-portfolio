# Provenance and synchronisation

Canonical source: https://github.com/leomabuku/TongaLang

Pinned revision: `956909b5f64d9114b2796397727be4f665726703` (v0.2.0).

Current canonical `main` was compared on 4 December 2026 at
`e94ecf8143736687790f8c10adb9b550ac8e9f80`, nine commits ahead of the pin.
Those changes affect branding, attribution, corrected GitHub links and the
desktop GUI/installer. They do not change the lexer, parser, AST, diagnostics,
interpreter, native functions, runtime examples or copied test files. The
distribution therefore remains pinned to the release commit rather than
silently following `main`.

The files in `src/tongalang/` are copied unchanged from that revision, except:

- `cli.py` is new distribution work.
- `__main__.py` is new distribution work.
- `__init__.py` remains the upstream file and exposes the existing public API.

The 17 `.tg` files in `examples/` and the copied runtime tests are also upstream
files. GUI, Test Lab, branding and desktop packaging code stay in the canonical
repository.

This mirror is a deliberate vendor strategy, not a competing source of truth. It
exists so the portfolio repository can build and test an installable runtime
without making a second place for language development. Do not edit the
lexer, parser, AST, diagnostics, runtime or native functions here as the first
copy of a change. Open the change in `leomabuku/TongaLang`, then run:

```bash
python scripts/sync-upstream.py /path/to/TongaLang
```

Review the resulting diff and record the new revision in this file,
`pyproject.toml` when the version changes, and the website metadata.
