#!/usr/bin/env node
import { accessSync, constants, readFileSync, realpathSync, readdirSync } from "node:fs";
import { cpus, homedir, machine, platform, totalmem } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { isDirectory, isFile, isMainModule } from "../lib/fs.mjs";
import { VaultNotFoundError, configPath, findVault, loadVaultRegistry } from "../lib/vault.mjs";

const REPOSITORY = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MINIMUM_NODE = [22, 13, 0];
const SKILLS = ["kg-wiki", "kg-ingest"];

export function nodeVersionSupported(value) {
  const numbers = String(value).replace(/^v/, "").split(".").map(Number);
  if (numbers.some((number) => !Number.isFinite(number))) return false;
  for (let index = 0; index < MINIMUM_NODE.length; index += 1) {
    if (numbers[index] > MINIMUM_NODE[index]) return true;
    if (numbers[index] < MINIMUM_NODE[index]) return false;
  }
  return true;
}

function systemName(value = platform()) {
  return { darwin: "Darwin", linux: "Linux", win32: "Windows" }[value] || value;
}

export function probePlatform({ platformName = platform(), architecture = machine(), memory = totalmem(), cpuCount = cpus().length } = {}) {
  const system = systemName(platformName);
  let isWsl = false;
  if (system === "Linux") {
    try { isWsl = readFileSync("/proc/version", "utf8").toLocaleLowerCase().includes("microsoft"); } catch {}
  }
  const label = system === "Darwin" ? `macOS ${["arm64", "aarch64"].includes(architecture) ? "Apple Silicon" : "Intel"}` : isWsl ? "Windows WSL2" : system === "Windows" ? "Windows（原生）" : system === "Linux" ? "Linux" : `${system}（未适配）`;
  return {
    system, machine: architecture, label, is_wsl: isWsl,
    pkg_manager: system === "Darwin" ? "brew" : system === "Windows" ? "winget" : system === "Linux" ? "apt" : null,
    supported: ["Darwin", "Linux", "Windows"].includes(system),
    ram_gb: Math.round(memory / 1024 ** 3), cpu_count: cpuCount,
  };
}

function executable(name, env = process.env) {
  if (name === "node" && isFile(process.execPath)) return process.execPath;
  const extensions = platform() === "win32" ? (env.PATHEXT || ".EXE;.CMD;.BAT").split(";") : [""];
  for (const directory of String(env.PATH || "").split(delimiter).filter(Boolean)) {
    for (const extension of extensions) {
      const path = join(directory, `${name}${extension}`);
      try { accessSync(path, constants.X_OK); return path; } catch {}
    }
  }
  return null;
}

function run(path, args, timeout = 10_000) {
  const result = spawnSync(path, args, { encoding: "utf8", timeout });
  return { ok: result.status === 0, stdout: result.stdout?.trim() || "", stderr: result.stderr?.trim() || "" };
}

export function probeTools(env = process.env) {
  const definitions = {
    node: "Node 运行时（必需，>=22.13）",
    git: "版本管理（建议）",
    gh: "GitHub 摄入（按需，需 gh auth login）",
    "yt-dlp": "YouTube L0 字幕下载（按需）",
    python3: "可选 Python 文档/公众号/小宇宙后端（按需）",
  };
  return Object.fromEntries(Object.entries(definitions).map(([name, why]) => {
    const path = executable(name, env);
    const entry = { found: Boolean(path), path, why };
    if (path && ["node", "git", "gh", "python3"].includes(name)) {
      const output = run(path, name === "python3" ? ["--version"] : ["--version"]);
      const versionText = output.stdout || output.stderr;
      if (output.ok && versionText) entry.version = versionText.split("\n")[0].slice(0, 80);
    }
    if (path && name === "yt-dlp") {
      const output = run(path, ["--version"]);
      if (output.ok) entry.version = output.stdout.split("\n")[0].slice(0, 80);
    }
    return [name, entry];
  }));
}

