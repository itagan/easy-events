import { remainingTickets } from "../quota";
import { findOrphanSeat, incompleteGroup, orphanChecker, wholeSeatIds } from "@ep/scenarios/performance";
import crypto from "node:crypto";
import { Hono } from "hono";
import type { RowDataPacket } from "mysql2/promise";
import { requireAuth } from "../auth";
import { getPool, parseJson, sweepExpiredLocks, withTx } from "../db";
import { ApiError } from "../errors";
import { publishInventoryEvent } from "../events";
import { loadShowPlaces, loadShowPricing, type WireShow } from "../repo";

export const tradeRoute = new Hono();

/**
 * 计算字符串的 SHA-256 十六进制摘要，用于幂等键请求体一致性校验。
 *
 * @param data 原始字符串载荷
 * @returns 小写十六进制 SHA-256 摘要
 */
function sha256(data: string): string {
  return crypto.createHash("sha256").update(data).digest("hex");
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
    channel?: string;
    items: { placeId: string; ticketId: string; qty: number }[];
  };
  if (!Array.isArray(body?.items) || body.items.length === 0) {
    throw new ApiError(422, "VALIDATION_FAILED", "请至少选择一个座位");
  }

  const scopeKey = `POST:/shows/${showId}/locks:${user.id}:${idemKey}`;
  const payloadHash = sha256(JSON.stringify(body));

  const result = await withTx(async (conn) => {
    // Serialize by show before taking a gap lock on a new idempotency key.
    const [showRows] = await conn.query<RowDataPacket[]>(
      `SELECT revision, stock_version, order_limit, prevent_singles, sale_groups_json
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

    const currentRev = Number(showRows[0].revision);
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
    const seatById = new Map(places.filter((p) => p.kind === "seat").map((p) => [p.placeId, p]));
    const standingById = new Map(
      places.filter((p) => p.kind === "standing").map((p) => [p.placeId, p]),
    );

    const incomplete = incompleteGroup(saleGroups, body.items.map((it) => it.placeId));
    if (incomplete) throw new ApiError(422, "VALIDATION_FAILED", incomplete);
    const counts = new Map<string, number>();
    for (const item of body.items) {
      if (
        !Number.isSafeInteger(item.qty) ||
        item.qty < 1 ||
        (!seatById.has(item.placeId) && !standingById.has(item.placeId))
      )
        throw new ApiError(422, "VALIDATION_FAILED", "位置或数量无效");
      counts.set(item.ticketId, (counts.get(item.ticketId) ?? 0) + item.qty);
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
      if (n > Math.min(ticket.perOrder ?? Infinity, ticket.quota ?? Infinity))
        throw new ApiError(422, "LIMIT_EXCEEDED", ticket.name + " 超过可购数量");
      if (ticket.quota != null && n > remaining[ticket.id])
        throw new ApiError(409, "TICKET_QUOTA_EXHAUSTED", ticket.name + " 剩余配额不足", {
          placeIds: body.items.filter((i) => i.ticketId === ticket.id).map((i) => i.placeId),
        });
    }
    const totalQty = body.items.reduce((s, it) => s + Number(it.qty || 0), 0);
    if (orderLimit !== null && totalQty > orderLimit) {
      throw new ApiError(422, "LIMIT_EXCEEDED", `每单最多限购 ${orderLimit} 张`);
    }

    // Check accessible pairing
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

    // Lock rows in sorted place_id order to prevent deadlocks
    const uniquePlaceIds = [...new Set(body.items.map((i) => i.placeId))].sort();
    const placeholders = uniquePlaceIds.map(() => "?").join(",");
    const [invRows] = await conn.query<RowDataPacket[]>(
      `SELECT place_id, kind, capacity, held, locked, sold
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
      if (!inv) {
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
        "SELECT place_id FROM inventory_places WHERE show_id = ? AND kind = 'seat' AND locked = 0 AND sold = 0 AND held = 0 FOR UPDATE",
        [showId],
      );
      const available = new Set(free.map((r) => String(r.place_id)));
      const whole = wholeSeatIds(saleGroups);
      const locateOrphan = findOrphanSeat(
        [...seatById.values()]
          .filter((p) => {
            const bandId = pricing.placeBandMap.get(p.placeId) ?? "";
            return (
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
        const label = sRow
          ? `${sRow.rowLabel ? sRow.rowLabel + "排" : ""}${sRow.seatLabel ?? ""}座`.trim()
          : stranded.id;
        throw new ApiError(422, "ORPHAN_SEAT", `请勿留下单个空座位：${label}`, {
          placeIds: [stranded.id],
        });
      }
    }

    // Server-side price calculation from normalized show_place_bands + show_band_ticket_links
    const lockItems: {
      placeId: string;
      ticketId: string;
      qty: number;
      unitCents: number;
      lineCents: number;
    }[] = [];
    let subtotalCents = 0;

    for (const it of body.items) {
      const bandId = pricing.placeBandMap.get(it.placeId) ?? "";
      const unitCents = pricing.resolveUnitCents(bandId, it.ticketId);
      if (unitCents === null) {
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
      `INSERT INTO locks (lock_id, show_id, owner_id, revision, items_json, subtotal_cents, expires_at, consumed)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0)`,
      [lockId, showId, user.id, currentRev, JSON.stringify(lockItems), subtotalCents, expiresAt],
    );

    const receipt = {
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
    return {
      lockId: String(lock.lock_id),
      showId: String(lock.show_id),
      revision: Number(lock.revision),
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
    attendees?: { name: string; idNo: string; placeId?: string }[];
  };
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
    JSON.stringify({ lockId: body.lockId, extraQty, ...(attendees ? { attendees } : {}) }),
  );

  const receipt = await withTx(async (conn) => {
    await conn.query("SELECT show_id FROM shows WHERE show_id = ? FOR UPDATE", [showId]);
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

    const [showRows] = await conn.query<RowDataPacket[]>(
      `SELECT extra_price_cents, require_real_name FROM shows WHERE show_id = ?`,
      [showId],
    );
    const extraPriceCents =
      showRows[0].extra_price_cents == null ? 0 : Number(showRows[0].extra_price_cents);
    const requireRealName = Boolean(showRows[0].require_real_name);
    const extraCents = extraQty * extraPriceCents;
    const totalCents = Number(lock.subtotal_cents) + extraCents;

    const items = parseJson<{ placeId: string; ticketId: string; qty: number; unitCents: number; lineCents: number }[]>(
      lock.items_json,
    );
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
        `SELECT attendees_json FROM orders WHERE show_id = ? AND attendees_json IS NOT NULL`,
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

    const orderId = `ORD-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
    const createdAt = new Date();
    await conn.query(
      `INSERT INTO orders (order_id, show_id, lock_id, owner_id, revision, version, items_json, attendees_json, extra_qty, extra_cents, total_cents, created_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`,
      [
        orderId,
        showId,
        lock.lock_id,
        user.id,
        Number(lock.revision),
        JSON.stringify(items),
        attendees?.length ? JSON.stringify(attendees) : null,
        extraQty,
        extraCents,
        totalCents,
        createdAt,
      ],
    );

    const ord = {
      id: orderId,
      orderId,
      showId,
      lockId: String(lock.lock_id),
      revision: Number(lock.revision),
      version: 1,
      guestLabel: attendees?.[0]?.name || user.id,
      ...(attendees?.length ? { attendees } : {}),
      items,
      extra: extraQty,
      extraQty,
      extraCents,
      totalCents,
      createdAt: createdAt.toISOString(),
      simulated: true,
    };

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
    0,
    ((receipt as { items?: { placeId: string }[] }).items ?? []).map(
      (it) => it.placeId,
    ),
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
  const [rows] = await getPool().query<RowDataPacket[]>(
    scope === "ALL"
      ? `SELECT * FROM orders WHERE show_id = ? ORDER BY created_at DESC LIMIT 100`
      : `SELECT * FROM orders WHERE show_id = ? AND owner_id = ? ORDER BY created_at DESC LIMIT 100`,
    scope === "ALL" ? [showId] : [showId, user.id],
  );
  return c.json({
    items: rows.map((ord) => ({
      id: String(ord.order_id),
      orderId: String(ord.order_id),
      showId: String(ord.show_id),
      lockId: String(ord.lock_id),
      revision: Number(ord.revision),
      version: Number(ord.version),
      guestLabel: String(ord.owner_id),
      ...(ord.attendees_json ? { attendees: parseJson(ord.attendees_json) } : {}),
      items: parseJson(ord.items_json),
      extra: Number(ord.extra_qty),
      extraQty: Number(ord.extra_qty),
      extraCents: Number(ord.extra_cents),
      totalCents: Number(ord.total_cents),
      createdAt: new Date(ord.created_at).toISOString(),
      simulated: true,
    })),
    nextCursor: null,
  });
});

tradeRoute.get("/shows/:showId/orders/:orderId", async (c) => {
  const user = requireAuth(c);
  const showId = c.req.param("showId");
  const orderId = c.req.param("orderId");

  const [rows] = await getPool().query<RowDataPacket[]>(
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
  return c.json({
    id: String(ord.order_id),
    orderId: String(ord.order_id),
    showId: String(ord.show_id),
    lockId: String(ord.lock_id),
    revision: Number(ord.revision),
    version: Number(ord.version),
    guestLabel: String(ord.owner_id),
    items: parseJson(ord.items_json),
    extra: Number(ord.extra_qty),
    extraQty: Number(ord.extra_qty),
    extraCents: Number(ord.extra_cents),
    totalCents: Number(ord.total_cents),
    createdAt: new Date(ord.created_at).toISOString(),
    simulated: true,
  });
});

/**
 * 同价位区原子换座接口：校验订单版本、开演前自助换座开关、整组专售与防孤座规则。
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

  const updated = await withTx(async (conn) => {
    const [showRows] = await conn.query<RowDataPacket[]>(
      `SELECT starts_at, allow_move, prevent_singles, sale_groups_json, stock_version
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
      if (
        showMeta.starts_at &&
        new Date(showMeta.starts_at).getTime() <= Date.now()
      ) {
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
    const currentVer = Number(ord.version);
    if (body.orderVersion !== currentVer) {
      throw new ApiError(409, "REVISION_CONFLICT", "订单已变更，请刷新后重试");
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
    const seatById = new Map(
      places.filter((p) => p.kind === "seat").map((p) => [p.placeId, p]),
    );
    const fromSeat = seatById.get(body.fromPlaceId);
    const toSeat = seatById.get(body.toPlaceId);
    const fromBand = pricing.placeBandMap.get(body.fromPlaceId);
    const toBand = pricing.placeBandMap.get(body.toPlaceId);

    const items = parseJson<
      {
        placeId: string;
        ticketId: string;
        qty: number;
        unitCents: number;
        lineCents: number;
      }[]
    >(ord.items_json);
    const lineIdx = items.findIndex((it) => it.placeId === body.fromPlaceId);
    if (
      lineIdx < 0 ||
      !fromSeat ||
      !toSeat ||
      !fromBand ||
      fromBand !== toBand ||
      fromSeat.accessible !== toSeat.accessible ||
      fromSeat.companion !== toSeat.companion
    ) {
      throw new ApiError(422, "VALIDATION_FAILED", "请选择同一价位区、同类型的空闲指定座位");
    }

    const pairIds = [body.fromPlaceId, body.toPlaceId].sort();
    const [invRows] = await conn.query<RowDataPacket[]>(
      `SELECT place_id, capacity, held, locked, sold
       FROM inventory_places
       WHERE show_id = ? AND place_id IN (?, ?)
       ORDER BY place_id ASC
       FOR UPDATE`,
      [showId, pairIds[0], pairIds[1]],
    );
    const toInv = invRows.find((r) => String(r.place_id) === body.toPlaceId);
    const toRem = toInv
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
        "SELECT place_id FROM inventory_places WHERE show_id = ? AND kind = 'seat' AND locked = 0 AND sold = 0 AND held = 0 FOR UPDATE",
        [showId],
      );
      const available = new Set(free.map((r) => String(r.place_id)));
      available.add(body.fromPlaceId);
      const check = orphanChecker(
        [...seatById.values()]
          .filter((p) => {
            const bandId = pricing.placeBandMap.get(p.placeId) ?? "";
            return (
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
        throw new ApiError(422, "ORPHAN_SEAT", "换到该位置会留下单个空座，请选择相邻座位");
      }
    }

    for (const id of pairIds) {
      if (id === body.fromPlaceId) {
        await conn.query(
          `UPDATE inventory_places SET sold = GREATEST(0, sold - 1) WHERE show_id = ? AND place_id = ?`,
          [showId, id],
        );
      } else {
        await conn.query(
          `UPDATE inventory_places SET sold = sold + 1 WHERE show_id = ? AND place_id = ?`,
          [showId, id],
        );
      }
    }

    items[lineIdx] = { ...items[lineIdx], placeId: body.toPlaceId };
    const nextVersion = currentVer + 1;
    await conn.query(
      `UPDATE orders SET items_json = ?, version = ? WHERE order_id = ? AND show_id = ?`,
      [JSON.stringify(items), nextVersion, orderId, showId],
    );
    await conn.query(
      `UPDATE shows SET stock_version = stock_version + 1 WHERE show_id = ?`,
      [showId],
    );
    const [verRows] = await conn.query<RowDataPacket[]>(
      `SELECT stock_version FROM shows WHERE show_id = ?`,
      [showId],
    );

    const response = {
      id: String(ord.order_id),
      orderId: String(ord.order_id),
      showId: String(ord.show_id),
      lockId: String(ord.lock_id),
      revision: Number(ord.revision),
      version: nextVersion,
      guestLabel: String(ord.owner_id),
      ...(ord.attendees_json ? { attendees: parseJson(ord.attendees_json) } : {}),
      items,
      extra: Number(ord.extra_qty),
      extraQty: Number(ord.extra_qty),
      extraCents: Number(ord.extra_cents),
      totalCents: Number(ord.total_cents),
      stockVersion: Number(verRows[0].stock_version),
      createdAt: new Date(ord.created_at).toISOString(),
      simulated: true,
    };

    await conn.query(
      `INSERT INTO idempotency_keys (scope_key, payload_hash, status, response_json)
       VALUES (?, ?, 200, ?)`,
      [scopeKey, payloadHash, JSON.stringify(response)],
    );

    return response;
  });

  const nextStockVer = Number((updated as { stockVersion?: number }).stockVersion ?? 0);
  publishInventoryEvent(showId, "RELEASED", nextStockVer, [body.fromPlaceId]);
  publishInventoryEvent(showId, "SOLD", nextStockVer, [body.toPlaceId]);
  return c.json(updated, 200);
});
