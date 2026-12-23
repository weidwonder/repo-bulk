import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runGit } from './git.mjs';
import {
  askYesNo,
  findWorkspaceRoot,
  isPathSameOrInside,
  loadRegistry,
  normalizeFsPathForCompare,
  readSymlinkTarget,
  stripWinLongPathPrefix,
} from './store.mjs';
import { parseYaml, stringifyYaml } from './yaml.mjs';

export const BULK_VERSION = '1.0.0';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_SOURCE_ROOT = path.resolve(__dirname, '..', '..');

export function resolveUserHome(overrideUserHome) {
  if (overrideUserHome) return path.resolve(overrideUserHome);
  if (process.env.HOME) return path.resolve(process.env.HOME);
  if (process.env.USERPROFILE) return path.resolve(process.env.USERPROFILE);
  return os.homedir();
}

export function resolveBulkHome(overrideHome, overrideUserHome) {
  if (overrideHome) return path.resolve(overrideHome);
  if (process.env.BULK_HOME) return path.resolve(process.env.BULK_HOME);
  return path.join(resolveUserHome(overrideUserHome), '.bulk');
}

export function workspacesRegistryPath(bulkHome) {
  return path.join(bulkHome, 'workspaces.yaml');
}

export function installManifestPath(bulkHome) {
  return path.join(bulkHome, 'install-manifest.yaml');
}

export function validateWorkspaceName(rawName) {
  if (!rawName || typeof rawName !== 'string') {
    return { ok: false, error: '全局项目集名称不能为空' };
  }
  const name = rawName.trim();
  if (!name) return { ok: false, error: '全局项目集名称不能为空' };
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(name)) {
    return {
      ok: false,
      error: `全局项目集名称不合法（仅允许字母/数字开头，后接字母、数字、.、_、-，长度 1～64）：${name}`,
    };
  }
  return { ok: true, name };
}

export function loadGlobalWorkspaces(bulkHome = resolveBulkHome()) {
  const p = workspacesRegistryPath(bulkHome);
  if (!fs.existsSync(p)) {
    return { version: 1, workspaces: [] };
  }
  const parsed = parseYaml(fs.readFileSync(p, 'utf8')) || {};
  const list = Array.isArray(parsed.workspaces) ? parsed.workspaces : [];
  return {
    version: 1,
    workspaces: list
      .filter((w) => w && w.name && w.path)
      .map((w) => ({
        name: String(w.name),
        path: path.resolve(String(w.path)),
        created_at: String(w.created_at || ''),
      })),
  };
}

export function saveGlobalWorkspaces(bulkHome, data) {
  fs.mkdirSync(bulkHome, { recursive: true });
  const p = workspacesRegistryPath(bulkHome);
  const payload = {
    version: 1,
    workspaces: (data.workspaces || []).map((w) => ({
      name: String(w.name),
      path: path.resolve(String(w.path)),
      created_at: String(w.created_at || new Date().toISOString()),
    })),
  };
  fs.writeFileSync(p, `${stringifyYaml(payload)}\n`, 'utf8');
}

export function loadInstallManifest(bulkHome = resolveBulkHome()) {
  const p = installManifestPath(bulkHome);
  if (!fs.existsSync(p)) return null;
  const parsed = parseYaml(fs.readFileSync(p, 'utf8')) || {};
  return {
    version: parsed.version || 1,
    bulk_version: String(parsed.bulk_version || BULK_VERSION),
    installed_at: String(parsed.installed_at || ''),
    bulk_home: String(parsed.bulk_home || bulkHome),
    skill_links: Array.isArray(parsed.skill_links) ? parsed.skill_links : [],
    bin_links: Array.isArray(parsed.bin_links) ? parsed.bin_links : [],
  };
}

export function saveInstallManifest(bulkHome, manifest) {
  fs.mkdirSync(bulkHome, { recursive: true });
  const p = installManifestPath(bulkHome);
  fs.writeFileSync(p, `${stringifyYaml(manifest)}\n`, 'utf8');
}

/**
 * 解析项目集工作区路径：
 * - 显式传入 argOrNull 时，优先匹配全局注册表 ~/.bulk/workspaces.yaml 中的名称，再按文件系统路径解析；
 * - 未传时从 cwd 向上查找 .bulk/config.yaml。
 */
