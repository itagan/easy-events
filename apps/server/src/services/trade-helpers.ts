import crypto from "node:crypto";
import type { RowDataPacket } from "mysql2/promise";
import { parseJson } from "../db";
import { ApiError } from "../errors";
import type { Queryable, ShowPlaceRow } from "../repo";

/**
 * 现场售票处结算参数结构。
 */
export interface CounterReceipt {
  method: "CASH" | "CARD_TERMINAL" | "COMPLIMENTARY";
  discountPercent: number;
  overrideCents?: number;
}

/**
 * 锁座与订单明细快照行结构。
 */
export interface SnapshotLine {
  placeId: string;
  ticketId: string;
  qty: number;
  unitCents: number;
  lineCents: number;
  bandId: string;
  bandName: string;
  ticketName: string;
  kind: "seat" | "standing";
  floorName: string;
  sectionName?: string;
  rowLabel?: string;
  seatLabel?: string;
  label: string;
}

/** 附加商品单笔购买数量上限 */
const MAX_EXTRA_QTY = 100;
/** 锁座 TTL 允许范围（秒） */
const MIN_LOCK_TTL_SEC = 30;
const MAX_LOCK_TTL_SEC = 3600;
const DEFAULT_LOCK_TTL_SEC = 900;

/**
 * 计算请求体 SHA-256 摘要用于幂等一致性校验。
 *
 * @param data 待哈希字符串
 * @returns 64 位小写十六进制摘要
 */
export function sha256(data: string): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

/**
 * 读取并夹紧锁座超时秒数（`30–3600`，默认 `900`）。
 *
 * @param rawEnv 环境变量原始值（缺省读取 `process.env.LOCK_TTL_SECONDS`）
 * @returns 合法锁座超时秒数
 */
export function resolveLockTtlSeconds(rawEnv = process.env.LOCK_TTL_SECONDS): number {
  const parsed = Number(rawEnv ?? DEFAULT_LOCK_TTL_SEC);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_LOCK_TTL_SEC;
  return Math.min(MAX_LOCK_TTL_SEC, Math.max(MIN_LOCK_TTL_SEC, Math.round(parsed)));
}

/**
 * 校验附加品购买数量是否为 `[0, 100]` 范围内的安全整数。
 *
 * @param raw 原始输入值
 * @returns 校验通过后的整数数量
 */
export function validateExtraQty(raw: unknown): number {
  if (raw === undefined || raw === null) return 0;
  if (typeof raw !== "number" || !Number.isSafeInteger(raw) || raw < 0 || raw > MAX_EXTRA_QTY) {
    throw new ApiError(422, "VALIDATION_FAILED", `附加项数量须为 0–${MAX_EXTRA_QTY} 的整数`);
  }
  return raw;
}

/**
 * 校验现场售票处结算参数并计算最终实收金额（单位：分）。
 *
 * @param baseTotalCents 原始小计金额（含附加项，分）
 * @param counter 现场售票处结算参数
 * @returns 合法的最终应付金额（非负安全整数，分）
 */
export function validateCounterSettlement(
  baseTotalCents: number,
  counter: CounterReceipt | undefined,
): number {
  if (!counter) return baseTotalCents;
  const validMethods = new Set(["CASH", "CARD_TERMINAL", "COMPLIMENTARY"]);
  if (!validMethods.has(counter.method)) {
    throw new ApiError(422, "VALIDATION_FAILED", "现场售票结算方式无效");
  }
  if (
    typeof counter.discountPercent !== "number" ||
    !Number.isSafeInteger(counter.discountPercent) ||
    counter.discountPercent < 0 ||
    counter.discountPercent > 100
  ) {
    throw new ApiError(422, "VALIDATION_FAILED", "折扣百分比须为 0–100 的整数");
  }
  if (counter.overrideCents !== undefined) {
    if (
      typeof counter.overrideCents !== "number" ||
      !Number.isSafeInteger(counter.overrideCents) ||
      counter.overrideCents < 0
    ) {
      throw new ApiError(422, "VALIDATION_FAILED", "改价金额须为非负整数（单位：分）");
    }
  }
  if (counter.method === "COMPLIMENTARY") return 0;
  if (counter.overrideCents !== undefined) return counter.overrideCents;
  if (counter.discountPercent > 0) {
    return Math.round((baseTotalCents * (100 - counter.discountPercent)) / 100);
  }
  return baseTotalCents;
}

/**
 * 解析场次实际生效的三态防孤座策略（优先 `prevent_singles_mode`，回退布尔 `prevent_singles`）。
 *
 * @param preventSingles 历史布尔列值
 * @param preventSinglesMode 新增三态列值
 * @returns `"off" | "warn" | "block"`
 */
export function resolveEffectivePreventSinglesMode(
  preventSingles: unknown,
  preventSinglesMode: unknown,
): "off" | "warn" | "block" {
  if (
    preventSinglesMode === "off" ||
    preventSinglesMode === "warn" ||
    preventSinglesMode === "block"
  ) {
    return preventSinglesMode;
  }
  return Boolean(preventSingles) ? "block" : "off";
}

/**
 * 过滤并构造用于 `findOrphanSeat` / `orphanChecker` 的物理可售座位序列。
 * 仅传入与本次选座处于同一 `entityId`（排块）内的有效可售座位，避免扫描与锁定无关看台。
 *
 * @param seats 场次全部指定座位快照
 * @param targetEntityIds 本次操作涉及的排块 ID 集合
 * @param availableIds 当前空闲可用座位 ID 集合
 * @param wholeIds 整组专售座位 ID 集合
 * @param placeBandMap 席位到价位区的映射
 * @param linksCents 价位区与票种关联定价映射
 * @returns 供孤座检测使用的座位数组
 */
