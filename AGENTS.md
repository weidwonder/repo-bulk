<!-- dw-workflow:hint:start -->
> **本项目采用 dw-workflow 开发流程**：接到开发、改代码或写文档的任务，动手前 MUST 先加载 `dw-workflow` skill 并按它的路由走，MUST NOT 凭印象直接开干。本项目的流程字段与常驻规则在本文的 `dw-workflow` 标记块里。
<!-- dw-workflow:hint:end -->

# AGENTS.md — 大系统级多仓库元工作区（repo_bulk）

本目录是大系统级多仓库元工作区 `repo_bulk`：

- **设计优先架构文档**：[docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)（含固定表头的「预期项目间依赖表」，可内嵌 Mermaid 图）陈述整体大系统架构、嵌套仓库组规划与预期依赖关系。
- **嵌套仓库组与子项目目录**：顶层除保留项外，目录即逻辑仓库组，支持任意深度嵌套（如 `skills/common/<repo>`、`services/core/<repo>`）；子项目目录为真实源码仓或无权限/轻量空壳，子项目内挂载隐藏软链 `.bulk`（仅写入子仓 `.git/info/exclude`，绝不污染子仓 `.gitignore`）。
- **集中管理元信息**：[`.bulk/`](./.bulk/) 保存配置（`config.yaml`）、登记表（`registry.yaml`）、子项目集中定位卡（`repos/<id>/profile.md`，单卡 ≤5,000 字符）、共享脱敏摘要（`summary.yaml` 与 `STATUS.md`，禁止手工编辑）及纯程序化 CLI（`.bulk/scripts/bulk.mjs`，零依赖 Node.js ≥20，零内置 AI，零追踪态 JSON）。

## 给 Agent 的操作顺序

1. **先读全局设计架构与分层导航索引**：
   - 读 [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) 了解顶层架构与预期项目间依赖表；
   - 运行 `node .bulk/scripts/bulk.mjs nav` 获取极简全局总索引（按嵌套组展示一句话定位、当前版本、扇入/扇出、漂移/异常标记及上次刷新时间与来源）。
2. **按需下钻 1～2 跳明细与集中定位卡**：
   - 运行 `node .bulk/scripts/bulk.mjs nav <实体ID|组路径|特性关键词>` 获取完整定位卡（≤5K）、1～2 跳上下游依赖与最近变更摘要，不一次性全量读取所有子仓源码。
3. **跨仓校验与影响面反查**：
   - 架构与规范校验：`node .bulk/scripts/bulk.mjs validate [--group <组>] [--strict]`
   - 上游 Spec 兼容取舍反查全部下游：`node .bulk/scripts/bulk.mjs validate --upstream-impact <上游实体ID>`
   - 下游升级 5 步程序化侦测：`node .bulk/scripts/bulk.mjs validate --check-upgrade <下游实体ID> --upstream <上游实体ID> [--target <版本|未发布>]`
   - 禁止手工编辑 `.bulk/summary.yaml`、`.bulk/STATUS.md` 及 `.bulk/.local/state.yaml`；它们由 `refresh` / `pull` 自动派生。

## 常用命令（零依赖，需 Node.js ≥20）

