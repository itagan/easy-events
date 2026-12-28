import { remainingTickets } from "../quota";
import { Hono } from "hono";
import type { RowDataPacket } from "mysql2/promise";
import type { Plan } from "@itagan/venue-engine";
import { requireAdmin, requireAuth } from "../auth";
import { getPool, parseJson, sweepExpiredLocks, withTx } from "../db";
import { ApiError } from "../errors";
import { getChangedPlaceIdsSince } from "../events";
import { ticketUsage } from "../quota";
import { loadShowTickets, loadWireShow, type WireTicket } from "../repo";

export const showsRoute = new Hono();

/**
 * 将数据库行映射为符合 OpenAPI 契约的场次摘要对象。
 *
 * @param r MySQL 查询结果行
 * @returns 场次摘要 DTO
 */
function mapShowSummary(r: RowDataPacket) {
  return {
    id: String(r.show_id),
    planId: String(r.plan_id),
    ...(r.series_id ? { seriesId: String(r.series_id) } : {}),
    ...(r.city ? { city: String(r.city) } : {}),
    ...(r.venue_id ? { venueId: String(r.venue_id) } : {}),
    ...(r.venue_name ? { venueName: String(r.venue_name) } : {}),
    ...(r.scene_mode ? { sceneMode: String(r.scene_mode) } : {}),
    ...(r.format_tag ? { formatTag: String(r.format_tag) } : {}),
    ...(r.duration_minutes != null ? { durationMinutes: Number(r.duration_minutes) } : {}),
    ...(r.require_real_name ? { requireRealName: Boolean(r.require_real_name) } : {}),
    name: String(r.name),
    timeZone: String(r.time_zone),
    startsAt: r.starts_at ? new Date(r.starts_at).toISOString() : undefined,
    revision: Number(r.revision),
  };
}

showsRoute.get("/series/:seriesId/shows", async (c) => {
  requireAuth(c);
  const seriesId = c.req.param("seriesId");
  const city = c.req.query("city")?.trim() || undefined;
  const pool = getPool();

  const [seriesRows] = await pool.query<RowDataPacket[]>(
    `SELECT series_id, title, subtitle, cover_url FROM series WHERE series_id = ?`,
    [seriesId],
  );

  const [allRows] = await pool.query<RowDataPacket[]>(
    `SELECT show_id, plan_id, series_id, city, venue_id, venue_name,
            scene_mode, format_tag, duration_minutes, require_real_name,
            name, time_zone, starts_at, revision
     FROM shows
     WHERE series_id = ?
     ORDER BY starts_at IS NULL, starts_at ASC, show_id ASC`,
    [seriesId],
  );

  if (!seriesRows.length && !allRows.length) {
    throw new ApiError(404, "NOT_FOUND", `巡演 ${seriesId} 不存在`);
  }

  const citySet = new Set<string>();
  for (const r of allRows) {
    if (r.city) citySet.add(String(r.city));
  }
  const filteredRows = city ? allRows.filter((r) => String(r.city ?? "") === city) : allRows;
  const meta = seriesRows[0];

  return c.json({
    series: {
      id: meta ? String(meta.series_id) : seriesId,
      title: meta ? String(meta.title) : seriesId,
      ...(meta?.subtitle ? { subtitle: String(meta.subtitle) } : {}),
      ...(meta?.cover_url ? { coverUrl: String(meta.cover_url) } : {}),
      cities: [...citySet],
    },
    items: filteredRows.map(mapShowSummary),
  });
});

showsRoute.get("/plans/:planId/shows", async (c) => {
  requireAuth(c);
  const planId = c.req.param("planId");
  const [rows] = await getPool().query<RowDataPacket[]>(
    `SELECT show_id, plan_id, series_id, city, venue_id, venue_name,
            scene_mode, format_tag, duration_minutes, require_real_name,
            name, time_zone, starts_at, revision
     FROM shows
     WHERE plan_id = ?
     ORDER BY starts_at IS NULL, starts_at ASC`,
    [planId],
  );
  return c.json({
    items: rows.map(mapShowSummary),
    nextCursor: null,
  });
});

