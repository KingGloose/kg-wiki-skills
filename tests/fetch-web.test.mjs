import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { htmlToMarkdown, extractTitle } from "../kg-ingest/scripts/fetch-web.mjs";
import { tempDir, withEnv, writeFiles } from "./helpers.mjs";

const execFileAsync = promisify(execFile);
const FETCH_SCRIPT = fileURLToPath(new URL("../kg-ingest/scripts/fetch-web.mjs", import.meta.url));

const SAMPLE_HTML = `<!doctype html>
<html><head>
<title>示例文章标题</title>
<meta property="og:title" content="示例文章标题">
</head>
<body>
<nav>导航栏不该出现 NAV_TEXT</nav>
<script>const secret = "SCRIPT_TEXT";</script>
<style>.x { color: red; } STYLE_TEXT</style>
<article>
  <h1>主标题</h1>
  <p>这是第一段正文，带一个 <a href="/docs">文档链接</a>。</p>
  <h2>小节</h2>
  <ul><li>条目一</li><li>条目二</li></ul>
  <pre><code class="language-js">const answer = 42;
console.log(answer);</code></pre>
</article>
<footer>页脚 FOOTER_TEXT</footer>
</body></html>`;

test("fetch-web: HTML 清洗转 Markdown 保留标题/段落/列表/代码/链接", () => {
  assert.equal(extractTitle(SAMPLE_HTML), "示例文章标题");
  const markdown = htmlToMarkdown(SAMPLE_HTML, { baseUrl: "https://example.com/post" });
  assert.ok(markdown.includes("# 主标题"));
  assert.ok(markdown.includes("## 小节"));
  assert.ok(markdown.includes("这是第一段正文"));
  assert.ok(markdown.includes("[文档链接](https://example.com/docs)"));
  assert.ok(markdown.includes("- 条目一"));
  assert.ok(markdown.includes("- 条目二"));
  assert.ok(markdown.includes("```js"));
  assert.ok(markdown.includes("const answer = 42;"));
  assert.ok(markdown.includes("console.log(answer);"));
  assert.equal(markdown.includes("NAV_TEXT"), false);
  assert.equal(markdown.includes("SCRIPT_TEXT"), false);
  assert.equal(markdown.includes("STYLE_TEXT"), false);
  assert.equal(markdown.includes("FOOTER_TEXT"), false);
  assert.ok(markdown.includes("&") === false || !markdown.includes("&amp;"));
});

