---
name: repo-bulk
description: 通过全局 bulk 命令行管理大系统级多仓库项目集（repo_bulk），支持创建并全局注册项目集、维护嵌套仓库组、按本机路径或 Git 地址纳管子项目（默认轻量或实仓克隆）、执行跨仓同步/校验/升级影响面侦测与分层导航，以及统筹多仓 L3 协作与提供方先于消费方的合并闸。当用户要新建多仓项目集、查询或切换已注册项目集、往项目集加子项目、做多仓批量拉取推送、查跨仓依赖与架构漂移、排查上游不兼容升级影响面，或提到 repo_bulk / bulk create / bulk add / bulk nav / bulk validate / multi-repo workspace 时使用。不用于单个仓库内部的需求落地、编码或代码评审（交给 dw-workflow），不用于生成单文件架构拓扑网页图（交给 agentic-topology），也不用于管理未纳入 repo_bulk 的独立 Git 仓库。
metadata:
  version: "1.0.0"
---

# repo-bulk — 多仓库项目集操作指引

> **默认前提**：本机已全局安装 `bulk` 命令（位于 `$BULK_HOME/bin/bulk`，默认 `~/.bulk/bin/bulk`，Windows 为 `%USERPROFILE%\.bulk\bin\bulk.cmd`），可直接执行；`bulk` 复用本机既有 Git 认证，无需额外登录或凭证文件。仅当执行 `bulk` 报命令不存在或运行时缺失时，才按下方路由表阅读安装文档。

## 定位与职责边界

- **负责**：使用全局 `bulk` CLI 创建、注册、组织、同步、校验与导航多仓库项目集（`repo_bulk` 工作区），并在跨仓任务中按 L3 协作规则协调上下游边界与合并顺序。
- **不负责**：
  - 单个子仓库内部的 PRD、技术方案、编码实现与单仓评审 → 交给 `dw-workflow`（在目标子项目目录内运行）；
  - 将 Agentic 编排渲染成单文件架构拓扑图 → 交给 `agentic-topology`；
  - 管理未纳入项目集的普通独立 Git 仓库。

## 参考文档路由与事实归属

| 文档 | 事实归属 | 读取条件 |
|---|---|---|
| [命令与参数参考](references/commands.md) | 全部 `bulk` 子命令语法、选项、退出码与 CI 集成示例 | 需要查具体子命令参数、门控选项或退出码时阅读 |
| [多仓协作原则、目录布局与安全红线](references/collaboration.md) | 项目集目录与三种实体形态、L1/L2/L3 组织分级、专家边界、上下行交接模板、跨仓合并闸与权限/脱敏安全红线 | 需要统筹跨多仓协同开发（场景 C / L3）、编写上下行交接包、按拓扑序放行合并闸，或核对目录布局与安全红线时阅读 |
| [跨平台安装与卸载](references/install.md) | macOS / Linux / Windows 安装布局、`BULK_HOME` 优先级、宿主软链探测、版本对齐、PATH 配置与安全卸载 | **仅当**执行 `bulk` 报命令不存在、运行时缺失、版本不对齐，或用户明确要求安装/修复软链/卸载时阅读 |

## 场景入口路由

先判断当前请求属于哪类场景，仅执行对应路径，避免做多余步骤：

| 场景 | 适用操作 | 执行路径 |
|---|---|---|
| **A · 全局生命周期与新建** | `bulk create` / `list` / `unregister` / `uninstall` | 直接在任意目录执行（不要求位于既有项目集，也无需先跑 `nav`）；其中 `unregister` 与 `uninstall --yes` 先预览并向用户确认 |
| **B · 既有项目集操作** | 查依赖架构、`add` / `group` / `remove` / `pull` / `push` / `refresh` / `validate` | 走下方「既有项目集工作流（第 1～4 步）」 |
| **C · 跨多仓协同开发/升级（L3）** | 跨越多个子项目的接口变更、上下游联动研发或破坏性升级 | 先走第 1～4 步摸清影响面，再按第 5 步执行总控拆解与提供方先于消费方的合并闸 |

## 既有项目集工作流

