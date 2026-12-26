#!/usr/bin/env node
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { isFile, isMainModule, relativePosix } from "../../lib/fs.mjs";
import { VaultNotFoundError, findVault, vaultOptionsFor } from "../../lib/vault.mjs";

export const DEFAULT_EXCLUDED_DIRS = new Set([
  ".git",
  ".obsidian",
  "node_modules",
  ".trash",
  ".venv",
  "__pycache__",
  "memory",
  "assets",
  "scripts",
]);

export const TOPIC_SCOPES = new Set(["learning", "product", "ideas"]);
export const ROOT_NAVIGATION = new Set(["index.md", "AGENTS.md", "log.md", "README.md"]);

export function scopeOf(relativePath) {
  if (ROOT_NAVIGATION.has(relativePath)) return "index";
  const head = relativePath.split("/")[0] || "";
  if (!relativePath.includes("/")) return "(root)";
  return head;
}

export function scopeMeta(scope) {
  if (scope === "wiki") return { weight: 3.0, marker: "★", label: "沉淀" };
  if (TOPIC_SCOPES.has(scope)) return { weight: 2.5, marker: "◆", label: "专题/学习" };
  if (scope === "index") return { weight: 2.0, marker: "◇", label: "索引" };
  if (scope === "raw") return { weight: 1.2, marker: "·", label: "原文" };
  if (scope === "archive") return { weight: 0.8, marker: "▫", label: "旧档" };
  return { weight: 1.5, marker: "○", label: "笔记" };
}

export function scopeWeight(scope) {
  return scopeMeta(scope).weight;
}

function normalizeExclude(exclude = []) {
  return exclude
    .map((item) => String(item).trim().replace(/^\/+|\/+$/g, ""))
    .filter(Boolean);
}

function isExcluded(relativePath, exclude = []) {
  const segments = relativePath.split("/");
  if (segments.some((segment) => DEFAULT_EXCLUDED_DIRS.has(segment))) return true;
  for (const pattern of normalizeExclude(exclude)) {
    if (pattern.includes("/")) {
      if (relativePath === pattern || relativePath.startsWith(`${pattern}/`)) return true;
    } else if (segments.includes(pattern)) {
      return true;
    }
  }
  return false;
}

export function iterMarkdown(vault, { exclude = undefined } = {}) {
  const root = resolve(vault);
  const custom = exclude ?? vaultOptionsFor(root).exclude ?? [];
  const files = [];
  const pending = [root];
  while (pending.length) {
    const directory = pending.pop();
    let entries;
    try {
      entries = readdirSync(directory, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const path = join(directory, entry.name);
      const rel = relativePosix(root, path);
      if (isExcluded(rel, custom)) continue;
      if (entry.isDirectory()) pending.push(path);
      else if (entry.isFile() && extname(entry.name).toLowerCase() === ".md") files.push(path);
    }
  }
  return [...new Set(files)].sort();
}

export function sourceManifest(vault, paths = iterMarkdown(vault)) {
  const root = resolve(vault);
  return Object.fromEntries(
    paths.flatMap((path) => {
      try {
        const stat = statSync(path, { bigint: true });
        return [[relativePosix(root, path), [stat.mtimeNs.toString(), Number(stat.size)]]];
      } catch {
        return [];
      }
    }),
  );
}

export function indexPath(vault, env = process.env) {
  const digest = createHash("sha256").update(resolve(vault)).digest("hex").slice(0, 12);
  const cache = env.KG_WIKI_CACHE_DIR || join(homedir(), ".cache", "kg-wiki");
  return join(cache, `index-${digest}.json`);
}

export function buildIndex(vault, file = indexPath(vault), log = console.error) {
  const root = resolve(vault);
  log("[..] 构建索引（只扫 md 文本，跳过图片）");
  const started = performance.now();
  const paths = iterMarkdown(root);
  const docs = paths.flatMap((path) => {
    try {
      const rel = relativePosix(root, path);
      const scope = scopeOf(rel);
      const meta = scopeMeta(scope);
      return [{
        path: rel,
        scope,
        weight: meta.weight,
        marker: meta.marker,
        label: meta.label,
        title: basename(path, extname(path)),
        text: readFileSync(path, "utf8"),
        mtime: statSync(path).mtimeMs / 1000,
      }];
    } catch {
      return [];
    }
  });
  const index = {
    built_at: Date.now() / 1000,
    vault: root,
    manifest: sourceManifest(root, paths),
    docs,
  };
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(index), "utf8");
  log(`[ok] 索引 ${docs.length} 个文件，耗时 ${((performance.now() - started) / 1000).toFixed(1)}s → ${basename(file)}`);
  return index;
}

