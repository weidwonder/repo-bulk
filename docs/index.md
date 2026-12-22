# 文档索引（现行口径）

> **本索引只列 `lifecycle: active` 的文档。** 已归并 / 被取代 / 已废弃的文档见 [归档索引](./index-archive.md)。

## 真相源与待办（`docs/` 根与实现真相源）

- **[需求真相源](./REQUIREMENTS.md)** — `repo_bulk` 当前已实现的功能现状、安全边界与命令集。
- **[架构真相源](./ARCHITECTURE.md)** — 设计优先的大系统架构文档与固定表头「预期项目间依赖表」。
- **[能力登记表（实现真相源）](../engineering-context/capability-registry.md)** — 产品能力到权威实现模块、测试入口与废弃陷阱项的映射。
- **[仓库地图卡（实现真相源）](../engineering-context/cards/repo_bulk.md)** — `repo_bulk` 业务域划分、域卡指针与跨域陷阱。
- **[TODO](./TODO.md)** — 尚未实现的功能与待演进事项唯一出口。

## 现行设计与规范（`docs/spec/`）

- **[repo_bulk PRD](./spec/2026-12-22-repo-bulk-PRD.md)** — 大系统级多仓库元工作区产品需求定稿文档。
- **[repo_bulk 顶层架构 Overview](./spec/2026-12-22-repo-bulk-overview.md)** — `dw-system` 与 `repo_bulk` 跨仓协同边界、模块划分、通信契约与端到端不变量。
- **[repo_bulk 核心引擎技术 Spec](./spec/2026-12-22-repo-bulk-core-eng-spec.md)** — 数据模型、11 条 CLI 子命令、纯程序化校验与门控引擎规格（FR-001..FR-022 / AC-001..AC-012）。

## 进行中的计划（`docs/plan/`）

- **[repo_bulk 核心引擎 Coding Plan](./plan/2026-12-22-repo-bulk-core-coding-plan.md)** — 5 个实施任务、测试计划与替换清单核销表。

## 归档

历史与已归档文档见 **[归档索引](./index-archive.md)**。
