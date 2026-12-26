import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { checkSkill, lintDocs } from "../scripts/lint-docs.mjs";
import { tempDir } from "./helpers.mjs";

const REPOSITORY = fileURLToPath(new URL("..", import.meta.url));

test("lint-docs: 顶层正好 2 个 skill 且 0 errors", () => {
  const result = lintDocs(REPOSITORY);
  assert.equal(result.skills_checked, 2);
  assert.deepEqual(result.skills.sort(), ["kg-ingest/SKILL.md", "kg-wiki/SKILL.md"]);
  assert.equal(result.errors, 0, JSON.stringify(result.issues, null, 2));
});

test("lint-docs: 禁止 ../bin/kg-node 与旧 skill 死引用", () => {
  const temp = tempDir();
  try {
    const dir = join(temp.root, "kg-wiki");
    mkdirSync(dir, { recursive: true });
    const file = join(dir, "SKILL.md");
    writeFileSync(file, `---
name: kg-wiki
description: 测试用 description
---

# test

\`\`\`bash
../bin/kg-node kg-vault/scripts/vault-cli.mjs list
\`\`\`

旧流程见 kg-ask。
`);
    const issues = checkSkill(file, temp.root);
    assert.ok(issues.some((item) => item.kind === "deprecated-kg-node" && item.severity === "error"));
    assert.ok(issues.some((item) => item.kind === "dead-skill-reference" && item.text === "kg-vault"));
    assert.ok(issues.some((item) => item.kind === "dead-skill-reference" && item.text === "kg-ask"));
  } finally {
    temp.cleanup();
  }
});


test("docs: SKILL.md 写入选库/落位/基线体检指引齐全且 kg-ingest 复用 kg-wiki", () => {
  const wikiSkill = readFileSync(join(REPOSITORY, "kg-wiki", "SKILL.md"), "utf8");
  for (const phrase of [
    "写入只认用户明确给定的有效目录或已注册的有效库",
    "多个合理去向时只做预览并一次问清",
    "确认前不落盘",
    "不凭空创建",
    "AGENTS.md",
    "--baseline",
    "问题类型 + 相对路径 + 具体目标",
    "基线缺失或检查失败必须明确说明",
    "不要写常驻基线到库",
    "不自动修",
    "普通查询不跑全量体检",
    "不得猜库写入",
    "不要静默使用默认库",
  ]) {
    assert.ok(wikiSkill.includes(phrase), `kg-wiki/SKILL.md 应包含: ${phrase}`);
  }
  assert.ok(wikiSkill.includes("node scripts/lint.mjs --json --vault /path/to/vault"));
  assert.ok(wikiSkill.includes("node scripts/lint.mjs --vault /path/to/vault --baseline"));

  const ingestSkill = readFileSync(join(REPOSITORY, "kg-ingest", "SKILL.md"), "utf8");
  for (const phrase of [
    "选库完全复用 `kg-wiki`",
    "写入只认用户明确给定的有效目录或已注册的有效库",
    "不得猜库写入或回退到别的库",
    "不凭空创建",
    "--stdout",
    "--out <库内路径>",
    "静默覆盖",
    "多个合理去向时只做预览并一次问清",
    "确认前不落盘",
    "基线对比规则",
  ]) {
    assert.ok(ingestSkill.includes(phrase), `kg-ingest/SKILL.md 应包含: ${phrase}`);
  }
  assert.ok(ingestSkill.includes("node scripts/fetch-web.mjs \"https://example.com/post\" --vault /path/to/custom --out"));
});
