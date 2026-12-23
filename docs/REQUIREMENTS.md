---
lifecycle: active
last_confirmed: '2026-12-23'
authority_refs:
  - 'repo_bulk 已实现需求真相源：全局安装与宿主软链、全局项目集注册表、设计优先文档体系、集中定位卡、嵌套仓库组、极简双文件提取、按权限安全同步、纯程序化校验门控触发器、分层导航、Agent 技能与集群多 Agent 协作原则'
documentRole: 'primary-prd'
sourceOfTruth: true
---

# repo_bulk — 产品需求真相源

> 本文只描述 `main` 分支已实现的功能现状；尚未实现事项登记于 [docs/TODO.md](./TODO.md)。

## 这是什么

`repo_bulk` 是面向同一大系统多子仓库协同的纯程序化全局 CLI（`bulk`）与元工作区规范，采用零第三方运行时依赖的 Node.js ≥20 ESM 与 Git CLI 实现，追踪态仅使用 YAML 与 Markdown（零 JSON），不内嵌任何 AI/LLM 能力，不自建外部 Agent 启动器。

## 现在有哪些功能

### 1. 全局安装、宿主技能软链与安全卸载（`install.mjs` / `bulk uninstall`）

- `install.mjs` 将 CLI 运行时安装至 `$BULK_HOME/app/cli/`（默认 `~/.bulk/`），生成跨平台可执行入口 `$BULK_HOME/bin/bulk`（macOS/Linux）与 `bulk.cmd`（Windows），复制 `skills/repo-bulk/` 至 `$BULK_HOME/skills/repo-bulk/`，并写入 `$BULK_HOME/install-manifest.yaml`（重装保留既有 `workspaces.yaml`）。
- 自动检测本机已安装的 Codex（`~/.codex`）、Antigravity（`~/.gemini` 或 `~/.gemini/config`）、ZCode（`~/.zcode`）并创建指向 `$BULK_HOME/skills/repo-bulk` 的目录软链（Windows 为 junction）；未安装跳过、已指向本目标幂等跳过、已存在非本工具目录或外部软链告警跳过绝不覆盖。
- 若本机 `PATH` 中存在可写且未冲突的用户 bin 目录，自动创建 `bulk` 软链（绝不覆盖同名外部命令），否则输出清晰 `PATH` 配置指引与直调路径；支持 `--dry-run` 与 `--no-bin-link`。
- `bulk uninstall [--yes] [--dry-run]`（与 `node ./install.mjs --uninstall` 等效）：非交互无 `--yes` 或 `--dry-run` 仅输出卸载计划安全退出；确认后仅删除经 `lstatSync` 核验且指向 `$BULK_HOME` 内部的受管软链与 `$BULK_HOME` 目录本身，绝不删除用户创建的任何项目集工作区目录及其他技能。

### 2. 全局项目集创建、唯一名称注册表与跨目录寻址（`create` / `list` / `unregister` / `-w`）

- `bulk create [./]<项目集目录> [--name <全局名>]` 在写入任何目录前校验全局名称合法且在 `$BULK_HOME/workspaces.yaml` 中全局唯一（冲突硬失败、零落盘）；创建不含 `.bulk/scripts/` 脚本副本的标准项目集工作区（含 `.gitignore`、精简声明并承载项目全局记忆的 `AGENTS.md`、`docs/`、`CHANGELOG.md`、`.bulk/` 元数据与调用全局 `bulk` 的 `post-merge` hook，按需 `git init -b main`）并写入全局注册表。
- `bulk list` 列出全部已登记项目集名称、本地路径、磁盘存在状态与实体数；`bulk unregister <全局名>` 仅注销登记，绝不删除磁盘目录。
- 全局支持 `-w <名|路径>` / `--workspace <名|路径>`（子命令前后均可），优先精确匹配全局项目集名，其次按路径解析；未传时从当前目录向上查找 `.bulk/config.yaml`。

