import type { RowDataPacket } from "mysql2/promise";
import type { VenueDocument } from "@itagan/venue-engine";
import { ApiError } from "../errors";
import type { ShowPlaceRow, ShowStatus, WireTicket } from "../repo/types";

/**
 * 校验场次票种数组是否合法（ID 唯一、价格非负整数、限购与配额为正整数或 null）。
 *
 * @param tickets 待校验的票种数组
 */
export function assertValidTickets(
  tickets: WireTicket[] | undefined,
): asserts tickets is WireTicket[] {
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
 * 将数据库场次行映射为符合 OpenAPI 契约的场次摘要对象。
 *
 * @param r 数据库查询结果行
 * @returns 场次摘要 DTO
 */
export function mapShowSummary(r: RowDataPacket) {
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

/**
 * 归一化标签列表用于顺序无关且去重的变更比对。
 *
 * @param list 原始标签列表
 * @returns 排序去重后的规范键
 */
export function normalizeTagsJson(list: readonly string[]): string {
  return [...new Set(list)].sort().join("\0");
}

/** 图纸版本变更差异摘要 */
export interface VersionDiffSummary {
  added: number;
  removed: number;
  disabled: number;
  relabelled: number;
  bandChanged: number;
}

/** `diffVersionPlaces` 纯计算结果 */
export interface VersionPlaceDiffResult {
  summary: VersionDiffSummary;
  affectedSeatOrMetaIds: Set<string>;
}

/**
 * 计算旧版场次快照与新版渲染文档之间席位/站区的变更摘要及影响集合
 * （纯函数，便于无库单元测试直接覆盖）。
 *
 * @param prevPlaces 当前场次已固化的席位快照
 * @param prevPlaceBandMap 当前场次生效的 `placeId -> bandId` 映射
 * @param nextDoc 目标图纸版本的渲染文档
 * @param preserveBandOverrides 需保留的场次级价位覆盖映射
 * @returns 变更统计摘要与受影响位置 ID 集合
 */
export function diffVersionPlaces(
  prevPlaces: readonly ShowPlaceRow[],
  prevPlaceBandMap: ReadonlyMap<string, string>,
  nextDoc: VenueDocument,
  preserveBandOverrides: ReadonlyMap<string, string>,
): VersionPlaceDiffResult {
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

  const affectedSeatOrMetaIds = new Set<string>();
  for (const prev of prevPlaces) {
    const id = prev.placeId;
    const prevBand = prevPlaceBandMap.get(id) ?? null;

    if (prev.kind === "seat") {
      const next = nextSeatById.get(id);
      if (!next) {
        removed++;
        affectedSeatOrMetaIds.add(id);
        continue;
      }
      const nextDisabled = Boolean(next.disabled);
      if (prev.disabled !== nextDisabled && nextDisabled) {
        disabledChanged++;
        affectedSeatOrMetaIds.add(id);
      }
      const labelDiff =
        prev.floorId !== next.floorId ||
        (prev.rowLabel ?? "") !== (next.rowLabel ?? "") ||
        (prev.seatLabel ?? "") !== (next.seatLabel ?? "");
      if (labelDiff) {
        relabelled++;
        affectedSeatOrMetaIds.add(id);
      }
      const attrDiff =
        prev.accessible !== Boolean(next.accessible) ||
        prev.companion !== Boolean(next.companion) ||
        normalizeTagsJson(prev.tags) !== normalizeTagsJson(next.tags ?? []);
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

  return {
    summary: {
      added,
      removed,
      disabled: disabledChanged,
      relabelled,
      bandChanged,
    },
    affectedSeatOrMetaIds,
  };
}
