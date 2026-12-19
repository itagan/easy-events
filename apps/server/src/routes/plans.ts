import { ticketUsage } from "../quota";
import { groupIssue } from "@ep/scenarios/performance";
import { Hono } from "hono";
import type { RowDataPacket } from "mysql2/promise";
import { toVenueDocument, type Plan } from "@itagan/venue-engine";
import { requireAdmin } from "../auth";
import { getPool, parseJson, sweepExpiredLocks, withTx } from "../db";
import { ApiError } from "../errors";

export interface WireShow {
  id: string;
  name: string;
  limit: number | null;
  currency: string;
  timeZone: string;
  startsAt?: string;
  saleGroups?: import("@ep/scenarios/performance").SaleGroup[];
  preventSingles?: boolean;
  extra?: { name: string; priceCents: number };
  tickets: {
    id: string;
    name: string;
    description?: string;
    perOrder?: number | null;
    quota: number | null;
    priceCents: number;
  }[];
  linksCents: Record<string, Record<string, number | null>>;
}

export interface WireWorkspace {
  plan: Plan;
  revision: number;
  bindings: { map: Plan; show: WireShow }[];
}

function checkedDocument(plan: Plan) {
  try {
    return toVenueDocument(plan);
  } catch (error) {
    throw new ApiError(422, "VALIDATION_FAILED", error instanceof Error ? error.message : "座位图无效");
  }
}

export const plansRoute = new Hono();

plansRoute.get("/", async (c) => {
  requireAdmin(c);
  const limit = Math.min(100, Math.max(1, Number(c.req.query("limit") || 20)));
  const [rows] = await getPool().query<RowDataPacket[]>(
    `SELECT plan_id, name, revision, updated_at FROM workspaces ORDER BY updated_at DESC LIMIT ?`,
    [limit],
  );
  return c.json({
    items: rows.map((r) => ({
      id: String(r.plan_id),
      name: String(r.name),
      revision: Number(r.revision),
      updatedAt: new Date(r.updated_at).toISOString(),
    })),
    nextCursor: null,
  });
});

plansRoute.get("/:planId", async (c) => {
  requireAdmin(c);
  const planId = c.req.param("planId");
  const pool = getPool();
  const [wsRows] = await pool.query<RowDataPacket[]>(
    `SELECT plan_json, revision FROM workspaces WHERE plan_id = ?`,
    [planId],
  );
  if (!wsRows.length) {
    throw new ApiError(404, "NOT_FOUND", `未找到场馆 ${planId}`);
  }
  const [showRows] = await pool.query<RowDataPacket[]>(
    `SELECT map_json, show_json FROM shows WHERE plan_id = ? ORDER BY starts_at IS NULL, starts_at ASC`,
    [planId],
  );
  const wire: WireWorkspace = {
    plan: parseJson<Plan>(wsRows[0].plan_json),
    revision: Number(wsRows[0].revision),
    bindings: showRows.map((s) => ({
      map: parseJson<Plan>(s.map_json),
      show: parseJson<WireShow>(s.show_json),
    })),
  };
  return c.json(wire);
});