export function resolveWorkspaceArg(argOrNull, cwd = process.cwd(), opts = {}) {
  const bulkHome = resolveBulkHome(opts.bulkHome, opts.userHome);

  if (argOrNull !== null && argOrNull !== undefined && String(argOrNull).trim() !== '') {
    const raw = String(argOrNull).trim();
    const reg = loadGlobalWorkspaces(bulkHome);
    const byName = reg.workspaces.find((w) => w.name === raw);
    if (byName) {
      const cfg = path.join(byName.path, '.bulk', 'config.yaml');
      if (!fs.existsSync(byName.path) || !fs.existsSync(cfg)) {
        return {
          ok: false,
          root: null,
          error: `全局项目集 "${byName.name}" 登记路径已缺失或无效：${byName.path}。若目录已删除，请运行 bulk unregister ${byName.name} 清理登记。`,
        };
      }
      return { ok: true, root: byName.path, source: 'registry', name: byName.name };
    }

    const asPath = path.resolve(cwd, raw);
    if (fs.existsSync(path.join(asPath, '.bulk', 'config.yaml'))) {
      return { ok: true, root: asPath, source: 'path', name: null };
    }

    return {
      ok: false,
      root: null,
      error: `无法定位项目集 "${raw}"：既不是全局已注册名称（可用 bulk list 查看），也不是有效的 repo_bulk 工作区路径（缺少 .bulk/config.yaml）。`,
    };
  }

  const found = findWorkspaceRoot(cwd);
  if (found) {
    return { ok: true, root: found, source: 'cwd', name: null };
  }
  return {
    ok: false,
    root: null,
    error: '未定位到 repo_bulk 工作区（当前目录及祖先目录缺少 .bulk/config.yaml；可使用 -w <全局名|路径> 指定，或运行 bulk list 查看已注册项目集）。',
  };
}

function renderNewWorkspaceAgentsMd(wsName) {
  return `# AGENTS.md — ${wsName}

> **本项目是多仓库项目集（\`repo_bulk\` 工作区：\`${wsName}\`）**：涉及子项目导航、纳管、同步、跨仓校验或多仓协作时，动手前请先加载 \`repo-bulk\` 技能，按技能指引与全局 \`bulk\` CLI 操作，不要手工修改 \`.bulk/\` 下的派生文件（\`summary.yaml\`、\`STATUS.md\`、\`.local/state.yaml\`）。
>
> - **架构真相源**：[docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)（顶层分层、仓库组规划与预期项目间依赖表）
> - **需求与待办**：[docs/REQUIREMENTS.md](./docs/REQUIREMENTS.md)、[docs/TODO.md](./docs/TODO.md)

---

## 项目全局记忆

> 本区域用于沉淀 \`${wsName}\` 的跨仓库全局上下文、业务背景、关键决策与团队/环境约定，供人类与 Agent 持续维护。

### 业务定位与核心目标

<!-- 待补充：本项目集解决什么业务问题、包含哪些核心子系统 -->

### 跨仓约定与关键决策

<!-- 待补充：全局技术规范、接口/版本约定、已拍板的跨仓架构取舍 -->

### 环境、权限与协作备忘

<!-- 待补充：共享环境说明、仓库访问权限边界、常用工作流提示 -->
`;
}

/**
 * 创建全新的 repo_bulk 项目集目录（零 .bulk/scripts/ 脚本副本）并在全局注册表中唯一登记。
 */
