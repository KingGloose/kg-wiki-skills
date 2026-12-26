import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  buildIndex,
  indexPath,
  iterMarkdown,
  loadIndex,
  scopeOf,
  scopeWeight,
  searchIndex,
} from "../kg-wiki/scripts/search.mjs";
import { writeFiles, tempDir, withEnv } from "./helpers.mjs";

function setupVault(root, configDir) {
  writeFiles(root, {
    "AGENTS.md": "# contract\n",
    "index.md": "# 索引 sharedterm\n",
    "README.md": "# readme\n",
    "wiki/a.md": "# a\nsharedterm 沉淀内容\n",
    "learning/b.md": "# b\nsharedterm 学习\n",
    "product/c.md": "# c\nsharedterm 产品\n",
    "ideas/d.md": "# d\nsharedterm 想法\n",
    "docs/e.md": "# e\nsharedterm 自定义目录\n",
    "papers/f.md": "# f\nsharedterm 论文\n",
    "raw/g.md": "# g\nsharedterm 原文\n",
    "archive/h.md": "# h\nsharedterm 旧档\n",
    "memory/secret.md": "# secret\nsharedterm 不该出现\n",
    "assets/a.md": "# asset\nsharedterm 不该出现\n",
    "scripts/s.md": "# script\nsharedterm 不该出现\n",
    "drafts/draft.md": "# draft\nsharedterm 自定义排除\n",
    "daily/2026/assets/x.md": "# daily asset\nsharedterm 不该出现\n",
  });
  mkdirSync(configDir, { recursive: true });
  writeFileSync(join(configDir, "config.json"), `${JSON.stringify({
    version: 1,
    vault: {
      default: null,
      paths: { test: root },
      descriptions: { test: "测试库" },
      options: { test: { exclude: ["drafts"] } },
    },
  }, null, 2)}\n`);
}

test("search: 全目录遍历、默认排除与自定义 exclude", async () => {
  const temp = tempDir();
  try {
    const vault = join(temp.root, "vault");
    const configDir = join(temp.root, "config");
    setupVault(vault, configDir);
    await withEnv({ KG_AGENT_CONFIG_DIR: configDir }, () => {
      const files = iterMarkdown(vault).map((path) => path.slice(vault.length + 1));
      assert.deepEqual(files, [
        "AGENTS.md",
        "README.md",
        "archive/h.md",
        "docs/e.md",
        "ideas/d.md",
        "index.md",
        "learning/b.md",
        "papers/f.md",
        "product/c.md",
        "raw/g.md",
        "wiki/a.md",
      ]);
      assert.equal(files.some((file) => file.startsWith("memory/")), false);
      assert.equal(files.some((file) => file.startsWith("assets/")), false);
      assert.equal(files.some((file) => file.startsWith("scripts/")), false);
      assert.equal(files.some((file) => file.startsWith("drafts/")), false);
      assert.equal(files.some((file) => file.includes("daily/")), false);
    });
  } finally {
    temp.cleanup();
  }
});

test("search: 分区权重、自定义顶层目录与排序", async () => {
  const temp = tempDir();
  try {
    const vault = join(temp.root, "vault");
    const configDir = join(temp.root, "config");
    setupVault(vault, configDir);
    assert.equal(scopeOf("wiki/a.md"), "wiki");
    assert.equal(scopeOf("learning/b.md"), "learning");
    assert.equal(scopeOf("product/c.md"), "product");
    assert.equal(scopeOf("ideas/d.md"), "ideas");
    assert.equal(scopeOf("index.md"), "index");
    assert.equal(scopeOf("AGENTS.md"), "index");
    assert.equal(scopeOf("docs/e.md"), "docs");
    assert.equal(scopeOf("raw/g.md"), "raw");
    assert.equal(scopeOf("archive/h.md"), "archive");
    assert.equal(scopeWeight("wiki"), 3.0);
    assert.equal(scopeWeight("learning"), 2.5);
    assert.equal(scopeWeight("product"), 2.5);
    assert.equal(scopeWeight("ideas"), 2.5);
    assert.equal(scopeWeight("index"), 2.0);
    assert.equal(scopeWeight("docs"), 1.5);
    assert.equal(scopeWeight("papers"), 1.5);
    assert.equal(scopeWeight("raw"), 1.2);
    assert.equal(scopeWeight("archive"), 0.8);

    await withEnv({ KG_AGENT_CONFIG_DIR: configDir, KG_WIKI_CACHE_DIR: join(temp.root, "cache") }, () => {
      const index = buildIndex(vault, indexPath(vault), () => {});
      const byPath = Object.fromEntries(index.docs.map((doc) => [doc.path, doc]));
      assert.equal(byPath["docs/e.md"].scope, "docs");
      assert.equal(byPath["docs/e.md"].weight, 1.5);
      assert.equal(byPath["docs/e.md"].marker, "○");
      assert.equal(byPath["wiki/a.md"].marker, "★");
      assert.equal(byPath["raw/g.md"].marker, "·");
      assert.equal(byPath["archive/h.md"].marker, "▫");

      const result = searchIndex(index, "sharedterm", { minScore: 0, limit: 20 });
      const order = result.results.map((item) => item.scope);
      assert.equal(order[0], "wiki", "wiki 权重最高");
      assert.ok(order.indexOf("docs") < order.indexOf("raw"));
      assert.ok(order.indexOf("raw") < order.indexOf("archive"));
      assert.equal(result.results.some((item) => item.path.startsWith("memory/") || item.path.startsWith("drafts/")), false);

      const onlyDocs = searchIndex(index, "sharedterm", { scopes: ["docs"], minScore: 0 });
      assert.equal(onlyDocs.results.length, 1);
      assert.equal(onlyDocs.results[0].path, "docs/e.md");

      const onlyTopics = searchIndex(index, "sharedterm", { scopes: ["learning", "product", "ideas"], minScore: 0 });
      assert.equal(onlyTopics.results.length, 3);
      assert.ok(onlyTopics.results.every((item) => ["learning", "product", "ideas"].includes(item.scope)));
    });
  } finally {
    temp.cleanup();
  }
});

test("search: 索引缓存命中复用，文件变更自动重建", async () => {
  const temp = tempDir();
  try {
    const vault = join(temp.root, "vault");
    writeFiles(vault, { "wiki/a.md": "# a\nfirst version sharedterm\n" });
    const cacheDir = join(temp.root, "cache");
    await withEnv({ KG_WIKI_CACHE_DIR: cacheDir, KG_AGENT_CONFIG_DIR: join(temp.root, "config") }, () => {
      const cacheFile = indexPath(vault);
      const firstLogs = [];
      const first = loadIndex(vault, cacheFile, false, (line) => firstLogs.push(line));
      assert.ok(firstLogs.some((line) => line.includes("构建索引")));
      assert.equal(first.docs[0].text.includes("first version"), true);

      const secondLogs = [];
      const second = loadIndex(vault, cacheFile, false, (line) => secondLogs.push(line));
      assert.equal(second.built_at, first.built_at);
      assert.equal(secondLogs.length, 0, "缓存命中不重建");

      writeFileSync(join(vault, "wiki", "a.md"), "# a\nsecond version with more text sharedterm\n");
      const thirdLogs = [];
      const third = loadIndex(vault, cacheFile, false, (line) => thirdLogs.push(line));
      assert.ok(thirdLogs.some((line) => line.includes("文件变更")));
      assert.ok(thirdLogs.some((line) => line.includes("构建索引")));
      assert.equal(third.docs[0].text.includes("second version"), true);
      assert.ok(third.built_at >= first.built_at);
    });
  } finally {
    temp.cleanup();
  }
});
