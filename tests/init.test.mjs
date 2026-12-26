import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { applyMigration, main as initMain } from "../kg-wiki/scripts/init.mjs";
import { captureConsole, tempDir, writeFiles } from "./helpers.mjs";

test("init: 显式 apply --confirm 仍是建库流程，且拒绝软链逃逸写入库外", () => {
  const temp = tempDir();
  try {
    const notes = join(temp.root, "notes");
    writeFiles(notes, { "note.md": "# 旧笔记\n\n内容。\n" });
    const applied = captureConsole(() => initMain(["apply", notes, "--confirm"]));
    assert.equal(applied.result, 0);
    assert.equal(existsSync(join(notes, "archive", "note.md")), true);
    for (const name of ["wiki", "raw", "assets"]) {
      assert.equal(existsSync(join(notes, name)), true, `显式建库应创建 ${name}/`);
    }
    assert.equal(existsSync(join(notes, "AGENTS.md")), true);

    const vault = join(temp.root, "escape-notes");
    const outside = join(temp.root, "outside");
    mkdirSync(vault, { recursive: true });
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(vault, "note.md"), "# 待归档\n");
    symlinkSync(outside, join(vault, "archive"));
    assert.throws(() => captureConsole(() => applyMigration(vault, { confirm: true })), /越界|无法解析/);
    assert.deepEqual(readdirSync(outside), [], "不得经 archive 软链把文件移出库外");
    assert.equal(existsSync(join(vault, "note.md")), true);
  } finally {
    temp.cleanup();
  }
});
