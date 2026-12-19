/** Seats must be in physical row order. Distances are metres. */
export interface PerformanceSeat {
  id: string;
  block: string;
  row: string | number;
  col: number;
  band: string;
  aisle: boolean;
  distance: number;
  index: string | number;
}

type PhysicalSeat = Omit<PerformanceSeat, "distance">;

function adjacent(a: PhysicalSeat | undefined, b: PhysicalSeat) {
  return (
    a &&
    a.block === b.block &&
    a.row === b.row &&
    a.band === b.band &&
    a.col + 1 === b.col &&
    !b.aisle
  );
}

export function bestRun<T extends PerformanceSeat>(
  seats: readonly T[],
  count: number,
  accept: (run: T[]) => boolean = () => true,
): T[] {
  if (!Number.isSafeInteger(count) || count < 1 || count > seats.length)
    return [];
  let best: T[] = [],
    cost = Infinity,
    start = 0,
    sum = 0;
  for (let i = 0; i < seats.length; i++) {
    const seat = seats[i];
    if (!adjacent(seats[i - 1], seat)) {
      start = i;
      sum = 0;
    }
    sum += seat.distance;
    if (i - start + 1 > count) sum -= seats[start++].distance;
    if (i - start + 1 !== count) continue;
    const score = Math.round(sum * 1e6);
    if (
      score > cost ||
      (score === cost && best.length && seats[start].id >= best[0].id)
    )
      continue;
    const run = seats.slice(start, i + 1);
    if (accept(run)) {
      best = run;
      cost = score;
    }
  }
  return best;
}

export function orphanChecker(seats: readonly PhysicalSeat[]) {
  const runs: PhysicalSeat[][] = [];
  let run: PhysicalSeat[] = [];
  for (const seat of seats) {
    if (!adjacent(run.at(-1), seat)) {
      run = [];
      runs.push(run);
    }
    run.push(seat);
  }
  const bySeat = new Map<string, PhysicalSeat[]>(),
    lengths = new Map<string, Set<number>>();
  const group = (p: PhysicalSeat) => JSON.stringify([p.index, p.band]);
  for (const r of runs) {
    for (const seat of r) bySeat.set(seat.id, r);
    const key = group(r[0]);
    if (!lengths.has(key)) lengths.set(key, new Set());
    lengths.get(key)!.add(r.length);
  }
  return (ids: readonly string[]) => {
    const selected = new Set(ids),
      sizes = new Map<string, number>();
    const affected = new Set<PhysicalSeat[]>();
    for (const id of selected) {
      const r = bySeat.get(id);
      if (!r) continue;
      affected.add(r);
      const key = group(r[0]);
      sizes.set(key, (sizes.get(key) ?? 0) + 1);
    }
    for (const r of affected) {
      const key = group(r[0]),
        n = sizes.get(key)!;
      if (
        r.length < 2 ||
        ![...lengths.get(key)!].some((len) => len === n || len >= n + 2)
      )
        continue;
      if (
        r.some(
          (p, i) =>
            !selected.has(p.id) &&
            (!i || selected.has(r[i - 1].id)) &&
            (i === r.length - 1 || selected.has(r[i + 1].id)),
        )
      )
        return true;
    }
    return false;
  };
}

/** An omitted group is sold as individual seats. A purchase always locks seat IDs. */
export interface SaleGroup {
  name: string;
  mode: "whole" | "mixed";
  members: string[];
}

export function groupIssue(
  groups: readonly SaleGroup[] | undefined,
  seats: Iterable<string>,
  limit: number | null,
) {
  if (groups === undefined) return;
  if (!Array.isArray(groups)) return "组合配置无效";
  const available = new Set(seats);
  for (const g of groups) {
    if (
      !g ||
      typeof g.name !== "string" ||
      !g.name.trim() ||
      !["whole", "mixed"].includes(g.mode) ||
      !Array.isArray(g.members) ||
      g.members.length < 2
    )
      return "组合名称、模式或成员无效";
    if (limit !== null && g.members.length > limit)
      return g.name + " 人数超过场次限购，请调整限购或组合";
    for (const id of g.members)
      if (!available.delete(id)) return g.name + " 含重复或失效座位 " + id;
  }
}

export function incompleteGroup(
  groups: readonly SaleGroup[] | undefined,
  selected: Iterable<string>,
) {
  if (!groups?.length) return;
  const ids = new Set(selected);
  for (const group of groups) {
    if (group.mode !== "whole") continue;
    const picked = group.members.filter((id) => ids.has(id)).length;
    if (picked && picked !== group.members.length)
      return group.name + " 仅支持整组购买";
  }
}

export function wholeSeatIds(groups: readonly SaleGroup[] | undefined) {
  return new Set(groups?.flatMap((g) => (g.mode === "whole" ? g.members : [])));
}

/** Build once per floor. All coordinates are in metres. */
export function stageMetric(
  objects: readonly {
    kind: string;
    name: string;
    objectType?: string;
    x: number;
    z: number;
  }[],
) {
  const stages = objects.filter(
    (b) =>
      b.kind === "stage" &&
      (b.objectType === "舞台" || (!b.objectType && b.name.includes("舞台"))),
  );
  return (x: number, z: number, localX: number, depth: number) => {
    let squared = stages.length ? Infinity : localX * localX + depth * depth;
    for (const t of stages) {
      const dx = x - t.x,
        dz = z - t.z;
      squared = Math.min(squared, dx * dx + dz * dz);
    }
    return Math.sqrt(squared);
  };
}

/** Maximum number of this ticket that the current order can contain.
 * Remaining quota excludes other orders and pending locks. */
export function ticketCapacity(
  ticket: { quota?: number | null; perOrder?: number | null },
  remaining?: number,
) {
  return Math.min(
    ticket.perOrder ?? Infinity,
    ticket.quota ?? Infinity,
    remaining ?? Infinity,
  );
}
