# repo_bulk — 大系统级多仓库元工作区 CLI

`repo_bulk` 是面向同一大系统多子仓库协同的纯程序化命令行工具（`bulk`）与元工作区规范：

- **零外部依赖**：仅依赖 Node.js ≥20 与 Git CLI，无需 `npm install`，追踪态零 `.json` 文件（配置与状态统一 YAML，文档统一 Markdown）。
- **零内置 AI / 零外置启动器**：全部提取、同步、校验、门控与分层导航严格确定性执行；自带符合 `skill-principle` 的 `repo-bulk` Agent 技能，安装时自动软链至 Codex / Antigravity / ZCode。
- **设计优先与安全隔离**：`docs/ARCHITECTURE.md` 定义预期项目间依赖表，共享 `.bulk/summary.yaml` 仅存脱敏结构化摘要（不含源码与内部调用点），无权限子项目自动跳过留空壳且绝不覆写共享摘要。

---

## 1. 环境要求与一键全局安装

**环境要求**：Node.js ≥20、Git CLI（支持 macOS / Linux / Windows）。

克隆本仓库后，在仓库根目录执行安装器：

```bash
# 可选：先预览安装计划（不写任何文件）
node ./install.mjs --dry-run

# 执行全局安装至 ~/.bulk/（可用 BULK_HOME 或 --home 覆盖）
node ./install.mjs
```

安装器会自动完成：
1. 将 CLI 运行时安装至 `~/.bulk/app/cli/`，生成可执行入口 `~/.bulk/bin/bulk`（Windows 同目录生成 `bulk.cmd`）。
2. 将 Agent 技能安装至 `~/.bulk/skills/repo-bulk/`，并自动探测本机已安装的宿主工具创建软链：
   - Codex：`~/.codex/skills/repo-bulk`
   - Antigravity：`~/.gemini/config/skills/repo-bulk`
   - ZCode：`~/.zcode/skills/repo-bulk`
   （未安装的跳过；若目标已存在非本工具目录或外部软链，告警跳过、绝不覆盖。）
3. 若本机 `PATH` 中存在可写且无冲突的用户 bin 目录（如 `~/.local/bin`、`/opt/homebrew/bin`），自动创建 `bulk` 软链；否则打印 `PATH` 配置指引：
   ```bash
   # macOS / Linux (zsh/bash)
   export PATH="$HOME/.bulk/bin:$PATH"
   ```
   ```powershell
   # Windows (PowerShell)
   $env:Path += ";$env:USERPROFILE\.bulk\bin"
   ```

验证安装成功：

```bash
bulk --help
```

---

## 2. 快速上手

### 2.1 创建并全局注册项目集

在任意目录新建项目集（仅含元信息与文档，统一由全局 `bulk` 驱动）：

```bash
bulk create ./my-platform
# 如需自定义全局唯一名（默认取目录名）：
bulk create ./my-platform --name platform-v2
```

- 名称已在 `~/.bulk/workspaces.yaml` 中存在时会直接拒绝报错，绝不覆盖旧登记或建目录。
- 查看全部已注册项目集 / 注销全局登记（注销不会删除磁盘目录）：
  ```bash
  bulk list
  bulk unregister my-platform
  ```

### 2.2 纳管子项目（本机路径或 Git 地址，默认 `--light`）

```bash
cd my-platform

# 1. 默认 --light：仅提取双文件（dependencies/*.md 与 CHANGELOG.md），留空壳不拉源码
bulk add https://github.com/org/pay-sdk.git --group libs

# 2. 显式 --real：立即克隆实体仓进项目集目录
bulk add https://github.com/org/order-svc.git --group services/core --real

# 3. 传入本机已有 Git 仓库路径（绝不改动原本地目录）：
#    - 默认 --light：在项目集目录直接创建指向原目录的软链（Windows 为 junction，原目录零写入），
#      共享 registry 仍仅记 origin（无远端才记本机路径），本机软链记入 .bulk/.local/state.yaml；
#      对已登记的空壳实体重复执行此命令可就地升级为本机软链
bulk add ~/projects/user-svc --group services/core
#    - 加 --real：优先按其 origin 干净克隆独立实仓进项目集，无远端时从本机路径克隆
bulk add ~/projects/user-svc --group services/core --real

# 4. 同仓多分支分身与常用选项
bulk add https://github.com/org/pay-sdk.git --branch release/2.0 --group v2 --id pay-sdk-v2
```

