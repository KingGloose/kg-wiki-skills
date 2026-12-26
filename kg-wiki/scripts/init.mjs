#!/usr/bin/env node
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { assertPathInside, isDirectory, isFile, isMainModule, walkFiles } from "../../lib/fs.mjs";
import { expandHome } from "../../lib/vault.mjs";

const TEMPLATES = resolve(dirname(fileURLToPath(import.meta.url)), "../templates");
const NEW_DIRECTORIES = ["wiki", "raw", "assets"];
const NEW_FILES = ["AGENTS.md", "index.md", "log.md"];
const SCRIPT_FILES = ["scripts/lib-imgcompress.sh", "scripts/compress-images.sh", "scripts/fix-refs.mjs", "scripts/setup.sh", "scripts/hooks/pre-commit"];
const KEEP_ROOT = new Set([".git", ".gitignore", ".obsidian", ".trash", ".DS_Store", "node_modules", ".venv", "__pycache__", ".vscode", ".idea", "scripts"]);
const NOTE_EXTENSIONS = new Set([".md", ".markdown", ".txt"]);
const DOCUMENT_EXTENSIONS = new Set([".doc", ".docx", ".pdf", ".ppt", ".pptx", ".xls", ".xlsx", ".mht", ".mhtml"]);
const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".gif", ".bmp", ".webp", ".svg", ".tiff"]);
const SCAN_SKIP_DIRECTORIES = new Set([".git", ".obsidian", "node_modules", ".venv", "__pycache__", ".trash", ".DS_Store", "archive"]);
const TOPICS_SKIP = new Set([".git", ".obsidian", "node_modules", ".venv", "__pycache__", ".trash"]);
const NOISE_TITLES = new Set(["总结", "其他", "小结", "补充", "note", "notes", "todo", "待办", "参考", "参考资料", "附录", "前言", "简介", "介绍", "概述", "目录"]);

function human(bytes) {
  let value = bytes;
  for (const unit of ["B", "KB", "MB", "GB", "TB"]) {
    if (value < 1024 || unit === "TB") return unit === "B" ? `${value.toFixed(0)}${unit}` : `${value.toFixed(1)}${unit}`;
    value /= 1024;
  }
}

function scanWalk(root) {
  const files = []; const pending = [root];
  while (pending.length) {
    const directory = pending.pop();
    let entries; try { entries = readdirSync(directory, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const path = resolve(directory, entry.name);
      if (entry.isDirectory()) { if (!SCAN_SKIP_DIRECTORIES.has(entry.name)) pending.push(path); }
      else if (entry.isFile()) files.push(path);
    }
  }
  return files;
}

export function scanNotes(root) {
  const notes = []; const docs = []; const images = []; const others = []; const byDomain = new Map();
  const referenced = new Set(); const imageNames = new Set(); let wikiLinks = 0; let chars = 0;
  for (const path of scanWalk(root)) {
    let size; try { size = statSync(path).size; } catch { continue; }
    const rel = relative(root, path).split(sep).join("/"); const extension = extname(path).toLowerCase(); const domain = rel.includes("/") ? rel.split("/")[0] : "(根目录)";
    if (NOTE_EXTENSIONS.has(extension)) {
      notes.push([rel, size]); byDomain.set(domain, (byDomain.get(domain) || 0) + 1);
      try {
        const text = readFileSync(path, "utf8"); chars += text.length; wikiLinks += [...text.matchAll(/\[\[([^\]|]+)/g)].length;
        for (const match of text.matchAll(/!\[[^\]]*\]\(([^)]+)\)|!\[\[([^\]]+)\]\]/g)) {
          const target = (match[1] || match[2] || "").split("|")[0].trim(); if (target) referenced.add(basename(target));
        }
      } catch {}
    } else if (DOCUMENT_EXTENSIONS.has(extension)) docs.push([rel, size]);
    else if (IMAGE_EXTENSIONS.has(extension)) { images.push([rel, size]); imageNames.add(basename(path)); }
    else others.push([rel, size]);
  }
  const orphanImages = new Set([...imageNames].filter((name) => !referenced.has(name)));
  return {
    root,
    notes: { count: notes.length, size: notes.reduce((sum, [, size]) => sum + size, 0), chars, biggest: notes.toSorted((a, b) => b[1] - a[1]).slice(0, 50) },
    docs: { count: docs.length, size: docs.reduce((sum, [, size]) => sum + size, 0), list: docs.toSorted((a, b) => b[1] - a[1]).slice(0, 50) },
    images: { count: images.length, size: images.reduce((sum, [, size]) => sum + size, 0), orphan_count: orphanImages.size, orphan_size: images.filter(([rel]) => orphanImages.has(basename(rel))).reduce((sum, [, size]) => sum + size, 0) },
    others: { count: others.length, size: others.reduce((sum, [, size]) => sum + size, 0) },
    by_domain: Object.fromEntries([...byDomain].sort((a, b) => b[1] - a[1])), wikiLinks,
    existing_structure: Object.fromEntries(["AGENTS.md", "index.md", "log.md"].map((name) => [name, isFile(resolve(root, name))]).concat(["wiki", "raw", "archive"].map((name) => [`${name}/`, isDirectory(resolve(root, name))]))),
  };
}

