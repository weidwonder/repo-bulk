---
lifecycle: active
superseded_by: ''
archived: ''
last_confirmed: '2026-12-23'
authority_refs:
  - 'dw-system 与 repo_bulk 跨仓协同边界：dw-system 负责单项目默认入库、依赖声明与变更日志契约及 Spec 门触发入口；repo_bulk 负责大系统设计优先架构文档、集中定位卡、嵌套仓库组、纯程序化校验门控与按权限安全同步'
  - '子项目极简双文件提取契约：engineering-context/dependencies/*.md（仅顶层文件）与仓库根 CHANGELOG.md'
  - '多仓合并顺序契约：提供方 dw-system 先于消费方 repo_bulk 合并落地'
---

# repo_bulk_00_Overview_顶层架构

> 本文按 RFC 2119 解释 MUST / MUST NOT / SHOULD / MAY 关键词。
> 输入 PRD：`docs/spec/2026-12-22-repo-bulk-PRD.md`（已定稿，拍板人 `weidwonder`）。

## 0. 用户确认摘要（业务语言）

- **业务目标**：建成面向同一大系统多仓库集群的纯程序化元工作区 `repo_bulk`，并同步升级 `dw-system` 使其默认把项目文档与依赖声明纳入版本库、支持跨仓依赖元信息与 Spec 兼容反查触发，从而以设计优先的 Markdown 架构文档与集中定位卡消除多仓管理割裂，让 AI Agent 与架构师高效协同。
- **参与角色**：AI 研发与产品 Agent（含集群总控 Agent 与子项目专家 Agent，主要用户）、大系统架构师 / 研发与产品负责人（次要用户）。
- **主流程变化**：现状为各子项目分散管理、`dw-system` 默认忽略 `/docs/` 与 `/engineering-context/`、跨仓依赖与架构漂移无程序化校验；新流程为在 `repo_bulk` 以 `docs/ARCHITECTURE.md`（含固定预期依赖表）和 `.bulk/repos/<id>/profile.md`（≤5K 集中定位卡）先行定架构，按嵌套仓库组精准登记（`add`）并仅提取各子项目顶层依赖声明与 `CHANGELOG.md`，由纯程序化命令执行校验、按权限安全 `pull`/`push` 与分层导航，上游进 Spec 门时反查下游，下游升级时自主五步侦测。
- **职责边界**：`dw-system` 管单项目内部研发夹具与入库/依赖/变更日志契约；`repo_bulk` 管跨项目架构、嵌套分组、集中定位、纯程序化校验门控、按权限批量同步与集群多 Agent 协作原则陈述。双方均不越界接管对方职责。
- **业务影响**：`dw-system` 安装器对新项目默认不再忽略 `/docs/` 与 `/engineering-context/`（已记录过 `no` 的存量项目重装保持不变）；独立单仓未接入 `repo_bulk` 时 100% 向后兼容、静默降级。
- **主要风险与兜底**：存量老项目 `.gitignore` 仍忽略依赖目录时，校验器主动告警并允许设过渡降级标记平滑迁移；混合托管平台 CI 差异由 `repo_bulk` 定时刷新 + 三平台可选模板 + 本地/远端拒收识别保护分支兜底。
- **明确不做**：不内置 AI 能力、不做生成式网页架构图或 GUI、不自建外部 Agent 启动器运行时、不在子项目内保存定位文件、不做全盘本机目录扫描、不接入三平台 OpenAPI 查服务端分支保护、不做产品经理按分支藏代码。
- **确认状态**：已确认（2026-12-22，拍板人 `weidwonder`，PRD 定稿并授权全流程自动执行至完成）。

## 1. 术语表

| 术语 | 含义 |
|---|---|
| 实体（Entity） | 登记在 `repo_bulk` 中的一个子项目仓库及绑定分支实例，唯一键为 `(标准化仓库地址, 目标分支)` |
| 嵌套仓库组（Group） | `repo_bulk` 中用于逻辑归组的任意深度目录（如 `skills/common/`），目录即逻辑组 |
| 集中定位卡 | 存储在 `repo_bulk/.bulk/repos/<id>/profile.md` 的项目集视角角色描述，强校验 ≤5,000 字符且含「一句话定位」 |
| 双文件提取面 | `repo_bulk` 仅从子项目目标分支提取的两类文件：`engineering-context/dependencies/*.md`（仅顶层）与仓库根 `CHANGELOG.md` |
| 轻量元信息模式 | `add` 默认启用 `--light` 的实体（显式 `--real` 才拉取源码）：仅维护元信息与结构化摘要，日常 `pull` 不拉取源码（全局 CLI 修订见 `./2026-12-22-bulk-global-cli-overview.md`） |
| 架构漂移 | 子项目实际作用域内依赖边与 `repo_bulk/docs/ARCHITECTURE.md`「预期项目间依赖表」的差异（未声明依赖或缺失依赖） |
| 集群总控模式（L3） | `repo_bulk` 顶层由总控 Agent 统筹，落到子项目任务时以子项目目录为根直接 Launch 独立宿主 Agent 的协作原则 |

