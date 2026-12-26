import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, parse, resolve } from "node:path";

export class VaultNotFoundError extends Error {
  constructor(message) {
    super(message);
    this.name = "VaultNotFoundError";
  }
}

export function configPath(env = process.env) {
  const dir = env.KG_AGENT_CONFIG_DIR?.trim() || join(homedir(), ".kg-agent-config");
  return join(expandHome(dir), "config.json");
}

export function expandHome(value) {
  if (value === "~") return homedir();
  if (value.startsWith("~/") || value.startsWith("~\\")) {
    return join(homedir(), value.slice(2));
  }
  return value;
}

export function absolutePath(value) {
  return resolve(expandHome(String(value)));
}

function isFile(file) {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

function isDirectory(file) {
  try {
    return statSync(file).isDirectory();
  } catch {
    return false;
  }
}

export function hasAgentsMd(value) {
  return isFile(join(absolutePath(value), "AGENTS.md"));
}

/**
 * 显式 --vault、KG_VAULT 与已注册路径的判定：只要目录存在即可用。
 * 各库目录结构可以不同，不强制 wiki/raw/archive 三件套。
 */
export function looksLikeVault(value) {
  return isDirectory(absolutePath(value));
}

/**
 * 向上查找（walkUp）与结构推荐使用的哨兵：
 * 目录含 AGENTS.md，或同时含 wiki/ 与 index.md。
 */
export function hasVaultSentinel(value) {
  const root = absolutePath(value);
  if (!isDirectory(root)) return false;
  return isFile(join(root, "AGENTS.md")) || (isDirectory(join(root, "wiki")) && isFile(join(root, "index.md")));
}

export function readConfig(file = configPath()) {
  if (!isFile(file)) return {};
  let value;
  try {
    value = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new VaultNotFoundError(`配置文件 ${file} 不是合法 JSON：${error.message}`);
    }
    throw new VaultNotFoundError(`无法读取配置文件 ${file}：${String(error)}`);
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new VaultNotFoundError(`配置文件 ${file} 的顶层必须是 JSON 对象。`);
  }
  return value;
}

function parseDefault(value) {
  if (value == null) return null;
  if (typeof value !== "string") {
    throw new VaultNotFoundError("配置中的 vault.default 必须是字符串或 null。");
  }
  return value;
}

function stringMap(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, item]) => typeof item === "string")
      .map(([key, item]) => [String(key), item]),
  );
}

export function loadVaultRegistry(file = configPath()) {
  const data = readConfig(file);
  const vnode = data.vault;
  if (vnode && typeof vnode === "object" && !Array.isArray(vnode)) {
    if (vnode.paths && typeof vnode.paths === "object" && !Array.isArray(vnode.paths)) {
      return { paths: stringMap(vnode.paths), defaultName: parseDefault(vnode.default) };
    }
  }
  if (data.vaults && typeof data.vaults === "object" && !Array.isArray(data.vaults)) {
    const paths = stringMap(data.vaults);
    if (Object.keys(paths).length > 0) {
      return { paths, defaultName: parseDefault(data.default) };
    }
  }
  if (typeof vnode === "string") {
    return { paths: { default: vnode }, defaultName: "default" };
  }
  return { paths: {}, defaultName: null };
}

export function loadVaultDescriptions(file = configPath()) {
  const data = readConfig(file);
  const vnode = data.vault;
  if (!vnode || typeof vnode !== "object" || Array.isArray(vnode)) return {};
  return Object.fromEntries(
    Object.entries(vnode.descriptions ?? {})
      .filter(([, value]) => typeof value === "string" && value.trim())
      .map(([key, value]) => [String(key), value.trim()]),
  );
}

/**
 * 每库可选扩展配置：vault.options.<name>.exclude 等。
 * 缺省（旧配置没有 options）返回空对象，不破坏旧格式。
 */
export function loadVaultOptions(file = configPath()) {
  const data = readConfig(file);
  const vnode = data.vault;
  if (!vnode || typeof vnode !== "object" || Array.isArray(vnode)) return {};
  const options = vnode.options;
  if (!options || typeof options !== "object" || Array.isArray(options)) return {};
  const result = {};
  for (const [name, raw] of Object.entries(options)) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const entry = { ...raw };
    if (Array.isArray(entry.exclude)) {
      entry.exclude = entry.exclude.filter((item) => typeof item === "string" && item.trim()).map((item) => item.trim());
    } else if (entry.exclude != null) {
      delete entry.exclude;
    }
    result[String(name)] = entry;
  }
  return result;
}

/**
 * 找到某个已注册知识库路径对应的 options（search 用来读取 exclude）。
 * 显式 --vault 但未注册的目录返回 {}。
 */
