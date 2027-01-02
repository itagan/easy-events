import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import type { Plan, VenueDocument } from "@itagan/venue-engine";
import { parseJson } from "../db";
import {
  applyPlaceBandOverridesToPlan,
  BULK_CHUNK_SIZE,
  extractPlaceTuples,
  insertTuplesInChunks,
} from "./document";
import type {
  Queryable,
  ShowPlaceRow,
  ShowPricing,
  ShowStatus,
  WireOffice,
  WireShow,
  WireTicket,
} from "./types";

/**
 * 在场次事务内物化或切换场次的物理席位快照、价位区映射、票种规则与库存
 * （保留既有 sold/held/locked，固化 disabled 与 tags）。
 */
export async function materializeShowSnapshotInTx(
  conn: PoolConnection,
  params: {
    showId: string;
    planId: string;
    planVersion: number;
    status: ShowStatus;
    map: Plan;
    doc: VenueDocument;
    show: WireShow;
    showRevision: number;
    preserveBandOverrides?: Map<string, string>;
    holdTags?: string[];
    isCreate?: boolean;
  },
): Promise<void> {
  const {
    showId,
    planId,
    planVersion,
    status,
    map,
    doc,
    show,
    showRevision,
    preserveBandOverrides,
    holdTags,
    isCreate,
  } = params;

  const startsAt = show.startsAt ? new Date(show.startsAt) : null;
  const startsAtVal = startsAt && !Number.isNaN(startsAt.getTime()) ? startsAt : null;

  await conn.query(
    `INSERT INTO shows (
       show_id, plan_id, plan_version, status,
       series_id, city, venue_id, venue_name,
       name, currency, time_zone, starts_at,
       allow_move, scene_mode, format_tag, duration_minutes, require_real_name,
       order_limit, prevent_singles, prevent_singles_mode, extra_name, extra_price_cents,
       office_json, sale_groups_json, show_revision, published_layout_json, stock_version
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
     ON DUPLICATE KEY UPDATE
       plan_version = VALUES(plan_version),
       status = VALUES(status),
       series_id = VALUES(series_id),
       city = VALUES(city),
       venue_id = VALUES(venue_id),
       venue_name = VALUES(venue_name),
       name = VALUES(name),
       currency = VALUES(currency),
       time_zone = VALUES(time_zone),
       starts_at = VALUES(starts_at),
       allow_move = VALUES(allow_move),
       scene_mode = VALUES(scene_mode),
       format_tag = VALUES(format_tag),
       duration_minutes = VALUES(duration_minutes),
       require_real_name = VALUES(require_real_name),
       order_limit = VALUES(order_limit),
       prevent_singles = VALUES(prevent_singles),
       prevent_singles_mode = VALUES(prevent_singles_mode),
       extra_name = VALUES(extra_name),
       extra_price_cents = VALUES(extra_price_cents),
       office_json = VALUES(office_json),
       sale_groups_json = VALUES(sale_groups_json),
       show_revision = VALUES(show_revision),
       published_layout_json = VALUES(published_layout_json),
       stock_version = ${isCreate ? "1" : "stock_version + 1"}`,
    [
      showId,
      planId,
      planVersion,
      status,
      show.seriesId ?? null,
      show.city ?? null,
      show.venueId ?? null,
      show.venueName ?? null,
      show.name || showId,
      show.currency || "CNY",
      show.timeZone || "Asia/Shanghai",
      startsAtVal,
      show.allowMove ? 1 : 0,
      show.sceneMode ?? null,
      show.formatTag ?? null,
      show.durationMinutes ?? null,
      show.requireRealName ? 1 : 0,
      show.limit ?? null,
      show.preventSinglesMode ? (show.preventSinglesMode === "block" ? 1 : 0) : (show.preventSingles ? 1 : 0),
      show.preventSinglesMode ?? null,
      show.extra?.name ?? null,
      show.extra?.priceCents ?? null,
      show.office ? JSON.stringify(show.office) : null,
      show.saleGroups?.length ? JSON.stringify(show.saleGroups) : null,
      showRevision,
      JSON.stringify(map),
    ],
  );

  await conn.query(`DELETE FROM show_band_ticket_links WHERE show_id = ?`, [showId]);
  await conn.query(`DELETE FROM show_place_bands WHERE show_id = ?`, [showId]);
  await conn.query(`DELETE FROM show_tickets WHERE show_id = ?`, [showId]);
  await conn.query(`DELETE FROM show_price_bands WHERE show_id = ?`, [showId]);
  await conn.query(`DELETE FROM show_places WHERE show_id = ?`, [showId]);

  // 1. 场次交易席位快照（含 floor_name, section_name, disabled, tags_json）
  const placeRows = extractPlaceTuples(showId, map, doc);
  if (placeRows.length > 0) {
    await insertTuplesInChunks(
      conn,
      `INSERT INTO show_places (
        show_id, place_id, kind, floor_id, floor_name, entity_id, section_name, name,
        row_label, seat_label, row_index, column_index,
        aisle_before, \`accessible\`, companion, disabled, tags_json, capacity
      ) VALUES ?`,
      placeRows,
    );
  }

  // 2. 价位区字典
  const bandMap = new Map<string, { name: string; color: string; sortOrder: number }>();
  let sortIdx = 0;
  for (const b of map.bands ?? []) {
    bandMap.set(b.id, {
      name: b.name || b.id,
      color: b.color || "#94a3b8",
      sortOrder: sortIdx++,
    });
  }
  const ensureBand = (bandId: string) => {
    if (!bandMap.has(bandId)) {
      bandMap.set(bandId, { name: bandId, color: "#94a3b8", sortOrder: sortIdx++ });
    }
  };
  for (const bandId of Object.keys(show.linksCents ?? {})) {
    ensureBand(bandId);
  }

  // 3. 席位 → 价位区映射（支持保留场次覆盖）
  const placeBandRows: [string, string, string][] = [];
  for (const e of doc.entities) {
    if (e.kind !== "standing") continue;
    const bandId = preserveBandOverrides?.get(e.id) ?? e.styleId;
    if (!bandId) continue;
    ensureBand(bandId);
    placeBandRows.push([showId, e.id, bandId]);
  }
  for (const s of doc.seats) {
    const bandId = preserveBandOverrides?.get(s.id) ?? s.styleId;
    if (!bandId) continue;
    ensureBand(bandId);
    placeBandRows.push([showId, s.id, bandId]);
  }

  const bandRows = [...bandMap.entries()].map(([bandId, b]) => [
    showId,
    bandId,
    b.name,
    b.color,
    b.sortOrder,
  ]);
  if (bandRows.length > 0) {
    await conn.query(
      `INSERT INTO show_price_bands (show_id, band_id, name, color, sort_order) VALUES ?`,
      [bandRows],
    );
  }
  if (placeBandRows.length > 0) {
    await insertTuplesInChunks(
      conn,
      `INSERT INTO show_place_bands (show_id, place_id, band_id) VALUES ?`,
      placeBandRows,
    );
  }

  // 4. 票种与价位区关联定价
  await replaceShowTicketsAndLinksInTx(conn, showId, show.tickets, show.linksCents);

  // 5. 刷新 inventory_places（清理已从新版本移除且无任何占用的冗余行，同步最新 capacity 与 disabled）
  const activePlaceIds = new Set<string>();
  const invTuples: [string, string, "seat" | "standing", number, number][] = [];
  for (const e of doc.entities) {
    if (e.kind !== "standing") continue;
    activePlaceIds.add(e.id);
    invTuples.push([showId, e.id, "standing", e.capacity ?? 100, 0]);
  }
  for (const s of doc.seats) {
    activePlaceIds.add(s.id);
    invTuples.push([showId, s.id, "seat", 1, s.disabled ? 1 : 0]);
  }

  if (activePlaceIds.size > 0) {
    await conn.query(
      `DELETE FROM inventory_places
       WHERE show_id = ? AND sold = 0 AND held = 0 AND locked = 0 AND place_id NOT IN (?)`,
      [showId, [...activePlaceIds]],
    );
  } else {
    await conn.query(
      `DELETE FROM inventory_places
       WHERE show_id = ? AND sold = 0 AND held = 0 AND locked = 0`,
      [showId],
    );
  }

  if (invTuples.length > 0) {
    await insertTuplesInChunks(
      conn,
      `INSERT INTO inventory_places (show_id, place_id, kind, capacity, disabled)
       VALUES ?
       ON DUPLICATE KEY UPDATE
         capacity = VALUES(capacity),
         disabled = VALUES(disabled)`,
      invTuples,
    );
  }

  // 6. 可选：按图纸标签（tags）将空闲且未禁用的指定座按原因分组批量初始化为运营预留（holds）
  if (holdTags?.length) {
    const targetTags = new Set(holdTags.map((t) => t.trim()).filter(Boolean));
    if (targetTags.size > 0) {
      const idsByReason = new Map<string, string[]>();
      for (const s of doc.seats) {
        if (s.disabled || !s.tags?.length) continue;
        const matched = s.tags.filter((t) => targetTags.has(t));
        if (!matched.length) continue;
        const reason = `标签预留: ${matched.join(",")}`.slice(0, 64);
        let group = idsByReason.get(reason);
        if (!group) {
          group = [];
          idsByReason.set(reason, group);
        }
        group.push(s.id);
      }
      for (const [reason, seatIds] of idsByReason.entries()) {
        for (let i = 0; i < seatIds.length; i += BULK_CHUNK_SIZE) {
          const batch = seatIds.slice(i, i + BULK_CHUNK_SIZE);
          await conn.query(
            `UPDATE inventory_places
             SET held = 1, hold_reason = ?
             WHERE show_id = ? AND place_id IN (?) AND disabled = 0 AND sold = 0 AND locked = 0 AND held = 0`,
            [reason, showId, batch],
          );
        }
      }
    }
  }
}

