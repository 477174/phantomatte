"""`python -m phantomatte` entry point."""

from __future__ import annotations

import sys

from .adapters.inbound.cli import main

if __name__ == "__main__":
    sys.exit(main())
