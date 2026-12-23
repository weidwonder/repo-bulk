---
lifecycle: active
last_confirmed: '2026-12-23'
authority_refs:
  - 'repo_bulk 大系统架构真相源与预期项目间依赖表'
---

# 大系统架构设计（ARCHITECTURE）

> 本文档坚持**设计优先**：用于陈述本大系统的顶层分层、嵌套仓库组规划与预期项目间依赖关系。
> `bulk validate` 会解析本文档中的「预期项目间依赖表」，并与各子项目实际提取出的作用域内依赖边进行交叉比对以检测架构漂移。
> 可通过 `bulk export-deps-draft` 从当前实际依赖导出表格草稿供审校贴入。

## 顶层架构与模块分层

```mermaid
flowchart TD
    INST["全局安装/卸载器<br/>install.mjs → ~/.bulk/{app,bin,skills}"] --> CLI["全局纯程序化 CLI<br/>cli/bulk.mjs (~/.bulk/bin/bulk)"]
    INST --> SK["随附 Agent 技能<br/>skills/repo-bulk/ → Codex/Antigravity/ZCode"]
    ARCH["设计真相源与项目全局记忆<br/>docs/ARCHITECTURE.md + AGENTS.md"] --> CLI
    META["集中元数据层 + 全局注册表<br/>~/.bulk/workspaces.yaml + .bulk/{config,registry}.yaml"] --> CLI
    CLI -->|"仅提取顶层 dependencies/*.md + CHANGELOG.md"| CHILD["嵌套仓库组与子项目目录"]
    CLI --> SUM["共享脱敏摘要<br/>.bulk/summary.yaml + .bulk/STATUS.md"]
    CLI --> LOCAL["本机隔离态 (gitignored)<br/>.bulk/.local/state.yaml"]
```

### 核心引擎模块职责

| 模块路径 | 职责 |
|---|---|
| `install.mjs` | 零依赖全局安装与卸载入口（安装运行时、入口脚本与技能包至用户全局 `.bulk` 目录，并自动软链宿主工具） |
| `cli/bulk.mjs` | 全局 `bulk` CLI 参数解析（含 `-w` 与 `--workspace` 跨目录寻址、超时控制）与全部 15 条子命令分发入口 |
| `cli/lib/global.mjs` | `BULK_HOME` 与全局项目集注册表管理、`create` / `list` / `unregister`、宿主工具（Codex / Antigravity / ZCode）探测软链与安全 `uninstall` |
| `cli/lib/yaml.mjs` | 零依赖 YAML 子集、Markdown frontmatter 与表格解析/序列化 |
| `cli/lib/git.mjs` | 非交互 Git 执行、参数注入防护、明文凭据拦截、URL 标准化、worktree/领先落后探测与双文件 ref 提取 |
| `cli/lib/semver.mjs` | 严格 SemVer 解析、范围匹配（`^`/`~`/`>=`/`||` 等）、默认范围推导与发版升位校验（含 `0.x` 规则） |
| `cli/lib/parsers.mjs` | 顶层 `dependencies/*.md`、`CHANGELOG.md`、4 类构建清单、预期依赖表、子仓 `AGENTS.md` 与定位卡解析 |
| `cli/lib/store.mjs` | 保留名与嵌套组安全校验、`.bulk/config.yaml` 工作区向上探测、`.bulk` 相对软链与子仓 Git exclude 维护、YAML 持久化与有界并发工具 |
| `cli/lib/extract.mjs` | 极简双文件提取、脱敏摘要构造、真实 `validation_status` 与扇入/扇出计算、`.bulk/STATUS.md` 渲染及双层隔离 |
| `cli/lib/sync.mjs` | `group`、`add`（本机路径/Git 地址、默认 `--light`、显式 `--real` 立即克隆、白名单 fail-closed 级联）、`remove`、`archive`/`unarchive`、按权限并发 `pull`/`push`/`refresh` |
| `cli/lib/validate.mjs` | 全量/严格校验、设计 vs 现实架构漂移、`export-deps-draft`、合入前/发版门、下游 5 步升级侦测与上游 Spec 反查 |
| `cli/lib/nav.mjs` | Agent 分层导航（Layer 1 按组总索引与 Layer 2 1～2 跳上下游明细及定位卡） |
| `skills/repo-bulk/` | 面向 AI Agent 的 `repo-bulk` 技能包（入口 `skills/repo-bulk/SKILL.md`、命令参考 `skills/repo-bulk/references/commands.md`、多仓协作原则与安全红线 `skills/repo-bulk/references/collaboration.md`、安装文档 `skills/repo-bulk/references/install.md`） |

## 嵌套仓库组规划

| 组路径 | 职责边界 | 说明 |
|---|---|---|
| `/`（根层） | 未分组的顶层独立实体或级联引入的初始落点 | 后续可通过 `bulk group move` 归入具体嵌套组 |

## 预期项目间依赖表

> 表头固定为 `| 下游实体 | 上游实体 | 允许版本范围 | 依赖说明 |`（按实体 ID 引用；留空或仅含示例行时默认视为零预期作用域内依赖）。

| 下游实体 | 上游实体 | 允许版本范围 | 依赖说明 |
|---|---|---|---|
| — | — | — | — |
