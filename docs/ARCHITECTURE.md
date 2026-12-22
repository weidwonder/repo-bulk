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

### 核心引擎模块职责

| 模块路径 | 职责 |
|---|---|
| `.bulk/scripts/bulk.mjs` | CLI 参数解析、超时与工作区定位、11 条子命令分发入口 |
| `.bulk/scripts/lib/yaml.mjs` | 零依赖 YAML 子集、Markdown frontmatter 与表格解析/序列化 |
| `.bulk/scripts/lib/git.mjs` | 非交互 Git 执行、参数注入防护、明文凭据拦截、URL 标准化、worktree/领先落后探测与双文件 ref 提取 |
| `.bulk/scripts/lib/semver.mjs` | 严格 SemVer 解析、范围匹配（`^`/`~`/`>=`/`||` 等）、默认范围推导与发版升位校验（含 `0.x` 规则） |
| `.bulk/scripts/lib/parsers.mjs` | 顶层 `dependencies/*.md`、`CHANGELOG.md`、4 类构建清单、预期依赖表、子仓 `AGENTS.md` 与定位卡解析 |
| `.bulk/scripts/lib/store.mjs` | 保留名与嵌套组安全校验、`.bulk` 相对软链与子仓 Git exclude 维护、YAML 持久化与有界并发工具 |
| `.bulk/scripts/lib/extract.mjs` | 极简双文件提取、脱敏摘要构造、真实 `validation_status` 与扇入/扇出计算、`.bulk/STATUS.md` 渲染及双层隔离 |
| `.bulk/scripts/lib/sync.mjs` | `group`、`add`（白名单 fail-closed 级联）、`remove`、`archive`/`unarchive`、按权限并发 `pull`/`push`/`refresh` |
| `.bulk/scripts/lib/validate.mjs` | 全量/严格校验、设计 vs 现实架构漂移、`export-deps-draft`、合入前/发版门、下游 5 步升级侦测与上游 Spec 反查 |
| `.bulk/scripts/lib/nav.mjs` | Agent 分层导航（Layer 1 按组总索引与 Layer 2 1～2 跳上下游明细及定位卡） |

## 嵌套仓库组规划

| 组路径 | 职责边界 | 说明 |
|---|---|---|
| `/`（根层） | 未分组的顶层独立实体或级联引入的初始落点 | 后续可通过 `group move` 归入具体嵌套组 |

## 预期项目间依赖表

> 表头固定为 `| 下游实体 | 上游实体 | 允许版本范围 | 依赖说明 |`（按实体 ID 引用；留空或仅含示例行时默认视为零预期作用域内依赖）。

| 下游实体 | 上游实体 | 允许版本范围 | 依赖说明 |
|---|---|---|---|
| — | — | — | — |
