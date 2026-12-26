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

test("lint: 基线对比只报新增，旧问题保持静默；手动全量仍保留旧问题", () => {
  const temp = tempDir();
  try {
    const vault = join(temp.root, "full");
    fullVault(vault);
    const baselineFile = join(temp.root, "baseline.json");
    const baselineRun = captureConsole(() => lintMain(["--vault", vault, "--json"]));
    assert.equal(baselineRun.result, 1);
    writeFileSync(baselineFile, baselineRun.logs.join("\n"), "utf8");

    const compared = captureConsole(() => lintMain(["--vault", vault, "--json", "--baseline", baselineFile]));
    assert.equal(compared.result, 0, "只有旧问题时应返回 0，不干扰日常写入");
    const data = JSON.parse(compared.logs.join("\n"));
    assert.equal(data.comparison.status, "ok");
    assert.equal(data.new_total, 0);
    assert.equal(data.total_findings, 0);
    assert.deepEqual(data.findings.deadlink, []);
    assert.equal(data.comparison.baseline_total > 0, true);
    const comparedText = compared.logs.join("\n");
    assert.equal(comparedText.includes("MissingPage"), false, "旧问题不重复列出");
    assert.equal(comparedText.includes("OrphanPage"), false);

    const human = captureConsole(() => lintMain(["--vault", vault, "--baseline", baselineFile]));
    assert.equal(human.result, 0);
    const humanText = human.logs.join("\n");
    assert.ok(humanText.includes("没有新增问题"));
    assert.ok(humanText.includes("旧问题未重复列出"));
    assert.equal(humanText.includes("MissingPage"), false);

    const full = captureConsole(() => lintMain(["--vault", vault, "--json"]));
    assert.equal(full.result, 1, "不带基线的全量体检保留原有行为");
    const fullData = JSON.parse(full.logs.join("\n"));
    assert.equal(fullData.comparison, undefined);
    assert.ok(fullData.findings.deadlink.some((item) => item.link === "MissingPage"));
    assert.ok(fullData.findings.orphan.some((item) => item.page === "OrphanPage"));
  } finally {
    temp.cleanup();
  }
});

test("lint: 同数目一增一减仍报新增（按类型+相对路径+目标）", () => {
  const temp = tempDir();
  try {
    const vault = join(temp.root, "vault");
    writeFiles(vault, {
      "AGENTS.md": "# contract\n",
      "wiki/A.md": "# A\n\n旧链接 [[OldTarget]]。\n",
    });
    const baselineFile = join(temp.root, "baseline.json");
    const baselineRun = captureConsole(() => lintMain(["--vault", vault, "--only", "deadlink", "--json"]));
    assert.equal(baselineRun.result, 1);
    const baselineData = JSON.parse(baselineRun.logs.join("\n"));
    assert.equal(baselineData.total_findings, 1);
    writeFileSync(baselineFile, baselineRun.logs.join("\n"), "utf8");

    writeFileSync(join(vault, "wiki", "A.md"), "# A\n\n新链接 [[NewTarget]]。\n", "utf8");
    const compared = captureConsole(() => lintMain(["--vault", vault, "--only", "deadlink", "--json", "--baseline", baselineFile]));
    assert.equal(compared.result, 1, "有新增问题返回 1");
    const data = JSON.parse(compared.logs.join("\n"));
    assert.equal(data.comparison.baseline_total, 1);
    assert.equal(data.comparison.current_total, 1);
    assert.equal(data.new_total, 1, "总数不变也要识别新增");
    assert.equal(data.findings.deadlink.length, 1);
    assert.equal(data.findings.deadlink[0].link, "NewTarget");
    assert.equal(compared.logs.join("\n").includes("OldTarget"), false);
  } finally {
    temp.cleanup();
  }
});

test("lint: 基线缺失/损坏/不同库/范围不一致都明确报错，不报告新增为零", () => {
  const temp = tempDir();
  try {
    const vault = join(temp.root, "a");
    const other = join(temp.root, "b");
    fullVault(vault);
    fullVault(other);
    const missing = join(temp.root, "missing.json");
    const malformed = join(temp.root, "malformed.json");
    writeFileSync(malformed, "not json", "utf8");

    const missingJson = captureConsole(() => lintMain(["--vault", vault, "--json", "--baseline", missing]));
    assert.equal(missingJson.result, 2);
    assert.ok(missingJson.errors.join("\n").includes("基线"));
    assert.ok(missingJson.errors.join("\n").includes("不能报告新增为 0"));
    const missingData = JSON.parse(missingJson.logs.join("\n"));
    assert.equal(missingData.comparison.status, "error");
    assert.equal(missingData.new_total, null);
    assert.equal(missingData.new_findings, null);

    const malformedRun = captureConsole(() => lintMain(["--vault", vault, "--baseline", malformed]));
    assert.equal(malformedRun.result, 2);
    assert.ok(malformedRun.errors.join("\n").includes("不是合法 JSON"));
    assert.ok(malformedRun.errors.join("\n").includes("不能报告新增为 0"));

    const otherBaselineFile = join(temp.root, "other.json");
    const otherRun = captureConsole(() => lintMain(["--vault", other, "--json"]));
    writeFileSync(otherBaselineFile, otherRun.logs.join("\n"), "utf8");
    const mismatch = captureConsole(() => lintMain(["--vault", vault, "--json", "--baseline", otherBaselineFile]));
    assert.equal(mismatch.result, 2);
    assert.ok(mismatch.errors.join("\n").includes("基线与当前知识库不一致"));
    assert.equal(JSON.parse(mismatch.logs.join("\n")).comparison.status, "error");

    const subsetFile = join(temp.root, "subset.json");
    const subsetRun = captureConsole(() => lintMain(["--vault", vault, "--only", "deadlink", "--json"]));
    writeFileSync(subsetFile, subsetRun.logs.join("\n"), "utf8");
    const scopeMismatch = captureConsole(() => lintMain(["--vault", vault, "--json", "--baseline", subsetFile]));
    assert.equal(scopeMismatch.result, 2);
    assert.ok(scopeMismatch.errors.join("\n").includes("基线范围与本次检查不一致"));
    assert.equal(JSON.parse(scopeMismatch.logs.join("\n")).new_total, null);
  } finally {
    temp.cleanup();
  }
});
