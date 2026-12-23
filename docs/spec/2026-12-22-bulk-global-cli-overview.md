---
lifecycle: active
superseded_by: ''
archived: ''
last_confirmed: '2026-12-23'
authority_refs:
  - 'bulk 全局安装形态（~/.bulk/{app,bin,skills,workspaces.yaml,install-manifest.yaml}）与 Codex / Antigravity / ZCode 自动软链发现边界'
  - '全局项目集创建（bulk create）、全局唯一名称注册表与 -w/--workspace <名|路径> 跨目录定位契约（AGENTS.md 精简与协作归口修订见 2026-12-23-slim-workspace-agents-md-lean-change-spec.md）'
  - 'bulk add 默认 --light、显式 --real 与本机路径输入解析契约（本机路径默认 --light 软链修订见 2026-12-23-light-local-symlink-lean-change-spec.md）'
  - 'dw-system 跨仓触发入口升级为全局 bulk 命令与自动单仓降级契约'
---

# bulk_全局命令行与技能分发_00_Overview_顶层架构

> 本文按 RFC 2119 解释 MUST / MUST NOT / SHOULD / MAY 关键词。
> 大架构与 4 项核心取舍已于 2026-12-22 经拍板人 `weidwonder` 确认。

## 0. 用户确认摘要（业务语言）

- **业务目标**：将 `repo_bulk` 从「每个项目集目录自带脚本」升级为「全局安装的 `bulk` 命令行 + 全局项目集注册表 + 全局附带 Agent 技能」，支持 `bulk create` 一键创建并全局注册项目集、支持 `bulk add` 传入本机路径或 Git 地址并默认轻量模式（`--light`）、显式 `--real` 克隆实体仓、以及安全干净的全局 `bulk uninstall` 卸载。
- **参与角色**：AI Agent（通过自动软链至 Codex / Antigravity / ZCode 的 `repo-bulk` 技能学习如何操作 `bulk` 工作区）、架构师与开发者（在任意目录直接用 `bulk` 创建、管理和校验项目集）。
- **主流程变化**：新建项目集不再拷贝本地脚本副本；安装器把命令与技能统一装到 `~/.bulk/` 并自动软链技能到已安装的宿主工具；任意目录可通过项目集全局名操作，无需先切换目录；`bulk add` 默认轻量、按需 `--real`。
- **职责边界**：`repo_bulk` 负责全局 CLI、安装/卸载器、全局注册表、`repo-bulk` Agent 技能与纯程序化多仓引擎；`dw-system` 负责单仓流程与调用全局 `bulk` 的跨仓触发指引（未安装时自动降级单仓）。
- **主要风险与兜底**：`add` 默认改为 `--light` 属不兼容变更，记录进 `CHANGELOG.md` `不兼容` 并支持 `--real` 及 `pull --materialize`；卸载仅移除 `~/.bulk/` 与经核验指向 `~/.bulk/` 的软链，绝不触碰用户项目集仓库与其他技能。
- **明确不做**：不引入第三方 npm 依赖或追踪态 `.json` 文件、不内嵌 AI 能力、不造外部 Agent 启动器、不覆盖已有同名非本工具软链/目录、不在卸载时删除用户创建的项目集目录。
- **确认状态**：大架构与 4 项核心取舍已确认（2026-12-22，拍板人 `weidwonder`）。

## 1. 术语表

| 术语 | 含义 |
|---|---|
| `BULK_HOME` | 全局安装根目录，默认 `~/.bulk/`（测试或隔离环境可通过环境变量 `BULK_HOME` 覆盖） |
| 全局项目集注册表 | `~/.bulk/workspaces.yaml`，维护全局唯一的「项目集名称 ↔ 本地工作区绝对路径」映射 |
| 宿主技能目录 | 本机已安装的 Codex (`~/.codex/skills/`)、Antigravity (`~/.gemini/config/skills/`)、ZCode (`~/.zcode/skills/`) 用户级技能目录 |
| `repo-bulk` 技能 | 随全局安装落于 `~/.bulk/skills/repo-bulk/` 并软链至宿主技能目录的 Agent 使用指引技能 |

