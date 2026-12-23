# 仓库地图卡 — repo_bulk

## 职责
`repo_bulk` 是大系统级多仓库元工作区全局 CLI（`bulk`）与规范，以零外部依赖的 Node.js ≥20 ESM 与 Git CLI 提供全局安装与宿主技能自动软链、全局项目集名称注册表、设计优先架构治理、嵌套仓库组管理、极简双文件提取、按权限安全批量同步、纯程序化校验门控触发器与分层 Agent 导航，不内置 AI 能力、不自建外部 Agent 启动器、追踪态不使用 JSON。

## 业务域地图

划分维度：按执行职责切分为「工作区与同步」和「校验与导航」两大业务域，对应 `install.mjs`、`cli/lib/` 与 `skills/repo-bulk/` 模块边界。

| 业务域 | 一句话 | 对应的需求小节 | 域卡 |
|---|---|---|---|
| 工作区与同步 | 全局安装/卸载与宿主软链、全局项目集注册表、`create`/`list`/`unregister`/`-w`、嵌套仓库组、精准 `add`（本机路径/默认 `--light`/`--real`）、极简双文件提取、双层脱敏隔离及安全 `pull`/`push`/`refresh` | 全局安装、宿主技能软链与安全卸载、全局项目集创建、嵌套仓库组与精准纳管、极简双文件提取、按权限安全批量同步 | `cards/repo_bulk/工作区与同步.md` |
| 校验与导航 | 严格 SemVer 与 4 类构建清单解析、全量校验与架构漂移比对、上下游门控与 5 步升级侦测、分层 `nav` 导航、草稿导出与 `skills/repo-bulk/` 技能 | 纯程序化校验、门控、触发器与草稿导出、分层 Agent 导航与技能分发 | `cards/repo_bulk/校验与导航.md` |

## 跨域陷阱

- 引用已删除的 `.bulk/scripts/`、`.bulk/test/` 或 `.bulk/ci-templates/` 旧路径 — v2 全局 CLI 架构已迁至仓库根 `cli/`、`test/` 与 `ci-templates/`，新建工作区不含 `.bulk/scripts/` 副本，必须通过全局 `bulk`（兜底 `~/.bulk/bin/bulk`）调用。
- 把子项目内部调用点（`文件:行`）或源码片段写入共享 `.bulk/summary.yaml` — 会向仅有元仓库权限的读者泄漏无权限仓库内部路径；`cli/lib/extract.mjs#buildSanitizedEntitySummary` 必须仅投影白名单公开字段。
- 在本机 `no_access` 时覆写或删除 `.bulk/summary.yaml` 里的对应实体条目 — 会洗掉 CI 或全权限账号先前同步的共享摘要；本机无权限状态必须仅写入 gitignored 的 `.bulk/.local/state.yaml`。
- 使用 `os.tmpdir()` 或 `/tmp` 创建远端提取或测试临时目录 — 违反本机工作规范且系统清理易导致中间产物丢失；全部临时目录、假 `HOME` 与假 `BULK_HOME` 必须严格落于 `<workspaceRoot>/.tmp/` 并在 `finally` 清理。
- 卸载或安装时覆盖非本工具软链/目录或删除用户项目集 — `cli/lib/global.mjs#installGlobalBulk` 遇冲突必须跳过告警，`uninstallGlobalBulk` 必须用 `lstatSync` 核验软链指向 `$BULK_HOME` 内部才删，绝不删除 `workspaces.yaml` 中的任何用户工作区目录。
- 把顶层保留名校验与新建工作区 `.gitignore` 拆开维护 — `cli/lib/store.mjs#RESERVED_TOP_NAMES` 仅保留工作区受控顶层项（不含 `skills`/`cli`/`test` 等工具源码目录），否则会阻止用户建 `skills/` 逻辑仓库组。

## 确认
2026-12-23｜来源：`install.mjs`、`cli/bulk.mjs`、`cli/lib/*.mjs`、`skills/repo-bulk/SKILL.md` 与 `docs/REQUIREMENTS.md`
