# EasyEvents

**以验证高性能前端交互为核心的场馆座位设计器与 H5 选座项目**，配套提供可插拔的场次发布、库存售控、订单交易后端参考实现。

基于**「前端座位设计与选座交互为核心、场次发布衔接、后端架构仅供参考与替换」**的三层解耦设计：你可以将它作为**纯前端座位设计器与选座交互演示**开箱运行或嵌入自有系统；仓库内置的 Node.js + MySQL 8 后端与交易流程仅作参考实现，**落地生产时请结合自身业务规模与安全要求设计自己的后端内容**。

[开发手册](docs/README.md) · [三层解耦与版本发布](docs/api/decoupled-publishing.md) · [自研/替换 SDK 指南](docs/custom-sdk-guide.md) · [技术架构](docs/architecture.md) · [后端表设计参考](apps/server/ARCHITECTURE.md) · [功能与交互](docs/interactions.md) · [OpenAPI 3.1](docs/api/openapi.yaml) · [产品说明](PRODUCT.md) · [开发规范](docs/development.md)

---

## 在线预览（GitHub Pages）

仓库已自动部署纯前端 Mock 版本到 GitHub Pages（无需启动本地服务）：

| 端 | 在线地址 | 说明 |
| --- | --- | --- |
| **PC 座位设计器** | `https://itagan.github.io/easy-events/` | 座位设计、场次发布、售控、打印与购票试选 |
| **H5 观众选座** | `https://itagan.github.io/easy-events/h5/` | 手机可直接独立访问，默认进入 `#/shows/demo-a`（直达选座页 `#/shows/demo-a/seats`），点右上角「切场」可体验剧场、体育馆、Livehouse、万人竞技场等内置模板 |

**两端关系与交互方式**：
- PC 与 H5 同源部署，PC 构建时已将 `VITE_H5_ORIGIN` 指向线上 H5 地址 `https://itagan.github.io/easy-events/h5`。
- **PC 设计 → H5 渲染测试**：
  - **中小场馆**：在 PC 点击「导出给 H5」复制/打开 `?bundle=...` 直达链接，即可在 H5 上加载并交互选座；
  - **大场馆**：在 PC 点击「下载 JSON」，再到 H5 导入快照即可完整体验，不受 URL 长度限制。
- **不依赖 PC**：手机直接打开 H5 地址即可使用内置演示模板体验选座、智能推荐、实名锁座、模拟出票与自助换座。

**纯静态部署限制**：
- **数据仅本地保存**：运行在 Mock 模式（`localStorage` + `Web Locks`），无真实后端、跨设备数据不同步。
- **无短码二维码中转**：GitHub Pages 不包含本地开发态的 `/__bundle` 中转接口，因此二维码会回退为直接编码完整 `?bundle=...` 链接；场馆较大时二维码会过密或超出容量上限（`> 2.9 KB`），请改用复制链接或下载 JSON 导入。

---

## 核心定位与特性

### 1. 以座位设计器为核心（独立零业务耦合）
- **完全脱离场次与订单**：设计器只负责空间资产定义——场馆、楼层、区块、稳定座位 ID、几何坐标、排座编号、无障碍/陪同席、**物理禁用（`disabled`）**与**自定义标签（`tags`）**；草稿保存（`PUT /plans/:planId`）与不可变版本定版（`POST /plans/:planId/versions`）零场次锁、零库存依赖。
- **全场景制图能力**：支持多楼层/区域、直排/弧形/扇形/椭圆/跑道式体育场（1–5 层看台生成与接缝自动吸附）、多点曲线排座、智能填充边界、批量连号、过道与镜像编辑，内置 **8 套可编辑场馆模板**（镜框剧场、巨幕影厅、演唱会体育馆、宴会厅、音乐俱乐部、会议厅、三面舞台、扇形看台）。

### 2. 高性能渲染与同步
- **核心渲染依赖 · PixiJS 8（`pixi.js`）**：PC 编辑器与 H5 观众端均以 **PixiJS 8 WebGL** 作为核心渲染引擎，承担高性能画布绘制、分层缓存、远景 LOD、局部重绘、视口裁剪与相机同步叠加层，从百席影厅平滑扩展至万级以上大型场馆。
- **辅助核心依赖 · `@itagan/venue-engine` & `@itagan/venue-seating`（`0.49.0`）**：独立、领域无关的场馆 SDK，围绕 PixiJS 提供数据模型、几何排布与校验、稳定座位 ID、投影与通用差异计算、原生禁用席主题渲染，以及可复用的编辑/选座内核能力。
- **动静分离与增量更新**：场次静态底图快照（`GET /shows/:id/catalog`）可强缓存，实时座位状态（`GET /shows/:id/inventory?sinceVersion=N` + SSE）仅传递变更的 `placeId`，无需重拉或重绘整张大图。

