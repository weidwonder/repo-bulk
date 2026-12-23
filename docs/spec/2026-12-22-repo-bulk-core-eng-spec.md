---
lifecycle: active
superseded_by: ''
archived: ''
last_confirmed: '2026-12-23'
authority_refs:
  - 'repo_bulk 文档体系与设计优先 docs/ARCHITECTURE.md（固定表头预期项目间依赖表）'
  - 'repo_bulk 集中定位卡 .bulk/repos/<id>/profile.md（≤5,000 字符含标点空白、固定一句话定位字段）'
  - 'repo_bulk 嵌套仓库组、保留名、全局唯一实体 ID 与跨组移动保护规则'
  - 'repo_bulk 极简双文件提取（engineering-context/dependencies/*.md 顶层与 CHANGELOG.md）与双层脱敏状态隔离（.bulk/summary.yaml vs .bulk/.local/state.yaml）'
  - 'repo_bulk 核心引擎子命令：group / remove / archive / unarchive / pull / push / refresh / validate / nav / export-deps-draft（全局安装与 add 默认轻量修订见 2026-12-22-repo-bulk-global-cli-eng-spec.md；本机路径默认 --light 软链修订见 2026-12-23-light-local-symlink-lean-change-spec.md）'
  - '集群多 Agent 三档组织（L1/L2/L3）、轻量上下行交接与跨仓合并闸原则（已单一归口至 skills/repo-bulk/references/collaboration.md，修订见 2026-12-23-slim-workspace-agents-md-lean-change-spec.md）'
---

# repo_bulk_技术 Spec — 大系统级多仓库元工作区核心引擎

> 本文按 RFC 2119 解释 MUST / MUST NOT / SHOULD / MAY 关键词。
> 关联 Overview：`docs/spec/2026-12-22-repo-bulk-overview.md`；输入 PRD：`docs/spec/2026-12-22-repo-bulk-PRD.md`。

## 0. 阅读导引

- **一句话目的**：将 `repo_bulk` 建成零外部依赖（Node.js ≥20）、零内置 AI、仅使用 YAML/Markdown（无追踪态 JSON）的纯程序化大系统多仓库元工作区，覆盖设计优先架构治理、嵌套仓库组、极简双文件提取、按权限安全批量同步、确定性校验门控触发器与分层 Agent 导航，并在 `skills/repo-bulk/` 固化集群多 Agent 协作原则。
- **端到端场景**：
  1. 架构师在 `repo_bulk` 编写 `docs/ARCHITECTURE.md`（含预期项目间依赖表），创建嵌套组 `skills/common/`，精准 `add` 子项目 A（声明依赖作用域内项目 B），B 经白名单校验自动级联引入至根层；A/B 仅提取 `engineering-context/dependencies/*.md`（顶层）与 `CHANGELOG.md`，并在 `.bulk/repos/` 生成 ≤5K 集中定位卡。
  2. 仅拥有 5 个项目中 3 个权限的开发者首次 `pull`：3 个有权限实体原地克隆，2 个无权限实体非交互跳过留空壳且仅写本机 `.bulk/.local/state.yaml`（绝不覆写共享 `.bulk/summary.yaml`），轻量实体仅刷新元信息；后续批量 `push` 先预检含本地校验状态列，校验失败/受保护分支/脏工作区/非目标分支全部安全跳过。
  3. 上游 B 进 Spec 兼容门调用 `validate --upstream-impact B` 拿到全量下游清单；合入前调用 `validate --check-merge` 校验 `## 未发布`（兼容 `merge-gate="pr"` 发版件）；发版门调用 `validate --check-release` 校验 SemVer 升位（含 `0.x` 规则）；下游 A 升级 B（或预演 `未发布`）调用 `validate --check-upgrade A --upstream B --target <ver>` 执行五步比对。
- **核心流程图**：
  ```mermaid
  flowchart TD
    CMD["bulk.mjs CLI"] --> G["group / add / remove / archive"]
    CMD --> S["pull / push / refresh"]
    CMD --> V["validate / export-deps-draft"]
    CMD --> N["nav (总索引 / 1-2 跳明细)"]
    G --> REG[".bulk/registry.yaml + .bulk/repos/<id>/profile.md"]
    S --> EXT["极简双文件提取 (dependencies/*.md 顶层 + CHANGELOG.md)"]
    EXT --> SUM["共享脱敏 .bulk/summary.yaml + STATUS.md"]
    S --> LOC["本机隔离 .bulk/.local/state.yaml"]
    V --> SUM
    V --> ARCH["docs/ARCHITECTURE.md 预期项目间依赖表"]
    N --> SUM
  ```
