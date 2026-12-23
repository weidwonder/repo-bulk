---
lifecycle: active
superseded_by: ''
archived: ''
last_confirmed: '2026-12-23'
authority_refs:
  - 'bulk create 生成的项目集 AGENTS.md 模板：仅声明本目录为 repo_bulk 项目集并指向 repo-bulk 技能，主体承载该项目集的全局记忆'
  - 'L1/L2/L3 集群多 Agent 协作原则、上下行交接模板、跨仓合并闸与权限安全红线的单一真相源归属：skills/repo-bulk/references/collaboration.md'
---

# Lean Change Spec — 精简项目集 `AGENTS.md` 并将 `bulk` 协作指引单一归口至 `repo-bulk` 技能

- **Owner**：weidwonder
- **Triage 复核**：四问全否、单仓清晰变更（模板精简 + 技能文档迁移归口）→ 走 Lean 路径（伴生 `skill-principle`）。

## 改什么（现状 → 期望）

1. **精简 `bulk create` 生成的项目集 `AGENTS.md`（`cli/lib/global.mjs#renderNewWorkspaceAgentsMd`）**：
   - 现状：`bulk create` 在新项目集根目录生成约 100 行 `AGENTS.md`，内含大段 `bulk` 操作顺序、全套子命令参考、L1/L2/L3 多 Agent 协作原则、上下行交接模板与权限安全红线，与 `repo-bulk` 技能重复且喧宾夺主。
   - 期望：项目集 `AGENTS.md` 仅在顶部用数行声明「本目录是 `repo_bulk` 项目集，涉及多仓操作与跨仓协作请先加载 `repo-bulk` 技能」并给出 `docs/ARCHITECTURE.md` / `docs/REQUIREMENTS.md` / `docs/TODO.md` 入口；正文主体留白为「**项目全局记忆**」（业务定位与核心目标、跨仓约定与关键决策、环境权限与协作备忘），承载该项目集专属的全局记忆。
2. **将全部 `bulk` 协作与安全指引单一归口至 `skills/repo-bulk/`（一个事实只有一个家）**：
   - 新增 `skills/repo-bulk/references/collaboration.md`，承接原 `AGENTS.md` 中的完整「集群多 Agent 分级协作原则」（L1/L2/L3 三档表、项目固有专家与边界约束、下行任务包 / 上行回报包模板、提供方先于消费方的跨仓合并闸）与「权限与安全红线」（非交互 Git、按权限跳过空壳、禁明文凭据、`cascade_allowlist` fail-closed、`summary.yaml`/`STATUS.md` 零源码零调用点脱敏、`.bulk/.local/state.yaml` 本机隔离）。
   - 更新 `skills/repo-bulk/SKILL.md` 的「参考文档路由与事实归属」表（新增 `collaboration.md` 的事实归属与按需读取条件）及第 5 步指针，消除重复展开。
3. **同步精简 `repo_bulk` 仓库自身根 `AGENTS.md` 与已创建的 `/Users/weidwonder/projects/dingyuan/AGENTS.md`**：
   - `repo_bulk` 仓库根 `AGENTS.md`：保留 `dw-workflow` 顶部提示块与底部标记块，删除重复的 `bulk` 常用命令清单与 L1/L2/L3 协作全文，改为精简的项目说明 + 指向 `skills/repo-bulk/` 的链接 + 本仓全局记忆/开发红线。
   - 合并并重装全局 `~/.bulk` 后，将本机已创建的 `/Users/weidwonder/projects/dingyuan/AGENTS.md` 同步更新为新版极简模板。

## 影响范围 / 不做什么

- 影响：`cli/lib/global.mjs`、`skills/repo-bulk/SKILL.md`、`skills/repo-bulk/references/collaboration.md`（新建）、`AGENTS.md`、`test/global-install-create.test.mjs`、`docs/REQUIREMENTS.md`、`docs/ARCHITECTURE.md`、`docs/index.md`、受影响的现行 spec `authority_refs`、`engineering-context/cards/repo_bulk/`、`CHANGELOG.md`；合入重装后更新本机 `/Users/weidwonder/projects/dingyuan/AGENTS.md`。
- 不做：不改变 `bulk` 任何子命令的行为与参数，不修改 `.bulk/` 元数据结构，不改动 `dw-workflow` 标记块。

## 兼容取舍（用户拍板，2026-12-23，拍板人 weidwonder）

- **`bulk create` 生成的 `AGENTS.md` 模板变更**：
  - 旧：`bulk create` 在目标工作区生成约 100 行含完整 `bulk` 操作顺序、全套命令表、L1/L2/L3 协作原则与安全红线的 `AGENTS.md`。
  - 新：`bulk create` 仅生成极简 `repo_bulk` 项目集声明（指向 `repo-bulk` 技能与 `docs/ARCHITECTURE.md`）+「项目全局记忆」骨架；全部 `bulk` 使用与 L1/L2/L3 协作指引单一归口到 `repo-bulk` 技能。
  - 迁移：已有项目集按需精简其根 `AGENTS.md`（本次一并帮 `/Users/weidwonder/projects/dingyuan/AGENTS.md` 更新），不影响 `.bulk/` 元数据。
  - **拍板结论**：确认采用（2026-12-23，拍板人 `weidwonder`）。

## 替换清单

| 被取代物 | 类型 | 取代者 | 处置 |
|---|---|---|---|
| `renderNewWorkspaceAgentsMd` 中内联的 `bulk` 命令表、操作顺序、L1/L2/L3 协作原则与安全红线 | 模板正文 | `skills/repo-bulk/SKILL.md` + `skills/repo-bulk/references/collaboration.md` + `commands.md` | 迁移归口并删除副本 |
| `repo_bulk/AGENTS.md` 中重复的 `bulk` 命令表与 L1/L2/L3 协作全文 | 文档副本 | `skills/repo-bulk/` 指针链接 | 删除副本改放链接 |

## 验收标准

- AC-001：`bulk create` 生成的 `AGENTS.md` 声明本项目为 `repo_bulk` 项目集、指向 `repo-bulk` 技能与 `docs/ARCHITECTURE.md`，正文包含「项目全局记忆」结构，且不再包含大段 `bulk` 命令表或 L1/L2/L3 协作展开。
- AC-002：`skills/repo-bulk/references/collaboration.md` 完整承接原 `AGENTS.md` 的 L1/L2/L3 三档分级、专家边界、上下行交接模板、跨仓合并闸与权限安全红线（零命题丢失），并由 `skills/repo-bulk/SKILL.md` 显式路由。
- AC-003：`repo_bulk` 根 `AGENTS.md` 同样去除重复的 `bulk` 指引与协作全文、仅放指针链接，并保留 `dw-workflow` 块与本仓开发约束。
- AC-004：全量测试（含新增模板断言）、`ctx lint-cards`、`ctx probe` 与五轴代码评审门（A/B/C/D/S）全部通过；重装全局 `~/.bulk` 后技能软链同步包含 `collaboration.md`，且 `/Users/weidwonder/projects/dingyuan/AGENTS.md` 已更新为新版精简格式。

## 过稿记录

- 2026-12-23 ｜ 已定稿 ｜ 拍板人 weidwonder ｜ 确认精简项目集 `AGENTS.md` 为极简 `repo_bulk` 声明 + 项目全局记忆骨架，并将全部 `bulk` 操作与 L1/L2/L3 协作指引单一归口到 `skills/repo-bulk/`