/**
 * 在事务内替换场次的票种与价位区定价矩阵（供创建场次、更新场次与细粒度调价复用）。
 */
export async function replaceShowTicketsAndLinksInTx(
  conn: PoolConnection,
  showId: string,
  tickets: WireTicket[],
  linksCents: Record<string, Record<string, number | null>>,
): Promise<void> {
  await conn.query(`DELETE FROM show_band_ticket_links WHERE show_id = ?`, [showId]);
  await conn.query(`DELETE FROM show_tickets WHERE show_id = ?`, [showId]);

  const toDateVal = (iso?: string) => {
    if (!iso) return null;
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? null : d;
  };
  const ticketRows = tickets.map((t, idx) => [
    showId,
    t.id,
    t.name || t.id,
    t.description ?? null,
    t.priceCents,
    t.perOrder ?? null,
    t.minPerOrder ?? null,
    t.quota ?? null,
    toDateVal(t.saleStartAt),
    toDateVal(t.saleEndAt),
    idx,
  ]);
  const validTicketIds = new Set(tickets.map((t) => t.id));
  if (ticketRows.length > 0) {
    await conn.query(
      `INSERT INTO show_tickets (
        show_id, ticket_id, name, description, price_cents,
        per_order, min_per_order, quota, sale_start_at, sale_end_at, sort_order
      ) VALUES ?`,
      [ticketRows],
    );
  }

  const [bandRows] = await conn.query<RowDataPacket[]>(
    `SELECT band_id FROM show_price_bands WHERE show_id = ?`,
    [showId],
  );
  const validBandIds = new Set(bandRows.map((r) => String(r.band_id)));
  const linkRows: [string, string, string, number | null][] = [];
  for (const [bandId, ticketMap] of Object.entries(linksCents ?? {})) {
    if (!validBandIds.has(bandId)) continue;
    for (const [ticketId, priceCents] of Object.entries(ticketMap ?? {})) {
      if (!validTicketIds.has(ticketId)) continue;
      linkRows.push([showId, bandId, ticketId, priceCents === null ? null : Number(priceCents)]);
    }
  }
  if (linkRows.length > 0) {
    await conn.query(
      `INSERT INTO show_band_ticket_links (show_id, band_id, ticket_id, price_cents) VALUES ?`,
      [linkRows],
    );
  }
}

