---
lifecycle: active
superseded_by: ''
archived: ''
last_confirmed: '2026-12-23'
authority_refs:
  - 'repo_bulk 全局安装器（install.mjs → ~/.bulk/{app,bin,skills,workspaces.yaml,install-manifest.yaml}）与 Codex / Antigravity / ZCode 自动软链安装规则'
  - 'bulk create / list / unregister 全局项目集注册表与名称唯一性校验规则（AGENTS.md 精简为项目集声明与全局记忆修订见 2026-12-23-slim-workspace-agents-md-lean-change-spec.md）'
  - 'bulk add 本机项目路径/Git 地址统一入口、默认 --light 与显式 --real（本机仓优先按 origin 干净克隆）契约（本机路径默认 --light 软链修订见 2026-12-23-light-local-symlink-lean-change-spec.md）'
  - 'bulk uninstall 安全卸载契约（仅清理 ~/.bulk/ 与指向 ~/.bulk/ 的软链，不删用户项目集目录）'
  - 'skills/repo-bulk/ 指导 Agent 使用 bulk 工作区的技能包与仓库根 README.md 用法说明（含 references/collaboration.md 归口修订见 2026-12-23-slim-workspace-agents-md-lean-change-spec.md）'
---

# repo_bulk_技术 Spec — 全局命令行、项目集注册表、Agent 技能与卸载

> 本文按 RFC 2119 解释 MUST / MUST NOT / SHOULD / MAY 关键词。
> 关联 Overview：`docs/spec/2026-12-22-bulk-global-cli-overview.md`。

## 0. 阅读导引

- **一句话目的**：将 `repo_bulk` 升级为可全局安装到 `~/.bulk/`（`bin/` + `skills/`）的 `bulk` 命令行工具，安装时自动为本机存在的 Codex、Antigravity（反重力）、ZCode 创建技能软链；新增 `bulk create`、`bulk list`、`bulk unregister`、`bulk uninstall` 与全局项目集名称注册表；升级 `bulk add` 支持本机路径或 Git 地址、默认 `--light`、显式 `--real`，并补齐面向人类的 `README.md` 用法说明。
- **端到端场景**：
  1. 开发者在 `repo_bulk` 仓库执行 `node ./install.mjs`：CLI 与技能被安装到 `~/.bulk/app/`、`~/.bulk/bin/bulk`（及 Windows `bulk.cmd`）与 `~/.bulk/skills/repo-bulk/`；检测到本机已装 Codex 与 Antigravity，自动创建 `~/.codex/skills/repo-bulk` 与 `~/.gemini/config/skills/repo-bulk` 软链指向 `~/.bulk/skills/repo-bulk`；ZCode 未安装则自动跳过。
  2. 开发者在任意目录执行 `bulk create ./my-platform`：创建干净的项目集目录（含 `docs/`、`AGENTS.md`、`.bulk/` 元数据，**不含** `.bulk/scripts/` 脚本副本），并在 `~/.bulk/workspaces.yaml` 注册全局名称 `my-platform`；再次创建同名 `bulk create /other/my-platform` 因名称冲突直接拒绝报错。
  3. 开发者执行 `bulk -w my-platform add ~/projects/order-svc --group services/core`：自动识别本机 Git 仓库并读取其 `origin` 与默认分支，默认以 `--light` 在项目集目录直接创建指向原目录的零侵入软链（不写 `.bulk` 或 `.git/info/exclude`，本机软链路径记入 `.bulk/.local/state.yaml`）并本地提取双文件，不动原目录；若传入远端 URL 则留空壳；若加 `--real`，优先按 `origin` 干净克隆独立实仓进 `my-platform/services/core/order-svc`（无远端时从本机路径克隆）。
  4. 开发者执行 `bulk uninstall --yes`：核验并仅删除指向 `~/.bulk/` 的宿主技能软链与 bin 软链，随后移除 `~/.bulk/`，用户已创建的 `my-platform` 目录与宿主工具内其他技能均毫发无损。
- **核心流程图**：
  ```mermaid
  flowchart TD
    I["node ./install.mjs"] --> B1["安装 runtime → ~/.bulk/app/<br/>写入 ~/.bulk/bin/bulk (+ bulk.cmd)"]
    B1 --> B2["复制 skills/repo-bulk/ → ~/.bulk/skills/repo-bulk/"]
    B2 --> B3{"检测 ~/.codex / ~/.gemini / ~/.zcode"}
    B3 -->|存在且目标安全| B4["创建技能软链并记入 install-manifest.yaml"]
    B3 -->|不存在或存在非本工具冲突| B5["跳过并明确提示"]
    C["bulk create [./]<目录>"] --> C1{"全局注册表名称唯一?"}
    C1 -->|冲突| C2["硬失败退出 1 (零落盘)"]
    C1 -->|唯一| C3["初始化无脚本副本项目集 + 登记 ~/.bulk/workspaces.yaml"]
  ```
