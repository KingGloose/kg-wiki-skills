---
name: kg-wiki
description: 知识库路由、全目录检索问答、自适应体检、复习挑页与建库初始化。多库按 desc 自动选库，严格区分「库内记过的」与「AI 补充的」，写入前先查重、收尾做体检。
---

# kg-wiki · 知识库编排

本 skill 的脚本都从本目录执行（`node scripts/<脚本>.mjs ...`）。脚本按自身真实路径定位仓库与配置，可经软链从任意 cwd 调用。

## 四条铁律

1. **先多库路由**：运行 `node scripts/vault.mjs list --json`。只有一个有效库直接使用；多个库按 `path + desc` 选语义最匹配的库，并给后续命令显式传 `--vault <path>`。不要静默使用默认库，也不要仅因多库询问用户；只有未配置或路径全失效时才问路径。
2. **读写前必读目标库 `AGENTS.md`**：各库结构可不同，按该库自己的契约和写作约定办事，不假设一定有 `wiki/raw/archive`。
3. **问答严格分层**：区分「库内记过的」与「AI 补充的」；库里没有就明确说没有，不把通用知识冒充成用户笔记。
4. **写入前查重、收尾体检**：沉淀前先 `search.mjs` 找重复与双链候选；写完后跑 `lint.mjs` 核验并和用户确认问题。

## 命令

```bash
# 1) 路由与注册：which / list / add / describe / exclude / use / remove / doctor
node scripts/vault.mjs list --json
node scripts/vault.mjs which --json
node scripts/vault.mjs add /path/to/vault --name tech --desc "技术与工程实践" --exclude memory,drafts
node scripts/vault.mjs describe tech "后端架构与工程实践"
node scripts/vault.mjs exclude tech memory,drafts
node scripts/vault.mjs use tech
node scripts/vault.mjs remove tech
node scripts/vault.mjs doctor --json
# 2) 全目录检索：默认索引全部 .md，自动跳过 memory/assets/scripts 等目录
node scripts/search.mjs "泛域名 证书" --vault /path/to/vault
node scripts/search.mjs "Agent 架构" --scope wiki,learning --vault /path/to/vault
node scripts/search.mjs "xxx" --context 3 --snippets 3 --json --vault /path/to/vault
node scripts/search.mjs --stats --vault /path/to/vault
node scripts/search.mjs "xxx" --rebuild --vault /path/to/vault
# 3) 自适应体检：deadlink/image 始终执行；wiki/raw/index/log 缺失时对应项自动 skipped
node scripts/lint.mjs --vault /path/to/vault
node scripts/lint.mjs --json --vault /path/to/vault
node scripts/lint.mjs --only orphan,deadlink,image --vault /path/to/vault
# 4) 复习挑页：stale / recent / random / orphanish；--mark 记录已回顾
node scripts/review.mjs --count 3 --strategy stale --vault /path/to/vault
node scripts/review.mjs --strategy recent --domain AI --vault /path/to/vault
node scripts/review.mjs --status --vault /path/to/vault
node scripts/review.mjs --mark "wiki/AI/xxx.md" --vault /path/to/vault
# 5) 建库 / 旧笔记归一化：先 analyze → plan → 用户确认 → apply
node scripts/init.mjs analyze /path/to/notes
node scripts/init.mjs plan /path/to/notes
node scripts/init.mjs apply /path/to/notes --confirm --dry-run
node scripts/init.mjs apply /path/to/notes --confirm
node scripts/init.mjs extract-topics /path/to/vault/archive
node scripts/init.mjs rollback /path/to/notes
```
## 检索分区与权重

| 顶层目录 | 权重 | 输出标记 |
|---|---|---|
| `wiki/` | 3.0 | ★ 沉淀 |
| `learning/` `product/` `ideas/` | 2.5 | ◆ 专题/学习 |
| 根部导航 `index.md` `AGENTS.md` `log.md` `README.md` | 2.0 | ◇ 索引 |
| 其他自定义顶层目录（如 `docs/` `papers/` `life/`） | 1.5 | ○ 笔记 |
| `raw/` | 1.2 | · 原文 |
| `archive/` | 0.8 | ▫ 旧档 |

默认排除 `.git` `.obsidian` `node_modules` `.trash` `.venv` `__pycache__` `memory` `assets` `scripts` 以及该库配置的 `options.<name>.exclude`。`--scope` 可按任意顶层目录名或 `index` 过滤。

## 检索与回答纪律

1. 拿到结果先看标记：★ 沉淀页为主，说明「你在 `wiki/...` 记过这个」，引用其中的个人判断与踩坑。
2. 只有 ○/▫ 旧笔记或原文：说明来源与可能过时，提议按需蒸馏成 wiki 页，不改旧笔记原文。
3. 只有 ◇ 索引关键词：说明「你知道这个存在但没写详细页」，再补通用知识。
4. 完全没有命中：明确说「库里没有记录，以下是我的通用知识」。

## 体检与建库边界

- `lint.mjs` 只读不自动修；发现的问题先和用户讨论再动手。`deadlink`/`image` 始终执行；`orphan`/`rawlink`/`indexsync`/`logsync`/`empty` 依赖 `wiki/`（以及对应 `raw/`、`index.md`、`log.md`），缺失时在报告与 `--json` 中明确标注 `skipped`，不报错。
- `init.mjs` 是破坏性操作的唯一入口：必须先 `plan` 讲给用户、等明确同意后再 `apply --confirm`。`apply` 只在 `raw/` 追加溯源记录与 `log.md` 追记，不改笔记正文、不删文件。
- 索引缓存在 `~/.cache/kg-wiki/index-<库路径哈希>.json`（可用 `KG_WIKI_CACHE_DIR` 覆盖）；配置目录默认 `~/.kg-agent-config`（可用 `KG_AGENT_CONFIG_DIR` 覆盖，测试也用它隔离真实宿主）。
- 多库配置示例：

```json
{
  "version": 1,
  "vault": {
    "default": null,
    "paths": { "personal": "/path/a", "work": "/path/b" },
    "descriptions": { "personal": "个人阅读", "work": "工作工程" },
    "options": { "personal": { "exclude": ["memory", "drafts"] } }
  }
}
```
