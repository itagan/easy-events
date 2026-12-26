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

/**
 * 检查所选座位集合是否会在同排同价位连续区间中留下单个孤立空座，并返回首个被孤立的座位。
 *
 * @param seats 当前可售物理座位列表（按排与列有序）
 * @returns 接收已选座位 ID 集合并返回首个孤立座位（或 null）的校验函数
 */
export function findOrphanSeat(seats: readonly PhysicalSeat[]) {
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
  return (ids: readonly string[]): PhysicalSeat | null => {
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
      const stranded = r.find(
        (p, i) =>
          !selected.has(p.id) &&
          (!i || selected.has(r[i - 1].id)) &&
          (i === r.length - 1 || selected.has(r[i + 1].id)),
      );
      if (stranded) return stranded;
    }
    return null;
  };
}

export function orphanChecker(seats: readonly PhysicalSeat[]) {
  const check = findOrphanSeat(seats);
  return (ids: readonly string[]) => check(ids) !== null;
}

/** An omitted group is sold as individual seats. A purchase always locks seat IDs. */
export interface SaleGroup {
  name: string;
  mode: "whole" | "mixed";
  members: string[];
}

export interface GroupProblem {
  message: string;
  members: string[];
}

export function groupProblems(
  groups: readonly SaleGroup[] | undefined,
  seats: Iterable<string>,
  limit: number | null,
): GroupProblem[] {
  if (groups === undefined) return [];
  if (!Array.isArray(groups)) return [{ message: "组合配置无效", members: [] }];
  const available = new Set(seats);
  const used = new Set<string>();
  const problems: GroupProblem[] = [];
  for (const [index, group] of groups.entries()) {
    const members: string[] = Array.isArray(group?.members)
      ? group.members
      : [];
    const valid = new Set<string>();
    const name = typeof group?.name === "string" ? group.name.trim() : "";
    let message = "";
    if (
      !name ||
      !["whole", "mixed"].includes(group?.mode) ||
      members.length < 2
    )
      message = "第 " + (index + 1) + " 组的组合名称、模式或成员无效";
    else if (limit !== null && members.length > limit)
      message = name + " 人数超过场次限购，请调整限购或组合";
    for (const id of members) {
      if (!available.has(id) || used.has(id))
        message ||= name + " 含重复或失效座位 " + id;
      if (available.has(id)) valid.add(id);
      used.add(id);
    }
    if (message) problems.push({ message, members: [...valid] });
  }
  return problems;
}

export function groupIssue(
  groups: readonly SaleGroup[] | undefined,
  seats: Iterable<string>,
  limit: number | null,
) {
  return groupProblems(groups, seats, limit)[0]?.message;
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

/** Build once per floor. All coordinates are in metres.
 * Optional targetIds restricts distance calculation to matching stage objects
 * on this floor, falling back to all floor stages when none match. */
export function stageMetric(
  objects: readonly {
    id?: string;
    kind: string;
    name: string;
    objectType?: string;
    x: number;
    z: number;
  }[],
  targetIds?: readonly string[],
) {
  const allStages = objects.filter(
    (b) =>
      b.kind === "stage" &&
      (b.objectType === "舞台" || (!b.objectType && b.name.includes("舞台"))),
  );
  const targets =
    targetIds && targetIds.length
      ? allStages.filter((b) => b.id !== undefined && targetIds.includes(b.id))
      : [];
  const stages = targets.length ? targets : allStages;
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