- **决策表**：

| 命令 / 输入 | 条件 | 处置 | 退出码 |
|---|---|---|---|
| `node ./install.mjs` | 宿主工具已存在非本工具同名目录/软链 | 跳过告警、绝不覆盖 | 0 |
| `bulk create ./foo` | `foo` 已在全局注册表存在 | 拒绝创建、不建目录 | 1 |
| `bulk add <url\|path>` | 未传 `--light` 也未传 `--real` | 默认 `--light`（远端 URL 留空壳；本机工作树路径建零侵入目录软链，详见 `2026-12-23-light-local-symlink-lean-change-spec.md`） | 0 |
| `bulk add <url\|path> --light --real` | 两参数互斥 | 报错拒绝 | 1 |
| `bulk add <本地路径> --real` | 有 `origin` / 无 `origin` | 按 `origin` 干净克隆 / 按本地路径克隆（均不动原目录） | 0 |
| `bulk -w <名> nav` | 在任意目录执行 | 查 `~/.bulk/workspaces.yaml` 解析真实路径执行 | 0 |
| `bulk uninstall` | 非交互无 `--yes` / 带 `--yes` | 仅打印卸载计划退出 0 / 执行安全卸载 | 0 |

## 1. 范围

- **本仓库做什么**：
  1. 将 CLI 源码从 `.bulk/scripts/` 迁至仓库根 `cli/`（`cli/bulk.mjs`、`cli/lib/*.mjs`），测试从 `.bulk/test/` 迁至仓库根 `test/`，CI 模板从 `.bulk/ci-templates/` 迁至 `ci-templates/`；仓库根新增零依赖 `install.mjs` 安装/卸载器。
  2. 新增 `cli/lib/global.mjs`：管理 `BULK_HOME`（默认 `~/.bulk`）、全局注册表 `workspaces.yaml`（增删查、名称冲突校验、按名/路径解析）、安装清单 `install-manifest.yaml`、宿主工具（Codex / Antigravity / ZCode）自动探测与软链管理、`createWorkspaceProject`、`uninstallGlobalBulk`。
  3. 升级 `cli/bulk.mjs` 与 `cli/lib/sync.mjs`：
     - 新增命令：`create [./]<项目集仓库> [--name <全局名>]`、`list`、`unregister <名称>`、`uninstall [--yes] [--dry-run]`；
     - 全局选项：`-w <项目集名|路径>` / `--workspace <项目集名|路径>`；
     - `findWorkspaceRoot` 改为向上查找 `.bulk/config.yaml`（适配无 `.bulk/scripts/` 的新建工作区）；
     - `add` 支持本机项目路径或 Git 地址、默认 `--light`、显式 `--real`（与 `--light` 互斥）、本机路径优先按 `origin` 干净克隆进项目集、不改原目录；
     - 更新 `post-merge` hook 为调用全局 `bulk refresh --quiet`（带 `~/.bulk/bin/bulk` 兜底）。
  4. 按 `skill-principle` 建设路径维护 `skills/repo-bulk/`（`SKILL.md`、`references/commands.md`、`references/collaboration.md`、`references/install.md`），提供清晰触发 description、工作流、L1/L2/L3 多仓协作原则与权限安全红线、案例、异常处理与失败驱动安装说明。
  5. 新增仓库根 `README.md`（快速安装、建集、纳管、日常同步、校验门控、跨目录使用、卸载与排错）。
  6. 同步更新 `AGENTS.md`、`docs/ARCHITECTURE.md`、`docs/REQUIREMENTS.md`、`engineering-context/` 卡片与 `probe-set.md`、`CHANGELOG.md` `## 未发布`，并编写覆盖全部新增与既有功能的全量测试套件。
- **不做什么**：
  - 不引入 `package.json` 或任何追踪态 `.json` 文件，不引入第三方 npm 依赖。
  - 不向 `bulk create` 新建的工作区拷贝任何脚本文件。
  - 不覆盖宿主工具技能目录里既有的真实目录或指向外部的软链。
  - `bulk uninstall` 绝不删除用户创建的任何项目集工作区目录。