export function probePythonBackends(platformInfo) {
  const venv = join(REPOSITORY, ".venv");
  const python = join(venv, platformInfo.system === "Windows" ? "Scripts/python.exe" : "bin/python");
  const info = { path: venv, exists: isDirectory(venv), python_ok: isFile(python) };
  if (!info.python_ok) return info;
  const version = run(python, ["--version"]);
  info.python_version = version.stdout || version.stderr;
  const capabilities = {
    "文档解析（PDF/Office）": ["docling", "markitdown"],
    "公众号（HTML→Markdown）": ["curl_cffi", "bs4", "lxml", "markdownify"],
    "小宇宙（公开 shownotes）": ["curl_cffi", "bs4", "lxml"],
    "底层库 media_to_text": ["media_to_text"],
  };
  const modules = [...new Set(Object.values(capabilities).flat())];
  const source = `import importlib.util,json;print(json.dumps({m:importlib.util.find_spec(m) is not None for m in ${JSON.stringify(modules)}}))`;
  const probe = run(python, ["-c", source], 60_000);
  let found = {};
  try { if (probe.ok) found = JSON.parse(probe.stdout); } catch {}
  info.capabilities = Object.fromEntries(Object.entries(capabilities).map(([name, items]) => [
    name, { ready: items.every((item) => found[item]), missing: items.filter((item) => !found[item]) },
  ]));
  return info;
}

export function probeVault(env = process.env) {
  const file = configPath(env);
  const info = { env_KG_VAULT: env.KG_VAULT, config_path: file, config_exists: isFile(file) };
  try {
    const registry = loadVaultRegistry(file);
    info.registered = Object.keys(registry.paths);
    info.default = registry.defaultName;
  } catch (error) {
    info.config_error = error instanceof Error ? error.message : String(error);
  }
  try { info.resolved = findVault({ hint: REPOSITORY, env }); }
  catch (error) {
    if (!(error instanceof VaultNotFoundError)) throw error;
    info.resolve_error = error.message;
  }
  return info;
}

export function probeRegistration(
  bases = [
    resolve(REPOSITORY, "..", ".agents", "skills"),
    join(homedir(), ".agents", "skills"),
    join(homedir(), ".claude", "skills"),
  ],
  repository = REPOSITORY,
) {
  const result = {};
  for (const base of bases) {
    const entry = { dir_exists: isDirectory(base), skills: {}, repo_linked: false };
    if (entry.dir_exists) {
      for (const child of readdirSync(base, { withFileTypes: true })) {
        if (!child.isSymbolicLink()) continue;
        let target;
        try { target = realpathSync(join(base, child.name)); } catch { continue; }
        if (target === realpathSync(repository)) {
          entry.repo_linked = true;
          entry.link_name = child.name;
        }
        for (const skill of SKILLS) {
          try {
            if (target === realpathSync(join(repository, skill))) entry.skills[skill] = child.name;
          } catch {}
        }
      }
    }
    result[base] = entry;
  }
  return result;
}

export function buildDoctorData({ platformInfo = probePlatform(), tools = probeTools(), python = null, vault = null, registration = null } = {}) {
  const data = {
    repo: REPOSITORY,
    platform: platformInfo,
    tools,
    python_backends: python || probePythonBackends(platformInfo),
    vault: vault || probeVault(),
    registration: registration || probeRegistration(),
    blockers: [],
    notes: [],
  };
  if (!platformInfo.supported) data.blockers.push(`${platformInfo.system} 未适配（支持 macOS / Linux / WSL2 / Windows）`);
  if (!tools.node?.found) data.blockers.push("Node.js 未安装（必需，要求 >=22.13）");
  else if (!nodeVersionSupported(tools.node.version)) data.blockers.push(`Node.js 版本过低：${tools.node.version}（要求 >=22.13）`);
  if (!tools.git?.found) data.notes.push("git 未安装：版本管理与知识库历史建议安装。");
  if (!tools.gh?.found) data.notes.push("gh 未安装：只有 GitHub 摄入需要（brew install gh 后 gh auth login）。");
  if (!tools["yt-dlp"]?.found) data.notes.push("yt-dlp 未安装：只有 YouTube 字幕下载需要。");
  if (!tools.python3?.found) data.notes.push("python3 未安装：Node 核心不受影响；文档/公众号/小宇宙可选后端需要 Python 3.12+。");
  const linkedSkills = Object.values(data.registration).flatMap((entry) => Object.keys(entry.skills));
  if (!linkedSkills.includes("kg-wiki") && !linkedSkills.includes("kg-ingest")) {
    data.notes.push("未在项目或用户级 skills 目录发现 kg-wiki / kg-ingest 软链。");
  }
  if (!data.vault.resolved && !(data.vault.registered?.length > 1)) {
    data.notes.push("知识库未配置；已有目录用 kg-wiki/scripts/vault.mjs add 注册，或先用 kg-wiki/scripts/init.mjs 建库。");
  }
  return data;
}

