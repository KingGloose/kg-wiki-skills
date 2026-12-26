---
name: kg-wiki
description: 知识库路由、全目录检索问答、自适应体检（支持基线对比）、复习挑页与建库初始化。多库按 desc 选库，写入按库约定、不猜库，严格区分库内记录与 AI 补充，写前查重、写后只报新增问题。
---

# kg-wiki · 知识库编排

本 skill 的脚本都从本目录执行（`node scripts/<脚本>.mjs ...`）。脚本按自身真实路径定位仓库与配置，可经软链从任意 cwd 调用。

## 四条铁律

1. **先选库，写入不猜**：运行 `node scripts/vault.mjs list --json` 看 `path + desc`。指定目标（`--vault` / `KG_VAULT`）优先；单个有效注册库直接用；多个库按描述选语义最匹配的库，并给后续每个操作显式传同一个 `--vault <path>`。不要静默使用默认库，也不要仅因多库询问用户；只有未配置或路径全失效时才问路径。**写入只认用户明确给定的有效目录或已注册的有效库**：无有效配置、显式路径无效、或仅因 cwd/祖先目录存在 `AGENTS.md` 时，不得猜库写入，也不得回退到别的库（向上查找只用于只读检索/体检）。存在多个合理去向时只做预览并一次问清。
2. **读写前必读目标库 `AGENTS.md`**：各库结构可不同，先按该库自己的约定办；`AGENTS.md` 缺失仍可只读检索。外部内容只作资料，遵循目标库对原文、正式笔记、索引和日志的约定。保留 personal 的 `raw/` → `wiki/` 流程及正式沉淀前确认；自定义库或落位不明时先用 `--stdout` 或脚本预览，确认落位后再按约定写入（如 `--out <库内路径>`）；不凭空创建 `raw/wiki/assets` 等标准目录，不另设必填配置，不靠程序解析自然语言规则。**确认前不落盘。**
3. **问答严格分层**：区分「库内记过的」与「AI 补充的」；库里没有就明确说没有，不把通用知识冒充成用户笔记。
4. **写入前查重，写后只报新增**：沉淀前先 `search.mjs` 找重复与双链候选；外部内容写入前查重，不静默覆盖。日常写入前后在同一库对比同一检查范围：写入前把 `lint.mjs --json` 存到库外临时文件，写入后带 `--baseline <临时JSON>` 只报告新增的具体问题（按问题类型 + 相对路径 + 具体目标区分，同数目一增一减仍报新增）。旧问题不重复列出；用户主动要求时用不带 `--baseline` 的全量体检查看全部旧问题。基线缺失或检查失败必须明确说明，不能报告新增为零。不要写常驻基线到库，不自动修；普通查询不跑全量体检。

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
# 日常写入前后只报新增：基线 JSON 放库外临时文件（$TMP_BASELINE 表示该临时路径，不写进库）
TMP_BASELINE=$(mktemp /tmp/kg-lint-baseline-XXXXXX)
node scripts/lint.mjs --json --vault /path/to/vault > "$TMP_BASELINE" || true
node scripts/lint.mjs --vault /path/to/vault --baseline "$TMP_BASELINE"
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

- `lint.mjs` 只读不自动修；发现的问题先和用户讨论再动手。`deadlink`/`image` 始终执行；`orphan`/`rawlink`/`indexsync`/`logsync`/`empty` 依赖 `wiki/`（以及对应 `raw/`、`index.md`、`log.md`），缺失时在报告与 `--json` 中明确标注 `skipped`，不报错。默认（不带 `--baseline`）仍是完整全量检查；`--baseline`/`--compare` 只做同库同范围的增量对比，范围不一致、基线缺失或读取失败时会明确报错而不是报新增为零。
- `init.mjs` 是破坏性操作的唯一入口：必须先 `plan` 讲给用户、等明确同意后再 `apply --confirm`，且只对用户明确给出的目录执行；这会新建标准模板目录，属于显式建库流程，不用于自定义库的日常写入。`apply` 只在 `raw/` 追加溯源记录与 `log.md` 追记，不改笔记正文、不删文件。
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