/**
 * 加载指定场次的全部票种配置记录。
 */
export async function loadShowTickets(
  db: Queryable,
  showId: string,
): Promise<WireTicket[]> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT ticket_id, name, description, price_cents, per_order, min_per_order, quota, sale_start_at, sale_end_at
     FROM show_tickets
     WHERE show_id = ?
     ORDER BY sort_order ASC, ticket_id ASC`,
    [showId],
  );
  return rows.map((r) => ({
    id: String(r.ticket_id),
    name: String(r.name),
    ...(r.description != null ? { description: String(r.description) } : {}),
    perOrder: r.per_order == null ? null : Number(r.per_order),
    ...(r.min_per_order != null ? { minPerOrder: Number(r.min_per_order) } : {}),
    quota: r.quota == null ? null : Number(r.quota),
    ...(r.sale_start_at ? { saleStartAt: new Date(r.sale_start_at).toISOString() } : {}),
    ...(r.sale_end_at ? { saleEndAt: new Date(r.sale_end_at).toISOString() } : {}),
    priceCents: Number(r.price_cents),
  }));
}

/**
 * 加载指定场次的价位区与票种关联定价映射（单位：分）。
 */
export async function loadShowLinksCents(
  db: Queryable,
  showId: string,
): Promise<Record<string, Record<string, number | null>>> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT band_id, ticket_id, price_cents
     FROM show_band_ticket_links
     WHERE show_id = ?`,
    [showId],
  );
  const linksCents: Record<string, Record<string, number | null>> = {};
  for (const r of rows) {
    const bandId = String(r.band_id);
    const ticketId = String(r.ticket_id);
    (linksCents[bandId] ??= {})[ticketId] =
      r.price_cents == null ? null : Number(r.price_cents);
  }
  return linksCents;
}

