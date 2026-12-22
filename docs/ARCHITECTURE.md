---
lifecycle: active
last_confirmed: '2026-12-22'
authority_refs:
  - 'repo_bulk 大系统架构真相源与预期项目间依赖表'
---

# 大系统架构设计（ARCHITECTURE）

> 本文档坚持**设计优先**：用于陈述本大系统的顶层分层、嵌套仓库组规划与预期项目间依赖关系。
> `node .bulk/scripts/bulk.mjs validate` 会解析本文档中的「预期项目间依赖表」，并与各子项目实际提取出的作用域内依赖边进行交叉比对以检测架构漂移。
> 可通过 `node .bulk/scripts/bulk.mjs export-deps-draft` 从当前实际依赖导出表格草稿供审校贴入。

## 顶层架构与模块分层

```mermaid
flowchart TD
    ARCH["设计真相源层<br/>docs/ARCHITECTURE.md + AGENTS.md"] --> CLI["纯程序化核心引擎<br/>.bulk/scripts/bulk.mjs (零依赖 Node ≥20)"]
    META["集中元数据层<br/>.bulk/config.yaml + registry.yaml + repos/*/profile.md"] --> CLI
    CLI -->|"仅提取顶层 dependencies/*.md + CHANGELOG.md"| CHILD["嵌套仓库组与子项目目录"]
    CLI --> SUM["共享脱敏摘要<br/>.bulk/summary.yaml + .bulk/STATUS.md"]
    CLI --> LOCAL["本机隔离态 (gitignored)<br/>.bulk/.local/state.yaml"]
```

## 嵌套仓库组规划

| 组路径 | 职责边界 | 说明 |
|---|---|---|
| `/`（根层） | 未分组的顶层独立实体或级联引入的初始落点 | 后续可通过 `group move` 归入具体嵌套组 |

## 预期项目间依赖表

> 表头固定为 `| 下游实体 | 上游实体 | 允许版本范围 | 依赖说明 |`（按实体 ID 引用；留空或仅含示例行时默认视为零预期作用域内依赖）。

| 下游实体 | 上游实体 | 允许版本范围 | 依赖说明 |
|---|---|---|---|
| — | — | — | — |