> **提示**：`--light` 与 `--real` 互斥，不能同时传入；已按轻量模式（空壳或本机软链）登记的子项目，后续可随时用 `bulk pull --entity <ID> --materialize` 克隆为独立本地实仓（软链实体会先仅移除软链再克隆，原本地目录完好无损）。

### 2.3 组织任意深度嵌套仓库组

```bash
bulk group create services/core
bulk group create skills/domain/billing
bulk group list
bulk group move order-svc services/core   # 有未提交改动或活跃 worktree 时自动阻止移动
bulk group move order-svc /               # 移回根层
```

其他生命周期命令：

```bash
bulk remove <实体ID>       # 删除登记与定位卡（实仓保留源码目录；软链实体仅移除软链，绝不删原本地目录）
bulk archive <实体ID>      # 归档下线
bulk unarchive <实体ID>    # 重新激活
```

---

## 3. 日常同步、校验门控与跨目录使用

### 3.1 跨目录通过全局名称操作（`-w` / `--workspace`）

无需 `cd` 到项目集目录，在任意路径加 `-w <全局项目集名>`（或 `-w <路径>`）即可执行全部子命令：

```bash
bulk -w my-platform nav
bulk -w my-platform validate --strict
bulk -w my-platform pull --group services/core
```

### 3.2 按权限安全批量同步与刷新

```bash
# 拉取当前账号有权访问的非轻量实体；无权限跳过留空壳，脏/冲突/错分支安全跳过
bulk pull [--group <组>] [--entity <ID>] [--materialize]

# 两步安全推送：先输出含「本地校验状态」列的预检清单；非交互终端无 --yes 不推送
bulk push [--group <组>] [--entity <ID>] [--yes] [--force-invalid]

# 补建空壳与 .bulk 软链（跳过本机软链实体、不向原目录写入），重新提取双文件并刷新脱敏摘要与 STATUS.md
bulk refresh [--group <组>] [--source <local|ci>] [--quiet]
```

### 3.3 纯程序化校验、四道门控与草稿导出

```bash
# 全量/按组校验（定位卡 ≤5K、依赖声明、.gitignore 误忽略、4 类构建清单漂移、循环依赖、架构漂移）
bulk validate [--group <组>] [--entity <ID>] [--strict]

# 只读导出 docs/ARCHITECTURE.md「预期项目间依赖表」Markdown 草稿
bulk export-deps-draft [--group <组>]

# 上游合入前 CHANGELOG 门控（兼容 merge-gate="pr" 发版提交）
bulk validate --check-merge <目录|实体ID> [--base <ref>]

# 上游发版严格 SemVer 升位门控（含 0.x 规则与历史节豁免）
bulk validate --check-release <目录|实体ID>

# 下游升级 5 步自主程序化侦测（支持 --target 未发布 预演）
bulk validate --check-upgrade <下游目录|实体ID> --upstream <上游实体ID> [--target <版本|未发布>]

# 上游 Spec 兼容取舍反查全部受影响下游
bulk validate --upstream-impact <上游实体ID>
```

### 3.4 分层 Agent 导航

```bash
bulk nav                         # Layer 1：按嵌套组极简总索引（含刷新时间与来源）
bulk nav order-svc               # Layer 2：1～2 跳上下游依赖 + 最近不兼容摘要 + 完整定位卡
bulk nav createOrder             # 按关键词检索实体、组或接口名
```

---

## 4. 目录结构概览

### 全局安装目录（`~/.bulk/`）

