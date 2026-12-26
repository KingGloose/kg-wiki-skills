#!/usr/bin/env node
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { isDirectory, isFile, isMainModule, isPathInside, relativePosix, walkFiles } from "../../lib/fs.mjs";
import { VaultNotFoundError, findVault, hasAgentsMd, vaultOptionsFor } from "../../lib/vault.mjs";

export const CHECKS = ["deadlink", "orphan", "rawlink", "indexsync", "logsync", "empty", "image"];

export function findingIdentity(check, finding) {
  const path = String(finding?.page ?? finding?.domain ?? finding?.image ?? finding?.raw ?? "");
  let target = "";
  if (check === "deadlink") target = String(finding?.link ?? "");
  else if (check === "rawlink") target = String(finding?.raw ?? "");
  else if (check === "indexsync") target = String(finding?.issue ?? "");
  else if (check === "image") {
    target = finding?.kind === "dead_image" || finding?.kind === "ambiguous_image"
      ? String(finding?.ref ?? "")
      : String(finding?.image ?? "");
  }
  return JSON.stringify([check, path, target, check === "image" ? String(finding?.kind ?? "") : ""]);
}

export function compareFindings(todo, currentFindings, baselineFindings) {
  const fresh = {};
  let newTotal = 0;
  let baselineTotal = 0;
  let currentTotal = 0;
  for (const name of todo) {
    const current = currentFindings[name] ?? [];
    const baseline = baselineFindings[name];
    if (!Array.isArray(baseline)) throw new Error(`基线缺少检查项 ${name} 的结果`);
    baselineTotal += baseline.length;
    currentTotal += current.length;
    const oldKeys = new Set(baseline.map((item) => findingIdentity(name, item)));
    fresh[name] = current.filter((item) => !oldKeys.has(findingIdentity(name, item)));
    newTotal += fresh[name].length;
  }
  return { new_findings: fresh, new_total: newTotal, baseline_total: baselineTotal, current_total: currentTotal };
}

