import { ticketUsage } from "../quota";
import { groupIssue } from "@ep/scenarios/performance";
import { Hono } from "hono";
import type { RowDataPacket } from "mysql2/promise";
import { toVenueDocument, validateVenueDocument, diffVenueDocuments, type Plan } from "@itagan/venue-engine";
import { isVenueError } from "@itagan/venue-engine/scene";
import { requireAdmin } from "../auth";
import { getPool, parseJson, sweepExpiredLocks, withTx } from "../db";
import { ApiError } from "../errors";

import {
  loadShowPlaces,
  loadShowPricing,
  loadWireShow,
  syncShowSnapshot,
  syncVenuePlaces,
  type WireShow,
} from "../repo";
export type { WireShow } from "../repo";

export interface WireWorkspace {
  plan: Plan;
  revision: number;
  bindings: { map: Plan; show: WireShow }[];
}

/**
 * 校验场馆座位图并转换为标准 `VenueDocument`，失败时抛出 `ApiError`。
 *
 * @param plan 待校验的座位图方案
 * @returns 转换后的渲染文档
 */
function checkedDocument(plan: Plan) {
  try {
    const document = toVenueDocument(plan);
    const issue = validateVenueDocument(document);
    if (issue) throw new Error(issue);
    return document;
  } catch (error) {
    if (isVenueError(error)) {
      throw new ApiError(422, "VALIDATION_FAILED", error.message, {
        sdkErrorCode: error.code,
        ...(error.context ? { context: error.context } : {}),
      });
    }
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
    `SELECT layout_json, revision FROM workspaces WHERE plan_id = ?`,
    [planId],
  );
  if (!wsRows.length) {
    throw new ApiError(404, "NOT_FOUND", `未找到场馆 ${planId}`);
  }
  const [showRows] = await pool.query<RowDataPacket[]>(
    `SELECT show_id, layout_json FROM shows WHERE plan_id = ? ORDER BY starts_at IS NULL, starts_at ASC`,
    [planId],
  );
  const bindings: WireWorkspace["bindings"] = [];
  for (const s of showRows) {
    const show = await loadWireShow(pool, String(s.show_id));
    if (!show) continue;
    bindings.push({
      map: parseJson<Plan>(s.layout_json),
      show,
    });
  }
  const wire: WireWorkspace = {
    plan: parseJson<Plan>(wsRows[0].layout_json),
    revision: Number(wsRows[0].revision),
    bindings,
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
  const planDoc = checkedDocument(body.plan);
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
      `INSERT INTO workspaces (plan_id, name, layout_json, revision)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         name = VALUES(name),
         layout_json = VALUES(layout_json),
         revision = VALUES(revision)`,
      [planId, body.plan.name || planId, JSON.stringify(body.plan), updatedRev],
    );
    await syncVenuePlaces(conn, planId, planDoc);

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
        "SELECT plan_id, layout_json FROM shows WHERE show_id = ? FOR UPDATE",
        [b.show.id],
      );
      if (old.length) {
        if (old[0].plan_id !== planId)
          throw new ApiError(409, "REVISION_CONFLICT", "场次已关联其他场馆");
        await sweepExpiredLocks(conn, b.show.id);
        const [used] = await conn.query<RowDataPacket[]>(
          "SELECT place_id, locked, sold, held FROM inventory_places WHERE show_id = ? AND (sold > 0 OR held > 0 OR locked > 0) FOR UPDATE",
          [b.show.id],
        );
        if (used.length) {
          const usage = await ticketUsage(conn, b.show.id);
          for (const [id, quantity] of usage) {
            const ticket = b.show.tickets.find((t) => t.id === id);
            if (!ticket || (ticket.quota != null && ticket.quota < quantity))
              throw new ApiError(
                409,
                "REVISION_CONFLICT",
                "请保留已售票种及已使用的配额 " + id,
              );
          }
          /**
           * 与 PC 预检一致，纯坐标调整由宿主允许。SDK 负责识别已售席位变更与站区缩容，
           * 下方仍用数据库位置快照独立复核临时锁、预留、票价和容量。
           */
          const previous = checkedDocument(parseJson<Plan>(old[0].layout_json));
          const protectedIds = used.filter(row => Number(row.sold) > 0).map(row => String(row.place_id));
          const standing = new Set(previous.entities.filter(e => e.kind === "standing").map(e => e.id));
          const minimum = new Map<string, number>();
          for (const row of used) {
            const id = String(row.place_id);
            if (standing.has(id)) minimum.set(id, Number(row.sold) + Number(row.held));
          }
          const report = diffVenueDocuments(previous, doc, {
            protectedSeatIds: protectedIds.filter(id => !standing.has(id)),
            protectedEntityIds: protectedIds.filter(id => standing.has(id)),
            minEntityCapacity: minimum,
            ignoreMoved: true,
          });
          if (report.conflicts.length) {
            throw new ApiError(409, "REVISION_CONFLICT", "不能删除或改变已售位置，或缩减已占用站区", {
              placeIds: [...new Set(report.conflicts.map(item => item.id))],
            });
          }
          const prevPlaces = await loadShowPlaces(conn, b.show.id);
          const { placeBandMap: prevBands } = await loadShowPricing(conn, b.show.id);
          const before = new Map<string, string>();
          for (const p of prevPlaces) {
            const band = prevBands.get(p.placeId) ?? null;
            if (p.kind === "seat") {
              before.set(
                p.placeId,
                JSON.stringify([
                  p.floorId,
                  p.entityId,
                  p.rowLabel,
                  p.seatLabel,
                  band,
                  p.accessible,
                  p.companion,
                ]),
              );
            } else {
              before.set(p.placeId, JSON.stringify([p.floorId, band, p.name]));
            }
          }
          const after = new Map<string, string>();
          for (const p of doc.seats) {
            after.set(
              p.id,
              JSON.stringify([
                p.floorId,
                p.entityId,
                p.rowLabel,
                p.seatLabel,
                p.styleId ?? null,
                Boolean(p.accessible),
                Boolean(p.companion),
              ]),
            );
          }
          for (const p of doc.entities) {
            if (p.kind === "standing") {
              after.set(p.id, JSON.stringify([p.floorId, p.styleId ?? null, p.name]));
            }
          }
          const capacities = new Map(
            doc.entities.filter((e) => e.kind === "standing").map((e) => [e.id, e.capacity]),
          );
          for (const row of used) {
            const id = String(row.place_id);
            if (
              row.locked > 0 ||
              !after.has(id) ||
              before.get(id) !== after.get(id) ||
              (capacities.get(id) ?? 1) < Number(row.sold) + Number(row.held)
            )
              throw new ApiError(
                409,
                "REVISION_CONFLICT",
                "请先释放临时锁，并保留已售和预留位置 " + id,
              );
          }
        }
      }
      await syncShowSnapshot(conn, b.show.id, planId, b.map, doc, b.show, updatedRev);
    }

    return updatedRev;
  });

  return c.json({ ...body, revision: nextRev });
});
