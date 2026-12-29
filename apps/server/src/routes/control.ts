import { remainingTickets } from "../quota";
import { Hono } from "hono";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { requireAdmin } from "../auth";
import { parseJson, sweepExpiredLocks, withTx } from "../db";
import { ApiError } from "../errors";

export const controlRoute = new Hono();

/**
 * 组装场次售控接口所需的完整库存、预留原因与锁座过期时间载荷（遵循场次快照 disabled 标记）。
 */
async function buildControlPayload(conn: PoolConnection, showId: string) {
  await conn.query("SELECT show_id FROM shows WHERE show_id = ? FOR UPDATE", [showId]);
  await sweepExpiredLocks(conn, showId);
  const [showRows] = await conn.query<RowDataPacket[]>(
    `SELECT show_revision, stock_version FROM shows WHERE show_id = ?`,
    [showId],
  );
  if (!showRows.length) {
    throw new ApiError(404, "NOT_FOUND", `场次 ${showId} 不存在`);
  }
  const ticketRemaining = await remainingTickets(conn, showId);
  const [places] = await conn.query<RowDataPacket[]>(
    `SELECT place_id, capacity, disabled, held, locked, sold, hold_reason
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
      revision: Number(showRows[0].show_revision),
      stockVersion: Number(showRows[0].stock_version),
      serverTime: nowIso,
      ticketRemaining,
      places: places.map((p) => {
        const disabled = Boolean(p.disabled);
        const cap = Number(p.capacity);
        const held = Number(p.held);
        const locked = Number(p.locked);
        const sold = Number(p.sold);
        return {
          placeId: String(p.place_id),
          held,
          locked,
          sold,
          remaining: disabled ? 0 : Math.max(0, cap - held - locked - sold),
        };
      }),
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
    revision?: number;
    placeIds: string[];
    action: "HOLD" | "RELEASE";
    reason?: string;
  };
  if (!Array.isArray(body?.placeIds) || !body.placeIds.length) {
    throw new ApiError(422, "VALIDATION_FAILED", "请选择要操作的座位");
  }

  const sorted = [...new Set(body.placeIds)].sort();
  const data = await withTx(async (conn) => {
    const [showRows] = await conn.query<RowDataPacket[]>(
      `SELECT show_revision FROM shows WHERE show_id = ? FOR UPDATE`,
      [showId],
    );
    if (!showRows.length) {
      throw new ApiError(404, "NOT_FOUND", `场次 ${showId} 不存在`);
    }
    const currentRev = Number(showRows[0].show_revision);
    if (body.revision !== undefined && Number(body.revision) !== currentRev) {
      throw new ApiError(409, "REVISION_CONFLICT", "场次配置已更新，请刷新后操作", {
        currentRevision: currentRev,
      });
    }

    await sweepExpiredLocks(conn, showId);
    const placeholders = sorted.map(() => "?").join(",");
    const [rows] = await conn.query<RowDataPacket[]>(
      `SELECT place_id, capacity, disabled, held, locked, sold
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
      const disabled = Boolean(r.disabled);
      const held = Number(r.held);
      const locked = Number(r.locked);
      const sold = Number(r.sold);
      const cap = Number(r.capacity);
      if (body.action === "HOLD") {
        if (disabled) {
          throw new ApiError(409, "SEAT_UNAVAILABLE", "物理禁用座位不可添加运营预留", {
            placeIds: [String(r.place_id)],
          });
        }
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