export function reportNotes(data, top = 15) {
  const note = data.notes; const doc = data.docs; const image = data.images; const total = note.size + doc.size + image.size + data.others.size;
  console.log(`# 笔记体检报告\n\n目录: ${data.root}\n\n## 家底\n`);
  console.log(`  笔记(md/txt)  ${String(note.count).padStart(5)} 个   ${human(note.size).padStart(8)}   约 ${Math.floor(note.chars / 1000)}k 字`);
  console.log(`  文档(doc/pdf) ${String(doc.count).padStart(5)} 个   ${human(doc.size).padStart(8)}`);
  console.log(`  图片          ${String(image.count).padStart(5)} 个   ${human(image.size).padStart(8)}   其中 ${image.orphan_count} 张未被引用(${human(image.orphan_size)})`);
  console.log(`  其他          ${String(data.others.count).padStart(5)} 个   ${human(data.others.size).padStart(8)}\n  ─────────────────────────────\n  合计                      ${human(total).padStart(8)}`);
  console.log(`\n  现有双链(\`[[...]]\`): ${data.wikiLinks} 处${data.wikiLinks > 10 ? "  ← 已有关联意识" : "  ← 基本是孤立笔记"}\n\n## 领域分布（按笔记数）\n`);
  const max = Math.max(...Object.values(data.by_domain), 1);
  Object.entries(data.by_domain).slice(0, top).forEach(([name, count]) => console.log(`  ${name.slice(0, 28).padEnd(30)} ${"█".repeat(Math.min(Math.floor(count / max * 30), 30))} ${count}`));
  console.log("\n## 最大的笔记\n"); note.biggest.slice(0, top).forEach(([name, size]) => console.log(`  ${human(size).padStart(8)}  ${name}`));
  if (doc.count) { console.log("\n## 非 md 文档（需要转换才能被 AI 读）\n"); doc.list.slice(0, top).forEach(([name, size]) => console.log(`  ${human(size).padStart(8)}  ${name}`)); }
  console.log("\n## 已有的 LLM Wiki 结构\n"); Object.entries(data.existing_structure).forEach(([name, exists]) => console.log(`  ${exists ? "✅" : "⬜"} ${name}`));
  console.log("\n---\n\n## 改造建议\n");
  if (data.existing_structure["AGENTS.md"] && data.existing_structure["wiki/"]) console.log("  已经是 LLM Wiki 结构了；按上方清单补齐即可。");
  else console.log(`  建议走「整体归档 + 向前新建」：原样归档 ${note.count} 个笔记和 ${image.count} 张图，新建 wiki/raw/assets，再按需升级旧笔记。`);
}

function itemStats(path) {
  if (isFile(path)) return { size: statSync(path).size, files: 1 };
  const files = walkFiles(path); return { size: files.reduce((sum, file) => { try { return sum + statSync(file).size; } catch { return sum; } }, 0), files: files.length };
}