- **决策表**：

| 场景 | 条件 | 处置 | 退出码 |
|---|---|---|---|
| `add` 仓库地址含明文凭据 | URL 含 `user:pass@` 或 `token@` | 立即拒绝并报错 | 1 |
| `add` 级联白名单为空 | 发现未登记作用域内依赖 | fail-closed 拒绝级联，提示配置白名单或手工 `add` | 0（带告警，原实体已登记） |
| `group move` | 目标实体有未提交改动或活跃 worktree | 阻止移动并报原因 | 1 |
| `pull` 遇无权限仓库 | 非交互鉴权失败 | 留空壳、仅记 `.bulk/.local/state.yaml`、保留共享摘要 | 0（汇总标明无权限跳过） |
| `push` 非交互无 `--yes` | `!process.stdin.isTTY` | 仅打印含校验状态的预检表，不推送 | 0 |
| `validate` 架构漂移 | 默认 / `--strict` | 告警（0）/ 阻断（1） | 0 / 1 |
| `validate --check-upgrade` | 超允许范围且含不兼容 / 范围内含不兼容 | 阻断（1）/ 告警不阻断 CI（0） | 1 / 0 |

## 1. 范围

- **本仓库做什么**：
  1. 复刻 `dw-system` 文档目录体系与 `engineering-context/`（`docs/REQUIREMENTS.md`、`docs/ARCHITECTURE.md` 含固定表头预期项目间依赖表、`docs/TODO.md`、`docs/index.md`、`docs/index-archive.md`、`CHANGELOG.md`、`engineering-context/` 卡片与登记表），更新 `.gitignore` 允许全部元仓库受控项并排除 `.worktrees/`、`.tmp/`、`.bulk/.local/`。
  2. 更新 `AGENTS.md`：注入 `dw-workflow` 标记块（`collaboration="solo" merge-gate="direct" worktree-dir="./.worktrees/"`）与顶部提示块，声明本仓定位并指向 `skills/repo-bulk/`（完整 L1/L2/L3 多 Agent 协作原则、上下行交接格式与跨仓合并闸单一归口于 `skills/repo-bulk/references/collaboration.md`）。
  3. 彻底重构核心引擎至 `cli/`（零第三方依赖 Node.js ≥20 ESM，经 `install.mjs` 全局安装为 `bulk`），实现核心子命令：`group`、`add`、`remove`、`archive`、`unarchive`、`pull`、`push`、`refresh`、`validate`、`nav`、`export-deps-draft`（`create`/`list`/`unregister`/`uninstall` 与 `add` 默认 `--light`/`--real` 修订见 `./2026-12-22-repo-bulk-global-cli-eng-spec.md`）。
  4. 删除被取代的旧命令（`scan`、`hydrate`、`checkout`、`sync`、`locate`、`impact`、`doctor`）、`.bulk/repos/<id>/synced/` 与 `.bulk/relations/`，更新 `.bulk/hooks/post-merge` 指向全局 `bulk refresh --quiet`。
  5. 提供 `ci-templates/` 三平台（GitHub Actions / GitLab CI / Codeup Flow）定时刷新与可选子仓门控模板。
  6. 编写全覆盖 `node:test` 单测与跨仓 E2E 测试套件（全部临时夹具严格落于 worktree `.tmp/` 下并在测试后清理）。
- **不做什么**：
  1. 不内嵌任何 AI/LLM API 调用、不做自然语言语义核对。
  2. 不生成 HTML 网页架构图或 GUI。
  3. 不实现外部 Agent 启动器或自定义熔断/限流运行时。
  4. 不在子项目仓库内写入定位卡文件。
  5. 不调用 Codeup / GitHub / GitLab 平台 OpenAPI 查询分支保护。
  6. 追踪态文件不使用 `.json`（仅 `.yaml` / `.md` / `.mjs` / `.yml`）。