plansRoute.put("/:planId", async (c) => {
  requireAdmin(c);
  const planId = c.req.param("planId");
  const body = (await c.req.json()) as WireWorkspace;

  if (!body?.plan || body.plan.id !== planId) {
    throw new ApiError(422, "VALIDATION_FAILED", "路径 planId 与正文 plan.id 不一致");
  }
  checkedDocument(body.plan);
  if (!Array.isArray(body.bindings))
    throw new ApiError(422, "VALIDATION_FAILED", "场次列表格式无效");

  const clientRev = Number(body.revision ?? 0);
  if (!Number.isInteger(clientRev) || clientRev < 0) {
    throw new ApiError(422, "VALIDATION_FAILED", "revision 无效");
  }

  const nextRev = await withTx(async (conn) => {
    const [existing] = await conn.query<RowDataPacket[]>(
      `SELECT revision FROM workspaces WHERE plan_id = ? FOR UPDATE`,
      [planId],
    );
    const currentRev = existing.length ? Number(existing[0].revision) : 0;
    if (clientRev !== currentRev) {
      throw new ApiError(
        409,
        "REVISION_CONFLICT",
        "场馆配置已被更新，请刷新后重新核对",
        { currentRevision: currentRev },
      );
    }

    const updatedRev = currentRev + 1;
    await conn.query(
      `INSERT INTO workspaces (plan_id, name, plan_json, revision)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         name = VALUES(name),
         plan_json = VALUES(plan_json),
         revision = VALUES(revision)`,
      [planId, body.plan.name || planId, JSON.stringify(body.plan), updatedRev],
    );

    const bindings = body.bindings;
    const seen = new Set<string>();
    for (const b of bindings) {
      if (b?.map?.id !== planId || !b?.show?.id || seen.has(b.show.id))
        throw new ApiError(422, "VALIDATION_FAILED", "场次与图不匹配，或场次重复");
      const validLimit = (value?: number | null) =>
        value == null || (Number.isSafeInteger(value) && value > 0);
      if (!Array.isArray(b.show.tickets) ||
          b.show.tickets.some(t => !t?.id || !validLimit(t.quota) || !validLimit(t.perOrder)) ||
          new Set(b.show.tickets.map(t => t.id)).size !== b.show.tickets.length)
        throw new ApiError(422, "VALIDATION_FAILED", "票种标识、配额或每单限购无效");
      seen.add(b.show.id);
      const doc = checkedDocument(b.map);
      const invalid = groupIssue(b.show.saleGroups,doc.seats.map(s=>s.id),b.show.limit);
      if (invalid) throw new ApiError(422,"VALIDATION_FAILED",invalid);

      const [old] = await conn.query<RowDataPacket[]>(
        "SELECT plan_id,map_json,show_json FROM shows WHERE show_id=? FOR UPDATE",[b.show.id]);
      if(old.length) {
        if(old[0].plan_id!==planId) throw new ApiError(409,"REVISION_CONFLICT","场次已关联其他场馆");
        await sweepExpiredLocks(conn,b.show.id);
        const [used]=await conn.query<RowDataPacket[]>(
          "SELECT place_id,locked,sold,held FROM inventory_places WHERE show_id=? AND (sold>0 OR held>0 OR locked>0) FOR UPDATE",[b.show.id]);
        if(used.length) {
          const usage = await ticketUsage(conn, b.show.id);
          for (const [id, quantity] of usage) {
            const ticket = b.show.tickets.find(t => t.id === id);
            if (!ticket || (ticket.quota != null && ticket.quota < quantity))
              throw new ApiError(409, "REVISION_CONFLICT", "请保留已售票种及已使用的配额 " + id);
          }
          const previous=toVenueDocument(parseJson<Plan>(old[0].map_json));
          const describe=(d: typeof doc) => {
            const positions=new Map<string,string>();
            for(const p of d.seats) positions.set(p.id,JSON.stringify([p.floorId,p.entityId,p.rowLabel,p.seatLabel,p.styleId,p.accessible,p.companion]));
            for(const p of d.entities) if(p.kind==="standing") positions.set(p.id,JSON.stringify([p.floorId,p.styleId,p.name]));
            return positions;
          };
          const before=describe(previous), after=describe(doc);
          const capacities=new Map(doc.entities.filter(e=>e.kind==="standing").map(e=>[e.id,e.capacity]));
          for(const row of used) {
            const id=String(row.place_id);
            if(row.locked>0 || !after.has(id) || before.get(id)!==after.get(id) ||
                (capacities.get(id)??1)<Number(row.sold)+Number(row.held))
              throw new ApiError(409,"REVISION_CONFLICT","请先释放临时锁，并保留已售和预留位置 "+id);
          }
        }
      }
      const startsAt = b.show.startsAt ? new Date(b.show.startsAt) : null;
      await conn.query(
        `INSERT INTO shows (show_id, plan_id, name, time_zone, starts_at, revision, map_json, show_json, stock_version)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
         ON DUPLICATE KEY UPDATE
           name = VALUES(name),
           time_zone = VALUES(time_zone),
           starts_at = VALUES(starts_at),
           revision = VALUES(revision),
           map_json = VALUES(map_json),
           show_json = VALUES(show_json),
           stock_version = stock_version + 1`,
        [
          b.show.id,
          planId,
          b.show.name,
          b.show.timeZone || "Asia/Shanghai",
          startsAt && !Number.isNaN(startsAt.getTime()) ? startsAt : null,
          updatedRev,
          JSON.stringify(b.map),
          JSON.stringify(b.show),
        ],
      );

      // Upsert inventory_places without wiping existing sold/held/locked counts
      for (const e of doc.entities) {
        if (e.kind !== "standing") continue;
        await conn.query(
          `INSERT INTO inventory_places (show_id, place_id, kind, capacity)
           VALUES (?, ?, 'standing', ?)
           ON DUPLICATE KEY UPDATE capacity = VALUES(capacity)`,
          [b.show.id, e.id, e.capacity ?? 100],
        );
      }
      for (const s of doc.seats) {
        await conn.query(
          `INSERT INTO inventory_places (show_id, place_id, kind, capacity)
           VALUES (?, ?, 'seat', 1)
           ON DUPLICATE KEY UPDATE capacity = 1`,
          [b.show.id, s.id],
        );
      }
    }

    return updatedRev;
  });

  return c.json({ ...body, revision: nextRev });
});
