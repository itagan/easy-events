# 座位图保存 / 回显字段对齐说明

对应实现：[apps/pc/src/data/http/seatMapContract.ts](../../apps/pc/src/data/http/seatMapContract.ts)
自动化测试：[tests/seat-map-contract.mjs](../../tests/seat-map-contract.mjs)

## 目标

在不改动既有 `mock` / `/api/v1` 数据通道和 Venue Engine SDK 数据结构的前提下，提供一套严格类型化的双向映射层，对齐后端关系型保存与回显接口字段。

## 核心接口

| 函数 | 用途 |
|---|---|
| `toSeatMapSavePayload(plan, meta)` | 将 `Plan` 与业务元数据（`organizerId`、`projectId`、`mapStatus`、`isTemplate`、`mapVersion`、`sourceMapId`、`remark`）编码为保存请求体；物理座位通过 SDK `toVenueDocument(plan)` 展开，确保坐标与渲染一致。 |
| `fromSeatMapDetail(detail)` | 将回显响应还原为 `Plan`（`version: 1`）、元数据与降级警告；缺少 `metersPerUnit` 时默认按 `0.03` 还原并写入 `warnings`。 |
| `inspectSeatMapCompatibility(plan)` | 保存前扫描需后端补列的字段，区分 `risk`（影响座位身份/订单引用：`seatNamespace`、`seatIds`、`Override.removed`）与 `loss`（影响无损回显：`metersPerUnit`、`boundary`、`rowBands`、`path`、`mirrored`、`rowOffsets`）。 |

## 验证命令

```bash
npx tsx tests/seat-map-contract.mjs
npm run typecheck
npm run test:docs
```
