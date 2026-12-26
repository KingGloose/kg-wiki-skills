"""素材类型探测：只支持文档（PDF/Office/纯文本）。

音视频转写与图片 OCR 已从本库移除；对应扩展名会返回 UNKNOWN，
由 router 给出明确的不支持提示。
"""
from __future__ import annotations

from pathlib import Path

from .types import SourceKind

_EXT_MAP: dict[str, SourceKind] = {
    ".pdf": SourceKind.PDF,
    ".doc": SourceKind.WORD,
    ".docx": SourceKind.WORD,
    ".ppt": SourceKind.PPT,
    ".pptx": SourceKind.PPT,
    ".xls": SourceKind.EXCEL,
    ".xlsx": SourceKind.EXCEL,
    ".csv": SourceKind.EXCEL,
    ".txt": SourceKind.PLAIN,
    ".md": SourceKind.PLAIN,
    ".markdown": SourceKind.PLAIN,
}

_MAGIC: list[tuple[bytes, SourceKind]] = [
    (b"%PDF", SourceKind.PDF),
]


def detect_kind(path: str | Path) -> SourceKind:
    """判断文档类型。扩展名优先，未知时读文件头兜底。"""
    p = Path(path)
    ext = p.suffix.lower()
    if ext in _EXT_MAP:
        return _EXT_MAP[ext]

    try:
        with open(p, "rb") as f:
            head = f.read(16)
    except OSError:
        return SourceKind.UNKNOWN

    for sig, kind in _MAGIC:
        if head.startswith(sig):
            return kind

    return SourceKind.UNKNOWN