### 第 1 步：定位目标项目集
- **输入**：当前工作目录或用户提到的项目集名称/路径。
- **动作**：若已在项目集目录内（含 `.bulk/config.yaml`），直接执行 `bulk ...`；若在目录外，先执行 `bulk list` 查全局注册名，后续命令加 `-w <全局名>`（或 `-w <路径>`）。
- **完成判据**：目标项目集已明确且可响应 `bulk nav`；若命令未找到，转读 [跨平台安装与卸载](references/install.md)。

### 第 2 步：读取全局记忆、架构真相源与总索引（Layer 1）
- **输入**：已定位的项目集。
- **动作**：阅读工作区 `AGENTS.md`（本项目全局记忆与跨仓约定）与 `docs/ARCHITECTURE.md`（顶层架构与「预期项目间依赖表」），运行 `bulk nav` 获取按嵌套组汇总的一句话定位、版本、扇入/扇出与漂移状态。
- **完成判据**：掌握全局业务背景、架构分层与实体清单，无需通读所有子仓源码。

### 第 3 步：按需下钻 1～2 跳明细（Layer 2）
- **输入**：本次任务关心的实体 ID、组路径或接口关键词。
- **动作**：运行 `bulk nav <实体ID|组路径|关键词>` 读取完整集中定位卡（≤5,000 字符）、1～2 跳上下游依赖与最近不兼容变更摘要。
- **完成判据**：已明确受影响的上下游实体范围与版本锁定状态。

### 第 4 步：执行纳管、同步或程序化校验
- **输入**：具体变更意图（加仓、分组、同步或校验）。
- **动作**：
  - 加仓：`bulk add <本机路径|git-url> [--group <组>]` 默认以 `--light` 登记（远端 URL 留空壳；本机路径直接创建指向原目录的目录软链且零侵入原目录，不写 `.bulk` 或 `.git/info/exclude`，对已有空壳传同一仓库本机路径执行 `bulk add <本机路径>` 可就地升级为软链）；需要独立克隆完整源码时显式传 `--real`（本机仓优先按 `origin` 干净克隆，无远端从本机路径克隆，不动原目录）。
  - 同步与校验：`bulk pull` / `bulk refresh` / `bulk validate`；跨仓兼容评估用 `bulk validate --upstream-impact <上游>` 与 `bulk validate --check-upgrade <下游> --upstream <上游>`。
  - **摘要刷新前提**：每当任一子项目修改了 `engineering-context/dependencies/*.md` 或 `CHANGELOG.md` 后，**先运行 `bulk refresh`** 同步脱敏摘要，再运行 `bulk nav` 或 `bulk validate --upstream-impact` 读取最新依赖图。
  - **写操作护栏**：执行 `bulk push --yes`、`bulk remove <id>`、`bulk unregister <名>` 或 `bulk uninstall --yes` 前，先以只读/预检模式（如 `bulk push` 无 `--yes`、`bulk uninstall --dry-run`）向用户展示影响清单并获得明确确认。
- **完成判据**：目标命令退出码为 0，或已定位全部阻断项。

### 第 5 步：跨仓任务协作与合并闸（仅场景 C）
- **输入**：涉及多个子项目联动的开发/升级任务。
- **动作**：先读 [多仓协作原则、目录布局与安全红线](references/collaboration.md) 获取 L1/L2/L3 分级、边界约束与上下行交接模板，再按三步执行：
  1. 在项目集根担任总控：拆解上下游边界，按模板向各子项目输出下行任务包，不越界直接大改多个子仓内部源码。
  2. 落到单个子项目编码时，以该子项目目录为根启动独立宿主会话（若宿主不支持直接拉起，输出下行任务包请用户在该目录新开会话），让子仓按自身流程完成开发、测试与单仓评审，并停留在任务分支 / worktree 或 Draft PR。
  3. 全部关联子项目回报就绪、执行 `bulk refresh` 且 `bulk validate` / `--check-upgrade` 通过后，按**提供方先于消费方**的拓扑顺序放行合并。
- **完成判据**：跨仓契约校验通过，所有相关子仓按拓扑序完成合入并执行 `bulk refresh` 刷新摘要。

## 核心禁区（严守边界）

- **不手改派生状态**：绝不手工编辑 `.bulk/summary.yaml`、`.bulk/STATUS.md`、`.bulk/.local/state.yaml`；需要更新时统一运行 `bulk refresh` 或 `bulk pull`。
- **不横向互启子仓**：单个子项目专家会话绝不直接横向启动其他子项目的专家会话；需上下游配合时回报项目集总控统一调度。
- **不写明文凭据**：绝不将含明文账号、密码或 Token 的仓库地址写入 `.bulk/registry.yaml` 或任何依赖声明文件。

