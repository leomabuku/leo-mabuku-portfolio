"""Command-line interface for the installable TongaLang runtime."""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

from . import __version__
from .runner import safe_run_file


def _positive_int(value: str) -> int:
    try:
        number = int(value)
    except ValueError as error:
        raise argparse.ArgumentTypeError("must be an integer") from error
    if number < 1:
        raise argparse.ArgumentTypeError("must be at least 1")
    return number


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="tongalang",
        description="Run TongaLang .tg source files.",
        epilog="TongaLang was created by Leo Mabuku. Documentation: https://leomabuku.me/tongalang/",
    )
    parser.add_argument("file", nargs="?", help="Path to the TongaLang .tg file to run.")
    parser.add_argument(
        "--version", action="version", version=f"TongaLang {__version__}"
    )
    parser.add_argument(
        "--max-loop",
        type=_positive_int,
        default=10000,
        metavar="N",
        help="Maximum iterations for each loop (default: 10000).",
    )
    parser.add_argument(
        "--max-call-depth",
        type=_positive_int,
        default=250,
        metavar="N",
        help="Maximum nested function calls (default: 250).",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    if args.max_loop < 1:
        parser.error("--max-loop must be at least 1")
    if args.max_call_depth < 1:
        parser.error("--max-call-depth must be at least 1")

    if not args.file:
        parser.print_help()
        return 0

    try:
        success = safe_run_file(
            Path(args.file),
            max_loop_iterations=args.max_loop,
            max_call_depth=args.max_call_depth,
        )
    except KeyboardInterrupt:
        print("\nExecution cancelled.", file=sys.stderr)
        return 130
    return 0 if success else 1


if __name__ == "__main__":
    raise SystemExit(main())
