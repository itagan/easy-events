# EasyEvents 轻量 Node.js + MySQL 8.x 后端 (`@ep/server`)

使用 **Node 22 + TypeScript + Hono + mysql2/promise + MySQL 8.0/8.4 (InnoDB)** 实现的轻量票务与场馆同步后端，直接复用 `@ep/venue-sdk` 进行排座校验与投影，并通过 `SELECT ... ORDER BY place_id ASC FOR UPDATE` 行级锁与 `Idempotency-Key` 保证并发安全与幂等性。

## 1. 本地初始化（使用本机 MySQL 8.4）

1. 在本机 MySQL 中创建数据库（请替换为你自己的 MySQL root 密码）：
   ```sql
   CREATE DATABASE easy_events DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
   ```
2. 复制环境变量模板并填入真实连接串（`.env` 不入库）：
   ```sh
   cp apps/server/.env.example apps/server/.env
   # 编辑 DATABASE_URL=mysql://root:你的密码@127.0.0.1:3306/easy_events
   ```
3. 初始化表结构并启动服务：
   ```sh
   set -a && source apps/server/.env && set +a
   npm run init:db -w @ep/server
   npm run dev:server
   ```

## 2. 开发态测试令牌

| Token | 角色 | 用途 |
| --- | --- | --- |
| `dev-pc` | `admin` | PC 端保存场馆、`control`、`holds` |
| `dev-buyer-1` | `buyer` | H5 观众 A 选座、锁座、下单 |
| `dev-buyer-2` | `buyer` | H5 观众 B 并发抢座演练 |

## 3. 前端切换 HTTP 模式

- **H5 (`apps/h5`)**：`VITE_DATA_SOURCE=http VITE_API_BASE_URL=http://127.0.0.1:3001/api/v1 npm run dev:h5`
- **PC (`apps/pc`)**：按 [PC 数据访问层](../../docs/data-access.md) 配置 `VITE_DATA_SOURCE=http` 与 `VITE_API_BASE_URL=http://127.0.0.1:3001/api/v1`。
