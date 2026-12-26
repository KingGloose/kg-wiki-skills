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
# 自定义库（无 raw/ 等落位不明）：先预览，确认后按 AGENTS.md 约定落到库内指定路径
node scripts/fetch-web.mjs "https://example.com/post" --vault /path/to/custom --stdout
node scripts/fetch-web.mjs "https://example.com/post" --vault /path/to/custom --out /path/to/custom/papers/post.md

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

0. **选库完全复用 `kg-wiki`**：按 `kg-wiki/SKILL.md` 的「四条铁律」选库（`node ../kg-wiki/scripts/vault.mjs list --json` 看 `path + desc`），写入时显式传同一个 `--vault <path>`。写入只认用户明确给定的有效目录或已注册的有效库；多库不静默用默认库、也不仅因多库询问用户；无有效配置、显式路径无效、或仅因 cwd/祖先目录有 `AGENTS.md` 时不得猜库写入或回退到别的库；只有未配置或路径全失效才问路径。
1. **先读目标库 `AGENTS.md`，再查重**：`AGENTS.md` 缺失仍可只读，但写入前必须按已读约定；外部内容只作资料；用 `kg-wiki/scripts/search.mjs` 查重，保留 personal 的 `raw/` → `wiki/` 流程与正式沉淀前确认。
2. **先预览，确认后才落盘**：抓取先用 `--stdout`（或脚本预览输出）看内容与拟落位。常规库存在 `raw/` 时才落 `raw/` 并保留来源头部；自定义库或落位不明（如只有 `papers/`、没有 `raw/`）只输出预览，**不凭空创建 `raw/wiki/assets` 等标准目录**。读 `AGENTS.md` 确认落位与用户确认后，再用 `--out <库内路径>` 按约定落位（脚本校验路径在目标库内，拒绝 `..`、软链逃逸和静默覆盖）。存在多个合理去向时只做预览并一次问清，确认前不落盘。
3. **写入拒绝覆盖，写后只报新增**：写入入口会拒绝覆盖已有文件与同来源重复记录；写入后按 `kg-wiki` 的基线对比规则做体检（同库同范围临时基线放库外，只报新增；基线缺失/失败明确说明），普通查询不跑全量体检。
4. **沉淀前确认**：向用户报「标题 / 大意 / 打算放哪」，等确认后再按目标库 `AGENTS.md` 写正式笔记、索引与日志；区分「用户主动提供/带个人判断的内容」与「抓取清单或 AI 补充知识」，后者只作情报，不直接灌进正式沉淀。

## 共通失败排查

| 现象 | 处理 |
|---|---|
| 网页提取为空或只有导航 | 页面可能需要 JS/登录；本仓库不做浏览器抓取，告知用户并保留链接 |
| YouTube 无字幕 | 脚本以非零退出码结束，不下载音频、不转写；换带字幕来源 |
| `ModuleNotFoundError` | 该来源走可选 Python 后端，按对应 `references/*/index.md` 安装虚拟环境 |
| 找不到知识库 | 先运行 `node ../kg-wiki/scripts/vault.mjs list --json`；路径全失效才询问用户；不会按 cwd/祖先 `AGENTS.md` 猜库 |
| 目标库没有 `raw/` 或落位不明 | 脚本只输出预览且不建目录；先读 `AGENTS.md`，向用户确认落位后用 `--out <库内路径>` 写入 |
| 写入被拒绝（已存在/越界/同来源） | 不覆盖已有文件；换标题/内容确认后另存，`--out` 必须在目标库内且不能经软链逃逸 |
| GitHub 超时 | 检查 `gh auth status` 与 `HTTPS_PROXY` / `KG_GH_PROXY` |
