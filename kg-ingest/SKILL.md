---
name: kg-ingest
description: 外部公开内容与本地文档摄入编排。把公开网页、GitHub、YouTube 现成字幕、公众号单篇、小宇宙 shownotes、本地文档统一整理为 Markdown 落 raw/，再按需交 kg-wiki 沉淀。
---

# kg-ingest · 内容摄入

只做来源适配与落 `raw/`。本 skill 不做登录页/Cookie/浏览器抓取，不做音频或视频转写（ASR）。

## 路由：先认来源，再读对应说明

| 链接 / 意图 | 读这个 | 入口脚本 |
|---|---|---|
| 任意公开网页、技术博客 | `references/` 通用流程 | `node scripts/fetch-web.mjs <URL> ...` |
| `github.com/...`、star、issue/PR | `references/github/index.md` | `node references/github/gh-fetch.mjs ...` |
| `youtube.com` / `youtu.be` | `references/youtube/index.md` | `node references/youtube/ingest-video.mjs ...` |
| 本地 PDF / Word / PPT / Excel / txt / md | `references/doc/index.md` | `python references/doc/ingest_doc.py ...`（可选 Python） |
| `mp.weixin.qq.com/s/...` 公开单篇 | `references/wechat/index.md` | `python references/wechat/wechat_to_md.py ...`（可选 Python） |
| `xiaoyuzhoufm.com/episode/...` | `references/xiaoyuzhou/index.md` | `python references/xiaoyuzhou/ingest_episode.py ...`（可选 Python） |

以下命令在 `kg-ingest` 目录执行；Node 脚本按自身真实路径定位配置与仓库，可经软链从任意 cwd 调用。

```bash
# 公开网页 → Markdown（纯 Node 零依赖）
node scripts/fetch-web.mjs "https://example.com/post" --stdout
node scripts/fetch-web.mjs "https://example.com/post" --vault /path/to/vault

# GitHub
node references/github/gh-fetch.mjs repo "owner/repo"

# YouTube：仅 L0 现成字幕，无字幕直接退出
node references/youtube/ingest-video.mjs "https://www.youtube.com/watch?v=xxxxxxxxxxx" --vault /path/to/vault

# 本地文档 / 公众号 / 小宇宙（需要时按 references 说明安装可选 Python 环境）
python references/doc/ingest_doc.py /path/to/file.pdf --stdout
python references/wechat/wechat_to_md.py "<公众号URL>" --no-images
python references/xiaoyuzhou/ingest_episode.py "<小宇宙链接>" --stdout
```

## 摄入纪律

0. **先路由知识库**：按 `kg-wiki` 的多库路由规则选库（`node ../kg-wiki/scripts/vault.mjs list --json` 看 `path + desc`），写入时显式传 `--vault <path>`；多库不询问用户，也不静默用默认库。
1. **先查重**：沉淀前用 `kg-wiki/scripts/search.mjs` 看是否已有相关页，避免重复。
2. **先 raw 后沉淀**：所有抓取产物先落目标库 `raw/` 并保留来源头部；预览用 `--stdout`。
3. **沉淀前确认**：向用户报「标题 / 大意 / 打算放哪」，等确认后再按目标库 `AGENTS.md` 写 `wiki/`、更新 `index.md` 与 `log.md`。
4. **区分来源**：区分「用户主动提供/带个人判断的内容」与「抓取清单或 AI 补充知识」；后者只作情报，不直接灌进 `wiki/`。

## 共通失败排查

| 现象 | 处理 |
|---|---|
| 网页提取为空或只有导航 | 页面可能需要 JS/登录；本仓库不做浏览器抓取，告知用户并保留链接 |
| YouTube 无字幕 | 脚本以非零退出码结束，不下载音频、不转写；换带字幕来源 |
| `ModuleNotFoundError` | 该来源走可选 Python 后端，按对应 `references/*/index.md` 安装虚拟环境 |
| 找不到知识库 | 先运行 `node ../kg-wiki/scripts/vault.mjs list --json`；路径全失效才询问用户 |
| GitHub 超时 | 检查 `gh auth status` 与 `HTTPS_PROXY` / `KG_GH_PROXY` |
