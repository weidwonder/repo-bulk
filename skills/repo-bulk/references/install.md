# `bulk` 跨平台安装、宿主技能软链与安全卸载

## 目录

- [支持平台与前置条件](#支持平台与前置条件)
- [安装位置、`BULK_HOME` 优先级与目录布局](#安装位置bulk_home-优先级与目录布局)
- [执行安装（macOS / Linux / Windows）](#执行安装macos--linux--windows)
- [宿主 AI 工具自动软链与冲突保护](#宿主-ai-工具自动软链与冲突保护)
- [PATH 配置与直调路径](#path-配置与直调路径)
- [版本对齐检查与状态/零凭据隔离](#版本对齐检查与状态零凭据隔离)
- [安全卸载与恢复](#安全卸载与恢复)

---

## 支持平台与前置条件

| 平台 | 架构 | 前置依赖 |
|---|---|---|
| macOS | arm64 / x64 | Node.js ≥20、Git CLI |
| Linux | x64 / arm64 | Node.js ≥20、Git CLI |
| Windows | x64 / arm64 | Node.js ≥20、Git CLI（PowerShell / Git Bash） |

`bulk` 运行时零第三方 npm 依赖（仅使用 Node.js 内置模块），无需执行 `npm install` 或 `npm install -g`；不修改系统级环境变量或全局配置文件，默认仅在用户可写的 PATH 目录可选建软链，可用 `--no-bin-link` 关闭。

---

## 安装位置、`BULK_HOME` 优先级与目录布局

> **运行时与技能分发说明**：本技能目录（`skills/repo-bulk/`）不重复携带 `cli/` 源码副本，权威 CLI 运行时由 `repo_bulk` 仓库根目录的 `install.mjs` 统一安装至 `$BULK_HOME/app/cli/`，并由各宿主工具将技能目录软链至 `$BULK_HOME/skills/repo-bulk/`，从而支持开发者终端、Git Hook、CI 与多个宿主 AI 工具共用同一份唯一版本。

**`BULK_HOME` 解析优先级**（从高到低）：
1. 显式传入的 `--home <目录>`（支持 `install.mjs` 与 `bulk uninstall`）
2. 环境变量 `BULK_HOME`
3. 经由 `<安装根目录>/bin/bulk` 或 `<安装根目录>\bin\bulk.cmd` 调用时，入口脚本自动推导出的自身安装根目录
4. 默认路径：macOS / Linux 为 `~/.bulk/`，Windows 为 `%USERPROFILE%\.bulk\`

安装后的完整目录布局如下（仅落于隔离目录 `$BULK_HOME` 内）：

```text
$BULK_HOME/
├── app/cli/                # bulk 纯程序化 CLI 运行时副本
├── bin/
│   ├── bulk                # macOS / Linux 可执行入口（Node 20+ 兼容，chmod +x）
│   └── bulk.cmd            # Windows 批处理入口
├── skills/
│   └── repo-bulk/          # Agent 技能权威安装源（由宿主工具软链指向此处）
├── install-manifest.yaml   # 安装状态与受管软链清单（不含任何凭据）
└── workspaces.yaml         # 全局项目集名称 ↔ 本地路径注册表（升级重装时保留）
```

---

## 执行安装（macOS / Linux / Windows）

执行安装前，先定位本机已克隆的 `repo_bulk` 仓库路径；若不确定路径或本机尚未克隆，先向用户询问 `repo_bulk` 本地路径（或先 `git clone` 该仓库），再执行 `install.mjs`（支持幂等重装更新，重装保留既有 `workspaces.yaml`）：

### macOS / Linux

```bash
# 预览安装计划（零写入）
node <repo_bulk 路径>/install.mjs --dry-run

# 执行全局安装到 ~/.bulk/ 并自动软链本机已安装的宿主工具
node <repo_bulk 路径>/install.mjs
```

### Windows（PowerShell）

```powershell
# 预览安装计划（零写入）
node <repo_bulk 路径>\install.mjs --dry-run

# 执行全局安装到 %USERPROFILE%\.bulk\（宿主目录软链自动使用 junction）
node <repo_bulk 路径>\install.mjs
```

### 可选安装参数

| 参数 | 说明 |
|---|---|
| `--home <目录>` | 自定义安装根目录（必须为非空目录路径且不以 `-` 开头） |
| `--no-bin-link` | 仅安装到 `$BULK_HOME/bin/`，不向其他用户 PATH bin 目录创建软链 |
| `--dry-run` | 仅打印安装或卸载计划，不做任何文件系统变更 |
| `--uninstall` | 触发安全卸载流程 |
| `--yes` / `-y` | 配合 `--uninstall` 跳过交互确认直接执行卸载 |
| `--help` / `-h` | 打印安装器帮助信息并退出 0 |

---

## 宿主 AI 工具自动软链与冲突保护

安装器复制 `skills/repo-bulk/` 到 `$BULK_HOME/skills/repo-bulk/` 后，自动探测以下宿主目录是否存在：

| 宿主工具 | 探测条件 | 创建的软链位置 | 指向目标 |
|---|---|---|---|
| Codex | `~/.codex` 存在 | `~/.codex/skills/repo-bulk` | `$BULK_HOME/skills/repo-bulk` |
| Antigravity | `~/.gemini` 或 `~/.gemini/config` 存在 | `~/.gemini/config/skills/repo-bulk` | `$BULK_HOME/skills/repo-bulk` |
| ZCode | `~/.zcode` 存在 | `~/.zcode/skills/repo-bulk` | `$BULK_HOME/skills/repo-bulk` |

安全保护规则：
- 未检测到宿主目录 → 自动跳过，不创建空宿主目录。
- 目标已是本工具软链（指向 `$BULK_HOME/skills/repo-bulk`）→ 幂等跳过。
- 目标已存在真实目录或指向外部路径的软链 → **告警跳过、绝不覆盖**。
- 其他未列出的宿主环境 → 手动将其技能目录软链至 `$BULK_HOME/skills/repo-bulk` 即可复用。

---

## PATH 配置与直调路径

- **macOS / Linux**：若 `$BULK_HOME/bin` 尚未在 `PATH` 中，安装器优先探测已在 `PATH` 且当前用户可写的目录（依次检查 `~/.local/bin`、`~/bin`、`/opt/homebrew/bin`、`/usr/local/bin`），仅在 `<目录>/bulk` 不存在或已指向 `$BULK_HOME/bin/bulk` 时创建软链（绝不覆盖其他工具的同名 `bulk`）。若均不可用或传了 `--no-bin-link`，将如下配置写入 `~/.zshrc` 或 `~/.bashrc`：
  ```bash
  export PATH="$HOME/.bulk/bin:$PATH"
  ```
  或始终使用确定路径直调：`${BULK_HOME:-$HOME/.bulk}/bin/bulk <命令>`。
- **Windows（PowerShell）**：将 `%USERPROFILE%\.bulk\bin` 加入用户环境变量 `Path`（当前会话可临时执行 `$env:Path += ";$env:USERPROFILE\.bulk\bin"`），或直调：`& "$env:USERPROFILE\.bulk\bin\bulk.cmd" <命令>`。

验证安装就绪：

```bash
bulk --help
# 或直调兜底路径：
"${BULK_HOME:-$HOME/.bulk}/bin/bulk" --help
```

---

## 版本对齐检查与状态/零凭据隔离

- **版本对齐检查**：若怀疑已安装的 `bulk` CLI 与当前技能指令版本不一致，比对 `$BULK_HOME/install-manifest.yaml` 中的 `bulk_version` 与本技能 `SKILL.md` frontmatter 中的 `metadata.version`；若不一致，重新运行 `node <repo_bulk 路径>/install.mjs` 即可无损升级并保留既有 `workspaces.yaml`。
- **零凭据隔离**：安装状态记录在 `$BULK_HOME/install-manifest.yaml`，全局项目集索引记录在 `$BULK_HOME/workspaces.yaml`；`bulk` **不保存任何账号密码或 Token 凭据文件**，全部 Git 网络操作以非交互模式复用本机既有 SSH 密钥或系统 Git Credential Helper。

---

## 安全卸载与恢复

两条入口等效（`bulk uninstall` 与 `node <repo_bulk 路径>/install.mjs --uninstall`）：

```bash
# 第一步：演练预览卸载清单（零删除）
bulk uninstall --dry-run

# 第二步：确认无误后执行卸载（非交互环境必须显式传 --yes / -y）
bulk uninstall --yes
```

卸载安全边界：
1. 拒绝将文件系统根目录、用户主目录，或与已注册项目集重合/为其祖先的目录作为 `BULK_HOME` 删除。
2. 逐条核验每条待删软链（`lstatSync` 确认确为软链且目标位于 `$BULK_HOME` 内部）；任何非软链目录或指向外部的软链均跳过保护（Windows junction 仅删除重解析点，不递归目标目录）。
3. 移除全部已核验的受管软链（宿主技能软链与可选 PATH bin 软链）及 `$BULK_HOME/` 目录本身。
4. **绝不删除** `$BULK_HOME/workspaces.yaml` 中登记的任何用户项目集工作区目录或子项目源码；如需再次使用，重新运行 `node <repo_bulk 路径>/install.mjs` 即可恢复。
