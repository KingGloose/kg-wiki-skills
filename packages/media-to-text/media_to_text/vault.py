"""定位知识库根目录（vault root），与仓库 lib/vault.mjs 保持同一配置格式与规则。

解析优先级（前面命中就不再往下找）：
  1. 命令行显式传入的 --vault
  2. 环境变量 KG_VAULT
  3. 配置文件 ~/.kg-agent-config/config.json（可用 KG_AGENT_CONFIG_DIR 覆盖目录）
     的 vault 分域（default / paths / descriptions / options）
  4. 从当前工作目录向上找含哨兵的目录
  5. 从调用方文件位置向上找

显式 --vault、KG_VAULT 与已注册路径：只要目录存在即可用（各库结构可不同）。
向上查找的哨兵：目录含 AGENTS.md，或同时含 wiki/ 与 index.md。
"""
from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

_MARKERS_REQUIRED = ("AGENTS.md",)
_MARKERS_DIR = ("wiki",)


class VaultNotFoundError(RuntimeError):
    """找不到知识库时抛出，消息里带可操作的指引。"""


def config_path() -> Path:
    dir_value = os.environ.get("KG_AGENT_CONFIG_DIR", "").strip()
    base = Path(dir_value).expanduser() if dir_value else Path.home() / ".kg-agent-config"
    return base / "config.json"


# 兼容导出：导入时的默认路径（内部读写始终使用 config_path() 动态解析）。
CONFIG_PATH = config_path()


def looks_like_vault(p: Path) -> bool:
    """显式/已注册路径判定：只要目录存在即可用。"""
    try:
        return p.expanduser().is_dir()
    except OSError:
        return False


def has_vault_sentinel(p: Path) -> bool:
    """向上查找与结构推荐的哨兵：AGENTS.md 或 wiki/ + index.md。"""
    try:
        root = p.expanduser()
        if not root.is_dir():
            return False
        return (root / "AGENTS.md").is_file() or (
            (root / "wiki").is_dir() and (root / "index.md").is_file()
        )
    except OSError:
        return False


def _from_env() -> Path | None:
    v = os.environ.get("KG_VAULT", "").strip()
    if not v:
        return None
    p = Path(v).expanduser().resolve()
    if looks_like_vault(p):
        return p
    raise VaultNotFoundError(f"环境变量 KG_VAULT 指向 {p}，但该目录不存在。")


def _read_config(file: Path | None = None) -> dict[str, Any]:
    path = file or config_path()
    if not path.is_file():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        raise VaultNotFoundError(f"配置文件 {path} 不是合法 JSON：{exc}") from exc
    except OSError as exc:
        raise VaultNotFoundError(f"无法读取配置文件 {path}：{exc}") from exc
    if not isinstance(data, dict):
        raise VaultNotFoundError(f"配置文件 {path} 的顶层必须是 JSON 对象。")
    return data


def load_vault_registry(file: Path | None = None) -> tuple[dict[str, str], str | None]:
    """读取知识库注册表，兼容旧格式但不修改配置文件。"""
    data = _read_config(file)

    def default_name(value: Any) -> str | None:
        if value is None:
            return None
        if not isinstance(value, str):
            raise VaultNotFoundError("配置中的 vault.default 必须是字符串或 null。")
        return value

    vnode = data.get("vault")
    if isinstance(vnode, dict) and isinstance(vnode.get("paths"), dict):
        paths = {str(k): str(v) for k, v in vnode["paths"].items()
                 if isinstance(v, (str, os.PathLike))}
        return paths, default_name(vnode.get("default"))

    vaults = data.get("vaults")
    if isinstance(vaults, dict) and vaults:
        return ({str(k): str(v) for k, v in vaults.items()
                 if isinstance(v, (str, os.PathLike))},
                default_name(data.get("default")))

    if isinstance(vnode, (str, os.PathLike)):
        return {"default": str(vnode)}, "default"
    return {}, None


def load_vault_descriptions(file: Path | None = None) -> dict[str, str]:
    """读取别名对应的用途描述；旧配置没有 descriptions 时返回空。"""
    data = _read_config(file)
    vnode = data.get("vault")
    if not isinstance(vnode, dict):
        return {}
    descriptions = vnode.get("descriptions")
    if not isinstance(descriptions, dict):
        return {}
    return {
        str(key): value.strip()
        for key, value in descriptions.items()
        if isinstance(value, str) and value.strip()
    }


def load_vault_options(file: Path | None = None) -> dict[str, dict[str, Any]]:
    """读取每库可选扩展配置（如 options.<name>.exclude）。"""
    data = _read_config(file)
    vnode = data.get("vault")
    if not isinstance(vnode, dict):
        return {}
    options = vnode.get("options")
    if not isinstance(options, dict):
        return {}
    return {str(key): dict(value) for key, value in options.items() if isinstance(value, dict)}


