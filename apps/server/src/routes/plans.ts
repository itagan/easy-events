import { Hono } from "hono";
import type { RowDataPacket } from "mysql2/promise";
import type { Plan } from "@itagan/venue-engine";
import { requireAdmin } from "../auth";
import { getPool, parseJson, withTx } from "../db";
import { ApiError } from "../errors";
import {
  loadPlanVersions,
  publishPlanVersionInTx,
  requirePlanVersion,
  savePlanDraftInTx,
} from "../repo";

/**
 * 座位设计器专属路由（Bounded Context 1）：
 * 仅负责场馆草稿保存、不可变图纸版本定版与查询，对场次、库存和订单完全零依赖。
 */
export const plansRoute = new Hono();

plansRoute.get("/", async (c) => {
  requireAdmin(c);
  const limit = Math.min(100, Math.max(1, Number(c.req.query("limit") || 20)));
  const [rows] = await getPool().query<RowDataPacket[]>(
    `SELECT plan_id, name, draft_revision, latest_version_no,
            seat_count, standing_capacity, disabled_count, updated_at
     FROM venue_plans
     ORDER BY updated_at DESC, plan_id ASC
     LIMIT ?`,
    [limit],
  );
  return c.json({
    items: rows.map((r) => ({
      id: String(r.plan_id),
      name: String(r.name),
      draftRevision: Number(r.draft_revision),
      latestVersionNo: Number(r.latest_version_no),
      seatCount: Number(r.seat_count),
      standingCapacity: Number(r.standing_capacity),
      disabledCount: Number(r.disabled_count),
      updatedAt: new Date(r.updated_at).toISOString(),
    })),
    nextCursor: null,
  });
});

plansRoute.get("/:planId", async (c) => {
  requireAdmin(c);
  const planId = c.req.param("planId");
  const pool = getPool();
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT draft_layout_json, draft_revision, latest_version_no
     FROM venue_plans WHERE plan_id = ?`,
    [planId],
  );
  if (!rows.length) {
    throw new ApiError(404, "NOT_FOUND", `未找到场馆设计图 ${planId}`);
  }
  const versions = await loadPlanVersions(pool, planId);
  return c.json({
    draftRevision: Number(rows[0].draft_revision),
    latestVersionNo: Number(rows[0].latest_version_no),
    plan: parseJson<Plan>(rows[0].draft_layout_json),
    versions,
  });
});

plansRoute.put("/:planId", async (c) => {
  requireAdmin(c);
  const planId = c.req.param("planId");
  const body = (await c.req.json()) as {
    plan: Plan;
    draftRevision: number;
  };

  if (!body?.plan || body.plan.id !== planId) {
    throw new ApiError(422, "VALIDATION_FAILED", "路径 planId 与正文 plan.id 不一致");
  }
  const clientRev = Number(body.draftRevision ?? -1);
  if (!Number.isInteger(clientRev) || clientRev < 0) {
    throw new ApiError(422, "VALIDATION_FAILED", "draftRevision 无效");
  }

  const result = await withTx(async (conn) => {
    const saved = await savePlanDraftInTx(conn, body.plan, clientRev);
    const versions = await loadPlanVersions(conn, planId);
    return {
      draftRevision: saved.draftRevision,
      latestVersionNo: saved.latestVersionNo,
      plan: body.plan,
      versions,
    };
  });

  return c.json(result);
});

plansRoute.post("/:planId/versions", async (c) => {
  requireAdmin(c);
  const planId = c.req.param("planId");
  const body = (await c.req.json()) as {
    draftRevision: number;
    label?: string;
  };

  const clientRev = Number(body?.draftRevision ?? 0);
  if (!Number.isInteger(clientRev) || clientRev < 1) {
    throw new ApiError(422, "VALIDATION_FAILED", "请提供有效的草稿版本号 draftRevision");
  }

  const version = await withTx((conn) =>
    publishPlanVersionInTx(conn, planId, clientRev, body.label),
  );
  return c.json(version, 201);
});

plansRoute.get("/:planId/versions/:versionNo", async (c) => {
  requireAdmin(c);
  const planId = c.req.param("planId");
  const versionNo = Number(c.req.param("versionNo"));
  if (!Number.isInteger(versionNo) || versionNo < 1) {
    throw new ApiError(400, "INVALID_REQUEST", "版本号 versionNo 无效");
  }
  const { plan, summary } = await requirePlanVersion(getPool(), planId, versionNo);
  return c.json({
    ...summary,
    plan,
  });
});