export async function createWorkspaceProject(targetArg, opts = {}) {
  const cwd = opts.cwd || process.cwd();
  const bulkHome = resolveBulkHome(opts.bulkHome, opts.userHome);

  if (!targetArg || !String(targetArg).trim()) {
    return { ok: false, error: '请指定要创建的项目集目录（例如：bulk create ./my-platform）' };
  }

  const targetDir = path.resolve(cwd, String(targetArg).trim());
  const rawName = opts.name !== undefined ? String(opts.name).trim() : path.basename(targetDir);
  const nameCheck = validateWorkspaceName(rawName);
  if (!nameCheck.ok) {
    return { ok: false, error: nameCheck.error };
  }
  const wsName = nameCheck.name;

  // 写入前校验全局名称与路径唯一性（冲突直接硬失败，零落盘）
  const globalReg = loadGlobalWorkspaces(bulkHome);
  const dupName = globalReg.workspaces.find((w) => w.name === wsName);
  if (dupName) {
    return {
      ok: false,
      error: `全局项目集名称 "${wsName}" 已存在（路径：${dupName.path}），拒绝重复创建；请更换目录名、通过 --name 指定唯一名称，或先执行 bulk unregister ${wsName}。`,
    };
  }
  const dupPath = globalReg.workspaces.find(
    (w) => normalizeFsPathForCompare(w.path) === normalizeFsPathForCompare(targetDir),
  );
  if (dupPath) {
    return {
      ok: false,
      error: `路径 ${targetDir} 已注册为全局项目集 "${dupPath.name}"，拒绝重复创建。`,
    };
  }

  if (fs.existsSync(targetDir)) {
    const st = fs.lstatSync(targetDir);
    if (!st.isDirectory()) {
      return { ok: false, error: `目标路径已存在且不是目录：${targetDir}` };
    }
    if (fs.existsSync(path.join(targetDir, '.bulk', 'config.yaml'))) {
      return { ok: false, error: `目标目录已是 repo_bulk 项目集（已存在 .bulk/config.yaml）：${targetDir}` };
    }
    if (fs.readdirSync(targetDir).length > 0) {
      return { ok: false, error: `目标目录非空，拒绝覆盖已有文件：${targetDir}` };
    }
  }

  const today = new Date().toISOString().slice(0, 10);
  const nowIso = new Date().toISOString();

  fs.mkdirSync(path.join(targetDir, '.bulk', 'repos'), { recursive: true });
  fs.mkdirSync(path.join(targetDir, '.bulk', 'hooks'), { recursive: true });
  fs.mkdirSync(path.join(targetDir, 'docs'), { recursive: true });

  fs.writeFileSync(
    path.join(targetDir, '.gitignore'),
    `# 顶层默认全部忽略（所有逻辑仓库组及子项目目录都在此处，不与元仓库 Git 冲突）
/*

# 仅显式跟踪根目录以下元仓库受控项（与顶层保留名严格对齐）
!.gitignore
!AGENTS.md
!README.md
!GEMINI.md
!CHANGELOG.md
!docs/
!engineering-context/
!.bulk/

# 忽略本机隔离状态、临时文件、worktree 与系统元数据
.bulk/.local/
.tmp/
.worktrees/
.DS_Store
`,
    'utf8',
  );

  fs.writeFileSync(path.join(targetDir, 'AGENTS.md'), renderNewWorkspaceAgentsMd(wsName), 'utf8');

  fs.writeFileSync(
    path.join(targetDir, 'docs', 'ARCHITECTURE.md'),
    `---
lifecycle: active
last_confirmed: '${today}'
authority_refs:
  - '${wsName} 大系统架构真相源与预期项目间依赖表'
---

# 大系统架构设计（ARCHITECTURE）

> 本文档坚持**设计优先**：用于陈述 ${wsName} 的顶层分层、嵌套仓库组规划与预期项目间依赖关系。
> \`bulk validate\` 会解析本文档中的「预期项目间依赖表」，并与各子项目实际依赖进行交叉比对以检测架构漂移。
> 可通过 \`bulk export-deps-draft\` 从当前实际依赖导出表格草稿供审校贴入。

## 顶层架构与模块分层

【待补充：在此描述大系统整体分层与核心边界，可内嵌 Mermaid 图】

## 嵌套仓库组规划

| 组路径 | 职责边界 | 说明 |
|---|---|---|
| \`/\`（根层） | 未分组的顶层独立实体或级联引入的初始落点 | 后续可通过 \`bulk group move\` 归入具体嵌套组 |

## 预期项目间依赖表

> 表头固定为 \`| 下游实体 | 上游实体 | 允许版本范围 | 依赖说明 |\`（按实体 ID 引用；留空或仅含示例行时默认视为零预期作用域内依赖）。

| 下游实体 | 上游实体 | 允许版本范围 | 依赖说明 |
|---|---|---|---|
| — | — | — | — |
`,
    'utf8',
  );

  fs.writeFileSync(
    path.join(targetDir, 'docs', 'REQUIREMENTS.md'),
    `---
lifecycle: active
last_confirmed: '${today}'
authority_refs:
  - '${wsName} 产品需求真相源'
documentRole: 'primary-prd'
sourceOfTruth: true
---

# ${wsName} — 产品需求真相源

> 本文只描述已实现的功能现状；尚未实现事项登记于 [docs/TODO.md](./TODO.md)。

## 这是什么

【待补充：一句话说明 ${wsName} 项目集的业务目标与覆盖范围】
`,
    'utf8',
  );

  fs.writeFileSync(
    path.join(targetDir, 'docs', 'TODO.md'),
    `---
lifecycle: active
last_confirmed: '${today}'
authority_refs:
  - '${wsName} 待办、已知风险与技术欠账唯一出口'
---

# TODO

> 尚未实现或待后续演进的事项集中登记在此，每条按 \`YYYY-MM-DD ｜ 模块 ｜ 说明\` 登记。

## 想做的功能

（空）

## 待澄清的问题

（空）

## 已知风险

（空）

## 技术欠账

（空）
`,
    'utf8',
  );

  fs.writeFileSync(
    path.join(targetDir, 'docs', 'index.md'),
    `# 文档索引（现行口径）

> **本索引只列 \`lifecycle: active\` 的文档。** 已归并 / 被取代 / 已废弃的文档见 [归档索引](./index-archive.md)。

## 真相源与待办

- **[需求真相源](./REQUIREMENTS.md)** — ${wsName} 当前已实现的功能现状。
- **[架构真相源](./ARCHITECTURE.md)** — 设计优先的大系统架构文档与「预期项目间依赖表」。
- **[TODO](./TODO.md)** — 尚未实现的功能与待演进事项唯一出口。
`,
    'utf8',
  );

  fs.writeFileSync(
    path.join(targetDir, 'docs', 'index-archive.md'),
    `# 归档索引

（暂无归档文档）
`,
    'utf8',
  );

  fs.writeFileSync(
    path.join(targetDir, 'CHANGELOG.md'),
    `# Changelog

所有对 \`${wsName}\` 的显著改动记录于本文件；顶部 \`## 未发布\` 固定保留五类小节。

## 未发布

### 不兼容

### 新增

### 变更

### 修复

### 内部
`,
    'utf8',
  );

  fs.writeFileSync(
    path.join(targetDir, '.bulk', 'config.yaml'),
    `# repo_bulk 工作区配置（v2 · 纯配置元数据，YAML 格式）
version: 2
workspace_name: ${wsName}
architecture_doc: docs/ARCHITECTURE.md

# 自动级联引入白名单（组织/域名/本地前缀列表；为空时 fail-closed 拒绝自动级联）
cascade_allowlist: []

# 显式受保护分支清单（全局生效，匹配时 push 自动跳过）
protected_branches: []

sync:
  concurrency: 6
  timeout_seconds: 30
`,
    'utf8',
  );

  fs.writeFileSync(path.join(targetDir, '.bulk', 'registry.yaml'), 'version: 2\nrepos: []\n', 'utf8');
  fs.writeFileSync(
    path.join(targetDir, '.bulk', 'summary.yaml'),
    `# AUTO-GENERATED BY repo_bulk — 禁止手工修改（共享脱敏摘要，不含源码与调用点）
version: 2
refreshed_at: null
refresh_source: local
entities: {}
`,
    'utf8',
  );
  fs.writeFileSync(
    path.join(targetDir, '.bulk', 'STATUS.md'),
    `# repo_bulk 状态总览（STATUS）

> AUTO-GENERATED BY repo_bulk — 禁止手工修改。共享脱敏摘要，不含任何子项目源码或内部调用点。

- 上次刷新时间：\`${nowIso}\`（来源：\`local\`）
- 已登记实体总数：0（活跃：0，归档：0，轻量：0）

## 实体摘要表

| 实体 ID | 所属组 | 分支 | 当前版本 | 扇入/扇出 | 模式 | 漂移/状态 | 一句话定位 |
|---|---|---|---|---|---|---|---|
| — | — | — | — | — | — | — | 尚未登记子项目 |
`,
    'utf8',
  );
  fs.writeFileSync(path.join(targetDir, '.bulk', 'repos', '.gitkeep'), '', 'utf8');

  const hookFile = path.join(targetDir, '.bulk', 'hooks', 'post-merge');
  fs.writeFileSync(
    hookFile,
    `#!/bin/sh
# repo_bulk post-merge hook: git pull 后自动刷新空壳目录、.bulk 软链与脱敏摘要
BULK_BIN="\${BULK_HOME:-$HOME/.bulk}/bin/bulk"
if command -v bulk >/dev/null 2>&1; then
  bulk refresh --quiet || true
elif [ -x "$BULK_BIN" ]; then
  "$BULK_BIN" refresh --quiet || true
fi
`,
    { encoding: 'utf8', mode: 0o755 },
  );
  try {
    fs.chmodSync(hookFile, 0o755);
  } catch {
    // Windows 忽略 chmod
  }

  let gitInitialized = false;
  if (opts.initGit !== false && !fs.existsSync(path.join(targetDir, '.git'))) {
    const initRes = await runGit(['init', '-b', 'main'], { cwd: targetDir });
    if (initRes.ok) {
      gitInitialized = true;
    } else {
      const fallback = await runGit(['init'], { cwd: targetDir });
      gitInitialized = fallback.ok;
    }
  }

  globalReg.workspaces.push({
    name: wsName,
    path: targetDir,
    created_at: nowIso,
  });
  saveGlobalWorkspaces(bulkHome, globalReg);

  return {
    ok: true,
    name: wsName,
    path: targetDir,
    gitInitialized,
    bulkHome,
  };
}