test("fetch-web: CLI --stdout 预览与 --vault 写入 raw/", async () => {
  const temp = tempDir();
  const server = createServer((request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(SAMPLE_HTML);
  });
  try {
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    const url = `http://127.0.0.1:${port}/post`;
    const env = { ...process.env, KG_AGENT_CONFIG_DIR: join(temp.root, "config") };
    const vault = join(temp.root, "vault");
    mkdirSync(join(vault, "raw"), { recursive: true });

    await withEnv({ KG_AGENT_CONFIG_DIR: join(temp.root, "config") }, async () => {
      const preview = await execFileAsync(process.execPath, [FETCH_SCRIPT, url, "--stdout"], { env });
      assert.ok(preview.stdout.includes("# 示例文章标题"));
      assert.ok(preview.stdout.includes("## 小节"));
      assert.ok(preview.stdout.includes("```js"));
      assert.equal(preview.stdout.includes("SCRIPT_TEXT"), false);
      assert.equal(preview.stdout.includes("NAV_TEXT"), false);

      const saved = await execFileAsync(process.execPath, [FETCH_SCRIPT, url, "--vault", vault, "--title", "测试页"], { env });
      const outputPath = saved.stdout.trim();
      assert.equal(existsSync(outputPath), true);
      assert.ok(outputPath.startsWith(join(vault, "raw")));
      assert.ok(outputPath.includes("测试页"));
      const content = readFileSync(outputPath, "utf8");
      assert.ok(content.includes(`- 原文链接: ${url}`));
      assert.ok(content.includes("# 测试页"));
      assert.ok(content.includes("这是第一段正文"));
      assert.ok(content.includes("const answer = 42;"));
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    temp.cleanup();
  }
});

function runFetch(args, { cwd, configDir, cacheDir }) {
  const env = {
    ...process.env,
    KG_AGENT_CONFIG_DIR: configDir,
    KG_WIKI_CACHE_DIR: cacheDir,
  };
  delete env.KG_VAULT;
  return new Promise((resolve) => {
    execFile(process.execPath, [FETCH_SCRIPT, ...args], { cwd, env }, (error, stdout, stderr) => {
      resolve({ code: error?.code ?? 0, stdout: stdout || "", stderr: stderr || "" });
    });
  });
}

async function startSampleServer() {
  const server = createServer((request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(SAMPLE_HTML);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}/post`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test("fetch-web: 写入不猜库（cwd AGENTS、无效显式路径、多库都不回退）", async () => {
  const temp = tempDir();
  const server = await startSampleServer();
  try {
    const configDir = join(temp.root, "config");
    const cacheDir = join(temp.root, "cache");
    const cwd = join(temp.root, "cwd-with-agents");
    mkdirSync(join(cwd, "raw"), { recursive: true });
    writeFileSync(join(cwd, "AGENTS.md"), "# 只是 cwd 里的仓库契约，不是知识库\n");
    mkdirSync(configDir, { recursive: true });

    const noConfig = await runFetch([server.url, "--title", "不落盘"], { cwd, configDir, cacheDir });
    assert.equal(noConfig.code, 2, "无配置且 cwd 有 AGENTS.md 时不得猜库写入");
    assert.ok(noConfig.stderr.includes("找不到可写入的知识库"));
    assert.equal(readdirSync(join(cwd, "raw")).length, 0);
    assert.equal(existsSync(join(temp.root, "raw")), false);

    const other = join(temp.root, "other");
    mkdirSync(join(other, "raw"), { recursive: true });
    writeFileSync(join(configDir, "config.json"), `${JSON.stringify({
      version: 1,
      vault: { default: null, paths: { other }, descriptions: { other: "另一个库" } },
    })}\n`);
    const invalidExplicit = await runFetch([server.url, "--vault", join(temp.root, "missing"), "--title", "不落盘"], { cwd, configDir, cacheDir });
    assert.equal(invalidExplicit.code, 2, "显式无效路径不得回退到已注册库");
    assert.ok(invalidExplicit.stderr.includes("--vault"));
    assert.equal(readdirSync(join(other, "raw")).length, 0);

    const a = join(temp.root, "a");
    const b = join(temp.root, "b");
    mkdirSync(join(a, "raw"), { recursive: true });
    mkdirSync(join(b, "raw"), { recursive: true });
    writeFileSync(join(configDir, "config.json"), `${JSON.stringify({
      version: 1,
      vault: {
        default: "a",
        paths: { a, b },
        descriptions: { a: "库A", b: "库B" },
      },
    })}\n`);
    const multi = await runFetch([server.url, "--title", "不落盘"], { cwd, configDir, cacheDir });
    assert.equal(multi.code, 2, "多库写入必须显式传 --vault，即使配置了默认库");
    assert.ok(multi.stderr.includes("多个可用知识库"));
    assert.equal(readdirSync(join(a, "raw")).length, 0);
    assert.equal(readdirSync(join(b, "raw")).length, 0);

    const explicit = await runFetch([server.url, "--vault", b, "--title", "只写B"], { cwd, configDir, cacheDir });
    assert.equal(explicit.code, 0);
    assert.ok(explicit.stdout.trim().startsWith(join(b, "raw")));
    assert.equal(readdirSync(join(a, "raw")).length, 0);
    assert.equal(readdirSync(join(b, "raw")).length, 1);
  } finally {
    await server.close();
    temp.cleanup();
  }
});

test("fetch-web: 非标准库只预览不建 raw，确认后按库内 --out 落位并拒绝越界/覆盖", async () => {
  const temp = tempDir();
  const server = await startSampleServer();
  try {
    const configDir = join(temp.root, "config");
    const cacheDir = join(temp.root, "cache");
    const vault = join(temp.root, "custom-vault");
    const outside = join(temp.root, "outside");
    mkdirSync(configDir, { recursive: true });
    writeFiles(vault, {
      "AGENTS.md": "# 自定义库\n\n原文放在 papers/，不要建 raw/。\n",
      "papers/existing.md": "# 已有论文\n",
    });
    mkdirSync(outside, { recursive: true });

    const preview = await runFetch([server.url, "--vault", vault, "--title", "自定义文章"], { cwd: temp.root, configDir, cacheDir });
    assert.equal(preview.code, 4);
    assert.ok(preview.stdout.includes("# 自定义文章"));
    assert.ok(preview.stderr.includes("预览未写入"));
    assert.equal(existsSync(join(vault, "raw")), false, "不得凭空创建 raw/");
    assert.equal(existsSync(join(vault, "wiki")), false, "不得凭空创建 wiki/");
    assert.equal(existsSync(join(vault, "assets")), false, "不得凭空创建 assets/");
    assert.deepEqual(readdirSync(join(vault, "papers")), ["existing.md"]);

    const target = join(vault, "papers", "post.md");
    const placed = await runFetch([server.url, "--vault", vault, "--out", target, "--title", "自定义文章"], { cwd: temp.root, configDir, cacheDir });
    assert.equal(placed.code, 0);
    assert.equal(readFileSync(target, "utf8").includes(`- 原文链接: ${server.url}`), true);
    assert.equal(existsSync(join(vault, "raw")), false);

    const overwrite = await runFetch([server.url, "--vault", vault, "--out", target, "--title", "自定义文章"], { cwd: temp.root, configDir, cacheDir });
    assert.equal(overwrite.code, 1);
    assert.ok(overwrite.stderr.includes("拒绝静默覆盖"));

    const escape = await runFetch([server.url, "--vault", vault, "--out", join(vault, "..", "escape.md"), "--title", "越界"], { cwd: temp.root, configDir, cacheDir });
    assert.equal(escape.code, 1);
    assert.ok(escape.stderr.includes("越界"));
    assert.equal(existsSync(join(temp.root, "escape.md")), false);

    symlinkSync(outside, join(vault, "papers", "link"));
    const symlinkEscape = await runFetch([server.url, "--vault", vault, "--out", join(vault, "papers", "link", "leak.md"), "--title", "软链"], { cwd: temp.root, configDir, cacheDir });
    assert.equal(symlinkEscape.code, 1);
    assert.ok(symlinkEscape.stderr.includes("越界"));
    assert.equal(existsSync(join(outside, "leak.md")), false);
  } finally {
    await server.close();
    temp.cleanup();
  }
});

test("fetch-web: 常规 raw 写入拒绝同来源重复记录", async () => {
  const temp = tempDir();
  const server = await startSampleServer();
  try {
    const configDir = join(temp.root, "config");
    const cacheDir = join(temp.root, "cache");
    const vault = join(temp.root, "personal");
    mkdirSync(configDir, { recursive: true });
    mkdirSync(join(vault, "raw"), { recursive: true });
    mkdirSync(join(vault, "wiki"), { recursive: true });
    writeFileSync(join(vault, "AGENTS.md"), "# personal\n");

    const first = await runFetch([server.url, "--vault", vault, "--title", "第一次"], { cwd: temp.root, configDir, cacheDir });
    assert.equal(first.code, 0);
    const second = await runFetch([server.url, "--vault", vault, "--title", "第二次"], { cwd: temp.root, configDir, cacheDir });
    assert.equal(second.code, 1);
    assert.ok(second.stderr.includes("同来源"));
    assert.equal(readdirSync(join(vault, "raw")).length, 1);

    const existing = join(vault, "raw", "manual.md");
    writeFileSync(existing, "# 手工已有\n", "utf8");
    const direct = await runFetch([server.url, "--vault", vault, "--title", "x", "--out", existing], { cwd: temp.root, configDir, cacheDir });
    assert.equal(direct.code, 1);
    assert.ok(direct.stderr.includes("拒绝静默覆盖"));
    assert.equal(readFileSync(existing, "utf8"), "# 手工已有\n");
  } finally {
    await server.close();
    temp.cleanup();
  }
});