export function loadIndex(vault, file = indexPath(vault), rebuild = false, log = console.error) {
  const root = resolve(vault);
  if (rebuild || !isFile(file)) return buildIndex(root, file, log);
  let index;
  try {
    index = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return buildIndex(root, file, log);
  }
  if (index.vault !== root) {
    log("[i] 索引属于其他知识库，重建");
    return buildIndex(root, file, log);
  }
  if (JSON.stringify(index.manifest) !== JSON.stringify(sourceManifest(root))) {
    log("[i] 检测到文件变更，重建索引");
    return buildIndex(root, file, log);
  }
  return index;
}

export function tokenizeQuery(query) {
  const parts = query.trim().split(/[\s　,，、;；]+/u).filter(Boolean);
  const tokens = new Set(parts);
  for (const part of parts) {
    if (/^\p{Script=Han}{4,}$/u.test(part)) {
      for (const size of [3, 2]) {
        for (let index = 0; index <= part.length - size; index += 1) {
          tokens.add(part.slice(index, index + size));
        }
      }
    }
  }
  return [...tokens].filter((token) => token.length >= 2);
}

function occurrences(text, value) {
  let count = 0;
  let offset = 0;
  while ((offset = text.indexOf(value, offset)) !== -1) {
    count += 1;
    offset += value.length || 1;
  }
  return count;
}

export function scoreDocument(doc, tokens) {
  const text = doc.text.toLocaleLowerCase();
  const title = doc.title.toLocaleLowerCase();
  const hits = {};
  let score = 0;
  for (const token of tokens) {
    const normalized = token.toLocaleLowerCase();
    const count = occurrences(text, normalized);
    if (count) {
      hits[token] = count;
      score += 1 + Math.min(count, 20) * 0.15;
    }
    if (title.includes(normalized)) score += 4;
  }
  if (!Object.keys(hits).length) return { score: 0, hits: {} };
  score *= 1 + 0.5 * (Object.keys(hits).length / Math.max(tokens.length, 1));
  const weight = doc.weight ?? scopeWeight(doc.scope);
  score *= weight;
  return { score, hits };
}

export function extractSnippets(text, tokens, context, limit = 3) {
  const lines = text.split(/\r?\n/);
  const lowered = lines.map((line) => line.toLocaleLowerCase());
  const picked = [];
  const used = [];
  for (let index = 0; index < lowered.length; index += 1) {
    if (!tokens.some((token) => lowered[index].includes(token.toLocaleLowerCase()))) continue;
    if (used.some((other) => Math.abs(index - other) <= context)) continue;
    const segment = lines
      .slice(Math.max(0, index - context), Math.min(lines.length, index + context + 1))
      .join("\n")
      .trim();
    if (segment) {
      picked.push(segment);
      used.push(index);
    }
    if (picked.length >= limit) break;
  }
  return picked;
}

export function searchIndex(index, query, { scopes = null, limit = 8, minScore = 8, context = 1, snippets = 3 } = {}) {
  const tokens = tokenizeQuery(query);
  const allowed = scopes?.length ? new Set(scopes) : null;
  const ranked = index.docs
    .filter((doc) => !allowed || allowed.has(doc.scope))
    .map((doc) => ({ doc, ...scoreDocument(doc, tokens) }))
    .filter((item) => item.score > 0)
    .sort((left, right) => right.score - left.score);
  return {
    tokens,
    weak: ranked.filter((item) => item.score < minScore),
    results: ranked
      .filter((item) => item.score >= minScore)
      .slice(0, limit)
      .map((item) => ({
        path: item.doc.path,
        scope: item.doc.scope,
        marker: item.doc.marker ?? scopeMeta(item.doc.scope).marker,
        label: item.doc.label ?? scopeMeta(item.doc.scope).label,
        weight: item.doc.weight ?? scopeWeight(item.doc.scope),
        title: item.doc.title,
        score: Math.round(item.score * 100) / 100,
        hits: item.hits,
        snippets: extractSnippets(item.doc.text, tokens, context, snippets),
      })),
  };
}

