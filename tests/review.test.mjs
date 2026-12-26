import assert from "node:assert/strict";
import { readFileSync, utimesSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { main as reviewMain, reviewLogPath } from "../kg-wiki/scripts/review.mjs";
import { captureConsole, readJsonFile, tempDir, withEnv, writeFiles } from "./helpers.mjs";

function setupReviewVault(root, configDir) {
  writeFiles(root, {
    "AGENTS.md": "# contract\n",
    "wiki/A/old.md": "# old\n\n> 一句话主旨：旧页的核心判断。\n\n## 第一节\n\n内容。\n",
    "wiki/A/new.md": "# new\n\n> 一句话主旨：新页的核心判断。\n\n## 第一节\n\n参见 [[old]] 与 [[isolated]]。\n",
    "wiki/B/isolated.md": "# isolated\n\n> 一句话主旨：孤立页。\n\n## 第一节\n\n我的判断：这里没有其他链。\n",
  });
  const oldTime = new Date("2020-01-01T00:00:00Z");
  const newTime = new Date("2026-01-01T00:00:00Z");
  utimesSync(join(root, "wiki/A/old.md"), oldTime, oldTime);
  utimesSync(join(root, "wiki/A/new.md"), newTime, newTime);
  utimesSync(join(root, "wiki/B/isolated.md"), oldTime, oldTime);
  configDir;
}

test("review: stale/recent/orphanish 策略与 --mark 状态更新", async () => {
  const temp = tempDir();
  try {
    const vault = join(temp.root, "vault");
    const configDir = join(temp.root, "config");
    setupReviewVault(vault, configDir);
    await withEnv({ KG_AGENT_CONFIG_DIR: configDir }, () => {
      const marked = captureConsole(() => reviewMain(["--mark", "wiki/A/old.md", "--vault", vault]));
      assert.equal(marked.result, 0);
      assert.ok(marked.logs.join("\n").includes("已标记回顾"));
      const logFile = reviewLogPath(vault);
      const log = readJsonFile(logFile);
      assert.equal(log.reviews["wiki/A/old.md"].count, 1);
      assert.equal(typeof log.reviews["wiki/A/old.md"].last, "number");
      assert.ok(readFileSync(logFile, "utf8").includes("wiki/A/old.md"));

      const stale = captureConsole(() => reviewMain(["--count", "3", "--strategy", "stale", "--json", "--vault", vault]));
      assert.equal(stale.result, 0);
      const staleData = JSON.parse(stale.logs.join("\n"));
      assert.equal(staleData.strategy, "stale");
      assert.equal(staleData.picked.length, 3);
      assert.equal(staleData.picked.at(-1).path, "wiki/A/old.md", "已回顾的页排到最后");
      assert.ok(staleData.picked.slice(0, 2).every((item) => item.review_count === 0));

      const recent = captureConsole(() => reviewMain(["--count", "1", "--strategy", "recent", "--json", "--vault", vault]));
      assert.equal(recent.result, 0);
      const recentData = JSON.parse(recent.logs.join("\n"));
      assert.equal(recentData.picked[0].path, "wiki/A/new.md");

      const orphanish = captureConsole(() => reviewMain(["--count", "1", "--strategy", "orphanish", "--json", "--vault", vault]));
      assert.equal(orphanish.result, 0);
      const orphanishData = JSON.parse(orphanish.logs.join("\n"));
      assert.equal(orphanishData.picked[0].path, "wiki/A/new.md", "链入最少（0）的页优先");
      assert.equal(orphanishData.picked[0].inbound_links, 0);

      const status = captureConsole(() => reviewMain(["--status", "--vault", vault]));
      assert.equal(status.result, 0);
      assert.ok(status.logs.join("\n").includes("共 3 页"));
    });
  } finally {
    temp.cleanup();
  }
});

test("review: 策略非法与 --mark 越界路径拒绝", async () => {
  const temp = tempDir();
  try {
    const vault = join(temp.root, "vault");
    setupReviewVault(vault, join(temp.root, "config"));
    await withEnv({ KG_AGENT_CONFIG_DIR: join(temp.root, "config") }, () => {
      const outside = captureConsole(() => reviewMain(["--mark", "outside.md", "--vault", vault]));
      assert.equal(outside.result, 1);
      assert.ok(outside.errors.join("\n").includes("必须是当前知识库 wiki/ 下"));
      assert.throws(() => reviewMain(["--strategy", "bogus", "--vault", vault]), /未知策略/);
    });
  } finally {
    temp.cleanup();
  }
});
