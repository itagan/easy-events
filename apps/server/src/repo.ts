import type { Pool, PoolConnection, RowDataPacket } from "mysql2/promise";
import type { Plan, VenueDocument } from "@itagan/venue-engine";
import { parseJson } from "./db";

export type Queryable = Pool | PoolConnection;

export interface WireTicket {
  id: string;
  name: string;
  description?: string;
  perOrder?: number | null;
  minPerOrder?: number | null;
  quota: number | null;
  saleStartAt?: string;
  saleEndAt?: string;
  priceCents: number;
}

export interface WireShow {
  id: string;
  seriesId?: string;
  city?: string;
  venueId?: string;
  venueName?: string;
  name: string;
  limit: number | null;
  currency: string;
  timeZone: string;
  startsAt?: string;
  allowMove?: boolean;
  sceneMode?: "auto" | "concert" | "cinema" | "general";
  formatTag?: string;
  durationMinutes?: number | null;
  requireRealName?: boolean;
  saleGroups?: import("@ep/scenarios/performance").SaleGroup[];
  preventSingles?: boolean;
  extra?: { name: string; priceCents: number };
  tickets: WireTicket[];
  linksCents: Record<string, Record<string, number | null>>;
}

export interface ShowPlaceRow {
  placeId: string;
  kind: "seat" | "standing";
  floorId: string;
  entityId: string;
  name: string | null;
  rowLabel: string | null;
  seatLabel: string | null;
  rowIndex: number | null;
  columnIndex: number | null;
  aisleBefore: boolean;
  accessible: boolean;
  companion: boolean;
  capacity: number;
}

export interface ShowPricing {
  placeBandMap: Map<string, string>;
  linksCents: Record<string, Record<string, number | null>>;
  tickets: WireTicket[];
  resolveUnitCents: (bandId: string, ticketId: string) => number | null;
}

type PlaceTuple = [
  string, // owner id (plan_id or show_id)
  string, // place_id
  "seat" | "standing",
  string, // floor_id
  string, // entity_id
  string | null, // name
  string | null, // row_label
  string | null, // seat_label
  number | null, // row_index
  number | null, // column_index
  number, // aisle_before
  number, // accessible
  number, // companion
  number, // capacity
];

/**
 * 从场馆渲染文档中提取可入库的位置元组（指定座位与站立区），供批量同步写入。
 *
 * @param ownerId 所属场馆或场次 ID
 * @param doc 场馆渲染文档
 * @returns 扁平化位置元组列表
 */
function extractPlaceTuples(ownerId: string, doc: VenueDocument): PlaceTuple[] {
  const rows: PlaceTuple[] = [];
  for (const e of doc.entities) {
    if (e.kind !== "standing") continue;
    rows.push([
      ownerId,
      e.id,
      "standing",
      e.floorId,
      e.id,
      e.name ?? null,
      null,
      null,
      null,
      null,
      0,
      0,
      0,
      e.capacity ?? 100,
    ]);
  }
  for (const s of doc.seats) {
    rows.push([
      ownerId,
      s.id,
      "seat",
      s.floorId,
      s.entityId,
      null,
      s.rowLabel ?? null,
      s.seatLabel ?? null,
      s.rowIndex ?? null,
      s.columnIndex ?? null,
      s.aisleBefore ? 1 : 0,
      s.accessible ? 1 : 0,
      s.companion ? 1 : 0,
      1,
    ]);
  }
  return rows;
}

/**
 * Syncs normalized physical venue places for a workspace template (no pricing fields).
 */
export async function syncVenuePlaces(
  conn: PoolConnection,
  planId: string,
  doc: VenueDocument,
): Promise<void> {
  const rows = extractPlaceTuples(planId, doc);
  await conn.query(`DELETE FROM venue_places WHERE plan_id = ?`, [planId]);
  if (rows.length > 0) {
    await conn.query(
      `INSERT INTO venue_places (
        plan_id, place_id, kind, floor_id, entity_id, name,
        row_label, seat_label, row_index, column_index,
        aisle_before, \`accessible\`, companion, capacity
      ) VALUES ?`,
      [rows],
    );
  }
}

/**
 * Atomically writes a show's metadata, independent physical place snapshot,
 * separated price bands, place-to-band assignments, tickets, band-ticket links,
 * and upserts inventory_places without clearing existing sold/held/locked counts.
 */
