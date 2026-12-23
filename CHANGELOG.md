# Changelog

所有对 `repo_bulk` 的显著改动记录于本文件；顶部 `## 未发布` 固定保留五类小节。

## 未发布

### 不兼容

- `bulk` CLI 分发与工作区脚本布局 —— 旧：每个项目集目录内嵌 `.bulk/scripts/bulk.mjs` 本地脚本副本并通过 `node .bulk/scripts/bulk.mjs` 调用；新：工具源码迁至本仓根 `cli/` 并经 `node ./install.mjs` 全局安装至 `~/.bulk/{app,bin,skills}`，`bulk create` 生成的项目集不再包含 `.bulk/scripts/`，统一由全局 `bulk`（及 `~/.bulk/bin/bulk` 兜底）驱动；迁移：运行 `node ./install.mjs` 全局安装，改用 `bulk <命令>`，`.bulk/hooks/post-merge` 与 `ci-templates/` 已同步切换。
- `bulk add` 默认模式 —— 旧：未传 `--light` 时默认登记为非轻量实体（后续 `pull` 拉取完整源码）；新：默认启用 `--light`（远端 URL 与本地裸仓仅提取双文件留空壳；本机 Git 工作树路径直接创建指向原目录的零侵入目录软链并本地提取双文件，不写 `.bulk` 或 `.git/info/exclude`，软链路径记入 `.bulk/.local/state.yaml`），需显式传 `--real` 才标记为非轻量并立即克隆独立实仓（`--light` 与 `--real` 互斥报错）；迁移：需要独立克隆完整源码时在 `bulk add` 中显式追加 `--real`，或对已登记实体执行 `bulk pull --entity <ID> --materialize`。
- `bulk create` 生成的 `AGENTS.md` 模板 —— 旧：在新建项目集根生成约 100 行含完整 `bulk` 操作顺序、命令表、L1/L2/L3 协作细则与安全红线的 `AGENTS.md`；新：`AGENTS.md` 仅声明本目录为 `repo_bulk` 项目集并指向 `repo-bulk` 技能与 `docs/ARCHITECTURE.md`，主体留白为「项目全局记忆」，完整多仓协作原则与安全红线单一归口至 `skills/repo-bulk/references/collaboration.md`；迁移：已有项目集按需精简其根 `AGENTS.md`，不影响 `.bulk/` 元数据。
- `bulk.mjs` 命令集 —— 旧：试验版 8 条命令（`hydrate`、`scan`、`checkout`、`sync`、`locate`、`impact`、`doctor`）、`.bulk/relations/` 手写关系表与 `.bulk/repos/<id>/synced/` 原文镜像；新：重构为 `group` / `add` / `remove` / `archive` / `unarchive` / `pull` / `push` / `refresh` / `validate` / `nav` / `export-deps-draft`、设计优先 `docs/ARCHITECTURE.md` 预期依赖表与脱敏 `.bulk/summary.yaml`；迁移：改用新子命令并运行 `bulk refresh` 重建摘要与软链。

### 新增

