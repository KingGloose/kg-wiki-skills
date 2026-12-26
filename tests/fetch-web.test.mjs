import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { htmlToMarkdown, extractTitle } from "../kg-ingest/scripts/fetch-web.mjs";
import { tempDir, withEnv } from "./helpers.mjs";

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
    mkdirSync(vault, { recursive: true });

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