| 路径 | 用途 |
|---|---|
| `~/.bulk/app/cli/` | 全局 CLI 运行时源码 |
| `~/.bulk/bin/bulk`（`bulk.cmd`） | 跨平台可执行入口 |
| `~/.bulk/skills/repo-bulk/` | Agent 技能权威安装源（各宿主软链目标） |
| `~/.bulk/workspaces.yaml` | 全局项目集名称与路径唯一注册表 |
| `~/.bulk/install-manifest.yaml` | 安装版本与受管软链清单 |

### 单个项目集目录（由 `bulk create` 生成）

| 路径 | 用途 |
|---|---|
| `docs/ARCHITECTURE.md` | 设计优先大系统架构与固定表头「预期项目间依赖表」 |
| `AGENTS.md` | 声明本目录为 `repo_bulk` 项目集（指向 `repo-bulk` 技能）并承载本项目的全局记忆 |
| `.bulk/config.yaml` | 项目集配置（`cascade_allowlist`、`protected_branches`、`sync`） |
| `.bulk/registry.yaml` | 已登记子项目列表 |
| `.bulk/repos/<id>/profile.md` | 子项目集中定位卡（强校验含一句话定位且 ≤5,000 字符） |
| `.bulk/summary.yaml` & `.bulk/STATUS.md` | 自动派生的共享脱敏摘要（禁止手工编辑） |
| `.bulk/.local/state.yaml` | 本机隔离状态（无权限访问态与本机软链路径 `local_link`，gitignored，绝不覆写共享摘要） |

---

## 5. CI 集成

仓库 [`ci-templates/`](./ci-templates/README.md) 提供 GitHub Actions、GitLab CI 与阿里云效 Codeup Flow 的定时刷新与子项目门控模板，统一使用全局 `bulk` CLI（零第三方依赖）。

---

## 6. 安全卸载

```bash
# 预览卸载计划（不删任何文件）
bulk uninstall --dry-run

# 执行安全卸载（等效于 node ./install.mjs --uninstall --yes）
bulk uninstall --yes
```

卸载**仅删除** `~/.bulk/` 目录本身及经核验指向 `~/.bulk/` 内部的受管软链，**绝不删除**用户已创建的任何项目集目录、子项目源码或宿主工具中的其他技能。

---

## 7. 常见问题排查

- **安装后终端提示 `command not found: bulk`**：将 `~/.bulk/bin` 加入 `PATH` 后重启终端，或直接调用 `~/.bulk/bin/bulk`（Windows 用 `%USERPROFILE%\.bulk\bin\bulk.cmd`）。
- **`bulk add` 后远端仓目录里只有 `.bulk` 软链没有源码**：`add` 默认启用 `--light`（远端 URL 建空壳，本机路径建指向原目录的零侵入软链）；对已登记空壳执行 `bulk add <本机路径>`（`origin` 与分支须匹配，非默认分支加 `--branch`）可就地升级为软链，或执行 `bulk pull --entity <ID> --materialize` 拉取独立实仓（首次登记时可直接加 `--real`）。
- **提示「白名单拦截」未自动引入上游依赖**：`.bulk/config.yaml` 中 `cascade_allowlist` 为空时默认 fail-closed 拒绝自动级联，请按需填写允许的组织/域名前缀，或手动执行 `bulk add`。
- **某已注册项目集目录被手工删除后 `-w <名>` 报错**：运行 `bulk unregister <全局名>` 清理失效登记即可。

---

## 8. 许可证与更多文档

- **许可证**：本项目采用 **[MIT + NO CLAUDE License (MITNC-1.0)](./LICENSE)**（SPDX 标识：`LicenseRef-MITNC-1.0`），详见仓库根目录 [LICENSE](./LICENSE)。
- [文档索引（现行口径）](./docs/index.md)
- [大系统架构设计与模块分层（ARCHITECTURE）](./docs/ARCHITECTURE.md)
- [产品需求真相源（REQUIREMENTS）](./docs/REQUIREMENTS.md)
