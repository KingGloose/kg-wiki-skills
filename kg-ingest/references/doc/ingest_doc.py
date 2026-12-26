#!/usr/bin/env python3
"""把本地文档转成 Markdown 存入 raw/，供后续 AI 解析沉淀。

支持输入：单个文件（PDF / Word / PPT / Excel / txt / md）或文件夹批量处理。
txt/md 为纯文本零第三方依赖；PDF/Office 走可选 Python 文档后端（Docling / MarkItDown）。

用法:
  python ingest_doc.py <文件路径>                     # 单文件
  python ingest_doc.py <文件夹> --batch               # 批量
  python ingest_doc.py <文件夹> --batch --ext pdf,md  # 限定类型
  python ingest_doc.py <输入> --stdout                # 只预览不落盘

网页链接请使用 kg-ingest/scripts/fetch-web.mjs（纯 Node，无需 Python）。
"""
from __future__ import annotations

import argparse
import hashlib
import re
import sys
from datetime import datetime
from pathlib import Path

from media_to_text import MediaToTextError, VaultNotFoundError, find_vault, to_text

REPO_ROOT = None  # 在 main() 里按 --vault 解析
RAW_DIR = None  # 同上

BATCH_EXTS = ("pdf", "docx", "doc", "pptx", "ppt", "xlsx", "xls", "csv", "txt", "md")


def eprint(*a, **k):
    print(*a, file=sys.stderr, **k)


def sanitize(name: str) -> str:
    name = re.sub(r"[\\/:*?\"<>|\n\r\t]", "_", name).strip()
    return name[:60] or "document"


def build_header(src: Path, result, title: str | None) -> str:
    lines = [
        f"# {title or src.stem}",
        "",
        f"- 来源文件: `{src.name}`",
        f"- 原始路径: `{src}`",
        f"- 素材类型: {result.kind.value}",
        f"- 解析后端: {result.backend}",
    ]
    pages = result.metadata.get("pages")
    if pages:
        lines.append(f"- 页数: {pages}")
    lines.append(f"- 摄入日期: {datetime.now().strftime('%Y-%m-%d')}")
    if result.warnings:
        lines.append("")
        for w in result.warnings:
            lines.append(f"> [!] {w}")
    lines += ["", "---", ""]
    return "\n".join(lines)


def out_path_for(src: Path) -> Path:
    date = datetime.now().strftime("%Y-%m-%d")
    legacy = RAW_DIR / f"doc-{date}-{sanitize(src.stem)}.md"
    if legacy.is_file():
        try:
            marker = f"- 原始路径: `{src}`"
            if marker in legacy.read_text(encoding="utf-8", errors="ignore")[:4096]:
                return legacy
        except OSError:
            pass
    source_key = str(src.expanduser().resolve())
    digest = hashlib.sha256(source_key.encode("utf-8")).hexdigest()[:10]
    return RAW_DIR / f"doc-{date}-{sanitize(src.stem)}-{digest}.md"


def ingest_one(src: Path, args, quiet: bool = False) -> tuple[int, Path | None]:
    if not quiet:
        eprint(f"[..] 解析 {src.name}（PDF/Office 首次运行可能需下载模型，请耐心等）")
    try:
        result = to_text(src)
    except MediaToTextError as e:
        eprint(f"[错误] {src.name}: {e}")
        return 2, None
    except OSError as e:
        eprint(f"[错误] 读取文件失败 {src.name}: {e}")
        return 2, None

    if not quiet:
        eprint(f"[ok] {result.kind.value} via {result.backend}，{len(result.text)} 字符")
    for w in result.warnings:
        eprint(f"[warn] {src.name}: {w}")

    if result.is_empty:
        eprint(f"[错误] {src.name}: 未提取到任何文字，跳过（不写空文件）。")
        return 3, None

    content = build_header(src, result, args.title) + result.text.rstrip() + "\n"

    if args.stdout:
        sys.stdout.write(content)
        return 0, None

    out = Path(args.out).expanduser() if args.out else out_path_for(src)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(content, encoding="utf-8")
    if not quiet:
        eprint(f"[ok] 已写入 {out}")
    return 0, out


def ingest_batch(folder: Path, args) -> int:
    exts = tuple(e.strip().lstrip(".").lower()
                 for e in (args.ext.split(",") if args.ext else BATCH_EXTS))
    files = sorted(p for p in folder.rglob("*")
                   if p.is_file() and p.suffix.lstrip(".").lower() in exts)
    if not files:
        eprint(f"[错误] {folder} 下没有匹配的文件（类型: {', '.join(exts)}）")
        return 1

    eprint(f"[..] 批量处理 {len(files)} 个文件（类型: {', '.join(exts)}）")
    ok, skipped, failed = [], [], []
    for i, f in enumerate(files, 1):
        dest = out_path_for(f)
        if dest.exists() and not args.force:
            eprint(f"[{i}/{len(files)}] 跳过（已存在，--force 可覆盖）: {f.name}")
            skipped.append(f.name)
            continue
        eprint(f"[{i}/{len(files)}] {f.name}")
        code, out = ingest_one(f, args, quiet=True)
        if code == 0 and out:
            ok.append(out)
            print(out)
        else:
            failed.append(f.name)

    eprint(f"\n[汇总] 成功 {len(ok)} | 跳过 {len(skipped)} | 失败 {len(failed)}")
    if failed:
        eprint("[失败清单] " + ", ".join(failed[:10]) + (" …" if len(failed) > 10 else ""))
    return 1 if failed else 0


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("path", help="本地文件路径 / 文件夹（配 --batch）")
    ap.add_argument("--batch", action="store_true", help="把 path 当文件夹批量处理")
    ap.add_argument("--ext", default=None,
                    help=f"批量时限定扩展名，逗号分隔。默认: {','.join(BATCH_EXTS)}")
    ap.add_argument("--force", action="store_true", help="批量时覆盖已存在的输出")
    ap.add_argument("--out", default=None, help="输出 md 路径（单文件有效）")
    ap.add_argument("--vault", default=None,
                    help="知识库路径（默认自动解析：KG_VAULT / 配置文件 / 向上查找）")
    ap.add_argument("--stdout", action="store_true", help="只打到 stdout，不写文件")
    ap.add_argument("--title", default=None, help="自定义标题")
    args = ap.parse_args()

    global REPO_ROOT, RAW_DIR
    if not args.stdout and not args.out:
        try:
            REPO_ROOT = find_vault(__file__, explicit=args.vault)
        except VaultNotFoundError as e:
            eprint(f"[错误] {e}")
            return 2
        RAW_DIR = REPO_ROOT / "raw"

    src = Path(args.path).expanduser()
    if not src.exists():
        eprint(f"[错误] 路径不存在: {src}")
        return 1

    if args.batch or src.is_dir():
        if not src.is_dir():
            eprint(f"[错误] --batch 需要文件夹，但给的是文件: {src}")
            return 1
        if args.stdout:
            eprint("[错误] --batch 不支持 --stdout（会混在一起）")
            return 1
        if args.out:
            eprint("[错误] --batch 不支持 --out（输出名按各文件自动生成）")
            return 1
        return ingest_batch(src, args)

    code, out = ingest_one(src, args)
    if code == 0 and out:
        print(out)
    return code


if __name__ == "__main__":
    sys.exit(main())
