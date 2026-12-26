"""media-to-text · 底层可选文档转换库

只负责文档 → 文字（PDF / Office / 纯文本）、图片压缩与知识库定位兼容。
音视频转写已移除；图片 OCR 未实现。

用法：
    from media_to_text import to_text
    result = to_text("/path/to/file.pdf")
    print(result.text)
"""
from .router import to_text
from .detect import detect_kind
from .vault import (
    CONFIG_PATH,
    VaultNotFoundError,
    find_vault,
    list_vaults,
    load_vault_descriptions,
    load_vault_registry,
    looks_like_vault,
    save_config,
    save_vault_registry,
)
from .imgcompress import (
    compress_image,
    compress_dir,
    check_deps as check_image_deps,
    summarize as summarize_compression,
    human_size,
    CompressResult,
    ImageCompressError,
)
from .types import (
    SourceKind,
    TextResult,
    MediaToTextError,
    UnsupportedSourceError,
    MissingDependencyError,
)

__all__ = [
    "to_text",
    "detect_kind",
    "find_vault",
    "list_vaults",
    "load_vault_descriptions",
    "load_vault_registry",
    "looks_like_vault",
    "save_config",
    "save_vault_registry",
    "CONFIG_PATH",
    "VaultNotFoundError",
    "compress_image",
    "compress_dir",
    "check_image_deps",
    "summarize_compression",
    "human_size",
    "CompressResult",
    "ImageCompressError",
    "SourceKind",
    "TextResult",
    "MediaToTextError",
    "UnsupportedSourceError",
    "MissingDependencyError",
]

__version__ = "0.2.0"
