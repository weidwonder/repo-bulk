---
lifecycle: merged
superseded_by: ''
archived: '2026-12-22'
last_confirmed: '2026-12-22'
authority_refs:
  - 'repo_bulk .bulk/scripts/ 模块拆分与 CLI 子命令接口签名'
  - 'repo_bulk 双层状态隔离（.bulk/summary.yaml vs .bulk/.local/state.yaml）实现方案'
---

> **已归档（2026-12-22）｜lifecycle: merged**：本实施计划全部 5 个任务已执行完毕并经四轴代码评审门通过。与现行文档冲突时**以现行为准**，现行口径见 `docs/spec/2026-12-22-repo-bulk-core-eng-spec.md` 与 `docs/REQUIREMENTS.md`。

# repo_bulk 核心引擎 Coding Plan

**Goal:** 在 `repo_bulk` 完整落地设计优先文档体系、`AGENTS.md` 集群协作原则、零依赖纯程序化多仓管理与校验引擎（11 个子命令）、三平台 CI 模板与全场景测试套件，彻底清理试验版旧物。
**Architecture:** 纯 Node.js ≥20 ESM 零第三方依赖，模块化拆分 `yaml` / `git` / `semver` / `parsers` / `store` / `extract` / `sync` / `validate` / `nav` + `bulk.mjs` 入口；追踪态严格仅用 YAML 与 Markdown（零 JSON）。
**Tech Stack:** Node.js ≥20 ESM、Git、`node:test`。
**Worktree:** `/Users/weidwonder/projects/repo_bulk/.worktrees/repo-bulk-v1`
**Task Branch:** `feat/repo-bulk-v1`
**目标主分支:** `main`

---

### Task 1：复刻 `dw-system` 文档骨架、更新 `.gitignore` 与 `AGENTS.md` 并清理试验版废弃目录

**Slice:** 建立 `repo_bulk` 自身文档体系、`engineering-context/`、集群多 Agent 协作原则 `AGENTS.md`，并删除 `.bulk/relations/` 与旧脚本。 ｜ **依赖：** 无

**满足:** `FR-001, FR-002, FR-022`

**Files:**
- Modify: `.gitignore`、`AGENTS.md`、`.bulk/config.yaml`、`.bulk/hooks/post-merge`
- Create: `docs/REQUIREMENTS.md`、`docs/ARCHITECTURE.md`（含固定表头 `预期项目间依赖表`）、`docs/TODO.md`、`docs/index.md`、`docs/index-archive.md`、`CHANGELOG.md`
- Create: `engineering-context/`（用 `dw-system` 的 `ctx init` 初始化，并补充 `capability-registry.md`、`cards/repo_bulk.md` 与域卡）
- Delete: `.bulk/relations/`（含其下 4 份文件）、`.bulk/scripts/lib/workspace.mjs`、`.bulk/scripts/lib/query.mjs`、`.bulk/scripts/lib/glob.mjs`

**Interfaces:**
- Produces: 合法的 `dw-system` 文档与卡片骨架、`.bulk/config.yaml` v2、`docs/ARCHITECTURE.md` 预期项目间依赖表

- [x] **Step 1**: 更新 `.gitignore`，允许 `!.gitignore`、`!AGENTS.md`、`!README.md`、`!GEMINI.md`、`!CHANGELOG.md`、`!docs/`、`!engineering-context/`、`!.bulk/`，并明确忽略 `.bulk/.local/`、`.tmp/`、`.worktrees/`、`.DS_Store`。
- [x] **Step 2**: 编写 `AGENTS.md`，包含 `dw-workflow` 顶部提示块与底部标记块（`collaboration="solo" merge-gate="direct" worktree-dir="./.worktrees/"`）、Agent 操作顺序、新命令表、以及完整的 L1/L2/L3 集群多 Agent 协作原则（项目固有专家直接 Launch 独立宿主 Agent、轻量上下行交接格式、不横向互启、跨仓合并闸）。
- [x] **Step 3**: 创建 `docs/ARCHITECTURE.md`（含固定表头 `| 下游实体 | 上游实体 | 允许版本范围 | 依赖说明 |` 的 `预期项目间依赖表`）、`docs/REQUIREMENTS.md`、`docs/TODO.md`、`docs/index.md`、`docs/index-archive.md`、`CHANGELOG.md`（含 `## 未发布` 五类小节）；运行 `node /Users/weidwonder/projects/dw-system/.worktrees/repo-bulk-compat/dw-system/skills/dw-code-facts/scripts/ctx/src/cli.js init` 初始化 `engineering-context/`。
- [x] **Step 4**: 更新 `.bulk/config.yaml` 为 v2（含 `cascade_allowlist: []`、`protected_branches: []`、`architecture_doc: docs/ARCHITECTURE.md`、`sync`），更新 `.bulk/hooks/post-merge` 调用 `refresh --quiet`，删除 `.bulk/relations/` 及旧 `workspace.mjs`/`query.mjs`/`glob.mjs`。