## 2. 问题陈述

单项目虽已有 `dw-system` 提供研发夹具，但多子系统构成的大系统缺少统一元工作区与设计优先架构真相源；`dw-system` 默认忽略 `/docs/` 与 `/engineering-context/` 阻碍跨仓提取；依赖声明缺少跨仓作用域、仓库地址、分支与允许版本范围字段；上下游缺乏纯程序化的架构漂移校验、Spec 门下游反查触发器与下游升级侦测；面向集群的多 Agent 协作缺少分级与跨仓合并闸原则。

## 3. 目标 / 非目标

- **目标**：
  1. `dw-system` 取消默认忽略 `/docs/` 与 `/engineering-context/`，扩展 `engineering-context/dependencies/*.md` 可选跨仓字段、补充 `0.x` SemVer 升位口径，并在 `确认门.md` 增加可选 `repo_bulk` 跨仓下游反查触发入口（无 `repo_bulk` 时优雅降级）。
  2. `repo_bulk` 复刻 `dw-system` 文档体系（含设计优先 `docs/ARCHITECTURE.md` 固定预期依赖表），重构 `cli/bulk.mjs`（经 `install.mjs` 全局安装为 `bulk`）为零依赖纯程序化工具，完整落地 `group` / `add` / `remove` / `archive` / `unarchive` / `pull` / `push` / `refresh` / `validate` / `nav` / `export-deps-draft` 及 `ci-templates/` 三平台 CI 模板，并在 `skills/repo-bulk/` 固化 L1/L2/L3 集群多 Agent 协作原则（修订见 `2026-12-23-slim-workspace-agents-md-lean-change-spec.md`）。
- **非目标**（与目标逐条对称）：
  1. 不改动 `dw-system` 的 `ctx` 单目录模型、`lint-cards` 基线规则、依赖仓事实卡子目录路径、`direct` 模式禁 AI 定版本号规则，不破坏任何未接入 `repo_bulk` 的独立单仓。
  2. 不在 `repo_bulk` 内嵌任何 AI/LLM 调用、不生成网页架构图、不造外部 Agent 启动器、不把定位卡写入子项目、不做全盘 `scan`、不接三平台 OpenAPI 查分支保护。

## 4. 系统边界（输入/输出）

- **输入**：架构师编写的 `repo_bulk/docs/ARCHITECTURE.md`（含预期依赖表）与 `.bulk/repos/<id>/profile.md`；各子项目目标分支的 `engineering-context/dependencies/*.md`（顶层）与 `CHANGELOG.md`；本地完整源码仓的构建清单（`package.json`/`go.mod`/`pyproject.toml`/`pom.xml`）及 `.gitignore`、`AGENTS.md` 配置块；外部 CLI 参数与环境变量。
- **输出**：`.bulk/registry.yaml`、`.bulk/summary.yaml`（统一脱敏摘要，零源码与零调用点）、`.bulk/STATUS.md`、本机隔离态 `.bulk/.local/state.yaml`；确定性终端/CI 报告与退出码（0 通过/告警、1 阻断）；`nav` 分层上下文文本；`export-deps-draft` 只读预期依赖表 Markdown 片段。

## 5. 架构分层

