# YouTube 视频摄入（仅 L0 现成字幕）

只抓取 YouTube 平台已有字幕（人工或自动），转成 Markdown 落 `raw/`。
**不做本地转写**：无字幕时脚本清晰退出，不下载音频、不调用任何 ASR。

## 环境

- Node.js 22.13+（零 npm 依赖）
- 系统可执行的 `yt-dlp`

## 用法

以下命令在 `kg-ingest` 目录执行：

```bash
node references/youtube/ingest-video.mjs "https://www.youtube.com/watch?v=xxxxxxxxxxx"
node references/youtube/ingest-video.mjs xxxxxxxxxxx
node references/youtube/ingest-video.mjs "<链接>" --lang en
node references/youtube/ingest-video.mjs "<链接>" --lang zh-Hans,en
node references/youtube/ingest-video.mjs "<链接>" --stdout
node references/youtube/ingest-video.mjs "<链接>" --out /path/to/vault/raw/custom.md
node references/youtube/ingest-video.mjs "<链接>" --vault /path/to/vault
```

默认语言优先级：`zh-Hans,zh-CN,zh,en,en-orig`。脚本逐个语言先试人工字幕再试自动字幕，
遇到 429 会跳过该语言继续尝试；找到字幕后落 `raw/yt-<视频ID>-<标题>.md`，头部记录频道、时长、上传日期、播放量与文本来源。

## 边界

- 私有、需登录或地区受限的视频会给出明确错误。
- 自动字幕可能无标点或有识别误差，正文头部会标注来源；解析时不要当作逐字原文。
- 无字幕时返回非零退出码（3），不会尝试下载音频或转写。
- 抓到的文本先和用户讨论价值，再按目标库 `AGENTS.md` 决定只补 `index.md` 还是沉淀 `wiki/`。