- **既有系统清单**：
  - `repo_bulk/.bulk/scripts/lib/yaml.mjs:1-442` — 零依赖 YAML 与 Markdown 表格/frontmatter 解析器，复用并按需增强。
  - `repo_bulk/.bulk/scripts/lib/git.mjs:1-186` — 非交互 Git 执行、URL 标准化与错误分类，复用并扩展凭据检测、worktree 检测、分支领先/落后检测、单文件远端提取。
  - `repo_bulk/.bulk/scripts/bulk.mjs`、`workspace.mjs`、`sync.mjs`、`query.mjs`、`glob.mjs` — 试验版实现，按本 spec 重构/替换删除。
  - `repo_bulk/.bulk/relations/*` — 旧分散手写关系表目录，删除。
  - `repo_bulk/.bulk/hooks/post-merge:1-6` — 旧 hook 调 `hydrate --quiet`，更新为 `refresh --quiet`。

### 1.1 功能需求

| 编号 | 需求 |
|---|---|
| FR-001 | `repo_bulk` MUST 复刻 `dw-system` 文档目录结构（`docs/REQUIREMENTS.md`、`docs/ARCHITECTURE.md`、`docs/TODO.md`、`docs/index.md`、`docs/index-archive.md`、`CHANGELOG.md`、`engineering-context/`），其中 `docs/ARCHITECTURE.md` MUST 含固定表头「预期项目间依赖表」 |
| FR-002 | `repo_bulk/AGENTS.md` MUST 包含 `dw-workflow` 标记块与指向 `skills/repo-bulk/` 的指针；完整的 L1/L2/L3 集群多 Agent 协作原则、项目固有专家独立会话原则、轻量上下行交接格式、不横向互启约束及跨仓合并闸 MUST 单一归口在 `skills/repo-bulk/references/collaboration.md`（修订见 `2026-12-23-slim-workspace-agents-md-lean-change-spec.md`） |
| FR-003 | 子项目定位卡 MUST 集中保存于 `.bulk/repos/<id>/profile.md`（不写入子项目仓内），MUST 含固定 `- 一句话定位：` 字段且全文字符数 ≤5,000（含标点空白） |
| FR-004 | `group` 命令 MUST 支持任意深度嵌套逻辑组（`create` / `list` / `move`），强制顶层保留名校验（所有 `.` 开头项及 `docs`/`engineering-context`/`AGENTS.md`/`README.md`/`GEMINI.md`/`CHANGELOG.md`）、禁止 `..`/绝对路径/源码目录内嵌组/同级重名 |
| FR-005 | `group move` 遇到实仓目标实体存在未提交改动或活跃开发 worktree 时 MUST 阻止移动；移动成功 MUST 保持实体 ID、定位卡与依赖不变，实仓自动同步子仓 `.bulk` 软链相对深度；本机软链实体仅移动软链本身，不阻断原目录工作态、不向原目录写 `.bulk` |
| FR-006 | `add` MUST 校验并拒绝含明文账号/Token 的仓库地址、按 `(normalized_url, branch)` 消除 SSH/HTTPS 差异实现幂等去重、强制实体 ID 全局唯一并将分支 `/` 转为 `-`、支持同仓多分支分身与 `--light`/`--real` 模式（默认 `--light` 与本机路径规则见 `2026-12-22-repo-bulk-global-cli-eng-spec.md` FR-005/006）、重 `add` 命中本地已有目录时远端一致接管否则拒绝 |
| FR-007 | `add` 与 `refresh` MUST 仅从子项目目标分支定向提取 2 类文件：`engineering-context/dependencies/*.md`（仅顶层，忽略子目录事实卡）与仓库根 `CHANGELOG.md`，不扫描开发期临时分支与 worktree |
| FR-008 | `add` 发现未登记的作用域内依赖（未写分支默认上游主分支）时 MUST 执行白名单校验（白名单为空 fail-closed 拒绝级联并提示）；通过后自动级联引入至工作区根目录，遇循环依赖立即终止标红、遇无权限建空壳停该支递归、遇不存在分支告警中止、遇已归档保持归档并告警 |
| FR-009 | `remove` MUST 删除 `.bulk/` 登记与集中定位卡并在仍被活跃实体依赖时告警；实仓保留本地源码目录，本机软链实体仅移除软链本身、绝不删除原本地目录；`archive` / `unarchive` MUST 支持归档下线与重新激活 |
| FR-010 | 共享 `.bulk/summary.yaml` 与 `.bulk/STATUS.md` MUST 对所有子项目统一仅存脱敏结构化摘要（一句话定位、当前版本、扇入/扇出依赖边、按版本含 `## 未发布` 索引的公开不兼容变更摘要、漂移与校验状态），严禁存储源码与内部调用点（`文件:行`）；本机无权限状态 MUST 仅记于 `.bulk/.local/state.yaml` 且绝不覆写共享摘要 |
| FR-011 | `pull` MUST 支持全量或按 `--group` 递归，仅拉取当前账号有权限的非轻量实体；轻量实体默认仅刷新元信息不拉源码（需显式 `--materialize`）；无权限非交互跳过留空壳；脏工作区、非目标分支、冲突、超时、已归档均安全跳过并输出分类汇总；页头只读提醒 `repo_bulk` 自身是否落后远端 |
| FR-012 | `push` MUST 支持全量或按 `--group` 递归，先执行本地校验并输出含「本地校验状态（通过/告警/失败）」的预检清单；校验失败项默认标红跳过（需 `--force-invalid` 才推）；非交互无 `--yes` 仅输出预检安全退出；跳过脏工作区、非目标分支、远端领先、保护分支（`merge-gate="pr"` / `.bulk/` 显式清单 / 远端拒收）、已归档、轻量（本机软链实体/空壳）与无权限实体 |
| FR-013 | `refresh` MUST 重建空壳与 `.bulk` 软链（遇本机软链实体跳过、绝不向原目录写入 `.bulk` 或 `.git/info/exclude`）、按权限刷新双文件摘要并重算漂移与校验状态，页头只读提醒元仓是否落后远端；`.bulk/hooks/post-merge` 调 `refresh --quiet` |
| FR-014 | `validate` 默认校验 MUST 覆盖：定位卡存在/一句话定位/≤5K、依赖声明必填项/作用域/凭据/版本范围、子项目 `.gitignore` 误忽略依赖目录检测、本地完整源码/单仓 CI 构建清单（`package.json`/`go.mod`/`pyproject.toml`/`pom.xml`）版本漂移提醒（空壳/远端跳过）、循环依赖、归档实体被依赖；支持 `transitional` 按仓降级非安全类错误为告警（永不降级循环依赖与凭据泄露） |
| FR-015 | `validate` MUST 解析 `docs/ARCHITECTURE.md` 固定表头「预期项目间依赖表」比对实际依赖边（默认漂移告警、`--strict` 阻断；缺表默认提示跳过、`--strict` 报错）；`export-deps-draft` MUST 提供只读草稿导出 |
| FR-016 | `validate --check-merge` MUST 无条件对齐 `dw-system` 校验本次变更在 `## 未发布` 新增至少 1 条且 `不兼容` 含接口名与旧/新/迁移，并支持 `merge-gate="pr"` 已备好发版件或发版提交时改核对新版本节且允许顶部 `## 未发布` 为空 |
| FR-017 | `validate --check-release` MUST 校验新发版节标题为严格 SemVer（`X.Y.Z — YYYY-MM-DD`）及含 `不兼容` 时的升位规则（`1.x+` 升主版本、`0.x` 至少升次版本不强制跳 `1.0.0`、首次发版不强制跳 `1.0.0`、历史已发版节豁免） |
| FR-018 | `validate --check-upgrade` MUST 执行下游五步自主侦测：读下游声明与调用点 → 优先读上游本地 `CHANGELOG.md`、无本地源码回退 `.bulk/summary.yaml` 版本化公开摘要、无 `repo_bulk` 优雅降级提示 → 校验 `(旧锁定, 目标]`（支持目标填 `未发布` 预演）与允许范围（超范围无不兼容告警、含不兼容阻断；范围内含不兼容告警不阻断 CI；降级或从未发布首锁提醒）→ 接口名交集输出调用点与迁移步骤（交集为空但区间有不兼容项时兜底提示人工核对） |
| FR-019 | `validate --upstream-impact` MUST 反查输出指定上游的全部作用域内下游、锁定版本、允许版本范围与依赖接口 |
| FR-020 | `nav` MUST 提供分层查询：无实体参数输出极简总索引（按嵌套组展示 ID、一句话定位、当前版本、扇入/扇出、异常/漂移标记）；带实体名/组/关键词输出 1～2 跳明细与完整定位卡；所有导航与校验输出 MUST 显式标明上次刷新时间与来源（`local`/`ci`） |
| FR-021 | `ci-templates/` MUST 提供项目集定时刷新任务及 GitHub Actions / GitLab CI / Codeup Flow 可选触发与单仓门控模板 |
| FR-022 | 彻底移除试验版废弃命令（`scan`/`hydrate`/`checkout`/`sync`/`locate`/`impact`/`doctor`）、`.bulk/repos/<id>/synced/` 与 `.bulk/relations/`，全部旧测试替换为覆盖 PRD 全场景的新测试套件 |