```bash
# 逻辑仓库组管理（支持任意深度嵌套）
node .bulk/scripts/bulk.mjs group create <组路径>
node .bulk/scripts/bulk.mjs group list
node .bulk/scripts/bulk.mjs group move <实体ID> <目标组路径|/>

# 精准纳管与生命周期（绝不做全盘目录扫描）
node .bulk/scripts/bulk.mjs add <git-url> [--group <组>] [--branch <分支>] [--id <ID>] [--light] [--transitional] [--no-cascade] [--source <local|ci>] [--timeout <秒>]
node .bulk/scripts/bulk.mjs remove <实体ID>
node .bulk/scripts/bulk.mjs archive <实体ID>
node .bulk/scripts/bulk.mjs unarchive <实体ID>

# 按权限安全批量同步与刷新
node .bulk/scripts/bulk.mjs pull [--group <组>] [--entity <ID>] [--materialize] [--timeout <秒>] [--source <local|ci>]
node .bulk/scripts/bulk.mjs push [--group <组>] [--entity <ID>] [--yes] [--force-invalid] [--timeout <秒>]
node .bulk/scripts/bulk.mjs refresh [--group <组>] [--source <local|ci>] [--quiet] [--timeout <秒>]

# 纯程序化校验、门控、触发器与草稿导出（子仓 CI 可传 --workspace <路径>）
node .bulk/scripts/bulk.mjs validate [--group <组>] [--entity <ID>] [--strict]
node .bulk/scripts/bulk.mjs validate --check-merge <目录|实体ID> [--base <ref>]
node .bulk/scripts/bulk.mjs validate --check-release <目录|实体ID>
node .bulk/scripts/bulk.mjs validate --check-upgrade <下游目录|实体ID> --upstream <上游实体ID> [--target <版本|未发布>]
node .bulk/scripts/bulk.mjs validate --upstream-impact <上游实体ID>
node .bulk/scripts/bulk.mjs export-deps-draft [--group <组>]

# Agent 分层导航
node .bulk/scripts/bulk.mjs nav [实体ID|组路径|特性关键词] [--group <组>]
```

## 集群多 Agent 分级协作原则

> 本节仅陈述协作与组织原则，依托 Antigravity、Codex 等宿主工具既有的启动方式与内置子代理限制；`repo_bulk` 自身严格为纯程序化工具，不包含外部 Agent 启动器或自定义熔断/限流运行时。

### 1. 三档组织分级

| 档位 | 适用场景 | 组织与层次原则 |
|---|---|---|
| **L1 · 简单单项目** | 单仓库单模块常规研发与修复 | 直接在目标子项目目录运行单仓 Agent，沿用宿主自带的 **1 层**子代理机制与该仓 `dw-system` 夹具 |
| **L2 · 复杂项目** | 复杂单仓多模块或单一仓库组内紧密协同任务 | 当宿主工具自身原生支持更深子代理嵌套时，原则上最多放宽至 **2 层**；若宿主仅支持 1 层则保持 1 层，不自建启动器绕过宿主限制 |
| **L3 · 集群总控模式** | 跨越多个独立子项目的架构调整、跨服务需求、上游破坏性升级与多仓联调 | `repo_bulk` 根目录始终由**集群总控 Agent** 把握大局（仅负责全局架构理解、任务拆解、上下游边界协调与最终合并编排；集群侧只读调研/汇总可派发总控自有子代理）；落到具体子项目内部开发时，以**该子项目目录为根直接 Launch 独立宿主 Agent**（如 Antigravity、Codex）作为项目固有专家 |

### 2. 项目固有专家与边界约束

- **直接 Launch，加载专属上下文**：落到子项目编码、单仓设计或单仓评审任务时，以该子项目目录为工作区根直接 Launch 独立宿主 Agent，使其自动加载子项目自身的 `AGENTS.md`、`engineering-context/` 卡片与 `dw-system` 流程，并沿用宿主内置子代理深度与安全限制。
- **总控不越界改业务源码**：集群总控 Agent 维护 `repo_bulk` 顶层架构、定位卡、分组与跨仓协调，不越过子项目边界直接大改多个子项目内部业务代码。
- **严禁横向互启**：子项目专家 Agent 仅对自己所在仓库负责，**MUST NOT 横向直接 Launch 其他子项目的专家 Agent**；发现需要上游或下游配合时，按下方上行回报格式交回集群总控 Agent 统一调度。

### 3. 轻量上下行交接格式

**总控 → 子项目专家（下行任务包）**：

```markdown
- 目标与验收：<本仓要达成的业务目标与可验证结果>
- 所属跨仓任务：<任务标识 / 是否开启跨仓合并闸（是/否）>
- 相关上下游路径：<上游/下游实体 ID、工作区相对路径、锁定版本或契约文档路径>
- 边界与约束：<本仓禁止越界修改的外部契约或必须保留的兼容窗口>
```