- **既有系统清单**：
  - `.bulk/scripts/bulk.mjs` 与 `.bulk/scripts/lib/*.mjs` — 迁移重构至 `cli/`，原路径删除并记入卡片陷阱项。
  - `.bulk/test/*.test.mjs` — 迁移并扩展至 `test/`，原路径删除。
  - `.bulk/ci-templates/*` — 迁移至 `ci-templates/`，更新内含命令为全局 `bulk`，原路径删除。
  - `.bulk/hooks/post-merge` — 改为调用全局 `bulk refresh --quiet`。
  - `AGENTS.md`、`docs/ARCHITECTURE.md`、`docs/REQUIREMENTS.md`、`engineering-context/cards/repo_bulk*.md`、`engineering-context/probe-set.md` — 同步路径与命令口径。

### 1.1 功能需求

| 编号 | 需求 |
|---|---|
| FR-001 | 提供零依赖全局安装器 `install.mjs`，将 CLI 运行时安装到 `$BULK_HOME/app/`（默认 `~/.bulk/app/`）、在 `$BULK_HOME/bin/` 生成可执行入口 `bulk`（及 Windows `bulk.cmd`）、将 `skills/repo-bulk/` 复制到 `$BULK_HOME/skills/repo-bulk/`，写入 `install-manifest.yaml`；并在存在可写且未冲突的用户 PATH bin 目录时可选软链 `bulk`（绝不覆盖其他工具的同名 `bulk`），否则打印 PATH 配置指引 |
| FR-002 | 安装器在 `$BULK_HOME/skills/repo-bulk/` 就绪后 MUST 自动检测本机 Codex（`~/.codex`）、Antigravity（`~/.gemini` 或 `~/.gemini/config`）、ZCode（`~/.zcode`）是否存在，对已安装的工具自动在对应用户级技能目录创建指向 `$BULK_HOME/skills/repo-bulk` 的目录软链（Windows 使用 junction）；已指向本目标幂等跳过，已存在非本工具目录或外部软链告警跳过绝不覆盖，未安装工具跳过 |
| FR-003 | 新增 `bulk create [./]<项目集仓库> [--name <全局名>]`：校验全局项目集名称合法且与 `$BULK_HOME/workspaces.yaml` 无冲突（冲突硬失败、零落盘）；创建不含 `.bulk/scripts/` 副本的标准 `repo_bulk` 工作区（含 `.gitignore`、极简声明与项目全局记忆骨架 `AGENTS.md`、`docs/`、`CHANGELOG.md`、`.bulk/` 元数据与调用全局 `bulk` 的 `post-merge` hook，按需 `git init -b main`）并写入全局注册表 |
| FR-004 | 新增全局注册表管理命令 `bulk list`（列全部已登记项目集名、路径、状态）与 `bulk unregister <名称>`（仅注销全局登记，不动磁盘目录）；全局支持 `-w <名称\|路径>` / `--workspace <名称\|路径>`：优先按全局注册名解析路径，未传时从 cwd 向上探测 `.bulk/config.yaml` |
| FR-005 | 升级 `bulk add <项目本机路径\|项目git地址> [--branch <分支>] [--light \| --real] [--group <组>] [--id <ID>] [--transitional] [--no-cascade]`：默认启用 `--light`（远端 URL 与本地裸仓仅提取双文件留空壳；本机 Git 工作树路径创建指向原目录的零侵入目录软链并本地提取双文件，重复传本机路径可将已有空壳就地升级为软链）；`--light` 与 `--real` 同传报错拒绝；传入本机 Git 仓库路径时自动读取其 `origin`（无远端则取本机路径）与目标分支且绝不改动原目录 |
| FR-006 | `bulk add ... --real` MUST 将实体标记为非轻量并立即拉取实体仓库到项目集目录：输入为本机路径且存在 `origin` 时优先按 `origin` 干净克隆进项目集（无远端时从本机路径克隆），输入为 Git 地址时按该地址克隆，均不触碰原本地目录并正确挂载 `.bulk` 软链与 `.git/info/exclude`；既有 `pull --materialize --entity <id>` 仍可将轻量实体转为真实仓 |
| FR-007 | 新增全局卸载能力（`bulk uninstall [--yes] [--dry-run]` 与 `node ./install.mjs --uninstall [--yes] [--dry-run]`）：非交互无 `--yes` 或 `--dry-run` 仅打印卸载清单安全退出；确认后仅删除经 `lstatSync` 核验且指向 `$BULK_HOME/` 内部的宿主技能软链与 bin 软链，再移除 `$BULK_HOME/`，绝不删除用户项目集目录及其他技能 |
| FR-008 | 按 `skill-principle` 维护 `skills/repo-bulk/`（`SKILL.md`、`references/commands.md`、`references/collaboration.md`、`references/install.md`），含合规 frontmatter（`name: repo-bulk`、`metadata.version`、含 what/when/排除子句的 `description`）、工作流、L1/L2/L3 多仓协作与安全红线、案例、异常处理与失败驱动安装说明 |
| FR-009 | 仓库根新增面向人类的 `README.md` 完整用法说明；同步更新 `AGENTS.md`、`docs/`、`engineering-context/` 卡片与探针集、`ci-templates/`、`CHANGELOG.md` `## 未发布`（含不兼容变更说明），并保持零 `.json` 追踪文件、替换清单 100% 核销与全量测试通过 |