```mermaid
flowchart TD
    subgraph DW["dw-system (提供方 · 先合并)"]
        D1["install.mjs: 默认 docs-in-git=yes"]
        D2["dw-code-facts: 跨仓依赖可选字段 + 0.x SemVer 口径"]
        D3["dw-workflow 确认门: 可选 repo_bulk 下游反查触发"]
    end

    subgraph RB["repo_bulk (消费方 · 后合并)"]
        R1["设计真相源与技能层: docs/ARCHITECTURE.md (预期依赖表) + skills/repo-bulk/ (L1/L2/L3 原则)"]
        R2["集中元数据层: .bulk/config.yaml + registry.yaml + repos/<id>/profile.md (≤5K)"]
        R3["纯程序化引擎 (cli/bulk.mjs · 全局 bulk 命令, 零依赖 Node ≥20):<br/>group / add / remove / pull / push / refresh / validate / nav / export-deps-draft"]
        R4["双层隔离状态: 共享脱敏 .bulk/summary.yaml & STATUS.md vs 本机 .bulk/.local/state.yaml"]
        R5["CI 模板层: GitHub Actions / GitLab CI / Codeup Flow"]
    end

    DW -->|定义单仓文档入库与依赖/CHANGELOG契约| RB
    RB -->|仅提取顶层 dependencies/*.md 与 CHANGELOG.md| CHILD["各子项目仓库 (按嵌套组目录组织 / 无权限留空壳)"]
```

## 5.5 既有系统清单（穷举不判断）

| 既有模块 / 机制 | 从哪知道它的（cite 或 `文件:行`） | 本次可能怎么碰到 | 卡片补了吗 |
|---|---|---|---|
| `dw-system/install.mjs` docs 入库决策与 `.gitignore` 标记块 | `[cite: cards/dw-system/安装主干.md#权威实现与对外接口 @2026-12-20]`, `dw-system/install.mjs:153,468-469,905-918` | 将非交互与交互回车默认值由 `no` 改为 `yes`，同步文案与测试 | 已有卡片（本次刷 `cards/dw-system/安装主干.md`） |
| `dw-system` `代码事实纪律.md` §10.1 / §10.2 与 `dependency.md` / `commands.js` | `[cite: cards/dw-system/skill文档.md#权威实现与对外接口 @2026-12-20]`, `dw-code-facts/references/代码事实纪律.md:127-174`, `ctx/src/commands.js:466-498` | §10.1 补 `0.x` 不兼容升次版本；§10.2 与模板扩展可选跨仓字段并放宽定位元信息来源 | 已有卡片（本次核对并刷 `cards/dw-system/skill文档.md`） |
| `dw-system` `确认门.md` §兼容取舍确认门 | `[cite: cards/dw-system/skill文档.md#权威实现与对外接口 @2026-12-20]`, `dw-workflow/references/确认门.md:5-25` | 增补可选 `repo_bulk` 下游反查触发及无 `repo_bulk` 降级 | 已有卡片 |
| `dw-system` 机器闸测试套件 | `dw-system/test/AGENTS.md:29-67`, `test/install-and-doc-governance.test.mjs:536-607`, `test/change-awareness.test.mjs:1-205` | 更新 docs-in-git 默认值测试并新增跨仓契约测试；保持体积闸、单一家闸、交叉引用闸全绿 | 已有卡片 |
| `repo_bulk` 试验版 CLI 与目录（8 旧命令、`synced/`、`relations/`） | `repo_bulk/.bulk/scripts/bulk.mjs:1-71`, `repo_bulk/.bulk/relations/*`, `repo_bulk/.bulk/hooks/post-merge:1-6` | 废弃 `scan`/`hydrate`/`checkout`/`sync`/`locate`/`impact`/`doctor`、`synced/`、`relations/`；复用并演进零依赖 `yaml.mjs` 与 `git.mjs` | 本次新补 `repo_bulk/engineering-context/cards/repo_bulk/` |

## 6. Project Map（改造点清单）

| 仓库/模块 | 改造分类 | 改动范围（只圈范围，不展开实现） | owner |
|---|---|---|---|
| `dw-system` | 🔧 修改 | `install.mjs` 默认 `docs-in-git=yes`；`dw-code-facts` §10.1/§10.2 + `dependency.md` + `commands.js` stub；`dw-workflow/references/确认门.md`；文档/卡片/CHANGELOG/测试 | weidwonder |
| `repo_bulk` | 🔧 重构 + 🆕 新增 | 复刻 `dw-system` `docs/` 与 `engineering-context/`；`AGENTS.md`（workflow 块与 `skills/repo-bulk/` 指针；完整 L1/L2/L3 原则归口 `skills/repo-bulk/references/collaboration.md`）；重构 `cli/` 实现全量 PRD 命令与校验引擎；删除旧 `relations/` 与旧命令；新增 `ci-templates/` 与 `test/` 全量测试套件 | weidwonder |