### 3. 设计优先的大系统文档与集中式定位卡

- 复刻 `dw-system` 文档目录结构（`docs/REQUIREMENTS.md`、`docs/ARCHITECTURE.md`、`docs/TODO.md`、`docs/index.md`、`docs/index-archive.md`、`CHANGELOG.md`、`engineering-context/`）。
- `docs/ARCHITECTURE.md` 承载设计优先的大系统架构与固定表头「预期项目间依赖表」（`| 下游实体 | 上游实体 | 允许版本范围 | 依赖说明 |`），作为设计 vs 现实架构漂移校验基准。
- 每个子项目在项目集中的定位集中保存在 `.bulk/repos/<id>/profile.md`（不写入子项目仓内），强校验包含 `- 一句话定位：` 且全文字符数 ≤5,000（含标点空白）。

### 4. 嵌套仓库组与精准纳管（`group` / `add` / `remove` / `archive` / `unarchive`）

- 支持任意深度嵌套逻辑组（目录即逻辑组）；顶层严格保留 `.` 开头项及 `docs`、`engineering-context`、`AGENTS.md`、`README.md`、`GEMINI.md`、`CHANGELOG.md`，禁止 `..`、绝对路径、在源码目录内嵌组及同级重名。
- `group move` 在实仓实体存在未提交改动或活跃开发 worktree 时阻止移动；移动后保持实体 ID、定位卡与跨仓依赖不变，并自动同步子仓 `.bulk` 相对软链深度；软链轻量实体仅移动软链本身，不阻断原目录工作态且不向原目录写 `.bulk`。
- `add <本机路径|git-url>` 默认启用 `--light`：远端 URL 仅提取双文件留空壳，本机 Git 仓库路径直接在项目集目录创建指向原目录的目录软链（Windows 为 junction）并本地提取双文件，**零侵入原目录**（不写 `.bulk`、不改 `.git/info/exclude`，本机软链路径记入 `.bulk/.local/state.yaml`，共享 `registry.yaml` 仍仅记远端 `origin` 或无远端时的本机路径）；对已登记但本地为空壳的实体重复执行 `add <本机路径>` 可就地升级为本机软链。显式 `--real`（与 `--light` 互斥）标记为非轻量并立即干净克隆独立实仓进项目集目录（本机仓优先按 `origin` 克隆、无远端时从本机路径克隆，绝不改动原本地目录）。
- `add` 拒绝含明文凭据的仓库地址与 Git 选项注入，按 `(normalized_url, branch)` 消除 SSH/HTTPS 差异幂等去重，强制实体 ID 全局唯一并将分支 `/` 转为 `-`，支持同仓多分支分身、`--transitional` 过渡降级标记及命中本地已有目录时的远端核对接管。
- 自动级联引入作用域内依赖采用白名单 fail-closed 保护（`.bulk/config.yaml` 中 `cascade_allowlist` 为空时先于外网探测直接拒绝）；级联新实体默认落根层，遇循环依赖立即终止标红，遇无权限建空壳停该支递归，遇不存在分支告警中止，遇已归档保持归档并告警。
- `remove` 删除 `.bulk/` 登记与集中定位卡（实仓保留本地源码目录，软链实体仅移除软链本身、绝不删原本地目录），若仍被活跃实体依赖则告警；`archive` / `unarchive` 控制实体归档与重新激活。

### 5. 极简双文件提取与双层脱敏状态隔离

- 仅从子项目目标分支定向提取 `engineering-context/dependencies/*.md`（仅顶层文件，排除 `README.md` 与所有子目录依赖仓事实卡）与仓库根 `CHANGELOG.md`，不扫描开发期临时分支与 worktree。
- 共享 `.bulk/summary.yaml` 与 `.bulk/STATUS.md` 对所有子项目统一仅存脱敏结构化摘要（一句话定位、当前版本、扇入/扇出、按版本含 `未发布` 索引的公开不兼容摘要、漂移与校验状态），统一不存源码与内部调用点（`文件:行`）。
- 本机无权限状态仅写入 gitignored 的 `.bulk/.local/state.yaml`，绝不覆写共享 `.bulk/summary.yaml` 中已有的摘要。