## 2. 数据模型 / 数据结构

### 2.1 `.bulk/config.yaml`

```yaml
version: 2
workspace_name: repo_bulk
architecture_doc: docs/ARCHITECTURE.md
cascade_allowlist: []
protected_branches: []
sync:
  concurrency: 6
  timeout_seconds: 30
```

### 2.2 `.bulk/registry.yaml`

```yaml
version: 2
repos:
  - id: billing-service
    group: services/core
    git_url: https://github.com/org/billing-service.git
    normalized_url: github.com/org/billing-service
    branch: main
    is_default_branch: true
    light: false
    archived: false
    transitional: false
    protected_branches: []
    added_at: 2026-12-22T10:00:00Z
```

- **稳定唯一键**：`(normalized_url, branch)`（`normalizeGitUrl` 统一小写主机名、剥离 `.git` 与首尾斜杠、统一 SSH SCP/SSH URL/HTTPS 为 `host/org/repo`，本地路径为 `local:<resolved-posix-path>`）。
- **实体 ID 唯一性**：全工作区全局唯一；分支名中 `/` 及非 `[A-Za-z0-9._-]` 字符统一替换为 `-`。
- **路径映射**：实体在工作区的目录路径为 `group ? path.posix.join(group, id) : id`。

### 2.3 `.bulk/repos/<id>/profile.md`（集中定位卡）

