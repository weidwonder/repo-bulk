---
lifecycle: active
superseded_by: ''
archived: ''
last_confirmed: '2026-12-22'
authority_refs:
  - '无（本报告为 repo_bulk 核心引擎分支的代码评审门记录）'
---

# repo_bulk 核心引擎 · 代码评审门报告

- **评审范围**：`repo_bulk` 任务分支 `feat/repo-bulk-v1`（基点 `main`）
- **对象面**：P（程序代码面：`.bulk/scripts/**/*.mjs`、`.bulk/hooks/post-merge`）
- **轴集合**：`{A 规范轴, B 忠实轴, C 残留轴, D 文档轴}`（分两组独立子代理评审）
- **最终结论**：**0 P0 / 0 P1**（两轮评审 + 次轮 A 轴 `isDirectRun` 软链/跨平台 P0 修复与回归测试后全部清零）

## 第一轮发现与处置

- **A 规范轴**：1 条 P0（Git 参数注入防护：`assertSafeGitArg` 与显式 `--` 分隔符）、2 条 P1（`matchesCascadeAllowlist` 空通配符边界与 3 类测试漏闸）、4 条 P2（DRY 共享 `readTwoFilesFromGitRef`、`--timeout` 正数校验、`hasCredentialsInUrl` 畸形 HTTPS 兜底）→ 全部修复并补齐回归测试。
- **B 忠实轴**：1 条 P0（`--check-merge` 未修改 `CHANGELOG.md` 仍有旧未发布条目及仅改历史节的绕过漏洞）、4 条 P1（`validation_status` 刷新重算、交互式 `push` 确认输出、白名单前置防外联探测、`--check-upgrade` 非法 `--target` 拦截）、2 条 P2（空壳脱敏依赖问题校验与非目标分支读取、`--workspace` `path.resolve` 及文档）→ 全部修复并补齐回归测试。
- **C 残留轴**：0 P0 / 0 P1、3 条 P2（删除死变量 `visitedKeys`、清理测试无效 `expectFail` 选项、落地 `sync.concurrency` 并发池 `mapWithConcurrency`）；spec §8.2 替换清单 7/7 全部核销 → 全部关闭。
- **D 文档轴**：6 条 P1（`docs/TODO.md` 闭集章节与行格式、`docs/index.md` 链接实现真相源、`docs/ARCHITECTURE.md` 模块职责表、Coding Plan 符号名修正、`codeup-flow-refresh.yaml` 定时触发对齐、Overview FR 范围修正）、4 条 P2（`AGENTS.md` 参数补全、Overview 相对路径、`engineering-context/probe-set.md` 9 道探针落地且 `ctx probe` GREEN 100%；D-10 完成门文档归并留待合并前结算）→ 全部关闭。

## 第二轮复审与最终核销

- **D 文档轴**：0 P0 / 0 P1 / 0 P2（本轴无发现，`ctx probe` 9/9 GREEN 100%，`ctx lint-cards` 0 违规）。
- **B 忠实轴 / C 残留轴**：0 P0 / 0 P1 / 0 P2（本轴无发现）。
- **A 规范轴**：上轮 P0/P1/P2 全部关闭；发现 1 条新 P0（`.bulk/scripts/bulk.mjs:395` `isDirectRun` 未用 `realpathSync` + `fileURLToPath`，经符号链接/含空格中文目录/Windows 调用会静默退出）→ 已改为 `fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(fileURLToPath(import.meta.url))` 并在 `nav-and-e2e.test.mjs` 补齐含空格中文路径符号链接调用回归测试。