**子项目专家 → 总控（上行回报包）**：

```markdown
- 交付状态：<已完成 / 阻塞需跨仓配合>
- 分支与评审结论：<任务分支与 worktree 路径（或 Draft PR 链接）、代码评审门结果、测试结果>
- 契约与 CHANGELOG 变更：<新增/变更/不兼容接口清单及目标版本>
- 需跨仓配合项：<需要哪个关联子项目配合什么改动，或「无」>
```

### 4. 跨仓合并闸（提供方先于消费方）

- 当总控 Agent 显式标注本次任务为**跨仓协同任务**时，各子项目专家在完成单仓开发、测试与单仓代码评审门（P0/P1 清零）后，**MUST 停留在各自任务分支 / worktree（`merge-gate="direct"`）或 Draft PR（`merge-gate="pr"`）**，不得抢先合并进主分支。
- 待全部关联子项目均回报就绪且跨仓契约校验（`validate` / `--check-upgrade`）通过后，由**集群总控 Agent 按「提供方先于消费方」的拓扑顺序**统一放行各子项目合并与收尾。

## 权限与安全红线

- 全部 Git 网络与读写操作强制非交互运行（`GIT_TERMINAL_PROMPT=0`、`GIT_ASKPASS=""`、`GCM_INTERACTIVE=never`、`ssh -o BatchMode=yes`）；无权限子项目自动跳过并保留空壳，绝不阻断其余实体。
- 严禁含明文账号/密码/Token 的仓库地址进入登记表或依赖声明；自动级联白名单（`.bulk/config.yaml` 中 `cascade_allowlist`）为空时恒 fail-closed 拒绝自动级联。
- 共享 `.bulk/summary.yaml` 与 `.bulk/STATUS.md` 对所有子项目统一不存储源码正文与内部调用点（`文件:行`）；本机无权限状态仅写入 `.bulk/.local/state.yaml`，绝不覆写共享摘要。
- 本仓库追踪态文件不使用 `.json`（配置与状态统一 YAML，文档统一 Markdown），运行时零第三方 npm 依赖。