- 新增 MIT + NO CLAUDE License（MITNC-1.0，`LICENSE`）、`.gitattributes` 行尾规范与跨平台（Ubuntu / macOS / Windows · Node 20/22）自动测试 CI 模板（`ci-templates/github-actions-test.yml`）。
- 新增零依赖全局安装与卸载器 `install.mjs` 与 `cli/lib/global.mjs`：统一安装 CLI、跨平台入口（`~/.bulk/bin/bulk` 与 Windows `bulk.cmd`）与技能源至 `$BULK_HOME`（默认 `~/.bulk/`），自动探测本机 Codex / Antigravity / ZCode 安全创建技能软链（存在非本工具冲突时跳过绝不覆盖），支持 `--dry-run`、`--no-bin-link` 与安全卸载 `bulk uninstall`。
- 新增全局项目集管理命令 `bulk create [./]<目录> [--name <全局名>]`、`bulk list`、`bulk unregister <全局名>` 与全局唯一名称注册表 `~/.bulk/workspaces.yaml`，全命令支持跨目录 `-w` / `--workspace <全局名|路径>` 定位。
- `bulk add` 新增本机 Git 仓库路径输入支持（只读读取 `origin` 与当前分支、绝不改动原目录）与显式 `--real` 立即克隆模式（优先按 `origin` 干净克隆进项目集，无远端时从本机路径克隆）。
- 按 `skill-principle` 新增面向 AI Agent 的 `skills/repo-bulk/` 技能包（`SKILL.md`、`references/commands.md`、`references/collaboration.md`、`references/install.md`，承载全部 `bulk` 操作指引、L1/L2/L3 集群多 Agent 协作原则、轻量上下行交接格式、跨仓合并闸与权限安全红线）及仓库根面向人类的完整 `README.md` 用法说明。
- 复刻 `dw-system` 文档体系与代码事实层（`docs/ARCHITECTURE.md` 固定表头预期项目间依赖表、`docs/REQUIREMENTS.md`、`docs/TODO.md`、`docs/index.md`、`engineering-context/`），仓库根 `AGENTS.md` 注入 `dw-workflow` 标记块并指向 `skills/repo-bulk/`。
- 新增任意深度嵌套仓库组管理（`group create/list/move`，含脏工作区与活跃 worktree 移动保护）及保留名防穿越校验。
- 新增精准纳管与生命周期命令（`add` 凭据拦截、SSH/HTTPS 去重、同仓多分支分身、`--light`/`--real`、白名单 fail-closed 自动级联、循环终止、本地接管，`remove`、`archive`、`unarchive`）。
- 新增极简双文件定向提取（顶层 `engineering-context/dependencies/*.md` 与 `CHANGELOG.md`）及双层脱敏状态隔离（`.bulk/summary.yaml` vs `.bulk/.local/state.yaml`）。
- 新增按权限安全批量 `pull` / `push` / `refresh`（含元仓落后页头提醒、`push` 本地校验状态预检与非交互安全退出、保护分支跳过）。
- 新增纯程序化校验门控与触发器 `validate`（定位卡 5K 硬闸、`.gitignore` 误忽略、4 类本地构建清单漂移、架构漂移告警/严格阻断、`--check-merge`、`--check-release`、`--check-upgrade` 5 步侦测、`--upstream-impact`）与 `export-deps-draft`。
- 新增分层 Agent 导航 `nav`（全局总索引 + 1～2 跳明细）与 `ci-templates/` 三平台 CI 模板。

### 变更

- 按 `readme-optimizer` 优化升级中英双语文档：英文主入口 `README.md` 与简体中文完整版 `README.zh-CN.md` 互链，补齐架构图、`bulk nav` 实跑输出示例、同类工具对比、环境变量与配置键参考表、非目标声明及精简贡献测试节。
- 支持对已登记空壳实体重复执行 `bulk add <本机路径>` 就地升级为本机软链实体，并配套保护 `refresh` / `group move` / `pull` / `pull --materialize`（原子暂存克隆，失败保留原软链与 `local_link`）/ `push` / `remove` 全周期绝不改动或误删原本地目录。
- `.bulk/config.yaml` 与 `.bulk/registry.yaml` 升级至 `version: 2`，工作区根目录自动探测（`findWorkspaceRoot`）改为仅检测 `.bulk/config.yaml` 以兼容零脚本副本项目集。
- 仓库目录结构调整为仓库根 `install.mjs`、`cli/`、`skills/repo-bulk/`、`ci-templates/`、`test/`，移除旧 `.bulk/scripts/`、`.bulk/ci-templates/` 与 `.bulk/test/`。

### 修复

- 修复安装入口 `bin/bulk`（POSIX `#!/bin/sh`）与 `bin/bulk.cmd`（Windows `(goto) 2>nul`）统一调用显式 ESM 入口 `cli/bin-entry.mjs`，避免安装目录位于含 `"type": "module"` 的祖先 `package.json` 下时触发 `require is not defined`。
- 修复 Windows 兼容边界：统一剥离 junction `readlinkSync` 的 `\\?\` 扩展前缀与尾反斜杠并做 Windows 大小写无关路径比较、修复 `file:///C:/...` 规范化、修复 Git 输出的 CRLF（`\r\n`）解析、改进 `bulk.cmd` 包装器避免自删除回读并传播退出码、为运行时清理补齐 `rmSync` 重试，以及在 Windows `group move` 移动软链失败时安全回退重建 junction。
- 修复 `parseDependencyFile` 解析带 `@scope/pkg` 前缀的包名与带反引号/加粗/附加说明文字的锁定版本行被错误按首个 `@` 切分的问题。
- 加固 Git 参数注入防护（`assertSafeGitArg` 与显式 `--` 选项终止符）及 `matchesCascadeAllowlist` 裸通配符拦截。
- 修复 `validate --check-merge` 结构化比对基线，阻止保留旧 `## 未发布` 条目或仅改历史版本节绕过门控。
- 修复 `refresh` 写入真实 `validation_status`、交互式 `push` 确认后结果表输出、空白名单先于外网探测 fail-closed 及 `--check-upgrade` 非法 `--target` 校验。

### 内部

- 迁移并扩充全场景零外部依赖测试套件至 `test/*.test.mjs`（新增 `test/global-install-create.test.mjs`），所有测试沙箱、假 `HOME` 与假 `BULK_HOME` 严格隔离于工作区 `.tmp/` 并在 `finally` 自动清理。
