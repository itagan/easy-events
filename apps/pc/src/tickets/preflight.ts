import { numberConflict } from "@itagan/venue-engine/core";
import { seats } from "@itagan/venue-engine/layout";
import { findStandingOverlaps, toVenueDocument, type Plan } from "@itagan/venue-engine";
import { checkClearance, toSpatialVolumes } from "@itagan/venue-engine/scene";
import { groupProblems } from "@ep/scenarios/performance";
import { analyzeFloorSightlines } from "@ep/scenarios/sightlines";
import { priceOptions, type Show } from "./sales";

const ENTITY_KIND_LABELS: Record<string, string> = {
  stage: "舞台",
  standing: "站立区",
  aisle: "通道",
  table: "桌台",
  wall: "墙体",
  obstacle: "障碍物",
  barrier: "护栏",
  pillar: "立柱",
  door: "出入口",
  exit: "安全出口",
  booth: "展位",
  av: "音视频设备",
  boundary: "边界",
  text: "文本标注",
  rows: "座位区",
  seating: "座位区",
};

/**
 * 根据实体类型获取预检提示中使用的默认中文名称。
 *
 * @param kind 场馆实体类型标识
 * @returns 中文 fallback 名称
 */
function entityFallbackName(kind?: string): string {
  return (kind && ENTITY_KIND_LABELS[kind]) || "未命名物体";
}

export interface Finding {
  message: string;
  floor: number;
  ids: string[];
  seat: boolean;
  blocking?: boolean;
}

export interface InspectShowOptions {
  /** 可选：启用实体水平净距检查的最小净距阈值（单位：米），仅输出非阻塞提示。 */
  minClearanceMeters?: number;
}

/**
 * 在导出或发布场次前对座位图与票务规则执行完整性预检。
 *
 * @param plan 待校验的场馆座位图
 * @param show 待校验的场次售票配置
 * @returns 发现的问题清单（含阻塞项与可定位坐标信息）
 */
export function inspectShow(plan: Plan, show: Show, options?: InspectShowOptions) {
  const doc = toVenueDocument(plan);
  const findings: Finding[] = [];
  for (const issue of findStandingOverlaps(doc)) {
    findings.push({
      message: issue.message,
      floor: plan.areas.findIndex((a) => a.id === issue.floorId),
      ids: [issue.standingEntityId],
      seat: false,
    });
  }
  for (const [floor, a] of plan.areas.entries()) {
    const pair = numberConflict(
      a.name,
      a.blocks.map((b) => ({ b, list: seats(b) })),
    );
    if (pair)
      findings.push({
        message: "座号重复 · " + pair.label,
        floor,
        ids: pair.ids,
        seat: true,
      });
  }
  const priced = new Set(
    plan.bands.filter((b) => priceOptions(show, b.id).length).map((b) => b.id),
  );
  const missing = new Map<string, Finding>();
  for (const p of [
    ...doc.seats,
    ...doc.entities.filter((e) => e.kind === "standing"),
  ]) {
    const isSeat = "entityId" in p;
    if (!p.styleId) {
      if (!isSeat) {
        findings.push({
          message: `站立区「${p.name?.trim() || "未命名站区"}」未分配价位区，买方端将不可选`,
          floor: plan.areas.findIndex((a) => a.id === p.floorId),
          ids: [p.id],
          seat: false,
        });
      }
      continue;
    }
    if (priced.has(p.styleId) || missing.has(p.styleId)) continue;
    const band = plan.bands.find((b) => b.id === p.styleId);
    const bandLabel = band?.name ?? p.styleId;
    missing.set(p.styleId, {
      message: isSeat
        ? `${bandLabel} 未关联票种`
        : `${bandLabel}（含站立区）未关联票种，买方端将不可选`,
      floor: plan.areas.findIndex((a) => a.id === p.floorId),
      ids: [p.id],
      seat: isSeat,
    });
  }
  if (show.saleGroups !== undefined) {
    const floorBySeat = new Map(doc.seats.map((s) => [s.id, s.floorId]));
    const problems = groupProblems(
      show.saleGroups,
      floorBySeat.keys(),
      show.limit,
    );
    for (const problem of problems) {
      if (!problem.members.length) {
        findings.push({
          message: problem.message,
          floor: -1,
          ids: [],
          seat: false,
          blocking: true,
        });
        continue;
      }
      const byFloor = new Map<string, string[]>();
      for (const id of problem.members) {
        const key = floorBySeat.get(id)!;
        const list = byFloor.get(key) ?? [];
        list.push(id);
        byFloor.set(key, list);
      }
      for (const [key, ids] of byFloor) {
        const floor = plan.areas.findIndex((a) => a.id === key);
        findings.push({
          message:
            problem.message +
            " · " +
            plan.areas[floor].name +
            " 可定位 " +
            ids.length +
            " 座",
          floor,
          ids,
          seat: true,
          blocking: true,
        });
      }
    }
  }
  if (options?.minClearanceMeters != null && options.minClearanceMeters > 0) {
    const entityById = new Map(doc.entities.map((e) => [e.id, e]));
    const bandNameById = new Map(plan.bands.map((b) => [b.id, b.name]));
    const formatEntityLabel = (e?: (typeof doc.entities)[number]) => {
      const base = e?.name?.trim() || entityFallbackName(e?.kind);
      const band = e?.styleId ? bandNameById.get(e.styleId) : undefined;
      return band ? `${base}（${band}）` : base;
    };
    const volumes = toSpatialVolumes(doc.entities);
    const clearanceIssues = checkClearance(volumes, options.minClearanceMeters);
    for (const issue of clearanceIssues) {
      const a = entityById.get(issue.aId);
      const b = entityById.get(issue.bId);
      const floor = plan.areas.findIndex((area) => area.id === (issue.floorId ?? a?.floorId));
      const aName = formatEntityLabel(a);
      const bName = formatEntityLabel(b);
      findings.push({
        message: `净距提示 · ${aName} 与 ${bName} 间距 ${issue.gap.toFixed(2)}m（建议 ≥ ${issue.minGap.toFixed(2)}m）`,
        floor,
        ids: [issue.aId, issue.bId],
        seat: false,
        blocking: false,
      });
    }
  }
  for (const [floorIdx, area] of plan.areas.entries()) {
    const sightReport = analyzeFloorSightlines(plan, floorIdx);
    if (!sightReport.occludedSeats.length) continue;
    const noteBySeat = new Map<string, string>();
    for (const b of area.blocks) {
      for (const s of seats(b)) {
        noteBySeat.set(s.id, s.note ?? "");
      }
    }
    const unmarked = sightReport.occludedSeats.filter(
      (o) => !/视线|遮挡/.test(noteBySeat.get(o.seatId) ?? ""),
    );
    if (unmarked.length > 0) {
      const blockers = [...new Set(unmarked.map((u) => u.blockerName))].join("、");
      findings.push({
        message: `视线提示 · ${area.name} 有 ${unmarked.length} 个座位被「${blockers}」遮挡，建议标记视线受限说明或设特惠价`,
        floor: floorIdx,
        ids: unmarked.map((u) => u.seatId),
        seat: true,
        blocking: false,
      });
    }
  }
  return [...findings, ...missing.values()];
}