### 3. 自定义可扩展
- **领域无关内核**：`pixi.js` + `@itagan/venue-engine` / `@itagan/venue-seating` 不含任何票价、订单或特定行业逻辑，便于按业务自由裁剪。
- **开放扩展点**：支持自定义席位标签（`tags`）、方案级外观色板（如 `disabledSeatColor`）、世界坐标自定义叠加层（`registerLayer` + `toDraw` / `worldStrokeWidth`）、自定义业务字段透传以及多宿主适配（演出票务、体育赛事、会务排座等）。
- **后端参考实现可整体替换**：`apps/server` 演示了场次版本发布门禁（`dryRun` 冲突预检、未受影响锁座不阻塞）、`order_items` 自包含成交快照、防孤座、实名制、换座、退票与幂等校验等常见设计思路。它**不是生产级票务系统**，实际接入时请根据自身业务规则、并发量级、权限体系与合规要求独立设计与实现后端服务，并直接对接或替换前端数据适配器。

---

## 技术架构概览

本项目采用**前后端分离、契约驱动**的结构，前端交互为核心，后端仅作为可替换的架构参考：

```mermaid
flowchart LR
  subgraph FE["前端（核心）"]
    PC["PC 座位设计器 / 售控 / 试选\nVue 3 + TS + Element Plus"]
    H5["H5 移动端选座 / 票夹\nVue 3 + TS + Vant 4 + Pinia"]
    SDK["渲染与空间内核\nPixiJS 8 + venue-engine / venue-seating 0.49.0"]
    PC --> SDK
    H5 --> SDK
  end

  subgraph Adapter["数据访问与契约层"]
    Mock["本机 Mock 模式\nlocalStorage + Web Locks"]
    API["OpenAPI 3.1 强类型 HTTP 适配器\nopenapi-typescript + openapi-fetch"]
  end

  subgraph BE["后端（参考实现，可按需替换）"]
    Srv["apps/server\nNode.js 22 + Hono + SSE"]
    DB["MySQL 8 (InnoDB)\n15 张规范化表"]
    Srv --> DB
  end

  PC --> Mock
  H5 --> Mock
  PC --> API
  H5 --> API
  API --> Srv
```

| 层面 | 技术选型 | 职责与说明 |
| --- | --- | --- |
| **PC 前端（`apps/pc`）** | Vue 3（`<script setup>`）、TypeScript、Vite、Element Plus、Lucide、PixiJS 8 | 高性能座位设计器、场次发布、售控、打印与购票试选；默认本机 Mock，可切 HTTP |
| **H5 前端（`apps/h5`）** | Vue 3、TypeScript、Vite、Vant 4、Pinia、Vue Router、PixiJS 8 | 移动端选座、智能推荐、实名下单、换座与票夹；支持 SSE 增量库存同步 |
| **场馆渲染与几何内核** | PixiJS 8（WebGL 核心渲染）+ `@itagan/venue-engine` / `@itagan/venue-seating`（`0.49.0`） | 分层缓存、LOD、视口裁剪、稳定座位 ID、投影、差分计算与禁用席原生主题 |
| **接口契约与测试** | OpenAPI 3.1、`openapi-typescript`、`openapi-fetch`、Playwright、tsx | 前后端强类型契约校验、桌面/移动多视口 E2E 与并发基准 |
| **后端参考（`apps/server`）** | Node.js 22、TypeScript、Hono、MySQL 8（InnoDB）、SSE | 仅作架构与联调参考（草稿/不可变版本、事务锁座、订单快照、防孤座、幂等）；**生产环境请结合自身技术栈（Java / Go / Node 等）与业务需求独立实现** |

---

## 仓库结构

使用 **npm workspaces** 管理依赖，开发环境要求 **Node.js 22** 与 **npm 10**。

| 目录 | 职责 | 启动命令 |
| --- | --- | --- |
| `apps/pc` | PC 座位设计器、场次发布、售控、打印与试选（默认 Mock，可切 HTTP） | `npm run dev:pc`（`5180`） |
| `apps/h5` | H5 移动端观众选座与票夹（支持多场景/巡演切换与 SSE 增量库存） | `npm run dev:h5`（`5181`） |
| `apps/server` | Hono + MySQL 8 (InnoDB) 三层解耦后端**参考实现**（15 张规范化表，建议按实际业务自建后端） | `npm run dev:server`（`3001`） |
| `apps/scenarios` | 演出/会务场馆模板、推荐评分算法、视线分析与测试夹具 | 供各端按需引入 |
| `docs` | 架构、数据字典、数据流、OpenAPI 3.1 契约与集成指南 | — |
| `design/h5` | H5 静态交互设计原型 | 仅作参考 |

---

## 快速开始

### 方式 A：纯前端本机模式（无需 MySQL，开箱即用）

```sh
npm ci
npm run dev:pc    # 打开 http://localhost:5180/
npm run dev:h5    # 打开 http://localhost:5181/
```

PC 默认使用浏览器 `localStorage` + `Web Locks` 模拟草稿、不可变版本库、场次与同源跨标签页锁座（支持虚构数据演练）。

### 方式 B：前后端联调模式（可选参考，Node.js + MySQL 8）

> 如仅体验或验证前端交互，使用方式 A 即可。以下模式仅用于跑通仓库内置的参考后端联调与接口契约示例。

