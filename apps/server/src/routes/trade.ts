import { remainingTickets } from "../quota";
import { findOrphanSeat, incompleteGroup, orphanChecker, wholeSeatIds } from "@ep/scenarios/performance";
import crypto from "node:crypto";
import { Hono } from "hono";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { requireAuth } from "../auth";
import { getPool, parseJson, sweepExpiredLocks, withTx } from "../db";
import { ApiError } from "../errors";
import { publishInventoryEvent } from "../events";
import {
  formatPlaceLabel,
  loadShowPlaces,
  loadShowPricing,
  type Queryable,
  type WireShow,
} from "../repo";

/**
 * 库存与订单交易模块（Bounded Context 3）：
 * 仅按 (show_id, place_id) 只读场次已固化的生效快照（show_places + inventory_places + 配价四表），
 * 绝不读取设计草稿表，零 layout_json 解析，并在 order_items 中固化自包含成交票面与价格快照。
 */
export const tradeRoute = new Hono();

interface CounterReceipt {
  method: "CASH" | "CARD_TERMINAL" | "COMPLIMENTARY";
  discountPercent: number;
  overrideCents?: number;
}

interface SnapshotLine {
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

/**
 * 计算请求体 SHA-256 摘要用于幂等一致性校验。
 */
function sha256(data: string): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

/**
 * 从 `orders` 与自包含 `order_items` 明细表组装标准 `Order` 响应对象（无需反查最新场次图或票价）。
 */
async function assembleOrders(
  db: Queryable,
  orderRows: RowDataPacket[],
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
    return {
      id: oid,
      orderId: oid,
      lockId: String(ord.lock_id),
      showId: String(ord.show_id),
      planVersion: Number(ord.plan_version),
      revision: Number(ord.show_revision),
      version: Number(ord.version),
      status: String(ord.status) as "CONFIRMED" | "REFUNDED" | "CANCELLED",
      currency: "CNY" as const,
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

tradeRoute.post("/shows/:showId/locks", async (c) => {
  const user = requireAuth(c);
  const showId = c.req.param("showId");
  const idemKey = c.req.header("Idempotency-Key");
  if (!idemKey) {
    throw new ApiError(400, "INVALID_REQUEST", "缺少 Idempotency-Key 请求头");
  }
  const body = (await c.req.json()) as {
    revision: number;
    channel?: "BUYER" | "COUNTER";
    items: { placeId: string; ticketId: string; qty: number }[];
  };
  if (!Array.isArray(body?.items) || body.items.length === 0) {
    throw new ApiError(422, "VALIDATION_FAILED", "请至少选择一个座位");
  }
  const channel: "BUYER" | "COUNTER" = body.channel === "COUNTER" ? "COUNTER" : "BUYER";
  if (channel === "COUNTER" && user.role !== "admin") {
    throw new ApiError(403, "FORBIDDEN", "需要现场售票权限才能使用 COUNTER 渠道");
  }

  const scopeKey = `POST:/shows/${showId}/locks:${user.id}:${idemKey}`;
  const payloadHash = sha256(JSON.stringify(body));

  const result = await withTx(async (conn) => {
    const [showRows] = await conn.query<RowDataPacket[]>(
      `SELECT status, show_revision, stock_version, order_limit, prevent_singles, sale_groups_json
       FROM shows WHERE show_id = ? FOR UPDATE`,
      [showId],
    );
    if (!showRows.length) {
      throw new ApiError(404, "NOT_FOUND", `场次 ${showId} 不存在`);
    }
    const [idemRows] = await conn.query<RowDataPacket[]>(
      `SELECT payload_hash, response_json FROM idempotency_keys WHERE scope_key = ? FOR UPDATE`,
      [scopeKey],
    );
    if (idemRows.length) {
      if (String(idemRows[0].payload_hash) !== payloadHash) {
        throw new ApiError(409, "IDEMPOTENCY_CONFLICT", "幂等键与请求内容不一致");
      }
      return parseJson<Record<string, unknown>>(idemRows[0].response_json);
    }

    const showStatus = String(showRows[0].status);
    if (showStatus !== "ON_SALE" && user.role !== "admin") {
      throw new ApiError(422, "SALE_WINDOW_CLOSED", "当前场次暂未开售或已停售");
    }

    const currentRev = Number(showRows[0].show_revision);
    if (Number(body.revision) !== currentRev) {
      throw new ApiError(409, "REVISION_CONFLICT", "场次配置已变化，请刷新后重选", {
        currentRevision: currentRev,
      });
    }

    await sweepExpiredLocks(conn, showId);

    const orderLimit = showRows[0].order_limit == null ? null : Number(showRows[0].order_limit);
    const preventSingles = Boolean(showRows[0].prevent_singles);
    const saleGroups = showRows[0].sale_groups_json
      ? parseJson<WireShow["saleGroups"]>(showRows[0].sale_groups_json)
      : undefined;

    const places = await loadShowPlaces(conn, showId);
    const pricing = await loadShowPricing(conn, showId);
    const placeById = new Map(places.map((p) => [p.placeId, p]));
    const seatById = new Map(places.filter((p) => p.kind === "seat").map((p) => [p.placeId, p]));

    const incomplete = incompleteGroup(saleGroups, body.items.map((it) => it.placeId));
    if (incomplete) throw new ApiError(422, "VALIDATION_FAILED", incomplete);

    const counts = new Map<string, number>();
    const disabledIds: string[] = [];
    for (const item of body.items) {
      const place = placeById.get(item.placeId);
      if (!Number.isSafeInteger(item.qty) || item.qty < 1 || !place) {
        throw new ApiError(422, "VALIDATION_FAILED", "位置或数量无效");
      }
      if (place.kind === "seat" && item.qty > 1) {
        throw new ApiError(422, "VALIDATION_FAILED", "单个指定座位最多购买 1 张");
      }
      if (place.disabled) {
        disabledIds.push(place.placeId);
      }
      counts.set(item.ticketId, (counts.get(item.ticketId) ?? 0) + item.qty);
    }
    if (disabledIds.length > 0) {
      throw new ApiError(409, "SEAT_UNAVAILABLE", "所选座位已物理禁用，暂不可售", {
        placeIds: [...new Set(disabledIds)].sort(),
      });
    }

    const remaining = await remainingTickets(conn, showId);
    const nowMs = Date.now();
    for (const ticket of pricing.tickets) {
      const n = counts.get(ticket.id) ?? 0;
      if (!n) continue;
      if (ticket.saleStartAt && Date.parse(ticket.saleStartAt) > nowMs) {
        throw new ApiError(422, "SALE_WINDOW_CLOSED", `${ticket.name} 尚未到开售时间`);
      }
      if (ticket.saleEndAt && Date.parse(ticket.saleEndAt) <= nowMs) {
        throw new ApiError(422, "SALE_WINDOW_CLOSED", `${ticket.name} 已停止售票`);
      }
      if (ticket.minPerOrder != null && n < ticket.minPerOrder) {
        throw new ApiError(422, "MIN_PER_ORDER", `${ticket.name} 至少 ${ticket.minPerOrder} 张起购`);
      }
      if (n > Math.min(ticket.perOrder ?? Infinity, ticket.quota ?? Infinity)) {
        throw new ApiError(422, "LIMIT_EXCEEDED", `${ticket.name} 超过可购数量`);
      }
      if (ticket.quota != null && n > remaining[ticket.id]) {
        throw new ApiError(409, "TICKET_QUOTA_EXHAUSTED", `${ticket.name} 剩余配额不足`, {
          placeIds: body.items.filter((i) => i.ticketId === ticket.id).map((i) => i.placeId),
        });
      }
    }
    const totalQty = body.items.reduce((s, it) => s + Number(it.qty || 0), 0);
    if (orderLimit !== null && totalQty > orderLimit) {
      throw new ApiError(422, "LIMIT_EXCEEDED", `每单最多限购 ${orderLimit} 张`);
    }

    let wheelchair = 0;
    let companion = 0;
    for (const it of body.items) {
      const seat = seatById.get(it.placeId);
      if (seat?.accessible) wheelchair += it.qty;
      if (seat?.companion) companion += it.qty;
    }
    if (companion > wheelchair) {
      throw new ApiError(422, "COMPANION_REQUIRED", "陪同座数量不能超过轮椅席位");
    }

    const uniquePlaceIds = [...new Set(body.items.map((i) => i.placeId))].sort();
    const placeholders = uniquePlaceIds.map(() => "?").join(",");
    const [invRows] = await conn.query<RowDataPacket[]>(
      `SELECT place_id, kind, capacity, disabled, held, locked, sold
       FROM inventory_places
       WHERE show_id = ? AND place_id IN (${placeholders})
       ORDER BY place_id ASC
       FOR UPDATE`,
      [showId, ...uniquePlaceIds],
    );
    const invMap = new Map(invRows.map((r) => [String(r.place_id), r]));

    const conflictIds: string[] = [];
    const requestedByPlace = new Map<string, number>();
    for (const it of body.items) {
      requestedByPlace.set(it.placeId, (requestedByPlace.get(it.placeId) ?? 0) + it.qty);
    }

    for (const [placeId, reqQty] of requestedByPlace.entries()) {
      const inv = invMap.get(placeId);
      if (!inv || Boolean(inv.disabled)) {
        conflictIds.push(placeId);
        continue;
      }
      const rem = Number(inv.capacity) - Number(inv.held) - Number(inv.locked) - Number(inv.sold);
      if (reqQty > rem) {
        conflictIds.push(placeId);
      }
    }
    if (conflictIds.length > 0) {
      throw new ApiError(409, "SEAT_UNAVAILABLE", "部分座位已被抢占或余票不足", {
        placeIds: conflictIds,
      });
    }

    if (preventSingles) {
      const [free] = await conn.query<RowDataPacket[]>(
        `SELECT place_id FROM inventory_places
         WHERE show_id = ? AND kind = 'seat' AND disabled = 0 AND locked = 0 AND sold = 0 AND held = 0
         FOR UPDATE`,
        [showId],
      );
      const available = new Set(
        free.map((r) => String(r.place_id)).filter((id) => !seatById.get(id)?.disabled),
      );
      const whole = wholeSeatIds(saleGroups);
      const locateOrphan = findOrphanSeat(
        [...seatById.values()]
          .filter((p) => {
            const bandId = pricing.placeBandMap.get(p.placeId) ?? "";
            return (
              !p.disabled &&
              available.has(p.placeId) &&
              !whole.has(p.placeId) &&
              !p.accessible &&
              !p.companion &&
              Object.keys(pricing.linksCents[bandId] ?? {}).length > 0
            );
          })
          .map((p) => ({
            id: p.placeId,
            index: p.floorId,
            block: p.entityId,
            row: p.rowIndex ?? p.rowLabel ?? "",
            col: p.columnIndex ?? NaN,
            band: pricing.placeBandMap.get(p.placeId) ?? "",
            aisle: p.aisleBefore,
          })),
      );
      const stranded = locateOrphan(uniquePlaceIds);
      if (stranded) {
        const sRow = seatById.get(stranded.id);
        const label = sRow ? formatPlaceLabel(sRow) : stranded.id;
        throw new ApiError(422, "ORPHAN_SEAT", `请勿留下单个空座位：${label}`, {
          placeIds: [stranded.id],
        });
      }
    }

    const lockItems: SnapshotLine[] = [];
    let subtotalCents = 0;

    for (const it of body.items) {
      const place = placeById.get(it.placeId)!;
      const bandId = pricing.placeBandMap.get(it.placeId) ?? "";
      const unitCents = pricing.resolveUnitCents(bandId, it.ticketId);
      if (!bandId || unitCents === null) {
        throw new ApiError(422, "VALIDATION_FAILED", `位置 ${it.placeId} 未关联票种 ${it.ticketId}`);
      }
      const lineCents = unitCents * it.qty;
      subtotalCents += lineCents;
      lockItems.push({
        placeId: it.placeId,
        ticketId: it.ticketId,
        qty: it.qty,
        unitCents,
        lineCents,
        bandId,
        bandName: pricing.bandNameMap.get(bandId) ?? bandId,
        ticketName: pricing.ticketNameMap.get(it.ticketId) ?? it.ticketId,
        kind: place.kind,
        floorName: place.floorName,
        ...(place.sectionName ? { sectionName: place.sectionName } : {}),
        ...(place.rowLabel ? { rowLabel: place.rowLabel } : {}),
        ...(place.seatLabel ? { seatLabel: place.seatLabel } : {}),
        label: formatPlaceLabel(place),
      });
    }

    for (const placeId of uniquePlaceIds) {
      const reqQty = requestedByPlace.get(placeId)!;
      await conn.query(
        `UPDATE inventory_places SET locked = locked + ? WHERE show_id = ? AND place_id = ?`,
        [reqQty, showId, placeId],
      );
    }

    await conn.query(
      `UPDATE shows SET stock_version = stock_version + 1 WHERE show_id = ?`,
      [showId],
    );
    const [verRows] = await conn.query<RowDataPacket[]>(
      `SELECT stock_version FROM shows WHERE show_id = ?`,
      [showId],
    );

    const ttlSec = Number(process.env.LOCK_TTL_SECONDS || 900);
    const lockCreatedMs = Date.now();
    const expiresAt = new Date(lockCreatedMs + ttlSec * 1000);
    const lockId = `lk-${crypto.randomBytes(6).toString("hex")}`;

    await conn.query(
      `INSERT INTO locks (lock_id, show_id, owner_id, channel, show_revision, items_json, subtotal_cents, expires_at, consumed)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      [lockId, showId, user.id, channel, currentRev, JSON.stringify(lockItems), subtotalCents, expiresAt],
    );

    const receipt = {
      id: lockId,
      lockId,
      showId,
      revision: currentRev,
      stockVersion: Number(verRows[0].stock_version),
      items: lockItems,
      subtotalCents,
      serverTime: new Date(lockCreatedMs).toISOString(),
      expiresAt: expiresAt.toISOString(),
    };

    await conn.query(
      `INSERT INTO idempotency_keys (scope_key, payload_hash, status, response_json)
       VALUES (?, ?, 201, ?)`,
      [scopeKey, payloadHash, JSON.stringify(receipt)],
    );

    return receipt;
  });

  publishInventoryEvent(
    showId,
    "LOCKED",
    Number((result as { stockVersion?: number }).stockVersion ?? 0),
    body.items.map((it) => it.placeId),
  );
  return c.json(result, 201);
});

tradeRoute.get("/shows/:showId/locks/:lockId", async (c) => {
  const user = requireAuth(c);
  const showId = c.req.param("showId");
  const lockId = c.req.param("lockId");

  const receipt = await withTx(async (conn) => {
    await sweepExpiredLocks(conn, showId);
    const [rows] = await conn.query<RowDataPacket[]>(
      `SELECT * FROM locks WHERE lock_id = ? AND show_id = ?`,
      [lockId, showId],
    );
    if (!rows.length) {
      throw new ApiError(410, "LOCK_EXPIRED", "锁座已过期或已释放");
    }
    const lock = rows[0];
    if (String(lock.owner_id) !== user.id && user.role !== "admin") {
      throw new ApiError(403, "FORBIDDEN", "无权查看他人锁座单");
    }
    if (Number(lock.consumed) === 1) {
      throw new ApiError(409, "LOCK_CONSUMED", "该锁座单已下单");
    }
    const [verRows] = await conn.query<RowDataPacket[]>(
      `SELECT stock_version FROM shows WHERE show_id = ?`,
      [showId],
    );
    const lid = String(lock.lock_id);
    return {
      id: lid,
      lockId: lid,
      showId: String(lock.show_id),
      revision: Number(lock.show_revision),
      stockVersion: Number(verRows[0]?.stock_version ?? 1),
      items: parseJson(lock.items_json),
      subtotalCents: Number(lock.subtotal_cents),
      serverTime: new Date().toISOString(),
      expiresAt: new Date(lock.expires_at).toISOString(),
    };
  });

  return c.json(receipt);
});

tradeRoute.delete("/shows/:showId/locks/:lockId", async (c) => {
  const user = requireAuth(c);
  const showId = c.req.param("showId");
  const lockId = c.req.param("lockId");

  const result = await withTx(async (conn) => {
    await conn.query("SELECT show_id FROM shows WHERE show_id = ? FOR UPDATE", [showId]);
    const [rows] = await conn.query<RowDataPacket[]>(
      `SELECT * FROM locks WHERE lock_id = ? AND show_id = ? FOR UPDATE`,
      [lockId, showId],
    );
    if (!rows.length) return null;
    const lock = rows[0];
    if (String(lock.owner_id) !== user.id && user.role !== "admin") {
      throw new ApiError(403, "FORBIDDEN", "无权释放他人锁座单");
    }
    if (Number(lock.consumed) === 1) return null;

    const items = parseJson<{ placeId: string; qty: number }[]>(lock.items_json);
    const sorted = [...items].sort((a, b) => a.placeId.localeCompare(b.placeId));
    for (const it of sorted) {
      await conn.query(
        `UPDATE inventory_places SET locked = GREATEST(0, locked - ?) WHERE show_id = ? AND place_id = ?`,
        [it.qty, showId, it.placeId],
      );
    }
    await conn.query(`DELETE FROM locks WHERE lock_id = ?`, [lockId]);
    await conn.query(
      `UPDATE shows SET stock_version = stock_version + 1 WHERE show_id = ?`,
      [showId],
    );
    const [verRows] = await conn.query<RowDataPacket[]>(
      `SELECT stock_version FROM shows WHERE show_id = ?`,
      [showId],
    );
    return {
      stockVersion: Number(verRows[0]?.stock_version ?? 0),
      placeIds: sorted.map((it) => it.placeId),
    };
  });

  if (result) {
    publishInventoryEvent(showId, "RELEASED", result.stockVersion, result.placeIds);
  }
  return c.body(null, 204);
});

tradeRoute.post("/shows/:showId/orders", async (c) => {
  const user = requireAuth(c);
  const showId = c.req.param("showId");
  const idemKey = c.req.header("Idempotency-Key");
  if (!idemKey) {
    throw new ApiError(400, "INVALID_REQUEST", "缺少 Idempotency-Key 请求头");
  }
  const body = (await c.req.json()) as {
    lockId: string;
    extraQty?: number;
    counter?: CounterReceipt;
    attendees?: { name: string; idNo: string; placeId?: string }[];
  };
  if (body?.counter && user.role !== "admin") {
    throw new ApiError(403, "FORBIDDEN", "普通购票者不能提交现场售票结算参数");
  }
  const extraQty = Math.max(0, Number(body?.extraQty ?? 0));
  const attendees = Array.isArray(body?.attendees)
    ? body.attendees.map((a) => ({
        name: String(a?.name ?? "").trim(),
        idNo: String(a?.idNo ?? "").trim(),
        ...(a?.placeId ? { placeId: String(a.placeId) } : {}),
      }))
    : undefined;

  const scopeKey = `POST:/shows/${showId}/orders:${user.id}:${idemKey}`;
  const payloadHash = sha256(
    JSON.stringify({
      lockId: body.lockId,
      extraQty,
      ...(body.counter ? { counter: body.counter } : {}),
      ...(attendees ? { attendees } : {}),
    }),
  );

  const receipt = await withTx(async (conn) => {
    const [showRows] = await conn.query<RowDataPacket[]>(
      `SELECT plan_version, show_revision, extra_name, extra_price_cents, require_real_name
       FROM shows WHERE show_id = ? FOR UPDATE`,
      [showId],
    );
    if (!showRows.length) {
      throw new ApiError(404, "NOT_FOUND", `场次 ${showId} 不存在`);
    }
    const [idemRows] = await conn.query<RowDataPacket[]>(
      `SELECT payload_hash, response_json FROM idempotency_keys WHERE scope_key = ? FOR UPDATE`,
      [scopeKey],
    );
    if (idemRows.length) {
      if (String(idemRows[0].payload_hash) !== payloadHash) {
        throw new ApiError(409, "IDEMPOTENCY_CONFLICT", "订单幂等键冲突");
      }
      return parseJson<Record<string, unknown>>(idemRows[0].response_json);
    }

    await sweepExpiredLocks(conn, showId);

    const [lockRows] = await conn.query<RowDataPacket[]>(
      `SELECT * FROM locks WHERE lock_id = ? AND show_id = ? FOR UPDATE`,
      [body.lockId, showId],
    );
    if (!lockRows.length) {
      throw new ApiError(410, "LOCK_EXPIRED", "锁座已过期，请重新选座");
    }
    const lock = lockRows[0];
    if (String(lock.owner_id) !== user.id && user.role !== "admin") {
      throw new ApiError(403, "FORBIDDEN", "无权提交他人锁座单");
    }
    if (Number(lock.consumed) === 1) {
      throw new ApiError(409, "LOCK_CONSUMED", "该锁座单已下单，请勿重复提交");
    }

    const items = parseJson<SnapshotLine[]>(lock.items_json);
    const lockPlaceIds = [...new Set(items.map((it) => it.placeId))].sort();
    if (lockPlaceIds.length > 0) {
      const [activePlaceRows] = await conn.query<RowDataPacket[]>(
        `SELECT place_id, disabled FROM show_places
         WHERE show_id = ? AND place_id IN (?)`,
        [showId, lockPlaceIds],
      );
      const validById = new Map(
        activePlaceRows.map((r) => [String(r.place_id), !Boolean(r.disabled)]),
      );
      const invalidIds = lockPlaceIds.filter((id) => !validById.get(id));
      if (invalidIds.length > 0) {
        throw new ApiError(409, "SEAT_UNAVAILABLE", "所锁座位在当前场次快照中已不可售", {
          placeIds: invalidIds,
        });
      }
    }

    const showMeta = showRows[0];
    const extraName = showMeta.extra_name ? String(showMeta.extra_name) : null;
    const extraUnitCents =
      showMeta.extra_price_cents == null ? 0 : Number(showMeta.extra_price_cents);
    const requireRealName = Boolean(showMeta.require_real_name);
    const extraCents = extraQty * extraUnitCents;
    let totalCents = Number(lock.subtotal_cents) + extraCents;
    if (body.counter) {
      if (body.counter.method === "COMPLIMENTARY") {
        totalCents = 0;
      } else if (body.counter.overrideCents !== undefined) {
        totalCents = Number(body.counter.overrideCents);
      } else if (body.counter.discountPercent > 0) {
        totalCents = Math.round((totalCents * (100 - body.counter.discountPercent)) / 100);
      }
    }

    const totalQty = items.reduce((s, it) => s + Number(it.qty || 0), 0);
    if (requireRealName && user.role !== "admin") {
      if (!attendees || attendees.length !== totalQty) {
        throw new ApiError(
          422,
          "REAL_NAME_REQUIRED",
          `本场为实名制观演（一票一证），需提交 ${totalQty} 位观演人信息`,
        );
      }
      const seen = new Set<string>();
      for (const att of attendees) {
        const key = att.idNo.toUpperCase();
        if (!att.name || key.length < 4) {
          throw new ApiError(422, "REAL_NAME_REQUIRED", "观演人姓名或证件号格式无效");
        }
        if (seen.has(key)) {
          throw new ApiError(422, "DUPLICATE_ATTENDEE", `同一订单内证件号不能重复（${att.idNo}）`);
        }
        seen.add(key);
      }
      const [existingOrderRows] = await conn.query<RowDataPacket[]>(
        `SELECT attendees_json FROM orders
         WHERE show_id = ? AND status = 'CONFIRMED' AND attendees_json IS NOT NULL`,
        [showId],
      );
      for (const r of existingOrderRows) {
        const prev = parseJson<{ idNo?: string }[]>(r.attendees_json);
        for (const p of prev) {
          const k = String(p?.idNo ?? "").trim().toUpperCase();
          if (k && seen.has(k)) {
            throw new ApiError(409, "DUPLICATE_ATTENDEE", `证件 ${p.idNo} 在本场已有购票记录`);
          }
        }
      }
    }

    const sorted = [...items].sort((a, b) => a.placeId.localeCompare(b.placeId));
    for (const it of sorted) {
      await conn.query(
        `UPDATE inventory_places
         SET locked = GREATEST(0, locked - ?), sold = sold + ?
         WHERE show_id = ? AND place_id = ?`,
        [it.qty, it.qty, showId, it.placeId],
      );
    }

    await conn.query(`UPDATE locks SET consumed = 1 WHERE lock_id = ?`, [lock.lock_id]);
    await conn.query(
      `UPDATE shows SET stock_version = stock_version + 1 WHERE show_id = ?`,
      [showId],
    );
    const [verRows] = await conn.query<RowDataPacket[]>(
      `SELECT stock_version FROM shows WHERE show_id = ?`,
      [showId],
    );
    const stockVersion = Number(verRows[0].stock_version);

    const orderId = `ORD-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
    const createdAt = new Date();
    const planVersion = Number(showMeta.plan_version);
    const showRevision = Number(lock.show_revision);

    await conn.query(
      `INSERT INTO orders (
         order_id, show_id, lock_id, owner_id, status,
         plan_version, show_revision, version,
         attendees_json, counter_json,
         extra_name, extra_unit_cents, extra_qty, extra_cents,
         total_cents, stock_version, created_at
       ) VALUES (?, ?, ?, ?, 'CONFIRMED', ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        orderId,
        showId,
        lock.lock_id,
        user.id,
        planVersion,
        showRevision,
        attendees?.length ? JSON.stringify(attendees) : null,
        body.counter ? JSON.stringify(body.counter) : null,
        extraName,
        extraUnitCents,
        extraQty,
        extraCents,
        totalCents,
        stockVersion,
        createdAt,
      ],
    );

    const itemTuples = items.map((it, idx) => [
      orderId,
      idx,
      showId,
      it.placeId,
      it.kind ?? "seat",
      it.floorName ?? "",
      it.sectionName ?? null,
      it.rowLabel ?? null,
      it.seatLabel ?? null,
      it.label || it.placeId,
      it.bandId,
      it.bandName ?? it.bandId,
      it.ticketId,
      it.ticketName ?? it.ticketId,
      it.qty,
      it.unitCents,
      it.lineCents ?? it.unitCents * it.qty,
    ]);
    await conn.query(
      `INSERT INTO order_items (
         order_id, line_no, show_id, place_id, kind,
         floor_name, section_name, row_label, seat_label, label,
         band_id, band_name, ticket_id, ticket_name,
         qty, unit_cents, line_cents
       ) VALUES ?`,
      [itemTuples],
    );

    const [insertedOrder] = await conn.query<RowDataPacket[]>(
      `SELECT * FROM orders WHERE order_id = ?`,
      [orderId],
    );
    const [ord] = await assembleOrders(conn, insertedOrder);

    await conn.query(
      `INSERT INTO idempotency_keys (scope_key, payload_hash, status, response_json)
       VALUES (?, ?, 201, ?)`,
      [scopeKey, payloadHash, JSON.stringify(ord)],
    );

    return ord;
  });

  publishInventoryEvent(
    showId,
    "SOLD",
    Number((receipt as { stockVersion?: number }).stockVersion ?? 0),
    ((receipt as { items?: { placeId: string }[] }).items ?? []).map((it) => it.placeId),
  );
  return c.json(receipt, 201);
});

tradeRoute.get("/shows/:showId/orders", async (c) => {
  const user = requireAuth(c);
  const showId = c.req.param("showId");
  const scope = c.req.query("scope") || "MINE";
  if (scope === "ALL" && user.role !== "admin") {
    throw new ApiError(403, "FORBIDDEN", "需要运营权限查看全部订单");
  }
  const pool = getPool();
  const [rows] = await pool.query<RowDataPacket[]>(
    scope === "ALL"
      ? `SELECT * FROM orders WHERE show_id = ? ORDER BY created_at DESC, order_id DESC LIMIT 100`
      : `SELECT * FROM orders WHERE show_id = ? AND owner_id = ? ORDER BY created_at DESC, order_id DESC LIMIT 100`,
    scope === "ALL" ? [showId] : [showId, user.id],
  );
  const items = await assembleOrders(pool, rows);
  return c.json({
    items,
    nextCursor: null,
  });
});

tradeRoute.get("/shows/:showId/orders/:orderId", async (c) => {
  const user = requireAuth(c);
  const showId = c.req.param("showId");
  const orderId = c.req.param("orderId");
  const pool = getPool();

  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT * FROM orders WHERE order_id = ? AND show_id = ?`,
    [orderId, showId],
  );
  if (!rows.length) {
    throw new ApiError(404, "NOT_FOUND", `订单 ${orderId} 不存在`);
  }
  const ord = rows[0];
  if (String(ord.owner_id) !== user.id && user.role !== "admin") {
    throw new ApiError(403, "FORBIDDEN", "无权查看他人订单");
  }
  const [assembled] = await assembleOrders(pool, rows);
  return c.json(assembled);
});

/**
 * 同价位区原子换座接口：校验订单状态与版本、自助换座规则、禁用状态与防孤座，并刷新自包含 `order_items` 票面快照。
 */
tradeRoute.post("/shows/:showId/orders/:orderId/moves", async (c) => {
  const user = requireAuth(c);
  const showId = c.req.param("showId");
  const orderId = c.req.param("orderId");
  const idemKey = c.req.header("Idempotency-Key");
  if (!idemKey) {
    throw new ApiError(400, "INVALID_REQUEST", "缺少 Idempotency-Key 请求头");
  }
  const body = (await c.req.json()) as {
    orderVersion: number;
    fromPlaceId: string;
    toPlaceId: string;
  };
  if (
    !Number.isSafeInteger(body?.orderVersion) ||
    !body?.fromPlaceId ||
    !body?.toPlaceId ||
    body.fromPlaceId === body.toPlaceId
  ) {
    throw new ApiError(422, "VALIDATION_FAILED", "换座参数无效");
  }

  const scopeKey = `POST:/shows/${showId}/orders/${orderId}/moves:${user.id}:${idemKey}`;
  const payloadHash = sha256(JSON.stringify(body));

  const updated = await withTx(async (conn: PoolConnection) => {
    const [showRows] = await conn.query<RowDataPacket[]>(
      `SELECT starts_at, allow_move, prevent_singles, sale_groups_json
       FROM shows WHERE show_id = ? FOR UPDATE`,
      [showId],
    );
    if (!showRows.length) {
      throw new ApiError(404, "NOT_FOUND", `场次 ${showId} 不存在`);
    }
    const [idemRows] = await conn.query<RowDataPacket[]>(
      `SELECT payload_hash, response_json FROM idempotency_keys WHERE scope_key = ? FOR UPDATE`,
      [scopeKey],
    );
    if (idemRows.length) {
      if (String(idemRows[0].payload_hash) !== payloadHash) {
        throw new ApiError(409, "IDEMPOTENCY_CONFLICT", "换座幂等键冲突");
      }
      return parseJson<Record<string, unknown>>(idemRows[0].response_json);
    }

    await sweepExpiredLocks(conn, showId);

    const showMeta = showRows[0];
    if (user.role !== "admin") {
      if (!Boolean(showMeta.allow_move)) {
        throw new ApiError(422, "MOVE_NOT_ALLOWED", "本场未开启观众自助换座");
      }
      if (showMeta.starts_at && new Date(showMeta.starts_at).getTime() <= Date.now()) {
        throw new ApiError(422, "MOVE_NOT_ALLOWED", "场次已开演，无法自助换座");
      }
    }

    const [ordRows] = await conn.query<RowDataPacket[]>(
      `SELECT * FROM orders WHERE order_id = ? AND show_id = ? FOR UPDATE`,
      [orderId, showId],
    );
    if (!ordRows.length) {
      throw new ApiError(404, "NOT_FOUND", `订单 ${orderId} 不存在`);
    }
    const ord = ordRows[0];
    if (String(ord.owner_id) !== user.id && user.role !== "admin") {
      throw new ApiError(403, "FORBIDDEN", "无权操作他人订单换座");
    }
    if (String(ord.status) !== "CONFIRMED") {
      throw new ApiError(409, "REVISION_CONFLICT", "已退票或已取消的订单不能换座");
    }
    const currentVer = Number(ord.version);
    if (body.orderVersion !== currentVer) {
      throw new ApiError(409, "ORDER_VERSION_CONFLICT", "订单已变更，请刷新后重试");
    }

    const saleGroups = showMeta.sale_groups_json
      ? parseJson<WireShow["saleGroups"]>(showMeta.sale_groups_json)
      : undefined;
    const whole = wholeSeatIds(saleGroups);
    if (whole.has(body.fromPlaceId) || whole.has(body.toPlaceId)) {
      throw new ApiError(422, "VALIDATION_FAILED", "整组专售/情侣座位不支持单座更换");
    }

    const places = await loadShowPlaces(conn, showId);
    const pricing = await loadShowPricing(conn, showId);
    const seatById = new Map(places.filter((p) => p.kind === "seat").map((p) => [p.placeId, p]));
    const fromSeat = seatById.get(body.fromPlaceId);
    const toSeat = seatById.get(body.toPlaceId);
    const fromBand = pricing.placeBandMap.get(body.fromPlaceId);
    const toBand = pricing.placeBandMap.get(body.toPlaceId);

    const [lineRows] = await conn.query<RowDataPacket[]>(
      `SELECT line_no FROM order_items
       WHERE order_id = ? AND place_id = ?
       ORDER BY line_no ASC LIMIT 1 FOR UPDATE`,
      [orderId, body.fromPlaceId],
    );
    if (
      !lineRows.length ||
      !fromSeat ||
      !toSeat ||
      !fromBand ||
      fromBand !== toBand ||
      fromSeat.accessible !== toSeat.accessible ||
      fromSeat.companion !== toSeat.companion
    ) {
      throw new ApiError(422, "VALIDATION_FAILED", "请选择同一价位区、同类型的空闲指定座位");
    }
    if (toSeat.disabled) {
      throw new ApiError(409, "SEAT_UNAVAILABLE", "目标座位已禁用，无法换入", {
        placeIds: [body.toPlaceId],
      });
    }

    const pairIds = [body.fromPlaceId, body.toPlaceId].sort();
    const [invRows] = await conn.query<RowDataPacket[]>(
      `SELECT place_id, capacity, disabled, held, locked, sold
       FROM inventory_places
       WHERE show_id = ? AND place_id IN (?, ?)
       ORDER BY place_id ASC
       FOR UPDATE`,
      [showId, pairIds[0], pairIds[1]],
    );
    const toInv = invRows.find((r) => String(r.place_id) === body.toPlaceId);
    const toRem =
      toInv && !Boolean(toInv.disabled)
        ? Number(toInv.capacity) -
          Number(toInv.held) -
          Number(toInv.locked) -
          Number(toInv.sold)
        : 0;
    if (toRem < 1) {
      throw new ApiError(409, "SEAT_UNAVAILABLE", "目标座位已被抢占，请重新选择", {
        placeIds: [body.toPlaceId],
      });
    }

    if (Boolean(showMeta.prevent_singles)) {
      const [free] = await conn.query<RowDataPacket[]>(
        `SELECT place_id FROM inventory_places
         WHERE show_id = ? AND kind = 'seat' AND disabled = 0 AND locked = 0 AND sold = 0 AND held = 0
         FOR UPDATE`,
        [showId],
      );
      const available = new Set(
        free.map((r) => String(r.place_id)).filter((id) => !seatById.get(id)?.disabled),
      );
      if (!fromSeat.disabled) {
        available.add(body.fromPlaceId);
      }
      const check = orphanChecker(
        [...seatById.values()]
          .filter((p) => {
            const bandId = pricing.placeBandMap.get(p.placeId) ?? "";
            return (
              !p.disabled &&
              available.has(p.placeId) &&
              !whole.has(p.placeId) &&
              !p.accessible &&
              !p.companion &&
              Object.keys(pricing.linksCents[bandId] ?? {}).length > 0
            );
          })
          .map((p) => ({
            id: p.placeId,
            index: p.floorId,
            block: p.entityId,
            row: p.rowIndex ?? p.rowLabel ?? "",
            col: p.columnIndex ?? NaN,
            band: pricing.placeBandMap.get(p.placeId) ?? "",
            aisle: p.aisleBefore,
          })),
      );
      if (check([body.toPlaceId])) {
        throw new ApiError(422, "ORPHAN_SEAT", "换座后会留下单个孤立空座，请换选相邻位置", {
          placeIds: [body.toPlaceId],
        });
      }
    }

    for (const pid of pairIds) {
      if (pid === body.fromPlaceId) {
        await conn.query(
          `UPDATE inventory_places SET sold = GREATEST(0, sold - 1) WHERE show_id = ? AND place_id = ?`,
          [showId, pid],
        );
      } else {
        await conn.query(
          `UPDATE inventory_places SET sold = sold + 1 WHERE show_id = ? AND place_id = ?`,
          [showId, pid],
        );
      }
    }

    await conn.query(
      `UPDATE shows SET stock_version = stock_version + 1 WHERE show_id = ?`,
      [showId],
    );
    const [verRows] = await conn.query<RowDataPacket[]>(
      `SELECT stock_version FROM shows WHERE show_id = ?`,
      [showId],
    );
    const nextStockVersion = Number(verRows[0].stock_version);
    const nextOrderVersion = currentVer + 1;

    await conn.query(
      `UPDATE order_items
       SET place_id = ?,
           floor_name = ?,
           section_name = ?,
           row_label = ?,
           seat_label = ?,
           label = ?,
           band_id = ?,
           band_name = ?
       WHERE order_id = ? AND line_no = ?`,
      [
        toSeat.placeId,
        toSeat.floorName,
        toSeat.sectionName,
        toSeat.rowLabel,
        toSeat.seatLabel,
        formatPlaceLabel(toSeat),
        toBand,
        pricing.bandNameMap.get(toBand) ?? toBand,
        orderId,
        Number(lineRows[0].line_no),
      ],
    );

    if (ord.attendees_json) {
      const att = parseJson<{ name: string; idNo: string; placeId?: string }[]>(ord.attendees_json);
      let replaced = false;
      for (const entry of att) {
        if (!replaced && entry.placeId === body.fromPlaceId) {
          entry.placeId = body.toPlaceId;
          replaced = true;
        }
      }
      await conn.query(
        `UPDATE orders SET version = ?, stock_version = ?, attendees_json = ? WHERE order_id = ?`,
        [nextOrderVersion, nextStockVersion, JSON.stringify(att), orderId],
      );
    } else {
      await conn.query(
        `UPDATE orders SET version = ?, stock_version = ? WHERE order_id = ?`,
        [nextOrderVersion, nextStockVersion, orderId],
      );
    }

    const [updatedOrderRows] = await conn.query<RowDataPacket[]>(
      `SELECT * FROM orders WHERE order_id = ?`,
      [orderId],
    );
    const [response] = await assembleOrders(conn, updatedOrderRows);

    await conn.query(
      `INSERT INTO idempotency_keys (scope_key, payload_hash, status, response_json)
       VALUES (?, ?, 200, ?)`,
      [scopeKey, payloadHash, JSON.stringify(response)],
    );

    return response;
  });

  publishInventoryEvent(
    showId,
    "SOLD",
    Number((updated as { stockVersion?: number }).stockVersion ?? 0),
    [body.fromPlaceId, body.toPlaceId],
  );
  return c.json(updated);
});

/**
 * 退票释座接口：校验订单版本后将状态流转为 REFUNDED，释放对应库存与票种配额，保留历史成交票面快照。
 */
tradeRoute.post("/shows/:showId/orders/:orderId/refunds", async (c) => {
  const user = requireAuth(c);
  const showId = c.req.param("showId");
  const orderId = c.req.param("orderId");
  const idemKey = c.req.header("Idempotency-Key");
  if (!idemKey) {
    throw new ApiError(400, "INVALID_REQUEST", "缺少 Idempotency-Key 请求头");
  }
  const body = (await c.req.json()) as {
    orderVersion: number;
    reason?: string;
  };
  if (!Number.isSafeInteger(body?.orderVersion) || body.orderVersion < 1) {
    throw new ApiError(422, "VALIDATION_FAILED", "orderVersion 无效");
  }

  const scopeKey = `POST:/shows/${showId}/orders/${orderId}/refunds:${user.id}:${idemKey}`;
  const payloadHash = sha256(JSON.stringify(body));

  const refunded = await withTx(async (conn) => {
    const [showRows] = await conn.query<RowDataPacket[]>(
      `SELECT show_id FROM shows WHERE show_id = ? FOR UPDATE`,
      [showId],
    );
    if (!showRows.length) {
      throw new ApiError(404, "NOT_FOUND", `场次 ${showId} 不存在`);
    }
    const [idemRows] = await conn.query<RowDataPacket[]>(
      `SELECT payload_hash, response_json FROM idempotency_keys WHERE scope_key = ? FOR UPDATE`,
      [scopeKey],
    );
    if (idemRows.length) {
      if (String(idemRows[0].payload_hash) !== payloadHash) {
        throw new ApiError(409, "IDEMPOTENCY_CONFLICT", "退票幂等键冲突");
      }
      return parseJson<Record<string, unknown>>(idemRows[0].response_json);
    }

    await sweepExpiredLocks(conn, showId);

    const [ordRows] = await conn.query<RowDataPacket[]>(
      `SELECT * FROM orders WHERE order_id = ? AND show_id = ? FOR UPDATE`,
      [orderId, showId],
    );
    if (!ordRows.length) {
      throw new ApiError(404, "NOT_FOUND", `订单 ${orderId} 不存在`);
    }
    const ord = ordRows[0];
    if (String(ord.owner_id) !== user.id && user.role !== "admin") {
      throw new ApiError(403, "FORBIDDEN", "无权退订他人订单");
    }
    if (String(ord.status) !== "CONFIRMED") {
      throw new ApiError(409, "REVISION_CONFLICT", "该订单已退票或已取消");
    }
    const currentVer = Number(ord.version);
    if (body.orderVersion !== currentVer) {
      throw new ApiError(409, "ORDER_VERSION_CONFLICT", "订单已变更，请刷新后重试");
    }

    const [itemRows] = await conn.query<RowDataPacket[]>(
      `SELECT place_id, qty FROM order_items WHERE order_id = ?`,
      [orderId],
    );
    const qtyByPlace = new Map<string, number>();
    for (const r of itemRows) {
      const pid = String(r.place_id);
      qtyByPlace.set(pid, (qtyByPlace.get(pid) ?? 0) + Number(r.qty));
    }
    const sortedPlaces = [...qtyByPlace.keys()].sort();
    for (const pid of sortedPlaces) {
      await conn.query(
        `UPDATE inventory_places SET sold = GREATEST(0, sold - ?) WHERE show_id = ? AND place_id = ?`,
        [qtyByPlace.get(pid)!, showId, pid],
      );
    }

    await conn.query(
      `UPDATE shows SET stock_version = stock_version + 1 WHERE show_id = ?`,
      [showId],
    );
    const [verRows] = await conn.query<RowDataPacket[]>(
      `SELECT stock_version FROM shows WHERE show_id = ?`,
      [showId],
    );
    const nextStockVersion = Number(verRows[0].stock_version);

    await conn.query(
      `UPDATE orders SET status = 'REFUNDED', version = ?, stock_version = ? WHERE order_id = ?`,
      [currentVer + 1, nextStockVersion, orderId],
    );

    const [updatedOrderRows] = await conn.query<RowDataPacket[]>(
      `SELECT * FROM orders WHERE order_id = ?`,
      [orderId],
    );
    const [response] = await assembleOrders(conn, updatedOrderRows);

    await conn.query(
      `INSERT INTO idempotency_keys (scope_key, payload_hash, status, response_json)
       VALUES (?, ?, 200, ?)`,
      [scopeKey, payloadHash, JSON.stringify(response)],
    );

    return response;
  });

  publishInventoryEvent(
    showId,
    "RELEASED",
    Number((refunded as { stockVersion?: number }).stockVersion ?? 0),
    ((refunded as { items?: { placeId: string }[] }).items ?? []).map((it) => it.placeId),
  );
  return c.json(refunded);
});