> **不变的服务边界**：`dw-system` 的 `ctx` 解析与 `lint-cards` 基线模型、依赖仓事实卡路径、Triage/worktree/review-gate 核心机制、`direct` 模式禁 AI 定版本号均保持不变；未接入 `repo_bulk` 的独立单仓行为零破坏。

## 7. 模块边界表

| 模块 | Owns（权威于） | 不 Owns（别误以为它管） | 上游入口 | 下游输出 |
|---|---|---|---|---|
| `dw-system` 安装器与契约层 | 单仓 `docs/` 与 `engineering-context/` 默认入库、依赖声明与 CHANGELOG 规范文本、Spec 兼容确认门入口 | 跨仓注册表、多仓同步与架构漂移校验 | 安装 CLI / skill 唤起 | 单仓 `.gitignore`、标准依赖声明与变更日志契约 |
| `repo_bulk` 工作区与分组管理 | `.bulk/registry.yaml`、嵌套仓库组目录布局、精准 `add`/`remove`/`archive`、集中定位卡 `.bulk/repos/<id>/profile.md` | 子项目内部源码、分支历史、开发期 worktree | `bulk group/add/remove/archive/unarchive` | 工作区目录结构、`.bulk` 软链、登记表与定位卡 |
| `repo_bulk` 提取与同步引擎 | 极简双文件提取、按权限局部 `pull`、含校验预检的批量 `push`、本机/CI `refresh` 与双层状态隔离 | 托管平台 OpenAPI 分支保护查询、子项目发版权 | `bulk pull/push/refresh`、CI 定时任务 | 同步分类表、`.bulk/summary.yaml`、`.bulk/STATUS.md`、`.bulk/.local/state.yaml` |
| `repo_bulk` 校验门控与导航引擎 | 全量确定性校验、设计 vs 现实漂移比对、上下游门控与 5 步升级侦测、分层 `nav` 查询、`export-deps-draft` | 自然语言语义评审、AI 生成摘要、启动外部 Agent | `bulk validate/nav/export-deps-draft`、单仓门控/CI | 确定性退出码（0/1）、结构化告警/阻断明细、分层导航文本 |

## 8. 已定决策（locked-in）

| 决策名 | 方向 | 影响组件 |
|---|---|---|
| D1 设计优先 Markdown 架构 | 用 `repo_bulk/docs/ARCHITECTURE.md`（固定预期依赖表）替代生成式网页架构图 | `repo_bulk` 文档与 `validate`/`export-deps-draft` |
| D2 集中定位卡归属 | 定位描述集中存在 `.bulk/repos/<id>/profile.md`（≤5K 字符含一句话定位），不写进子项目仓内 | `repo_bulk` `add`/`validate`/`nav` |
| D3 保留依赖路径 + 改安装器默认入库 | 依赖声明继续留在 `engineering-context/dependencies/*.md`（仅提取顶层），`dw-system/install.mjs` 默认 `docs-in-git=yes` | `dw-system/install.mjs`、`dw-code-facts`、`repo_bulk` 提取器 |
| D4 纯程序化零 AI 零启动器 | `repo_bulk` 零内置 AI、不造启动器运行时，仅在 `skills/repo-bulk/references/collaboration.md` 陈述 L1/L2/L3 与跨仓合并闸原则（`AGENTS.md` 仅声明项目集并承载全局记忆） | `skills/repo-bulk/`、`cli/` |
| D5 共享摘要统一脱敏 + 本机权限态分离 | `.bulk/summary.yaml` 统一不存源码与内部调用点路径，本机 `no_access` 仅记 `.bulk/.local/state.yaml` 绝不覆写共享摘要 | `repo_bulk` `pull`/`refresh`/`validate`/`nav` |
| D6 合并顺序 | 先验证并合入提供方 `dw-system`，再验证并合入消费方 `repo_bulk` | 两个仓库完成门 |

## 9. 通信契约（冻结到集成粒度）

1. **子项目依赖声明契约（`engineering-context/dependencies/<上游名>.md`，仅顶层）**：
   - 必需原有五项：`上游与当前版本`（`<名> @ <版本>`）、`确认时间`（`YYYY-MM-DD`）、`## 用到的部分` 表格（`接口名 | 调用点（文件:行） | 注意事项`）。
   - 可选跨仓扩展项（Markdown 列表行）：
     - `- 作用域：作用域内`（或 `外部`，默认 `外部`）
     - `- 仓库地址：<无凭据 Git URL>`
     - `- 目标分支：<分支名>`（省略默认上游主分支）
     - `- 允许版本范围：<SemVer 范围，如 ^1.0.0 / ~0.9.0 / >=1.0.0 <2.0.0>`
