import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import type { Plan, VenueDocument } from "@itagan/venue-engine";
import { parseJson } from "../db";
import { ApiError } from "../errors";
import {
  checkedVenueDocument,
  extractPlaceTuples,
  insertTuplesInChunks,
  sha256Hex,
  summarizeDocument,
} from "./document";
import type { PlanVersionSummary, Queryable } from "./types";

/**
 * 在设计域事务内保存座位图草稿并同步 `venue_plan_places`（绝不触碰任何场次或库存表）。
 *
 * @param conn 数据库事务连接
 * @param plan 座位图方案对象
 * @param expectedDraftRevision 客户端基线草稿版本号（新建传 0）
 * @returns 更新后的草稿版本号与最新定版号
 */
export async function savePlanDraftInTx(
  conn: PoolConnection,
  plan: Plan,
  expectedDraftRevision: number,
): Promise<{ draftRevision: number; latestVersionNo: number }> {
  const doc = checkedVenueDocument(plan);
  const metrics = summarizeDocument(doc);
  const [existing] = await conn.query<RowDataPacket[]>(
    `SELECT draft_revision, latest_version_no FROM venue_plans WHERE plan_id = ? FOR UPDATE`,
    [plan.id],
  );
  const currentRev = existing.length ? Number(existing[0].draft_revision) : 0;
  const latestVersionNo = existing.length ? Number(existing[0].latest_version_no) : 0;
  if (expectedDraftRevision !== currentRev) {
    throw new ApiError(
      409,
      "REVISION_CONFLICT",
      "设计草稿已被其他会话更新，请刷新后重试",
      ...(currentRev > 0 ? [{ currentRevision: currentRev }] : []),
    );
  }

  const nextRev = currentRev + 1;
  await conn.query(
    `INSERT INTO venue_plans (
       plan_id, name, draft_layout_json, draft_revision, latest_version_no,
       seat_count, standing_capacity, disabled_count
     ) VALUES (?, ?, ?, ?, 0, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       name = VALUES(name),
       draft_layout_json = VALUES(draft_layout_json),
       draft_revision = VALUES(draft_revision),
       seat_count = VALUES(seat_count),
       standing_capacity = VALUES(standing_capacity),
       disabled_count = VALUES(disabled_count)`,
    [
      plan.id,
      plan.name || plan.id,
      JSON.stringify(plan),
      nextRev,
      metrics.seatCount,
      metrics.standingCapacity,
      metrics.disabledCount,
    ],
  );

  const tuples = extractPlaceTuples(plan.id, plan, doc);
  await conn.query(`DELETE FROM venue_plan_places WHERE plan_id = ?`, [plan.id]);
  if (tuples.length > 0) {
    await insertTuplesInChunks(
      conn,
      `INSERT INTO venue_plan_places (
        plan_id, place_id, kind, floor_id, floor_name, entity_id, section_name, name,
        row_label, seat_label, row_index, column_index,
        aisle_before, \`accessible\`, companion, disabled, tags_json, capacity
      ) VALUES ?`,
      tuples,
    );
  }

  return { draftRevision: nextRev, latestVersionNo };
}

/**
 * 在设计域事务内从当前草稿定版生成一条不可变 `venue_plan_versions` 记录。
 *
 * @param conn 数据库事务连接
 * @param planId 场馆 ID
 * @param expectedDraftRevision 期望的当前草稿版本号
 * @param label 可选版本备注标签
 * @returns 新生成的不可变版本摘要
 */