## 2. 问题陈述

既有 v1 形态要求每次通过 `node .bulk/scripts/bulk.mjs` 在项目集目录内执行命令，缺少 `create` 初始化命令、无法全局安装与跨目录按名定位、缺少配套 Agent 技能引导，且 `add` 默认非轻量且不支持直接传入本机项目路径，导致日常新建与接入成本偏高。

## 3. 目标 / 非目标

- **目标**：
  1. `repo_bulk` 提供零依赖全局安装器（`install.mjs`）与卸载命令（`bulk uninstall` / `install.mjs --uninstall`），统一安装至 `~/.bulk/{app,bin,skills}` 并自动探测 Codex / Antigravity / ZCode 创建技能软链。
  2. 新增 `bulk create [./]<项目集目录>`、`bulk list`、`bulk unregister <名称>`，维护全局唯一名称注册表，支持任意目录通过 `-w/--workspace <名称|路径>` 直达。
  3. 升级 `bulk add` 支持本机项目路径或 Git 地址、默认 `--light`、显式 `--real`（本机路径优先按 `origin` 干净克隆进项目集，无远端再从本机路径克隆，不动原目录）。
  4. 新增遵循 `skill-principle` 的 `skills/repo-bulk/` 技能包与面向人类的 `README.md` 用法说明。
  5. 同步更新 `dw-system` 的跨仓触发指引为优先调用全局 `bulk` 命令。
- **非目标**：
  1. 新建项目集不再拷贝 `.bulk/scripts/` 副本（拍板人选定 A1）。
  2. 不在 `repo_bulk` 追踪态引入 `package.json` 或任何 `.json` 文件。
  3. 不覆盖宿主工具目录中既有的非本工具目录或指向外部的软链。
  4. 卸载命令绝不删除用户创建的任何项目集工作区目录或子项目源码。

## 4. 系统边界（输入/输出）

- **输入**：`node ./install.mjs`（安装/卸载）、全局 `bulk` CLI 参数、`~/.bulk/workspaces.yaml`、各项目集 `.bulk/` 元数据与 `docs/ARCHITECTURE.md`、各子项目双文件。
- **输出**：`~/.bulk/{app,bin,skills,install-manifest.yaml,workspaces.yaml}`、宿主工具技能软链、新建项目集目录结构、确定性校验与导航输出。

## 5. 架构分层

```mermaid
flowchart TD
    INST["install.mjs (全局安装/卸载)"] --> HOME["~/.bulk/"]
    HOME --> BIN["~/.bulk/bin/bulk (+ bulk.cmd)"]
    HOME --> APP["~/.bulk/app/ (零依赖 CLI 引擎)"]
    HOME --> SK["~/.bulk/skills/repo-bulk/"]
    HOME --> REG["~/.bulk/workspaces.yaml (全局唯一名称注册表)"]
    SK -.->|自动探测并软链| H1["~/.codex/skills/repo-bulk"]
    SK -.->|自动探测并软链| H2["~/.gemini/config/skills/repo-bulk"]
    SK -.->|自动探测并软链| H3["~/.zcode/skills/repo-bulk"]
    BIN -->|create / list / unregister / -w <名>| WS["各独立项目集目录 (纯元信息+文档，无脚本副本)"]
    DW["dw-system 规则门"] -->|优先调用全局 bulk，失败自动降级| BIN
```

## 5.5 既有系统清单（穷举不判断）

