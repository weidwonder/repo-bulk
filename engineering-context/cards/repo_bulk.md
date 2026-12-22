# 仓库地图卡 — repo_bulk

## 职责
`repo_bulk` 是大系统级多仓库元工作区，以零外部依赖的 Node.js ≥20 ESM 与 Git CLI 提供设计优先架构治理、嵌套仓库组管理、极简双文件提取、按权限安全批量同步、纯程序化校验门控触发器与分层 Agent 导航，不内置 AI 能力、不自建外部 Agent 启动器、追踪态不使用 JSON。

## 业务域地图

划分维度：按执行职责切分为「工作区与同步」和「校验与导航」两大业务域，对应 `.bulk/scripts/lib/` 模块边界。

| 业务域 | 一句话 | 对应的需求小节 | 域卡 |
|---|---|---|---|
| 工作区与同步 | 嵌套仓库组、保留名防穿越、精准 `add`/`remove`/`archive`、极简双文件提取、双层脱敏状态隔离及按权限安全 `pull`/`push`/`refresh` | 嵌套仓库组与精准纳管、极简双文件提取、按权限安全批量同步 | `cards/repo_bulk/工作区与同步.md` |
| 校验与导航 | 严格 SemVer 与 4 类构建清单解析、全量校验与架构漂移比对、上下游门控与 5 步升级侦测、分层 `nav` 导航与草稿导出 | 纯程序化校验、门控、触发器与草稿导出、分层 Agent 导航 | `cards/repo_bulk/校验与导航.md` |

## 跨域陷阱

- 把子项目内部调用点（`文件:行`）或源码片段写入共享 `.bulk/summary.yaml` — 会向仅有元仓库权限的读者泄漏无权限仓库内部路径；`.bulk/scripts/lib/extract.mjs#buildSanitizedEntitySummary` 必须仅投影白名单公开字段。
- 在本机 `no_access` 时覆写或删除 `.bulk/summary.yaml` 里的对应实体条目 — 会洗掉 CI 或全权限账号先前同步的共享摘要；本机无权限状态必须仅写入 gitignored 的 `.bulk/.local/state.yaml`。
- 使用 `os.tmpdir()` 或 `/tmp` 创建远端提取或测试临时目录 — 违反本机工作规范且系统清理易导致中间产物丢失；全部临时目录必须严格落于 `<workspaceRoot>/.tmp/` 并在 `finally` 清理。
- 把顶层保留名校验与 `.gitignore` 白名单拆开维护 — 会导致用户建出与 `docs`/`engineering-context`/`AGENTS.md` 等元仓库受控项冲突的组或实体；`.bulk/scripts/lib/store.mjs#RESERVED_TOP_NAMES` 必须与根目录 `.gitignore` 保持严格一致。

## 确认
2026-12-22｜来源：`.bulk/scripts/bulk.mjs`、`.bulk/scripts/lib/*.mjs` 与 `docs/REQUIREMENTS.md`
