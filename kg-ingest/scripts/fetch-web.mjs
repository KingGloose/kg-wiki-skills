#!/usr/bin/env node
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { assertPathInside, isDirectory, isMainModule, pathExists } from "../../lib/fs.mjs";
import { VaultNotFoundError, expandHome, findVault } from "../../lib/vault.mjs";

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

const NAMED_ENTITIES = {
  amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", mdash: "—", ndash: "–",
  hellip: "…", copy: "©", reg: "®", trade: "™", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”",
};

export function decodeEntities(text) {
  return String(text).replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, body) => {
    if (body.startsWith("#x") || body.startsWith("#X")) {
      const code = Number.parseInt(body.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    if (body.startsWith("#")) {
      const code = Number.parseInt(body.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return NAMED_ENTITIES[body.toLocaleLowerCase()] ?? match;
  });
}

export function extractTitle(html) {
  const og = html.match(/<meta[^>]+property=["']og:title["'][^>]*content=["']([^"']*)["'][^>]*>/i)
    || html.match(/<meta[^>]+content=["']([^"']*)["'][^>]*property=["']og:title["'][^>]*>/i);
  if (og?.[1]?.trim()) return decodeEntities(og[1]).trim();
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (title?.[1]) {
    const text = decodeEntities(title[1].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
    if (text) return text;
  }
  const h1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  if (h1?.[1]) return decodeEntities(h1[1].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
  return "";
}

function resolveHref(href, baseUrl) {
  const value = decodeEntities(href).trim();
  if (!value || /^(mailto:|tel:|javascript:|#)/i.test(value)) return value;
  try { return baseUrl ? new URL(value, baseUrl).href : value; } catch { return value; }
}

function cleanInline(text) {
  return text
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(strong|b)>/gi, "**")
    .replace(/<(strong|b)(?:\s[^>]*)?>/gi, "**")
    .replace(/<\/(em|i)>/gi, "*")
    .replace(/<(em|i)(?:\s[^>]*)?>/gi, "*")
    .replace(/<code(?:\s[^>]*)?>([\s\S]*?)<\/code>/gi, (_, code) => `\`${decodeEntities(code.replace(/<[^>]+>/g, "")).replace(/`/g, "'")}\``)
    .replace(/<[^>]+>/g, "");
}

export function htmlToMarkdown(html, { baseUrl = "" } = {}) {
  let source = String(html);
  source = source.replace(/<!--[\s\S]*?-->/g, " ");
  const blocks = [];
  const stash = (content, language = "") => {
    const token = `\u0000CODEBLOCK${blocks.length}\u0000`;
    blocks.push({ content: decodeEntities(content.replace(/<[^>]+>/g, "")).replace(/\n+$/, ""), language });
    return `\n\n${token}\n\n`;
  };

  source = source.replace(/<pre[^>]*>\s*<code([^>]*)>([\s\S]*?)<\/code>\s*<\/pre>/gi, (_, attrs, code) => {
    const language = attrs.match(/class=["'][^"']*language-([a-zA-Z0-9_+-]+)/i)?.[1] ?? "";
    return stash(code, language);
  });
  source = source.replace(/<pre[^>]*>([\s\S]*?)<\/pre>/gi, (_, code) => stash(code));

  source = source.replace(/<(script|style|noscript|template|svg|canvas|iframe|nav|header|footer|aside|form)[^>]*>[\s\S]*?<\/\1>/gi, " ");
  source = source.replace(/<(br|hr)\s*\/?>/gi, "\n");

  source = source.replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_, level, body) => {
    const text = decodeEntities(body.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
    return text ? `\n\n${"#".repeat(Number(level))} ${text}\n\n` : "\n";
  });
  source = source.replace(/<a\s[^>]*href=["']([^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, href, body) => {
    const text = decodeEntities(body.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim() || href;
    const target = resolveHref(href, baseUrl);
    return target ? `[${text}](${target})` : text;
  });
  source = source.replace(/<img\s[^>]*>/gi, (tag) => {
    const alt = tag.match(/alt=["']([^"']*)["']/i)?.[1] ?? "";
    const src = tag.match(/src=["']([^"']*)["']/i)?.[1] ?? "";
    if (!src) return "";
    return `![${decodeEntities(alt)}](${resolveHref(src, baseUrl)})`;
  });
  source = source.replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (_, body) => `\n- ${cleanInline(body).replace(/\s+/g, " ").trim()}\n`);
  source = source.replace(/<\/(p|div|section|article|main|blockquote|ul|ol|table|tr|dl|dt|dd)>/gi, "\n\n");
  source = source.replace(/<(p|div|section|article|main|blockquote|ul|ol|table|tr|dl|dt|dd)[^>]*>/gi, "\n");

  source = cleanInline(source);
  source = decodeEntities(source);
  source = source.replace(/[ \t]+\n/g, "\n").replace(/\n[ \t]{2,}/g, "\n").replace(/\n{3,}/g, "\n\n").trim();

  for (let index = 0; index < blocks.length; index += 1) {
    const { content, language } = blocks[index];
    const fence = content.includes("```") ? "~~~~" : "```";
    source = source.replace(`\u0000CODEBLOCK${index}\u0000`, `${fence}${language}\n${content}\n${fence}`);
  }
  return source.trim();
}

export function sanitizeTitle(value) {
  const clean = String(value || "").replace(/[\\/:*?"<>|\n\r\t]/g, "_").replace(/\s+/g, " ").trim();
  return (clean || "webpage").slice(0, 60);
}

export function rawFileName(url, title, now = new Date()) {
  const date = now.toISOString().slice(0, 10);
  const digest = createHash("sha256").update(url).digest("hex").slice(0, 10);
  return `web-${date}-${sanitizeTitle(title)}-${digest}.md`;
}

export function buildMarkdown({ url, title, body, fetched = new Date().toISOString().slice(0, 10) }) {
  return [
    `# ${title || url}`,
    "",
    `- 原文链接: ${url}`,
    "- 素材类型: webpage",
    "- 解析后端: fetch-web.mjs (Node 内置 fetch + HTML→Markdown)",
    `- 抓取日期: ${fetched}`,
    "",
    "> [!] 网页正文由启发式 HTML 清洗提取，可能含残留导航或漏段，必要时核对原文。",
    "",
    "---",
    "",
    body.trim(),
    "",
  ].join("\n");
}

export async function fetchWeb(url, fetchImpl = fetch) {
  let response;
  try {
    response = await fetchImpl(url, {
      redirect: "follow",
      headers: { "user-agent": UA, accept: "text/html,application/xhtml+xml" },
      signal: AbortSignal.timeout(30_000),
    });
  } catch (error) {
    throw new Error(`请求网页失败（${error instanceof Error ? error.message : String(error)}）`);
  }
  if (!response.ok) throw new Error(`请求网页失败（HTTP ${response.status}）`);
  const html = await response.text();
  return { html, title: extractTitle(html), markdown: htmlToMarkdown(html, { baseUrl: url }) };
}

export async function main(argv = process.argv.slice(2), { fetchImpl = fetch } = {}) {
  const { values, positionals } = parseArgs({
    args: argv,
    options: {
      stdout: { type: "boolean" }, vault: { type: "string" }, out: { type: "string" },
      title: { type: "string" }, help: { type: "boolean", short: "h" },
    },
    allowPositionals: true,
  });
  if (values.help) {
    console.log("fetch-web.mjs <URL> [--stdout] [--vault path] [--out file] [--title 标题]");
    return 0;
  }
  const url = positionals[0];
  if (!url) { console.error("[错误] 需要网页 URL。用法见 --help"); return 2; }
  let fetched;
  try {
    fetched = await fetchWeb(url, fetchImpl);
  } catch (error) {
    console.error(`[错误] ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
  if (!fetched.markdown.trim()) {
    console.error("[错误] 未提取到正文（可能是 JS 渲染页、登录页或结构无法识别）。");
    return 3;
  }
  const title = values.title || fetched.title || new URL(url).hostname;
  const content = buildMarkdown({ url, title, body: fetched.markdown });
  if (values.stdout) {
    process.stdout.write(content);
    return 0;
  }
  let vault = null;
  if (!values.out || values.vault) {
    try {
      vault = findVault({ hint: fileURLToPath(import.meta.url), explicit: values.vault, mode: "write" });
    } catch (error) {
      if (!(error instanceof VaultNotFoundError)) throw error;
      console.error(`[错误] ${error.message}`);
      return 2;
    }
  }
  let output;
  if (values.out) {
    output = resolve(expandHome(values.out));
    if (vault) {
      try {
        output = assertPathInside(vault, output, "--out 目标路径");
      } catch (error) {
        console.error(`[错误] ${error instanceof Error ? error.message : String(error)}`);
        return 1;
      }
    }
  } else {
    const raw = join(vault, "raw");
    if (!isDirectory(raw)) {
      process.stdout.write(content);
      console.error(`[预览未写入] 目标库 ${vault} 没有 raw/ 目录，落位不明；请先读该库 AGENTS.md 的原文约定，确认落位后加 --out <库内路径>，或继续用 --stdout 预览。`);
      return 4;
    }
    try {
      output = assertPathInside(vault, join(raw, rawFileName(url, title)), "写入路径");
    } catch (error) {
      console.error(`[错误] ${error instanceof Error ? error.message : String(error)}`);
      return 1;
    }
  }
  if (pathExists(output)) {
    console.error(`[错误] 目标文件已存在，拒绝静默覆盖：${output}`);
    return 1;
  }
  const outputDir = dirname(output);
  if (isDirectory(outputDir)) {
    const duplicate = findDuplicateSource(outputDir, url);
    if (duplicate) {
      console.error(`[错误] 目标目录已有同来源记录：${duplicate}（写入前查重，未写入）`);
      return 1;
    }
  }
  try {
    mkdirSync(outputDir, { recursive: true });
    if (vault) output = assertPathInside(vault, output, "写入路径");
    writeFileSync(output, content, { encoding: "utf8", flag: "wx" });
  } catch (error) {
    if (error?.code === "EEXIST") {
      console.error(`[错误] 目标文件已存在，拒绝静默覆盖：${output}`);
      return 1;
    }
    if (vault && /越界|无法解析/.test(error instanceof Error ? error.message : String(error))) {
      console.error(`[错误] ${error.message}`);
      return 1;
    }
    throw error;
  }
  console.error(`[ok] 已写入 ${output}`);
  console.log(output);
  return 0;
}

function findDuplicateSource(directory, url) {
  const needle = `- 原文链接: ${url}`;
  let entries = [];
  try { entries = readdirSync(directory, { withFileTypes: true }); } catch { return null; }
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.startsWith("web-") || extname(entry.name).toLowerCase() !== ".md") continue;
    const path = join(directory, entry.name);
    try {
      if (readFileSync(path, "utf8").includes(`${needle}\n`)) return path;
    } catch {}
  }
  return null;
}

if (isMainModule(import.meta.url)) {
  try { process.exitCode = await main(); }
  catch (error) { console.error(`[错误] ${error instanceof Error ? error.message : String(error)}`); process.exitCode = 1; }
}
