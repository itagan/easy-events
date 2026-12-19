import { numberConflict, seats } from "@ep/venue-core";
import {
  findStandingOverlaps,
  toVenueDocument,
  type Plan,
} from "@ep/venue-model";
import { groupIssue } from "@ep/venue-model/performance";
import { priceOptions, type Show } from "./sales";

export interface Finding {
  message: string;
  floor: number;
  ids: string[];
  seat: boolean;
}

export function inspectShow(plan: Plan, show: Show) {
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
  const invalid = groupIssue(
    show.saleGroups,
    doc.seats.map((s) => s.id),
    show.limit,
  );
  if (invalid)
    findings.push({ message: invalid, floor: -1, ids: [], seat: false });
  return [...findings, ...missing.values()];
}
