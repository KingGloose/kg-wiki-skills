"""统一数据契约：所有 handler 都返回 TextResult。"""
from __future__ import annotations

from dataclasses import dataclass, field
from enum import Enum
from typing import Any


class SourceKind(str, Enum):
    """文档素材类型。"""

    PDF = "pdf"
    WORD = "word"
    PPT = "ppt"
    EXCEL = "excel"
    PLAIN = "plain"          # txt / md，直接读
    IMAGE = "image"          # 仅用于明确报错：OCR 未实现
    UNKNOWN = "unknown"


@dataclass
class TextResult:
    """统一输出。上层只依赖这个结构，不关心内部用了哪个库。"""

    text: str
    kind: SourceKind
    backend: str
    metadata: dict[str, Any] = field(default_factory=dict)
    warnings: list[str] = field(default_factory=list)

    @property
    def is_empty(self) -> bool:
        return not self.text.strip()

    def __repr__(self) -> str:  # 避免 print 时刷屏
        return (
            f"TextResult(kind={self.kind.value}, backend={self.backend}, "
            f"chars={len(self.text)}, warnings={len(self.warnings)})"
        )


class MediaToTextError(Exception):
    """底层库统一异常基类。"""


class UnsupportedSourceError(MediaToTextError):
    """不支持的素材类型。"""


class MissingDependencyError(MediaToTextError):
    """缺少可选依赖（提示用户装哪个 requirements 文件）。"""
