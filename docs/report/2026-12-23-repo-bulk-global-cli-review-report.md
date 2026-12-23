---
lifecycle: active
superseded_by: ''
archived: ''
last_confirmed: '2026-12-23'
authority_refs:
  - '无（本报告为全局命令行、注册表、技能包与卸载改造分支的代码评审门记录）'
---

# repo_bulk 全局命令行、注册表与技能包 · 代码评审门报告

- **评审范围**：`repo_bulk` 任务分支 `feat/bulk-global-cli`（基点 `main`）
- **对象面**：P（`install.mjs`、`cli/**/*.mjs`、`.bulk/hooks/post-merge`）+ K（`skills/repo-bulk/`）
- **轴集合**：`{A 规范轴, B 忠实轴, C 残留轴, D 文档轴, S skill 原则轴}`（三组独立子代理）
- **最终结论**：**0 P0 / 0 P1**（两轮评审全部清零；替换清单 5/5 核销，追踪态 0 `.json` 文件）

## 第一轮发现与处置

- **A 规范轴**：2 条 P0（Node 20 无扩展名包装器 ESM 语法错误→改 CommonJS 且自动推导 `BULK_HOME`；Windows junction 卸载 `EPERM`→新增安全删链回退非递归 `rmdirSync`）、4 条 P1（修复 PATH bin 冲突哑闸、严格校验 `--home`、卸载破坏性路径护栏、DRY 抽取 `askYesNo`/`isDirectRun`）、3 条 P2（删未用死分支、隔离 `runCli` `BULK_HOME` 与前缀碰撞测试）→ 全部修复（仅保留 `global.mjs` 后续拆分模板模块的非阻断 P2 建议）。
- **B 忠实轴**：3 条 P1（`valueFlags` 严格校验 `--name`/`--group` 等漏值空值、`resolveAddInput` 拒绝普通文件）、2 条 P2（`create` 拒绝非空目录、`post-merge` 读 `BULK_HOME`）→ 全部修复。
- **C 残留轴**：0 P0 / 0 P1、1 条 P2（删未用 `explicitCandidates`/`candidateBinDirs`）→ 全部关闭，替换清单 5/5 核销。
- **D 文档轴**：3 条 P1（旧 Overview/Spec 路径与 `authority_refs` 对齐、`docs/index.md` 修订指针）、3 条 P2（新 Overview §12 状态、Coding Plan 修正、`README.md` 补更多文档链接）→ 全部关闭。
- **S skill 原则轴**：3 条 P0（`install.md` 补安装前定位仓库指引、`bin/bulk` 与 `bulk.cmd` 自动推导 `BULK_HOME`、`SKILL.md` 新增场景入口路由）、4 条 P1 与 1 条 P2（参数补全、版本差异检查、`bulk refresh` 前置提醒、`add` 本机路径说明、L3 宿主降级表述与跨平台措辞微调）→ 全部关闭。

## 第二轮复审结果

- **A / B / C / D / S 五轴**：全部 **0 P0 / 0 P1**（B/C/D/S 四轴本轴无发现）；全量测试 29/29 PASS、`ctx lint-cards` 0 违规、`ctx probe` 11/11 GREEN（100%）。
