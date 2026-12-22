# 业务逻辑依赖

> 记录跨项目的业务流程依赖与业务口径依赖；端到端调用细节链接至 [scenes/](./scenes/README.md)。

| 上游项目 | 下游项目 | 依赖的业务能力与口径 | 端到端场景 | 核对日期 |
|---|---|---|---|---|
| （示例）`order-service` | `payment-service` | 退款单状态流转依赖支付渠道异步回调结果 | `scenes/退款闭环.md` | 2026-12-21 |

## 业务依赖图
<!-- AUTO:GRAPH:START -->
```mermaid
flowchart LR
  empty["尚未登记业务依赖"]
```
<!-- AUTO:GRAPH:END -->
