# kg-wiki-skills

一套 AI Agent skill 集合，把公开内容与本地文档变成可检索、可唤醒、能长期复利的个人知识库。

遵循 Andrej Karpathy 的 **LLM Wiki** 模式：**唤醒**（知道某个知识点存在，能判断 AI 的回答）
+ **沉淀**（只存 AI 给不出的东西：个人判断、项目上下文、踩过的坑）。

> `kg` 取自作者 ID（KingGloose），`wiki` 指知识库，`skills` 即 Agent skill。

---

## 两个核心 Skill

| skill | 能力 |
|---|---|
| `kg-wiki/` | 多知识库路由与注册（`vault.mjs`）、全目录毫秒级检索（`search.mjs`）、自适应体检（`lint.mjs`）、复习挑页（`review.mjs`）、建库与旧笔记归一化（`init.mjs` + `templates/`） |
| `kg-ingest/` | 外部公开内容与本地文档摄入编排：公开网页（`fetch-web.mjs`）、GitHub、YouTube 现成字幕、本地文档、公众号单篇、小宇宙 shownotes；统一落 `raw/`，按需交 `kg-wiki` 沉淀 |

**明确不做**：音视频转写（无 ASR）、登录页/Cookie/浏览器抓取、批量历史抓取。
Node 核心 **0 外部 npm 运行时依赖**，开箱即用；Python 文档/公众号/小宇宙后端严格可选。

目录结构：

```text
kg-wiki/
├── SKILL.md
├── scripts/{vault,search,lint,review,init}.mjs
└── templates/
kg-ingest/
├── SKILL.md
├── scripts/fetch-web.mjs
└── references/{github,youtube,doc,wechat,xiaoyuzhou}/
packages/media-to-text/       # 可选 Python 文档后端（PDF Docling / Office MarkItDown / 纯文本）与图片压缩
lib/{vault,fs}.mjs            # 多库定位与文件工具（ESM，可经软链 realpath 解析）
scripts/{check,doctor,lint-docs}.mjs
tests/
```

---

## 安装与体检

前置：

