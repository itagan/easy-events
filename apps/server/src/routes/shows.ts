import { groupIssue } from "@ep/scenarios/performance";
import { Hono } from "hono";
import type { RowDataPacket } from "mysql2/promise";
import { diffVenueDocuments, type Plan } from "@itagan/venue-engine";
import { requireAdmin, requireAuth } from "../auth";
import { getPool, hasExpiredLocks, parseJson, sweepExpiredLocks, withTx } from "../db";
import { ApiError } from "../errors";
import { getChangedPlaceIdsSince, publishInventoryEvent } from "../events";
import { remainingTickets, ticketUsage } from "../quota";
import {
  checkedVenueDocument,
  loadShowDetail,
  loadShowPlaces,
  loadShowPricing,
  loadShowTickets,
  loadWireShow,
  materializeShowSnapshotInTx,
  replaceShowTicketsAndLinksInTx,
  requirePlanVersion,
  type ShowStatus,
  type WireShow,
  type WireTicket,
} from "../repo";

export const showsRoute = new Hono();

const VALID_SHOW_STATUSES = new Set<ShowStatus>(["DRAFT", "ON_SALE", "PAUSED", "CLOSED"]);

/**
 * 校验场次票种数组是否合法（ID 唯一、价格非负整数、限购与配额为正整数或 null）。
 */
function assertValidTickets(tickets: WireTicket[] | undefined): asserts tickets is WireTicket[] {
  const validLimit = (value?: number | null) =>
    value == null || (Number.isSafeInteger(value) && value > 0);
  if (
    !Array.isArray(tickets) ||
    tickets.some(
      (t) =>
        !t?.id ||
        !Number.isSafeInteger(t.priceCents) ||
        t.priceCents < 0 ||
        !validLimit(t.quota) ||
        !validLimit(t.perOrder) ||
        !validLimit(t.minPerOrder),
    ) ||
    new Set(tickets.map((t) => t.id)).size !== tickets.length
  ) {
    throw new ApiError(422, "VALIDATION_FAILED", "票种列表、价格、配额或限购参数无效");
  }
}

/**
 * 将数据库行映射为符合 OpenAPI 契约的场次摘要对象。
 */