2. **子项目变更日志契约（仓库根 `CHANGELOG.md`）**：
   - 顶部 `## 未发布`，其下固定五类小节 `### 不兼容` / `### 新增` / `### 变更` / `### 修复` / `### 内部`。
   - 新发版节 `## <major>.<minor>.<patch> — YYYY-MM-DD`；`### 不兼容` 条目以对外接口/特性名开头并含 `旧：`、`新：`、`迁移：`。
   - `0.x` 含 `不兼容` 至少升次版本；`1.x+` 含 `不兼容` 必须升主版本。
3. **跨仓 CLI 触发契约**（全局 `bulk` 寻址与兜底详见 `./2026-12-22-bulk-global-cli-overview.md` §9）：
   - 上游 Spec 兼容门触发：`bulk validate --upstream-impact <entity>`（无 PATH 兜底 `~/.bulk/bin/bulk`）
   - 下游升级 5 步检查：`bulk validate --check-upgrade <downstream> --upstream <upstream> [--target <ver|未发布>]`
   - 上游合入前/发版门控：`bulk validate --check-merge <dir|entity>` / `--check-release <dir|entity>`

## 10. 时序图

```mermaid
sequenceDiagram
    participant Arch as 架构师 / 总控 Agent
    participant Bulk as repo_bulk CLI
    participant ChildA as 下游仓 A (有权限)
    participant ChildB as 上游仓 B (无权限/轻量)
    participant DW as dw-system 规则门

    Arch->>Bulk: add B (--light) & group create skills/common & add A --group skills/common
    Bulk->>ChildA: 仅提取 dependencies/*.md (顶层) + CHANGELOG.md
    Bulk->>Bulk: 白名单校验 + 级联检查 + 生成 .bulk/repos/*/profile.md + 脱敏 summary.yaml
    Arch->>Bulk: pull (当前账号仅对 A 有权限)
    Bulk->>ChildA: 克隆/快进目标分支 (遇脏/错分支跳过)
    Bulk->>ChildB: 无权限非交互跳过 → 留空壳 + 仅写 .bulk/.local/state.yaml (保留共享 summary)
    ChildB->>DW: 上游 B 进 Spec 兼容取舍门
    DW->>Bulk: validate --upstream-impact B
    Bulk-->>DW: 返回全量下游清单 (A、锁定版本、依赖接口)
    ChildA->>Bulk: 升级 B 至 2.0.0 → validate --check-upgrade A --upstream B --target 2.0.0
    Bulk-->>ChildA: 优先读本地 B CHANGELOG，回退 .bulk/summary.yaml → 交集输出调用点与迁移步骤
```

## 11. 失败 / 降级模型

- **单仓无权限 / 网络超时 / 脏工作区 / 非目标分支 / 保护分支**：仅跳过该实体并在汇总表写明原因，绝不阻断批次中其余实体，绝不破坏本地工作区，绝不覆写共享 `.bulk/summary.yaml`。
- **无 `repo_bulk` 环境的独立单仓**：`dw-system` Spec 兼容门与下游升级流程自动退回既有单仓行为并留痕提示，退出码正常。
- **`docs/ARCHITECTURE.md` 缺预期依赖表**：架构漂移比对默认输出跳过提示（退出 0）；传 `--strict` 时阻断（退出 1）。
- **过渡降级标记（`transitional: true`）**：仅将缺文档、定位卡超 5K、架构漂移降级为告警；循环依赖与凭据泄露永不降级。

## 12. 端到端不变量

1. 共享 `.bulk/summary.yaml` 与 `.bulk/STATUS.md` 对所有子项目统一不含源码与内部调用点（`文件:行`）。
2. `repo_bulk` 零内置 AI 调用、零外部运行时依赖、零追踪态 JSON 文件（仅 YAML 与 Markdown）。
3. 实体唯一键恒为 `(normalized_url, branch)`，实体 ID 全工作区全局唯一，跨组移动不改实体 ID、定位卡与依赖边。
4. 自动级联白名单为空时恒 fail-closed；含明文凭据 URL 恒拒绝。
5. `dw-system` 全部机器闸测试全绿，提供方 `dw-system` 先于消费方 `repo_bulk` 合并。