---

### Task 2：实现基础库 `git.mjs`（增强）、`semver.mjs`、`parsers.mjs` 与 `store.mjs`

**Slice:** 打通凭据检测、URL 归一化、严格 SemVer 与范围运算、双文件/构建清单/架构表/AGENTS 解析、嵌套组与保留名安全校验、软链深度维护与集中定位卡管理。 ｜ **依赖：** Task 1

**满足:** `FR-003, FR-004, FR-005, FR-006, FR-007`

**Files:**
- Modify: `.bulk/scripts/lib/yaml.mjs`（如需修复边界情况）、`.bulk/scripts/lib/git.mjs`
- Create: `.bulk/scripts/lib/semver.mjs`、`.bulk/scripts/lib/parsers.mjs`、`.bulk/scripts/lib/store.mjs`

**Interfaces:**
- Produces:
  - `git.mjs`: `hasCredentialsInUrl(url)`, `normalizeGitUrl(url)`, `sanitizeBranchForId(branch)`, `runGit`, `lsRemoteHead`, `probeDefaultBranch`, `getLocalRepoInfo`, `hasActiveWorktrees(dir)`, `checkRemoteBehindAhead(dir, branch)`, `isPathIgnoredByGit(dir, relPath)`, `extractRemoteTwoFiles(url, branch, tmpBaseDir, opts)`
  - `semver.mjs`: `parseSemver(v)`, `compareSemver(a, b)`, `defaultRangeFor(version)`, `isValidRange(range)`, `satisfiesRange(version, range)`, `validateReleaseBump(prevVer, newVer, hasBreaking)`
  - `parsers.mjs`: `parseDependencyFile(raw, fileName)`, `parseChangelog(raw)`, `parseBuildManifests(repoDir)`, `parseExpectedDepsTable(archMarkdown)`, `parseAgentsMergeGate(agentsMarkdown)`, `parseProfileCard(raw)`
  - `store.mjs`: `RESERVED_TOP_NAMES`, `validateGroupPath(group, workspaceRoot, registry)`, `validateEntityId(id)`, `entityRelDir(entity)`, `ensureStubAndBulkLink(workspaceRoot, entity)`, `writeProfileSkeleton(workspaceRoot, entity)`, `loadConfig/saveRegistry/loadSummary/saveSummary/loadLocalState/saveLocalState`

---

### Task 3：实现双文件提取与脱敏摘要 `extract.mjs` 与工作区/组/同步引擎 `sync.mjs`

**Slice:** 打通双文件定向提取、共享摘要统一脱敏与本机无权限隔离、`group`（含脏/worktree 移动保护）、`add`（含白名单 fail-closed 级联/循环终止/分身/轻量/接管）、`remove`、`archive`/`unarchive`、`pull`（按权限局部拉取 + 元仓落后页头提醒）、`push`（含校验状态预检 + 非交互安全退出 + 保护分支跳过）与 `refresh`。 ｜ **依赖：** Task 2

**满足:** `FR-004, FR-005, FR-006, FR-007, FR-008, FR-009, FR-010, FR-011, FR-012, FR-013`

**Files:**
- Create: `.bulk/scripts/lib/extract.mjs`
- Replace: `.bulk/scripts/lib/sync.mjs`

**Interfaces:**
- Consumes: `store.mjs`, `git.mjs`, `parsers.mjs`, `semver.mjs`
- Produces: `refreshWorkspace`, `createGroup`, `listGroups`, `moveEntityToGroup`, `addEntity`, `removeEntity`, `setEntityArchived`, `pullWorkspace`, `pushWorkspace`

