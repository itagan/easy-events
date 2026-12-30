# EasyEvents 产品说明

EasyEvents 的核心是一款**高性能、自定义可扩展的场馆座位设计器**。在独立设计器底座之上，仓库同时提供可按需启用或替换的场次发布、售控打印、H5 选座与 Node.js + MySQL 8 订单参考实现。

## 核心产品定位：设计器为核心，交易模块可插拔

| 产品层 | 包含模块 | 典型交付形态 |
| --- | --- | --- |
| **1. 核心层 · 座位设计器** | PC 设计器、`venue_plans` / `venue_plan_versions` / `venue_plan_places`、`@itagan/venue-engine` | 独立场馆数字化建档、高性能 WebGL 渲染、自定义标签/扩展图层与不可变版本管理，导出标准 `Plan` / 版本 API 嵌入任意宿主系统。 |
| **2. 衔接层 · 场次与发布（可选）** | 场次编排、版本绑定与 `dryRun` 冲突预检、分区配价、售控预留与打印图 | 管理多场次排期、标签转预留、占用校验与发布门禁，可对接外部订单与收银网关。 |
| **3. 参考层 · 选座与订单（可选）** | H5 选座端、票夹、15 分钟锁座、防孤座、实名制、换座、退票与 `order_items` 成交快照 | 开箱即用的完整演出/影院/赛事选座购票演示与参考套件，可整体替换为第三方订单中心。 |

## 技术栈与核心依赖

- **核心渲染依赖**：**PixiJS 8（`pixi.js`）**——驱动 PC 编辑器与 H5 选座端的高性能 WebGL 2D 渲染引擎。
- **辅助核心依赖**：**`@itagan/venue-engine` 与 `@itagan/venue-seating`（`0.45.0`）**——领域无关的场馆 SDK，提供数据模型、稳定座位 ID、几何校验、排座投影、通用差异与编辑内核。
- **PC 端**：Vue 3.5、TypeScript、Element Plus、PixiJS 8、`openapi-fetch`。
- **H5 端**：Vue 3、Vant 4、Pinia、PixiJS 8，支持移动端多场景选座与 SSE 增量库存刷新。
- **服务端**：Node.js 22、Hono、MySQL 8 InnoDB（15 张规范化表），行级锁与 `Idempotency-Key` 保证并发安全与幂等。

## 当前边界

- 仓库内置的订单、支付确认、实名制与现场售票处均为参考实现，未接入真实第三方支付网关、短信/邮件通知或公安实名核验服务。
- 物理禁用（`disabled`）与标签（`tags`）已在前后端全链路闭环；多边形内挖孔洞（`Block.holes`）等待 SDK 正式支持（见需求面板 `REQ-012`）。

[README](README.md) · [开发手册](docs/README.md) · [三层解耦与版本发布](docs/api/decoupled-publishing.md) · [功能盘点与交互验收](docs/interactions.md)
