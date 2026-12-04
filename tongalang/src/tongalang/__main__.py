"""Allow ``python -m tongalang`` to use the same CLI as ``tongalang``."""
from .cli import main

raise SystemExit(main())
