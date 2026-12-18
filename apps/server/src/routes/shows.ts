import { Hono } from "hono";
import type { RowDataPacket } from "mysql2/promise";
import type { Plan } from "@ep/venue-sdk";
import { requireAuth } from "../auth";
import { getPool, parseJson, sweepExpiredLocks, withTx } from "../db";
import { ApiError } from "../errors";
import { getChangedPlaceIdsSince } from "../events";
import type { WireShow } from "./plans";

export const showsRoute = new Hono();

showsRoute.get("/plans/:planId/shows", async (c) => {
  requireAuth(c);
  const planId = c.req.param("planId");
  const [rows] = await getPool().query<RowDataPacket[]>(
    `SELECT show_id, plan_id, name, time_zone, starts_at, revision
     FROM shows
     WHERE plan_id = ?
     ORDER BY starts_at IS NULL, starts_at ASC`,
    [planId],
  );
  return c.json({
    items: rows.map((r) => ({
      id: String(r.show_id),
      planId: String(r.plan_id),
      name: String(r.name),
      timeZone: String(r.time_zone),
      startsAt: r.starts_at ? new Date(r.starts_at).toISOString() : undefined,
      revision: Number(r.revision),
    })),
    nextCursor: null,
  });
});

showsRoute.get("/shows/:showId/catalog", async (c) => {
  requireAuth(c);
  const showId = c.req.param("showId");
  const [rows] = await getPool().query<RowDataPacket[]>(
    `SELECT revision, map_json, show_json FROM shows WHERE show_id = ?`,
    [showId],
  );
  if (!rows.length) {
    throw new ApiError(404, "NOT_FOUND", `场次 ${showId} 不存在`);
  }
  const map = parseJson<Plan>(rows[0].map_json);
  const show = parseJson<WireShow>(rows[0].show_json);
  return c.json({
    revision: Number(rows[0].revision),
    map,
    show,
  });
});

showsRoute.get("/shows/:showId/inventory", async (c) => {
  requireAuth(c);
  const showId = c.req.param("showId");
  const sinceRaw = c.req.query("sinceVersion");
  const sinceVersion =
    sinceRaw !== undefined && Number.isInteger(Number(sinceRaw)) && Number(sinceRaw) >= 0
      ? Number(sinceRaw)
      : null;

  const payload = await withTx(async (conn) => {
    const [showRows] = await conn.query<RowDataPacket[]>(
      `SELECT revision, stock_version FROM shows WHERE show_id = ? FOR UPDATE`,
      [showId],
    );
    if (!showRows.length) {
      throw new ApiError(404, "NOT_FOUND", `场次 ${showId} 不存在`);
    }
    await sweepExpiredLocks(conn, showId);
    const [verRows] = await conn.query<RowDataPacket[]>(
      `SELECT revision, stock_version, show_json FROM shows WHERE show_id = ?`,
      [showId],
    );
    const currentVersion = Number(verRows[0].stock_version);
    const show = parseJson<WireShow>(verRows[0].show_json);
    const ticketRemaining: Record<string, number> = {};
    for (const t of show.tickets || []) {
      if (t.quota !== null && t.quota !== undefined) {
        ticketRemaining[t.id] = t.quota;
      }
    }

    const changedIds =
      sinceVersion !== null
        ? getChangedPlaceIdsSince(showId, sinceVersion, currentVersion)
        : null;
    const incremental = changedIds !== null;

    let places: RowDataPacket[] = [];
    if (!incremental) {
      const [allRows] = await conn.query<RowDataPacket[]>(
        `SELECT place_id, kind, capacity, held, locked, sold
         FROM inventory_places
         WHERE show_id = ?`,
        [showId],
      );
      places = allRows;
    } else if (changedIds.length > 0) {
      const [deltaRows] = await conn.query<RowDataPacket[]>(
        `SELECT place_id, kind, capacity, held, locked, sold
         FROM inventory_places
         WHERE show_id = ? AND place_id IN (?)`,
        [showId, changedIds],
      );
      places = deltaRows;
    }

    return {
      revision: Number(verRows[0].revision),
      stockVersion: currentVersion,
      incremental,
      serverTime: new Date().toISOString(),
      ticketRemaining,
      places: places.map((p) => {
        const cap = Number(p.capacity);
        const held = Number(p.held);
        const locked = Number(p.locked);
        const sold = Number(p.sold);
        return {
          placeId: String(p.place_id),
          held,
          locked,
          sold,
          remaining: Math.max(0, cap - held - locked - sold),
        };
      }),
    };
  });

  return c.json(payload);
});
