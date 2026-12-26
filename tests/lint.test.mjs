import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { createLinter, main as lintMain } from "../kg-wiki/scripts/lint.mjs";
import { captureConsole, tempDir, withEnv, writeFiles } from "./helpers.mjs";

const LONG = "这是一段足够长的沉淀内容用于通过最小长度检查。".repeat(30);

function fullVault(root) {
  writeFiles(root, {
    "AGENTS.md": "# contract\n",
    "index.md": "# 索引\n\n- AlphaPage：核心沉淀\n- BetaPage：另一页\n",
    "log.md": "# log\n\n- ingest AlphaPage\n- ingest BetaPage\n",
    "wiki/AlphaPage.md": `# AlphaPage\n\n${LONG}\n\n参见 [[BetaPage]] 与 [[MissingPage]]。\n`,
    "wiki/BetaPage.md": `# BetaPage\n\n${LONG}\n\n回链 [[AlphaPage]]。\n`,
    "wiki/OrphanPage.md": "# OrphanPage\n\n太短。\n",
    "raw/unref.md": "# 未引用原文\n\n原文内容。\n",
  });
}

test("lint: 完整 LLM Wiki 库执行全部检查并发现真实问题", () => {
  const temp = tempDir();
  try {
    const vault = join(temp.root, "full");
    fullVault(vault);
    const linter = createLinter(vault);
    assert.equal(linter.hasWiki, true);
    assert.equal(linter.hasRaw, true);
    assert.equal(linter.hasAgentsMd, true);
    const result = linter.run();
    for (const name of ["deadlink", "orphan", "rawlink", "indexsync", "logsync", "empty", "image"]) {
      assert.equal(result[name].status, "ok", `${name} 应执行`);
    }
    assert.ok(result.deadlink.findings.some((item) => item.link === "MissingPage"));
    assert.ok(result.orphan.findings.some((item) => item.page === "OrphanPage"));
    assert.ok(result.rawlink.findings.some((item) => item.raw === "unref.md"));
    assert.ok(result.indexsync.findings.some((item) => item.page === "OrphanPage"));
    assert.ok(result.logsync.findings.some((item) => item.page === "OrphanPage"));
    assert.ok(result.empty.findings.some((item) => item.page === "OrphanPage"));
    assert.equal(result.image.findings.length, 0);

    const cli = captureConsole(() => lintMain(["--vault", vault, "--json"]));
    assert.equal(cli.result, 1);
    const data = JSON.parse(cli.logs.join("\n"));
    assert.equal(data.total_findings > 0, true);
    assert.deepEqual(data.skipped, []);
    assert.equal(data.hasAgentsMd, true);
  } finally {
    temp.cleanup();
  }
});

test("lint: 极简自定义库缺失 wiki/raw/index/log 时自动 skipped 不报错", async () => {
  const temp = tempDir();
  try {
    const vault = join(temp.root, "minimal");
    mkdirSync(join(vault, "notes"), { recursive: true });
    writeFileSync(join(vault, "notes", "a.md"), "# 普通笔记\n\n内容\n");
    const linter = createLinter(vault);
    assert.equal(linter.hasWiki, false);
    const result = linter.run();
    assert.equal(result.deadlink.status, "ok");
    assert.equal(result.image.status, "ok");
    for (const name of ["orphan", "rawlink", "indexsync", "logsync", "empty"]) {
      assert.equal(result[name].status, "skipped", `${name} 应 skipped`);
      assert.ok(result[name].reason);
      assert.deepEqual(result[name].findings, []);
    }
    await withEnv({ KG_AGENT_CONFIG_DIR: join(temp.root, "config") }, () => {
      const cli = captureConsole(() => lintMain(["--vault", vault, "--json"]));
      assert.equal(cli.result, 0, "无问题退出 0");
      assert.equal(cli.errors.length, 0, "不应报错");
      const data = JSON.parse(cli.logs.join("\n"));
      assert.equal(data.total_findings, 0);
      assert.deepEqual(data.skipped.sort(), ["empty", "indexsync", "logsync", "orphan", "rawlink"]);
      assert.equal(data.findings.deadlink.length, 0);
      assert.equal(data.findings.image.length, 0);
    });
  } finally {
    temp.cleanup();
  }
});

test("lint: 只跑 --only 时保留 skipped 状态", () => {
  const temp = tempDir();
  try {
    const vault = join(temp.root, "minimal");
    mkdirSync(join(vault, "notes"), { recursive: true });
    writeFileSync(join(vault, "notes", "a.md"), "text");
    const result = createLinter(vault).run(["orphan", "deadlink"]);
    assert.equal(result.deadlink.status, "ok");
    assert.equal(result.orphan.status, "skipped");
  } finally {
    temp.cleanup();
  }
});