## 2. 数据模型 / 数据结构

### 2.1 `~/.bulk/workspaces.yaml`

```yaml
version: 1
workspaces:
  - name: my-platform
    path: /Users/dev/my-platform
    created_at: 2026-12-22T14:00:00Z
```

### 2.2 `~/.bulk/install-manifest.yaml`

```yaml
version: 1
bulk_version: 1.0.0
installed_at: 2026-12-22T14:00:00Z
bulk_home: /Users/dev/.bulk
skill_links:
  - tool: codex
    link: /Users/dev/.codex/skills/repo-bulk
    target: /Users/dev/.bulk/skills/repo-bulk
bin_links: []
```

## 3. 接口契约

| 命令 / 入口 | 参数 | 行为 | 退出码 |
|---|---|---|---|
| `node ./install.mjs` | `[--home <dir>] [--no-bin-link] [--dry-run] [--uninstall [--yes]]` | 安装到 `$BULK_HOME` 并自动软链技能至已检测的 Codex/Antigravity/ZCode；`--uninstall` 执行安全卸载 | 0 / 1 |
| `bulk create [./]<目录>` | `[--name <全局名>]` | 全局名冲突校验 → 初始化无脚本项目集 → 注册至 `workspaces.yaml` | 0 / 1 |
| `bulk list` | — | 打印全局已注册项目集清单（名称、路径、目录存在性） | 0 |
| `bulk unregister <名称>` | 全局项目集名称 | 从 `workspaces.yaml` 移除登记，不删磁盘目录 | 0 / 1 |
| `bulk uninstall` | `[--yes] [--dry-run]` | 预览或安全卸载 `$BULK_HOME` 与受管软链 | 0 / 1 |
| `bulk [-w <名\|路径>] <子命令>` | 任意既有子命令 | 优先按全局名解析工作区，支持全量既有 `group`/`add`/`remove`/`archive`/`pull`/`push`/`refresh`/`validate`/`nav`/`export-deps-draft` | 0 / 1 |

## 4–6. 核心逻辑与安全不变量

```
Invariant 1: 全局安装/卸载隔离与防误删
- 强制机制：所有路径基于 resolveBulkHome()（优先 BULK_HOME 环境变量，默认 ~/.bulk），测试使用 worktree .tmp/ 下的假 HOME 与 BULK_HOME；卸载前用 lstatSync + realpath/readlink 核验软链确指向 BULK_HOME 内才删，永不删除 workspaces.yaml 中记录的工作区路径
- 违反时：测试判红阻断合并

Invariant 2: 全局项目集名称唯一
- 强制机制：createWorkspaceProject 写入前校验 name 在 workspaces.yaml 唯一（大小写敏感精确匹配 + 路径去重），冲突即抛错退出 1 且不创建目标目录
- 违反时：单测判红阻断合并

Invariant 3: bulk add <本机路径> 对原本地仓只读零修改
- 强制机制：仅对原本地仓执行只读 git 命令（remote get-url / symbolic-ref / ls-tree / show / clone），绝不向原本地仓写入 .bulk 软链、.git/info/exclude 或任何文件
- 违反时：单测对比原本地仓文件与 git status 判红阻断

Invariant 4: 追踪态零 .json 文件 + 零外部依赖
- 强制机制：测试断言 git ls-files '*.json' 为空，且全仓源码仅 import node:* 内置模块
- 违反时：测试判红阻断合并
```

## 7. 可观测性

安装与卸载输出清晰逐项清单（安装目录、技能路径、每个宿主工具的「已软链 / 已存在跳过 / 冲突跳过 / 未检测到跳过」、PATH 配置状态）；`bulk list` 清晰标注路径失效项。

## 8. 兼容性 / 迁移

### 8.1 兼容取舍决策（用户拍板，MUST）