export function listGlobalWorkspaces(opts = {}) {
  const bulkHome = resolveBulkHome(opts.bulkHome, opts.userHome);
  const reg = loadGlobalWorkspaces(bulkHome);
  const items = reg.workspaces.map((w) => {
    const cfgExists = fs.existsSync(w.path) && fs.existsSync(path.join(w.path, '.bulk', 'config.yaml'));
    let entityCount = 0;
    let activeCount = 0;
    if (cfgExists) {
      try {
        const wsReg = loadRegistry(w.path);
        entityCount = wsReg.repos.length;
        activeCount = wsReg.repos.filter((r) => !r.archived).length;
      } catch {
        // 忽略读取异常
      }
    }
    return {
      name: w.name,
      path: w.path,
      created_at: w.created_at,
      exists: cfgExists,
      entityCount,
      activeCount,
    };
  });
  return { ok: true, bulkHome, workspaces: items };
}

export function unregisterGlobalWorkspace(name, opts = {}) {
  const bulkHome = resolveBulkHome(opts.bulkHome, opts.userHome);
  if (!name || !String(name).trim()) {
    return { ok: false, error: '请指定要注销的全局项目集名称（例如：bulk unregister my-platform）' };
  }
  const target = String(name).trim();
  const reg = loadGlobalWorkspaces(bulkHome);
  const idx = reg.workspaces.findIndex((w) => w.name === target);
  if (idx === -1) {
    return { ok: false, error: `全局注册表中未找到项目集："${target}"（可用 bulk list 查看）` };
  }
  const [removed] = reg.workspaces.splice(idx, 1);
  saveGlobalWorkspaces(bulkHome, reg);
  return { ok: true, name: removed.name, path: removed.path };
}

function safeRealpath(p) {
  try {
    return stripWinLongPathPrefix(fs.realpathSync(p));
  } catch {
    return stripWinLongPathPrefix(path.resolve(p));
  }
}