showsRoute.get("/shows/:showId/catalog", async (c) => {
  requireAuth(c);
  const showId = c.req.param("showId");
  const pool = getPool();
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT revision, layout_json FROM shows WHERE show_id = ?`,
    [showId],
  );
  if (!rows.length) {
    throw new ApiError(404, "NOT_FOUND", `场次 ${showId} 不存在`);
  }
  const show = await loadWireShow(pool, showId);
  if (!show) {
    throw new ApiError(404, "NOT_FOUND", `场次 ${showId} 不存在`);
  }
  const map = parseJson<Plan>(rows[0].layout_json);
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
      `SELECT revision, stock_version FROM shows WHERE show_id = ?`,
      [showId],
    );
    const currentVersion = Number(verRows[0].stock_version);
    const ticketRemaining = await remainingTickets(conn, showId);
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

/**
 * 细粒度更新场次座位/站区的价位区归属（仅写入 show_place_bands，不重写几何布局）。
 */
showsRoute.put("/shows/:showId/place-bands", async (c) => {
  requireAdmin(c);
  const showId = c.req.param("showId");
  const body = (await c.req.json()) as {
    revision?: number;
    assignments: { placeId: string; bandId: string }[];
  };
  if (!Array.isArray(body?.assignments) || !body.assignments.length) {
    throw new ApiError(422, "VALIDATION_FAILED", "请提供至少一条价位区调整记录");
  }

  const nextRevision = await withTx(async (conn) => {
    const [showRows] = await conn.query<RowDataPacket[]>(
      `SELECT revision FROM shows WHERE show_id = ? FOR UPDATE`,
      [showId],
    );
    if (!showRows.length) {
      throw new ApiError(404, "NOT_FOUND", `场次 ${showId} 不存在`);
    }
    const currentRev = Number(showRows[0].revision);
    if (body.revision !== undefined && Number(body.revision) !== currentRev) {
      throw new ApiError(409, "REVISION_CONFLICT", "场次配置已被更新，请刷新后重试", {
        currentRevision: currentRev,
      });
    }
    await sweepExpiredLocks(conn, showId);

    const placeIds = [...new Set(body.assignments.map((a) => String(a.placeId)))];
    const bandIds = [...new Set(body.assignments.map((a) => String(a.bandId)))];
    const [existingPlaces] = await conn.query<RowDataPacket[]>(
      `SELECT place_id FROM show_places WHERE show_id = ? AND place_id IN (?)`,
      [showId, placeIds],
    );
    if (existingPlaces.length !== placeIds.length) {
      throw new ApiError(422, "VALIDATION_FAILED", "包含不存在的座位或站区 ID");
    }
    const [existingBands] = await conn.query<RowDataPacket[]>(
      `SELECT band_id FROM show_price_bands WHERE show_id = ? AND band_id IN (?)`,
      [showId, bandIds],
    );
    if (existingBands.length !== bandIds.length) {
      throw new ApiError(422, "VALIDATION_FAILED", "包含不存在的价位区 ID");
    }

    const [busyRows] = await conn.query<RowDataPacket[]>(
      `SELECT place_id FROM inventory_places
       WHERE show_id = ? AND place_id IN (?) AND (sold > 0 OR held > 0 OR locked > 0)`,
      [showId, placeIds],
    );
    if (busyRows.length) {
      throw new ApiError(409, "REVISION_CONFLICT", "已售、预留或锁座中的位置不能变更价位区", {
        placeIds: busyRows.map((r) => String(r.place_id)),
      });
    }

    const tuples = body.assignments.map((a) => [showId, String(a.placeId), String(a.bandId)]);
    await conn.query(
      `INSERT INTO show_place_bands (show_id, place_id, band_id)
       VALUES ?
       ON DUPLICATE KEY UPDATE band_id = VALUES(band_id)`,
      [tuples],
    );

    const updatedRev = currentRev + 1;
    await conn.query(
      `UPDATE shows SET revision = ?, stock_version = stock_version + 1 WHERE show_id = ?`,
      [updatedRev, showId],
    );
    return updatedRev;
  });

  return c.json({ showId, revision: nextRevision, updated: body.assignments.length });
});

/**
 * 细粒度更新场次票种与价位区定价关联（仅写入 show_tickets 与 show_band_ticket_links）。
 */
showsRoute.put("/shows/:showId/pricing", async (c) => {
  requireAdmin(c);
  const showId = c.req.param("showId");
  const body = (await c.req.json()) as {
    revision?: number;
    tickets: WireTicket[];
    linksCents: Record<string, Record<string, number | null>>;
  };
  if (
    !Array.isArray(body?.tickets) ||
    body.tickets.some(
      (t) =>
        !t?.id ||
        !Number.isSafeInteger(t.priceCents) ||
        t.priceCents < 0 ||
        (t.quota != null && (!Number.isSafeInteger(t.quota) || t.quota <= 0)) ||
        (t.perOrder != null && (!Number.isSafeInteger(t.perOrder) || t.perOrder <= 0)),
    ) ||
    new Set(body.tickets.map((t) => t.id)).size !== body.tickets.length
  ) {
    throw new ApiError(422, "VALIDATION_FAILED", "票种列表、价格、配额或限购无效");
  }

  const nextRevision = await withTx(async (conn) => {
    const [showRows] = await conn.query<RowDataPacket[]>(
      `SELECT revision FROM shows WHERE show_id = ? FOR UPDATE`,
      [showId],
    );
    if (!showRows.length) {
      throw new ApiError(404, "NOT_FOUND", `场次 ${showId} 不存在`);
    }
    const currentRev = Number(showRows[0].revision);
    if (body.revision !== undefined && Number(body.revision) !== currentRev) {
      throw new ApiError(409, "REVISION_CONFLICT", "场次配置已被更新，请刷新后重试", {
        currentRevision: currentRev,
      });
    }
    await sweepExpiredLocks(conn, showId);

    const usage = await ticketUsage(conn, showId);
    for (const [ticketId, usedQty] of usage) {
      const next = body.tickets.find((t) => t.id === ticketId);
      if (!next || (next.quota != null && next.quota < usedQty)) {
        throw new ApiError(409, "REVISION_CONFLICT", `请保留已售票种及已使用的配额 ${ticketId}`);
      }
    }

    const linkBandIds = Object.keys(body.linksCents ?? {});
    if (linkBandIds.length) {
      const [existingBands] = await conn.query<RowDataPacket[]>(
        `SELECT band_id FROM show_price_bands WHERE show_id = ? AND band_id IN (?)`,
        [showId, linkBandIds],
      );
      if (existingBands.length !== linkBandIds.length) {
        throw new ApiError(422, "VALIDATION_FAILED", "linksCents 包含不存在的价位区 ID");
      }
    }

    await conn.query(`DELETE FROM show_band_ticket_links WHERE show_id = ?`, [showId]);
    await conn.query(`DELETE FROM show_tickets WHERE show_id = ?`, [showId]);

    const ticketRows = body.tickets.map((t, idx) => [
      showId,
      t.id,
      t.name || t.id,
      t.description ?? null,
      t.priceCents,
      t.perOrder ?? null,
      t.quota ?? null,
      idx,
    ]);
    if (ticketRows.length) {
      await conn.query(
        `INSERT INTO show_tickets (
          show_id, ticket_id, name, description, price_cents, per_order, quota, sort_order
        ) VALUES ?`,
        [ticketRows],
      );
    }

    const validTicketIds = new Set(body.tickets.map((t) => t.id));
    const linkRows: [string, string, string, number | null][] = [];
    for (const [bandId, ticketMap] of Object.entries(body.linksCents ?? {})) {
      for (const [ticketId, priceCents] of Object.entries(ticketMap ?? {})) {
        if (!validTicketIds.has(ticketId)) continue;
        linkRows.push([showId, bandId, ticketId, priceCents === null ? null : Number(priceCents)]);
      }
    }
    if (linkRows.length) {
      await conn.query(
        `INSERT INTO show_band_ticket_links (show_id, band_id, ticket_id, price_cents) VALUES ?`,
        [linkRows],
      );
    }

    const updatedRev = currentRev + 1;
    await conn.query(
      `UPDATE shows SET revision = ?, stock_version = stock_version + 1 WHERE show_id = ?`,
      [updatedRev, showId],
    );
    return updatedRev;
  });

  const tickets = await loadShowTickets(getPool(), showId);
  return c.json({ showId, revision: nextRevision, tickets });
});
