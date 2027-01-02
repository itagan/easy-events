import { Hono } from "hono";
import type { RowDataPacket } from "mysql2/promise";
import { requireAdmin } from "../auth";
import {
  getPool,
  hasExpiredLocks,
  parseJson,
  sweepExpiredLocks,
  withTx,
  type SweepExpiredLocksResult,
} from "../db";
import { ApiError } from "../errors";
import { publishInventoryEvent } from "../events";
import { remainingTickets } from "../quota";
import type { Queryable } from "../repo";

export const controlRoute = new Hono();

const HOLD_CHUNK_SIZE = 500;

/**
 * 组装场次售控接口所需的完整库存、预留原因与锁座过期时间载荷（遵循场次快照 `disabled` 标记）。
 *
 * @param db 连接池（无过期锁快路径）或事务连接（写路径）
 * @param showId 场次唯一 ID
 * @returns 售控载荷对象
 */
async function readControlPayload(db: Queryable, showId: string) {
  const [showRows] = await db.query<RowDataPacket[]>(
    `SELECT show_revision, stock_version FROM shows WHERE show_id = ?`,
    [showId],
  );
  if (!showRows.length) {
    throw new ApiError(404, "NOT_FOUND", `场次 ${showId} 不存在`);
  }
  const ticketRemaining = await remainingTickets(db as Parameters<typeof remainingTickets>[0], showId);
  const [places] = await db.query<RowDataPacket[]>(
    `SELECT place_id, capacity, disabled, held, locked, sold, hold_reason
     FROM inventory_places WHERE show_id = ?`,
    [showId],
  );
  const [activeLocks] = await db.query<RowDataPacket[]>(
    `SELECT items_json, expires_at
     FROM locks
     WHERE show_id = ? AND consumed = 0 AND expires_at > UTC_TIMESTAMP(3)`,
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

/**
 * 广播过期锁释放产生的 SSE 事件。
 */
function emitSweptEvent(showId: string, swept: SweepExpiredLocksResult): void {
  if (swept.sweptCount > 0 && swept.stockVersion !== undefined) {
    publishInventoryEvent(showId, "RELEASED", swept.stockVersion, swept.placeIds);
  }
}

controlRoute.get("/shows/:showId/control", async (c) => {
  requireAdmin(c);
  const showId = c.req.param("showId");
  const pool = getPool();

  if (await hasExpiredLocks(pool, showId)) {
    const swept = await withTx(async (conn) => {
      const [showRows] = await conn.query<RowDataPacket[]>(
        "SELECT show_id FROM shows WHERE show_id = ? FOR UPDATE",
        [showId],
      );
      if (!showRows.length) {
        throw new ApiError(404, "NOT_FOUND", `场次 ${showId} 不存在`);
      }
      return sweepExpiredLocks(conn, showId);
    });
    emitSweptEvent(showId, swept);
  }

  const data = await readControlPayload(pool, showId);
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
  if (
    !Array.isArray(body?.placeIds) ||
    !body.placeIds.length ||
    (body.action !== "HOLD" && body.action !== "RELEASE")
  ) {
    throw new ApiError(422, "VALIDATION_FAILED", "请选择要操作的座位及有效动作");
  }

  const sorted = [...new Set(body.placeIds)].sort();
  const outcome = await withTx(async (conn) => {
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

    const swept = await sweepExpiredLocks(conn, showId);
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
      } else if (held <= 0) {
        throw new ApiError(409, "SEAT_UNAVAILABLE", "所选座位当前非保留状态", {
          placeIds: [String(r.place_id)],
        });
      }
    }

    const reason = (body.reason || "").slice(0, 255);
    for (let i = 0; i < sorted.length; i += HOLD_CHUNK_SIZE) {
      const batch = sorted.slice(i, i + HOLD_CHUNK_SIZE);
      if (body.action === "HOLD") {
        await conn.query(
          `UPDATE inventory_places
           SET held = held + 1, hold_reason = ?
           WHERE show_id = ? AND place_id IN (?)`,
          [reason, showId, batch],
        );
      } else {
        await conn.query(
          `UPDATE inventory_places
           SET held = GREATEST(0, held - 1), hold_reason = NULL
           WHERE show_id = ? AND place_id IN (?)`,
          [showId, batch],
        );
      }
    }

    await conn.query(
      `UPDATE shows SET stock_version = stock_version + 1 WHERE show_id = ?`,
      [showId],
    );
    const payload = await readControlPayload(conn, showId);
    return { payload, swept };
  });

  emitSweptEvent(showId, outcome.swept);
  publishInventoryEvent(
    showId,
    body.action === "HOLD" ? "LOCKED" : "RELEASED",
    outcome.payload.inventory.stockVersion,
    sorted,
  );
  return c.json(outcome.payload);
});
