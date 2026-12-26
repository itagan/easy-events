import { remainingTickets } from "../quota";
import { Hono } from "hono";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { requireAdmin } from "../auth";
import { parseJson, sweepExpiredLocks, withTx } from "../db";
import { ApiError } from "../errors";

export const controlRoute = new Hono();

/**
 * 组装场次售控接口所需的完整库存、预留原因与锁座过期时间载荷。
 *
 * @param conn 数据库连接
 * @param showId 场次唯一 ID
 * @returns 售控快照响应对象
 */
async function buildControlPayload(conn: PoolConnection, showId: string) {
  await conn.query("SELECT show_id FROM shows WHERE show_id = ? FOR UPDATE", [showId]);
  await sweepExpiredLocks(conn, showId);
  const [showRows] = await conn.query<RowDataPacket[]>(
    `SELECT revision, stock_version FROM shows WHERE show_id = ?`,
    [showId],
  );
  if (!showRows.length) {
    throw new ApiError(404, "NOT_FOUND", `场次 ${showId} 不存在`);
  }
  const ticketRemaining = await remainingTickets(conn, showId);
  const [places] = await conn.query<RowDataPacket[]>(
    `SELECT place_id, capacity, held, locked, sold, hold_reason
     FROM inventory_places WHERE show_id = ?`,
    [showId],
  );
  const [activeLocks] = await conn.query<RowDataPacket[]>(
    `SELECT items_json, expires_at FROM locks WHERE show_id = ? AND consumed = 0`,
    [showId],
  );
  const expiresAtBySeat: Record<string, string> = {};
  for (const l of activeLocks) {
    const exp = new Date(l.expires_at).toISOString();
    const items = parseJson<{ placeId: string }[]>(l.items_json);
    for (const it of items) {
      expiresAtBySeat[it.placeId] = exp;
    }
  }
  const nowIso = new Date().toISOString();
  return {
    inventory: {
      revision: Number(showRows[0].revision),
      stockVersion: Number(showRows[0].stock_version),
      serverTime: nowIso,
      ticketRemaining,
      places: places.map((p) => ({
        placeId: String(p.place_id),
        held: Number(p.held),
        locked: Number(p.locked),
        sold: Number(p.sold),
        remaining: Math.max(
          0,
          Number(p.capacity) - Number(p.held) - Number(p.locked) - Number(p.sold),
        ),
      })),
    },
    holds: places
      .filter((p) => Number(p.held) > 0)
      .map((p) => ({
        placeId: String(p.place_id),
        reason: p.hold_reason ? String(p.hold_reason) : "",
        at: nowIso,
      })),
    expiresAtBySeat,
  };
}

controlRoute.get("/shows/:showId/control", async (c) => {
  requireAdmin(c);
  const showId = c.req.param("showId");
  const data = await withTx((conn) => buildControlPayload(conn, showId));
  return c.json(data);
});

controlRoute.post("/shows/:showId/holds", async (c) => {
  requireAdmin(c);
  const showId = c.req.param("showId");
  const body = (await c.req.json()) as {
    placeIds: string[];
    action: "HOLD" | "RELEASE";
    reason?: string;
  };
  if (!Array.isArray(body?.placeIds) || !body.placeIds.length) {
    throw new ApiError(422, "VALIDATION_FAILED", "请选择要操作的座位");
  }

  const sorted = [...new Set(body.placeIds)].sort();
  const data = await withTx(async (conn) => {
    await conn.query("SELECT show_id FROM shows WHERE show_id = ? FOR UPDATE", [showId]);
    await sweepExpiredLocks(conn, showId);
    const placeholders = sorted.map(() => "?").join(",");
    const [rows] = await conn.query<RowDataPacket[]>(
      `SELECT place_id, capacity, held, locked, sold
       FROM inventory_places
       WHERE show_id = ? AND place_id IN (${placeholders})
       ORDER BY place_id ASC
       FOR UPDATE`,
      [showId, ...sorted],
    );
    if (rows.length !== sorted.length) {
      throw new ApiError(409, "SEAT_UNAVAILABLE", "包含不存在的位置 ID");
    }

    for (const r of rows) {
      const held = Number(r.held);
      const locked = Number(r.locked);
      const sold = Number(r.sold);
      const cap = Number(r.capacity);
      if (body.action === "HOLD") {
        if (held + locked + sold >= cap) {
          throw new ApiError(409, "SEAT_UNAVAILABLE", "所选座位已占用或售出", {
            placeIds: [String(r.place_id)],
          });
        }
        await conn.query(
          `UPDATE inventory_places SET held = held + 1, hold_reason = ? WHERE show_id = ? AND place_id = ?`,
          [body.reason || "", showId, r.place_id],
        );
      } else {
        if (held <= 0) {
          throw new ApiError(409, "SEAT_UNAVAILABLE", "所选座位当前非保留状态", {
            placeIds: [String(r.place_id)],
          });
        }
        await conn.query(
          `UPDATE inventory_places SET held = GREATEST(0, held - 1), hold_reason = NULL WHERE show_id = ? AND place_id = ?`,
          [showId, r.place_id],
        );
      }
    }
    await conn.query(
      `UPDATE shows SET stock_version = stock_version + 1 WHERE show_id = ?`,
      [showId],
    );
    return buildControlPayload(conn, showId);
  });

  return c.json(data);
});