- **Node.js 22.13+**（Node 核心必需，零 npm 依赖）
- **Python 3.12+ / [uv](https://docs.astral.sh/uv/)**（仅本地 PDF/Office、公众号、小宇宙可选后端需要）
- **gh CLI**（仅 GitHub 摄入需要，`gh auth login`）
- **yt-dlp**（仅 YouTube 字幕下载需要）

仓库体检只读不安装：

```bash
npm run check
npm test
node scripts/lint-docs.mjs
node scripts/doctor.mjs           # 人类可读
node scripts/doctor.mjs --json    # 结构化
```

可选 Python 后端只在需要时创建虚环境：

```bash
uv venv --python 3.12
uv pip install -r requirements/doc.txt -r requirements/wechat.txt
uv pip install -e ./packages/media-to-text
./bin/kg-py kg-ingest/references/doc/ingest_doc.py ~/Downloads/paper.pdf --stdout
```

`requirements/base.txt` 供公众号/小宇宙使用；`requirements/doc.txt` 供 PDF/Office 使用。

Skill 发现：把 `kg-wiki/` 与 `kg-ingest/` 分别软链到项目或用户级 skills 目录即可（软链名可自定）：

```bash
mkdir -p ~/.agents/skills
ln -s /path/to/repo/kg-wiki ~/.agents/skills/kg-wiki
ln -s /path/to/repo/kg-ingest ~/.agents/skills/kg-ingest
```

脚本按真实路径导入 `lib/` 与 `packages/`，可从任意 cwd 调用，不依赖软链名称。

---

## 知识库与多库路由

配置位于 `~/.kg-agent-config/config.json` 的 `vault` 分域（写入时保留同文件其他分域）。
测试或隔离环境可用 `KG_AGENT_CONFIG_DIR` 覆盖配置目录。

解析优先级：`--vault` → `KG_VAULT` → 配置文件注册路径 → 从 cwd 向上查找（哨兵为 `AGENTS.md` 或 `wiki/` + `index.md`）。
显式 `--vault`、`KG_VAULT` 与已注册路径只要目录存在即可用，**各库结构可不同**，不强制都有 `wiki/raw/archive`。
写入类入口（如 `fetch-web.mjs --vault/--out`）只接受显式有效目录或已注册有效库，不使用 cwd/祖先 `AGENTS.md` 向上查找，也不会回退到别的库；只读检索/体检保留向上查找。多库写入必须显式传 `--vault`，不静默使用默认库。

```json
{
  "version": 1,
  "vault": {
    "default": null,
    "paths": {
      "personal": "/path/to/personal-vault",
      "work": "/path/to/work-vault"
    },
    "descriptions": {
      "personal": "个人阅读、生活经验和非工作灵感",
      "work": "后端架构、数据库和服务端工程"
    },
    "options": {
      "personal": { "exclude": ["memory", "drafts"] }
    }
  }
}
```

多库时先运行 `node kg-wiki/scripts/vault.mjs list --json`，模型按 `path + desc` 自动选库并给业务命令显式传 `--vault <path>`；不静默使用默认库，也不仅因多库询问用户。只有未配置或路径全失效时才询问用户路径。

---

## 常用命令

### kg-wiki

```bash
# 路由与注册
node kg-wiki/scripts/vault.mjs which --json
node kg-wiki/scripts/vault.mjs list --json
node kg-wiki/scripts/vault.mjs add ~/my-vault --name personal --desc "个人知识库" --exclude memory,drafts
node kg-wiki/scripts/vault.mjs describe personal "个人阅读与生活经验"
node kg-wiki/scripts/vault.mjs exclude personal memory,drafts
node kg-wiki/scripts/vault.mjs use personal
node kg-wiki/scripts/vault.mjs remove personal
node kg-wiki/scripts/vault.mjs doctor --json

# 全目录检索（索引缓存在 ~/.cache/kg-wiki/，KG_WIKI_CACHE_DIR 可覆盖）
node kg-wiki/scripts/search.mjs "泛域名 证书" --vault /path/to/vault
node kg-wiki/scripts/search.mjs "Agent 架构" --scope wiki,learning,index --vault /path/to/vault
node kg-wiki/scripts/search.mjs --stats --vault /path/to/vault
node kg-wiki/scripts/search.mjs "xxx" --rebuild --vault /path/to/vault

# 自适应体检（deadlink/image 始终执行；缺少 wiki/raw/index.md/log.md 的项自动 skipped）
node kg-wiki/scripts/lint.mjs --vault /path/to/vault
node kg-wiki/scripts/lint.mjs --json --only orphan,deadlink,image --vault /path/to/vault
# 日常写入前后只报新增问题（基线 JSON 放库外临时文件，不写进知识库；默认全量体检行为不变）
node kg-wiki/scripts/lint.mjs --json --vault /path/to/vault > /tmp/kg-lint-before.json
node kg-wiki/scripts/lint.mjs --vault /path/to/vault --baseline /tmp/kg-lint-before.json

# 复习挑页
node kg-wiki/scripts/review.mjs --count 3 --strategy stale --vault /path/to/vault
node kg-wiki/scripts/review.mjs --strategy recent --domain AI --vault /path/to/vault
node kg-wiki/scripts/review.mjs --mark "wiki/AI/xxx.md" --vault /path/to/vault

# 建库 / 旧笔记归一化：先看计划，确认后执行
node kg-wiki/scripts/init.mjs analyze ~/my-notes
node kg-wiki/scripts/init.mjs plan ~/my-notes
node kg-wiki/scripts/init.mjs apply ~/my-notes --confirm --dry-run
node kg-wiki/scripts/init.mjs apply ~/my-notes --confirm
node kg-wiki/scripts/init.mjs extract-topics ~/my-vault/archive
node kg-wiki/scripts/init.mjs rollback ~/my-notes
```

检索默认遍历目标库全部 `.md`，排除 `.git` `.obsidian` `node_modules` `.trash` `.venv` `__pycache__` `memory` `assets` `scripts` 以及该库的 `exclude`。分区权重：`wiki` 3.0 ★；`learning/product/ideas` 2.5 ◆；根部导航 `index.md/AGENTS.md/log.md/README.md` 2.0 ◇；其他自定义顶层目录 1.5 ○；`raw` 1.2 ·；`archive` 0.8 ▫。`--scope` 可按任意顶层目录名或 `index` 动态过滤。

### kg-ingest

```bash
# 公开网页 → Markdown（纯 Node 零依赖）
node kg-ingest/scripts/fetch-web.mjs "https://example.com/post" --stdout
node kg-ingest/scripts/fetch-web.mjs "https://example.com/post" --vault /path/to/vault
# 自定义库无 raw/ 时只输出预览、不凭空建目录；确认落位后用库内 --out 写入
node kg-ingest/scripts/fetch-web.mjs "https://example.com/post" --vault /path/to/custom --stdout
node kg-ingest/scripts/fetch-web.mjs "https://example.com/post" --vault /path/to/custom --out /path/to/custom/papers/post.md

# GitHub / YouTube（Node）
node kg-ingest/references/github/gh-fetch.mjs repo "owner/repo"
node kg-ingest/references/youtube/ingest-video.mjs "https://www.youtube.com/watch?v=xxxxxxxxxxx" --vault /path/to/vault

# 本地文档 / 公众号 / 小宇宙（可选 Python 后端）
./bin/kg-py kg-ingest/references/doc/ingest_doc.py /path/to/file.pdf --stdout
./bin/kg-py kg-ingest/references/doc/ingest_doc.py /path/to/folder --batch
./bin/kg-py kg-ingest/references/wechat/wechat_to_md.py "<公众号URL>" --no-images
./bin/kg-py kg-ingest/references/xiaoyuzhou/ingest_episode.py "<小宇宙链接>" --stdout
```

YouTube 只取 L0 现成字幕，无字幕时直接清晰退出，不下载音频、不转写。
各来源详细参数、边界与沉淀纪律见 `kg-ingest/references/*/index.md`。

---

## 测试与隔离

```bash
npm test          # node --test
```

测试全部使用 `mkdtempSync` 临时目录，并通过 `KG_AGENT_CONFIG_DIR` / `KG_WIKI_CACHE_DIR` 隔离配置与缓存，不触碰真实宿主知识库。

---

## 许可与致谢

MIT

- **Andrej Karpathy** 的 LLM Wiki 概念——本项目的方法论源头
- [Docling](https://github.com/docling-project/docling)（IBM）、
  [MarkItDown](https://github.com/microsoft/markitdown)（Microsoft）、
  [yt-dlp](https://github.com/yt-dlp/yt-dlp)
  —— 脏活都是这些工具干的，本项目只做调度与沉淀