function parseNumber(value, fallback, name, integer = false) {
  const number = value == null ? fallback : Number(value);
  if (!Number.isFinite(number) || number < 0 || (integer && !Number.isInteger(number))) {
    throw new Error(`${name} 必须是${integer ? "非负整数" : "非负数"}`);
  }
  return number;
}

export function main(argv = process.argv.slice(2)) {
  const { values, positionals } = parseArgs({
    args: argv,
    options: {
      scope: { type: "string" }, limit: { type: "string", default: "8" },
      context: { type: "string", default: "1" }, snippets: { type: "string", default: "3" },
      "min-score": { type: "string", default: "8" }, json: { type: "boolean" },
      rebuild: { type: "boolean" }, stats: { type: "boolean" }, vault: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
    allowPositionals: true,
  });
  if (values.help) {
    console.log("search.mjs <查询> [--scope wiki,learning,index,raw,archive,<自定义目录>] [--json] [--rebuild] [--stats] [--vault path]");
    return 0;
  }
  let vault;
  try {
    vault = findVault({ hint: fileURLToPath(import.meta.url), explicit: values.vault });
  } catch (error) {
    if (!(error instanceof VaultNotFoundError)) throw error;
    console.error(`[错误] ${error.message}`);
    return 2;
  }
  const index = loadIndex(vault, indexPath(vault), Boolean(values.rebuild));
  if (values.stats) {
    console.log("# 库构成\n");
    const scopes = [...new Set(index.docs.map((doc) => doc.scope))].sort(
      (left, right) => scopeWeight(right) - scopeWeight(left) || left.localeCompare(right),
    );
    for (const scope of scopes) {
      const docs = index.docs.filter((doc) => doc.scope === scope);
      const chars = docs.reduce((total, doc) => total + doc.text.length, 0);
      const meta = scopeMeta(scope);
      console.log(`  ${meta.marker} ${scope.padEnd(10)} ${String(docs.length).padStart(4)} 个文件  ${String(Math.round(chars / 1024)).padStart(8)} KB  (权重 ${meta.weight}，${meta.label})`);
    }
    console.log(`\n  合计       ${String(index.docs.length).padStart(4)} 个文件`);
    return 0;
  }
  const query = positionals.join(" ").trim();
  if (!query) {
    console.error("[错误] 需要查询词。用法见 --help");
    return 2;
  }
  const scopes = values.scope
    ? values.scope.split(",").map((item) => item.trim()).filter(Boolean)
    : null;
  const result = searchIndex(index, query, {
    scopes,
    limit: parseNumber(values.limit, 8, "--limit", true),
    context: parseNumber(values.context, 1, "--context", true),
    snippets: parseNumber(values.snippets, 3, "--snippets", true),
    minScore: parseNumber(values["min-score"], 8, "--min-score"),
  });
  if (!result.tokens.length) {
    console.error("[错误] 查询词太短（需至少 2 字符）");
    return 2;
  }
  if (values.json) {
    console.log(JSON.stringify({ query, tokens: result.tokens, results: result.results }, null, 2));
    return 0;
  }
  if (!result.results.length) {
    console.log(`库里没找到「${query}」的相关沉淀。`);
    if (result.weak.length) console.log(`\n（有 ${result.weak.length} 个文件弱命中，低于相关度门槛）`);
    console.log("\n→ 回答时要明确说明「库里没有记录，以下是我的通用知识」。");
    return 0;
  }
  console.log(`# 检索「${query}」\n`);
  for (const item of result.results) {
    console.log(`## ${item.marker} ${item.path}\n   相关度 ${item.score} | 权重 ${item.weight} (${item.label}) | 命中: ${Object.entries(item.hits).map(([key, value]) => `${key}×${value}`).join(", ")}`);
    item.snippets.forEach((snippet) => console.log(`   ┆ ${snippet.split(/\r?\n/).slice(0, 3).join("\n   ┆ ")}\n   ┆`));
    console.log();
  }
  return 0;
}

if (isMainModule(import.meta.url)) {
  try { process.exitCode = main(); }
  catch (error) { console.error(`[错误] ${error instanceof Error ? error.message : String(error)}`); process.exitCode = 1; }
}