| 既有模块 / 机制 | 从哪知道它的（cite 或 `文件:行`） | 本次可能怎么碰到 | 卡片补了吗 |
|---|---|---|---|
| `repo_bulk/.bulk/scripts/bulk.mjs` 与 `.bulk/scripts/lib/*.mjs` | `[cite: cards/repo_bulk/工作区与同步.md#权威实现与对外接口 @2026-12-22]`, `[cite: cards/repo_bulk/校验与导航.md#权威实现与对外接口 @2026-12-22]` | 迁至仓库根 `cli/bulk.mjs` 与 `cli/lib/*.mjs` 作为全局安装源，扩展 `create`/`list`/`unregister`/`uninstall` 与 `add --light/--real`/本机路径 | 已有卡片（本次刷卡并记旧路径进陷阱项） |
| `repo_bulk/.bulk/hooks/post-merge` | `.bulk/hooks/post-merge:1-6` | 改为调用全局 `bulk refresh --quiet`（带 `~/.bulk/bin/bulk` 兜底） | 已有卡片 |
| `repo_bulk/.bulk/test/*.test.mjs` | `.bulk/test/helpers.mjs:1-219` | 迁至仓库根 `test/`，新增全局安装/卸载、`create`/注册表冲突、`add` 默认 `--light` / `--real` / 本机路径、跨目录 `-w <名>` 与技能自检测试 | 已有卡片 |
| `dw-system` `代码事实纪律.md` §10.2 & `确认门.md` §兼容取舍确认门 | `dw-system/dw-system/skills/dw-code-facts/references/代码事实纪律.md:173-186`, `dw-workflow/references/确认门.md:10` | 将 `.bulk/scripts/bulk.mjs` 探测与调用升级为 `.bulk/config.yaml` + 全局 `bulk`（`~/.bulk/bin/bulk` 兜底），同步 `test/change-awareness.test.mjs` | 已有卡片 |

## 6. Project Map（改造点清单）

| 仓库/模块 | 改造分类 | 改动范围（只圈范围，不展开实现） | owner |
|---|---|---|---|
| `dw-system` | 🔧 修改 | `代码事实纪律.md` §10.2、`确认门.md` §兼容取舍确认门、`test/change-awareness.test.mjs`、`docs/REQUIREMENTS.md`、spec 与 `CHANGELOG.md` | weidwonder |
| `repo_bulk` | 🔧 重构 + 🆕 新增 | `install.mjs`（安装/卸载 + 自动软链 Codex/Antigravity/ZCode）；`cli/`（迁移并扩展 `create`/`list`/`unregister`/`uninstall`、全局注册表、`-w <名>`、`add` 默认 `--light`/`--real`/本机路径）；`skills/repo-bulk/`（按 `skill-principle` 新建技能）；`README.md`；`test/` 迁移与扩充；清理旧 `.bulk/scripts/` 与 `.bulk/test/` | weidwonder |

## 7. 模块边界表

| 模块 | Owns（权威于） | 不 Owns（别误以为它管） | 上游入口 | 下游输出 |
|---|---|---|---|---|
| `repo_bulk/install.mjs` 与 `cli/lib/global.mjs` | `~/.bulk/` 全局安装与卸载、宿主工具检测与技能软链管理、`~/.bulk/workspaces.yaml` 读写与名称唯一校验 | 用户项目集业务内容、宿主工具内部其他技能 | `node ./install.mjs`、`bulk uninstall`、`bulk create/list/unregister` | `~/.bulk/` 布局、宿主软链、全局注册表 |
| `repo_bulk/cli/` | 全部 `bulk` 子命令、双文件提取、安全同步、纯程序化校验与分层导航 | AI 推理、外部 Agent 启动 | 全局 `bulk` 命令 | 工作区变更、脱敏摘要、确定性退出码 |
| `repo_bulk/skills/repo-bulk/` | 面向 AI Agent 的 `bulk` 使用流程、命令参考、L1/L2/L3 多仓协作原则与安全红线、异常处理与失败驱动安装指导 | 单仓内部开发流程（归 `dw-workflow`） | 宿主工具自动加载技能 | Agent 规范使用 `bulk` 工作区 |
| `dw-system` 跨仓触发入口 | 单仓 `dw-workflow`/`dw-code-facts` 调用全局 `bulk` 的规范与单仓降级口径 | `bulk` CLI 具体实现 | 兼容取舍确认门、上游升级流程 | 调用 `bulk validate` 或自动降级单仓 |