export function vaultOptionsFor(value, file = configPath()) {
  const target = absolutePath(value);
  const { paths } = loadVaultRegistry(file);
  const options = loadVaultOptions(file);
  for (const [name, path] of Object.entries(paths)) {
    if (absolutePath(path) === target) return options[name] ?? {};
  }
  return {};
}

export function saveVaultRegistry(paths, defaultName, descriptions, file = configPath(), options = undefined) {
  const cleanPaths = Object.fromEntries(
    Object.entries(paths).map(([key, value]) => [String(key), expandHome(String(value))]),
  );
  if (defaultName != null && !(defaultName in cleanPaths)) {
    throw new Error(`默认库 '${defaultName}' 不在 paths 中`);
  }

  const data = readConfig(file);
  const previousVault =
    data.vault && typeof data.vault === "object" && !Array.isArray(data.vault) ? data.vault : {};
  const previousDescriptions = previousVault.descriptions ?? {};
  const sourceDescriptions = descriptions ?? previousDescriptions ?? {};
  const cleanDescriptions = Object.fromEntries(
    Object.entries(sourceDescriptions)
      .filter(
        ([key, value]) =>
          key in cleanPaths && typeof value === "string" && value.trim().length > 0,
      )
      .map(([key, value]) => [String(key), value.trim()]),
  );

  const previousOptions = previousVault.options && typeof previousVault.options === "object" && !Array.isArray(previousVault.options)
    ? previousVault.options
    : {};
  const sourceOptions = options ?? previousOptions;
  const cleanOptions = {};
  for (const [key, raw] of Object.entries(sourceOptions ?? {})) {
    if (!(key in cleanPaths) || !raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const entry = { ...raw };
    if (Array.isArray(entry.exclude)) {
      const exclude = entry.exclude
        .filter((item) => typeof item === "string" && item.trim())
        .map((item) => item.trim());
      if (exclude.length) entry.exclude = exclude;
      else delete entry.exclude;
    } else {
      delete entry.exclude;
    }
    if (Object.keys(entry).length) cleanOptions[key] = entry;
  }

  data.version ??= 1;
  data.vault = {
    default: defaultName,
    paths: cleanPaths,
    descriptions: cleanDescriptions,
  };
  if (Object.keys(cleanOptions).length) data.vault.options = cleanOptions;
  delete data.vaults;
  delete data.default;

  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  try {
    chmodSync(dirname(file), 0o700);
  } catch {}
  const temp = join(dirname(file), `.${parse(file).base}.${process.pid}.tmp`);
  writeFileSync(temp, `${JSON.stringify(data, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  try {
    chmodSync(temp, 0o600);
  } catch {}
  renameSync(temp, file);
  return file;
}

function configuredVault(file = configPath(), { write = false } = {}) {
  const { paths, defaultName } = loadVaultRegistry(file);
  if (Object.keys(paths).length === 0) return undefined;
  const descriptions = loadVaultDescriptions(file);

  if (write) {
    // 写入只认显式给定或已注册的有效库；单个有效库直用，多库必须由调用方显式传 --vault。
    const entries = Object.entries(paths).map(([name, value]) => [name, absolutePath(value)]);
    const valid = entries.filter(([, value]) => looksLikeVault(value));
    if (valid.length === 1) return valid[0][1];
    if (valid.length > 1) {
      const lines = valid.map(
        ([name, value]) => `  · ${name}: ${value}${descriptions[name] ? ` — ${descriptions[name]}` : ""}`,
      );
      throw new VaultNotFoundError(
        `配置里有多个可用知识库，写入前必须明确目标：\n${lines.join("\n")}` +
          "\n\n【给 AI 的指示】运行 vault.mjs list --json，按 path + desc 选择本次的库，" +
          "然后给写入命令显式加 --vault <路径>。不要静默使用默认库，也不要仅因为有多个库就询问用户。",
      );
    }
    const known = entries
      .map(([name, value]) => `  · ${name}: ${value}`)
      .join("\n");
    throw new VaultNotFoundError(
      `配置里的知识库路径都不可用，不能写入：\n${known}\n` +
        "\n【给 AI 的指示】不要猜测路径，也不要根据当前目录或祖先目录的 AGENTS.md 回退写入。" +
        "请询问用户有效路径后显式传 --vault <路径>。",
    );
  }

  if (defaultName) {
    if (!(defaultName in paths)) {
      throw new VaultNotFoundError(`配置的默认库 '${defaultName}' 不存在。`);
    }
    const selected = absolutePath(paths[defaultName]);
    if (looksLikeVault(selected)) return selected;
    throw new VaultNotFoundError(`配置里的库 '${defaultName}' 指向 ${selected}，但该目录不存在。`);
  }

  const valid = Object.entries(paths)
    .map(([name, value]) => [name, absolutePath(value)])
    .filter(([, value]) => looksLikeVault(value));
  if (valid.length === 1) return valid[0][1];
  if (valid.length > 1) {
    const lines = valid.map(
      ([name, value]) => `  · ${name}: ${value}${descriptions[name] ? ` — ${descriptions[name]}` : ""}`,
    );
    throw new VaultNotFoundError(
      `配置里有多个知识库但未指定默认：\n${lines.join("\n")}` +
        "\n\n【给 AI 的指示】运行 vault.mjs list --json，按 desc 判断本次内容最适合的库，" +
        "然后给原命令显式加 --vault <路径>。不要仅因为有多个库就询问用户。",
    );
  }
  throw new VaultNotFoundError("配置里的知识库路径都已失效，请询问用户新的路径。");
}

// TODO-NEW: 本仓库根目录自身含 AGENTS.md，按 Spec 的 walkUp 哨兵（AGENTS.md 或 wiki/ + index.md），
// 在仓库 cwd 或从 skill hint 向上查找时可能把代码仓库误判为知识库；暂按 Spec 保留，
// 待确认是否应排除仓库根目录，或改为只从 cwd 查找而不从 skill hint 向上查找。
export function walkUp(start, limit = 8) {
  let current = absolutePath(start);
  for (let index = 0; index < limit; index += 1) {
    if (hasVaultSentinel(current)) return current;
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return undefined;
}

export function findVault({ hint, explicit, cwd = process.cwd(), env = process.env, mode = "read", forWrite = false } = {}) {
  const write = mode === "write" || forWrite === true;
  if (explicit) {
    const selected = absolutePath(explicit);
    if (looksLikeVault(selected)) return selected;
    throw new VaultNotFoundError(`--vault 指向 ${selected}，但该目录不存在。`);
  }

  if (env.KG_VAULT?.trim()) {
    const selected = absolutePath(env.KG_VAULT.trim());
    if (looksLikeVault(selected)) return selected;
    throw new VaultNotFoundError(`环境变量 KG_VAULT 指向 ${selected}，但该目录不存在。`);
  }

  const selected = configuredVault(configPath(env), { write });
  if (selected) return selected;
  if (!write) {
    const fromCwd = walkUp(cwd);
    if (fromCwd) return fromCwd;
    if (hint) {
      const fromHint = walkUp(dirname(absolutePath(hint)));
      if (fromHint) return fromHint;
    }
  }

  const { paths } = loadVaultRegistry(configPath(env));
  const known = Object.keys(paths).length
    ? `\n配置里已有这些库（但当前都不可用，可能路径已变）：\n${Object.entries(paths)
        .map(([name, value]) => `  · ${name}: ${value}`)
        .join("\n")}`
    : "";
  if (write) {
    throw new VaultNotFoundError(
      `找不到可写入的知识库 —— 写入只接受显式 --vault / KG_VAULT 或已注册的有效库。\n${known}\n` +
        "\n【给 AI 的指示】不要猜测路径，也不要因为当前目录或祖先目录有 AGENTS.md 就写入，" +
        "更不要回退到别的库。请先运行 vault.mjs list --json；只有配置为空或路径全失效时才问用户路径。\n" +
        "拿到有效路径后显式传 --vault <路径>；预览用 --stdout，落位明确且经用户确认后再写。",
    );
  }
  throw new VaultNotFoundError(
    `找不到知识库 —— 不知道该把内容写到哪里。\n${known}\n` +
      "\n【给 AI 的指示】不要猜测路径，直接问用户：「你的知识库在哪个目录？」\n" +
      "拿到路径后用下面任一方式继续：\n" +
      "  1. 本次临时：   加 --vault /path/to/vault 参数\n" +
      "  2. 长期注册：   node scripts/vault.mjs add /path/to/vault\n" +
      "  3. 环境变量：   export KG_VAULT=/path/to/vault\n" +
      "\n没有现成的库？用 kg-wiki 的 scripts/init.mjs 建库，再用 scripts/vault.mjs 注册路径。",
  );
}

export function countWikiPages(root) {
  const base = join(root, "wiki");
  if (!isDirectory(base)) return 0;
  let count = 0;
  const pending = [base];
  while (pending.length) {
    const current = pending.pop();
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (entry.isDirectory()) pending.push(join(current, entry.name));
      else if (entry.isFile() && entry.name.endsWith(".md")) count += 1;
    }
  }
  return count;
}
