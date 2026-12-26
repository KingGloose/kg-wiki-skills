# 小宇宙播客摄入（公开元信息 + shownotes）

解析公开单集页面的元信息与 shownotes 存入 `raw/`。
**仅取公开信息**：不登录、不下载音频、不做本地转写。

## 环境

可选 Python 后端，需要仓库虚拟环境中的 `requirements/base.txt` 与 `packages/media-to-text`（见根目录 `README.md`）：

```bash
uv pip install -r requirements/base.txt
uv pip install -e ./packages/media-to-text
```

## 用法

以下命令在 `kg-ingest` 目录执行：

```bash
python references/xiaoyuzhou/ingest_episode.py "<小宇宙单集链接>"
python references/xiaoyuzhou/ingest_episode.py "<链接>" --stdout
python references/xiaoyuzhou/ingest_episode.py "<链接>" --vault /path/to/vault
python references/xiaoyuzhou/ingest_episode.py "<链接>" --out /path/to/vault/raw/xyz.md
```

产物落 `raw/xyz-<发布日期>-<标题>.md`，包含播客名、时长、发布日期、原文链接、音频直链与 shownotes。
多数字集的 shownotes 已含时间戳大纲与嘉宾信息，通常足够判断是否值得深入。

## 流程与边界

1. 先用 `kg-wiki` 选择目标库，再显式传 `--vault` 或 `--out`。
2. 拿到 shownotes 后和用户讨论要点；不自动写 `wiki/`。
3. 按目标库 `AGENTS.md` 判断只补 `index.md` 还是沉淀 `wiki/`。
4. 不抓取整个播客历史，不使用登录态或官方鉴权接口；页面结构变化或缺 `__NEXT_DATA__` 时会明确报错。
