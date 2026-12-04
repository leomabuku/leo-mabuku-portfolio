#!/usr/bin/env python3
"""Copy the pinned runtime surface from a canonical TongaLang checkout."""
from __future__ import annotations

import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE_FILES = (
    "__init__.py", "ast_nodes.py", "ast_visualizer.py", "diagnostics.py",
    "environment.py", "errors.py", "interpreter.py", "lexer.py",
    "native_functions.py", "parser.py", "runner.py",
)
TEST_FILES = (
    "test_ast_visualizer.py", "test_diagnostics.py", "test_errors.py",
    "test_interpreter.py", "test_lexer.py", "test_parser.py",
)
ADVERSARIAL_FILES = (
    "test_error_contract.py", "test_examples_integrity.py",
    "test_interpreter_safety.py", "test_lexer_adversarial.py",
    "test_parser_adversarial.py",
)


def main() -> int:
    if len(sys.argv) != 2:
        print("Usage: python scripts/sync-upstream.py /path/to/TongaLang")
        return 2
    source = Path(sys.argv[1]).resolve()
    if not (source / "tongalang" / "lexer.py").is_file():
        print(f"Not a TongaLang checkout: {source}")
        return 2
    for name in SOURCE_FILES:
        shutil.copy2(source / "tongalang" / name, ROOT / "src" / "tongalang" / name)
    for name in TEST_FILES:
        shutil.copy2(source / "tests" / name, ROOT / "tests" / name)
    for name in ADVERSARIAL_FILES:
        shutil.copy2(source / "tests" / "adversarial" / name, ROOT / "tests" / "adversarial" / name)
    for path in (source / "examples").glob("*.tg"):
        shutil.copy2(path, ROOT / "examples" / path.name)
    print("Runtime, examples and runtime tests synchronised. Review PROVENANCE.md and version metadata.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
