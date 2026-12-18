import type { VenueDocument, VenueSeat } from "./document";

export interface StandingOverlapIssue {
  standingEntityId: string;
  standingName: string;
  floorId: string;
  seatCount: number;
  message: string;
}

export interface VenueEntitySummary {
  entityId: string;
  floorId: string;
  floorName: string;
  name: string;
  kind: "stand" | "standing";
  styleId: string;
  totalCount: number;
  representativePlaceId: string;
}

export interface ContiguousSeatOptions {
  floorId?: string;
  entityId?: string;
  styleId?: string;
  excludeAccessible?: boolean;
}

/**
 * Pure spatial overlap detector working on any VenueDocument (performance or meeting).
 * Checks whether any standing entity bounding box overlaps fixed seats on the same floor.
 */
export function findStandingOverlaps(
  doc: VenueDocument,
  seatRadius = 0.22,
): StandingOverlapIssue[] {
  const issues: StandingOverlapIssue[] = [];
  for (const entity of doc.entities) {
    if (entity.kind !== "standing") continue;
    const hw = Math.max(0.1, entity.width / 2);
    const hd = Math.max(0.1, entity.depth / 2);
    const cx = entity.position.x;
    const cz = entity.position.z;

    let seatCount = 0;
    for (const seat of doc.seats) {
      if (seat.floorId !== entity.floorId) continue;
      if (
        Math.abs(seat.position.x - cx) <= hw + seatRadius &&
        Math.abs(seat.position.z - cz) <= hd + seatRadius
      ) {
        seatCount++;
      }
    }
    if (seatCount > 0) {
      const standingName = entity.section || entity.name || "站区";
      issues.push({
        standingEntityId: entity.id,
        standingName,
        floorId: entity.floorId,
        seatCount,
        message: `站立区「${standingName}」与同楼层 ${seatCount} 个座位存在几何重叠`,
      });
    }
  }
  return issues;
}

/**
 * Summarizes seated stands/tables and standing zones for macro overview navigation
 * in both concert H5 (stand selector) and meeting H5 (table/area finder).
 */
export function summarizeVenueEntities(
  doc: VenueDocument,
): VenueEntitySummary[] {
  const floorNames = new Map(doc.floors.map((f) => [f.id, f.name]));
  const seatsByEntity = new Map<string, VenueSeat[]>();
  for (const s of doc.seats) {
    const list = seatsByEntity.get(s.entityId) ?? [];
    list.push(s);
    seatsByEntity.set(s.entityId, list);
  }

  const summaries: VenueEntitySummary[] = [];
  for (const entity of doc.entities) {
    if (entity.kind === "standing") {
      summaries.push({
        entityId: entity.id,
        floorId: entity.floorId,
        floorName: floorNames.get(entity.floorId) ?? entity.floorId,
        name: entity.section || entity.name || "站区",
        kind: "standing",
        styleId: entity.styleId ?? "",
        totalCount: entity.capacity ?? 100,
        representativePlaceId: entity.id,
      });
      continue;
    }

    const seats = seatsByEntity.get(entity.id);
    if (!seats?.length) continue;
    const mid = seats[Math.floor(seats.length / 2)];
    summaries.push({
      entityId: entity.id,
      floorId: entity.floorId,
      floorName: floorNames.get(entity.floorId) ?? entity.floorId,
      name: entity.section || entity.name || "看台",
      kind: "stand",
      styleId: mid.styleId ?? entity.styleId ?? "",
      totalCount: seats.length,
      representativePlaceId: mid.id,
    });
  }
  return summaries;
}

/**
 * Finds contiguous seats within the same entity/row/style, respecting aisles and column gaps,
 * ordered by proximity and centrality to the stage (negative Z axis).
 */
export function findContiguousSeats(
  doc: VenueDocument,
  count: number,
  isAvailable: (seat: VenueSeat) => boolean,
  options: ContiguousSeatOptions = {},
): VenueSeat[] {
  if (count < 1) return [];
  const excludeAccessible = options.excludeAccessible ?? true;
  const groups = new Map<string, VenueSeat[]>();

  for (const seat of doc.seats) {
    if (excludeAccessible && (seat.accessible || seat.companion)) continue;
    if (options.floorId && seat.floorId !== options.floorId) continue;
    if (options.entityId && seat.entityId !== options.entityId) continue;
    if (options.styleId && options.styleId !== "all" && seat.styleId !== options.styleId) {
      continue;
    }
    if (!isAvailable(seat)) continue;

    const key = `${seat.entityId}::${seat.rowLabel}::${seat.styleId ?? ""}`;
    const list = groups.get(key) ?? [];
    list.push(seat);
    groups.set(key, list);
  }

  let bestRun: VenueSeat[] = [];
  let bestScore = Number.POSITIVE_INFINITY;

  for (const row of groups.values()) {
    if (row.length < count) continue;
    row.sort((a, b) => (a.columnIndex ?? 0) - (b.columnIndex ?? 0));

    let run: VenueSeat[] = [];
    for (const cur of row) {
      if (run.length === 0) {
        run = [cur];
      } else {
        const prev = run[run.length - 1];
        const contiguous =
          !cur.aisleBefore &&
          prev.columnIndex !== undefined &&
          cur.columnIndex !== undefined &&
          cur.columnIndex - prev.columnIndex === 1;
        run = contiguous ? [...run, cur] : [cur];
      }

      if (run.length >= count) {
        const slice = run.slice(run.length - count);
        const avgZ = slice.reduce((s, p) => s + p.position.z, 0) / count;
        const avgAbsX =
          slice.reduce((s, p) => s + Math.abs(p.position.x), 0) / count;
        const score = avgZ + avgAbsX * 0.35;
        if (score < bestScore) {
          bestScore = score;
          bestRun = slice;
        }
      }
    }
  }

  return bestRun;
}
