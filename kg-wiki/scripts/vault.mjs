#!/usr/bin/env node
import { existsSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isMainModule } from "../../lib/fs.mjs";
import {
  VaultNotFoundError,
  absolutePath,
  configPath,
  countWikiPages,
  findVault,
  hasAgentsMd,
  loadVaultDescriptions,
  loadVaultOptions,
  loadVaultRegistry,
  looksLikeVault,
  saveVaultRegistry,
} from "../../lib/vault.mjs";

const EXIT_OK = 0;
const EXIT_ERR = 1;
const EXIT_NO_UNIQUE_DEFAULT = 2;

function usage() {
  return `用法:
  node scripts/vault.mjs which [--json]
  node scripts/vault.mjs list [--json]
  node scripts/vault.mjs add <路径> [--name <别名>] [--desc <用途>] [--exclude a,b]
  node scripts/vault.mjs describe <别名> <用途>
  node scripts/vault.mjs exclude <别名> <目录1,目录2>   # 传空字符串可清除
  node scripts/vault.mjs use <别名>
  node scripts/vault.mjs remove <别名>
  node scripts/vault.mjs doctor [--json]`;
}

function parseOptions(values) {
  const positional = [];
  const options = {};
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];
    if (value === "--json") options.json = true;
    else if (value === "--name" || value === "--desc" || value === "--exclude") {
      if (index + 1 >= values.length) throw new Error(`${value} 缺少值`);
      options[value.slice(2)] = values[++index];
    } else positional.push(value);
  }
  return { positional, options };
}

function parseExclude(value) {
  if (value == null) return undefined;
  return String(value)
    .split(",")
    .map((item) => item.trim().replace(/^\/+|\/+$/g, ""))
    .filter(Boolean);
}

function vaultInfo(name, path, defaultName, desc, options) {
  return {
    name,
    path,
    desc: desc ?? "",
    default: name === defaultName,
    valid: looksLikeVault(path),
    hasAgentsMd: hasAgentsMd(path),
    wiki_pages: looksLikeVault(path) ? countWikiPages(path) : 0,
    exclude: Array.isArray(options?.exclude) ? options.exclude : [],
  };
}

function register(pathValue, name, desc, exclude, created = false) {
  const path = absolutePath(pathValue);
  const { paths, defaultName } = loadVaultRegistry();
  const descriptions = loadVaultDescriptions();
  const options = loadVaultOptions();
  const key = name || basename(path);
  if (paths[key] && paths[key] !== path) {
    console.error(`[错误] 别名 '${key}' 已被占用（指向 ${paths[key]}）`);
    console.error("       换个 --name，或先 remove 旧的");
    return EXIT_ERR;
  }
  paths[key] = path;
  if (desc != null) descriptions[key] = desc.trim();
  if (exclude !== undefined) {
    options[key] = { ...(options[key] ?? {}) };
    if (exclude.length) options[key].exclude = exclude;
    else delete options[key].exclude;
    if (!Object.keys(options[key]).length) delete options[key];
  }
  saveVaultRegistry(paths, defaultName, descriptions, undefined, options);
  console.log(`✅ ${created ? "已创建并注册" : "已注册"} '${key}' → ${path}`);
  if (exclude?.length) console.log(`   已设置排除目录：${exclude.join(", ")}`);
  if (Object.keys(paths).length > 1 && !defaultName) {
    console.log("   当前有多个库；AI 会按 desc 自动选择并显式传 --vault。");
  }
  return EXIT_OK;
}

function commandWhich(json) {
  try {
    const path = findVault({ hint: fileURLToPath(import.meta.url) });
    if (json) console.log(JSON.stringify({ path, hasAgentsMd: hasAgentsMd(path) }, null, 2));
    else console.log(path);
    return EXIT_OK;
  } catch (error) {
    if (!(error instanceof VaultNotFoundError)) throw error;
    console.error(error.message);
    return EXIT_NO_UNIQUE_DEFAULT;
  }
}

