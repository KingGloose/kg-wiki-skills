#!/usr/bin/env python3
"""文档转文字 CLI 入口：PDF(Docling) / Office(MarkItDown) / 纯文本。"""
from __future__ import annotations

import argparse
import json
import sys

from media_to_text import MediaToTextError, to_text


def main() -> int:
    parser = argparse.ArgumentParser(description="把本地文档转成文字/Markdown（仅文档类型）")
    parser.add_argument("source", help="本地文档路径（PDF/Office/txt/md）")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    try:
        result = to_text(args.source)
    except (MediaToTextError, FileNotFoundError) as error:
        print(f"[错误] {error}", file=sys.stderr)
        return 1
    if args.json:
        print(json.dumps({
            "text": result.text,
            "kind": result.kind.value,
            "backend": result.backend,
            "metadata": result.metadata,
            "warnings": result.warnings,
        }, ensure_ascii=False))
    else:
        print(result.text)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