function getHostSkillTargets(userHome) {
  return [
    {
      tool: 'codex',
      label: 'Codex',
      detected: fs.existsSync(path.join(userHome, '.codex')),
      link: path.join(userHome, '.codex', 'skills', 'repo-bulk'),
    },
    {
      tool: 'antigravity',
      label: 'Antigravity',
      detected:
        fs.existsSync(path.join(userHome, '.gemini')) ||
        fs.existsSync(path.join(userHome, '.gemini', 'config')),
      link: path.join(userHome, '.gemini', 'config', 'skills', 'repo-bulk'),
    },
    {
      tool: 'zcode',
      label: 'ZCode',
      detected: fs.existsSync(path.join(userHome, '.zcode')),
      link: path.join(userHome, '.zcode', 'skills', 'repo-bulk'),
    },
  ];
}

function inspectLinkSlot(linkPath, expectedTarget) {
  const expectedResolved = normalizeFsPathForCompare(expectedTarget);
  const expectedReal = normalizeFsPathForCompare(safeRealpath(expectedTarget));
  try {
    const st = fs.lstatSync(linkPath);
    if (st.isSymbolicLink()) {
      const resolved = readSymlinkTarget(linkPath);
      const normResolved = normalizeFsPathForCompare(resolved);
      const normReal = normalizeFsPathForCompare(safeRealpath(resolved));
      if (normResolved === expectedResolved || normReal === expectedReal) {
        return { state: 'already_linked', existingTarget: resolved };
      }
      return { state: 'conflict_external_symlink', existingTarget: resolved };
    }
    return { state: 'conflict_existing_path', existingTarget: linkPath };
  } catch {
    return { state: 'create', existingTarget: null };
  }
}

function isSymlinkInsideDir(linkPath, rootDir) {
  let st;
  try {
    st = fs.lstatSync(linkPath);
  } catch {
    return { exists: false, inside: false, isSymlink: false, target: null };
  }
  if (!st.isSymbolicLink()) {
    return { exists: true, inside: false, isSymlink: false, target: linkPath };
  }
  const resolved = readSymlinkTarget(linkPath);
  const realResolved = safeRealpath(resolved);

  const roots = [path.resolve(rootDir), safeRealpath(rootDir)];
  let inside = false;
  for (const r of roots) {
    if (isPathSameOrInside(resolved, r) || isPathSameOrInside(realResolved, r)) {
      inside = true;
      break;
    }
  }
  return { exists: true, inside, isSymlink: true, target: resolved };
}