```markdown
---
id: billing-service
group: services/core
git_url: https://github.com/org/billing-service.git
branch: main
updated_at: '2026-12-22'
---

# billing-service

- 一句话定位：负责全系统计费账单生成与结算状态机

## 职责与所属组角色
...
## 对外提供能力
...
## 边界与非目标
...
```

- 字数上限：`raw.length <= 5000`（含标点与空白字符）。

### 2.4 `.bulk/summary.yaml`（共享脱敏摘要）与 `.bulk/.local/state.yaml`（本机隔离态）

- `.bulk/summary.yaml`：
  - `refreshed_at`、`refresh_source` (`local` | `ci`)
  - `entities`: per-entity `{ id, group, one_liner, current_version, has_unreleased_entries, fan_in, fan_out, deps: [{ upstream_name, target_id, scope, git_url, normalized_url, branch, allowed_range, locked_version, interfaces }], breaking_changes: { "<ver|未发布>": [{ interface_name, summary }] }, validation_status, drift_flags, last_commit, last_extracted_at, extract_mode }`
  - **绝不包含 `call_sites`、`文件:行` 或任何源码片段！**
- `.bulk/.local/state.yaml`（gitignored）：
  - `updated_at`
  - `entities`: `{ <id>: { local_link?: '<本机软链目标绝对路径>', access: 'ok'|'no_access'|'unreachable'|'branch_not_found', checked_at, error } }`

### 2.5 `docs/ARCHITECTURE.md` 固定表头预期项目间依赖表

标题含 `预期项目间依赖表`，表头固定包含列：
`| 下游实体 | 上游实体 | 允许版本范围 | 依赖说明 |`

## 3. 接口契约

