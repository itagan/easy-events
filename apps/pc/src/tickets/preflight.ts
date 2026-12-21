import { numberConflict, seats } from "@itagan/venue-engine/core";
import { findStandingOverlaps, toVenueDocument, type Plan } from "@itagan/venue-engine";
import { checkClearance, toSpatialVolumes } from "@itagan/venue-engine/scene";
import { groupProblems } from "@ep/scenarios/performance";
import { priceOptions, type Show } from "./sales";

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
    if (!p.styleId || priced.has(p.styleId) || missing.has(p.styleId)) continue;
    const band = plan.bands.find((b) => b.id === p.styleId);
    missing.set(p.styleId, {
      message: (band?.name ?? p.styleId) + " 未关联票种",
      floor: plan.areas.findIndex((a) => a.id === p.floorId),
      ids: [p.id],
      seat: "entityId" in p,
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
    // 2D Plan 投影实体不含 height，toSpatialVolumes 会产出 baseY === topY（height=0），
    // 当前 SDK checkClearance 会因垂直区间未相交而跳过；此处补齐最小 1m 虚拟高度以启用水平净距检查。
    const volumes = toSpatialVolumes(doc.entities).map((v) => {
      const baseY = v.baseY ?? 0;
      const topY = v.topY ?? baseY;
      return topY > baseY ? v : { ...v, baseY, topY: baseY + 1 };
    });
    const clearanceIssues = checkClearance(volumes, options.minClearanceMeters);
    for (const issue of clearanceIssues) {
      const a = entityById.get(issue.aId);
      const b = entityById.get(issue.bId);
      const floor = plan.areas.findIndex((area) => area.id === (issue.floorId ?? a?.floorId));
      const aName = a?.name || issue.aId;
      const bName = b?.name || issue.bId;
      findings.push({
        message: `净距提示 · ${aName} 与 ${bName} 间距 ${issue.gap.toFixed(2)}m（建议 ≥ ${issue.minGap.toFixed(2)}m）`,
        floor,
        ids: [issue.aId, issue.bId],
        seat: false,
        blocking: false,
      });
    }
  }
  return [...findings, ...missing.values()];
}