function isDirWritable(dir) {
  try {
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return false;
    fs.accessSync(dir, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function findSafePathBinCandidate(userHome, binDir, pathEnv) {
  const rawEntries = String(pathEnv || '')
    .split(path.delimiter)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => path.resolve(s));

  const resolvedBinDir = path.resolve(binDir);
  if (rawEntries.includes(resolvedBinDir)) {
    return { alreadyInPath: true, dir: resolvedBinDir, conflicts: [] };
  }

  const preferred = [
    path.join(userHome, '.local', 'bin'),
    path.join(userHome, 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
  ];

  const pathSet = new Set(rawEntries);
  const conflicts = [];
  const binPosix = path.join(binDir, 'bulk');

  for (const cand of preferred) {
    if (!pathSet.has(cand)) continue;
    if (!isDirWritable(cand)) continue;
    const slot = inspectLinkSlot(path.join(cand, 'bulk'), binPosix);
    if (slot.state === 'create' || slot.state === 'already_linked') {
      return { alreadyInPath: false, dir: cand, slotState: slot.state, conflicts };
    }
    conflicts.push({ link: path.join(cand, 'bulk'), state: slot.state, existingTarget: slot.existingTarget });
  }

  return { alreadyInPath: false, dir: null, slotState: null, conflicts };
}

function renderPosixBinWrapper() {
  return `#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const realSelf = fs.realpathSync(__filename);
const installRoot = path.resolve(path.dirname(realSelf), '..');
if (!process.env.BULK_HOME) {
  process.env.BULK_HOME = installRoot;
}
const entry = path.join(installRoot, 'app', 'cli', 'bulk.mjs');
import(pathToFileURL(entry).href)
  .then((mod) => {
    if (typeof mod.runCliMain === 'function') {
      return mod.runCliMain();
    }
  })
  .catch((err) => {
    console.error(\`执行异常：\${err && err.stack ? err.stack : err}\`);
    process.exit(1);
  });
`;
}

function renderWinCmdWrapper() {
  return '@echo off\r\n(goto) 2>nul & node "%~dp0bulk" %*\r\n';
}

/**
 * 全局安装 repo_bulk CLI 与 repo-bulk Agent 技能至 $BULK_HOME（默认 ~/.bulk/），
 * 并自动检测 Codex / Antigravity / ZCode 安全创建技能软链。
 */
export function installGlobalBulk(opts = {}) {
  const sourceRoot = path.resolve(opts.sourceRoot || DEFAULT_SOURCE_ROOT);
  const userHome = resolveUserHome(opts.userHome);
  const bulkHome = resolveBulkHome(opts.home || opts.bulkHome, userHome);
  const dryRun = Boolean(opts.dryRun);
  const noBinLink = Boolean(opts.noBinLink);

  const cliSrc = path.join(sourceRoot, 'cli');
  const skillSrc = path.join(sourceRoot, 'skills', 'repo-bulk');

  if (!fs.existsSync(path.join(cliSrc, 'bulk.mjs'))) {
    return { ok: false, error: `安装源缺少 cli/bulk.mjs：${cliSrc}` };
  }
  if (!fs.existsSync(path.join(skillSrc, 'SKILL.md'))) {
    return { ok: false, error: `安装源缺少 skills/repo-bulk/SKILL.md：${skillSrc}` };
  }

  const appCliDir = path.join(bulkHome, 'app', 'cli');
  const binDir = path.join(bulkHome, 'bin');
  const binPosix = path.join(binDir, 'bulk');
  const binWin = path.join(binDir, 'bulk.cmd');
  const skillTarget = path.join(bulkHome, 'skills', 'repo-bulk');

  const hostPlan = [];
  const skillLinksToRecord = [];
  const warnings = [];

  for (const host of getHostSkillTargets(userHome)) {
    if (!host.detected) {
      hostPlan.push({ tool: host.tool, label: host.label, link: host.link, status: 'skipped_not_installed' });
      continue;
    }
    const slot = inspectLinkSlot(host.link, skillTarget);
    if (slot.state === 'create') {
      hostPlan.push({ tool: host.tool, label: host.label, link: host.link, target: skillTarget, status: 'linked' });
      skillLinksToRecord.push({ tool: host.tool, link: host.link, target: skillTarget });
    } else if (slot.state === 'already_linked') {
      hostPlan.push({ tool: host.tool, label: host.label, link: host.link, target: skillTarget, status: 'already_linked' });
      skillLinksToRecord.push({ tool: host.tool, link: host.link, target: skillTarget });
    } else {
      const reason =
        slot.state === 'conflict_external_symlink'
          ? `已存在指向外部的软链（${slot.existingTarget}），已跳过保护不覆盖`
          : '已存在非本工具目录/文件，已跳过保护不覆盖';
      hostPlan.push({ tool: host.tool, label: host.label, link: host.link, status: 'conflict_skipped', reason });
      warnings.push(`[告警][${host.label}] ${host.link} ${reason}`);
    }
  }

  let binLinkPlan = { action: 'skipped_disabled', link: null, target: binPosix };
  const binLinksToRecord = [];
  let needsPathSetup = false;

  if (!noBinLink && process.platform !== 'win32') {
    const cand = findSafePathBinCandidate(
      userHome,
      binDir,
      opts.pathEnv !== undefined ? opts.pathEnv : process.env.PATH,
    );
    for (const c of cand.conflicts || []) {
      warnings.push(`[告警][PATH] ${c.link} 已存在非本工具可执行文件或外部软链，已跳过不覆盖`);
    }
    if (cand.alreadyInPath) {
      binLinkPlan = { action: 'already_in_path', link: binPosix, target: binPosix };
    } else if (cand.dir) {
      const linkPath = path.join(cand.dir, 'bulk');
      binLinkPlan = {
        action: cand.slotState === 'already_linked' ? 'already_linked' : 'linked',
        link: linkPath,
        target: binPosix,
      };
      binLinksToRecord.push({ link: linkPath, target: binPosix });
    } else {
      binLinkPlan = { action: 'no_writable_path_dir', link: null, target: binPosix };
      needsPathSetup = true;
    }
  } else {
    const rawEntries = String(opts.pathEnv !== undefined ? opts.pathEnv : process.env.PATH || process.env.Path || '')
      .split(path.delimiter)
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => normalizeFsPathForCompare(s));
    needsPathSetup = !rawEntries.includes(normalizeFsPathForCompare(binDir));
  }

  if (!dryRun) {
    fs.mkdirSync(path.join(bulkHome, 'app'), { recursive: true });
    fs.rmSync(appCliDir, { recursive: true, force: true });
    fs.cpSync(cliSrc, appCliDir, { recursive: true });

    fs.mkdirSync(binDir, { recursive: true });
    fs.writeFileSync(binPosix, renderPosixBinWrapper(), { encoding: 'utf8', mode: 0o755 });
    try {
      fs.chmodSync(binPosix, 0o755);
    } catch {
      // Windows 忽略 chmod
    }
    fs.writeFileSync(binWin, renderWinCmdWrapper(), 'utf8');

    fs.mkdirSync(path.dirname(skillTarget), { recursive: true });
    fs.rmSync(skillTarget, { recursive: true, force: true });
    fs.cpSync(skillSrc, skillTarget, { recursive: true });

    const dirLinkType = process.platform === 'win32' ? 'junction' : 'dir';
    for (const item of hostPlan) {
      if (item.status === 'linked') {
        fs.mkdirSync(path.dirname(item.link), { recursive: true });
        fs.symlinkSync(skillTarget, item.link, dirLinkType);
      }
    }

    if (binLinkPlan.action === 'linked' && binLinkPlan.link) {
      fs.symlinkSync(binPosix, binLinkPlan.link);
    }

    const prevManifest = loadInstallManifest(bulkHome);
    const mergedBinLinks = [...binLinksToRecord];
    const seenBinLinks = new Set(mergedBinLinks.map((b) => normalizeFsPathForCompare(b.link)));
    for (const prev of prevManifest?.bin_links || []) {
      if (!prev?.link) continue;
      const p = path.resolve(String(prev.link));
      const key = normalizeFsPathForCompare(p);
      if (seenBinLinks.has(key)) continue;
      const check = isSymlinkInsideDir(p, bulkHome);
      if (check.exists && check.inside) {
        seenBinLinks.add(key);
        mergedBinLinks.push({ link: p, target: check.target });
      }
    }

    const manifest = {
      version: 1,
      bulk_version: BULK_VERSION,
      installed_at: new Date().toISOString(),
      bulk_home: bulkHome,
      skill_links: skillLinksToRecord,
      bin_links: mergedBinLinks,
    };
    saveInstallManifest(bulkHome, manifest);
  }

  return {
    ok: true,
    dryRun,
    bulkHome,
    userHome,
    appCliDir,
    binPosix,
    binWin,
    skillTarget,
    hostPlan,
    binLinkPlan,
    needsPathSetup,
    warnings,
  };
}

function removeManagedSymlink(linkPath, bulkHome) {
  const recheck = isSymlinkInsideDir(linkPath, bulkHome);
  if (!recheck.exists || !recheck.inside) return false;
  try {
    fs.unlinkSync(linkPath);
    return true;
  } catch (err) {
    if (process.platform === 'win32' && (err?.code === 'EPERM' || err?.code === 'EISDIR')) {
      fs.rmdirSync(linkPath);
      return true;
    }
    throw err;
  }
}

/**
 * 安全卸载全局 bulk 安装（$BULK_HOME）及经核验指向 $BULK_HOME 的受管软链。
 * 绝不删除非指向 $BULK_HOME 的目录/软链，绝不删除任何用户项目集目录！
 */
export async function uninstallGlobalBulk(opts = {}) {
  const userHome = resolveUserHome(opts.userHome);
  const bulkHome = resolveBulkHome(opts.home || opts.bulkHome, userHome);
  const dryRun = Boolean(opts.dryRun);

  const manifest = loadInstallManifest(bulkHome);
  const globalReg = loadGlobalWorkspaces(bulkHome);
  const preservedWorkspaces = globalReg.workspaces.map((w) => ({ name: w.name, path: w.path }));

  // 破坏性路径护栏：拒绝删除根目录、用户主目录，或与已注册项目集重合/为其祖先的目录
  const resolvedBulkHome = path.resolve(bulkHome);
  const realBulkHome = safeRealpath(resolvedBulkHome);
  const resolvedUserHome = path.resolve(userHome);
  const realUserHome = safeRealpath(resolvedUserHome);
  if (
    normalizeFsPathForCompare(resolvedBulkHome) === normalizeFsPathForCompare(path.parse(resolvedBulkHome).root) ||
    normalizeFsPathForCompare(realBulkHome) === normalizeFsPathForCompare(path.parse(realBulkHome).root)
  ) {
    return { ok: false, error: `安全拒绝：BULK_HOME 不得指向文件系统根目录（${resolvedBulkHome}）` };
  }
  if (
    normalizeFsPathForCompare(resolvedBulkHome) === normalizeFsPathForCompare(resolvedUserHome) ||
    normalizeFsPathForCompare(realBulkHome) === normalizeFsPathForCompare(realUserHome)
  ) {
    return { ok: false, error: `安全拒绝：BULK_HOME 不得指向用户主目录（${resolvedBulkHome}）` };
  }
  for (const w of preservedWorkspaces) {
    const wsPath = path.resolve(w.path);
    const realWsPath = safeRealpath(wsPath);
    if (isPathSameOrInside(wsPath, resolvedBulkHome) || isPathSameOrInside(realWsPath, realBulkHome)) {
      return {
        ok: false,
        error: `安全拒绝：BULK_HOME（${resolvedBulkHome}）与已注册项目集 "${w.name}"（${wsPath}）重合或是其祖先目录，拒绝删除`,
      };
    }
  }

  const candidateLinks = new Map();
  const addCandidateLink = (rawLink) => {
    if (!rawLink) return;
    const resolved = path.resolve(String(rawLink));
    const key = normalizeFsPathForCompare(resolved);
    if (!candidateLinks.has(key)) {
      candidateLinks.set(key, resolved);
    }
  };
  if (manifest) {
    for (const s of manifest.skill_links || []) {
      addCandidateLink(s?.link);
    }
    for (const b of manifest.bin_links || []) {
      addCandidateLink(b?.link);
    }
  }
  for (const host of getHostSkillTargets(userHome)) {
    addCandidateLink(host.link);
  }

  const linksToRemove = [];
  const skippedExternal = [];

  for (const cand of candidateLinks.values()) {
    const check = isSymlinkInsideDir(cand, bulkHome);
    if (!check.exists) continue;
    if (check.inside) {
      linksToRemove.push({ link: cand, target: check.target });
    } else {
      skippedExternal.push({
        link: cand,
        reason: check.isSymlink
          ? `软链指向外部目标（${check.target}），保留不删`
          : '非软链真实文件/目录，保留不删',
      });
    }
  }

  const bulkHomeExists = fs.existsSync(bulkHome);
  const plan = {
    ok: true,
    bulkHome,
    bulkHomeExists,
    linksToRemove,
    skippedExternal,
    preservedWorkspaces,
  };

  if (dryRun) {
    return {
      ...plan,
      dryRun: true,
      dryRunNonInteractive: false,
      cancelled: false,
      executed: false,
      notice: '演练模式（--dry-run），仅展示卸载计划，未删除任何文件。',
    };
  }

  const isInteractive = Boolean(opts.isTTY ?? process.stdin.isTTY);
  if (!opts.yes) {
    if (!isInteractive) {
      return {
        ...plan,
        dryRun: false,
        dryRunNonInteractive: true,
        cancelled: false,
        executed: false,
        notice: '非交互终端未传 --yes，已仅输出卸载计划并安全退出，未删除任何文件。',
      };
    }
    if (opts.onPlanPrint) {
      opts.onPlanPrint(plan);
    }
    const confirm = opts.confirmFn || askYesNo;
    const confirmed = await confirm(`确认移除以上 ${linksToRemove.length} 条受管软链并删除 ${bulkHome}？（不会删除任何项目集目录）(y/N) `);
    if (!confirmed) {
      return {
        ...plan,
        dryRun: false,
        dryRunNonInteractive: false,
        cancelled: true,
        executed: false,
        notice: '已取消卸载。',
      };
    }
  }

  const removedLinks = [];
  for (const item of linksToRemove) {
    if (removeManagedSymlink(item.link, bulkHome)) {
      removedLinks.push(item.link);
    }
  }

  if (bulkHomeExists) {
    fs.rmSync(bulkHome, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }

  return {
    ...plan,
    dryRun: false,
    dryRunNonInteractive: false,
    cancelled: false,
    executed: true,
    removedLinks,
    notice: '卸载完成；用户已创建的项目集工作区目录均未受影响。',
  };
}

export function formatInstallReport(res) {
  const lines = [];
  lines.push(res.dryRun ? '[演练模式 --dry-run] repo_bulk 全局安装计划：' : 'repo_bulk 全局安装完成：');
  lines.push(`- 安装根目录 (BULK_HOME)：${res.bulkHome}`);
  lines.push(`- CLI 运行时：${res.appCliDir}`);
  lines.push(`- 可执行入口：${res.binPosix}（Windows: ${res.binWin}）`);
  lines.push(`- Agent 技能源：${res.skillTarget}`);
  lines.push('');
  lines.push('宿主 AI 工具技能软链：');
  for (const h of res.hostPlan) {
    const labelMap = {
      linked: res.dryRun ? '将创建软链' : '已创建软链',
      already_linked: '已链接（幂等跳过）',
      skipped_not_installed: '未检测到该工具（跳过）',
      conflict_skipped: `冲突跳过（${h.reason}）`,
    };
    lines.push(`- ${h.label}: ${labelMap[h.status] || h.status} (${h.link})`);
  }
  lines.push('');
  if (res.binLinkPlan.action === 'linked') {
    lines.push(`PATH 入口：${res.dryRun ? '将软链' : '已软链'} ${res.binLinkPlan.link} -> ${res.binLinkPlan.target}`);
  } else if (res.binLinkPlan.action === 'already_linked') {
    lines.push(`PATH 入口：已链接 ${res.binLinkPlan.link} -> ${res.binLinkPlan.target}`);
  } else if (res.binLinkPlan.action === 'already_in_path') {
    lines.push(`PATH 入口：${path.dirname(res.binPosix)} 已在 PATH 中，可直接执行 bulk`);
  }
  if (res.needsPathSetup) {
    lines.push('PATH 配置指引（若当前 shell 无法直接识别 bulk）：');
    lines.push('  macOS / Linux (zsh/bash): export PATH="$HOME/.bulk/bin:$PATH"');
    lines.push('  Windows (PowerShell):     $env:Path += ";$env:USERPROFILE\\.bulk\\bin"');
    lines.push(`  或直接调用：${process.platform === 'win32' ? res.binWin : res.binPosix}`);
  }
  return lines.join('\n');
}

export function formatUninstallReport(res) {
  const lines = [];
  lines.push(res.executed ? 'repo_bulk 全局卸载完成：' : 'repo_bulk 全局卸载计划：');
  lines.push(`- 全局目录 (BULK_HOME)：${res.bulkHome}（${res.bulkHomeExists ? (res.executed ? '已删除' : '将被删除') : '不存在'}）`);
  lines.push(`- 受管软链（仅指向 BULK_HOME 内部）：${res.linksToRemove.length} 条`);
  for (const l of res.linksToRemove) {
    lines.push(`  - ${l.link} -> ${l.target}`);
  }
  if (res.skippedExternal.length > 0) {
    lines.push('- 非受管文件/外部软链（严格保护跳过）：');
    for (const s of res.skippedExternal) {
      lines.push(`  - ${s.link}（${s.reason}）`);
    }
  }
  if (res.preservedWorkspaces.length > 0) {
    lines.push(`- 以下 ${res.preservedWorkspaces.length} 个用户项目集目录绝不会被删除：`);
    for (const w of res.preservedWorkspaces) {
      lines.push(`  - ${w.name}: ${w.path}`);
    }
  } else {
    lines.push('- 用户项目集目录保护：卸载不会删除任何用户工作区目录。');
  }
  if (res.notice) {
    lines.push(`\n${res.notice}`);
  }
  return lines.join('\n');
}
