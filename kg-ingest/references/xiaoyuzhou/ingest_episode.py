#!/usr/bin/env python3
"""小宇宙播客单集摄入：仅解析公开元信息 + shownotes（不登录、不下载音频、不做 ASR）。

用法:
  python ingest_episode.py <小宇宙链接>
  python ingest_episode.py <链接> --stdout
  python ingest_episode.py <链接> --vault /path/to/vault
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from datetime import datetime
from pathlib import Path

from curl_cffi import requests as cffi
from bs4 import BeautifulSoup

from media_to_text import VaultNotFoundError, find_vault

REPO_ROOT = None
RAW_DIR = None
UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/120.0 Safari/537.36")


def eprint(*a, **k):
    print(*a, file=sys.stderr, **k)


def sanitize(name: str) -> str:
    name = re.sub(r"[\\/:*?\"<>|\n\r\t]", "_", name).strip()
    return name[:60] or "episode"


def fmt_duration(sec) -> str:
    try:
        sec = int(sec)
    except (TypeError, ValueError):
        return ""
    h, rem = divmod(sec, 3600)
    m, s = divmod(rem, 60)
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m}:{s:02d}"


def _find_episode(obj):
    if isinstance(obj, dict):
        if "title" in obj and ("enclosure" in obj or "duration" in obj):
            return obj
        for v in obj.values():
            r = _find_episode(v)
            if r:
                return r
    elif isinstance(obj, list):
        for v in obj:
            r = _find_episode(v)
            if r:
                return r
    return None


def fetch_episode(url: str) -> dict:
    try:
        r = cffi.get(url, headers={"User-Agent": UA}, impersonate="chrome", timeout=30)
        r.raise_for_status()
    except Exception as e:
        sys.exit(f"[错误] 请求页面失败（{type(e).__name__}）: {e}\n"
                 f"       检查网络、链接是否有效，或该单集是否已下线/需权限。")
    html = r.text
    m = re.search(
        r'<script id="__NEXT_DATA__" type="application/json">(.*?)</script>', html, re.S
    )
    if not m:
        sys.exit("[错误] 未找到 __NEXT_DATA__，页面结构可能已变化。")
    try:
        payload = json.loads(m.group(1))
    except json.JSONDecodeError as e:
        sys.exit(f"[错误] __NEXT_DATA__ 解析失败（页面结构可能已变）: {e}")
    ep = _find_episode(payload)
    if not ep:
        sys.exit("[错误] 未能在页面数据中定位单集信息。")

    shownotes_html = ep.get("shownotes") or ""
    shownotes_text = ""
    if shownotes_html:
        soup = BeautifulSoup(shownotes_html, "lxml")
        for br in soup.find_all("br"):
            br.replace_with("\n")
        for p in soup.find_all(["p", "div", "li"]):
            p.append("\n")
        shownotes_text = re.sub(r"\n{3,}", "\n\n", soup.get_text()).strip()

    return {
        "eid": ep.get("eid", ""),
        "title": ep.get("title", ""),
        "podcast": (ep.get("podcast") or {}).get("title", ""),
        "duration": ep.get("duration"),
        "pub_date": (ep.get("pubDate") or "")[:10],
        "audio_url": (ep.get("enclosure") or {}).get("url", ""),
        "description": (ep.get("description") or "").strip(),
        "shownotes": shownotes_text,
        "url": url,
    }


def build_markdown(info: dict) -> str:
    lines = [
        f"# {info['title']}",
        "",
        f"- 播客: {info['podcast']}",
        f"- 时长: {fmt_duration(info['duration'])}",
        f"- 发布日期: {info['pub_date']}",
        f"- 原文链接: {info['url']}",
        f"- 音频: {info['audio_url']}",
        f"- 摄入日期: {datetime.now().strftime('%Y-%m-%d')}",
        f"- 逐字稿: 未转写（本流程只取公开元信息与 shownotes）",
        "",
        "---",
        "",
        "## Shownotes",
        "",
        info["shownotes"] or info["description"] or "（本集无 shownotes）",
    ]
    return "\n".join(lines) + "\n"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("url", help="小宇宙单集链接")
    ap.add_argument("--vault", default=None,
                    help="知识库路径（默认自动解析：KG_VAULT / 配置文件 / 向上查找）")
    ap.add_argument("--stdout", action="store_true", help="只打到 stdout，不落盘")
    ap.add_argument("--out", default=None, help="自定义输出路径")
    args = ap.parse_args()

    global REPO_ROOT, RAW_DIR
    if not args.stdout:
        try:
            REPO_ROOT = find_vault(__file__, explicit=args.vault)
        except VaultNotFoundError as e:
            eprint(f"[错误] {e}")
            return 2
        RAW_DIR = REPO_ROOT / "raw"

    if "xiaoyuzhoufm.com" not in args.url:
        eprint("[warn] URL 不像小宇宙链接，仍尝试解析")

    eprint(f"[..] 解析 {args.url}")
    info = fetch_episode(args.url)
    eprint(f"[ok] 《{info['title']}》| {info['podcast']} | {fmt_duration(info['duration'])}"
           f" | shownotes {len(info['shownotes'])} 字")

    content = build_markdown(info)
    if args.stdout:
        sys.stdout.write(content)
        return 0

    out = Path(args.out).expanduser() if args.out else (
        RAW_DIR / f"xyz-{info['pub_date']}-{sanitize(info['title'])}.md"
    )
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(content, encoding="utf-8")
    eprint(f"[ok] 已写入 {out}")
    print(out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