export async function publishPlanVersionInTx(
  conn: PoolConnection,
  planId: string,
  expectedDraftRevision: number,
  label?: string,
): Promise<PlanVersionSummary> {
  const [rows] = await conn.query<RowDataPacket[]>(
    `SELECT draft_layout_json, draft_revision, latest_version_no
     FROM venue_plans WHERE plan_id = ? FOR UPDATE`,
    [planId],
  );
  if (!rows.length) {
    throw new ApiError(404, "NOT_FOUND", `未找到场馆草稿 ${planId}`);
  }
  const currentRev = Number(rows[0].draft_revision);
  if (expectedDraftRevision !== currentRev) {
    throw new ApiError(
      409,
      "REVISION_CONFLICT",
      "草稿有未同步更新，请先刷新确认后再发布版本",
      { currentRevision: currentRev },
    );
  }

  const plan = parseJson<Plan>(rows[0].draft_layout_json);
  const doc = checkedVenueDocument(plan);
  const metrics = summarizeDocument(doc);
  const serialized = JSON.stringify(plan);
  const checksum = sha256Hex(serialized);
  const versionNo = Number(rows[0].latest_version_no) + 1;
  const createdAt = new Date();
  const cleanLabel = label?.trim() || null;

  await conn.query(
    `INSERT INTO venue_plan_versions (
       plan_id, version_no, label, layout_json,
       seat_count, standing_capacity, disabled_count, checksum, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      planId,
      versionNo,
      cleanLabel,
      serialized,
      metrics.seatCount,
      metrics.standingCapacity,
      metrics.disabledCount,
      checksum,
      createdAt,
    ],
  );
  await conn.query(
    `UPDATE venue_plans SET latest_version_no = ? WHERE plan_id = ?`,
    [versionNo, planId],
  );

  return {
    planId,
    versionNo,
    ...(cleanLabel ? { label: cleanLabel } : {}),
    seatCount: metrics.seatCount,
    standingCapacity: metrics.standingCapacity,
    disabledCount: metrics.disabledCount,
    createdAt: createdAt.toISOString(),
  };
}

/**
 * 加载某场馆的全部已发布不可变版本摘要列表（按版本号倒序）。
 *
 * @param db 连接池或事务连接
 * @param planId 场馆 ID
 * @returns 版本摘要列表
 */
export async function loadPlanVersions(
  db: Queryable,
  planId: string,
): Promise<PlanVersionSummary[]> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT plan_id, version_no, label, seat_count, standing_capacity, disabled_count, created_at
     FROM venue_plan_versions
     WHERE plan_id = ?
     ORDER BY version_no DESC`,
    [planId],
  );
  return rows.map((r) => ({
    planId: String(r.plan_id),
    versionNo: Number(r.version_no),
    ...(r.label != null ? { label: String(r.label) } : {}),
    seatCount: Number(r.seat_count),
    standingCapacity: Number(r.standing_capacity),
    disabledCount: Number(r.disabled_count),
    createdAt: new Date(r.created_at).toISOString(),
  }));
}

/**
 * 读取指定不可变图纸版本，不存在时抛出 404。
 *
 * @param db 连接池或事务连接
 * @param planId 场馆 ID
 * @param versionNo 版本号
 * @returns 原始方案、校验后的渲染文档及版本摘要
 */
export async function requirePlanVersion(
  db: Queryable,
  planId: string,
  versionNo: number,
): Promise<{ plan: Plan; doc: VenueDocument; summary: PlanVersionSummary }> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT plan_id, version_no, label, layout_json, seat_count, standing_capacity, disabled_count, created_at
     FROM venue_plan_versions
     WHERE plan_id = ? AND version_no = ?`,
    [planId, versionNo],
  );
  if (!rows.length) {
    throw new ApiError(
      404,
      "NOT_FOUND",
      `未找到场馆 ${planId} 的座位图版本 v${versionNo}`,
    );
  }
  const r = rows[0];
  const plan = parseJson<Plan>(r.layout_json);
  const doc = checkedVenueDocument(plan);
  return {
    plan,
    doc,
    summary: {
      planId: String(r.plan_id),
      versionNo: Number(r.version_no),
      ...(r.label != null ? { label: String(r.label) } : {}),
      seatCount: Number(r.seat_count),
      standingCapacity: Number(r.standing_capacity),
      disabledCount: Number(r.disabled_count),
      createdAt: new Date(r.created_at).toISOString(),
    },
  };
}