function commandList(json) {
  const { paths, defaultName } = loadVaultRegistry();
  const descriptions = loadVaultDescriptions();
  const options = loadVaultOptions();
  if (json) {
    console.log(
      JSON.stringify(
        {
          default: defaultName,
          vaults: Object.entries(paths).map(([name, path]) =>
            vaultInfo(name, path, defaultName, descriptions[name], options[name]),
          ),
        },
        null,
        2,
      ),
    );
    return EXIT_OK;
  }
  if (Object.keys(paths).length === 0) {
    console.log("未注册任何知识库。已有目录用 `add` 注册；没有知识库先用 scripts/init.mjs 建立。");
    return EXIT_OK;
  }
  console.log(`# 已注册的知识库（配置：${configPath()}）\n`);
  for (const [name, path] of Object.entries(paths)) {
    const valid = looksLikeVault(path);
    const mark = name === defaultName ? "★" : " ";
    const extra = valid
      ? `  (${countWikiPages(path)} 页 wiki${hasAgentsMd(path) ? "" : "，无 AGENTS.md"})`
      : "  ← 路径无效";
    console.log(` ${mark} ${name.padEnd(14)} ${path}${extra}`);
    if (descriptions[name]) console.log(`                    ${descriptions[name]}`);
    if (options[name]?.exclude?.length) console.log(`                    排除: ${options[name].exclude.join(", ")}`);
  }
  if (defaultName) console.log("\n★ = 默认库");
  return EXIT_OK;
}

function commandAdd(pathValue, options) {
  if (!pathValue) throw new Error("add 需要路径");
  const path = absolutePath(pathValue);
  if (!existsSync(path) || !statSync(path).isDirectory()) {
    console.error(`[错误] 目录不存在: ${path}`);
    return EXIT_ERR;
  }
  return register(path, options.name, options.desc, parseExclude(options.exclude));
}

function commandDescribe(name, descParts) {
  const { paths, defaultName } = loadVaultRegistry();
  if (!name || !(name in paths)) {
    console.error(`[错误] 没有别名 '${name ?? ""}'。现有：${Object.keys(paths).join(", ") || "(空)"}`);
    return EXIT_ERR;
  }
  const desc = descParts.join(" ").trim();
  if (!desc) {
    console.error("[错误] 用途描述不能为空");
    return EXIT_ERR;
  }
  const descriptions = loadVaultDescriptions();
  descriptions[name] = desc;
  saveVaultRegistry(paths, defaultName, descriptions);
  console.log(`✅ 已更新 '${name}' 的用途描述：${desc}`);
  return EXIT_OK;
}

function commandExclude(name, values) {
  const { paths, defaultName } = loadVaultRegistry();
  if (!name || !(name in paths)) {
    console.error(`[错误] 没有别名 '${name ?? ""}'。现有：${Object.keys(paths).join(", ") || "(空)"}`);
    return EXIT_ERR;
  }
  const descriptions = loadVaultDescriptions();
  const options = loadVaultOptions();
  const exclude = parseExclude(values.join(",")) ?? [];
  options[name] = { ...(options[name] ?? {}) };
  if (exclude.length) options[name].exclude = exclude;
  else delete options[name].exclude;
  if (!Object.keys(options[name]).length) delete options[name];
  saveVaultRegistry(paths, defaultName, descriptions, undefined, options);
  console.log(exclude.length ? `✅ '${name}' 排除目录已设为：${exclude.join(", ")}` : `✅ 已清除 '${name}' 的排除目录`);
  return EXIT_OK;
}

function commandUse(name) {
  const { paths } = loadVaultRegistry();
  if (!name || !(name in paths)) {
    console.error(`[错误] 没有别名 '${name ?? ""}'。现有：${Object.keys(paths).join(", ") || "(空)"}`);
    return EXIT_ERR;
  }
  saveVaultRegistry(paths, name);
  console.log(`✅ 默认库已切换为 '${name}' → ${paths[name]}`);
  return EXIT_OK;
}

function commandRemove(name) {
  const { paths, defaultName: currentDefault } = loadVaultRegistry();
  const descriptions = loadVaultDescriptions();
  const options = loadVaultOptions();
  if (!name || !(name in paths)) {
    console.error(`[错误] 没有别名 '${name ?? ""}'`);
    return EXIT_ERR;
  }
  const removed = paths[name];
  delete paths[name];
  delete descriptions[name];
  delete options[name];
  const defaultName = currentDefault === name ? null : currentDefault;
  saveVaultRegistry(paths, defaultName, descriptions, undefined, options);
  console.log(`✅ 已移除注册 '${name}'（目录未删除：${removed}）`);
  if (defaultName) console.log(`   当前默认库：${defaultName}`);
  else if (Object.keys(paths).length > 1) {
    console.log("   默认库已清除；AI 仍会按 desc 自动选择目标库。");
  }
  return EXIT_OK;
}

