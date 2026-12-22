# AGENTS.md — 多仓库全局工作区（repo_bulk）

本目录是项目集的统一工作区外壳：

- **顶层目录**直接罗列全部已登记项目（`<repo-id>/`）：
  - **已拉取 / 已链接**：直接是真实项目源码目录，可直接阅读或按权限开发；
  - **未拉取 / 无权限**：表面为空目录，内部隐藏的 `<repo-id>/.bulk/` 包含该项目的职责描述、Git 地址、更新时间与已同步文档。
- **所有隐藏元信息、跨项目关系与同步工具**均位于 [`.bulk/`](./.bulk/)。

## 给 Agent 的操作顺序

1. **先看全局现状与实体更新时间**：读 [`.bulk/STATUS.md`](./.bulk/STATUS.md)，了解各仓最新提交、每个实体的更新时间及漂移告警。
2. **查项目间关系**：
   - 业务逻辑划分：[`.bulk/relations/domains.md`](./.bulk/relations/domains.md)
   - 业务逻辑依赖：[`.bulk/relations/business-deps.md`](./.bulk/relations/business-deps.md)
   - 技术依赖（接口、版本、约定）：[`.bulk/relations/tech-deps.md`](./.bulk/relations/tech-deps.md)
   - 跨仓业务场景蓝图：[`.bulk/relations/scenes/`](./.bulk/relations/scenes/README.md)
3. **定位或深入某个项目**：
   - 先看 `<repo-id>/.bulk/profile.md`（职责、Git 地址、归属域）与 `<repo-id>/.bulk/synced/`（已同步的卡片/文档/CHANGELOG）；
   - 需要读源码时，直接访问根目录 `<repo-id>/`；若它仍是空壳且你有权限，可运行 `checkout` 原地拉取或 `scan` 软链本机已有克隆。
   - **禁止手工修改** `.bulk/repos/<id>/synced/`、`.bulk/repos/<id>/meta.yaml`、`.bulk/STATUS.md` 及 `<!-- AUTO:... -->` 自动区块；它们由同步命令派生。

## 常用命令（零依赖，需 Node.js ≥20）

```bash
# 在本目录根运行
node .bulk/scripts/bulk.mjs hydrate                # 在根目录物化所有项目（空壳或软链本机已有仓）
node .bulk/scripts/bulk.mjs scan [目录...]          # 扫描本机已有 Git 仓并更新 .bulk/.local/paths.yaml
node .bulk/scripts/bulk.mjs sync [--repo <id>]     # 跨 Codeup/GitHub/GitLab 增量同步文档与更新时间
node .bulk/scripts/bulk.mjs add <git-url|本地路径>  # 登记新项目并生成 .bulk/repos/<id>/profile.md
node .bulk/scripts/bulk.mjs checkout <repo-id>     # 将空壳项目原地拉取为完整 Git 仓库
node .bulk/scripts/bulk.mjs locate <关键词>         # 查某项目的 Git 地址、本机路径、状态与实体时间
node .bulk/scripts/bulk.mjs impact <repo-id> [词]  # 查上下游业务与技术影响面
node .bulk/scripts/bulk.mjs doctor                 # 体检：断链、未登记依赖、过期核对、权限状态
```

## 权限与边界

- 同步与拉取全程以非交互模式运行（`GIT_TERMINAL_PROMPT=0`）；无权限的仓库自动标 `no_access` 跳过，不阻断其他项目。
- 顶层项目目录均在 `.gitignore` 中；向实体项目内挂载 `.bulk` 时仅写入该项目的 `.git/info/exclude`，绝不污染子仓 `.gitignore`。
