# Changelog

所有对 `repo_bulk` 的显著改动记录于本文件；顶部 `## 未发布` 固定保留五类小节。

## 未发布

### 不兼容

- `bulk.mjs` 命令集 —— 旧：试验版 8 条命令（`hydrate`、`scan`、`checkout`、`sync`、`locate`、`impact`、`doctor`）、`.bulk/relations/` 手写关系表与 `.bulk/repos/<id>/synced/` 原文镜像；新：重构为 `group` / `add` / `remove` / `archive` / `unarchive` / `pull` / `push` / `refresh` / `validate` / `nav` / `export-deps-draft`、设计优先 `docs/ARCHITECTURE.md` 预期依赖表与脱敏 `.bulk/summary.yaml`；迁移：改用新子命令并运行 `node .bulk/scripts/bulk.mjs refresh` 重建摘要与软链，`.bulk/hooks/post-merge` 已同步切换至 `refresh --quiet`。

### 新增

- 复刻 `dw-system` 文档体系与代码事实层（`docs/ARCHITECTURE.md` 固定表头预期项目间依赖表、`docs/REQUIREMENTS.md`、`docs/TODO.md`、`docs/index.md`、`engineering-context/`）。
- `AGENTS.md` 新增 `dw-workflow` 标记块与 L1/L2/L3 集群多 Agent 协作原则、轻量上下行交接格式及跨仓合并闸。
- 新增任意深度嵌套仓库组管理（`group create/list/move`，含脏工作区与活跃 worktree 移动保护）及保留名防穿越校验。
- 新增精准纳管与生命周期命令（`add` 凭据拦截、SSH/HTTPS 去重、同仓多分支分身、`--light` 轻量模式、白名单 fail-closed 自动级联、循环终止、本地接管，`remove`、`archive`、`unarchive`）。
- 新增极简双文件定向提取（顶层 `engineering-context/dependencies/*.md` 与 `CHANGELOG.md`）及双层脱敏状态隔离（`.bulk/summary.yaml` vs `.bulk/.local/state.yaml`）。
- 新增按权限安全批量 `pull` / `push` / `refresh`（含元仓落后页头提醒、`push` 本地校验状态预检与非交互安全退出、保护分支跳过）。
- 新增纯程序化校验门控与触发器 `validate`（定位卡 5K 硬闸、`.gitignore` 误忽略、4 类本地构建清单漂移、架构漂移告警/严格阻断、`--check-merge`、`--check-release`、`--check-upgrade` 5 步侦测、`--upstream-impact`）与 `export-deps-draft`。
- 新增分层 Agent 导航 `nav`（全局总索引 + 1～2 跳明细）与 GitHub Actions / GitLab CI / Codeup Flow CI 模板。

### 变更

- `.bulk/config.yaml` 与 `.bulk/registry.yaml` 升级至 `version: 2`，支持 `architecture_doc`、`cascade_allowlist`、`protected_branches` 及嵌套组与分身字段。

### 修复

- 加固 Git 参数注入防护（`assertSafeGitArg` 与显式 `--` 选项终止符）及 `matchesCascadeAllowlist` 裸通配符拦截。
- 修复 `validate --check-merge` 结构化比对基线，阻止保留旧 `## 未发布` 条目或仅改历史版本节绕过门控。
- 修复 `refresh` 写入真实 `validation_status`、交互式 `push` 确认后结果表输出、空白名单先于外网探测 fail-closed 及 `--check-upgrade` 非法 `--target` 校验。

### 内部

- 新增全场景零外部依赖测试套件（`.bulk/test/*.test.mjs`），所有测试夹具隔离于工作区 `.tmp/` 并在结束时自动清理。