/**
 * 从数据库组装符合 OpenAPI 契约的场次 `Show` 对象（可选排除内部售票处 `office` 字段用于公开 `Catalog`）。
 */
export async function loadWireShow(
  db: Queryable,
  showId: string,
  options?: { excludeOffice?: boolean },
): Promise<WireShow | null> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT show_id, series_id, city, venue_id, venue_name,
            name, currency, time_zone, starts_at,
            allow_move, scene_mode, format_tag, duration_minutes, require_real_name,
            order_limit, prevent_singles, prevent_singles_mode, extra_name, extra_price_cents,
            office_json, sale_groups_json
     FROM shows
     WHERE show_id = ?`,
    [showId],
  );
  if (!rows.length) return null;
  const r = rows[0];
  const tickets = await loadShowTickets(db, showId);
  const linksCents = await loadShowLinksCents(db, showId);
  const validModes = new Set(["auto", "concert", "cinema", "theater", "general"]);
  const validSingleModes = new Set(["off", "warn", "block"]);
  const rawMode = r.scene_mode ? String(r.scene_mode) : undefined;
  const rawSingleMode = r.prevent_singles_mode ? String(r.prevent_singles_mode) : undefined;
  return {
    id: String(r.show_id),
    ...(r.series_id ? { seriesId: String(r.series_id) } : {}),
    ...(r.city ? { city: String(r.city) } : {}),
    ...(r.venue_id ? { venueId: String(r.venue_id) } : {}),
    ...(r.venue_name ? { venueName: String(r.venue_name) } : {}),
    name: String(r.name),
    limit: r.order_limit == null ? null : Number(r.order_limit),
    currency: String(r.currency),
    timeZone: String(r.time_zone),
    ...(r.starts_at ? { startsAt: new Date(r.starts_at).toISOString() } : {}),
    ...(r.allow_move != null && Boolean(r.allow_move) ? { allowMove: true } : {}),
    ...(rawMode && validModes.has(rawMode)
      ? { sceneMode: rawMode as WireShow["sceneMode"] }
      : {}),
    ...(r.format_tag ? { formatTag: String(r.format_tag) } : {}),
    ...(r.duration_minutes != null
      ? { durationMinutes: Number(r.duration_minutes) }
      : {}),
    ...(r.require_real_name ? { requireRealName: Boolean(r.require_real_name) } : {}),
    ...(r.sale_groups_json
      ? { saleGroups: parseJson<WireShow["saleGroups"]>(r.sale_groups_json) }
      : {}),
    ...(r.office_json && !options?.excludeOffice
      ? { office: parseJson<WireOffice>(r.office_json) }
      : {}),
    preventSingles: Boolean(r.prevent_singles),
    ...(rawSingleMode && validSingleModes.has(rawSingleMode)
      ? { preventSinglesMode: rawSingleMode as WireShow["preventSinglesMode"] }
      : {}),
    ...(r.extra_name != null && r.extra_price_cents != null
      ? { extra: { name: String(r.extra_name), priceCents: Number(r.extra_price_cents) } }
      : {}),
    tickets,
    linksCents,
  };
}

/**
 * 加载指定场次的完整管理详情（`ShowDetail`），同步将场次级 `show_place_bands` 覆盖回写到返回的渲染快照中。
 */
export async function loadShowDetail(
  db: Queryable,
  showId: string,
  options?: { excludeOffice?: boolean },
) {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT show_id, plan_id, plan_version, status, show_revision, published_layout_json
     FROM shows WHERE show_id = ?`,
    [showId],
  );
  if (!rows.length) return null;
  const r = rows[0];
  const show = await loadWireShow(db, showId, options);
  if (!show) return null;
  const rawMap = parseJson<Plan>(r.published_layout_json);
  const [bandRows] = await db.query<RowDataPacket[]>(
    `SELECT place_id, band_id FROM show_place_bands WHERE show_id = ?`,
    [showId],
  );
  const placeBandMap = new Map<string, string>();
  for (const br of bandRows) {
    placeBandMap.set(String(br.place_id), String(br.band_id));
  }
  const map = applyPlaceBandOverridesToPlan(rawMap, placeBandMap);
  return {
    showId: String(r.show_id),
    planId: String(r.plan_id),
    planVersion: Number(r.plan_version),
    status: String(r.status) as ShowStatus,
    showRevision: Number(r.show_revision),
    map,
    show,
  };
}

