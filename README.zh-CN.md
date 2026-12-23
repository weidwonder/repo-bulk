# repo_bulk

**零依赖、纯程序化的大系统级多仓库元工作区 CLI（`bulk`）——为开发者与 AI 编程 Agent 提供统一架构全景、跨仓 SemVer 门控与按权限安全同步。**

[English](./README.md) | 简体中文

[![Node.js >= 20](https://img.shields.io/badge/node-%3E%3D20-339933.svg)](https://nodejs.org/)
[![Platforms: macOS | Linux | Windows](https://img.shields.io/badge/platform-macOS%20%7C%20Linux%20%7C%20Windows-blue.svg)](#安装)
[![Dependencies: Zero](https://img.shields.io/badge/dependencies-zero-brightgreen.svg)](#为什么用-repo_bulk)
[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-orange.svg)](./LICENSE)

---

## 一眼看懂

不用把几十个微服务全量克隆进一个巨型目录，也不用让 AI Agent 盲扫整棵源码树吃爆上下文：`repo_bulk` 仅从每个子项目目标分支定向提取 **2 类契约文件**（顶层 `engineering-context/dependencies/*.md` 与 `CHANGELOG.md`），对照设计优先的 `docs/ARCHITECTURE.md` 做确定性校验，并提供分层终端导航与自动分发的 AI Agent 技能。

```mermaid
flowchart LR
    U["开发者 / AI Agent"] --> CLI["全局 bulk CLI<br/>(~/.bulk/bin/bulk)"]
    CLI -->|"读取设计真相源"| ARCH["docs/ARCHITECTURE.md<br/>预期项目间依赖表"]
    CLI -->|"本机零侵入软链 (--light)<br/>或独立克隆 (--real)"| REPOS["嵌套仓库组<br/>services/core/* · libs/*"]
    REPOS -->|"仅提取顶层 dependencies/*.md<br/>与 CHANGELOG.md"| SUM[".bulk/summary.yaml<br/>共享脱敏摘要索引"]
    CLI -->|"无权限态与 local_link<br/>仅留本机"| LOC[".bulk/.local/state.yaml<br/>gitignored"]
```

`bulk nav`（Layer 1 全局总索引）实跑输出示例——紧凑、带刷新时间与来源，适合直接放进 AI 上下文：

```text
# repo_bulk 分层导航 · 全局总索引（Layer 1）
上次刷新时间：2026-12-23T08:30:00.000Z（来源：local）

## 组：libs
| 实体 ID | 一句话定位 | 当前版本 | 扇入/扇出 | 状态/漂移标记 |
|---|---|---|---|---|
| pay-sdk | 统一支付客户端 SDK | 2.0.0 | 1/0 | 轻量 |

## 组：services/core
| 实体 ID | 一句话定位 | 当前版本 | 扇入/扇出 | 状态/漂移标记 |
|---|---|---|---|---|
| order-svc | 核心订单流程服务 | 1.1.0 | 0/1 | 轻量 |
```

---

## 目录

- [为什么用 `repo_bulk`？](#为什么用-repo_bulk)
- [环境要求](#环境要求)
- [3 分钟快速上手](#3-分钟快速上手)
- [安装](#安装)
- [核心工作流](#核心工作流)
- [配置与环境变量参考](#配置与环境变量参考)
- [目录结构](#目录结构)
- [边界与非目标（不做什么）](#边界与非目标不做什么)
- [常见问题排查](#常见问题排查)
- [安全卸载](#安全卸载)
- [参与贡献与本地测试](#参与贡献与本地测试)
- [许可证](#许可证)

---

## 为什么用 `repo_bulk`？

- **本机路径默认零侵入软链（`--light`）**：纳管本机已有 Git 仓时直接创建目录软链（Windows 为 NTFS junction），**不向原目录写入 `.bulk` 或修改 `.git/info/exclude`**，原仓库 `git status` 零污染。
- **设计优先架构漂移校验**：以 `docs/ARCHITECTURE.md` 中的固定表头「预期项目间依赖表」为基准，与各子仓实际依赖交叉比对，默认告警、`--strict` 阻断 CI。
- **确定性跨仓 SemVer 门控**：内置合入前变更日志门（`--check-merge`）、发版升位门（含 `0.x` 规则，`--check-release`）、上游 Spec 影响面反查（`--upstream-impact`）及下游升级 5 步自主侦测（`--check-upgrade`）。
- **按权限局部同步与双层脱敏隔离**：只有部分仓库权限的成员也能顺畅同步；无权限项目自动跳过留空壳，状态仅写入 gitignored 的 `.bulk/.local/state.yaml`，绝不覆写共享 `.bulk/summary.yaml`（零源码正文、零内部调用点）。
- **全局项目集注册表 + 技能自动分发**：在任意目录通过 `bulk -w <全局名>` 操作对应项目集；安装器自动将 `repo-bulk` 技能软链至本机已安装的 Codex、Antigravity、ZCode。
- **零外部依赖、零追踪态 JSON**：纯 Node.js ≥20 ESM + Git CLI 实现，无需 `npm install`，配置与状态统一 YAML / Markdown。

### 与同类工具对比

| 类别 | 代表工具 | 侧重点 | `repo_bulk` 的差异化 |
|---|---|---|---|
| **多仓批量 CLI** | `mani`、`gita`、`meta`、Google `repo`、`vcstool` | 批量克隆与跨仓执行 Git/Shell 命令 | 补齐设计 vs 现实架构漂移校验、跨仓 SemVer 破坏性升级门控、按权限脱敏摘要与分层 Agent 导航 |
| **多 Agent 编排器 / 启动器** | AWS Labs `CAO`、`Emdash`、`Conductor`、`Gas Town` | 用 `tmux` 或桌面端拉起并调度多个 Agent 进程 | **零内置 AI、零外置启动器**——保持纯程序化确定性工具，通过标准技能直接依托宿主工具原有能力 |
| **跨仓 MCP / 代码索引器** | `Repowise`、代码图谱 MCP 服务端 | 依赖常驻服务或全量源码索引做 blast-radius 检索 | **零常驻服务、无需全量源码权限**——纯 Git + YAML/Markdown 离线可用，无权看全部源码的成员也能共享脱敏架构全景 |

---

## 环境要求

- **Node.js ≥ 20**（原生 ESM 运行时，无需 `npm install`）
- **Git CLI**（非交互模式复用本机既有 SSH 密钥或 Git Credential Helper）
- **操作系统**：macOS、Linux、Windows（已在 macOS 与 Windows 真机全量实测通过）

---

## 3 分钟快速上手

```bash
# 1. 克隆并一键全局安装至 ~/.bulk/（自动软链本机已安装的 AI 宿主技能）
git clone https://github.com/weidwonder/repo-bulk.git
cd repo-bulk
node ./install.mjs

# 2. 在任意目录新建并全局注册一个多仓库项目集
bulk create ~/work/my-platform

# 3. 精准纳管子项目（默认 --light：本机路径建零侵入软链，远端 URL 留空壳）
bulk -w my-platform add ~/code/order-svc --group services/core
bulk -w my-platform add https://github.com/org/pay-sdk.git --group libs

# 4. 在任意目录查看分层导航总索引与运行程序化校验
bulk -w my-platform nav
bulk -w my-platform validate
```

第 1 步安装完成后的预期输出：

```text
repo_bulk 全局安装完成：
- 安装根目录 (BULK_HOME)：~/.bulk
- CLI 运行时：~/.bulk/app/cli
- 可执行入口：~/.bulk/bin/bulk（Windows: ~/.bulk/bin/bulk.cmd）
- Agent 技能源：~/.bulk/skills/repo-bulk
```

---

## 安装

### macOS / Linux（`bash` / `zsh`）

```bash
# 可选：先演练预览安装计划（不写任何文件）
node ./install.mjs --dry-run

# 全局安装至 ~/.bulk/（可用 --home 或 BULK_HOME 覆盖）
node ./install.mjs
```

若本机 `PATH` 中存在可写且无同名冲突的用户 bin 目录（`~/.local/bin`、`~/bin`、`/opt/homebrew/bin`、`/usr/local/bin`），安装器会自动创建 `bulk` 软链；否则将下行写入 `~/.zshrc` 或 `~/.bashrc`：

```bash
export PATH="$HOME/.bulk/bin:$PATH"
```

### Windows（`PowerShell`）

```powershell
# 可选：先演练预览安装计划（不写任何文件）
node .\install.mjs --dry-run

# 全局安装至 %USERPROFILE%\.bulk\（生成 bulk.cmd 并为已装宿主创建 NTFS junction）
node .\install.mjs

# 加入 PATH（当前会话生效；持久化请加入 PowerShell Profile 或用户环境变量）
$env:Path += ";$env:USERPROFILE\.bulk\bin"
```

### 验证安装

```bash
bulk --help
```

### 宿主 AI 工具技能自动软链

安装器将技能部署至 `$BULK_HOME/skills/repo-bulk/` 后，自动探测并创建受管目录软链（Windows 为 junction）：

| 宿主工具 | 探测条件 | 创建的软链路径 |
|---|---|---|
| **Codex** | `~/.codex` 存在 | `~/.codex/skills/repo-bulk` |
| **Antigravity** | `~/.gemini` 或 `~/.gemini/config` 存在 | `~/.gemini/config/skills/repo-bulk` |
| **ZCode** | `~/.zcode` 存在 | `~/.zcode/skills/repo-bulk` |

- 未安装的宿主直接跳过，不新建空目录。
- 目标位置若已存在非本工具目录或外部软链，**告警跳过、绝不覆盖**。

### 安装器选项

| 参数 | 说明 |
|---|---|
| `--home <目录>` | 自定义全局安装根目录（默认 `$BULK_HOME` 或 `~/.bulk`） |
| `--no-bin-link` | 仅安装至 `$BULK_HOME/bin/`，不向 PATH 目录创建软链 |
| `--dry-run` | 仅输出安装或卸载计划，不改动文件系统 |
| `--uninstall` | 触发安全卸载（与 `bulk uninstall` 等效） |
| `--yes` / `-y` | 配合 `--uninstall` 跳过交互确认直接执行 |

---

## 核心工作流

### 1. 嵌套仓库组与精准纳管

```bash
# 组织任意深度嵌套逻辑组（目录即逻辑组）
bulk -w my-platform group create services/core
bulk -w my-platform group create skills/domain/billing
bulk -w my-platform group list

# 本机 Git 仓库默认 --light：创建指向原目录的零侵入软链（Windows 为 junction）
# 对已登记的空壳实体重复传入本机路径，可就地升级为本机软链
bulk -w my-platform add ~/code/user-svc --group services/core

# 远端 URL 默认 --light：仅提取双文件并留空壳，不拉源码
bulk -w my-platform add https://github.com/org/pay-sdk.git --group libs

# 显式 --real：立即克隆独立实仓进项目集目录
# （传入本机路径时优先按 origin 干净克隆，无远端从本机路径克隆，绝不动原目录）
bulk -w my-platform add ~/code/user-svc --group services/core --real

# 同仓多分支分身
bulk -w my-platform add https://github.com/org/pay-sdk.git --branch release/2.0 --group v2 --id pay-sdk-v2

# 跨组移动实体
# 实仓有未提交改动或活跃 worktree 时自动阻止；本机软链实体直接移动软链、不阻断原目录工作态
bulk -w my-platform group move order-svc services/core

# 生命周期管理（本机软链实体 remove 仅删软链绝不删原目录；实仓保留本地源码）
bulk -w my-platform remove <实体ID>
bulk -w my-platform archive <实体ID>
bulk -w my-platform unarchive <实体ID>
```

> `--light` 与 `--real` 互斥。任意轻量实体（空壳或本机软链）后续均可随时执行 `bulk pull --entity <ID> --materialize` 转为独立完整实仓（先在 `.tmp/` 原子暂存克隆，失败时原软链与 `local_link` 完好保留）。

### 2. 按权限安全批量同步与刷新

```bash
# 拉取当前账号有权限的非轻量实仓；无权限跳过留空壳且绝不覆写共享摘要；本机软链跳过拉取仅刷元信息
bulk -w my-platform pull [--group <组>] [--entity <ID>] [--materialize]

# 两步安全推送：先跑本地校验并打印含「本地校验状态」列的预检清单
# 非交互终端未传 --yes 仅预检退出 0；受保护分支与校验失败实体自动跳过
bulk -w my-platform push [--group <组>] [--entity <ID>] [--yes] [--force-invalid]

# 补建空壳与 .bulk 软链（跳过本机软链实体），重提取双文件并刷新 summary.yaml 与 STATUS.md
bulk -w my-platform refresh [--group <组>] [--source <local|ci>] [--quiet]
```

### 3. 纯程序化校验、四道门控与分层导航

```bash
# 全量/按范围校验：定位卡（≤5,000 字符）、依赖格式与凭据、.gitignore 误忽略、
# 4 类构建清单（package.json / go.mod / pyproject.toml / pom.xml）漂移、循环依赖与架构漂移
bulk -w my-platform validate [--group <组>] [--entity <ID>] [--strict]

# 只读导出符合固定表头的「预期项目间依赖表」Markdown 草稿供审校贴入 docs/ARCHITECTURE.md
bulk -w my-platform export-deps-draft [--group <组>]

# 上游合入前 CHANGELOG 门控（兼容 merge-gate="pr" 发版提交）
bulk validate --check-merge <目录|实体ID> [--base <ref>]

# 上游发版 SemVer 升位门控（含 1.x+ 升主版本与 0.x 升次版本规则）
bulk validate --check-release <目录|实体ID>

# 下游升级 5 步自主程序化侦测（支持 --target 未发布 预演）
bulk -w my-platform validate --check-upgrade <下游> --upstream <上游> [--target <版本|未发布>]

# 上游 Spec 兼容取舍反查全部作用域内下游与依赖接口
bulk -w my-platform validate --upstream-impact <上游实体ID>

# Agent 分层导航
bulk -w my-platform nav                       # Layer 1：按嵌套组极简总索引
bulk -w my-platform nav order-svc             # Layer 2：1～2 跳上下游 + 不兼容摘要 + 完整定位卡
bulk -w my-platform nav createOrder           # 按实体、组或接口名关键词检索
```

### 4. 全局项目集注册表与跨目录使用

```bash
bulk list                        # 查看全部已注册项目集名称、路径、存在状态与实体数
bulk unregister my-platform      # 仅注销 ~/.bulk/workspaces.yaml 记录，绝不删除磁盘目录
bulk -w my-platform nav          # 在任意目录按全局名或路径指定目标项目集
```

### 5. CI 集成模板

仓库 [`ci-templates/`](./ci-templates/README.md) 提供 GitHub Actions、GitLab CI 与阿里云效 Codeup Flow 的定时刷新与子仓门控模板，并附带 Ubuntu / macOS / Windows 跨平台全量测试工作流模板（[`ci-templates/github-actions-test.yml`](./ci-templates/github-actions-test.yml)）。

---

## 配置与环境变量参考

### 环境变量

| 变量名 | 类型 | 默认值 | 说明 |
|---|---|---|---|
| `BULK_HOME` | 路径 | `~/.bulk`（Windows：`%USERPROFILE%\.bulk`） | 全局安装根目录，存放 `app/`、`bin/`、`skills/`、`workspaces.yaml` 与 `install-manifest.yaml` |
| `GIT_SSH_COMMAND` | 字符串 | `ssh -o BatchMode=yes -o ConnectTimeout=10` | 覆盖 Git 网络操作使用的非交互 SSH 命令 |

### 工作区配置（`.bulk/config.yaml`）

| 配置键 | 类型 | 默认值 | 说明 |
|---|---|---|---|
| `version` | number | `2` | 工作区配置格式版本 |
| `workspace_name` | string | `<目录名>` | 项目集工作区名称 |
| `architecture_doc` | string | `docs/ARCHITECTURE.md` | 设计优先架构文档路径（含「预期项目间依赖表」） |
| `cascade_allowlist` | string[] | `[]` | 自动级联引入上游依赖的白名单前缀列表；**为空时恒 fail-closed 拒绝级联** |
| `protected_branches` | string[] | `[]` | 全局受保护分支清单，`bulk push` 命中时自动跳过 |
| `sync.concurrency` | number | `6` | `pull` / `push` / `refresh` 有界并发上限 |
| `sync.timeout_seconds` | number | `30` | 单仓 Git 操作超时秒数（可用 `--timeout` 临时覆盖） |

---

## 目录结构

### 全局安装目录（`$BULK_HOME`）

| 路径 | 用途 |
|---|---|
| `app/cli/` | 全局 CLI 运行时（`bulk.mjs`、`bin-entry.mjs`、`lib/*.mjs`） |
| `bin/bulk` 与 `bin/bulk.cmd` | 跨平台可执行入口脚本 |
| `skills/repo-bulk/` | Agent 技能权威安装源（Codex / Antigravity / ZCode 软链目标） |
| `workspaces.yaml` | 全局唯一「项目集名称 ↔ 本地路径」注册表（重装时保留） |
| `install-manifest.yaml` | 安装版本与受管软链清单 |

### 单个项目集目录（由 `bulk create` 生成）

| 路径 | 用途 |
|---|---|
| `AGENTS.md` | 极简 `repo_bulk` 项目集声明（指向 `repo-bulk` 技能）并承载本项目全局记忆 |
| `docs/ARCHITECTURE.md` | 设计优先大系统架构与固定表头「预期项目间依赖表」 |
| `.bulk/config.yaml` | 工作区配置（`cascade_allowlist`、`protected_branches`、`sync`） |
| `.bulk/registry.yaml` | 共享实体登记表（绝不写入个人本机软链路径） |
| `.bulk/repos/<id>/profile.md` | 子项目集中定位卡（校验必填 `- 一句话定位：` 且 ≤5,000 字符） |
| `.bulk/summary.yaml` 与 `.bulk/STATUS.md` | 自动派生的共享脱敏摘要（禁止手工编辑） |
| `.bulk/.local/state.yaml` | 本机隔离状态（无权限访问态与本机软链路径 `local_link`，gitignored） |

---

## 边界与非目标（不做什么）

- **不内置 AI / LLM 调用**：所有提取、校验、门控与导航严格确定性离线运行。
- **不自建外置 Agent 启动器**：L1/L2/L3 多仓协作原则与跨仓合并闸集中写在 [`skills/repo-bulk/references/collaboration.md`](./skills/repo-bulk/references/collaboration.md)，直接依托宿主工具既有机制。
- **不做全盘目录扫描**：通过 `bulk add` 精准登记，避免把无关仓库混入项目集。
- **绝不侵入原本地仓库**：传入本机路径（无论 `--light` 还是 `--real`）及后续全部命令均不会向原目录写 `.bulk` 或改动其 Git 状态。
- **不调用三平台 OpenAPI 查服务端分支保护**：保护分支通过 `.bulk/config.yaml`、子仓 `AGENTS.md` 的 `merge-gate="pr"` 与远端拒收识别。

---

## 常见问题排查

| 症状 | 常见原因 | 解法 |
|---|---|---|
| `command not found: bulk` | `$BULK_HOME/bin` 不在 `PATH` 中 | 将 `~/.bulk/bin`（Windows 为 `%USERPROFILE%\.bulk\bin`）加入 `PATH`，或直调 `~/.bulk/bin/bulk` / `%USERPROFILE%\.bulk\bin\bulk.cmd` |
| 远端仓目录里只有 `.bulk` 软链没有源码 | `bulk add` 默认启用 `--light`（远端 URL 留空壳，本机路径建零侵入软链） | 对已登记空壳执行 `bulk add <本机路径>`（`origin` 与分支须匹配）就地升级为软链，或执行 `bulk pull --entity <ID> --materialize` 克隆独立实仓（首次登记可直接加 `--real`） |
| 提示白名单拦截未自动级联引入上游 | `.bulk/config.yaml` 中 `cascade_allowlist` 为空（默认 fail-closed） | 按需填写信任的组织/域名前缀，或手动执行 `bulk add` |
| `bulk -w <名>` 提示路径缺失 | 项目集目录被手工移动或删除 | 执行 `bulk unregister <名>` 清理失效全局登记 |

---

## 安全卸载

```bash
# 第一步：演练预览卸载计划（不删任何文件）
bulk uninstall --dry-run

# 第二步：执行安全卸载（等效于 node ./install.mjs --uninstall --yes）
bulk uninstall --yes
```

卸载逐条经 `lstatSync` 核验，**仅删除**指向 `$BULK_HOME` 内部的受管软链与 `$BULK_HOME` 本体，**绝不删除**任何用户项目集目录、子项目源码或第三方技能。

---

## 参与贡献与本地测试

欢迎提交 [Issue](https://github.com/weidwonder/repo-bulk/issues) 与 Pull Request。提交前请遵守本仓库四条工程红线：**零第三方 npm 依赖**、**全仓追踪态零 `.json` 文件**、**零内置 AI**、**本机软链实体对原目录零写入**。

在本地运行全量测试（8 组共 30 项测试，已在 macOS 与 Windows 实测全绿）：

```bash
# macOS / Linux / Git Bash
node --test test/*.test.mjs
```

```powershell
# Windows PowerShell
node --test test\global-install-create.test.mjs test\group-add-remove.test.mjs test\nav-and-e2e.test.mjs test\semver-and-parsers.test.mjs test\sync-pull-push.test.mjs test\validate-gates.test.mjs
```

更多文档：[文档索引](./docs/index.md) · [大系统架构与模块分层](./docs/ARCHITECTURE.md) · [产品需求真相源](./docs/REQUIREMENTS.md) · [变更日志](./CHANGELOG.md)

---

## 许可证

本项目采用 **[MIT + NO CLAUDE License (MITNC-1.0)](./LICENSE)**（SPDX 标识：`LicenseRef-MITNC-1.0`），完整条款见根目录 [LICENSE](./LICENSE)。
