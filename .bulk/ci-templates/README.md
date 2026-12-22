# CI 模板使用说明

本目录提供三类主流代码托管平台的 `repo_bulk` 定时刷新与子项目可选门控模板，全部基于纯程序化 CLI（零外部依赖、零平台 OpenAPI 耦合）：

| 模板文件 | 适用平台与用途 | 落点位置 |
|---|---|---|
| `github-actions-refresh.yml` | GitHub Actions · `repo_bulk` 定时（每 4 小时）及 `repository_dispatch` 刷新脱敏摘要与校验 | 复制到 `.github/workflows/repo-bulk-refresh.yml` |
| `github-actions-child-gate.yml` | GitHub Actions · 子项目 PR 合入前 CHANGELOG 门控与发版 Tag SemVer 升位门控 | 复制到子项目 `.github/workflows/bulk-gate.yml` |
| `gitlab-ci-refresh.yml` | GitLab CI · `repo_bulk` 定时 Pipeline / Webhook 触发刷新与校验 | 合并到 `.gitlab-ci.yml` |
| `codeup-flow-refresh.yaml` | 阿里云效 Codeup Flow · `repo_bulk` 定时（`triggers.schedule` 每 4 小时）与 `push` 触发刷新与校验 | 导入云效 Flow 流水线 YAML |

## 子仓 CI 指定元工作区路径（`--workspace`）

当子项目在独立 CI 环境中将 `repo_bulk` 检出到 `.tmp/repo_bulk`（且当前工作目录在子项目根而非 `repo_bulk` 内）时，执行 `--check-upgrade` 或 `--upstream-impact` 可显式传入 `--workspace .tmp/repo_bulk` 以定位共享 `.bulk/summary.yaml`：

```bash
node .tmp/repo_bulk/.bulk/scripts/bulk.mjs validate \
  --workspace .tmp/repo_bulk \
  --check-upgrade . \
  --upstream <上游实体ID>
```

## 安全约定

- 仅使用只读最小权限凭据拉取各子项目；无权限子项目会被非交互跳过且不会覆写已有共享 `.bulk/summary.yaml`。
- 推送刷新结果回 `repo_bulk` 时，仅提交 `.bulk/summary.yaml` 与 `.bulk/STATUS.md`（均严格不含源码与内部调用点）。
- 切勿在 `.bulk/registry.yaml` 或任何依赖声明中写入含明文凭据的仓库地址。
