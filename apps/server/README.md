# EasyEvents 轻量 Node.js + MySQL 8.x 后端 (`@ep/server`)

使用 **Node 22 + TypeScript + Hono + mysql2/promise + MySQL 8.0/8.4 (InnoDB)** 实现的轻量票务与场馆同步后端，直接复用 `@itagan/venue-engine` 进行排座校验与投影，并通过 `SELECT ... ORDER BY place_id ASC FOR UPDATE` 行级锁与 `Idempotency-Key` 保证并发安全与幂等性。

## 1. 本地初始化（使用本机 MySQL 8.4）

1. 在本机 MySQL 中创建数据库：
   ```sql
   CREATE DATABASE easy_events DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
   ```
2. 复制环境变量模板并填入真实连接串（`.env` 不入库）：
   ```sh
   cp apps/server/.env.example apps/server/.env
   # 编辑 DATABASE_URL=mysql://root:你的密码@127.0.0.1:3306/easy_events
   ```
3. 初始化表结构、导入初始演示场次并启动服务：
   ```sh
   set -a && source apps/server/.env && set +a
   npm run init:db -w @ep/server
   npm run seed -w @ep/server
   npm run dev:server
   ```

## 2. 启动 PC 与 H5 连接真实后端（HTTP 模式）

PC 与 H5 的 Vite 开发服务器均已配置 `/api` 代理至 `http://127.0.0.1:3001`：

```sh
# 终端 1：后端（3001）
set -a && source apps/server/.env && set +a && npm run dev:server

# 终端 2：PC 端 HTTP 模式（5180，默认携带 dev-pc）
npm run dev:pc:http

# 终端 3：H5 端 HTTP 模式（5181，默认携带 dev-buyer-1）
npm run dev:h5:http
```

## 3. 开发态测试令牌

| Token | 角色 | 用途 |
| --- | --- | --- |
| `dev-pc` | `admin` | PC 端保存场馆、`control`、`holds` |
| `dev-buyer-1` | `buyer` | H5 观众 A 选座、锁座、下单 |
| `dev-buyer-2` | `buyer` | H5 观众 B 并发抢座演练 |

初始化脚本按分号分隔建表语句，忽略单独成行的 SQL 注释。执行两次 `init:db` 后仍应存在全部 **15 张表**（设计域 `venue_plans`、`venue_plan_versions`、`venue_plan_places`；场次发布域 `series`、`shows`、`show_places`、`show_price_bands`、`show_place_bands`、`show_tickets`、`show_band_ticket_links`；库存订单域 `inventory_places`、`locks`、`orders`、`order_items`、`idempotency_keys`）。仅在隔离的空库使用 `seed` 验证示例数据。

运行隔离 MySQL 8 并发与三层解耦全链路回归：
```sh
npm run test:mysql -w @ep/server
```

架构分层、边界不变量与表清单见 [ARCHITECTURE.md](ARCHITECTURE.md)。
