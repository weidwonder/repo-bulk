---
lifecycle: active
last_confirmed: '2026-12-22'
authority_refs:
  - 'repo_bulk 已实现需求真相源：设计优先文档体系、集中定位卡、嵌套仓库组、极简双文件提取、按权限安全同步、纯程序化校验门控触发器、分层导航与集群多 Agent 协作原则'
documentRole: 'primary-prd'
sourceOfTruth: true
---

# repo_bulk — 产品需求真相源

> 本文只描述 `main` 分支已实现的功能现状；尚未实现事项登记于 [docs/TODO.md](./TODO.md)。

## 这是什么

`repo_bulk` 是面向同一大系统多子仓库协同的纯程序化元工作区，采用零第三方运行时依赖的 Node.js ≥20 ESM 与 Git CLI 实现，追踪态仅使用 YAML 与 Markdown（零 JSON），不内嵌任何 AI/LLM 能力，不自建外部 Agent 启动器。

## 现在有哪些功能

### 1. 设计优先的大系统文档与集中式定位卡

- 复刻 `dw-system` 文档目录结构（`docs/REQUIREMENTS.md`、`docs/ARCHITECTURE.md`、`docs/TODO.md`、`docs/index.md`、`docs/index-archive.md`、`CHANGELOG.md`、`engineering-context/`）。
- `docs/ARCHITECTURE.md` 承载设计优先的大系统架构与固定表头「预期项目间依赖表」（`| 下游实体 | 上游实体 | 允许版本范围 | 依赖说明 |`），作为设计 vs 现实架构漂移校验基准。
- 每个子项目在项目集中的定位集中保存在 `.bulk/repos/<id>/profile.md`（不写入子项目仓内），强校验包含 `- 一句话定位：` 且全文字符数 ≤5,000（含标点空白）。

### 2. 嵌套仓库组与精准纳管（`group` / `add` / `remove` / `archive` / `unarchive`）

- 支持任意深度嵌套逻辑组（目录即逻辑组）；顶层严格保留 `.` 开头项及 `docs`、`engineering-context`、`AGENTS.md`、`README.md`、`GEMINI.md`、`CHANGELOG.md`，禁止 `..`、绝对路径、在源码目录内嵌组及同级重名。
- `group move` 在目标实体存在未提交改动或活跃开发 worktree 时阻止移动；移动后保持实体 ID、定位卡与跨仓依赖不变，并自动同步子仓 `.bulk` 相对软链深度。
- `add` 拒绝含明文凭据的仓库地址，按 `(normalized_url, branch)` 消除 SSH/HTTPS 差异幂等去重，强制实体 ID 全局唯一并将分支 `/` 转为 `-`，支持同仓多分支分身、`--light` 轻量元信息模式、`--transitional` 过渡降级标记及重 `add` 命中本地已有目录时的远端核对接管。
- 自动级联引入作用域内依赖（未写分支默认上游主分支）采用白名单 fail-closed 保护（`.bulk/config.yaml` 中 `cascade_allowlist` 为空时拒绝级联并提示）；级联新实体默认落根层，遇循环依赖立即终止标红，遇无权限建空壳停该支递归，遇不存在分支告警中止，遇已归档保持归档并告警。
- `remove` 删除 `.bulk/` 登记与集中定位卡、默认保留本地源码目录，若仍被活跃实体依赖则告警；`archive` / `unarchive` 控制实体归档与重新激活。

### 3. 极简双文件提取与双层脱敏状态隔离

- 仅从子项目目标分支定向提取 `engineering-context/dependencies/*.md`（仅顶层文件，排除 `README.md` 与所有子目录依赖仓事实卡）与仓库根 `CHANGELOG.md`，不扫描开发期临时分支与 worktree。
- 共享 `.bulk/summary.yaml` 与 `.bulk/STATUS.md` 对所有子项目统一仅存脱敏结构化摘要（一句话定位、当前版本、扇入/扇出、按版本含 `未发布` 索引的公开不兼容摘要、漂移与校验状态），统一不存源码与内部调用点（`文件:行`）。
- 本机无权限状态仅写入 gitignored 的 `.bulk/.local/state.yaml`，绝不覆写共享 `.bulk/summary.yaml` 中已有的摘要。

