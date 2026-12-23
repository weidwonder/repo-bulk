# 文档索引（现行口径）

> **本索引只列 `lifecycle: active` 的文档。** 已归并 / 被取代 / 已废弃的文档见 [归档索引](./index-archive.md)。

## 真相源与待办（`docs/` 根与实现真相源）

- **[需求真相源](./REQUIREMENTS.md)** — `repo_bulk` 当前已实现的功能现状、安全边界与命令集。
- **[架构真相源](./ARCHITECTURE.md)** — 设计优先的大系统架构文档、核心模块表与固定表头「预期项目间依赖表」。
- **[能力登记表（实现真相源）](../engineering-context/capability-registry.md)** — 产品能力到权威实现模块、测试入口与废弃陷阱项的映射。
- **[仓库地图卡（实现真相源）](../engineering-context/cards/repo_bulk.md)** — `repo_bulk` 业务域划分、域卡指针与跨域陷阱。
- **[TODO](./TODO.md)** — 尚未实现的功能与待演进事项唯一出口。

## 现行设计与规范（`docs/spec/`）

- **[精简项目集 `AGENTS.md` 并将 `bulk` 指引归口至技能 Lean Spec](./spec/2026-12-23-slim-workspace-agents-md-lean-change-spec.md)** — `bulk create` 生成极简 `repo_bulk` 项目集声明与「项目全局记忆」骨架，将 L1/L2/L3 多仓协作原则与权限安全红线单一归口至 `skills/repo-bulk/references/collaboration.md`。
- **[本机路径默认轻量软链与 `@scope/pkg` 依赖解析修复 Lean Spec](./spec/2026-12-23-light-local-symlink-lean-change-spec.md)** — `bulk add <本机路径>` 默认 `--light` 直接零侵入软链原目录（含空壳升级、软链全周期保护）及 `parseDependencyFile` 对 `@scope/pkg` 与加粗/说明版本行的解析修复。
- **[bulk 全局命令行与技能分发 Overview](./spec/2026-12-22-bulk-global-cli-overview.md)** — 全局 `~/.bulk/` 安装形态、全局注册表、默认轻量 `add`、宿主技能软链与 `dw-system` 联动顶层架构（本机路径默认 `--light` 软链修订见 [软链 Lean Spec](./spec/2026-12-23-light-local-symlink-lean-change-spec.md)，`AGENTS.md` 精简与技能归口修订见 [精简 `AGENTS.md` Lean Spec](./spec/2026-12-23-slim-workspace-agents-md-lean-change-spec.md)）。
- **[repo_bulk 全局命令行、注册表、技能与卸载技术 Spec](./spec/2026-12-22-repo-bulk-global-cli-eng-spec.md)** — `install.mjs`、`create`/`list`/`unregister`/`uninstall`、`add` 本机路径与 `--light`/`--real`、`skills/repo-bulk/` 与 `README.md` 规格（FR-001..FR-009 / AC-001..AC-007；本机路径默认 `--light` 软链修订见 [软链 Lean Spec](./spec/2026-12-23-light-local-symlink-lean-change-spec.md)，`AGENTS.md` 精简与技能归口修订见 [精简 `AGENTS.md` Lean Spec](./spec/2026-12-23-slim-workspace-agents-md-lean-change-spec.md)）。
- **[repo_bulk 顶层架构 Overview](./spec/2026-12-22-repo-bulk-overview.md)** — `dw-system` 与 `repo_bulk` 跨仓协同边界、模块划分、通信契约与端到端不变量（全局 CLI 触发与分发修订见 [bulk 全局命令行 Overview](./spec/2026-12-22-bulk-global-cli-overview.md)，L1/L2/L3 协作归口至技能修订见 [精简 `AGENTS.md` Lean Spec](./spec/2026-12-23-slim-workspace-agents-md-lean-change-spec.md)）。
- **[repo_bulk 核心引擎技术 Spec](./spec/2026-12-22-repo-bulk-core-eng-spec.md)** — 数据模型、纯程序化校验与门控引擎规格（FR-001..FR-022 / AC-001..AC-012；全局安装与 `add` 默认 `--light` 修订见 [全局命令行技术 Spec](./spec/2026-12-22-repo-bulk-global-cli-eng-spec.md)，本机路径默认 `--light` 软链修订见 [软链 Lean Spec](./spec/2026-12-23-light-local-symlink-lean-change-spec.md)，`AGENTS.md` 精简与技能归口修订见 [精简 `AGENTS.md` Lean Spec](./spec/2026-12-23-slim-workspace-agents-md-lean-change-spec.md)）。

## 报告（`docs/report/`）

- **[Bug 修复历史](./report/bug修复历史.md)** — 经红回路复现并根治的缺陷账本（含 `@scope/pkg` 依赖解析修复）。

- **[repo_bulk 核心引擎 · 代码评审门报告](./report/2026-12-22-repo-bulk-core-review-report.md)** — 四轴两轮评审的发现与处置，全部 P0/P1 已清零。
- **[repo_bulk 全局命令行、注册表与技能包 · 代码评审门报告](./report/2026-12-23-repo-bulk-global-cli-review-report.md)** — 五轴（含 S 轴 skill 原则）两轮评审的发现与处置，全部 P0/P1 已清零。

## 归档

历史与已归档文档见 **[归档索引](./index-archive.md)**。