function doctorData() {
  const file = configPath();
  const envValue = process.env.KG_VAULT;
  const { paths, defaultName } = loadVaultRegistry(file);
  const descriptions = loadVaultDescriptions(file);
  const options = loadVaultOptions(file);
  const entries = Object.entries(paths).map(([name, path]) => {
    const exists = looksLikeVault(path);
    const agents = hasAgentsMd(path);
    const hasWiki = existsSync(join(path, "wiki")) && statSync(join(path, "wiki")).isDirectory();
    const hasIndex = existsSync(join(path, "index.md"));
    const hasLog = existsSync(join(path, "log.md"));
    return {
      ...vaultInfo(name, path, defaultName, descriptions[name], options[name]),
      exists,
      has_wiki: hasWiki,
      has_index: hasIndex,
      has_log: hasLog,
      missing_desc: Object.keys(paths).length > 1 && !descriptions[name],
    };
  });
  const problems = [];
  if (!existsSync(file)) problems.push(`配置文件不存在：${file}`);
  if (envValue && !looksLikeVault(envValue)) problems.push(`KG_VAULT 无效：${envValue}`);
  if (!entries.length) problems.push("未注册任何知识库");
  for (const entry of entries) {
    if (!entry.exists) problems.push(`库 '${entry.name}' 路径不存在：${entry.path}`);
    else if (entry.missing_desc) problems.push(`库 '${entry.name}' 缺用途描述`);
  }
  return {
    config_path: file,
    config_exists: existsSync(file),
    kg_vault: envValue ?? null,
    default: defaultName,
    vaults: entries,
    problems,
  };
}

function commandDoctor(json) {
  const data = doctorData();
  if (json) {
    console.log(JSON.stringify(data, null, 2));
    return EXIT_OK;
  }
  console.log("# 配置检查\n");
  console.log(`配置文件: ${data.config_path} ${data.config_exists ? "✅ 存在" : "✗ 不存在"}`);
  console.log(
    data.kg_vault
      ? `KG_VAULT: ${data.kg_vault} ${looksLikeVault(data.kg_vault) ? "✅ 有效（会覆盖配置文件）" : "✗ 无效"}`
      : "KG_VAULT: 未设置（正常，配置文件优先级足够）",
  );
  console.log(`\n## 已注册 ${data.vaults.length} 个库\n`);
  for (const vault of data.vaults) {
    const mark = vault.default ? "★" : " ";
    if (!vault.valid) {
      console.log(` ${mark} ${vault.name}: ${vault.path}\n     ✗ 路径不存在`);
      continue;
    }
    const missing = [
      ...(vault.hasAgentsMd ? [] : ["AGENTS.md"]),
      ...(vault.has_wiki ? [] : ["wiki/"]),
    ];
    console.log(
      ` ${mark} ${vault.name}: ${vault.path}\n     ✅ ${vault.wiki_pages} 页 wiki | 目录可用${missing.length ? ` | 建议补: ${missing.join(", ")}` : ""}`,
    );
    if (vault.desc) console.log(`     用途: ${vault.desc}`);
    if (vault.exclude.length) console.log(`     排除: ${vault.exclude.join(", ")}`);
    if (vault.missing_desc) console.log("     ⚠️  缺用途描述；用 describe 补充后 AI 路由会更准确");
  }
  if (data.problems.length) {
    console.log("\n## 待处理\n");
    for (const problem of data.problems) console.log(`  ⚠️  ${problem}`);
  }
  console.log(`\n${data.problems.length === 0 ? "✅ 配置正常" : `⚠️  有 ${data.problems.length} 处需要注意`}`);
  return EXIT_OK;
}

export function main(argv = process.argv.slice(2)) {
  if (argv.length === 0 || argv.includes("--help") || argv.includes("-h")) {
    console.log(usage());
    return argv.length ? EXIT_OK : EXIT_ERR;
  }
  const [command, ...values] = argv;
  const { positional, options } = parseOptions(values);
  switch (command) {
    case "which":
      return commandWhich(Boolean(options.json));
    case "list":
      return commandList(Boolean(options.json));
    case "add":
    case "init":
      return commandAdd(positional[0], options);
    case "describe":
      return commandDescribe(positional[0], positional.slice(1));
    case "exclude":
      return commandExclude(positional[0], positional.slice(1));
    case "use":
      return commandUse(positional[0]);
    case "remove":
      return commandRemove(positional[0]);
    case "doctor":
      return commandDoctor(Boolean(options.json));
    default:
      throw new Error(`未知命令: ${command}\n${usage()}`);
  }
}

if (isMainModule(import.meta.url)) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.error(`[错误] ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = EXIT_ERR;
  }
}
