# 公众号文章摄入（公开单篇）

只处理公开单篇 `https://mp.weixin.qq.com/s/...` 文章：无需登录与 cookie，转为带本地图片的 Markdown。
不做批量历史抓取、不处理登录态或付费内容。

## 环境

可选 Python 后端，需要仓库虚拟环境中的 `requirements/base.txt` 与 `requirements/wechat.txt`，以及 `packages/media-to-text`（见根目录 `README.md`）：

```bash
uv pip install -r requirements/base.txt -r requirements/wechat.txt
uv pip install -e ./packages/media-to-text
```

## 用法

以下命令在 `kg-ingest` 目录执行：

```bash
# 只看正文（不下载图片）
python references/wechat/wechat_to_md.py "<公众号URL>" --no-images

# 正式抓取：正文 + 图片落知识库 assets/
python references/wechat/wechat_to_md.py "<公众号URL>" \
  --out /path/to/vault/raw/wx-2026-01-01-标题.md \
  --assets /path/to/vault/assets \
  --asset-prefix "../assets"
```

参数：`--out` 输出 md 路径（不给则打到 stdout）| `--assets` 图片目录（默认 `<out同级>/assets`）|
`--asset-prefix` md 图片引用前缀（默认 `assets`）| `--no-images` 不下载图片 |
`--no-compress` 不把图片压成 WebP。

脚本会在 Markdown 头部写标题、作者、公众号名、发布日期、原文链接与抓取日期；图片默认压缩成 WebP 控制库体积。

## 流程与边界

1. 先用 `kg-wiki` 选择目标库，再给 `--out` / `--assets` 传该库路径。
2. 先 `--no-images` 预览并与用户讨论，再正式抓取。
3. 按目标库 `AGENTS.md` 沉淀；图片只保留有信息量的类型，正文优先。
4. 付费/仅关注可见文章不处理；触发平台风控时稍后重试，不做批量抓取。