## 13. 子文档路线

| 子 spec | 覆盖 | 状态 |
|---|---|---|
| `dw-system/docs/spec/2026-12-22-dw-system-repo-bulk-compat-eng-spec.md` | `dw-system` 安装器默认值、依赖/CHANGELOG 契约、Spec 兼容门触发点与测试 | 已编写 |
| `repo_bulk/docs/spec/2026-12-22-repo-bulk-core-eng-spec.md` | `repo_bulk` 文档体系、`AGENTS.md` 与 `skills/repo-bulk/` 协作原则、CLI 全量命令、校验引擎、CI 模板与测试 | 已编写 |

## 14. 定稿核查小表（A/B 两道核查）

**A. 既有系统对照**：

| 既有系统/机制 | ①会经过/触发它？ | ②会被它挡在门外？ | ③需额外存/恢复数据？ | 结论 |
|---|---|---|---|---|
| `dw-system/install.mjs` docs 入库标记块 | 会 | 既有测试断言默认 `no` 会判红；既有项目已记 `no` 需沿用 | 否（块内已记原决定） | 更新安装器默认 `yes`、同步测试与文档；旧记号沿用不变 |
| `dw-system` `test/single-home.test.mjs` & `doc-budgets.test.mjs` | 会 | 跨 skill 重复 MUST/SHOULD 句或超 24KB 体积上限会判红 | 否 | 规则只写权威家，指针引用，控制增量体积 |
| `dw-system` `test/change-awareness.test.mjs` & `template-contract.test.mjs` | 会 | `dependency.md` 与 `commands.js` stub 漂移或出现实日期占位会判红 | 否 | 保持五项与示例一致、新增可选跨仓字段用【】占位 |
| `dw-system` `ctx probe` `authority-unique` | 会 | 新旧 spec 声明同一 `authority_refs` 会判红 | 否 | 归档旧 `2026-08-30` docs 入库 spec（置 `superseded`） |
| `repo_bulk` 旧版 `scan`/`synced/`/`relations/` | 会 | 旧测试与旧 `post-merge` hook 引用 `hydrate` | 否 | 全部列入替换清单，边写边删并更新 `post-merge` 为 `refresh --quiet` |

**B. PRD 逐节覆盖矩阵**：

| PRD 节 | ①覆盖位置 | ②隐患与保证层 | 处置 |
|---|---|---|---|
| 一句话结论 / 目标与非目标 | Overview §3、§7、§8 | 镀金引入 AI 或启动器 → 规范轴与忠实轴把关 | 已覆盖 |
| 详细业务行为 §1 信息归属契约 | Overview §9 + 两份 eng-spec | 定位卡超 5K、误提取子目录事实卡、共享摘要泄漏调用点 → 程序化校验 + 单测覆盖 | 已覆盖 |
| 详细业务行为 §2 核心业务行为（6 场景） | `repo_bulk` eng-spec FR-001..FR-022 + `dw-system` eng-spec FR-001..FR-006 | 跨组移动破坏 worktree、非交互 push 误推、空白名单级联 → 均立安全不变量与测试 | 已覆盖 |
| 核心规则 / 特殊场景与冲突 / 验收标准 | 两份 eng-spec §1.1 FR 与 §11 AC 全量映射 | 边缘场景遗漏（`0.x`、`merge-gate="pr"` 发版件、允许范围内升级不阻断 CI）→ 逐条编入 FR/AC | 已覆盖 |

## 15. 开放问题

无开放问题（全部业务取舍与边界已于 PRD 定稿门及落盘确认门由拍板人 `weidwonder` 拍板闭环）。

## 16. 引用

- `./2026-12-22-repo-bulk-PRD.md`
- `[cite: cards/dw-system/安装主干.md#权威实现与对外接口 @2026-12-20]`
- `[cite: cards/dw-system/skill文档.md#权威实现与对外接口 @2026-12-20]`
- `dw-system/install.mjs:153,468-469,905-918`
- `dw-system/dw-system/skills/dw-code-facts/references/代码事实纪律.md:127-174`
- `dw-system/dw-system/skills/dw-workflow/references/确认门.md:5-25`
- `dw-system/test/change-awareness.test.mjs:1-205`
- `repo_bulk/cli/lib/yaml.mjs`, `repo_bulk/cli/lib/git.mjs`
