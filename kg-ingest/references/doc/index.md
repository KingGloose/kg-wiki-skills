# 本地文档摄入

把本地文档（PDF / Word / PPT / Excel / txt / md）转成 Markdown 存入所选知识库的 `raw/`。

- `.txt` / `.md`：纯文本直读，零第三方依赖。
- `.pdf`：可选 Python 后端 Docling（含版面与 OCR）。
- `.docx` / `.pptx` / `.xlsx` / `.csv`：可选 Python 后端 MarkItDown。

网页链接改用 `kg-ingest/scripts/fetch-web.mjs`（纯 Node，零依赖）。

## 环境

Python 后端严格可选。需要时在仓库根目录创建虚拟环境并安装文档依赖（见根目录 `README.md`）：

```bash
uv venv --python 3.12
uv pip install -r requirements/doc.txt
uv pip install -e ./packages/media-to-text
```

脚本会导入 `media_to_text`，执行前确保使用该虚拟环境的 Python。

## 用法

以下命令在 `kg-ingest` 目录执行：

```bash
python references/doc/ingest_doc.py /path/to/file.pdf
python references/doc/ingest_doc.py /path/to/file.txt --stdout
python references/doc/ingest_doc.py /path/to/folder --batch
python references/doc/ingest_doc.py /path/to/folder --batch --ext pdf,docx
python references/doc/ingest_doc.py /path/to/folder --batch --force
python references/doc/ingest_doc.py /path/to/file.pdf --vault /path/to/vault
python references/doc/ingest_doc.py /path/to/file.docx --out /path/to/vault/raw/custom.md --title "标题"
```

参数：`--batch` 批量 | `--ext` 限定扩展名 | `--force` 覆盖已有 | `--stdout` 预览 | `--out` 输出路径 | `--title` 标题 | `--vault` 目标库。

产物落 `raw/doc-<日期>-<名>-<来源路径短hash>.md`，头部记录来源路径、类型、后端、页数与摄入日期；批量支持断点续传，任一文件失败返回非零退出码。

## 流程与边界

1. 先用 `kg-wiki` 多库路由选库，再显式传 `--vault` 或 `--out`。
2. 先 `--stdout` 预览判断价值，和用户确认后再正式写 `raw/`。
3. 按目标库 `AGENTS.md` 决定只补 `index.md` 还是沉淀 `wiki/`，并区分「文档里写的」与「AI 补充的」。
4. 敏感文档写入 `wiki/` 前先询问用户；扫描件/图片型 PDF 若提取为空会报错而非写空文件。