---

### Task 4：实现校验门控引擎 `validate.mjs`、分层导航 `nav.mjs`、CLI 入口 `bulk.mjs` 与三平台 CI 模板

**Slice:** 打通全量校验、设计 vs 现实架构漂移、只读草稿导出、合入前/发版门、下游五步升级侦测、上游 Spec 反查、分层导航与 CI 模板。 ｜ **依赖：** Task 3

**满足:** `FR-014, FR-015, FR-016, FR-017, FR-018, FR-019, FR-020, FR-021`

**Files:**
- Create: `.bulk/scripts/lib/validate.mjs`、`.bulk/scripts/lib/nav.mjs`
- Replace: `.bulk/scripts/bulk.mjs`
- Create: `.bulk/ci-templates/github-actions-refresh.yml`、`.bulk/ci-templates/github-actions-child-gate.yml`、`.bulk/ci-templates/gitlab-ci-refresh.yml`、`.bulk/ci-templates/codeup-flow-refresh.yaml`、`.bulk/ci-templates/README.md`

**Interfaces:**
- Produces: 完整 11 子命令 CLI 与退出码契约（0 通过/告警，1 阻断）

---

### Task 5：编写全量单测与端到端集成测试套件，刷新卡片与真相源

**Slice:** 100% 覆盖 PRD §验收标准 与 §场景验收 的所有正反边界场景，验证零追踪态 JSON 与全绿测试。 ｜ **依赖：** Task 4

**满足:** `FR-001..FR-022`

**Files:**
- Replace: `.bulk/test/bulk.test.mjs`（拆分为清晰模块或全量套件：`semver-and-parsers.test.mjs`、`group-add-remove.test.mjs`、`sync-pull-push.test.mjs`、`validate-gates.test.mjs`、`nav-and-e2e.test.mjs`）
- Update: `engineering-context/capability-registry.md`、`engineering-context/cards/repo_bulk.md`、`engineering-context/cards/repo_bulk/*.md`、`docs/REQUIREMENTS.md`、`docs/index.md`、`CHANGELOG.md`

- [x] **Step 1**: 所有测试临时目录严格创建在 `<worktree>/.tmp/test-*/` 下，并在 `finally` 彻底清理（严禁使用 `os.tmpdir()` 或 `/tmp`）。
- [x] **Step 2**: 运行 `node --test .bulk/test/*.test.mjs` 确认 100% PASS。
- [x] **Step 3**: 检查追踪态文件零 `.json`（`git ls-files '*.json'` 与未跟踪文件核对），运行 `ctx lint-cards` 验证 `repo_bulk` 卡片层零违规。

---

### Checkpoint：Task 1–5 之后
- [x] `node --test .bulk/test/*.test.mjs` 全部 PASS
- [x] 跨仓 E2E 场景全部实跑通过
- [x] 追踪态零 `.json` 文件，替换清单 100% 核销

## 替换清单核销

| 被取代物 | 删除任务 | 实测引用数 | 核销 |
|---|---|---|---|
| `.bulk/scripts/lib/workspace.mjs` | Task 1 | 0 | ✅ |
| `.bulk/scripts/lib/query.mjs` | Task 1 | 0 | ✅ |
| `.bulk/scripts/lib/glob.mjs` | Task 1 | 0 | ✅ |
| `.bulk/relations/` 及下属 4 份文件 | Task 1 | 0 | ✅ |
| `.bulk/repos/<id>/synced/` 原文镜像逻辑 | Task 3 | 0 | ✅ |
| `.bulk/hooks/post-merge` 旧 `hydrate --quiet` 调用 | Task 1 | 0 | ✅ |
| `.bulk/test/bulk.test.mjs` 旧命令测试 | Task 5 | 0 | ✅ |

## 完成与自动合并
- [ ] 代码评审门（A/B/C/D 四轴）P0/P1 清零
- [ ] 需求覆盖核销（FR-001..FR-022 全覆盖）
- [ ] 替换清单全部核销
- [ ] 在提供方 `dw-system` 合入后合并至 `main`，合并后复跑全量测试并更新 `reviewed-through` tag