| 子命令 | 参数 | 输出 / 行为 | 退出码 |
|---|---|---|---|
| `group create <path>` | 嵌套组相对路径 | 校验合法性并建目录 | 0 / 1 |
| `group list` | — | 树形打印组与旗下实体 | 0 |
| `group move <id> <group>` | 实体 ID 与目标组（`/` 或 `""` 表根层） | 实仓脏/worktree 校验 → 移动目录并刷新 `.bulk` 软链；本机软链实体直接移动软链且不改原目录 → 同步定位卡与摘要 | 0 / 1 |
| `add <path\|url>` | `[--group <p>] [--branch <b>] [--id <id>] [--light \| --real] [--transitional] [--no-cascade]`（默认 `--light`，详见 `2026-12-22-repo-bulk-global-cli-eng-spec.md` 与 `2026-12-23-light-local-symlink-lean-change-spec.md`） | 凭据检查 → 去重 → 接管/建空壳/本机软链（或空壳升级软链）/实仓克隆 → 双文件提取 → 定位卡 → 白名单级联 → 刷新摘要 | 0 / 1 |
| `remove <id>` | 实体 ID | 删登记与定位卡、实仓留源码/本机软链实体仅删软链、依赖告警 | 0 / 1 |
| `archive <id>` / `unarchive <id>` | 实体 ID | 切换 `archived` 状态并刷新 | 0 / 1 |
| `pull` | `[--group <p>] [--entity <id>] [--materialize] [--timeout <s>] [--source <local\|ci>]` | 元仓落后只读提示 → 本机软链实体默认仅刷元信息、`--materialize` 原子克隆替换软链 → 按权限局部克隆/快进 → 分类汇总 → 刷新 | 0 / 1 |
| `push` | `[--group <p>] [--entity <id>] [--yes] [--force-invalid] [--timeout <s>]` | 预检（含本地校验状态，跳过轻量本机软链/空壳）→ 非交互无 `--yes` 安全退出 → 确认后推送并分类汇总 | 0 / 1 |
| `refresh` | `[--group <p>] [--source <local\|ci>] [--quiet]` | 元仓落后只读提示 → 补空壳与软链（跳过本机软链实体） → 双文件提取 → 重算脱敏摘要与 `STATUS.md` | 0 / 1 |
| `validate` | `[--group <p>] [--entity <id>] [--strict] [--check-merge <t>] [--check-release <t>] [--check-upgrade <d> --upstream <u> [--target <v>]] [--upstream-impact <u>] [--base <ref>]` | 纯程序化全量校验 / 上游合入与发版门 / 下游五步升级 / 上游 Spec 影响面 | 0（通过/告警）/ 1（阻断） |
| `nav [query]` | `[--group <p>]` | Layer 1 极简总索引 或 Layer 2 1～2 跳明细 + 完整定位卡 | 0 / 1 |
| `export-deps-draft` | `[--group <p>]` | 只读输出标准 Markdown 预期项目间依赖表草稿 | 0 |

## 4. 核心逻辑 / 流程

代码模块拆分（遵循 KISS / DRY / LoD，每模块单一职责，源码已迁至仓库根 `cli/`）：
- `cli/bulk.mjs`：CLI 参数解析与子命令分发入口。
- `cli/lib/yaml.mjs`：零依赖 YAML、frontmatter、Markdown 表格解析与序列化。
- `cli/lib/git.mjs`：非交互 Git 执行、URL 标准化与明文凭据检测、worktree 检测、分支领先/落后检测、单文件远端提取（浅克隆到 worktree `.tmp/` 并在 `finally` 清理）。
- `cli/lib/semver.mjs`：零依赖严格 SemVer 解析、比较、范围匹配（`^`、`~`、`>=`/`<=`/`>`/`<`/`=`、复合空格/逗号、`||`、默认范围推导 `1.x+` 同主/`0.x` 同次）、`0.x` 与 `1.x+` 升位判定。
- `cli/lib/parsers.mjs`：
  - 子项目 `engineering-context/dependencies/*.md` 顶层声明解析（仅读顶层 `*.md`，排除 `README.md` 与所有子目录）；
  - 子项目 `CHANGELOG.md` 解析（`## 未发布` 与历史版本节、五类小节、`### 不兼容` 条目抽取接口名与旧/新/迁移检查）；
  - 构建清单版本解析（`package.json`、`go.mod`、`pyproject.toml`、`pom.xml`）；
  - `docs/ARCHITECTURE.md` 固定表头「预期项目间依赖表」解析；
  - 子项目 `AGENTS.md` `merge-gate` 属性解析。
- `cli/lib/store.mjs`：配置/登记表/摘要/本机状态读写、保留名与路径安全校验、组目录与 `.bulk` 相对软链（Windows junction 兼容）与 `.git/info/exclude` 维护、定位卡骨架生成。
- `cli/lib/extract.mjs`：双文件定向提取（本地优先、远端回退、无权限不覆写共享摘要）、扇入/扇出与脱敏摘要计算、`STATUS.md` 生成。
- `cli/lib/sync.mjs`：`group`、`add`（含本机路径/默认 `--light`/`--real`、白名单 fail-closed 级联、循环检测、接管）、`remove`、`archive`/`unarchive`、`pull`、`push`、`refresh` 实现。
- `cli/lib/validate.mjs`：全量校验器、架构漂移比对、合入前/发版门控、下游五步升级侦测、上游 Spec 反查、`export-deps-draft`。
- `cli/lib/nav.mjs`：分层总索引与 1～2 跳查询（含 BFS 2-hop 上下游、特性关键词匹配）。

## 5. 错误处理 / 降级 / 失败模型

