import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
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
