import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runGit } from './git.mjs';
import { askYesNo, findWorkspaceRoot, loadRegistry } from './store.mjs';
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
  return `# AGENTS.md — 多仓库项目集元工作区（${wsName}）

本目录是由全局 \`bulk\` CLI 驱动的大系统级多仓库元工作区 \`${wsName}\`：

- **设计优先架构文档**：[docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)（含固定表头的「预期项目间依赖表」）陈述整体大系统架构、嵌套仓库组规划与预期依赖关系。
- **嵌套仓库组与子项目目录**：顶层除保留项外，目录即逻辑仓库组，支持任意深度嵌套；子项目目录分为真实源码仓、无权限/轻量空壳（两者内部挂载隐藏软链 \`.bulk\`，仅写入子仓 \`.git/info/exclude\`，绝不污染 \`.gitignore\`）以及本机软链实体（直连原本地目录，对原目录零写入）。
- **集中管理元信息**：[\`.bulk/\`](./.bulk/) 保存配置（\`config.yaml\`）、登记表（\`registry.yaml\`）、子项目集中定位卡（\`repos/<id>/profile.md\`，单卡 ≤5,000 字符）与共享脱敏摘要（\`summary.yaml\` 与 \`STATUS.md\`，禁止手工编辑）。

## 给 Agent 的操作顺序

1. **先读全局设计架构与分层导航索引**：
   - 读 [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) 了解顶层架构与预期项目间依赖表；
   - 运行 \`bulk nav\` 获取极简全局总索引（按嵌套组展示一句话定位、当前版本、扇入/扇出、漂移/异常标记及上次刷新时间与来源）。
2. **按需下钻 1～2 跳明细与集中定位卡**：
   - 运行 \`bulk nav <实体ID|组路径|特性关键词>\` 获取完整定位卡（≤5K）、1～2 跳上下游依赖与最近变更摘要，不一次性全量读取所有子仓源码。
3. **跨仓校验与影响面反查**：
   - 架构与规范校验：\`bulk validate [--group <组>] [--strict]\`
   - 上游 Spec 兼容取舍反查全部下游：\`bulk validate --upstream-impact <上游实体ID>\`
   - 下游升级 5 步程序化侦测：\`bulk validate --check-upgrade <下游实体ID> --upstream <上游实体ID> [--target <版本|未发布>]\`
   - 禁止手工编辑 \`.bulk/summary.yaml\`、\`.bulk/STATUS.md\` 及 \`.bulk/.local/state.yaml\`；它们由 \`bulk refresh\` / \`bulk pull\` 自动派生。

## 常用命令（全局 \`bulk\` CLI，跨目录可加 \`-w ${wsName}\`）

\`\`\`bash
# 逻辑仓库组管理（支持任意深度嵌套）
bulk group create <组路径>
bulk group list
bulk group move <实体ID> <目标组路径|/>

# 精准纳管与生命周期（默认 --light：远端 URL 留空壳，本机路径建零侵入软链；加 --real 克隆独立实仓）
bulk add <项目本机路径|git-url> [--group <组>] [--branch <分支>] [--id <ID>] [--light | --real] [--transitional] [--no-cascade]
bulk remove <实体ID>
bulk archive <实体ID>
bulk unarchive <实体ID>

# 按权限安全批量同步与刷新
bulk pull [--group <组>] [--entity <ID>] [--materialize]
bulk push [--group <组>] [--entity <ID>] [--yes] [--force-invalid]
bulk refresh [--group <组>] [--source <local|ci>] [--quiet]

# 纯程序化校验、门控、触发器与草稿导出
bulk validate [--group <组>] [--entity <ID>] [--strict]
bulk validate --check-merge <目录|实体ID> [--base <ref>]
bulk validate --check-release <目录|实体ID>
bulk validate --check-upgrade <下游目录|实体ID> --upstream <上游实体ID> [--target <版本|未发布>]
bulk validate --upstream-impact <上游实体ID>
bulk export-deps-draft [--group <组>]

# Agent 分层导航
bulk nav [实体ID|组路径|特性关键词] [--group <组>]
\`\`\`

## 集群多 Agent 分级协作原则

> 本节陈述协作与组织原则，依托宿主工具既有的启动方式与内置子代理限制；\`bulk\` 自身严格为纯程序化工具，不包含外部 Agent 启动器。

### 1. 三档组织分级

| 档位 | 适用场景 | 组织与层次原则 |
|---|---|---|
| **L1 · 简单单项目** | 单仓库单模块常规研发与修复 | 直接在目标子项目目录运行单仓 Agent，沿用宿主自带子代理机制与该仓流程 |
| **L2 · 复杂项目** | 复杂单仓多模块或单一仓库组内紧密协同任务 | 依托宿主原生子代理深度（最多 2 层），不自建启动器绕过宿主限制 |
| **L3 · 集群总控模式** | 跨越多个独立子项目的架构调整、跨服务需求、上游破坏性升级与多仓联调 | 项目集根目录由**集群总控 Agent** 把握大局（全局架构、任务拆解、上下游协调与合并编排）；落到具体子项目内部开发时，以**该子项目目录为根直接 Launch 独立宿主 Agent** 作为项目固有专家 |

### 2. 项目固有专家与边界约束

- **直接 Launch，加载专属上下文**：落到子项目编码、单仓设计或单仓评审任务时，以该子项目目录为工作区根直接启动独立宿主 Agent，加载该仓自身 \`AGENTS.md\` 与代码事实。
- **总控不越界改业务源码**：集群总控 Agent 维护项目集顶层架构、定位卡、分组与跨仓协调，不越过子项目边界直接大改多个子项目内部业务代码。
- **严禁横向互启**：子项目专家 Agent 仅对自己所在仓库负责，**MUST NOT 横向直接 Launch 其他子项目的专家 Agent**；发现需要上游或下游配合时，按上行回报格式交回集群总控 Agent 统一调度。

### 3. 轻量上下行交接格式

**总控 → 子项目专家（下行任务包）**：

\`\`\`markdown
- 目标与验收：<本仓要达成的业务目标与可验证结果>
- 所属跨仓任务：<任务标识 / 是否开启跨仓合并闸（是/否）>
- 相关上下游路径：<上游/下游实体 ID、工作区相对路径、锁定版本或契约文档路径>
- 边界与约束：<本仓禁止越界修改的外部契约或必须保留的兼容窗口>
\`\`\`

**子项目专家 → 总控（上行回报包）**：

\`\`\`markdown
- 交付状态：<已完成 / 阻塞需跨仓配合>
- 分支与评审结论：<任务分支与 worktree 路径（或 Draft PR 链接）、代码评审门结果、测试结果>
- 契约与 CHANGELOG 变更：<新增/变更/不兼容接口清单及目标版本>
- 需跨仓配合项：<需要哪个关联子项目配合什么改动，或「无」>
\`\`\`

### 4. 跨仓合并闸（提供方先于消费方）

- 当总控 Agent 显式标注本次任务为**跨仓协同任务**时，各子项目专家在完成单仓开发、测试与单仓代码评审门（P0/P1 清零）后，**MUST 停留在各自任务分支 / worktree 或 Draft PR**，不得抢先合并进主分支。
- 待全部关联子项目均回报就绪且跨仓契约校验（\`bulk validate\` / \`--check-upgrade\`）通过后，由**集群总控 Agent 按「提供方先于消费方」的拓扑顺序**统一放行各子项目合并与收尾。

## 权限与安全红线

- 全部 Git 网络与读写操作强制非交互运行；无权限子项目自动跳过并保留空壳，绝不阻断其余实体。
- 严禁含明文账号/密码/Token 的仓库地址进入登记表或依赖声明；\`.bulk/config.yaml\` 中 \`cascade_allowlist\` 为空时恒 fail-closed 拒绝自动级联。
- 共享 \`.bulk/summary.yaml\` 与 \`.bulk/STATUS.md\` 统一不存储源码正文与内部调用点（\`文件:行\`）；本机无权限状态与本机软链路径（\`local_link\`）仅写入 \`.bulk/.local/state.yaml\`，绝不覆写共享摘要。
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
  const dupPath = globalReg.workspaces.find((w) => path.resolve(w.path) === targetDir);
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
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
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
  const expectedResolved = path.resolve(expectedTarget);
  const expectedReal = safeRealpath(expectedTarget);
  try {
    const st = fs.lstatSync(linkPath);
    if (st.isSymbolicLink()) {
      const raw = fs.readlinkSync(linkPath);
      const resolved = path.resolve(path.dirname(linkPath), raw);
      const real = safeRealpath(resolved);
      if (resolved === expectedResolved || real === expectedReal) {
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
  const raw = fs.readlinkSync(linkPath);
  const resolved = path.resolve(path.dirname(linkPath), raw);
  const realResolved = safeRealpath(resolved);

  const roots = new Set([path.resolve(rootDir), safeRealpath(rootDir)]);
  let inside = false;
  for (const r of roots) {
    if (resolved === r || resolved.startsWith(`${r}${path.sep}`) || realResolved === r || realResolved.startsWith(`${r}${path.sep}`)) {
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
  return '@echo off\r\nsetlocal\r\nif "%BULK_HOME%"=="" (\r\n  for %%I in ("%~dp0..") do set "BULK_HOME=%%~fI"\r\n)\r\nnode "%~dp0..\\app\\cli\\bulk.mjs" %*\r\n';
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
    const rawEntries = String(opts.pathEnv !== undefined ? opts.pathEnv : process.env.PATH || '')
      .split(path.delimiter)
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => path.resolve(s));
    needsPathSetup = !rawEntries.includes(path.resolve(binDir));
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
    const seenBinLinks = new Set(mergedBinLinks.map((b) => path.resolve(b.link)));
    for (const prev of prevManifest?.bin_links || []) {
      if (!prev?.link) continue;
      const p = path.resolve(String(prev.link));
      if (seenBinLinks.has(p)) continue;
      const check = isSymlinkInsideDir(p, bulkHome);
      if (check.exists && check.inside) {
        seenBinLinks.add(p);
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
  if (resolvedBulkHome === path.parse(resolvedBulkHome).root || realBulkHome === path.parse(realBulkHome).root) {
    return { ok: false, error: `安全拒绝：BULK_HOME 不得指向文件系统根目录（${resolvedBulkHome}）` };
  }
  if (resolvedBulkHome === resolvedUserHome || realBulkHome === realUserHome) {
    return { ok: false, error: `安全拒绝：BULK_HOME 不得指向用户主目录（${resolvedBulkHome}）` };
  }
  for (const w of preservedWorkspaces) {
    const wsPath = path.resolve(w.path);
    const realWsPath = safeRealpath(wsPath);
    if (
      wsPath === resolvedBulkHome ||
      wsPath.startsWith(`${resolvedBulkHome}${path.sep}`) ||
      realWsPath === realBulkHome ||
      realWsPath.startsWith(`${realBulkHome}${path.sep}`)
    ) {
      return {
        ok: false,
        error: `安全拒绝：BULK_HOME（${resolvedBulkHome}）与已注册项目集 "${w.name}"（${wsPath}）重合或是其祖先目录，拒绝删除`,
      };
    }
  }

  const candidateLinks = new Set();
  if (manifest) {
    for (const s of manifest.skill_links || []) {
      if (s?.link) candidateLinks.add(path.resolve(String(s.link)));
    }
    for (const b of manifest.bin_links || []) {
      if (b?.link) candidateLinks.add(path.resolve(String(b.link)));
    }
  }
  for (const host of getHostSkillTargets(userHome)) {
    candidateLinks.add(path.resolve(host.link));
  }

  const linksToRemove = [];
  const skippedExternal = [];

  for (const cand of candidateLinks) {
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
    fs.rmSync(bulkHome, { recursive: true, force: true });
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
    lines.push('  Windows (PowerShell):     $env:Path += ";$HOME\\.bulk\\bin"');
    lines.push(`  或直接调用：${res.binPosix}`);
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