| 失败分类 | 恢复行为 | 重启后存活性 | 操作员干预点 |
|---|---|---|---|
| 单仓无权限 (`no_access`) | 跳过建空壳，仅写 `.bulk/.local/state.yaml` | 共享 `.bulk/summary.yaml` 完整存活 | 申请仓库权限后重跑 `pull` |
| 单仓脏工作区 / 非目标分支 / 冲突 / 超时 | 立即跳过保留现场，其余实体继续 | 本地未提交修改零损失 | 手工处理该仓后重跑 |
| 空白名单自动级联 | fail-closed 拒绝级联，已登记实体保留 | 登记表一致 | 在 `.bulk/config.yaml` 配置 `cascade_allowlist` 或手工 `add` |
| 独立单仓无 `repo_bulk` 跑升级检查 | 降级输出人工核对提示，退出 0 | 无状态变更 | 按提示手工核对上游发版说明 |
| CI 临时克隆中断 | `finally` 清理 `.tmp/` 目录，下次刷新幂等覆盖 | 已提交配置完整存活 | 重跑 `refresh` |

## 6. 安全 / 鉴权 / 配置 / 不变量

```
Invariant 1: URL 明文凭据绝不入库
- 强制机制：hasCredentialsInUrl() 拦截带 user:pass@ 或 HTTPS user@ 的地址（合法 git@host:path SSH 放行）；add 与 validate 双重拦截且 transitional 不降级
- 违反时：立即拒绝并返回非零退出码

Invariant 2: 路径穿越与保留名零突破
- 强制机制：validateGroupPath() 与 validateEntityId() 禁止 ..、绝对路径、顶层保留名、源码目录内嵌组
- 违反时：拒绝报错，不创建任何目录或文件

Invariant 3: 共享 .bulk/summary.yaml 绝不泄漏源码或内部调用点
- 强制机制：buildSanitizedSummary() 只投影白名单公开字段（剥离 call_sites 与原文），由专项安全单测验证
- 违反时：单测判红阻断合并

Invariant 4: 非交互 git 执行永不卡死、绝不绕过权限
- 强制机制：runGit 强制设置 GIT_TERMINAL_PROMPT=0、GIT_ASKPASS=""、GCM_INTERACTIVE=never、ssh BatchMode=yes 与超时
- 违反时：单测判红阻断合并
```

## 7. 可观测性

所有 `pull` / `push` / `refresh` / `validate` / `nav` 输出均打印结构化分类表与 `上次刷新时间：<ISO>（来源：local|ci）`；错误与告警包含稳定实体 ID、违反规则与修复指引。

## 8. 兼容性 / 迁移

### 8.1 兼容取舍决策（用户拍板，MUST）

| 被改变的既有行为 | 谁在依赖它 | 用户决定 | 到期日 | 到期动作 | 确认时间 | 拍板人 |
|---|---|---|---|---|---|---|
| 试验版 8 命令（`scan`/`hydrate`/`checkout`/`sync`/`locate`/`impact`/`doctor`）、`.bulk/repos/<id>/synced/` 原文镜像、`.bulk/relations/` 手写表 | 仅本仓库尚未投产的试验版原型 | **不兼容**（直接删除替换为新命令集与设计优先 `docs/ARCHITECTURE.md`） | — | — | 2026-12-22 | weidwonder |

### 8.2 替换清单（Replacement Ledger，MUST）

| 被取代物 | 类型 | 取代者 | 处置 | 保留理由 + 到期日 |
|---|---|---|---|---|
| `.bulk/scripts/lib/workspace.mjs`（旧 `scan`/`hydrate`/`checkout`） | 文件 | `.bulk/scripts/lib/store.mjs` + `sync.mjs` | 删除 | — |
| `.bulk/scripts/lib/query.mjs`（旧 `locate`/`impact`/`doctor`） | 文件 | `.bulk/scripts/lib/nav.mjs` + `validate.mjs` | 删除 | — |
| `.bulk/scripts/lib/glob.mjs`（旧通配符原文镜像工具） | 文件 | 固定双文件定向提取（`extract.mjs`） | 删除 | — |
| `.bulk/relations/` 目录及下属 4 份手写关系文件 | 目录与文件 | `docs/ARCHITECTURE.md`（预期依赖表）+ `.bulk/summary.yaml` | 删除 | — |
| `.bulk/repos/<id>/synced/` 原文镜像机制 | 目录与逻辑 | `.bulk/summary.yaml` 脱敏结构化摘要 | 删除 | — |
| `.bulk/hooks/post-merge` 调用 `hydrate --quiet` | Hook 脚本 | 调用 `refresh --quiet` | 修改替换 | — |
| `.bulk/test/bulk.test.mjs` 旧命令测试 | 测试文件 | 覆盖 PRD 全量场景的新测试套件 | 替换重写 | — |

