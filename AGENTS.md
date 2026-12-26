# 开发约定

本仓库只有两个可独立发现的 Agent Skills：`kg-wiki/`（知识库路由、检索、体检、复习、建库）与 `kg-ingest/`（公开内容与本地文档摄入）。开发时保持 `SKILL.md`、脚本参数与依赖说明 1:1 一致，只修改与当前需求直接相关的内容。

仓库会通过软连接注册到全局 skill 目录，skill 可能从系统任意工作目录被调用；路径必须相对 skill/仓库自身解析（ESM import 相对 `lib/` 时经 Node realpath 解析），不得依赖当前目录、软连接名称或硬编码的知识库路径。Node 核心零 npm 运行时依赖。

知识库定位统一遵循 `--vault` → `KG_VAULT` → `~/.kg-agent-config/config.json`（`KG_AGENT_CONFIG_DIR` 可覆盖配置目录）的 `vault` 分域 → 向上查找（哨兵为 `AGENTS.md` 或 `wiki/` + `index.md`）；向上查找仅用于只读检索/体检，写入入口只认用户明确给定的有效目录或已注册有效库，不因 cwd/祖先 `AGENTS.md` 猜库或回退到其他库。显式 `--vault`、`KG_VAULT` 与已注册路径只要目录存在即可用；各库结构可不同，不强制 `wiki/raw/archive`。多库时先读取 `node kg-wiki/scripts/vault.mjs list --json` 的 `path + desc`，由模型按本次内容自动选择并显式传 `--vault`，不要静默使用默认库，也不要仅因多库询问用户。只有未配置或路径全失效时才询问路径。自定义库/落位不明只预览不落盘，按目标库 `AGENTS.md` 约定落位，不凭空创建标准目录。体检基线只放库外临时文件，不写进库。

知识库定位的规范实现是 `lib/vault.mjs`。Node 脚本直接复用它；可选 Python 文档后端复用兼容实现 `packages/media-to-text/media_to_text/vault.py`，两者必须读写同一份配置格式（含可选的 `options.<name>.exclude`）。素材转换统一复用 `packages/media-to-text` 或 `kg-ingest` 的来源适配脚本；`kg-wiki` 不直接抓取内容，`kg-ingest` 不负责库内检索与体检。

改动 Node 公共能力后执行 `npm run check` 与 `npm test`；改动 Skill 文档后执行 `node scripts/lint-docs.mjs`。测试一律使用 `mkdtempSync` 临时目录，并通过 `KG_AGENT_CONFIG_DIR` / `KG_WIKI_CACHE_DIR` 隔离真实宿主。不要提交凭证、缓存、转写产物或用户知识库内容。