export function survey(root) {
  const toArchive = []; const keep = []; const already = [];
  for (const item of readdirSync(root, { withFileTypes: true }).toSorted((a, b) => a.name.localeCompare(b.name))) {
    if (KEEP_ROOT.has(item.name) || item.name.startsWith(".")) keep.push(item.name);
    else if (item.name === "archive" || NEW_DIRECTORIES.includes(item.name) || NEW_FILES.includes(item.name)) already.push(item.name);
    else { const path = join(root, item.name); const stats = itemStats(path); toArchive.push({ name: item.name, is_dir: item.isDirectory(), ...stats }); }
  }
  return {
    root, to_archive: toArchive, keep_at_root: keep, already_llm_wiki: already,
    missing_dirs: NEW_DIRECTORIES.filter((name) => !isDirectory(join(root, name))),
    missing_files: NEW_FILES.filter((name) => !isFile(join(root, name))),
    missing_scripts: SCRIPT_FILES.filter((name) => !isFile(join(root, name))),
    needs_gitignore: !isFile(join(root, ".gitignore")),
  };
}

function printPlan(root) {
  const data = survey(root); const size = data.to_archive.reduce((sum, item) => sum + item.size, 0); const files = data.to_archive.reduce((sum, item) => sum + item.files, 0);
  console.log(`# 改造计划：${basename(root)}\n\n目录: ${root}\n\n> **本命令只看不动。** 确认后用 \`apply <目录> --confirm\` 执行。\n`);
  console.log("## 策略\n\n采用「整体归档 + 向前新建」：旧内容原样移入 `archive/`，新知识进入 `wiki/`，旧知识按需蒸馏，不批量重写。\n\n## 会做什么\n");
  if (data.to_archive.length) {
    console.log(`1. 移动 ${data.to_archive.length} 项（${files} 个文件，${human(size)}）到 \`archive/\`：`);
    data.to_archive.slice(0, 20).forEach((item) => console.log(`   · ${item.name}${item.is_dir ? "/" : ""}（${item.files} 文件，${human(item.size)}）`));
  } else console.log("1. 无需归档：根目录没有待整理内容。");
  console.log(`2. 新建缺失目录：${data.missing_dirs.join(", ") || "无"}`);
  console.log(`3. 从模板创建：${data.missing_files.join(", ") || "无"}`);
  console.log(`4. 安装图片治理工具：${data.missing_scripts.join(", ") || "无"}`);
  console.log("5. 改造后由 AI 扫 archive 标题、整理 index 唤醒条目。\n");
  console.log("## 不会做什么\n\n- 不修改笔记正文。\n- 不删除任何文件。\n- 不覆盖已有 LLM Wiki 文件。\n- 不动版本控制与编辑器目录。\n");
  console.log("## 回滚\n\n改造前先提交 git 或完整备份目录；可用 `rollback <目录>` 查看非破坏性的回滚清单。\n");
  console.log(`执行前可演练：\n\n\`\`\`bash\nnode scripts/init.mjs apply "${root}" --confirm --dry-run\n\`\`\``);
  return 0;
}

function copyTemplate(source, target, executable = false) {
  mkdirSync(dirname(target), { recursive: true }); copyFileSync(source, target); if (executable) chmodSync(target, 0o755);
}

