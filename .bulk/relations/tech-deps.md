# 技术依赖

> 记录跨项目的技术依赖：接口、协议、版本约束、隐含约定与注意事项。
> `sync` 会自动将各仓 `synced/<id>/engineering-context/dependencies/*.md` 与本表交叉比对，未登记的依赖与上游不兼容变更会在 `STATUS.md` 中告警。

| 调用方 | 被调方 | 方式 | 接口 / Topic / 包名 | 版本与兼容约束 | 约定与注意事项 | 核对日期 |
|---|---|---|---|---|---|---|
| （示例）`web-console` | `order-service` | HTTP | `POST /api/v1/orders` | `v1.x` | 必须传幂等键 `Idempotency-Key` | 2026-12-21 |

## 技术依赖图
<!-- AUTO:GRAPH:START -->
```mermaid
flowchart LR
  empty["尚未登记技术依赖"]
```
<!-- AUTO:GRAPH:END -->
