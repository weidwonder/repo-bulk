---
lifecycle: merged
superseded_by: ''
archived: '2026-12-23'
last_confirmed: '2026-12-23'
authority_refs:
  - 'repo_bulk 目录布局迁移（cli/、skills/repo-bulk/、ci-templates/、test/、install.mjs）与全局安装架构'
---

> **已归档（2026-12-23）｜lifecycle: merged**：本实施计划全部 5 个任务已执行完毕并经五轴代码评审门通过。与现行文档冲突时**以现行为准**，现行口径见 `docs/spec/2026-12-22-repo-bulk-global-cli-eng-spec.md` 与 `docs/REQUIREMENTS.md`。

# repo_bulk 全局命令行、注册表、技能与卸载 Coding Plan

**Goal:** 将 `repo_bulk` 升级为可全局安装到 `~/.bulk/`（`bin/` + `skills/`）并自动软链至 Codex / Antigravity / ZCode 的零依赖 `bulk` CLI，落地 `create` / `list` / `unregister` / `uninstall`、全局名称注册表、`-w/--workspace <名|路径>`、`add` 本机路径与默认 `--light`/显式 `--real`、`skills/repo-bulk/` 技能包与 `README.md`。
**Architecture:** 仓库根布局调整为 `install.mjs` + `cli/`（原 `.bulk/scripts/`）+ `skills/repo-bulk/` + `ci-templates/` + `test/`，追踪态保持 0 `.json` 文件、零第三方依赖、零内置 AI。
**Tech Stack:** Node.js ≥20 ESM、Git CLI、`node:test`。
**Worktree:** `/Users/weidwonder/projects/repo_bulk/.worktrees/bulk-global-cli`
**Task Branch:** `feat/bulk-global-cli`
**目标主分支:** `main`

---

### Task 1：迁移目录结构（`cli/`、`ci-templates/`、`test/`）并更新 `.gitignore` 与 `post-merge` hook

**Slice:** 完成 `.bulk/scripts/` → `cli/`、`.bulk/ci-templates/` → `ci-templates/`、`.bulk/test/` → `test/` 的目录迁徙并删除旧路径，更新 `.gitignore` 与 `.bulk/hooks/post-merge`。 ｜ **依赖：** 无

**满足:** `FR-009`

**Files:**
- Move/Create: `cli/bulk.mjs`, `cli/lib/*.mjs`, `ci-templates/*`, `test/*.mjs`
- Delete: `.bulk/scripts/`, `.bulk/ci-templates/`, `.bulk/test/`
- Modify: `.gitignore`（允许 `!install.mjs`, `!cli/`, `!skills/`, `!ci-templates/`, `!test/`）、`.bulk/hooks/post-merge`（调用全局 `bulk refresh --quiet`，附 `~/.bulk/bin/bulk` 兜底）

---

### Task 2：实现全局管理模块 `cli/lib/global.mjs` 与安装/卸载器 `install.mjs`

**Slice:** 打通 `$BULK_HOME`（默认 `~/.bulk`）安装布局（`app/`、`bin/bulk`、`bin/bulk.cmd`、`skills/repo-bulk/`、`install-manifest.yaml`）、Codex/Antigravity/ZCode 自动探测与安全软链、全局注册表 `workspaces.yaml`（唯一性校验、`create`/`list`/`unregister`/按名解析）与安全卸载（`uninstall`）。 ｜ **依赖：** Task 1

**满足:** `FR-001, FR-002, FR-003, FR-004, FR-007`

**Files:**
- Create: `cli/lib/global.mjs`, `install.mjs`
- Modify: `cli/lib/store.mjs`（`findWorkspaceRoot` 改为向上查找 `.bulk/config.yaml`；保留名同步支持）

**Interfaces:**
- Produces:
  - `global.mjs`: `resolveBulkHome()`, `loadGlobalWorkspaces()`, `saveGlobalWorkspaces()`, `resolveWorkspaceArg(argOrNull, cwd)`, `createWorkspaceProject(targetArg, opts)`, `listGlobalWorkspaces()`, `unregisterGlobalWorkspace(name)`, `installGlobalBulk(opts)`, `uninstallGlobalBulk(opts)`

---

### Task 3：升级 `cli/lib/sync.mjs` 与 `cli/bulk.mjs`（`create`/`list`/`unregister`/`uninstall`/`-w`/`add` 本机路径 + 默认 `--light` + `--real`）

**Slice:** 接入新子命令与全局 `-w/--workspace <名|路径>` 寻址，重构 `add` 为默认 `--light`、互斥校验 `--light`/`--real`、支持本机 Git 仓库路径（只读读取 `origin` 与默认分支，不动原目录，`--real` 优先按 `origin` 干净克隆进项目集，无远端从本机路径克隆）。 ｜ **依赖：** Task 2

**满足:** `FR-003, FR-004, FR-005, FR-006, FR-007`

**Files:**
- Modify: `cli/lib/sync.mjs`, `cli/bulk.mjs`

---

### Task 4：按 `skill-principle` 新建 `skills/repo-bulk/` 技能包与面向人类的 `README.md`

**Slice:** 交付合规的 `repo-bulk` Agent 技能包（`SKILL.md` + `references/commands.md` + `references/install.md`）及仓库根中文 `README.md` 完整用法说明。 ｜ **依赖：** Task 3

**满足:** `FR-008, FR-009`

**Files:**
- Create: `skills/repo-bulk/SKILL.md`, `skills/repo-bulk/references/commands.md`, `skills/repo-bulk/references/install.md`, `README.md`

---

### Task 5：更新文档、卡片、探针集、`CHANGELOG.md` 并编写全量测试套件

**Slice:** 全覆盖测试安装/卸载、宿主软链安全边界、`create`/冲突校验、`list`/`unregister`/`-w` 跨目录操作、`add` 本机路径 + 默认 `--light` + `--real`（含原目录只读验证）以及全部既有 25 项测试；同步刷新 `AGENTS.md`、`docs/`、`engineering-context/` 卡片与 `probe-set.md`。 ｜ **依赖：** Task 4

**满足:** `FR-001..FR-009`

**Files:**
- Create: `test/global-install-create.test.mjs`
- Modify: `test/helpers.mjs`, `test/group-add-remove.test.mjs`, `test/sync-pull-push.test.mjs`, `test/validate-gates.test.mjs`, `test/nav-and-e2e.test.mjs`, `test/semver-and-parsers.test.mjs`
- Modify: `AGENTS.md`, `docs/ARCHITECTURE.md`, `docs/REQUIREMENTS.md`, `docs/index.md`, `CHANGELOG.md`, `engineering-context/capability-registry.md`, `engineering-context/cards/repo_bulk*.md`, `engineering-context/probe-set.md`, `ci-templates/*`

## 替换清单核销

| 被取代物 | 删除任务 | 实测引用数 | 核销 |
|---|---|---|---|
| `.bulk/scripts/` 目录及下属 10 个 `.mjs` 文件 | Task 1 | 0 | ✅ |
| `.bulk/test/` 目录及下属测试文件 | Task 1 | 0 | ✅ |
| `.bulk/ci-templates/` 目录 | Task 1 | 0 | ✅ |
| `.bulk/hooks/post-merge` 旧 `node "$ROOT/.bulk/scripts/bulk.mjs"` 调用 | Task 1 | 0 | ✅ |
| `add` 默认 `light: false` 行为 | Task 3 | 0 | ✅ |