## 8. 已定决策（locked-in）

| 决策名 | 方向 | 影响组件 |
|---|---|---|
| D1 新建项目集零脚本副本 | `bulk create` 不拷贝 `.bulk/scripts/`，统一由全局 `bulk` 驱动 | `repo_bulk` `create`、工作区探测、`dw-system` 触发入口 |
| D2 `add <本机路径> --real` 克隆策略 | 优先按本机仓 `origin` 干净克隆进项目集，无远端再从本机路径克隆，不动原目录 | `repo_bulk` `add` |
| D3 全局按名寻址交互 | 目录内默认当前项目集；目录外用 `-w`/`--workspace <项目集名|路径>`，配套 `list`/`unregister` | `repo_bulk` CLI 全局参数解析 |
| D4 `dw-system` 同步升级 | 同步将 `dw-system` 跨仓触发切换为优先调用全局 `bulk`（含 `~/.bulk/bin/bulk` 兜底与自动降级） | `dw-system` `确认门.md`、`代码事实纪律.md` |
| D5 `add` 默认模式切换 | `bulk add` 默认启用 `--light`，显式 `--real` 才拉取实体仓（不兼容变更） | `repo_bulk` `add`、`CHANGELOG.md`、测试 |

## 9. 通信契约（冻结到集成粒度）

- **全局安装路径契约**：`$BULK_HOME`（默认 `~/.bulk`）下固定 `bin/bulk`（Windows 另含 `bin/bulk.cmd`）、`app/`、`skills/repo-bulk/`、`workspaces.yaml`、`install-manifest.yaml`。
- **宿主工具探测与软链契约**：
  - Codex：`~/.codex` 存在 → `~/.codex/skills/repo-bulk` → `~/.bulk/skills/repo-bulk`
  - Antigravity：`~/.gemini` 或 `~/.gemini/config` 存在 → `~/.gemini/config/skills/repo-bulk` → `~/.bulk/skills/repo-bulk`
  - ZCode：`~/.zcode` 存在 → `~/.zcode/skills/repo-bulk` → `~/.bulk/skills/repo-bulk`
- **`dw-system` → `bulk` 跨仓触发契约**：
  - 检测当前目录或祖先目录存在 `.bulk/config.yaml`（或工作区通过 `-w` 可定位）；
  - 优先调用 `bulk validate --upstream-impact <当前实体>` / `bulk validate --check-upgrade <当前实体> --upstream <上游>`（`PATH` 中未找到 `bulk` 时尝试 `~/.bulk/bin/bulk`）；命令不可用或报错时自动降级单仓流程并说明原因。

## 10. 失败 / 降级模型

- 宿主目录已有同名非本工具目录或外部软链：安装器跳过并告警，不覆盖；卸载器只删指向 `~/.bulk/` 的软链。
- `PATH` 暂未包含 `~/.bulk/bin` 且无可写系统 bin 目录：安装仍成功，打印清晰 `PATH` 配置指引与 `~/.bulk/bin/bulk` 直调路径。
- 全局注册表中的某项目集目录已被手工删除：`bulk -w <名>` 给出清晰提示并指引 `bulk unregister <名>`；`bulk list` 标注「路径缺失」。
- `dw-system` 单仓未安装全局 `bulk`：自动降级单仓流程，不报错、不阻断。

## 11. 端到端不变量

1. `repo_bulk` 仓库追踪态保持零 `.json` 文件、零第三方 npm 依赖、零内置 AI。
2. 全局注册表 `~/.bulk/workspaces.yaml` 中项目集名称全局唯一；`bulk create` 遇冲突名称在落盘前硬失败。
3. `bulk uninstall` 绝不删除任何用户项目集目录，绝不删除非指向 `~/.bulk/` 的文件或软链。
4. `bulk add <本机路径>` 绝不修改原本地项目目录的任何文件或 git 状态。
5. 提供方 `dw-system` 与消费方 `repo_bulk` 均通过全量测试与多轴评审门（含 `repo_bulk` 新增的 S 轴 skill 原则评审）后按序合并。

