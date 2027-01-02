import crypto from "node:crypto";
import type { PoolConnection } from "mysql2/promise";
import { toVenueDocument, validateVenueDocument, type Plan, type VenueDocument } from "@itagan/venue-engine";
import { seats as expandBlockSeats } from "@itagan/venue-engine/layout";
import { isVenueError } from "@itagan/venue-engine/scene";
import { ApiError } from "../errors";
import type { DocumentMetrics, ShowPlaceRow } from "./types";

/** 批量插入默认分片大小（防止万级场馆超出 `max_allowed_packet`） */
export const BULK_CHUNK_SIZE = 1000;

/** 扁平化物理位置入库元组类型 */
export type PlaceTuple = [
  string, // owner id (plan_id or show_id)
  string, // place_id
  "seat" | "standing",
  string, // floor_id
  string, // floor_name
  string, // entity_id
  string | null, // section_name
  string | null, // name
  string | null, // row_label
  string | null, // seat_label
  number | null, // row_index
  number | null, // column_index
  number, // aisle_before
  number, // accessible
  number, // companion
  number, // disabled
  string | null, // tags_json
  number, // capacity
];

/**
 * 计算 JSON 字符串的 SHA-256 校验和。
 *
 * @param raw 序列化字符串
 * @returns 64 位小写十六进制摘要
 */
export function sha256Hex(raw: string): string {
  return crypto.createHash("sha256").update(raw).digest("hex");
}

/**
 * 校验场馆座位图并转换为标准 `VenueDocument`，失败时抛出 422 `ApiError`。
 *
 * @param plan 待校验的座位图方案
 * @returns 校验通过的渲染文档
 */
export function checkedVenueDocument(plan: Plan): VenueDocument {
  try {
    const document = toVenueDocument(plan);
    const issue = validateVenueDocument(document);
    if (issue) throw new Error(issue);
    return document;
  } catch (error) {
    if (isVenueError(error)) {
      throw new ApiError(422, "VALIDATION_FAILED", error.message, {
        sdkErrorCode: error.code,
        ...(error.context ? { context: error.context } : {}),
      });
    }
    throw new ApiError(
      422,
      "VALIDATION_FAILED",
      error instanceof Error ? error.message : "座位图无效",
    );
  }
}

/**
 * 统计渲染文档的指定座总数、站立区总容量与物理禁用座数量。
 *
 * @param doc 场馆渲染文档
 * @returns 摘要统计指标
 */
export function summarizeDocument(doc: VenueDocument): DocumentMetrics {
  let standingCapacity = 0;
  for (const e of doc.entities) {
    if (e.kind === "standing") standingCapacity += e.capacity ?? 100;
  }
  let disabledCount = 0;
  for (const s of doc.seats) {
    if (s.disabled) disabledCount++;
  }
  return {
    seatCount: doc.seats.length,
    standingCapacity,
    disabledCount,
  };
}

/**
 * 从 `Plan` 与 `VenueDocument` 中提取规范化物理位置元组（含楼层名、分区名、物理禁用与自定义标签）。
 *
 * @param ownerId 所属图纸或场次 ID
 * @param plan 原始座位图对象
 * @param doc 展开后的渲染文档
 * @returns 扁平化入库位置元组数组
 */
export function extractPlaceTuples(
  ownerId: string,
  plan: Plan,
  doc: VenueDocument,
): PlaceTuple[] {
  const floorNames = new Map<string, string>();
  const sectionNames = new Map<string, string | null>();
  for (const area of plan.areas ?? []) {
    floorNames.set(area.id, area.name || area.id);
    for (const blk of area.blocks ?? []) {
      const sec = blk.section?.trim() || blk.name?.trim() || null;
      sectionNames.set(blk.id, sec);
    }
  }

  const rows: PlaceTuple[] = [];
  for (const e of doc.entities) {
    if (e.kind !== "standing") continue;
    rows.push([
      ownerId,
      e.id,
      "standing",
      e.floorId,
      floorNames.get(e.floorId) ?? e.floorId,
      e.id,
      sectionNames.get(e.id) ?? e.name ?? null,
      e.name ?? null,
      null,
      null,
      null,
      null,
      0,
      0,
      0,
      0,
      null,
      e.capacity ?? 100,
    ]);
  }
  for (const s of doc.seats) {
    const tags = s.tags?.length ? JSON.stringify([...s.tags]) : null;
    rows.push([
      ownerId,
      s.id,
      "seat",
      s.floorId,
      floorNames.get(s.floorId) ?? s.floorId,
      s.entityId,
      sectionNames.get(s.entityId) ?? null,
      null,
      s.rowLabel ?? null,
      s.seatLabel ?? null,
      s.rowIndex ?? null,
      s.columnIndex ?? null,
      s.aisleBefore ? 1 : 0,
      s.accessible ? 1 : 0,
      s.companion ? 1 : 0,
      s.disabled ? 1 : 0,
      tags,
      1,
    ]);
  }
  return rows;
}

