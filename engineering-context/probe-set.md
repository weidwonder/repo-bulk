# Frozen Probe Set — 上下文层防腐检测题集

> 冻结、可打分、每发布周期重跑（`ctx probe`），用于检测 `repo_bulk` 文档真相源与代码事实层的衰减与腐化。

## 探针

| # | 类型 | 输入 | 期望 | severity | weight | status |
|---|---|---|---|---|---|---|
| 1 | capability-mapping | 全局安装、注册表与安全卸载 | repo_bulk :: cli/lib/global.mjs | scored | 1 | |
| 2 | capability-mapping | 嵌套仓库组与精准纳管 | repo_bulk :: cli/lib/sync.mjs | scored | 1 | |
| 3 | capability-mapping | 纯程序化校验、门控与触发器 | repo_bulk :: cli/lib/validate.mjs | scored | 1 | |
| 4 | deprecated-trap | .bulk/scripts/ | deprecated | blocking | 1 | |
| 5 | deprecated-trap | workspace.mjs | deprecated | blocking | 1 | |
| 6 | deprecated-trap | .bulk/relations/ | deprecated | blocking | 1 | |
| 7 | requirement-reachable | docs/REQUIREMENTS.md | ≤2 跳 | blocking | 1 | |
| 8 | architecture-reachable | docs/ARCHITECTURE.md | ≤2 跳 | blocking | 1 | |
| 9 | implementation-usable | docs/ARCHITECTURE.md#顶层架构与模块分层 | usable | scored | 2 | |
| 10 | rationale-traceable | docs/index.md | 全部非空 | scored | 2 | |
| 11 | authority-unique | docs/index.md | 全部唯一 | blocking | 1 | |

## 基线（棘轮）

（空）