export function humanReport(data) {
  const lines = [
    "# 环境体检",
    `平台: ${data.platform.label} (${data.platform.machine}) · ${data.platform.ram_gb}GB · ${data.platform.cpu_count} 核`,
    "\n## Node 核心与外部工具",
  ];
  for (const name of ["node", "git", "gh", "yt-dlp", "python3"]) {
    const tool = data.tools[name];
    lines.push(`  ${tool?.found ? "✅" : "○"} ${name.padEnd(8)} ${tool?.version || tool?.why || "缺失"}`);
  }
  lines.push("\n## Python 可选后端");
  const python = data.python_backends;
  lines.push(`  ${python.python_ok ? `✅ ${python.python_version}` : "○ 未创建 .venv（纯 Node 能力可正常用）"}`);
  for (const [name, state] of Object.entries(python.capabilities || {})) {
    lines.push(`  ${state.ready ? "✅" : "○"} ${name}${state.ready ? "" : `（缺 ${state.missing.join(", ")}）`}`);
  }
  lines.push("\n## 知识库定位");
  if (data.vault.resolved) lines.push(`  ✅ ${data.vault.resolved}`);
  else if (data.vault.registered?.length) lines.push(`  ○ 已注册 ${data.vault.registered.join(", ")}；多库由 AI 按 desc 路由`);
  else lines.push("  ❌ 未配置");
  lines.push("\n## Skill 注册");
  const links = Object.entries(data.registration).filter(([, entry]) => Object.keys(entry.skills).length || entry.repo_linked);
  if (links.length) {
    for (const [base, entry] of links) {
      if (entry.repo_linked) lines.push(`  ✅ ${join(base, entry.link_name)} → 本仓库`);
      for (const [skill, name] of Object.entries(entry.skills)) lines.push(`  ✅ ${join(base, name)} → ${skill}`);
    }
  } else {
    lines.push("  ○ 未在项目或用户级 skill 目录注册 kg-wiki / kg-ingest 软链");
  }
  if (data.blockers.length) lines.push("\n## 阻塞项", ...data.blockers.map((item) => `  ❌ ${item}`));
  if (data.notes.length) lines.push("\n## 提示", ...data.notes.map((item) => `  · ${item}`));
  lines.push("\n---\nNode 核心开箱即用；只有本地文档/公众号/小宇宙的可选 Python 后端需要虚拟环境。");
  return lines.join("\n");
}

export function main(argv = process.argv.slice(2)) {
  const { values } = parseArgs({ args: argv, options: { json: { type: "boolean" }, help: { type: "boolean", short: "h" } } });
  if (values.help) { console.log("doctor.mjs [--json]"); return 0; }
  const data = buildDoctorData();
  console.log(values.json ? JSON.stringify(data, null, 2) : humanReport(data));
  return data.blockers.length ? 1 : 0;
}

if (isMainModule(import.meta.url)) {
  try { process.exitCode = main(); } catch (error) { console.error(`[错误] ${error instanceof Error ? error.message : String(error)}`); process.exitCode = 1; }
}