export async function syncShowSnapshot(
  conn: PoolConnection,
  showId: string,
  planId: string,
  map: Plan,
  doc: VenueDocument,
  show: WireShow,
  revision: number,
  options?: { isSeed?: boolean },
): Promise<void> {
  const startsAt = show.startsAt ? new Date(show.startsAt) : null;
  const startsAtVal = startsAt && !Number.isNaN(startsAt.getTime()) ? startsAt : null;

  if (options?.isSeed) {
    await conn.query(
      `INSERT INTO shows (
        show_id, plan_id, series_id, city, venue_id, venue_name,
        name, currency, time_zone, starts_at,
        allow_move, scene_mode, format_tag, duration_minutes, require_real_name,
        order_limit, prevent_singles, extra_name, extra_price_cents,
        sale_groups_json, revision, layout_json, stock_version
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
      ON DUPLICATE KEY UPDATE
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
        extra_name = VALUES(extra_name),
        extra_price_cents = VALUES(extra_price_cents),
        sale_groups_json = VALUES(sale_groups_json)`,
      [
        showId,
        planId,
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
        show.preventSingles ? 1 : 0,
        show.extra?.name ?? null,
        show.extra?.priceCents ?? null,
        show.saleGroups?.length ? JSON.stringify(show.saleGroups) : null,
        revision,
        JSON.stringify(map),
      ],
    );
  } else {
    await conn.query(
      `INSERT INTO shows (
        show_id, plan_id, series_id, city, venue_id, venue_name,
        name, currency, time_zone, starts_at,
        allow_move, scene_mode, format_tag, duration_minutes, require_real_name,
        order_limit, prevent_singles, extra_name, extra_price_cents,
        sale_groups_json, revision, layout_json, stock_version
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
      ON DUPLICATE KEY UPDATE
        series_id = COALESCE(VALUES(series_id), series_id),
        city = COALESCE(VALUES(city), city),
        venue_id = COALESCE(VALUES(venue_id), venue_id),
        venue_name = COALESCE(VALUES(venue_name), venue_name),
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
        extra_name = VALUES(extra_name),
        extra_price_cents = VALUES(extra_price_cents),
        sale_groups_json = VALUES(sale_groups_json),
        revision = VALUES(revision),
        layout_json = VALUES(layout_json),
        stock_version = stock_version + 1`,
      [
        showId,
        planId,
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
        show.preventSingles ? 1 : 0,
        show.extra?.name ?? null,
        show.extra?.priceCents ?? null,
        show.saleGroups?.length ? JSON.stringify(show.saleGroups) : null,
        revision,
        JSON.stringify(map),
      ],
    );
  }

  // Clear dependent tables first to satisfy foreign key constraints cleanly.
  await conn.query(`DELETE FROM show_band_ticket_links WHERE show_id = ?`, [showId]);
  await conn.query(`DELETE FROM show_place_bands WHERE show_id = ?`, [showId]);
  await conn.query(`DELETE FROM show_tickets WHERE show_id = ?`, [showId]);
  await conn.query(`DELETE FROM show_price_bands WHERE show_id = ?`, [showId]);
  await conn.query(`DELETE FROM show_places WHERE show_id = ?`, [showId]);

  // 1. Physical place snapshot
  const placeRows = extractPlaceTuples(showId, doc);
  if (placeRows.length > 0) {
    await conn.query(
      `INSERT INTO show_places (
        show_id, place_id, kind, floor_id, entity_id, name,
        row_label, seat_label, row_index, column_index,
        aisle_before, \`accessible\`, companion, capacity
      ) VALUES ?`,
      [placeRows],
    );
  }

  // 2. Price bands dictionary (union of plan bands, assigned styleIds, and linksCents keys)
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

  // 3. Place → band assignment tuples
  const placeBandRows: [string, string, string][] = [];
  for (const e of doc.entities) {
    if (e.kind !== "standing" || !e.styleId) continue;
    ensureBand(e.styleId);
    placeBandRows.push([showId, e.id, e.styleId]);
  }
  for (const s of doc.seats) {
    if (!s.styleId) continue;
    ensureBand(s.styleId);
    placeBandRows.push([showId, s.id, s.styleId]);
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
    await conn.query(
      `INSERT INTO show_place_bands (show_id, place_id, band_id) VALUES ?`,
      [placeBandRows],
    );
  }

  // 4. Tickets
  const toDateVal = (iso?: string) => {
    if (!iso) return null;
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? null : d;
  };
  const ticketRows = show.tickets.map((t, idx) => [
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
  const validTicketIds = new Set(show.tickets.map((t) => t.id));
  if (ticketRows.length > 0) {
    await conn.query(
      `INSERT INTO show_tickets (
        show_id, ticket_id, name, description, price_cents,
        per_order, min_per_order, quota, sale_start_at, sale_end_at, sort_order
      ) VALUES ?`,
      [ticketRows],
    );
  }

  // 5. Band × ticket links
  const linkRows: [string, string, string, number | null][] = [];
  for (const [bandId, ticketMap] of Object.entries(show.linksCents ?? {})) {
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

  // 6. Upsert inventory_places without wiping existing sold/held/locked counts
  for (const e of doc.entities) {
    if (e.kind !== "standing") continue;
    await conn.query(
      `INSERT INTO inventory_places (show_id, place_id, kind, capacity)
       VALUES (?, ?, 'standing', ?)
       ON DUPLICATE KEY UPDATE capacity = VALUES(capacity)`,
      [showId, e.id, e.capacity ?? 100],
    );
  }
  for (const s of doc.seats) {
    await conn.query(
      `INSERT INTO inventory_places (show_id, place_id, kind, capacity)
       VALUES (?, ?, 'seat', 1)
       ON DUPLICATE KEY UPDATE capacity = 1`,
      [showId, s.id],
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
 * 从数据库组装符合 OpenAPI 契约的场次完整 `Show` 对象。
 */
export async function loadWireShow(
  db: Queryable,
  showId: string,
): Promise<WireShow | null> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT show_id, series_id, city, venue_id, venue_name,
            name, currency, time_zone, starts_at,
            allow_move, scene_mode, format_tag, duration_minutes, require_real_name,
            order_limit, prevent_singles, extra_name, extra_price_cents, sale_groups_json
     FROM shows
     WHERE show_id = ?`,
    [showId],
  );
  if (!rows.length) return null;
  const r = rows[0];
  const tickets = await loadShowTickets(db, showId);
  const linksCents = await loadShowLinksCents(db, showId);
  const validModes = new Set(["auto", "concert", "cinema", "general"]);
  const rawMode = r.scene_mode ? String(r.scene_mode) : undefined;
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
    ...(r.allow_move ? { allowMove: Boolean(r.allow_move) } : {}),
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
    preventSingles: Boolean(r.prevent_singles),
    ...(r.extra_name != null && r.extra_price_cents != null
      ? { extra: { name: String(r.extra_name), priceCents: Number(r.extra_price_cents) } }
      : {}),
    tickets,
    linksCents,
  };
}

/**
 * 加载指定场次的全部可售位置元数据（座位坐标、排座号、无障碍标记与站区容量）。
 */
export async function loadShowPlaces(
  db: Queryable,
  showId: string,
): Promise<ShowPlaceRow[]> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT place_id, kind, floor_id, entity_id, name,
            row_label, seat_label, row_index, column_index,
            aisle_before, \`accessible\`, companion, capacity
     FROM show_places
     WHERE show_id = ?`,
    [showId],
  );
  return rows.map((r) => ({
    placeId: String(r.place_id),
    kind: r.kind === "standing" ? "standing" : "seat",
    floorId: String(r.floor_id),
    entityId: String(r.entity_id),
    name: r.name == null ? null : String(r.name),
    rowLabel: r.row_label == null ? null : String(r.row_label),
    seatLabel: r.seat_label == null ? null : String(r.seat_label),
    rowIndex: r.row_index == null ? null : Number(r.row_index),
    columnIndex: r.column_index == null ? null : Number(r.column_index),
    aisleBefore: Boolean(r.aisle_before),
    accessible: Boolean(r.accessible),
    companion: Boolean(r.companion),
    capacity: Number(r.capacity),
  }));
}

/**
 * 加载指定场次用于锁座计价的票价与配额上下文。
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
  const tickets = await loadShowTickets(db, showId);
  const ticketPriceById = new Map(tickets.map((t) => [t.id, t.priceCents]));
  const linksCents = await loadShowLinksCents(db, showId);

  return {
    placeBandMap,
    linksCents,
    tickets,
    resolveUnitCents(bandId: string, ticketId: string): number | null {
      const links = linksCents[bandId];
      if (!links || !Object.hasOwn(links, ticketId)) return null;
      const base = ticketPriceById.get(ticketId);
      if (base === undefined) return null;
      return links[ticketId] === null ? base : links[ticketId]!;
    },
  };
}