/**
 * 加载指定场次已固化的交易位置快照（含楼层名、分区名、物理禁用 `disabled` 与标签 `tags`）。
 */
export async function loadShowPlaces(
  db: Queryable,
  showId: string,
): Promise<ShowPlaceRow[]> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT place_id, kind, floor_id, floor_name, entity_id, section_name, name,
            row_label, seat_label, row_index, column_index,
            aisle_before, \`accessible\`, companion, disabled, tags_json, capacity
     FROM show_places
     WHERE show_id = ?`,
    [showId],
  );
  return rows.map((r) => ({
    placeId: String(r.place_id),
    kind: r.kind === "standing" ? "standing" : "seat",
    floorId: String(r.floor_id),
    floorName: String(r.floor_name ?? ""),
    entityId: String(r.entity_id),
    sectionName: r.section_name == null ? null : String(r.section_name),
    name: r.name == null ? null : String(r.name),
    rowLabel: r.row_label == null ? null : String(r.row_label),
    seatLabel: r.seat_label == null ? null : String(r.seat_label),
    rowIndex: r.row_index == null ? null : Number(r.row_index),
    columnIndex: r.column_index == null ? null : Number(r.column_index),
    aisleBefore: Boolean(r.aisle_before),
    accessible: Boolean(r.accessible),
    companion: Boolean(r.companion),
    disabled: Boolean(r.disabled),
    tags: r.tags_json ? parseJson<string[]>(r.tags_json) : [],
    capacity: Number(r.capacity),
  }));
}

/**
 * 加载指定场次用于锁座计价与订单快照生成的完整配价上下文。
 */
export async function loadShowPricing(
  db: Queryable,
  showId: string,
): Promise<ShowPricing> {
  const [bandRows] = await db.query<RowDataPacket[]>(
    `SELECT place_id, band_id FROM show_place_bands WHERE show_id = ?`,
    [showId],
  );
  const placeBandMap = new Map<string, string>();
  for (const r of bandRows) {
    placeBandMap.set(String(r.place_id), String(r.band_id));
  }
  const [bandDictRows] = await db.query<RowDataPacket[]>(
    `SELECT band_id, name FROM show_price_bands WHERE show_id = ?`,
    [showId],
  );
  const bandNameMap = new Map<string, string>();
  for (const r of bandDictRows) {
    bandNameMap.set(String(r.band_id), String(r.name));
  }
  const tickets = await loadShowTickets(db, showId);
  const ticketPriceById = new Map(tickets.map((t) => [t.id, t.priceCents]));
  const ticketNameMap = new Map(tickets.map((t) => [t.id, t.name]));
  const linksCents = await loadShowLinksCents(db, showId);

  return {
    placeBandMap,
    bandNameMap,
    linksCents,
    tickets,
    ticketNameMap,
    resolveUnitCents(bandId: string, ticketId: string): number | null {
      const links = linksCents[bandId];
      if (!links || !Object.hasOwn(links, ticketId)) return null;
      const base = ticketPriceById.get(ticketId);
      if (base === undefined) return null;
      return links[ticketId] === null ? base : links[ticketId]!;
    },
  };
}