| 被改变的既有行为 | 谁在依赖它 | 用户决定 | 到期日 | 到期动作 | 确认时间 | 拍板人 |
|---|---|---|---|---|---|---|
| 新建项目集自带 `.bulk/scripts/bulk.mjs` 本地脚本副本 | 之前通过 `node .bulk/scripts/bulk.mjs` 调用的流程与钩子 | **不兼容**（新建项目集不再拷贝脚本，统一由全局 `bulk` 命令驱动；工具源码迁至本仓 `cli/`） | — | — | 2026-12-22 | weidwonder |
| `bulk add` 默认为非轻量实体（后续 `pull` 自动克隆源码） | 既有 `add` 命令调用方与测试 | **不兼容**（默认改为 `--light` 仅拉元信息，显式加 `--real` 才拉取实体仓，或后续 `pull --materialize` 转真实仓） | — | — | 2026-12-22 | weidwonder |

### 8.2 替换清单（Replacement Ledger，MUST）

| 被取代物 | 类型 | 取代者 | 处置 | 保留理由 + 到期日 |
|---|---|---|---|---|
| `.bulk/scripts/` 目录及下属 10 个 `.mjs` 文件 | 目录与文件 | 仓库根 `cli/`（`cli/bulk.mjs` + `cli/lib/*.mjs`）+ 全局 `~/.bulk/bin/bulk` | 迁移并删除旧路径 | — |
| `.bulk/test/` 目录及下属测试文件 | 目录与文件 | 仓库根 `test/` | 迁移并删除旧路径 | — |
| `.bulk/ci-templates/` 目录 | 目录与文件 | 仓库根 `ci-templates/`（改用全局 `bulk`） | 迁移并删除旧路径 | — |
| `.bulk/hooks/post-merge` 调用 `node "$ROOT/.bulk/scripts/bulk.mjs"` | Hook 脚本 | 调用全局 `bulk refresh --quiet`（带 `~/.bulk/bin/bulk` 兜底） | 替换 | — |
| `add` 默认 `light: false` 行为 | CLI 默认语义 | 默认 `light: true`，显式 `--real` 置 `light: false` 并立即克隆 | 替换 | — |

## 11. 完成定义（Definition of Done）

| 编号 | 验收项 | 满足 |
|---|---|---|
| AC-001 | `node ./install.mjs` 在隔离 `HOME`/`BULK_HOME` 下正确安装 `~/.bulk/{app,bin,skills,install-manifest.yaml}`，对存在的 Codex/Antigravity/ZCode 创建软链、跳过未安装工具、不覆盖外部冲突目录/软链 | FR-001, FR-002 |
| AC-002 | `bulk create [./]<目录>` 建出无 `.bulk/scripts/` 的完整工作区并登记全局唯一名，重复名称硬失败零落盘 | FR-003 |
| AC-003 | `bulk list`、`bulk unregister` 与任意目录 `-w/--workspace <全局名>` 均正常生效，路径缺失给明确提示 | FR-004 |
| AC-004 | `bulk add` 默认 `--light`、`--light --real` 互斥报错、本机路径有 `origin` 时 `--real` 优先按 `origin` 克隆、无 `origin` 时按本机路径克隆、原本地目录零改动 | FR-005, FR-006 |
| AC-005 | `bulk uninstall` 与 `install.mjs --uninstall` 非交互无 `--yes` 仅预览，`--yes` 仅删除受管软链与 `$BULK_HOME`，保留用户项目集目录与非受管技能 | FR-007 |
| AC-006 | `skills/repo-bulk/` 符合 `skill-principle` 全部 P0/P1 原则（通过 S 轴评审） | FR-008 |
| AC-007 | `README.md`、`AGENTS.md`、`docs/`、`engineering-context/` 卡片与探针集、`ci-templates/`、`CHANGELOG.md` `## 未发布` 同步更新；替换清单 100% 核销；追踪态 0 `.json`；全量 `node --test test/*.test.mjs`、`ctx lint-cards`、`ctx probe` GREEN；代码评审门（A/B/C/D/S 五轴）P0/P1 清零 | FR-009 |

**覆盖自查**：FR-001..002: AC-001；FR-003: AC-002；FR-004: AC-003；FR-005..006: AC-004；FR-007: AC-005；FR-008: AC-006；FR-009: AC-007。

## 12. 待澄清点

无。

## 13. 过稿记录（MUST）

- 2026-12-23 ｜ 已定稿 ｜ 拍板人 weidwonder ｜ 认可范围、功能需求、不兼容取舍与验收口径，无意见