/**
 * 将大规模批量插入元组按固定批次分片执行，防止万级场馆触发 MySQL `max_allowed_packet` 或占位符上限。
 *
 * @param conn 数据库事务连接
 * @param sql 包含单个 `VALUES ?` 占位符的 INSERT 语句
 * @param tuples 完整元组数组
 * @param chunkSize 单批行数（默认 1000）
 */
export async function insertTuplesInChunks<T extends unknown[]>(
  conn: PoolConnection,
  sql: string,
  tuples: readonly T[],
  chunkSize = BULK_CHUNK_SIZE,
): Promise<void> {
  for (let i = 0; i < tuples.length; i += chunkSize) {
    const batch = tuples.slice(i, i + chunkSize);
    await conn.query(sql, [batch]);
  }
}

/**
 * 将场次级 `show_place_bands` 覆盖写回克隆后的 `Plan` 快照，
 * 使 `GET /shows/:showId/catalog` 渲染的价位色带与服务端实际计价 100% 一致。
 *
 * @param plan 场次绑定的原始座位图对象（内部深拷贝关键节点，不原地污染入参）
 * @param placeBandMap `placeId -> bandId` 场次级生效映射
 * @returns 已同步价位区覆盖的 `Plan` 对象
 */
export function applyPlaceBandOverridesToPlan(
  plan: Plan,
  placeBandMap: ReadonlyMap<string, string>,
): Plan {
  if (!placeBandMap.size) return plan;
  const doc = checkedVenueDocument(plan);
  const blockBandByEntity = new Map<string, string>();
  const seatBandByEntityAndId = new Map<string, Map<string, string>>();

  for (const e of doc.entities) {
    if (e.kind !== "standing") continue;
    const assigned = placeBandMap.get(e.id);
    if (assigned && assigned !== e.styleId) {
      blockBandByEntity.set(e.id, assigned);
    }
  }
  for (const s of doc.seats) {
    const assigned = placeBandMap.get(s.id);
    if (!assigned || assigned === s.styleId) continue;
    let map = seatBandByEntityAndId.get(s.entityId);
    if (!map) {
      map = new Map();
      seatBandByEntityAndId.set(s.entityId, map);
    }
    map.set(s.id, assigned);
  }
  if (!blockBandByEntity.size && !seatBandByEntityAndId.size) return plan;

  const cloned = structuredClone(plan);
  for (const area of cloned.areas ?? []) {
    for (const blk of area.blocks ?? []) {
      const nextStandingBand = blockBandByEntity.get(blk.id);
      if (blk.kind === "standing" && nextStandingBand) {
        blk.band = nextStandingBand;
        continue;
      }
      const seatOverrides = seatBandByEntityAndId.get(blk.id);
      if (!seatOverrides) continue;
      const expanded = expandBlockSeats(blk);
      const slotBySeatId = new Map<string, string>();
      for (const s of expanded) {
        slotBySeatId.set(s.id, s.key);
      }
      const nextOverrides = { ...(blk.overrides ?? {}) };
      for (const [seatId, bandId] of seatOverrides.entries()) {
        const slotKey = slotBySeatId.get(seatId);
        if (!slotKey) continue;
        nextOverrides[slotKey] = {
          ...(nextOverrides[slotKey] ?? {}),
          band: bandId,
        };
      }
      blk.overrides = nextOverrides;
    }
  }
  return cloned;
}

/**
 * 格式化席位的人类可读票面位置标签（如 `正厅 中区 A排 1座` 或 `正厅 摇滚站区`）。
 *
 * @param p 场次席位快照行
 * @returns 非空展示标签
 */
export function formatPlaceLabel(p: ShowPlaceRow): string {
  const parts: string[] = [];
  if (p.floorName) parts.push(p.floorName);
  if (p.kind === "standing") {
    parts.push(p.name || p.sectionName || p.placeId);
  } else {
    if (p.sectionName) parts.push(p.sectionName);
    const seatPart = [
      p.rowLabel ? `${p.rowLabel}排` : "",
      p.seatLabel ? `${p.seatLabel}座` : "",
    ]
      .filter(Boolean)
      .join(" ");
    parts.push(seatPart || p.placeId);
  }
  return parts.join(" ").trim() || p.placeId;
}