### 4. 按权限安全批量同步与刷新（`pull` / `push` / `refresh`）

- `pull` 支持全量或按 `--group` 递归，仅拉取当前账号有权限的非轻量实体；轻量实体默认仅刷新元信息不拉源码（需显式 `--materialize` 实体化）；无权限项目非交互跳过留空壳；脏工作区、非目标分支、冲突、超时、已归档均安全跳过并输出分类汇总；页头只读提醒 `repo_bulk` 元仓库自身是否落后远端。
- `push` 先执行本地校验并输出含「本地校验状态（通过/告警/失败）」列的预检表；校验失败项默认标红跳过（需 `--force-invalid` 才推）；非交互终端未传 `--yes` 时仅输出预检表并安全退出不推送；跳过脏工作区、非目标分支、远端领先、受保护分支（`merge-gate="pr"` / `.bulk/` 显式清单 / 远端拒收）、已归档、空壳与无权限实体。
- `refresh` 补建空壳与 `.bulk` 相对软链（及 `.git/info/exclude`），提取双文件并重算脱敏摘要与 `STATUS.md`；`.bulk/hooks/post-merge` 挂接 `refresh --quiet`。

### 5. 纯程序化校验、门控、触发器与草稿导出（`validate` / `export-deps-draft`）

- 默认全量/按组/按实体校验：定位卡（存在、一句话定位、≤5K）、依赖声明格式/作用域/凭据/版本范围、子项目 `.gitignore` 误忽略依赖目录检测、本地完整源码/单仓 CI 下 4 种构建清单（`package.json` / `go.mod` / `pyproject.toml` / `pom.xml`）版本漂移提醒（空壳/远端自动跳过）、循环依赖、归档实体被依赖，以及 `docs/ARCHITECTURE.md` 预期依赖表 vs 实际依赖架构漂移比对（默认告警、`--strict` 阻断；缺表默认提示跳过、`--strict` 报错）。
- `transitional: true` 将缺文档、定位卡超 5K 与架构漂移降为告警，永不降级循环依赖与凭据泄露。
- `export-deps-draft` 只读输出标准 Markdown 预期项目间依赖表草稿。
- `--check-merge` 校验本次变更在 `## 未发布` 新增至少 1 条且 `不兼容` 含接口名与旧/新/迁移，支持 `merge-gate="pr"` 发版件/发版提交改为核对新版本节并允许顶部 `## 未发布` 为空。
- `--check-release` 校验新发版节标题为严格 SemVer（`X.Y.Z — YYYY-MM-DD`）及升位规则（`1.x+` 含不兼容升主版本、`0.x` 含不兼容至少升次版本不强制跳 `1.0.0`、首次发版不强制跳 `1.0.0`、历史节豁免）。
- `--check-upgrade` 执行下游 5 步自主侦测：读下游声明与调用点 → 优先读本地上游 `CHANGELOG.md`，无本地源码回退 `.bulk/summary.yaml` 版本化公开摘要，无 `repo_bulk` 优雅降级提示 → 校验 `(旧锁定, 目标]`（支持 `--target 未发布` 预演）与允许版本范围（超范围无不兼容告警、含不兼容阻断；范围内含不兼容告警不阻断 CI；降级或从未发布首锁提醒）→ 按接口名取交集输出调用点与迁移步骤（交集为空但区间有不兼容项时兜底提示人工核对）。
- `--upstream-impact` 反查输出指定上游的全部作用域内下游、锁定版本、允许版本范围与依赖接口。

### 6. 分层 Agent 导航、集群协作原则与 CI 模板

- `nav` 提供 Layer 1 极简全局总索引与 Layer 2 按需 1～2 跳明细和完整定位卡，所有导航与校验输出均标明上次刷新时间与来源（`local` / `ci`）。
- `AGENTS.md` 固化 L1/L2/L3 多 Agent 组织分级、子项目目录直接 Launch 独立宿主 Agent 原则、轻量上下行交接格式、禁止横向互启边界及跨仓合并闸。
- `.bulk/ci-templates/` 提供 GitHub Actions、GitLab CI 与 Codeup Flow 定时刷新与可选子仓门控模板。