## 端到端案例

### 案例 1：新建项目集并纳管本机服务与轻量上游（场景 A → B）
- **输入**：用户在 `~/work` 要求新建项目集 `shop-suite`，把本机已有项目 `~/code/order-svc` 完整拉入 `services/core` 组，并把远端 `https://git.example.com/org/pay-sdk.git` 轻量挂入 `libs` 组。
- **关键动作**：
  1. `bulk create ./shop-suite` → 创建仅含元信息与文档的项目集并全局注册 `shop-suite`。
  2. `bulk -w shop-suite add ~/code/order-svc --group services/core --real` → 读取其 `origin` 干净克隆进 `shop-suite/services/core/order-svc`，原 `~/code/order-svc` 零改动。
  3. `bulk -w shop-suite add https://git.example.com/org/pay-sdk.git --group libs` → 默认 `--light`，仅提取 `dependencies/*.md` 与 `CHANGELOG.md`，留空壳不拉源码。
  4. `bulk -w shop-suite nav` → 确认两个实体的组别、版本与扇入/扇出关系。
- **产出**：`shop-suite` 全局可寻址、双仓元数据与定位卡骨架已就绪。

### 案例 2：上游破坏性改动前的跨仓影响面排查（场景 B）
- **输入**：计划对 `shop-suite` 中 `pay-sdk` 的 `charge()` 接口做不兼容变更，需先评估全部下游影响并预演升级。
- **关键动作**：
  1. `bulk -w shop-suite validate --upstream-impact pay-sdk` → 列出所有依赖 `pay-sdk` 的下游实体、锁定版本、允许范围与接口清单。
  2. `bulk -w shop-suite validate --check-upgrade order-svc --upstream pay-sdk --target 未发布` → 结合 `order-svc` 本地调用点输出命中的文件与行号及迁移提示。
- **产出**：拿到完整下游影响表与精确调用点清单，供决策兼容窗口与多仓协调顺序。

## 异常排查

| 症状 | 常见原因 | 解法 |
|---|---|---|
| `command not found: bulk` | 未安装或 `$BULK_HOME/bin` 不在 `PATH` | 先尝试 `${BULK_HOME:-$HOME/.bulk}/bin/bulk`（Windows 用 `%USERPROFILE%\.bulk\bin\bulk.cmd`）；若仍不存在，读 [跨平台安装与卸载](references/install.md) |
| `未定位到 repo_bulk 工作区` | 当前目录不在项目集内且未传 `-w` | 运行 `bulk list` 查名称，改用 `bulk -w <全局名> <命令>` |
| `全局项目集 "..." 登记路径已缺失` | 曾手工删除或移动项目集目录 | 运行 `bulk unregister <全局名>` 清理失效登记 |
| `全局项目集名称 "..." 已存在` | 与 `workspaces.yaml` 重名 | 更换目标目录名或加 `--name <唯一名>`，或先 `bulk unregister <旧名>` |
| `bulk add` 后远端仓没有源码只有 `.bulk` 软链 | `add` 默认启用 `--light`（远端 URL 建空壳；本机路径建指向原目录的软链） | 对已登记空壳执行 `bulk add <本机路径>`（`origin` 与分支须匹配，非默认分支加 `--branch`）可就地升级为软链，或执行 `bulk pull --entity <ID> --materialize` 拉取独立实仓（首次登记时可直接加 `--real`） |
| `--light 与 --real 参数互斥` | 同时传入了两个模式开关 | 按需仅保留其一 |
| `group move` 报错阻止移动 | 目标子仓存在未提交改动或活跃 worktree | 在该子仓提交/清理改动并移除多余 worktree 后重试 |
| `add` 报无权限空壳 / `pull` 跳过某实体 | 本机 Git 账号无该仓访问权限 | 属正常按权限降级；本机状态仅记 `.bulk/.local/state.yaml`，共享摘要不受损，直接通过 `bulk nav` 查摘要即可 |
| `validate` 报架构漂移告警 | 实际依赖与 `docs/ARCHITECTURE.md` 预期表不一致 | 运行 `bulk export-deps-draft` 生成草稿，人工审校后更新 `docs/ARCHITECTURE.md` |
