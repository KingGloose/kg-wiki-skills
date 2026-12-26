import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  VaultNotFoundError,
  findVault,
  hasAgentsMd,
  hasVaultSentinel,
  loadVaultOptions,
  looksLikeVault,
  saveVaultRegistry,
  walkUp,
} from "../lib/vault.mjs";
import { main as vaultMain } from "../kg-wiki/scripts/vault.mjs";
import { captureConsole, readJsonFile, tempDir, withEnv } from "./helpers.mjs";

test("lib/vault: 显式/已注册路径只要求目录存在，walkUp 仍用哨兵", () => {
  const temp = tempDir();
  try {
    const custom = join(temp.root, "custom-structure");
    const sentinel = join(temp.root, "sentinel");
    const wikiIndex = join(temp.root, "wiki-index");
    mkdirSync(join(custom, "notes"), { recursive: true });
    writeFileSync(join(custom, "notes", "a.md"), "hello");
    mkdirSync(sentinel, { recursive: true });
    writeFileSync(join(sentinel, "AGENTS.md"), "# contract");
    mkdirSync(join(wikiIndex, "wiki"), { recursive: true });
    writeFileSync(join(wikiIndex, "index.md"), "# index");

    assert.equal(looksLikeVault(custom), true, "没有 wiki/ 的自定义结构仍合法");
    assert.equal(looksLikeVault(join(temp.root, "missing")), false);
    assert.equal(hasAgentsMd(custom), false);
    assert.equal(hasAgentsMd(sentinel), true);
    assert.equal(hasVaultSentinel(custom), false);
    assert.equal(hasVaultSentinel(sentinel), true);
    assert.equal(hasVaultSentinel(wikiIndex), true);
    assert.equal(walkUp(join(custom, "notes")), undefined);
    assert.equal(walkUp(join(sentinel, "nested")), sentinel);
    assert.throws(() => findVault({ explicit: join(temp.root, "missing") }), /不存在/);
    assert.equal(findVault({ explicit: custom }), custom);
  } finally {
    temp.cleanup();
  }
});

test("vault.mjs: 单库直用与 hasAgentsMd 元信息", async () => {
  const temp = tempDir();
  try {
    const vault = join(temp.root, "personal");
    const configDir = join(temp.root, "config");
    mkdirSync(join(vault, "docs"), { recursive: true });
    writeFileSync(join(vault, "AGENTS.md"), "# personal");
    mkdirSync(configDir, { recursive: true });
    writeFileSync(join(configDir, "config.json"), `${JSON.stringify({
      version: 1,
      vault: { default: null, paths: { personal: vault }, descriptions: { personal: "个人库" } },
    }, null, 2)}\n`);

    await withEnv({ KG_AGENT_CONFIG_DIR: configDir, KG_VAULT: undefined }, () => {
      assert.equal(findVault({ cwd: temp.root }), vault);
      const { result, logs } = captureConsole(() => vaultMain(["which"]));
      assert.equal(result, 0);
      assert.equal(logs[0].trim(), vault);

      const listed = captureConsole(() => vaultMain(["list", "--json"]));
      assert.equal(listed.result, 0);
      const data = JSON.parse(listed.logs.join("\n"));
      assert.equal(data.vaults.length, 1);
      assert.equal(data.vaults[0].valid, true);
      assert.equal(data.vaults[0].hasAgentsMd, true);
      assert.equal(data.vaults[0].desc, "个人库");
    });
  } finally {
    temp.cleanup();
  }
});

test("vault.mjs: 多库未指定默认时提示 vault.mjs list --json", async () => {
  const temp = tempDir();
  try {
    const a = join(temp.root, "a");
    const b = join(temp.root, "b");
    const configDir = join(temp.root, "config");
    mkdirSync(a, { recursive: true });
    mkdirSync(b, { recursive: true });
    mkdirSync(configDir, { recursive: true });
    writeFileSync(join(configDir, "config.json"), `${JSON.stringify({
      version: 1,
      vault: { default: null, paths: { a, b }, descriptions: { a: "库A", b: "库B" } },
    })}\n`);

    await withEnv({ KG_AGENT_CONFIG_DIR: configDir, KG_VAULT: undefined }, () => {
      assert.throws(
        () => findVault({ cwd: temp.root }),
        (error) => error instanceof VaultNotFoundError
          && error.message.includes("vault.mjs list --json")
          && !error.message.includes("kg-vault"),
      );
    });
  } finally {
    temp.cleanup();
  }
});

