"""分流调度：仅文档（PDF / Office / 纯文本）。这是底层库的唯一入口逻辑。"""
from __future__ import annotations

from pathlib import Path

from .detect import detect_kind
from .types import SourceKind, TextResult, UnsupportedSourceError
from .handlers import document


def to_text(
    source: str | Path,
    *,
    kind: SourceKind | None = None,
) -> TextResult:
    """把本地文档转成文字。

    支持：PDF（Docling）、Office（MarkItDown）、txt/md（纯文本直读）。
    不支持音视频转写与图片 OCR，会抛 UnsupportedSourceError。
    """
    path = Path(source).expanduser()
    if not path.exists():
        raise FileNotFoundError(f"文件不存在: {path}")
    if path.is_dir():
        raise UnsupportedSourceError(
            f"传入的是目录而非文件: {path}（本库一次只处理一个文件，批量请由上层循环调用）"
        )

    k = kind or detect_kind(path)

    if k == SourceKind.PDF:
        return document.handle_pdf(path)
    if k in (SourceKind.WORD, SourceKind.PPT, SourceKind.EXCEL):
        return document.handle_office(path, k)
    if k == SourceKind.PLAIN:
        return document.handle_plain(path, k)
    if k == SourceKind.IMAGE:
        raise UnsupportedSourceError(
            "图片 OCR 未实现。当前只支持 PDF/Office/txt/md 文档。"
        )

    raise UnsupportedSourceError(
        f"不支持的素材类型: {path.name}（仅支持 PDF/Office/txt/md；音视频转写已移除）"
    )
