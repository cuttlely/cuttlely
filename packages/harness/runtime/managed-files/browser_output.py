"""Redact caller-approved page text before the static browser exposes it to a model."""

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from redact import redact_sensitive_text


def main():
    limit = 512 * 1024
    packet = sys.stdin.buffer.read(limit + 1)
    if len(packet) > limit:
        raise ValueError
    values = json.loads(packet)
    if not isinstance(values, list) or len(values) != 4 or any(not isinstance(v, str) for v in values):
        raise ValueError
    print(json.dumps([redact_sensitive_text(v, force=True) for v in values], ensure_ascii=False))


if __name__ == "__main__":
    try:
        main()
    except Exception:
        # Never send raw page data or error details across the output boundary.
        sys.exit(1)