<!-- dw-workflow:start -->
> **本项目采用 dw-workflow**
> (collaboration="solo" merge-gate="direct" worktree-dir="./.worktrees/")
>
> 本块只放每个会话都要知道的规则与指针，判据在后面点名的 skill 里，到那一步加载该 skill。skill 在项目级或全局的 `<skills 根>/<名>/`（路径见 `dw-code-facts`）。按 RFC 2119 解释规范词。
>
> - **路由**：唤起 `dw-workflow` / `dw-prd` 时按本块字段路由，不再问一次。有没有代码图谱索引由 skill 每次运行探测，不写进本块。
> - **两条总纲**（展开在 `dw-workflow` 入口）：一个事实只有一个家，别处只放链接；规范文本有体积上限，超限先搬走、再压缩、最后才抬上限。
> - **任何文件落盘前 MUST 先建独立 worktree**，多仓每仓一个。目录取 `worktree-dir`，换址时更新它。MUST NOT 改主工作树或 stash / reset 用户改动。临时文件放 `.tmp/`，只自动清本任务，见 `dw-worktree` 的 `worktree开发纪律.md` §临时文件清理判据。
> - **分流**：不改变任何可观察行为的微改（错别字、措辞、注释、格式、规则命题不变的文档内部重组）免兼容取舍确认门与 spec 过稿门，其余改动按 Triage 走 Lean 或完整流程（`dw-workflow` 的 `00-流程总纲.md` §微改）。
> - **代码事实**（`dw-code-facts`）：`engineering-context/` 登记表有数据时先用 `ctx`（`ctx find-scenes <关键词>`、`ctx discover "<意图>"`、`ctx get-card <repo> [域]`），否则读源码；每条关键事实附 cite（`路径#符号` + 确认时间）。发现陷阱或跨模块约定时 SHOULD 补卡并随本次分支提交。`ctx` 命令找不到时用 `node <skills 根>/dw-code-facts/scripts/ctx/src/cli.js <命令>`。
> - **bug、回归、异常行为**：改代码前 MUST 先造出能变红的复现回路（`dw-bug-diagnosis`）。
> - **AI MUST NOT 默认向后兼容**：改变既有可观察行为时，spec 定稿前逐条列出送拍板；被取代的旧函数、文件、配置、开关当场删除，保留项带理由与到期日登记进替换清单（`dw-workflow` 的 `确认门.md`、`dw-review-gate` 的 `替换清单.md`）。
> - **spec 定稿后、动手实现前 MUST 过 spec 过稿门**（`dw-workflow` 的 `确认门.md`）：只请拍板人看业务可判定的部分；他没回复不推进；跳过只认他自己说"这次不用看"，且只对本次有效。
> - **改动落盘后（含只改 `docs/`）MUST 过代码评审门**（`dw-review-gate`）：判对象面、推评审轴、派子代理，P0 / P1 修完。够小的改动 MAY 按该 skill 的规则登记积压；未过门也未登记积压时不合并。
> - **写方案与写代码守 YAGNI / KISS / DRY / LoD**（`dw-workflow` 的 `实现纪律.md` §设计原则）：没有需求对应的抽象、开关、配置项不写。
> - **纯 skill 改动**（范围不含可执行代码文件）：PRD 即 spec，动手前加载 `skill-principle`（`dw-workflow` 的 `纯skill改动.md`）。
> - **文档**（`dw-doc-governance`）：spec 进 `docs/spec/`，plan 进 `docs/plan/`，report 进 `docs/report/`，决策记录进 `docs/decisions/`；新建文档 frontmatter 带 `lifecycle: active` 与 `authority_refs`；`docs/index.md` 只放现行口径。需求真相源只写已实现的现状，还没做的去 `docs/TODO.md`。
> - **写或精简规范文本、注释、卡片、提示词**：按 `dw-prose`，只写现状，来历进决策记录。
> - **每次合并 MUST 在仓库根 `CHANGELOG.md` 的 `## 未发布` 下至少写一条**，在评审门之前写好；分类是闭集 `不兼容` / `新增` / `变更` / `修复` / `内部`，对外不可见的写 `内部`（`dw-code-facts`）。升级上游前先读 `engineering-context/dependencies/` 下它的依赖声明。合并方式为 `direct` 时 AI MUST NOT 替拍板人定版本号或打 tag；为 `pr` 时合并即发版。
> - **合并方式只读本块 `merge-gate`**（`dw-worktree`）：`direct` 是全部门禁通过后本地非快进合并并收尾；`pr` 是过评审门后开 PR，平台放行后才合并，平台未放行时不改用本地直合。合并失败保留 worktree，不强推，不绕过保护分支。
> - **真实数据**固化进项目既有测试目录，没有则 `tests/fixtures/<场景名>/`，凭证进同级 `secrets/` 并 gitignore、脱敏副本入库；未覆盖的重要场景挂账到 `docs/report/测试场景覆盖度.md`；长链路要有断言中间结果的端到端用例（`dw-workflow` 的 `测试资产纪律.md`）。
> - **Agentic 应用**（命中任一即是：模型自主规划、直接调工具、未过确定性闸门就改状态、记忆跨会话影响决策）加载 `agentic-principle`；新建或改动 skill 加载 `skill-principle`。两者是伴生 skill。
> - **与用户只用业务语言**：大架构交用户确认，模块内设计只问业务问题，详细程序设计不要求用户确认（`dw-workflow` 的 `用户沟通纪律.md`）。
> - 本项目没有其他人类协作方：不向不存在的 owner 求证，不开评审会，不因等第三方确认而挂起任务。需要第二意见时派子代理。
> - **兼容取舍与 spec 过稿由你（开发者本人）拍板**：这两处是允许因等你而挂起的流程内点，AI 不代拍；合并方式为 `pr` 时，PR 审批人也是你，AI 把 PR 链接与各轴报告结论交你过目放行，CI 失败修复后重推，不改用本地直合。
<!-- dw-workflow:end -->