export function applyMigration(root, { confirm = false, dryRun = false, log = console.log, error = console.error } = {}) {
  if (!confirm) { error("[错误] 拒绝执行：必须带 --confirm；请先运行 plan。"); return 1; }
  if (!isDirectory(TEMPLATES)) { error(`[错误] 找不到模板目录 ${TEMPLATES}`); return 1; }
  const data = survey(root); const action = (description, run) => { log(`${dryRun ? "[演练] " : ""}${description}`); if (!dryRun) run(); };
  if (data.to_archive.length) {
    action("创建 archive/", () => mkdirSync(assertPathInside(root, join(root, "archive"), "archive 目录"), { recursive: true }));
    for (const item of data.to_archive) {
      const destination = assertPathInside(root, join(root, "archive", item.name), "归档目标");
      if (isFile(destination) || isDirectory(destination)) { error(`[跳过] archive/${item.name} 已存在`); continue; }
      action(`移动 ${item.name} → archive/`, () => renameSync(join(root, item.name), destination));
    }
  }
  data.missing_dirs.forEach((name) => action(`新建目录 ${name}/`, () => mkdirSync(assertPathInside(root, join(root, name), "新建目录"), { recursive: true })));
  data.missing_files.forEach((name) => {
    const source = join(TEMPLATES, name); if (!isFile(source)) { error(`[跳过] 模板里没有 ${name}`); return; }
    const target = assertPathInside(root, join(root, name), "模板目标");
    action(`复制模板 ${name}`, () => copyTemplate(source, target));
  });
  data.missing_scripts.forEach((name) => {
    const source = join(TEMPLATES, name); if (!isFile(source)) { error(`[跳过] 模板里没有 ${name}`); return; }
    const target = assertPathInside(root, join(root, name), "脚本目标");
    action(`安装 ${name}`, () => copyTemplate(source, target, true));
  });
  if (data.needs_gitignore && isFile(join(TEMPLATES, "gitignore"))) {
    const target = assertPathInside(root, join(root, ".gitignore"), "gitignore 目标");
    action("新建 .gitignore", () => copyTemplate(join(TEMPLATES, "gitignore"), target));
  }
  if (!dryRun && isFile(join(root, "log.md"))) {
    const date = new Date().toISOString().slice(0, 10); const current = readFileSync(join(root, "log.md"), "utf8");
    const entry = `\n## [${date}] setup | LLM Wiki 改造初始化\n\n- 由 kg-wiki init 执行「整体归档 + 向前新建」。\n- 归档 ${data.to_archive.length} 项（${data.to_archive.reduce((sum, item) => sum + item.files, 0)} 个文件，${human(data.to_archive.reduce((sum, item) => sum + item.size, 0))}）到 \`archive/\`，正文未修改。\n- 安装图片治理工具链（${data.missing_scripts.length} 个文件）。\n`;
    writeFileSync(join(root, "log.md"), current + entry, "utf8"); log("在 log.md 记录本次改造");
  }
  log(`\n${dryRun ? "演练结束（未改动任何文件）" : "✅ 改造完成"}`);
  if (!dryRun) log(`下一步：调整 AGENTS.md；运行 scripts/setup.sh；用 init.mjs extract-topics 扫 archive；通过 scripts/vault.mjs add ${root} 注册知识库。`);
  return 0;
}

function printRollback(root) {
  const data = survey(root);
  console.log(`# 回滚清单：${basename(root)}\n\n本命令只展示，不执行。\n`);
  console.log("1. 先确认改造后 `wiki/`、`raw/`、`assets/` 是否已有新内容，并单独备份。");
  console.log("2. 将 archive/ 中的原目录逐项移回根目录；遇到同名目标时停止，不覆盖。");
  console.log("3. 仅删除本次新建且仍为空/未修改的模板文件和目录。");
  console.log("4. 若使用 git，优先查看 `git status` 和改造提交，通过 `git revert <commit>` 回滚已提交改造。");
  console.log(`\n当前 archive: ${isDirectory(join(root, "archive")) ? "存在" : "不存在"}；当前待归档根项目: ${data.to_archive.length}。`);
  return 0;
}

export function isNoiseTitle(title) {
  const value = title.trim().toLocaleLowerCase().replace(/[：:]$/, "");
  return NOISE_TITLES.has(value) || /^[\d\s.、\-—_()（）]+$/.test(value);
}

