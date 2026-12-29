#!/usr/bin/env python3
"""Entry point: python run.py daily | collect | weekly | push | serve | doctor."""
from app.cli import main

if __name__ == "__main__":
    raise SystemExit(main())