export function buildOrphanInput(
  seats: readonly ShowPlaceRow[],
  targetEntityIds: ReadonlySet<string>,
  availableIds: ReadonlySet<string>,
  wholeIds: ReadonlySet<string>,
  placeBandMap: ReadonlyMap<string, string>,
  linksCents: Record<string, Record<string, number | null>>,
) {
  return seats
    .filter((p) => {
      if (!targetEntityIds.has(p.entityId)) return false;
      const bandId = placeBandMap.get(p.placeId) ?? "";
      return (
        !p.disabled &&
        availableIds.has(p.placeId) &&
        !wholeIds.has(p.placeId) &&
        !p.accessible &&
        !p.companion &&
        Object.keys(linksCents[bandId] ?? {}).length > 0
      );
    })
    .map((p) => ({
      id: p.placeId,
      index: p.floorId,
      block: p.entityId,
      row: p.rowIndex ?? p.rowLabel ?? "",
      col: p.columnIndex ?? NaN,
      band: placeBandMap.get(p.placeId) ?? "",
      aisle: p.aisleBefore,
    }));
}

/**
 * 从 `orders` 与自包含 `order_items` 明细表组装标准 `Order` 响应对象（保留场次真实币种与退票原因）。
 *
 * @param db 数据库连接或连接池
 * @param orderRows 订单主表行数组
 * @param defaultCurrency 场次币种（缺省回退 `"CNY"`）
 * @returns 标准订单 DTO 数组
 */
export async function assembleOrders(
  db: Queryable,
  orderRows: RowDataPacket[],
  defaultCurrency = "CNY",
) {
  if (!orderRows.length) return [];
  const orderIds = orderRows.map((o) => String(o.order_id));
  const [itemRows] = await db.query<RowDataPacket[]>(
    `SELECT order_id, line_no, place_id, kind, floor_name, section_name,
            row_label, seat_label, label, band_id, band_name,
            ticket_id, ticket_name, qty, unit_cents, line_cents
     FROM order_items
     WHERE order_id IN (?)
     ORDER BY order_id ASC, line_no ASC`,
    [orderIds],
  );
  const itemsByOrder = new Map<string, SnapshotLine[]>();
  for (const r of itemRows) {
    const oid = String(r.order_id);
    let list = itemsByOrder.get(oid);
    if (!list) {
      list = [];
      itemsByOrder.set(oid, list);
    }
    list.push({
      placeId: String(r.place_id),
      ticketId: String(r.ticket_id),
      qty: Number(r.qty),
      unitCents: Number(r.unit_cents),
      lineCents: Number(r.line_cents),
      bandId: String(r.band_id),
      bandName: String(r.band_name ?? ""),
      ticketName: String(r.ticket_name ?? ""),
      kind: r.kind === "standing" ? "standing" : "seat",
      floorName: String(r.floor_name ?? ""),
      ...(r.section_name ? { sectionName: String(r.section_name) } : {}),
      ...(r.row_label ? { rowLabel: String(r.row_label) } : {}),
      ...(r.seat_label ? { seatLabel: String(r.seat_label) } : {}),
      label: String(r.label),
    });
  }

  return orderRows.map((ord) => {
    const oid = String(ord.order_id);
    const attendees = ord.attendees_json
      ? parseJson<{ name: string; idNo: string; placeId?: string }[]>(ord.attendees_json)
      : undefined;
    const counter = ord.counter_json
      ? parseJson<CounterReceipt>(ord.counter_json)
      : undefined;
    const extraQty = Number(ord.extra_qty ?? 0);
    const extraCents = Number(ord.extra_cents ?? 0);
    const extraUnitCents = Number(ord.extra_unit_cents ?? 0);
    const extraName = ord.extra_name ? String(ord.extra_name) : undefined;
    const currency =
      typeof ord.show_currency === "string" && ord.show_currency
        ? ord.show_currency
        : defaultCurrency;
    const refundReason =
      typeof ord.refund_reason === "string" && ord.refund_reason.trim()
        ? ord.refund_reason.trim()
        : undefined;
    const refundedAt = ord.refunded_at
      ? new Date(ord.refunded_at).toISOString()
      : undefined;
    return {
      id: oid,
      orderId: oid,
      lockId: String(ord.lock_id),
      showId: String(ord.show_id),
      planVersion: Number(ord.plan_version),
      revision: Number(ord.show_revision),
      version: Number(ord.version),
      status: String(ord.status) as "CONFIRMED" | "REFUNDED" | "CANCELLED",
      ...(refundReason ? { refundReason } : {}),
      ...(refundedAt ? { refundedAt } : {}),
      currency,
      stockVersion: Number(ord.stock_version ?? 1),
      guestLabel: attendees?.[0]?.name || String(ord.owner_id),
      ...(attendees?.length ? { attendees } : {}),
      ...(counter ? { counter } : {}),
      items: itemsByOrder.get(oid) ?? [],
      ...(extraQty > 0 && extraName
        ? { extra: { name: extraName, qty: extraQty, unitCents: extraUnitCents } }
        : {}),
      extraQty,
      extraCents,
      totalCents: Number(ord.total_cents),
      createdAt: new Date(ord.created_at).toISOString(),
      simulated: true,
    };
  });
}