### 6. 按权限安全批量同步与刷新（`pull` / `push` / `refresh`）

- `pull` 支持全量或按 `--group` 递归，仅拉取当前账号有权限的非轻量实体；轻量实体（空壳或本机软链）默认仅刷新元信息不拉源码（需显式 `--materialize` 实体化，软链实体先校验远端可达再仅移除软链并克隆独立实仓）；无权限项目非交互跳过留空壳；脏工作区、非目标分支、冲突、超时、已归档均安全跳过并输出分类汇总；页头只读提醒项目集元仓库自身是否落后远端。
- `push` 先执行本地校验并输出含「本地校验状态（通过/告警/失败）」列的预检表；校验失败项默认标红跳过（需 `--force-invalid` 才推）；非交互终端未传 `--yes` 时仅输出预检表并安全退出不推送；跳过脏工作区、非目标分支、远端领先、受保护分支（`merge-gate="pr"` / `.bulk/` 显式清单 / 远端拒收）、已归档、轻量（软链/空壳）与无权限实体。
- `refresh` 补建空壳与 `.bulk` 相对软链（遇本机软链实体不向原目录写 `.bulk` 或 `.git/info/exclude`），提取双文件并重算脱敏摘要与 `STATUS.md`；`.bulk/hooks/post-merge` 挂接全局 `bulk refresh --quiet`（带 `~/.bulk/bin/bulk` 兜底）。

### 7. 纯程序化校验、门控、触发器与草稿导出（`validate` / `export-deps-draft`）

- 默认全量/按组/按实体校验：定位卡（存在、一句话定位、≤5K）、依赖声明格式/作用域/凭据/版本范围、子项目 `.gitignore` 误忽略依赖目录检测、本地完整源码/单仓 CI 下 4 种构建清单（`package.json` / `go.mod` / `pyproject.toml` / `pom.xml`）版本漂移提醒（空壳/远端自动跳过）、循环依赖、归档实体被依赖，以及 `docs/ARCHITECTURE.md` 预期依赖表 vs 实际依赖架构漂移比对（默认告警、`--strict` 阻断；缺表默认提示跳过、`--strict` 报错）。
- `transitional: true` 将缺文档、定位卡超 5K 与架构漂移降为告警，永不降级循环依赖与凭据泄露。
- `export-deps-draft` 只读输出标准 Markdown 预期项目间依赖表草稿。
- `--check-merge`、`--check-release`、`--check-upgrade`（5 步侦测）与 `--upstream-impact` 覆盖合入前、发版、下游升级与上游 Spec 兼容反查四道确定性门控，无项目集工作区时单仓优雅降级。

### 8. 分层 Agent 导航、Agent 技能包、人类使用说明与 CI 模板

- `nav` 提供 Layer 1 极简全局总索引与 Layer 2 按需 1～2 跳明细和完整定位卡，所有导航与校验输出均标明上次刷新时间与来源（`local` / `ci`）。
- `skills/repo-bulk/` 按 `skill-principle` 提供面向 AI Agent 的操作指引、命令参数参考（`references/commands.md`）、L1/L2/L3 多仓协作原则与权限安全红线（`references/collaboration.md`）以及失败驱动跨平台安装文档（`references/install.md`）。
- 仓库根 `README.md` 提供面向人类的安装、建集、纳管、同步、校验、跨目录使用与安全卸载完整说明；项目集 `AGENTS.md` 仅声明其为 `repo_bulk` 工作区（指向 `repo-bulk` 技能与 `docs/ARCHITECTURE.md`）并承载该项目集的全局记忆；`ci-templates/` 提供 GitHub Actions、GitLab CI 与 Codeup Flow 模板。
