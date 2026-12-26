# GitHub 摄入

用官方 `gh` CLI 读取 issue/PR、仓库概况与 star 清单，转化后落 `raw/` 供按需沉淀。

## 前置

```bash
brew install gh      # 或用系统包管理器
gh auth login
gh api user --jq .login   # 验证
```

脚本尊重现有 `HTTPS_PROXY`；设置 `KG_GH_PROXY` 时会在未配置代理的环境中注入它。

## 用法

以下命令在 `kg-ingest` 目录执行，脚本可经软链从任意 cwd 调用：

```bash
node references/github/gh-fetch.mjs stars
node references/github/gh-fetch.mjs stars --language Python
node references/github/gh-fetch.mjs issue "owner/repo#197"
node references/github/gh-fetch.mjs mine --limit 30
node references/github/gh-fetch.mjs repo "owner/repo"
node references/github/gh-fetch.mjs repo "owner/repo" --out "/path/to/vault/raw/gh-owner-repo.md"
```

| 命令 | 拿到什么 | 沉淀价值 |
|---|---|---|
| `mine` | 你提的 issue/PR（含正文） | 最高 |
| `issue` | issue 全文与讨论 | 高 |
| `repo` | 仓库概况 + README | 中 |
| `stars` | star 清单（无 README） | 低，只作索引 |

`stars` 不直接写进 `wiki/`；需要沉淀时挑出具体仓库再用 `repo`。`issue` 适合保存排查问题时的一手结论。

## 沉淀流程

1. 先用 `kg-wiki` 的路由与检索确认目标库并查重。
2. 落 `raw/gh-<owner>-<repo>-<slug>.md`。
3. 把结论报给用户，确认后再按目标库 `AGENTS.md` 写 `wiki/` 并更新 `index.md`、`log.md`。