export function readBaseline(file) {
  if (!isFile(file)) throw new Error(`基线文件不存在：${file}`);
  let data;
  try { data = JSON.parse(readFileSync(file, "utf8")); }
  catch { throw new Error(`基线文件不是合法 JSON：${file}`); }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error(`基线文件格式无效：${file}`);
  if (typeof data.vault !== "string" || !data.vault) throw new Error(`基线文件缺少 vault 字段：${file}`);
  if (!data.findings || typeof data.findings !== "object" || Array.isArray(data.findings)) {
    throw new Error(`基线文件缺少 findings 对象：${file}`);
  }
  return data;
}
export const MIN_CHARS = 400;
export const BIG_IMAGE_KB = 500;
export const UNCOMPRESSED_MIN_KB = 100;
const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg", ".tiff", ".tif"]);
const DOCUMENT_EXTENSIONS = new Set([".md", ".canvas"]);
const SKIP_DIRECTORIES = new Set([".git", "node_modules", ".trash", ".obsidian", ".venv", "__pycache__"]);
const LINK_RE = /\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g;
const IMAGE_REFS = [/!\[\[([^\]|#]+)/g, /!\[[^\]]*\]\(\s*<?([^) >\s]+)/g, /<img[^>]*?\ssrc\s*=\s*["']([^"']+)["']/gi];

export function stripCode(text) {
  const blank = (match) => match.replace(/[^\n]/g, " ");
  return text.replace(/^(```+|~~~+).*?^\1/gms, blank).replace(/`[^`\n]+`/g, blank);
}

function safeRead(path) {
  try { return readFileSync(path, "utf8"); } catch { return ""; }
}

function human(bytes) {
  let value = bytes;
  for (const unit of ["B", "KB", "MB", "GB"]) {
    if (value < 1024 || unit === "GB") return `${value.toFixed(1)} ${unit}`;
    value /= 1024;
  }
}

function mentioned(stem, haystack) {
  if (haystack.includes(stem)) return true;
  const lowered = haystack.toLocaleLowerCase();
  const tokens = stem.split(/[\s　/\-—·:：、（）()\[\]]+/u).filter((token) => token.length >= 2);
  if (tokens.some((token) => lowered.includes(token.toLocaleLowerCase()))) return true;
  for (const segment of stem.match(/[\p{Script=Han}]{3,}/gu) || []) {
    for (let size = segment.length; size >= 3; size -= 1) {
      for (let index = 0; index <= segment.length - size; index += 1) {
        if (haystack.includes(segment.slice(index, index + size))) return true;
      }
    }
  }
  return false;
}

function excluded(rel, custom) {
  const segments = rel.split("/");
  if (segments.some((segment) => SKIP_DIRECTORIES.has(segment))) return true;
  for (const pattern of custom) {
    if (pattern.includes("/")) {
      if (rel === pattern || rel.startsWith(`${pattern}/`)) return true;
    } else if (segments.includes(pattern)) return true;
  }
  return false;
}

function walkSelected(root, extensions, customExclude = []) {
  if (!isDirectory(root)) return [];
  const found = [];
  const pending = [[root, ""]];
  while (pending.length) {
    const [directory, prefix] = pending.pop();
    let entries;
    try { entries = readdirSync(directory, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      const path = join(directory, entry.name);
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (excluded(rel, customExclude)) continue;
      if (entry.isDirectory()) pending.push([path, rel]);
      else if (entry.isFile() && extensions.has(extname(entry.name).toLowerCase())) found.push(path);
    }
  }
  return found.sort();
}

function normalize(value) {
  return value.normalize("NFC");
}

function decodeReference(value) {
  try { return decodeURIComponent(value); } catch { return value; }
}

export function createLinter(vault) {
  const root = resolve(vault);
  const wiki = join(root, "wiki");
  const raw = join(root, "raw");
  const index = join(root, "index.md");
  const log = join(root, "log.md");
  const hasWiki = isDirectory(wiki);
  const hasRaw = isDirectory(raw);
  const hasIndex = isFile(index);
  const hasLog = isFile(log);
  const customExclude = vaultOptionsFor(root).exclude ?? [];
  const wikiPages = () => (hasWiki ? walkFiles(wiki, (path) => path.endsWith(".md")) : []);
  const pageKey = (path) => relativePosix(wiki, path).replace(/\.md$/i, "");

  const resolveLink = (target, source) => {
    let value = target.trim();
    if (value.includes("#")) {
      value = value.split("#", 1)[0].trim();
      if (!value) return source;
    }
    if (!value.includes("/")) {
      const sameName = wikiPages().find((path) => basename(path, ".md") === value);
      if (sameName) return resolve(sameName);
    }
    const base = dirname(source);
    const candidates = value.includes("/")
      ? [resolve(base, value), resolve(base, `${value}.md`), resolve(root, value), resolve(root, `${value}.md`)]
      : [resolve(base, `${value}.md`)];
    return candidates.find(isFile) || null;
  };

  const collectLinks = () => {
    const inbound = {};
    const dead = [];
    for (const page of wikiPages()) {
      let text;
      try { text = readFileSync(page, "utf8"); }
      catch (error) { dead.push({ page: pageKey(page), link: "(读取失败)", reason: String(error) }); continue; }
      for (const match of stripCode(text).matchAll(LINK_RE)) {
        const target = match[1];
        const resolved = resolveLink(target, page);
        if (!resolved) dead.push({ page: pageKey(page), link: target });
        else if (isPathInside(wiki, resolved)) {
          const key = pageKey(resolved);
          if (key !== pageKey(page)) (inbound[key] ??= []).push([pageKey(page), target]);
        }
      }
    }
    return { inbound, dead };
  };

  const checkOrphan = (inbound) => wikiPages().map(pageKey).filter((key) => !inbound[key]?.length).map((page) => ({ page }));
  const checkRawlink = () => {
    const wikiText = wikiPages().map(safeRead).join("\n");
    const logText = safeRead(log);
    return walkFiles(raw, (path) => path.endsWith(".md") && dirname(path) === raw).flatMap((path) => {
      const name = basename(path, ".md"); const file = basename(path);
      return wikiText.includes(name) || wikiText.includes(file) ? [] : [{ raw: file, in_log: logText.includes(name) || logText.includes(file) }];
    });
  };
  const checkIndexsync = () => {
    const text = safeRead(index); const out = [];
    const domains = new Set(wikiPages().map((path) => relative(wiki, path).split(/[\\/]/)[0]).filter((part) => part && !part.endsWith(".md")));
    [...domains].sort().forEach((domain) => { if (!text.includes(`wiki/${domain}`) && !text.includes(domain)) out.push({ domain, issue: "index.md 未提及该领域" }); });
    wikiPages().forEach((path) => { if (!mentioned(basename(path, ".md"), text)) out.push({ page: pageKey(path), issue: "index.md 里找不到相关关键词" }); });
    return out;
  };
  const checkLogsync = () => {
    const text = safeRead(log);
    return wikiPages().flatMap((path) => mentioned(basename(path, ".md"), text) ? [] : [{ page: pageKey(path) }]);
  };
  const checkEmpty = () => wikiPages().flatMap((path) => {
    const chars = safeRead(path).trim().length; return chars < MIN_CHARS ? [{ page: pageKey(path), chars }] : [];
  });

  const checkImage = () => {
    const images = walkSelected(root, IMAGE_EXTENSIONS, customExclude);
    const byPath = new Map(images.map((path) => [normalize(resolve(path)).toLocaleLowerCase(), path]));
    const byName = new Map();
    images.forEach((path) => { const key = normalize(basename(path)).toLocaleLowerCase(); byName.set(key, [...(byName.get(key) || []), path]); });
    const referenced = new Set(); const dead = []; const ambiguous = [];
    for (const document of walkSelected(root, DOCUMENT_EXTENSIONS, customExclude)) {
      const text = stripCode(safeRead(document));
      for (const pattern of IMAGE_REFS) {
        for (const match of text.matchAll(pattern)) {
          const ref = match[1];
          if (/^[a-z]+:\/\//i.test(ref)) continue;
          const clean = normalize(decodeReference(ref.split("|")[0].split("#")[0])).trim();
          const name = normalize(basename(clean)).toLocaleLowerCase();
          if (!name || !IMAGE_EXTENSIONS.has(extname(name))) continue;
          const exact = [...new Set([resolve(dirname(document), clean), resolve(root, clean.replace(/^[/\\]+/, ""))].map((path) => byPath.get(normalize(path).toLocaleLowerCase())).filter(Boolean))];
          if (exact.length) { exact.forEach((path) => referenced.add(path)); continue; }
          const matches = byName.get(name) || [];
          if (matches.length === 1) referenced.add(matches[0]);
          else if (matches.length > 1) {
            matches.forEach((path) => referenced.add(path));
            ambiguous.push({ kind: "ambiguous_image", page: relativePosix(root, document), ref, candidates: matches.map((path) => relativePosix(root, path)) });
          } else dead.push({ kind: "dead_image", page: relativePosix(root, document), ref });
        }
      }
    }
    const out = images.filter((path) => !referenced.has(path)).map((path) => ({ kind: "orphan_image", image: relativePosix(root, path), bytes: statSync(path).size }));
    out.push(...dead, ...ambiguous);
    for (const path of images) {
      const bytes = statSync(path).size; const extension = extname(path).toLowerCase();
      if (bytes > BIG_IMAGE_KB * 1024) out.push({ kind: "big_image", image: relativePosix(root, path), bytes });
      else if (![".webp", ".svg"].includes(extension) && bytes > UNCOMPRESSED_MIN_KB * 1024) out.push({ kind: "uncompressed", image: relativePosix(root, path), bytes });
    }
    const hashes = new Map();
    for (const path of images) {
      try { const hash = createHash("md5").update(readFileSync(path)).digest("hex"); hashes.set(hash, [...(hashes.get(hash) || []), path]); } catch {}
    }
    for (const group of hashes.values()) if (group.length > 1) out.push({ kind: "dup_image", image: relativePosix(root, group[0]), copies: group.length, bytes: statSync(group[0]).size * (group.length - 1) });
    return out;
  };

  const availability = (name) => {
    if (name === "deadlink" || name === "image") return { available: true };
    if (name === "orphan") return hasWiki ? { available: true } : { available: false, reason: "缺少 wiki/ 目录" };
    if (name === "rawlink") return hasWiki && hasRaw ? { available: true } : { available: false, reason: !hasWiki ? "缺少 wiki/ 目录" : "缺少 raw/ 目录" };
    if (name === "indexsync") return hasWiki && hasIndex ? { available: true } : { available: false, reason: !hasWiki ? "缺少 wiki/ 目录" : "缺少 index.md" };
    if (name === "logsync") return hasWiki && hasLog ? { available: true } : { available: false, reason: !hasWiki ? "缺少 wiki/ 目录" : "缺少 log.md" };
    if (name === "empty") return hasWiki ? { available: true } : { available: false, reason: "缺少 wiki/ 目录" };
    return { available: false, reason: "未知检查项" };
  };

  const checks = { deadlink: () => collectLinks().dead, orphan: null, rawlink: checkRawlink, indexsync: checkIndexsync, logsync: checkLogsync, empty: checkEmpty, image: checkImage };

  const run = (only = CHECKS) => {
    const inbound = only.includes("orphan") ? collectLinks().inbound : null;
    checks.orphan = () => checkOrphan(inbound ?? collectLinks().inbound);
    return Object.fromEntries(only.map((name) => {
      const state = availability(name);
      if (!state.available) return [name, { status: "skipped", reason: state.reason, findings: [] }];
      return [name, { status: "ok", findings: checks[name]() }];
    }));
  };
  return {
    vault: root,
    hasWiki,
    hasRaw,
    hasIndex,
    hasLog,
    hasAgentsMd: hasAgentsMd(root),
    wikiPages,
    pageKey,
    resolveLink,
    collectLinks,
    checkOrphan,
    checkRawlink,
    checkIndexsync,
    checkLogsync,
    checkEmpty,
    checkImage,
    availability,
    run,
  };
}

function printReport(vault, linter, todo, result) {
  const total = Object.values(result).reduce((sum, item) => sum + item.findings.length, 0);
  const titles = {
    deadlink: ["死链（指向不存在的页/文件）", "修：改正链接目标，或补上缺失的页"], orphan: ["孤儿页（没有其他页链接到它）", "修：从相关页建双链"],
    rawlink: ["raw 原文未被 wiki 引用", "修：有价值则蒸馏，否则确认只是留档"], indexsync: ["index.md 唤醒条目缺失", "修：补对应领域或关键词"],
    logsync: ["log.md 无摄入记录", "修：补 log 或确认无需追记"], empty: [`内容过短（<${MIN_CHARS} 字符）`, "修：补完或删除占位页"], image: ["图片体积问题", "修：确认后压缩或删除"],
  };
  const skipped = todo.filter((name) => result[name].status === "skipped");
  console.log(`# 库健康检查 · ${basename(vault)}\n\n${linter.hasWiki ? `wiki 页数: ${linter.wikiPages().length}` : "非 LLM Wiki 结构（无 wiki/）"}  |  发现问题: ${total}  |  跳过: ${skipped.length}\n`);
  for (const name of todo) {
    const entry = result[name];
    const [title, hint] = titles[name];
    if (entry.status === "skipped") {
      console.log(`## ⏭️ ${title} — skipped\n   原因：${entry.reason}\n`);
      continue;
    }
    const items = entry.findings;
    console.log(`## ${items.length ? "⚠️" : "✅"} ${title} — ${items.length}`);
    if (items.length) console.log(`   建议：${hint}`);
    for (const item of items.slice(0, 30)) {
      if (name === "deadlink") console.log(`   · ${item.page} → [[${item.link}]]`);
      else if (name === "rawlink") console.log(`   · ${item.raw} ${item.in_log ? "（log 里有记录）" : "（log 里也没记）"}`);
      else if (name === "empty") console.log(`   · ${item.page} (${item.chars} 字符)`);
      else if (name === "image") console.log(`   · [${item.kind}] ${item.image || item.page || ""}${item.bytes ? ` (${human(item.bytes)})` : ""}${item.ref ? ` → ${item.ref}` : ""}`);
      else console.log(`   · ${item.page || item.domain || item.issue || JSON.stringify(item)}${item.issue && (item.page || item.domain) ? ` — ${item.issue}` : ""}`);
    }
    if (items.length > 30) console.log(`   … 另有 ${items.length - 30} 条`);
    console.log();
  }
  if (!total && !skipped.length) console.log("库很健康，没发现问题。");
  else if (!total && skipped.length) console.log(`没有发现问题；${skipped.length} 项因库结构自适应跳过。`);
  return total ? 1 : 0;
}

function printComparisonReport(vault, linter, todo, result, comparison) {
  const titles = {
    deadlink: ["死链（指向不存在的页/文件）", "修：改正链接目标，或补上缺失的页"], orphan: ["孤儿页（没有其他页链接到它）", "修：从相关页建双链"],
    rawlink: ["raw 原文未被 wiki 引用", "修：有价值则蒸馏，否则确认只是留档"], indexsync: ["index.md 唤醒条目缺失", "修：补对应领域或关键词"],
    logsync: ["log.md 无摄入记录", "修：补 log 或确认无需追记"], empty: [`内容过短（<${MIN_CHARS} 字符）`, "修：补完或删除占位页"], image: ["图片体积问题", "修：确认后压缩或删除"],
  };
  const skipped = todo.filter((name) => result[name].status === "skipped");
  console.log(`# 库健康检查（对比基线）· ${basename(vault)}\n\n${linter.hasWiki ? `wiki 页数: ${linter.wikiPages().length}` : "非 LLM Wiki 结构（无 wiki/）"}  |  新增问题: ${comparison.new_total}  |  基线旧问题（未重复列出）: ${comparison.baseline_total}  |  跳过: ${skipped.length}\n`);
  for (const name of todo) {
    const entry = result[name];
    const items = comparison.new_findings[name] ?? [];
    const [title, hint] = titles[name];
    if (entry.status === "skipped") {
      console.log(`## ⏭️ ${title} — skipped\n   原因：${entry.reason}\n`);
      continue;
    }
    console.log(`## ${items.length ? "⚠️" : "✅"} ${title} — ${items.length}`);
    if (items.length) console.log(`   建议：${hint}`);
    for (const item of items.slice(0, 30)) {
      if (name === "deadlink") console.log(`   · ${item.page} → [[${item.link}]]`);
      else if (name === "rawlink") console.log(`   · ${item.raw} ${item.in_log ? "（log 里有记录）" : "（log 里也没记）"}`);
      else if (name === "empty") console.log(`   · ${item.page} (${item.chars} 字符)`);
      else if (name === "image") console.log(`   · [${item.kind}] ${item.image || item.page || ""}${item.bytes ? ` (${human(item.bytes)})` : ""}${item.ref ? ` → ${item.ref}` : ""}`);
      else console.log(`   · ${item.page || item.domain || item.issue || JSON.stringify(item)}${item.issue && (item.page || item.domain) ? ` — ${item.issue}` : ""}`);
    }
    if (items.length > 30) console.log(`   … 另有 ${items.length - 30} 条`);
    console.log();
  }
  if (!comparison.new_total) console.log("没有新增问题。");
  console.log(`\n基线里的 ${comparison.baseline_total} 项旧问题未重复列出；需要全量查看请去掉 --baseline 重新运行 lint.mjs。`);
  return comparison.new_total ? 1 : 0;
}

export function main(argv = process.argv.slice(2)) {
  const { values } = parseArgs({ args: argv, options: { json: { type: "boolean" }, only: { type: "string" }, vault: { type: "string" }, baseline: { type: "string" }, compare: { type: "string" }, help: { type: "boolean", short: "h" } } });
  if (values.help) { console.log(`lint.mjs [--json] [--only ${CHECKS.join(",")}] [--baseline <前次 --json 输出>] [--vault path]`); return 0; }
  let vault;
  try { vault = findVault({ hint: fileURLToPath(import.meta.url), explicit: values.vault }); }
  catch (error) { if (!(error instanceof VaultNotFoundError)) throw error; console.error(`[错误] ${error.message}`); return 2; }
  const todo = values.only ? values.only.split(",").map((item) => item.trim()).filter((item) => CHECKS.includes(item)) : CHECKS;
  if (!todo.length) { console.error(`[错误] --only 无有效检查项。可选: ${CHECKS.join(",")}`); return 2; }
  const linter = createLinter(vault); const result = linter.run(todo);
  const total = Object.values(result).reduce((sum, item) => sum + item.findings.length, 0);
  const baselinePath = values.baseline ?? values.compare;
  let comparison = null;
  if (baselinePath) {
    try {
      const baseline = readBaseline(baselinePath);
      if (resolve(baseline.vault) !== resolve(vault)) {
        throw new Error(`基线与当前知识库不一致：基线=${baseline.vault}，当前=${vault}`);
      }
      const baselineChecks = Object.keys(baseline.findings).sort();
      const currentChecks = [...todo].sort();
      if (JSON.stringify(baselineChecks) !== JSON.stringify(currentChecks)) {
        throw new Error(`基线范围与本次检查不一致：基线=[${baselineChecks.join(",")}]，本次=[${currentChecks.join(",")}]`);
      }
      const compared = compareFindings(todo, Object.fromEntries(todo.map((name) => [name, result[name].findings])), baseline.findings);
      comparison = {
        status: "ok",
        baseline: baselinePath,
        checks: todo,
        baseline_total: compared.baseline_total,
        current_total: compared.current_total,
        new_total: compared.new_total,
        suppressed_old_total: compared.current_total - compared.new_total,
        new_findings: compared.new_findings,
      };
    } catch (error) {
      comparison = { status: "error", baseline: baselinePath, checks: todo, error: error instanceof Error ? error.message : String(error), new_findings: null, new_total: null };
    }
  }
  const baseOutput = {
    vault,
    hasAgentsMd: linter.hasAgentsMd,
    wiki_pages: linter.wikiPages().length,
    skipped: todo.filter((name) => result[name].status === "skipped"),
  };
  if (comparison?.status === "error") {
    console.error(`[错误] 无法对比基线：${comparison.error}。未做比较，不能报告新增为 0。`);
    if (values.json) {
      console.log(JSON.stringify({ ...baseOutput, total_findings: total, findings: Object.fromEntries(todo.map((name) => [name, result[name].findings])), checks: result, comparison, new_findings: null, new_total: null }, null, 2));
    }
    return 2;
  }
  if (values.json) {
    const reportedFindings = comparison ? comparison.new_findings : Object.fromEntries(todo.map((name) => [name, result[name].findings]));
    const reportedChecks = comparison
      ? Object.fromEntries(todo.map((name) => [name, { ...result[name], findings: comparison.new_findings[name] }]))
      : result;
    const reportedTotal = comparison ? comparison.new_total : total;
    console.log(JSON.stringify({
      ...baseOutput,
      total_findings: reportedTotal,
      findings: reportedFindings,
      checks: reportedChecks,
      ...(comparison ? { comparison, new_findings: comparison.new_findings, new_total: comparison.new_total } : {}),
    }, null, 2));
    return reportedTotal ? 1 : 0;
  }
  if (comparison) return printComparisonReport(vault, linter, todo, result, comparison);
  return printReport(vault, linter, todo, result);
}

if (isMainModule(import.meta.url)) {
  try { process.exitCode = main(); } catch (error) { console.error(`[错误] ${error instanceof Error ? error.message : String(error)}`); process.exitCode = 1; }
}