function mapShowSummary(r: RowDataPacket) {
  return {
    id: String(r.show_id),
    planId: String(r.plan_id),
    planVersion: Number(r.plan_version),
    status: String(r.status) as ShowStatus,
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
    revision: Number(r.show_revision),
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
    `SELECT show_id, plan_id, plan_version, status, series_id, city, venue_id, venue_name,
            scene_mode, format_tag, duration_minutes, require_real_name,
            name, time_zone, starts_at, show_revision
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
    `SELECT show_id, plan_id, plan_version, status, series_id, city, venue_id, venue_name,
            scene_mode, format_tag, duration_minutes, require_real_name,
            name, time_zone, starts_at, show_revision
     FROM shows
     WHERE plan_id = ?
     ORDER BY starts_at IS NULL, starts_at ASC, show_id ASC`,
    [planId],
  );
  return c.json({
    items: rows.map(mapShowSummary),
    nextCursor: null,
  });
});

/**
 * 创建新场次并强制绑定一个已定版的不可变座位图版本 `(planId, planVersion)`。
 */
showsRoute.post("/shows", async (c) => {
  requireAdmin(c);
  const body = (await c.req.json()) as {
    planId: string;
    planVersion: number;
    status?: ShowStatus;
    holdTags?: string[];
    show: WireShow;
  };

  if (!body?.planId || !Number.isInteger(body?.planVersion) || body.planVersion < 1) {
    throw new ApiError(422, "VALIDATION_FAILED", "创建场次必须指定有效的 planId 与 planVersion");
  }
  if (!body.show?.id || !body.show.name?.trim()) {
    throw new ApiError(422, "VALIDATION_FAILED", "缺少场次 ID 或名称");
  }
  const status: ShowStatus = body.status ?? "ON_SALE";
  if (!VALID_SHOW_STATUSES.has(status)) {
    throw new ApiError(422, "VALIDATION_FAILED", "场次状态无效");
  }
  assertValidTickets(body.show.tickets);

  const detail = await withTx(async (conn) => {
    const [existing] = await conn.query<RowDataPacket[]>(
      `SELECT show_id FROM shows WHERE show_id = ? FOR UPDATE`,
      [body.show.id],
    );
    if (existing.length) {
      throw new ApiError(409, "REVISION_CONFLICT", `场次 ${body.show.id} 已存在`);
    }

    const { plan, doc } = await requirePlanVersion(conn, body.planId, body.planVersion);
    const groupErr = groupIssue(
      body.show.saleGroups,
      doc.seats.map((s) => s.id),
      body.show.limit,
    );
    if (groupErr) {
      throw new ApiError(422, "VALIDATION_FAILED", groupErr);
    }

    if (body.show.seriesId) {
      await conn.query(
        `INSERT IGNORE INTO series (series_id, title) VALUES (?, ?)`,
        [body.show.seriesId, body.show.seriesId],
      );
    }

    await materializeShowSnapshotInTx(conn, {
      showId: body.show.id,
      planId: body.planId,
      planVersion: body.planVersion,
      status,
      map: plan,
      doc,
      show: body.show,
      showRevision: 1,
      holdTags: body.holdTags,
      isCreate: true,
    });

    const created = await loadShowDetail(conn, body.show.id);
    if (!created) throw new ApiError(500, "INTERNAL_ERROR", "场次创建失败");
    return created;
  });

  return c.json(detail, 201);
});

showsRoute.get("/shows/:showId", async (c) => {
  requireAdmin(c);
  const showId = c.req.param("showId");
  const detail = await loadShowDetail(getPool(), showId);
  if (!detail) {
    throw new ApiError(404, "NOT_FOUND", `场次 ${showId} 不存在`);
  }
  return c.json(detail);
});

/**
 * 更新场次业务规则、票种及分区价格（不切换座位图版本，不影响未触及的座位快照）。
 */
showsRoute.put("/shows/:showId", async (c) => {
  requireAdmin(c);
  const showId = c.req.param("showId");
  const body = (await c.req.json()) as {
    showRevision: number;
    status?: ShowStatus;
    show: WireShow;
  };
  if (!body?.show || body.show.id !== showId) {
    throw new ApiError(422, "VALIDATION_FAILED", "路径 showId 与正文 show.id 不一致");
  }
  if (!Number.isInteger(body.showRevision) || body.showRevision < 1) {
    throw new ApiError(422, "VALIDATION_FAILED", "showRevision 无效");
  }
  if (body.status && !VALID_SHOW_STATUSES.has(body.status)) {
    throw new ApiError(422, "VALIDATION_FAILED", "场次状态无效");
  }
  assertValidTickets(body.show.tickets);

  const detail = await withTx(async (conn) => {
    const [rows] = await conn.query<RowDataPacket[]>(
      `SELECT status, show_revision, published_layout_json
       FROM shows WHERE show_id = ? FOR UPDATE`,
      [showId],
    );
    if (!rows.length) {
      throw new ApiError(404, "NOT_FOUND", `场次 ${showId} 不存在`);
    }
    const currentRev = Number(rows[0].show_revision);
    if (body.showRevision !== currentRev) {
      throw new ApiError(409, "REVISION_CONFLICT", "场次配置已被更新，请刷新后重试", {
        currentRevision: currentRev,
      });
    }

    const swept = await sweepExpiredLocks(conn, showId);

    const doc = checkedVenueDocument(parseJson<Plan>(rows[0].published_layout_json));
    const groupErr = groupIssue(
      body.show.saleGroups,
      doc.seats.map((s) => s.id),
      body.show.limit,
    );
    if (groupErr) {
      throw new ApiError(422, "VALIDATION_FAILED", groupErr);
    }

    const usage = await ticketUsage(conn, showId);
    for (const [ticketId, usedQty] of usage) {
      const next = body.show.tickets.find((t) => t.id === ticketId);
      if (!next || (next.quota != null && next.quota < usedQty)) {
        throw new ApiError(
          409,
          "REVISION_CONFLICT",
          `请保留已占用票种及不少于已用数量（${usedQty}）的配额：${ticketId}`,
        );
      }
    }

    if (body.show.seriesId) {
      await conn.query(
        `INSERT IGNORE INTO series (series_id, title) VALUES (?, ?)`,
        [body.show.seriesId, body.show.seriesId],
      );
    }

    const startsAt = body.show.startsAt ? new Date(body.show.startsAt) : null;
    const startsAtVal = startsAt && !Number.isNaN(startsAt.getTime()) ? startsAt : null;
    const nextStatus: ShowStatus = body.status ?? (String(rows[0].status) as ShowStatus);
    const nextRev = currentRev + 1;
    const nextPreventSinglesMode = body.show.preventSinglesMode ?? null;
    const nextPreventSinglesFlag = nextPreventSinglesMode
      ? nextPreventSinglesMode === "block"
        ? 1
        : 0
      : body.show.preventSingles
        ? 1
        : 0;

    await conn.query(
      `UPDATE shows
       SET status = ?,
           series_id = ?,
           city = ?,
           venue_id = ?,
           venue_name = ?,
           name = ?,
           currency = ?,
           time_zone = ?,
           starts_at = ?,
           allow_move = ?,
           scene_mode = ?,
           format_tag = ?,
           duration_minutes = ?,
           require_real_name = ?,
           order_limit = ?,
           prevent_singles = ?,
           prevent_singles_mode = ?,
           extra_name = ?,
           extra_price_cents = ?,
           office_json = ?,
           sale_groups_json = ?,
           show_revision = ?,
           stock_version = stock_version + 1
       WHERE show_id = ?`,
      [
        nextStatus,
        body.show.seriesId ?? null,
        body.show.city ?? null,
        body.show.venueId ?? null,
        body.show.venueName ?? null,
        body.show.name || showId,
        body.show.currency || "CNY",
        body.show.timeZone || "Asia/Shanghai",
        startsAtVal,
        body.show.allowMove ? 1 : 0,
        body.show.sceneMode ?? null,
        body.show.formatTag ?? null,
        body.show.durationMinutes ?? null,
        body.show.requireRealName ? 1 : 0,
        body.show.limit ?? null,
        nextPreventSinglesFlag,
        nextPreventSinglesMode,
        body.show.extra?.name ?? null,
        body.show.extra?.priceCents ?? null,
        body.show.office ? JSON.stringify(body.show.office) : null,
        body.show.saleGroups?.length ? JSON.stringify(body.show.saleGroups) : null,
        nextRev,
        showId,
      ],
    );

    await replaceShowTicketsAndLinksInTx(
      conn,
      showId,
      body.show.tickets,
      body.show.linksCents,
    );

    const [verRows] = await conn.query<RowDataPacket[]>(
      `SELECT stock_version FROM shows WHERE show_id = ?`,
      [showId],
    );
    const updated = await loadShowDetail(conn, showId);
    if (!updated) throw new ApiError(500, "INTERNAL_ERROR", "场次加载失败");
    return {
      updated,
      swept,
      stockVersion: Number(verRows[0]?.stock_version ?? 0),
    };
  });

  if (detail.swept.sweptCount > 0 && detail.swept.stockVersion !== undefined) {
    publishInventoryEvent(showId, "RELEASED", detail.swept.stockVersion, detail.swept.placeIds);
  }
  publishInventoryEvent(showId, "RESET", detail.stockVersion, []);
  return c.json(detail.updated);
});

/**
 * 将指定不可变座位图版本应用（或 dryRun 预检）到场次：
 * 仅对发生实质变更（删除、新增禁用、排座号/属性/价位区变化、站区缩容低于占用数）的席位核对 sold/held/locked。
 */
showsRoute.post("/shows/:showId/apply-version", async (c) => {
  requireAdmin(c);
  const showId = c.req.param("showId");
  const body = (await c.req.json()) as {
    planVersion: number;
    expectedShowRevision: number;
    dryRun?: boolean;
    bandSyncMode?: "keep_overrides" | "from_version";
    holdTags?: string[];
  };

  if (
    !Number.isInteger(body?.planVersion) ||
    body.planVersion < 1 ||
    !Number.isInteger(body?.expectedShowRevision) ||
    body.expectedShowRevision < 1
  ) {
    throw new ApiError(
      422,
      "VALIDATION_FAILED",
      "请提供有效的目标图纸版本 planVersion 与 expectedShowRevision",
    );
  }

  const result = await withTx(async (conn) => {
    const [showRows] = await conn.query<RowDataPacket[]>(
      `SELECT plan_id, plan_version, status, show_revision, published_layout_json
       FROM shows WHERE show_id = ? FOR UPDATE`,
      [showId],
    );
    if (!showRows.length) {
      throw new ApiError(404, "NOT_FOUND", `场次 ${showId} 不存在`);
    }
    const planId = String(showRows[0].plan_id);
    const status = String(showRows[0].status) as ShowStatus;
    const currentRev = Number(showRows[0].show_revision);
    if (body.expectedShowRevision !== currentRev) {
      throw new ApiError(409, "REVISION_CONFLICT", "场次已被其他操作更新，请刷新后重试", {
        currentRevision: currentRev,
      });
    }

    const swept = await sweepExpiredLocks(conn, showId);

    const { plan: nextPlan, doc: nextDoc } = await requirePlanVersion(
      conn,
      planId,
      body.planVersion,
    );
    const prevPlan = parseJson<Plan>(showRows[0].published_layout_json);
    const prevDoc = checkedVenueDocument(prevPlan);
    const currentShow = await loadWireShow(conn, showId);
    if (!currentShow) {
      throw new ApiError(404, "NOT_FOUND", `场次 ${showId} 不存在`);
    }

    const groupErr = groupIssue(
      currentShow.saleGroups,
      nextDoc.seats.map((s) => s.id),
      currentShow.limit,
    );
    if (groupErr) {
      throw new ApiError(
        422,
        "VALIDATION_FAILED",
        `新版座位图与当前场次打包售卖组不兼容：${groupErr}`,
      );
    }

    const prevPlaces = await loadShowPlaces(conn, showId);
    const prevPricing = await loadShowPricing(conn, showId);
    const prevDefaultBands = new Map<string, string>();
    for (const s of prevDoc.seats) {
      if (s.styleId) prevDefaultBands.set(s.id, s.styleId);
    }
    for (const e of prevDoc.entities) {
      if (e.kind === "standing" && e.styleId) prevDefaultBands.set(e.id, e.styleId);
    }

    const nextBandIds = new Set<string>([
      ...(nextPlan.bands ?? []).map((b) => b.id),
      ...Object.keys(currentShow.linksCents ?? {}),
    ]);
    const preserveBandOverrides = new Map<string, string>();
    if ((body.bandSyncMode ?? "keep_overrides") === "keep_overrides") {
      for (const [placeId, assignedBand] of prevPricing.placeBandMap.entries()) {
        const prevDefault = prevDefaultBands.get(placeId);
        if (assignedBand !== prevDefault && nextBandIds.has(assignedBand)) {
          preserveBandOverrides.set(placeId, assignedBand);
        }
      }
    }

    const prevById = new Map(prevPlaces.map((p) => [p.placeId, p]));
    const nextSeatById = new Map(nextDoc.seats.map((s) => [s.id, s]));
    const nextStandingById = new Map(
      nextDoc.entities.filter((e) => e.kind === "standing").map((e) => [e.id, e]),
    );

    let added = 0;
    let removed = 0;
    let disabledChanged = 0;
    let relabelled = 0;
    let bandChanged = 0;

    for (const id of nextSeatById.keys()) {
      if (!prevById.has(id)) added++;
    }
    for (const id of nextStandingById.keys()) {
      if (!prevById.has(id)) added++;
    }

    // 计算对已占用席位具有破坏性的变更集
    const affectedSeatOrMetaIds = new Set<string>();
    for (const prev of prevPlaces) {
      const id = prev.placeId;
      const prevBand = prevPricing.placeBandMap.get(id) ?? null;

      if (prev.kind === "seat") {
        const next = nextSeatById.get(id);
        if (!next) {
          removed++;
          affectedSeatOrMetaIds.add(id);
          continue;
        }
        const nextDisabled = Boolean(next.disabled);
        if (prev.disabled !== nextDisabled) {
          if (nextDisabled) disabledChanged++;
          if (nextDisabled) affectedSeatOrMetaIds.add(id);
        }
        const labelDiff =
          prev.floorId !== next.floorId ||
          (prev.rowLabel ?? "") !== (next.rowLabel ?? "") ||
          (prev.seatLabel ?? "") !== (next.seatLabel ?? "");
        if (labelDiff) {
          relabelled++;
          affectedSeatOrMetaIds.add(id);
        }
        const normalizeTags = (list: readonly string[]) =>
          [...new Set(list)].sort().join("\0");
        const nextTags = [...(next.tags ?? [])];
        const attrDiff =
          prev.accessible !== Boolean(next.accessible) ||
          prev.companion !== Boolean(next.companion) ||
          normalizeTags(prev.tags) !== normalizeTags(nextTags);
        if (attrDiff) {
          affectedSeatOrMetaIds.add(id);
        }
        const nextBand = preserveBandOverrides.get(id) ?? next.styleId ?? null;
        if (prevBand !== nextBand) {
          bandChanged++;
          affectedSeatOrMetaIds.add(id);
        }
      } else {
        const next = nextStandingById.get(id);
        if (!next) {
          removed++;
          affectedSeatOrMetaIds.add(id);
          continue;
        }
        if (prev.floorId !== next.floorId || (prev.name ?? "") !== (next.name ?? "")) {
          relabelled++;
          affectedSeatOrMetaIds.add(id);
        }
        const nextBand = preserveBandOverrides.get(id) ?? next.styleId ?? null;
        if (prevBand !== nextBand) {
          bandChanged++;
          affectedSeatOrMetaIds.add(id);
        }
      }
    }

    const [occupiedRows] = await conn.query<RowDataPacket[]>(
      `SELECT place_id, kind, held, locked, sold
       FROM inventory_places
       WHERE show_id = ? AND (sold > 0 OR held > 0 OR locked > 0)
       FOR UPDATE`,
      [showId],
    );

    // 用 SDK diffVenueDocuments 双重兜底已售席位的核心契约冲突
    const soldSeatIds = occupiedRows
      .filter((r) => r.kind === "seat" && Number(r.sold) > 0)
      .map((r) => String(r.place_id));
    const soldStandingIds = occupiedRows
      .filter((r) => r.kind === "standing" && Number(r.sold) > 0)
      .map((r) => String(r.place_id));
    const minStandingCap = new Map<string, number>();
    for (const r of occupiedRows) {
      if (r.kind === "standing") {
        minStandingCap.set(
          String(r.place_id),
          Number(r.sold) + Number(r.held) + Number(r.locked),
        );
      }
    }
    if (soldSeatIds.length || soldStandingIds.length || minStandingCap.size) {
      const sdkDiff = diffVenueDocuments(prevDoc, nextDoc, {
        protectedSeatIds: soldSeatIds,
        protectedEntityIds: soldStandingIds,
        minEntityCapacity: minStandingCap,
        ignoreMoved: true,
      });
      for (const cItem of sdkDiff.conflicts) {
        if (!nextStandingById.has(cItem.id)) {
          affectedSeatOrMetaIds.add(cItem.id);
        }
      }
    }

    const [activeLocks] = await conn.query<RowDataPacket[]>(
      `SELECT items_json, expires_at FROM locks WHERE show_id = ? AND consumed = 0`,
      [showId],
    );
    const nowMs = Date.now();
    const lockExpiresSec = new Map<string, number>();
    for (const l of activeLocks) {
      const sec = Math.max(0, Math.ceil((new Date(l.expires_at).getTime() - nowMs) / 1000));
      const items = parseJson<{ placeId: string }[]>(l.items_json);
      for (const it of items) {
        lockExpiresSec.set(it.placeId, Math.max(lockExpiresSec.get(it.placeId) ?? 0, sec));
      }
    }

    const conflicts: {
      placeId: string;
      reason:
        | "SOLD"
        | "HELD"
        | "LOCKED"
        | "STANDING_CAPACITY_BELOW_USED"
        | "TICKET_QUOTA_BELOW_USED";
      expiresInSec?: number;
    }[] = [];

    for (const r of occupiedRows) {
      const id = String(r.place_id);
      const sold = Number(r.sold);
      const locked = Number(r.locked);
      const held = Number(r.held);

      if (r.kind === "standing" && nextStandingById.has(id) && !affectedSeatOrMetaIds.has(id)) {
        const nextCap = nextStandingById.get(id)!.capacity ?? 100;
        if (nextCap < sold + held + locked) {
          conflicts.push({ placeId: id, reason: "STANDING_CAPACITY_BELOW_USED" });
        }
        continue;
      }

      if (!affectedSeatOrMetaIds.has(id)) {
        // 该已占用席位在新版本中未发生删除、禁用、改号、改属性或改价位区 -> 平滑放行！
        continue;
      }

      if (sold > 0) {
        conflicts.push({ placeId: id, reason: "SOLD" });
      } else if (locked > 0) {
        conflicts.push({
          placeId: id,
          reason: "LOCKED",
          expiresInSec: lockExpiresSec.get(id) ?? 0,
        });
      } else if (held > 0) {
        conflicts.push({ placeId: id, reason: "HELD" });
      }
    }

    const summary = {
      added,
      removed,
      disabled: disabledChanged,
      relabelled,
      bandChanged,
    };

    if (body.dryRun) {
      return {
        response: {
          canApply: conflicts.length === 0,
          applied: false,
          showId,
          planId,
          planVersion: body.planVersion,
          showRevision: currentRev,
          summary,
          conflicts,
        },
        swept,
        stockVersion: undefined as number | undefined,
      };
    }

    if (conflicts.length > 0) {
      throw new ApiError(
        409,
        "PUBLISH_CONFLICT",
        "新版座位图影响已售、预留或锁座中的位置，设计草稿与图纸版本已保留",
        {
          placeIds: [...new Set(conflicts.map((item) => item.placeId))],
          context: { conflicts, summary },
        },
      );
    }

    const nextRev = currentRev + 1;
    await materializeShowSnapshotInTx(conn, {
      showId,
      planId,
      planVersion: body.planVersion,
      status,
      map: nextPlan,
      doc: nextDoc,
      show: currentShow,
      showRevision: nextRev,
      preserveBandOverrides,
      holdTags: body.holdTags,
    });

    const [verRows] = await conn.query<RowDataPacket[]>(
      `SELECT stock_version FROM shows WHERE show_id = ?`,
      [showId],
    );
    return {
      response: {
        canApply: true,
        applied: true,
        showId,
        planId,
        planVersion: body.planVersion,
        showRevision: nextRev,
        summary,
        conflicts: [],
      },
      swept,
      stockVersion: Number(verRows[0]?.stock_version ?? 0),
    };
  });

  if (result.swept.sweptCount > 0 && result.swept.stockVersion !== undefined) {
    publishInventoryEvent(showId, "RELEASED", result.swept.stockVersion, result.swept.placeIds);
  }
  if (result.response.applied && result.stockVersion !== undefined) {
    publishInventoryEvent(showId, "RESET", result.stockVersion, []);
  }
  return c.json(result.response);
});

showsRoute.get("/shows/:showId/catalog", async (c) => {
  requireAuth(c);
  const showId = c.req.param("showId");
  const detail = await loadShowDetail(getPool(), showId, { excludeOffice: true });
  if (!detail) {
    throw new ApiError(404, "NOT_FOUND", `场次 ${showId} 不存在`);
  }
  return c.json({
    revision: detail.showRevision,
    planVersion: detail.planVersion,
    map: detail.map,
    show: detail.show,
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

  const pool = getPool();
  if (await hasExpiredLocks(pool, showId)) {
    const swept = await withTx(async (conn) => {
      const [showRows] = await conn.query<RowDataPacket[]>(
        `SELECT show_id FROM shows WHERE show_id = ? FOR UPDATE`,
        [showId],
      );
      if (!showRows.length) {
        throw new ApiError(404, "NOT_FOUND", `场次 ${showId} 不存在`);
      }
      return sweepExpiredLocks(conn, showId);
    });
    if (swept.sweptCount > 0 && swept.stockVersion !== undefined) {
      publishInventoryEvent(showId, "RELEASED", swept.stockVersion, swept.placeIds);
    }
  }

  const [verRows] = await pool.query<RowDataPacket[]>(
    `SELECT show_revision, stock_version FROM shows WHERE show_id = ?`,
    [showId],
  );
  if (!verRows.length) {
    throw new ApiError(404, "NOT_FOUND", `场次 ${showId} 不存在`);
  }
  const currentVersion = Number(verRows[0].stock_version);
  const ticketRemaining = await remainingTickets(
    pool as unknown as Parameters<typeof remainingTickets>[0],
    showId,
  );
  const changedIds =
    sinceVersion !== null
      ? getChangedPlaceIdsSince(showId, sinceVersion, currentVersion)
      : null;
  const incremental = changedIds !== null;

  let places: RowDataPacket[] = [];
  if (!incremental) {
    const [allRows] = await pool.query<RowDataPacket[]>(
      `SELECT place_id, kind, capacity, disabled, held, locked, sold
       FROM inventory_places
       WHERE show_id = ?`,
      [showId],
    );
    places = allRows;
  } else if (changedIds.length > 0) {
    const [deltaRows] = await pool.query<RowDataPacket[]>(
      `SELECT place_id, kind, capacity, disabled, held, locked, sold
       FROM inventory_places
       WHERE show_id = ? AND place_id IN (?)`,
      [showId, changedIds],
    );
    places = deltaRows;
  }

  const payload = {
    revision: Number(verRows[0].show_revision),
    stockVersion: currentVersion,
    incremental,
    serverTime: new Date().toISOString(),
    ticketRemaining,
    places: places.map((p) => {
      const cap = Number(p.capacity);
      const disabled = Boolean(p.disabled);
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
  };

  return c.json(payload);
});

/**
 * 细粒度更新场次座位/站区的价位区归属（仅写入 show_place_bands，不重写几何布局）。
 */
showsRoute.put("/shows/:showId/place-bands", async (c) => {
  requireAdmin(c);
  const showId = c.req.param("showId");
  const body = (await c.req.json()) as {
    showRevision?: number;
    revision?: number;
    assignments: { placeId: string; bandId: string }[];
  };
  if (!Array.isArray(body?.assignments) || !body.assignments.length) {
    throw new ApiError(422, "VALIDATION_FAILED", "请提供至少一条价位区调整记录");
  }
  const expectedRev = body.showRevision ?? body.revision;

  const nextRevision = await withTx(async (conn) => {
    const [showRows] = await conn.query<RowDataPacket[]>(
      `SELECT show_revision FROM shows WHERE show_id = ? FOR UPDATE`,
      [showId],
    );
    if (!showRows.length) {
      throw new ApiError(404, "NOT_FOUND", `场次 ${showId} 不存在`);
    }
    const currentRev = Number(showRows[0].show_revision);
    if (expectedRev !== undefined && Number(expectedRev) !== currentRev) {
      throw new ApiError(409, "REVISION_CONFLICT", "场次配置已被更新，请刷新后重试", {
        currentRevision: currentRev,
      });
    }
    const swept = await sweepExpiredLocks(conn, showId);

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
      `UPDATE shows SET show_revision = ?, stock_version = stock_version + 1 WHERE show_id = ?`,
      [updatedRev, showId],
    );
    const [verRows] = await conn.query<RowDataPacket[]>(
      `SELECT stock_version FROM shows WHERE show_id = ?`,
      [showId],
    );
    return {
      updatedRev,
      swept,
      stockVersion: Number(verRows[0]?.stock_version ?? 0),
    };
  });

  if (nextRevision.swept.sweptCount > 0 && nextRevision.swept.stockVersion !== undefined) {
    publishInventoryEvent(
      showId,
      "RELEASED",
      nextRevision.swept.stockVersion,
      nextRevision.swept.placeIds,
    );
  }
  publishInventoryEvent(showId, "RESET", nextRevision.stockVersion, []);
  return c.json({ showId, showRevision: nextRevision.updatedRev, updated: body.assignments.length });
});

/**
 * 细粒度更新场次票种与价位区定价关联（仅写入 show_tickets 与 show_band_ticket_links）。
 */
showsRoute.put("/shows/:showId/pricing", async (c) => {
  requireAdmin(c);
  const showId = c.req.param("showId");
  const body = (await c.req.json()) as {
    showRevision?: number;
    revision?: number;
    tickets: WireTicket[];
    linksCents: Record<string, Record<string, number | null>>;
  };
  assertValidTickets(body?.tickets);
  const expectedRev = body.showRevision ?? body.revision;

  const nextRevision = await withTx(async (conn) => {
    const [showRows] = await conn.query<RowDataPacket[]>(
      `SELECT show_revision FROM shows WHERE show_id = ? FOR UPDATE`,
      [showId],
    );
    if (!showRows.length) {
      throw new ApiError(404, "NOT_FOUND", `场次 ${showId} 不存在`);
    }
    const currentRev = Number(showRows[0].show_revision);
    if (expectedRev !== undefined && Number(expectedRev) !== currentRev) {
      throw new ApiError(409, "REVISION_CONFLICT", "场次配置已被更新，请刷新后重试", {
        currentRevision: currentRev,
      });
    }
    const swept = await sweepExpiredLocks(conn, showId);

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

    await replaceShowTicketsAndLinksInTx(conn, showId, body.tickets, body.linksCents ?? {});

    const updatedRev = currentRev + 1;
    await conn.query(
      `UPDATE shows SET show_revision = ?, stock_version = stock_version + 1 WHERE show_id = ?`,
      [updatedRev, showId],
    );
    const [verRows] = await conn.query<RowDataPacket[]>(
      `SELECT stock_version FROM shows WHERE show_id = ?`,
      [showId],
    );
    return {
      updatedRev,
      swept,
      stockVersion: Number(verRows[0]?.stock_version ?? 0),
    };
  });

  if (nextRevision.swept.sweptCount > 0 && nextRevision.swept.stockVersion !== undefined) {
    publishInventoryEvent(
      showId,
      "RELEASED",
      nextRevision.swept.stockVersion,
      nextRevision.swept.placeIds,
    );
  }
  publishInventoryEvent(showId, "RESET", nextRevision.stockVersion, []);
  const tickets = await loadShowTickets(getPool(), showId);
  return c.json({ showId, showRevision: nextRevision.updatedRev, tickets });
});