def save_vault_registry(paths: dict[str, str], default: str | None,
                        descriptions: dict[str, str] | None = None,
                        file: Path | None = None,
                        options: dict[str, dict[str, Any]] | None = None) -> Path:
    """原子写入规范 vault 分域，同时保留 collect/report 等其他配置分域。"""
    target = file or config_path()
    clean = {str(k): str(Path(v).expanduser()) for k, v in paths.items()}
    if default is not None and default not in clean:
        raise ValueError(f"默认库 '{default}' 不在 paths 中")

    data = _read_config(target)
    vnode = data.get("vault") if isinstance(data.get("vault"), dict) else {}
    if descriptions is None:
        raw_descriptions = vnode.get("descriptions")
        descriptions = raw_descriptions if isinstance(raw_descriptions, dict) else {}
    clean_descriptions = {
        str(key): value.strip()
        for key, value in descriptions.items()
        if str(key) in clean and isinstance(value, str) and value.strip()
    }

    if options is None:
        raw_options = vnode.get("options")
        options = raw_options if isinstance(raw_options, dict) else {}
    clean_options: dict[str, dict[str, Any]] = {}
    for key, raw in options.items():
        if str(key) not in clean or not isinstance(raw, dict):
            continue
        entry = dict(raw)
        if isinstance(entry.get("exclude"), list):
            exclude = [str(item).strip() for item in entry["exclude"] if str(item).strip()]
            if exclude:
                entry["exclude"] = exclude
            else:
                entry.pop("exclude", None)
        else:
            entry.pop("exclude", None)
        if entry:
            clean_options[str(key)] = entry

    data.setdefault("version", 1)
    data["vault"] = {
        "default": default,
        "paths": clean,
        "descriptions": clean_descriptions,
    }
    if clean_options:
        data["vault"]["options"] = clean_options
    data.pop("vaults", None)
    data.pop("default", None)

    target.parent.mkdir(parents=True, exist_ok=True)
    try:
        target.parent.chmod(0o700)
    except OSError:
        pass
    tmp = target.with_name(f".{target.name}.{os.getpid()}.tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n",
                   encoding="utf-8")
    try:
        tmp.chmod(0o600)
    except OSError:
        pass
    tmp.replace(target)
    return target


def _from_config() -> Path | None:
    """从共享配置的 vault 分域读取并验证知识库路径。"""
    paths, default = load_vault_registry()
    if not paths:
        return None

    if default:
        value = paths.get(default)
        if value is None:
            raise VaultNotFoundError(f"配置的默认库 '{default}' 不存在。")
        p = Path(value).expanduser().resolve()
        if looks_like_vault(p):
            return p
        raise VaultNotFoundError(f"配置里的库 '{default}' 指向 {p}，但该目录不存在。")

    valid = []
    for key, value in paths.items():
        p = Path(value).expanduser().resolve()
        if looks_like_vault(p):
            valid.append((key, p))
    if len(valid) == 1:
        return valid[0][1]
    if len(valid) > 1:
        descriptions = load_vault_descriptions()
        raise VaultNotFoundError(
            "配置里有多个知识库但未指定默认：\n"
            + "\n".join(
                f"  · {k}: {p}"
                + (f" — {descriptions[k]}" if descriptions.get(k) else "")
                for k, p in valid)
            + "\n\n【给 AI 的指示】运行 vault.mjs list --json，按 desc 判断本次内容最适合的库，"
            "然后给原命令显式加 --vault <路径>。不要仅因为有多个库就询问用户。")
    raise VaultNotFoundError("配置里的知识库路径都已失效，请询问用户新的路径。")


def list_vaults() -> dict[str, str]:
    """列出配置里的所有库。"""
    return load_vault_registry()[0]


def _walk_up(start: Path, limit: int = 8) -> Path | None:
    cur = start.resolve()
    for _ in range(limit):
        if has_vault_sentinel(cur):
            return cur
        if cur.parent == cur:
            break
        cur = cur.parent
    return None


def find_vault(hint: str | Path | None = None,
               explicit: str | Path | None = None) -> Path:
    """返回知识库根目录。找不到时抛 VaultNotFoundError（带可操作指引）。"""
    if explicit:
        p = Path(explicit).expanduser().resolve()
        if looks_like_vault(p):
            return p
        raise VaultNotFoundError(f"--vault 指向 {p}，但该目录不存在。")

    p = _from_env()
    if p:
        return p
    p = _from_config()
    if p:
        return p

    p = _walk_up(Path.cwd())
    if p:
        return p

    if hint:
        p = _walk_up(Path(hint).parent)
        if p:
            return p

    known = list_vaults()
    hint_lines = ""
    if known:
        hint_lines = "\n配置里已有这些库（但当前都不可用，可能路径已变）：\n" + "\n".join(
            f"  · {k}: {v}" for k, v in known.items())

    raise VaultNotFoundError(
        "找不到知识库 —— 不知道该把内容写到哪里。\n"
        f"{hint_lines}\n"
        "\n【给 AI 的指示】不要猜测路径，直接问用户：「你的知识库在哪个目录？」\n"
        "拿到路径后用下面任一方式继续：\n"
        "  1. 本次临时：   加 --vault /path/to/vault 参数\n"
        "  2. 长期注册：   node scripts/vault.mjs add /path/to/vault\n"
        "  3. 环境变量：   export KG_VAULT=/path/to/vault\n"
        "\n没有现成的库？用 kg-wiki 的 scripts/init.mjs 建库，再用 scripts/vault.mjs 注册路径。"
    )


def save_config(vault: str | Path) -> Path:
    """注册并设为默认库；保留共享配置中的其他分域。"""
    p = Path(vault).expanduser().resolve()
    if not looks_like_vault(p):
        raise VaultNotFoundError(f"{p} 不存在或不是目录。")
    paths, _ = load_vault_registry()
    name = p.name
    paths[name] = str(p)
    return save_vault_registry(paths, name)
