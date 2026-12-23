# `bulk` 命令与参数完整参考

## 目录

- [全局选项与寻址规则](#全局选项与寻址规则)
- [全局项目集与安装管理](#全局项目集与安装管理)
- [逻辑仓库组管理](#逻辑仓库组管理)
- [精准纳管与实体生命周期](#精准纳管与实体生命周期)
- [按权限安全批量同步与刷新](#按权限安全批量同步与刷新)
- [纯程序化校验、门控与草稿导出](#纯程序化校验门控与草稿导出)
- [分层 Agent 导航](#分层-agent-导航)
- [退出码约定与 CI 集成](#退出码约定与-ci-集成)

---

## 全局选项与寻址规则

```bash
bulk [-w <全局项目集名|路径>] [--timeout <秒>] <子命令> [参数] [选项]
```

| 选项 | 说明 |
|---|---|
| `-w`, `--workspace <名\|路径>` | 可置于子命令前或后；优先在 `~/.bulk/workspaces.yaml` 精确匹配全局项目集名称，未命中时按文件系统路径解析并校验 `.bulk/config.yaml` |
| `--timeout <秒>` | 覆盖单仓 Git 操作超时时间（必须为正数秒，默认取 `.bulk/config.yaml` 中 `sync.timeout_seconds`） |
| `-h`, `--help` | 打印帮助信息并退出 0 |

未传 `-w` 时，从当前目录向上查找 `.bulk/config.yaml`（遇到 `.tmp` 隔离边界即停止）。

---

## 全局项目集与安装管理

此类命令不要求当前目录位于某个项目集内：

| 命令 | 行为与关键选项 |
|---|---|
| `bulk create [./]<目录> [--name <全局名>]` | 先校验全局名合法（`^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`）且在 `~/.bulk/workspaces.yaml` 中唯一（冲突硬失败、零落盘）；创建标准项目集工作区（含 `.gitignore`、仅声明项目集并承载项目全局记忆的 `AGENTS.md`、`docs/`、`CHANGELOG.md`、`.bulk/` 元数据与 `post-merge` hook，由全局 `bulk` 驱动），按需 `git init -b main` 并写入全局注册表 |
| `bulk list` | 列出 `~/.bulk/workspaces.yaml` 中所有已注册项目集的名称、路径、磁盘存在状态及实体数（活跃/总计） |
| `bulk unregister <全局名>` | 仅从 `~/.bulk/workspaces.yaml` 删除登记记录，绝不删除磁盘上的项目集目录 |
| `bulk uninstall [--home <目录>] [--yes \| -y] [--dry-run]` | 预览或执行安全卸载：非交互终端未传 `--yes` 或传入 `--dry-run` 仅输出卸载计划并退出 0；确认后仅删除经 `lstatSync` 核验且目标位于 `$BULK_HOME` 内的受管软链，再删除 `$BULK_HOME`，绝不删除用户项目集目录及其他技能（并拒绝删除根目录、用户主目录或含已注册项目集的目录） |

---

## 逻辑仓库组管理

顶层目录除保留项（`.` 开头、`docs`、`engineering-context`、`AGENTS.md`、`README.md`、`GEMINI.md`、`CHANGELOG.md`）外，目录即逻辑仓库组，支持任意深度嵌套。

| 命令 | 说明 |
|---|---|
| `bulk group create <组路径>` | 创建逻辑组目录（如 `services/core`、`skills/common`）；拒绝保留名、`..`、绝对路径、与已有实体重名或在子仓源码目录内嵌组 |
| `bulk group list` | 树形输出全部逻辑组与下属实体及状态标签（`light`、`archived`、`branch:<名>`） |
| `bulk group move <实体ID> <目标组路径\|/>` | 移动实体至指定组或根层 `/`；目标路径已存在软链或非空目录时阻止移动；实仓存在未提交改动或活跃开发 worktree 时阻止移动，移动后自动重算子仓 `.bulk` 相对软链深度；本机软链实体仅移动软链本身，不阻断原目录工作态、不向原目录写入 `.bulk`；移动后同步更新集中定位卡与摘要 |

---

## 精准纳管与实体生命周期

| 命令 | 参数与行为 |
|---|---|
| `bulk add <本机路径\|git-url>` | 精准登记子项目并提取双文件（顶层 `engineering-context/dependencies/*.md` 与 `CHANGELOG.md`），绝不做全盘扫描。传入本机 Git 工作树路径时（无论 `--light` 还是 `--real`），只读读取其 `origin`（无远端则取本机路径）与当前分支，**绝不改动原本地目录**；若目标路径已存在同名 Git 仓且 `origin` 一致则自动接管（不一致拒绝覆盖）；传入普通文件或非 Git 目录报错退出 1 |
| `--group <组>` | 指定实体所属嵌套组（默认根层 `/`） |
| `--branch <分支>` | 绑定指定分支（同仓不同分支生成独立分身，分支 `/` 转为 `-`） |
| `--id <ID>` | 显式指定全局唯一实体 ID（禁止与工作区内其他实体重名） |
| `--light`（**默认**） | 远端 URL 与本地裸仓（无工作树）仅提取双文件并创建带 `.bulk` 软链的空壳与定位卡骨架；本机 Git 工作树路径直接创建指向原目录的目录软链（Windows 为 junction）并本地提取双文件，**零侵入原目录**（不写 `.bulk`、不改 `.git/info/exclude`，软链路径记入 `.bulk/.local/state.yaml`）；对已登记空壳执行 `bulk add <本机路径>` 可就地升级为本机软链实体（前提：本机仓规范化 `origin` 与分支须匹配已有空壳，非默认分支须传 `--branch`；已归档实体保持归档不升级；已物化实仓不降级为软链）；后续 `pull` 仅刷新元信息 |
| `--real` | 与 `--light` 互斥（同传报错退出 1）；标记为非轻量并**立即干净克隆**进项目集目录（本机路径优先按 `origin` 克隆、无远端从本机路径克隆）；无权限远端降级为空壳并记录 `.bulk/.local/state.yaml` |
| `--transitional` | 过渡降级标记：校验时将缺文档、定位卡超 5K、架构漂移降为告警，但**永不降级**循环依赖与明文凭据 |
| `--no-cascade` | 禁用作用域内依赖的自动级联引入（默认受 `.bulk/config.yaml` 中 `cascade_allowlist` 白名单 fail-closed 保护，白名单为空时自动拒绝级联） |
| `--source <local\|ci>` | 标记本次摘要刷新来源（默认 `local`） |
| `bulk remove <实体ID>` | 删除 `.bulk/` 登记与集中定位卡；实仓清理 `.bulk` 软链并保留本地源码目录，本机软链实体仅移除软链本身且绝不删除原本地目录；若仍被活跃实体依赖则告警 |
| `bulk archive <实体ID>` / `bulk unarchive <实体ID>` | 归档下线或重新激活实体 |

---

## 按权限安全批量同步与刷新

| 命令 | 参数与行为 |
|---|---|
| `bulk pull` | 按权限安全批量拉取所有非归档、非轻量实仓实体；本机软链实体默认跳过拉取以保护原目录、仅刷新元信息（加 `--materialize` 克隆独立实仓）；无权限跳过留空壳且不覆写共享摘要；脏工作区、非目标分支、分叉冲突、超时均安全跳过保留现场；页头只读提醒项目集元仓是否落后远端 |
| `--group <组>` / `--entity <ID>` | 缩小作用范围到指定嵌套组（含子组）或单个实体 |
| `--materialize` | 将轻量（`light: true`）实体实体化克隆为独立完整本地仓库并清除 `light` 标记与 `local_link`；若原为本机软链实体，先在 `<workspace>/.tmp/` 原子克隆成功后再仅移除软链移入实仓，远端不可达/无权限/克隆失败时保留原软链与 `local_link` 不变，绝不改动原本地目录 |
| `--source <local\|ci>` | 标记本次拉取刷新的摘要来源（默认 `local`） |
| `bulk push` | 两步安全推送：先执行本地校验并打印含「本地校验状态」列的预检表；校验失败默认标红跳过；跳过脏工作区、非目标分支、远端领先、受保护分支（`merge-gate="pr"` / 配置清单 / 远端拒收）、轻量（本机软链实体/空壳）与归档实体。非交互终端未传 `--yes` 仅打印预检表退出 0 |
| `--yes` / `-y` | 跳过交互确认执行推送（仍遵守校验失败跳过与保护分支红线） |
| `--force-invalid` | 放行本地校验失败的实体参与推送 |
| `bulk refresh [--group <组>] [--source <local\|ci>] [--quiet]` | 补建空壳与 `.bulk` 软链（遇本机软链实体自动跳过不向原目录写入 `.bulk`），提取双文件并重算 `.bulk/summary.yaml` 与 `.bulk/STATUS.md` |

---

## 纯程序化校验、门控与草稿导出

| 命令 | 行为 |
|---|---|
| `bulk validate [--group <组>] [--entity <ID>] [--strict]` | 全量/按范围校验：集中定位卡（存在、`- 一句话定位：`、≤5,000 字符）、依赖声明格式与凭据、子仓 `.gitignore` 误忽略依赖目录、本地 4 类构建清单（`package.json` / `go.mod` / `pyproject.toml` / `pom.xml`）版本漂移、归档引用、循环依赖、以及 `docs/ARCHITECTURE.md` 预期表 vs 实际依赖架构漂移（默认告警、`--strict` 阻断） |
| `bulk validate --check-merge <目录\|实体ID> [--base <ref>]` | 上游合入前 CHANGELOG 护栏：校验相较基线在 `## 未发布` 真正新增至少 1 条且 `不兼容` 含接口名与旧/新/迁移（兼容 `merge-gate="pr"` 发版提交核对新版本节） |
| `bulk validate --check-release <目录\|实体ID>` | 上游发版 SemVer 升位门控：校验最新发版节标题 `X.Y.Z — YYYY-MM-DD`、`1.x+` 含不兼容必升主版本、`0.x` 含不兼容至少升次版本、历史节豁免 |
| `bulk validate --check-upgrade <下游> --upstream <上游> [--target <版本\|未发布>]` | 下游升级 5 步自主程序化侦测：读下游声明与调用点 → 优先本地上游 `CHANGELOG.md`、回退 `.bulk/summary.yaml`、无工作区优雅降级 → 校验允许版本范围与 `(旧锁定, 目标]` → 按接口名精确交集输出受影响调用点与迁移步骤（交集为空但区间有不兼容项时输出兜底人工核对告警） |
| `bulk validate --upstream-impact <上游实体ID>` | 上游 Spec 兼容取舍反查：输出全部作用域内下游、锁定版本、允许版本范围与依赖接口（无工作区时优雅降级退出 0） |
| `bulk export-deps-draft [--group <组>]` | 只读导出符合固定表头的 `## 预期项目间依赖表` Markdown 草稿，供人工审校贴入 `docs/ARCHITECTURE.md` |

---

## 分层 Agent 导航

| 命令 | 行为 |
|---|---|
| `bulk nav [--group <组>]` | **Layer 1**：输出按嵌套组组织的极简总索引（一句话定位、当前版本、扇入/扇出、漂移/异常标记及上次刷新时间与来源） |
| `bulk nav <实体ID>` | **Layer 2**：输出单实体 1～2 跳上下游依赖、最近公开不兼容摘要及集中定位卡全文 |
| `bulk nav <组路径\|关键词>` | 命中组路径时输出该组 Layer 1 索引；否则按 ID、组、定位卡、接口名与不兼容变更关键词检索 |

---

## 退出码约定与 CI 集成

| 退出码 | 含义 |
|---|---|
| `0` | 命令成功；或 `validate` 仅含告警/提示；或 `push` / `uninstall` 非交互预检安全退出；或单仓无工作区优雅降级 |
| `1` | 参数非法/互斥、全局名冲突、工作区未定位、移动保护阻断、凭据/注入拦截，或 `validate` 命中阻断项 |

**子仓 CI 常用示例**（检出项目集至 `.tmp/my-workspace` 后跨目录调用）：

```bash
export PATH="$HOME/.bulk/bin:$PATH"
bulk -w .tmp/my-workspace validate --check-upgrade . --upstream core-sdk
bulk validate --check-merge . --base "origin/${GITHUB_BASE_REF}"
bulk validate --check-release .
```
