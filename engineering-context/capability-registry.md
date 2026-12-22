# Capability Registry — 产品能力到权威代码实体的映射

> 代码事实层核心资产，记录 `repo_bulk` 每项能力的权威实现与废弃陷阱项；事实以源码为准。

## 能力表（完整形态）

| Capability | 业务含义 | 权威仓库 | 权威接口(含版本) | 废弃/中间产物替代 | 兼容窗口 | owner | 测试入口 | freshness(最近确认) | 理由链 |
|---|---|---|---|---|---|---|---|---|---|
| 嵌套仓库组与精准纳管 | 目录即嵌套逻辑组（`group`）、精准 `add`/`remove`/`archive`/`unarchive`、凭据拒绝、SSH/HTTPS 去重、同仓多分支分身、白名单 fail-closed 级联与集中定位卡（≤5K） | repo_bulk | `.bulk/scripts/lib/sync.mjs`（`createGroup` / `listGroups` / `moveEntityToGroup` / `addEntity` / `removeEntity` / `setEntityArchived`）与 `.bulk/scripts/lib/store.mjs`；展开见 `cards/repo_bulk/工作区与同步.md` | 旧 `scan` 全盘扫描与 `workspace.mjs`（已删除） | — | weidwonder | `.bulk/test/group-add-remove.test.mjs` | 2026-12-22 | 精准纳管与嵌套分组避免全盘扫描污染工作区 |
| 双文件提取与按权限安全批量同步 | 仅提取顶层 `engineering-context/dependencies/*.md` 与 `CHANGELOG.md`、共享脱敏 `.bulk/summary.yaml` 与本机 `.bulk/.local/state.yaml` 隔离、按权限 `pull`/`push`/`refresh` | repo_bulk | `.bulk/scripts/lib/extract.mjs`（`extractEntityTwoFiles` / `buildSanitizedEntitySummary` / `extractAndUpdateSummary`）与 `.bulk/scripts/lib/sync.mjs`（`pullWorkspace` / `pushWorkspace` / `refreshWorkspace`）；展开见 `cards/repo_bulk/工作区与同步.md` | 旧 `.bulk/repos/<id>/synced/` 原文镜像、旧 `hydrate`/`checkout`/`sync` 与 `glob.mjs`（已删除） | — | weidwonder | `.bulk/test/sync-pull-push.test.mjs` | 2026-12-22 | 无权限与轻量空壳不得泄漏内部调用点或覆盖共享摘要 |
| 纯程序化校验、门控与触发器 | 定位卡 5K 硬闸、`.gitignore` 误忽略、4 类本地构建清单漂移、设计 vs 现实架构漂移、合入前/发版 SemVer 门、下游 5 步升级侦测、上游 Spec 反查与草稿导出 | repo_bulk | `.bulk/scripts/lib/validate.mjs`（`validateWorkspace` / `exportDepsDraft` / `checkMergeGate` / `checkReleaseGate` / `checkUpgradeGate` / `checkUpstreamImpact`）与 `semver.mjs` / `parsers.mjs`；展开见 `cards/repo_bulk/校验与导航.md` | 旧 `doctor` 与 `.bulk/relations/` 手写关系表（已删除） | — | weidwonder | `.bulk/test/validate-gates.test.mjs` | 2026-12-22 | 确定性门控守住结构、版本与架构边界，零内置 AI |
| Agent 分层导航 | Layer 1 极简全局/按组总索引与 Layer 2 1～2 跳明细和完整定位卡（显式标明上次刷新时间与来源） | repo_bulk | `.bulk/scripts/lib/nav.mjs`（`renderNavIndex` / `queryNav`）与 `.bulk/scripts/bulk.mjs`；展开见 `cards/repo_bulk/校验与导航.md` | 旧 `locate` / `impact` 与 `query.mjs`（已删除） | — | weidwonder | `.bulk/test/nav-and-e2e.test.mjs` | 2026-12-22 | 分层读取防止吃满 Agent 上下文窗口 |
