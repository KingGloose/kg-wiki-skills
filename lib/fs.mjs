import {
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export function isFile(path) {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

export function isDirectory(path) {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

export function walkFiles(root, predicate = () => true) {
  if (!isDirectory(root)) return [];
  const files = [];
  const pending = [root];
  while (pending.length) {
    const directory = pending.pop();
    let entries = [];
    try {
      entries = readdirSync(directory, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const path = resolve(directory, entry.name);
      if (entry.isDirectory()) pending.push(path);
      else if (entry.isFile() && predicate(path, entry)) files.push(path);
    }
  }
  return files.sort();
}

export function readJson(path, fallback) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return fallback;
  }
}

export function writeJsonAtomic(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  renameSync(temporary, path);
}

export function relativePosix(from, to) {
  return relative(from, to).split(sep).join("/");
}

export function isPathInside(root, candidate) {
  const rel = relative(resolve(root), resolve(candidate));
  return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel));
}

export function pathExists(path) {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * 校验写入路径位于 root 内，并沿最近已存在祖先做 realpath 解析，防止 `..` 与软链逃逸。
 * 目录 root 必须存在。返回 resolve 后的目标路径（不做创建）。
 */
export function assertPathInside(root, candidate, label = "目标路径") {
  const rootResolved = resolve(root);
  const target = resolve(candidate);
  if (!isPathInside(rootResolved, target)) {
    throw new Error(`${label}越界：${target} 不在 ${rootResolved} 内`);
  }
  let rootReal;
  try {
    rootReal = realpathSync(rootResolved);
  } catch (error) {
    throw new Error(`无法解析目标库真实路径 ${rootResolved}：${error instanceof Error ? error.message : String(error)}`);
  }
  let probe = target;
  while (!pathExists(probe)) {
    const parent = dirname(probe);
    if (parent === probe) break;
    probe = parent;
  }
  let probeReal;
  try {
    probeReal = realpathSync(probe);
  } catch (error) {
    throw new Error(`无法解析${label}：${error instanceof Error ? error.message : String(error)}`);
  }
  const realTarget = resolve(probeReal, relative(probe, target));
  if (!isPathInside(rootReal, realTarget)) {
    throw new Error(`${label}越界（软链逃逸）：${target} 解析后不在 ${rootReal} 内`);
  }
  return target;
}

/**
 * 判断脚本是否作为主入口执行。
 * 不能直接比较 process.argv[1]：通过软链调用时 argv[1] 是软链路径，
 * 而 import.meta.url 已被 Node 解析为真实路径。
 */
export function isMainModule(metaUrl, argv1 = process.argv[1]) {
  if (!argv1) return false;
  try {
    return realpathSync(fileURLToPath(metaUrl)) === realpathSync(argv1);
  } catch {
    return false;
  }
}