### 8.3 数据迁移 / 灰度

当前尚无已投产存量项目集，直接初始化全新 `version: 2` 结构；未来接入存量业务子项目时，可通过 `add --transitional` 或在 `registry.yaml` 置 `transitional: true` 平滑过渡。

## 11. 完成定义（Definition of Done）

| 编号 | 验收项 | 满足 |
|---|---|---|
| AC-001 | §0 阅读导引齐全 | — |
| AC-002 | `repo_bulk` 完整具备 `dw-system` 风格 `docs/` 与 `engineering-context/`，`docs/ARCHITECTURE.md` 含固定预期依赖表，`.gitignore` 与保留名对齐 | FR-001 |
| AC-003 | `repo_bulk/AGENTS.md` 含 `dw-workflow` 标记块与指向 `skills/repo-bulk/` 的指针；完整 L1/L2/L3 原则、交接约定及跨仓合并闸单一归口于 `skills/repo-bulk/references/collaboration.md`（修订见 `2026-12-23-slim-workspace-agents-md-lean-change-spec.md`） | FR-002 |
| AC-004 | 定位卡集中存 `.bulk/repos/<id>/profile.md`，程序化校验 `一句话定位` 与 ≤5,000 字符硬闸 | FR-003 |
| AC-005 | `group` 支持任意嵌套组、保留名与路径防穿越校验、`group move` 脏/worktree 阻止及移动后 ID/定位卡/软链深度保持一致 | FR-004, FR-005 |
| AC-006 | `add` / `remove` / `archive` / `unarchive` 覆盖凭据拒绝、SSH/HTTPS 去重、分身分支 `/` 转 `-`、全局 ID 唯一、轻量模式、白名单 fail-closed 级联、循环终止、无权限空壳、重 `add` 接管与归档重激活 | FR-006, FR-007, FR-008, FR-009 |
| AC-007 | 仅提取顶层 `engineering-context/dependencies/*.md`（忽略子目录）与 `CHANGELOG.md`；共享 `.bulk/summary.yaml` 零源码零调用点；本机 `no_access` 仅写 `.bulk/.local/state.yaml` 不覆写共享摘要 | FR-007, FR-010 |
| AC-008 | `pull` / `push` / `refresh` 覆盖按权限局部拉取、轻量不拉源码、元仓落后页头提醒、各类跳过保护、`push` 含校验状态预检、校验失败默认跳过与非交互安全退出 | FR-011, FR-012, FR-013 |
| AC-009 | `validate` 覆盖 `.gitignore` 误忽略、本地构建清单（4 种）漂移、架构漂移告警/严格阻断、`export-deps-draft`、合入前（含 `merge-gate="pr"` 发版件）、发版门（含 `0.x`）、下游五步升级（含 `未发布` 预演、`.bulk/` 回退、无 `repo_bulk` 降级、范围内不阻断 CI、交集空兜底）与上游 Spec 影响面 | FR-014, FR-015, FR-016, FR-017, FR-018, FR-019 |
| AC-010 | `nav` 分层总索引与 1～2 跳明细均带刷新时间与来源；`ci-templates/` 三平台模板齐全 | FR-020, FR-021 |
| AC-011 | §8.2 替换清单 100% 核销，追踪态零 JSON 文件，全量 `node --test` 与跨仓 E2E 测试全绿 | FR-022 |
| AC-012 | 代码评审门（A/B/C/D 四轴）P0/P1 清零，文档真相源与卡片更新完毕 | — |

**覆盖自查**：FR-001: AC-002；FR-002: AC-003；FR-003: AC-004；FR-004..005: AC-005；FR-006..009: AC-006, AC-007；FR-010: AC-007；FR-011..013: AC-008；FR-014..019: AC-009；FR-020..021: AC-010；FR-022: AC-011。

## 12. 待澄清点

无。

## 13. 过稿记录（MUST）

- 2026-12-22 ｜ 拍板人显式跳过本次（PRD 落盘确认门已由拍板人终验定稿，并下达全流程自主执行指令「启动吧。直到完成」） ｜ 拍板人 weidwonder ｜ 零额外未决业务取舍，按既定 PRD 决议直接进入 Coding Plan 与实现