export function extractTopics(root, { level = 2, minLength = 2 } = {}) {
  const grouped = {};
  for (const path of walkFiles(root, (file) => file.endsWith(".md"))) {
    const parts = relative(root, path).split(sep); if (parts.some((part) => part.startsWith(".") || TOPICS_SKIP.has(part))) continue;
    let text; try { text = readFileSync(path, "utf8"); } catch { continue; }
    const headings = [...text.matchAll(/^(#{1,6})\s+(.+?)\s*$/gm)].flatMap((match) => {
      const depth = match[1].length; const title = match[2].replace(/[*_`~]/g, "").replace(/^[\d.、]+\s*/, "").trim();
      return depth <= level && title.length >= minLength && !isNoiseTitle(title) ? [{ level: depth, title }] : [];
    });
    if (!headings.length) continue;
    const rel = parts.join("/"); const domain = parts.length > 1 ? parts[0] : "(根目录)";
    (grouped[domain] ??= []).push({ file: rel, stem: basename(path, ".md"), headings, chars: text.length });
  }
  return grouped;
}

function printTopics(root, data) {
  const files = Object.values(data).reduce((sum, items) => sum + items.length, 0); const headings = Object.values(data).flat().reduce((sum, item) => sum + item.headings.length, 0);
  console.log(`# index.md 唤醒条目草稿\n\n> 来源: ${root}\n> 扫描 ${files} 个文件，抽出 ${headings} 个标题（已过滤噪声标题）\n>\n> **这是草稿。** AI 需归并同类、删低价值项，再压缩成可扫描关键词。\n`);
  for (const [domain, items] of Object.entries(data).sort(([a], [b]) => a.localeCompare(b))) {
    console.log(`\n## ${domain}\n`);
    for (const item of items.toSorted((a, b) => b.chars - a.chars)) {
      console.log(`- **${item.stem}** (\`${item.file}\`)`);
      const sections = item.headings.filter((heading) => heading.level > 1).map((heading) => heading.title);
      let line = ""; const lines = [];
      for (const section of sections) { if (line.length + section.length > 100) { lines.push(line.replace(/、$/, "")); line = ""; } line += `${section}、`; }
      if (line) lines.push(line.replace(/、$/, "")); lines.slice(0, 6).forEach((value) => console.log(`    ${value}`));
    }
  }
}

function resolveDir(value) {
  const root = resolve(expandHome(value || "")); return value && isDirectory(root) ? root : null;
}

function parseCli(argv) {
  const [command, pathValue, ...rest] = argv;
  const options = {};
  for (let index = 0; index < rest.length; index += 1) {
    const value = rest[index];
    if (value === "--confirm") options.confirm = true;
    else if (value === "--dry-run") options.dryRun = true;
    else if (value === "--json") options.json = true;
    else if (value === "--top" || value === "--level" || value === "--min-len") { options[value.slice(2)] = rest[++index]; }
  }
  return { command, pathValue, options };
}

export function main(argv = process.argv.slice(2)) {
  const { command, pathValue, options } = parseCli(argv);
  if (!command || ["--help", "-h"].includes(command)) { console.log("init.mjs analyze|plan|apply|rollback|extract-topics <目录> [--json] [--top N] [--level N] [--min-len N] [--confirm] [--dry-run]"); return command ? 0 : 1; }
  const root = resolveDir(pathValue); if (!root) { console.error(`[错误] 目录不存在: ${resolve(expandHome(pathValue || ""))}`); return 1; }
  if (command === "analyze") {
    const top = Number(options.top || 15); if (!Number.isInteger(top) || top < 1) throw new Error("--top 必须是正整数");
    const data = scanNotes(root); if (options.json) console.log(JSON.stringify(data, null, 2)); else reportNotes(data, top); return 0;
  }
  if (command === "plan") return printPlan(root);
  if (command === "apply") return applyMigration(root, { confirm: Boolean(options.confirm), dryRun: Boolean(options.dryRun) });
  if (command === "rollback") return printRollback(root);
  if (command === "extract-topics" || command === "topics") {
    const level = Number(options.level || 2); const minLength = Number(options["min-len"] || 2);
    if (![level, minLength].every((value) => Number.isInteger(value) && value >= 1)) throw new Error("--level/--min-len 必须是正整数");
    const data = extractTopics(root, { level, minLength });
    if (!Object.keys(data).length) { console.log(`[i] ${root} 下没找到含标题的 md 文件`); return 0; }
    if (options.json) console.log(JSON.stringify(data, null, 2)); else printTopics(root, data); return 0;
  }
  throw new Error(`未知命令: ${command}`);
}

if (isMainModule(import.meta.url)) {
  try { process.exitCode = main(); } catch (error) { console.error(`[错误] ${error instanceof Error ? error.message : String(error)}`); process.exitCode = 1; }
}