## 12. 子文档路线

| 子 spec | 覆盖 | 状态 |
|---|---|---|
| `dw-system/docs/spec/2026-12-22-dw-system-bulk-global-cli-eng-spec.md` | `dw-system` 全局 `bulk` 触发口径与单仓降级更新 | 已过稿并实现 |
| `repo_bulk/docs/spec/2026-12-22-repo-bulk-global-cli-eng-spec.md` | `repo_bulk` 全局安装/卸载、`create`/注册表、`add --light/--real`/本机路径、`skills/repo-bulk/` 技能与 `README.md` | 已过稿并实现 |

## 13. 定稿核查小表（A/B 两道核查）

**A. 既有系统对照**：

| 既有系统/机制 | ①会经过/触发它？ | ②会被它挡在门外？ | ③需额外存/恢复数据？ | 结论 |
|---|---|---|---|---|
| `repo_bulk` 原 `.bulk/scripts/` 与 `.bulk/test/` | 会 | `engineering-context/cards/` 与 `probe-set.md` 引用旧路径会失准 | 否 | 迁至 `cli/` 与 `test/`，旧路径入替换清单与卡片陷阱项，同步刷卡与 `ARCHITECTURE.md` |
| `repo_bulk` 零 `.json` 追踪态红线 | 会 | 新增 `package.json` 会违反既有测试与红线 | 否 | 不建 `package.json`，用纯 Node `install.mjs` 落盘 `~/.bulk/bin/bulk` |
| `dw-system` `test/change-awareness.test.mjs` & `single-home.test.mjs` & `doc-budgets.test.mjs` | 会 | 旧测试断言 `.bulk/scripts/bulk.mjs` 字串会判红 | 否 | 同步更新 `change-awareness.test.mjs` 断言为全局 `bulk` 与 `.bulk/config.yaml` 探测 |
| `skill-principle` 3.x 安装原则 | 会 | 新技能无 `references/install.md` 或无失败驱动读取条件会被 S 轴拦下 | 否 | 严格按 `skill-principle` B1–B5 建 `skills/repo-bulk/`（`SKILL.md` + `references/commands.md` + `references/collaboration.md` + `references/install.md`） |

**B. 需求逐条覆盖矩阵**：

| 用户需求项 | ①覆盖位置 | ②隐患与保证层 | 处置 |
|---|---|---|---|
| `bulk create [./]<项目集仓库>` + 全局注册表 + 名称冲突校验 | `repo_bulk` spec FR-003, FR-004 | 重复名称覆盖旧登记 → 写入前查全局注册表硬拒 | 已覆盖 |
| 全局安装到 `~/.bulk/`（`bin` + `skills`） | `repo_bulk` spec FR-001 | 误覆盖非本工具 `bulk` → 仅建安全软链或提示 PATH | 已覆盖 |
| 自动检测 Codex / 反重力 / ZCode 并软链技能 | `repo_bulk` spec FR-002 | 误覆盖已有目录/外部软链 → 存在保护 + manifest 记录 | 已覆盖 |
| `bulk add <本机路径|git地址> [--branch] [--light(默认)|--real] [--group]` | `repo_bulk` spec FR-005, FR-006 | 污染原本地仓 / 同传 `--light --real` → 只读探测原仓 + 参数互斥报错 | 已覆盖 |
| 卸载命令 | `repo_bulk` spec FR-007 | 误删用户项目集或外部技能 → 仅删指向 `~/.bulk/` 软链与 `~/.bulk/` 本体 | 已覆盖 |
| 面向人类的用法说明 `README.md` + `dw-system` 对齐 | `repo_bulk` spec FR-009 + `dw-system` spec FR-001..003 | 文档与实际命令漂移 → 评审门忠实轴与文档轴校验 | 已覆盖 |

## 14. 开放问题

无（4 项业务与兼容取舍已全部由 `weidwonder` 拍板）。