test("vault.mjs: 自定义非 wiki 结构可注册，exclude 持久化并保留其他配置分域", async () => {
  const temp = tempDir();
  try {
    const custom = join(temp.root, "life");
    const second = join(temp.root, "work");
    const configDir = join(temp.root, "config");
    const configFile = join(configDir, "config.json");
    mkdirSync(join(custom, "papers"), { recursive: true });
    mkdirSync(join(second, "notes"), { recursive: true });
    mkdirSync(configDir, { recursive: true });
    writeFileSync(configFile, `${JSON.stringify({
      version: 1,
      collect: { token: "keep-me" },
      report: { format: "md" },
      vault: {
        default: null,
        paths: { life: custom },
        descriptions: { life: "生活记录" },
        options: { life: { exclude: ["drafts"] } },
      },
    }, null, 2)}\n`);

    await withEnv({ KG_AGENT_CONFIG_DIR: configDir, KG_VAULT: undefined }, () => {
      const added = captureConsole(() => vaultMain(["add", second, "--name", "work", "--desc", "工作", "--exclude", "tmp,memory"]));
      assert.equal(added.result, 0);

      let data = readJsonFile(configFile);
      assert.deepEqual(data.collect, { token: "keep-me" });
      assert.deepEqual(data.report, { format: "md" });
      assert.deepEqual(data.vault.paths, { life: custom, work: second });
      assert.deepEqual(data.vault.options.life.exclude, ["drafts"], "旧库 options 不被覆盖");
      assert.deepEqual(data.vault.options.work.exclude, ["tmp", "memory"]);
      assert.equal(hasAgentsMd(custom), false);

      const described = captureConsole(() => vaultMain(["describe", "life", "生活与阅读"]));
      assert.equal(described.result, 0);
      const excluded = captureConsole(() => vaultMain(["exclude", "work", "drafts,memory"]));
      assert.equal(excluded.result, 0);
      data = readJsonFile(configFile);
      assert.equal(data.vault.descriptions.life, "生活与阅读");
      assert.deepEqual(data.vault.options.work.exclude, ["drafts", "memory"]);
      assert.deepEqual(loadVaultOptions(configFile).work.exclude, ["drafts", "memory"]);

      const listed = captureConsole(() => vaultMain(["list", "--json"]));
      const listData = JSON.parse(listed.logs.join("\n"));
      const life = listData.vaults.find((item) => item.name === "life");
      assert.equal(life.valid, true);
      assert.deepEqual(life.exclude, ["drafts"]);

      const removed = captureConsole(() => vaultMain(["remove", "work"]));
      assert.equal(removed.result, 0);
      data = readJsonFile(configFile);
      assert.equal("work" in data.vault.paths, false);
      assert.equal("work" in (data.vault.options ?? {}), false);
      assert.deepEqual(data.collect, { token: "keep-me" });
      assert.equal(readFileSync(configFile, "utf8").includes("report"), true);
    });
  } finally {
    temp.cleanup();
  }
});

test("saveVaultRegistry: 不传 options 时保留已有 exclude", () => {
  const temp = tempDir();
  try {
    const vault = join(temp.root, "v");
    const file = join(temp.root, "config.json");
    mkdirSync(vault, { recursive: true });
    saveVaultRegistry({ v: vault }, null, { v: "说明" }, file, { v: { exclude: ["memory"] } });
    saveVaultRegistry({ v: vault }, "v", { v: "更新" }, file);
    const data = readJsonFile(file);
    assert.deepEqual(data.vault.options.v.exclude, ["memory"]);
    assert.equal(data.vault.default, "v");
  } finally {
    temp.cleanup();
  }
});

test("vault.mjs: 写入模式单库直用、多库拒绝默认静默、无效显式不回退", async () => {
  const temp = tempDir();
  try {
    const single = join(temp.root, "single");
    const second = join(temp.root, "second");
    const configDir = join(temp.root, "config");
    const configFile = join(configDir, "config.json");
    mkdirSync(join(single, "raw"), { recursive: true });
    mkdirSync(join(second, "raw"), { recursive: true });
    mkdirSync(configDir, { recursive: true });
    writeFileSync(configFile, `${JSON.stringify({
      version: 1,
      vault: { default: null, paths: { single }, descriptions: { single: "唯一有效库" } },
    })}\n`);

    await withEnv({ KG_AGENT_CONFIG_DIR: configDir, KG_VAULT: undefined }, () => {
      assert.equal(findVault({ mode: "write", cwd: temp.root }), single, "单个有效注册库直用");
      assert.throws(
        () => findVault({ mode: "write", explicit: join(temp.root, "missing"), cwd: temp.root }),
        /--vault 指向/,
        "显式无效路径不得回退到其他库",
      );

      writeFileSync(configFile, `${JSON.stringify({
        version: 1,
        vault: { default: "single", paths: { single, second }, descriptions: { single: "库1", second: "库2" } },
      })}\n`);
      assert.throws(
        () => findVault({ mode: "write", cwd: temp.root }),
        (error) => error instanceof VaultNotFoundError
          && error.message.includes("多个可用知识库")
          && error.message.includes("不要静默使用默认库"),
        "多库写入不静默使用默认库",
      );
      assert.equal(findVault({ mode: "write", explicit: second }), second);

      writeFileSync(configFile, `${JSON.stringify({
        version: 1,
        vault: { default: null, paths: { gone: join(temp.root, "gone") } },
      })}\n`);
      assert.throws(
        () => findVault({ mode: "write", cwd: temp.root }),
        /写入|不可用/,
      );
    });
  } finally {
    temp.cleanup();
  }
});

test("vault.mjs: 只读模式保留 cwd/祖先 AGENTS.md 向上查找，写入模式不猜", async () => {
  const temp = tempDir();
  try {
    const configDir = join(temp.root, "config");
    const sentinel = join(temp.root, "repo-with-agents");
    const nested = join(sentinel, "src");
    mkdirSync(nested, { recursive: true });
    writeFileSync(join(sentinel, "AGENTS.md"), "# repo\n");

    await withEnv({ KG_AGENT_CONFIG_DIR: configDir, KG_VAULT: undefined }, () => {
      assert.equal(findVault({ cwd: nested }), sentinel, "只读检索保留向上查找");
      assert.throws(
        () => findVault({ cwd: nested, mode: "write" }),
        (error) => error instanceof VaultNotFoundError && error.message.includes("找不到可写入的知识库"),
        "写入模式不得仅因 cwd/祖先 AGENTS.md 猜库",
      );
    });
  } finally {
    temp.cleanup();
  }
});
