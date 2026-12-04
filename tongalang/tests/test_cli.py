from __future__ import annotations

import subprocess
import sys
from pathlib import Path

import pytest


def run_cli(*args: str, cwd: Path | None = None) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-m", "tongalang", *args],
        cwd=cwd,
        text=True,
        capture_output=True,
        timeout=15,
        check=False,
    )


def test_version() -> None:
    result = run_cli("--version")
    assert result.returncode == 0
    assert result.stdout.strip() == "TongaLang 0.2.0"


def test_help_without_file() -> None:
    result = run_cli()
    assert result.returncode == 0
    assert "Run TongaLang .tg source files" in result.stdout
    assert "TongaLang was created by Leo Mabuku" in result.stdout


def test_runs_a_real_program(tmp_path: Path) -> None:
    program = tmp_path / "hello.tg"
    program.write_text(
        'mulimo matalikilo() {\n    amba("Mulibwanji, TongaLang!")\n}\n',
        encoding="utf-8",
    )
    result = run_cli(str(program), cwd=tmp_path)
    assert result.returncode == 0, result.stderr
    assert result.stdout.strip() == "Mulibwanji, TongaLang!"


def test_missing_file_returns_nonzero(tmp_path: Path) -> None:
    result = run_cli(str(tmp_path / "missing.tg"), cwd=tmp_path)
    assert result.returncode == 1
    assert "Error:" in result.stdout


def test_syntax_error_returns_nonzero(tmp_path: Path) -> None:
    program = tmp_path / "broken.tg"
    program.write_text("mulimo matalikilo( {\n", encoding="utf-8")
    result = run_cli(str(program), cwd=tmp_path)
    assert result.returncode == 1
    assert "Error:" in result.stdout


def test_rejects_nonpositive_limits() -> None:
    result = run_cli("--max-loop", "0")
    assert result.returncode == 2
    assert "must be at least 1" in result.stderr


def test_unknown_option_returns_usage_error() -> None:
    result = run_cli("--not-an-option")
    assert result.returncode == 2
    assert "unrecognized arguments" in result.stderr