1. 在本机 MySQL 8 创建数据库并配置 `apps/server/.env`（参考 `apps/server/.env.example`）：
   ```sql
   CREATE DATABASE easy_events DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
   ```
2. 初始化 15 张表、写入演示种子数据并启动后端：
   ```sh
   set -a && source apps/server/.env && set +a
   npm run init:db -w @ep/server
   npm run seed -w @ep/server
   npm run dev:server
   ```
3. 启动 PC 与 H5 HTTP 模式（Vite 已配置 `/api` 代理至 `127.0.0.1:3001`）：
   ```sh
   npm run dev:pc:http   # 使用 dev-pc (admin) 令牌
   npm run dev:h5:http   # 使用 dev-buyer-1 (buyer) 令牌
   ```

详细说明见 [服务端 README](apps/server/README.md) 与 [PC 数据访问层](docs/data-access.md)。

---

## 验证与测试

合并前建议执行全量校验（浏览器测试依赖本机 Chrome）：

```sh
npm run verify                 # 全工作区类型检查 + 文档链接 + 全套自动化测试
npm run test:contract          # 生成 OpenAPI 类型并校验 25 个操作 / 46 个 Schema
npm run test:data              # PC 数据边界、草稿/版本隔离与回滚测试
npm run test:http              # 本地 HTTP 适配器集成测试
npm run test:pc                # PC 生产构建 + 13 组 Playwright 浏览器回归
npm run test:h5                # H5 生产构建 + 单测 + 抢票基准 + 3 视口移动端 E2E
npm run test:mysql -w @ep/server  # 隔离 MySQL 8 并发抢座、配额与三层解耦发布专项（需 DATABASE_URL 指向 *_test 库）
```

---

## 核心使用说明

### 1. 座位设计器（PC）
- **绘图与排座**：支持选择（`V`）、单座（`S`）、连续刷区（`B`）、绘排（`R`：直排/弧形/扇形/自由单排/多点曲线）、平移（`H` / 空格）、测距（`M`）、聚焦（`F`）及撤销/重做（`Ctrl/⌘+Z`、`Shift+Ctrl/⌘+Z`）。
- **体育场与看台**：左侧「体育场」支持圆形/椭圆形/跑道式 1–5 层看台生成、同圈看台联动缩放与接缝自动吸附。
- **物理禁用与标签**：单座工具（`S`）可标记座位 `disabled`（如座椅损坏）并维护自定义 `tags`（如 `media`、`obstructed`），草稿保存不影响任何在售场次。

### 2. 场次与发布（PC）
- 进入「关联票务」即进入「场次与发布」工作台。每场演出显式绑定不可变图纸版本 `vN`，支持批量排场、价位区 × 票种矩阵定价、开票前体检（自动扣除物理禁用席位与预估票房）。
- 修改设计器草稿后，可先点击「预检版本冲突」查看增删/禁用/改号/占用冲突明细，再点击「同步当前座位图」将新版本原子应用到目标场次。
- 「场次售控」支持筛选、框选批量预留/释放、打印 A4/Letter 销售状态图（含禁用统计与灰底 `禁` 字标识）。

### 3. 观众选座与订单（H5 / HTTP）
- H5 默认通过 `GET /shows/:id/catalog` + `GET /shows/:id/inventory`（及 SSE）分离拉取图纸模板与实时占用状态，在前端按 `placeId` 组合着色。
- 完整的业务规则（防孤座、实名制、套票/情侣座整组专售、无障碍 1:1 配对、换座、退票释座与幂等重放）由服务端事务最终仲裁。

---

## 开源说明与许可

- **开源协议（License）**：本项目采用 **[MIT License](LICENSE)** 开源协议。
- **核心依赖与许可边界**：
  - **PixiJS 8（`pixi.js`）**：MIT 开源协议，本项目核心 WebGL 2D 渲染引擎依赖；
  - **`@itagan/venue-engine` / `@itagan/venue-seating`（`0.49.0`）**：辅助核心 SDK（数据模型、几何校验、投影、差异与编辑内核），通过 npm 引入，其许可与发布版本独立于本仓库管理。
- **贡献与协作约定**：
  - 提交前请确保 `npm run typecheck`、`npm run test:docs` 与受影响模块的自动化测试通过；
  - 遵循 [开发规范](docs/development.md)、[前端编码约定](docs/coding-conventions.md) 与 [Agent 协作要求](AGENTS.md)；
  - 涉及后端表结构、OpenAPI 契约或跨端字段变更时，请同步更新 [openapi.yaml](docs/api/openapi.yaml) 与 [三层解耦与版本发布指南](docs/api/decoupled-publishing.md)；
  - 请勿在仓库、测试数据或 `.env` 示例中提交真实密钥、个人实名信息或生产环境连接串。
- **免责声明**：仓库内所有场馆模板、票价、库存、观众身份及订单流程（含 `apps/server` 后端及现场售票处演示）均为模拟与**架构参考实现**，**未接入真实在线支付、发票税务或实名核验网关**；用于生产环境前，请按自身业务重新设计与实现后端服务，并完成支付结算、安全审计、限流风控与合规评估。
