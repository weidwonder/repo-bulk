---
lifecycle: active
authority_refs:
  - '无'
last_confirmed: '2026-12-23'
---

# Bug 修复历史

> 记录本仓库经红回路复现并根治的缺陷；每条固定包含「根因 / 处理方案 / 修复版本 / 回归测试 / 测试样本」五项。

## 2026-12-23 ｜ `parseDependencyFile` 解析 `@scope/pkg` 与装饰符/说明版本行失败

- **根因**：`cli/lib/parsers.mjs#parseDependencyFile` 原使用朴素正则 `/^(.+?)\s*@\s*(.+)$/` 切分「上游与当前版本」字段，且在切分前对整行调用贪婪反引号剥离，导致带 npm scope 前缀 `@scope/pkg`、反引号/加粗装饰或版本后缀说明的条目（如 `` `@myclaws/sdk` @ **0.9.2 启动优化包**（`vendor/sdk.tgz`，来源构建说明） ``）被错误按包名首部的 `@` 切分，产出 `upstream_name: '`'` 并将说明文字混入 `locked_version`。
- **处理方案**：新增线性切分函数 `splitUpstreamAndVersion`（先检查 `@` 并以无回溯 `/\s+@\s+/` 切片，再按成对装饰符或允许前导 `@` 的包名切分，且对缺少 `@ 版本号` 的反引号包名不误切）、成对非贪婪装饰剥离 `stripInlineDecorators`（支持 `` `...` `` / `**...**` / `__...__`）及 `extractLockedVersion`（识别 `未发布` 或提取行首干净 SemVer）。
- **修复版本**：`未发布`（分支 `feat/light-local-symlink`）
- **回归测试**：`test/semver-and-parsers.test.mjs`（「核心文档与 4 类构建清单解析器 › 解析依赖声明（含默认外部作用域、跨仓字段与凭据拦截）」）
- **测试样本**：脱敏真实样本 `` `@myclaws/sdk` @ **0.9.2 启动优化包**（`vendor/sdk.tgz`，来源构建说明） ``、`@scope/pkg@1.2.3`、`` `@myclaws/sdk`@0.9.2 ``、`` `@myclaws/sdk` @0.9.2 ``、`**@myclaws/sdk**@1.2.3`、`` `@myclaws/sdk@0.9.2` ``、`` `@myclaws/sdk` @ **未发布**（联调阶段） ``、`` `@myclaws/sdk` @ `v1.4.0-rc.1` `` 及负例 `` `@myclaws/sdk`（说明） ``（直接固化于 `test/semver-and-parsers.test.mjs`）。
