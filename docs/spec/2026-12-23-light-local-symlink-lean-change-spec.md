---
lifecycle: active
superseded_by: ''
archived: ''
last_confirmed: '2026-12-23'
authority_refs:
  - 'bulk add <本机路径>（默认 --light）：在项目集目录创建指向原本地目录的软链（零侵入原目录，不写 .bulk 或 .git/info/exclude），本机软链路径记入 .bulk/.local/state.yaml，共享 registry.yaml 仍仅记远端 origin'
  - 'parsers.mjs#parseDependencyFile：正确解析带 @scope/pkg 前缀的依赖名与带附加说明/加粗标记的锁版本行'
---

# Lean Change Spec — 本机路径默认轻量软链与 `@scope/pkg` 依赖解析修复

- **Owner**：weidwonder
- **Triage 复核**：四问全否、单仓影响面清晰 → 走 Lean 路径（含 `dw-bug-diagnosis` 红回路）。

## 改什么（现状 → 期望）

1. **本机路径默认 `--light` 软链**：
   - 现状：`bulk add <本机路径>`（默认 `--light`）在项目集目录建空壳目录（仅含 `.bulk -> ../.bulk`），未软链到本机原目录。
   - 期望：`bulk add <本机路径>`（默认 `--light`）在项目集目录直接创建软链 `<工作区>/[组/]<id> -> <本机原路径>`（Windows 使用 junction），**不向原本地目录写入任何文件（不写 `.bulk`、不改 `.git/info/exclude`）**；共享 `registry.yaml` 仍仅记录远端 `origin`（无远端才记本机路径），本机软链记录在 `.bulk/.local/state.yaml`。对已登记但本地为空壳的实体重复执行 `bulk add <本机路径>`（默认 `--light`）可就地升级为本机软链。
   - 配套边界：
     - `bulk add <git-url>`（默认 `--light`）：无本机目录，维持空壳占位。
     - `bulk add <本机路径|git-url> --real`：克隆独立实仓（与现行一致）。
     - `refresh` / `pull`：遇软链不写入 `.bulk`、不改原目录；`pull --materialize --entity <id>` 先仅移除软链再克隆独立实仓。
     - `group move`：软链实体仅移动软链本身，不阻断原目录工作态、不向原目录写 `.bulk`。
     - `remove`：软链实体仅移除软链本身，绝不删除原本地目录。
     - `push`：软链轻量实体安全跳过（`light_or_stub`）。
2. **修复 `@scope/pkg` 依赖声明解析 bug**：
   - 现状：`parseDependencyFile` 按第一个 `@` 切分，导致 `` `@myclaws/sdk` @ **0.9.2 启动优化包**（...） `` 被错切为 `upstream_name: "`"` 且 `locked_version` 吞入整段说明文字。
   - 期望：优先按 `\s+@\s+` 切分（次选允许前导 `@` 的 `^(@?[^@\s]+?)@([^\s].*)$`），剥离包名与版本外侧反引号/加粗标记，并从版本说明中提取干净 SemVer（或 `未发布`）。

## 影响范围 / 不做什么

- 影响：`cli/lib/store.mjs`、`cli/lib/sync.mjs`、`cli/lib/parsers.mjs`、`test/global-install-create.test.mjs`、`test/semver-and-parsers.test.mjs`、`README.md`、`skills/repo-bulk/`、`docs/REQUIREMENTS.md`、`engineering-context/cards/repo_bulk/`、`CHANGELOG.md`。
- 不做：不改变 `--real` 行为，不向原本地仓库写入任何文件，不引入第三方依赖或 `.json` 追踪文件。

## 兼容取舍（用户拍板，2026-12-23，拍板人 weidwonder）

- `bulk add <本机路径>`（默认 `--light`）由「建空壳目录」改为「直接创建指向原目录的软链且零侵入原目录」→ **确认采用**（拍板人 `weidwonder`，2026-12-23）。

## 替换清单

| 被取代物 | 类型 | 取代者 | 处置 |
|---|---|---|---|
| `addEntity` 对 `--light` + 本机路径调用 `ensureStubAndBulkLink` 建空壳 | 分支行为 | `ensureEntityLocalSymlink`（软链原目录、零侵入） | 替换 |
| `parsers.mjs` 朴素 `/^(.+?)\s*@\s*(.+)$/` 切分逻辑 | 正则 | 兼容 `@scope/pkg` 与加粗/后缀说明的切分提取逻辑 | 替换 |

## 验收标准

- AC-001：`bulk add <本机路径>`（默认 `--light`）创建目录软链指向原路径，原本地目录无 `.bulk`、无 `.git/info/exclude` 改动、`git status` 零变化；`extract_mode` 为 `local`。
- AC-002：对软链轻量实体执行 `refresh` / `validate` / `nav` / `group move` / `pull` / `push` / `pull --materialize` / `remove` 均正确工作且绝不改动或误删原本地目录。
- AC-003：对已登记空壳实体再次执行 `bulk add <本机路径>` 自动升级为本机软链。
- AC-004：`parseDependencyFile` 正确解析 `` `@myclaws/sdk` @ **0.9.2 启动优化包**（说明） `` → `upstream_name: "@myclaws/sdk"`, `locked_version: "0.9.2"`，以及 `@scope/pkg@1.2.3`。

## 过稿记录

- 2026-12-23 ｜ 已定稿 ｜ 拍板人 weidwonder ｜ 确认 `--light` + 本机路径直接软链且零侵入原目录、并修复 `@scope/pkg` 依赖解析 bug
