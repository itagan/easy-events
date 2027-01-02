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

/**
 * 场次推荐与画布辅助的场景模式：
 * - `auto`：按本层是否含「银幕」或「延伸台/控台」自动识别；
 * - `cinema`：影院黄金观影位推荐（约 62% 厅深 + 银幕中轴优先，避开前排仰头区）；
 * - `concert`：演唱会前排优先（主舞台 + 延伸台最近距离优先）；
 * - `theater`：话剧/剧场（近主舞台优先，H5 默认采用原生圆形座位风格）；
 * - `general`：通用剧场/会务（主舞台欧氏距离优先）。
 */
export type SceneMode = "auto" | "concert" | "cinema" | "theater" | "general";

/** 参与焦点识别与场景评分的场地物体摘要 */
export interface SceneFocalObject {
  id?: string;
  kind: string;
  name: string;
  objectType?: string;
  x: number;
  z: number;
  w?: number;
  h?: number;
  rotation?: number;
}

/**
 * 判断物体是否为影院银幕（精确匹配 `objectType === "银幕"`，或在无 `objectType` 时匹配银幕/巨幕命名）。
 *
 * @param b 场地物体摘要
 * @returns 是否为银幕焦点
 */
export function isCinemaScreenObject(
  b: Pick<SceneFocalObject, "kind" | "name" | "objectType">,
): boolean {
  return (
    b.kind === "stage" &&
    (b.objectType === "银幕" ||
      (!b.objectType && /银幕|荧幕|巨幕/.test(b.name)))
  );
}

/**
 * 判断物体是否为演出主舞台或延伸台。
 *
 * @param b 场地物体摘要
 * @param includeCatwalk 是否同时将「延伸台」纳入舞台焦点
 * @returns 是否为舞台焦点
 */
export function isStageFocalObject(
  b: Pick<SceneFocalObject, "kind" | "name" | "objectType">,
  includeCatwalk = false,
): boolean {
  if (b.kind !== "stage") return false;
  if (b.objectType === "舞台") return true;
  if (includeCatwalk && b.objectType === "延伸台") return true;
  return !b.objectType && b.name.includes("舞台");
}

/**
 * 根据显式配置的场景模式与当前楼层物体列表，解析最终生效的场景推荐模式。
 *
 * @param mode 配置的场景模式（缺省按 `auto` 处理）
 * @param objects 当前楼层物体摘要列表
 * @returns 生效的具体场景模式（`cinema` | `concert` | `general`）
 */
export function resolveEffectiveSceneMode(
  mode: SceneMode | undefined,
  objects: readonly Pick<SceneFocalObject, "kind" | "name" | "objectType">[],
): Exclude<SceneMode, "auto"> {
  if (mode && mode !== "auto") return mode;
  if (objects.some((b) => isCinemaScreenObject(b))) return "cinema";
  if (
    objects.some(
      (b) =>
        b.kind === "stage" &&
        (b.objectType === "延伸台" || b.objectType === "控台"),
    )
  ) {
    return "concert";
  }
  return "general";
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
  const allStages = objects.filter((b) => isStageFocalObject(b, false));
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

/** 供影院画布引导层和推荐算法共享的银幕黄金观影区几何描述（米制世界坐标） */
export interface CinemaSweetSpotGuide {
  /** 银幕中心坐标（米） */
  screenCenter: { x: number; z: number };
  /** 从银幕指向观众席纵深的单位法向量 */
  depthAxis: { x: number; z: number };
  /** 垂直于纵深轴的横向单位向量 */
  lateralAxis: { x: number; z: number };
  /** 黄金观影区中心坐标（米） */
  sweetCenter: { x: number; z: number };
  /** 黄金观影区覆盖深度区间（距银幕米数） */
  sweetDepthRange: [number, number];
  /** 黄金观影区横向半宽（米） */
  sweetHalfWidth: number;
  /** 中轴线终点坐标（米） */
  axisEnd: { x: number; z: number };
  /** 来源于手动编辑的空间参考区时保留其 ID 与样式 */
  featureId?: string;
  /** 可选不规则多边形顶点（米制世界坐标，来自可拖拽顶点的 boundary 实体） */
  polygon?: { x: number; z: number }[];
  /** 可选覆盖样式（来自 VenueSpatialFeature.style 或 boundary.color） */
  style?: {
    fill?: string;
    fillAlpha?: number;
    stroke?: string;
    strokeWidth?: number;
    strokeAlpha?: number;
    dashed?: boolean;
    dashPx?: number;
    gapPx?: number;
  };
  /** 标识是否为手动创建的参考区/多边形覆盖结果 */
  source?: "auto" | "feature" | "polygon";
}

/** 与 SDK VenueEntity(kind: "boundary") 兼容的轻量多边形边界描述 */
export interface SweetSpotBoundaryLike {
  /** 实体 ID */
  id: string;
  /** 所属楼层 ID */
  floorId: string;
  /** 实体类型 */
  kind: string;
  /** 实体名称 */
  name: string;
  /** 外观扩展信息 */
  appearance?: {
    objectType?: string;
    color?: string;
  };
  /** 世界米制轮廓顶点 */
  outline?: readonly { x: number; y?: number; z: number }[];
}

/**
 * 射线法判断点是否落在闭合多边形内部（支持任意凹/凸不规则多边形）。
 *
 * @param x 待检点 X 坐标（米）
 * @param z 待检点 Z 坐标（米）
 * @param polygon 闭合多边形顶点列表
 * @returns 点在多边形内部时返回 `true`
 */
export function pointInPolygon(
  x: number,
  z: number,
  polygon: readonly { x: number; z: number }[],
): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x;
    const zi = polygon[i].z;
    const xj = polygon[j].x;
    const zj = polygon[j].z;
    const intersect =
      zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * 判断 `boundary` 实体是否被标记为影院「黄金观影区」。
 *
 * @param entity 场馆实体
 * @returns 是黄金观影区多边形则返回 `true`
 */
export function isSweetSpotBoundary(entity: SweetSpotBoundaryLike): boolean {
  return (
    entity.kind === "boundary" &&
    entity.appearance?.objectType === "sweet-spot" &&
    Boolean(entity.outline && entity.outline.length >= 3)
  );
}

/** 与 SDK VenueSpatialFeature 结构兼容的轻量输入接口 */
export interface SpatialFeatureLike {
  /** 参考区唯一 ID */
  id: string;
  /** 所属楼层 ID */
  floorId: string;
  /** 语义角色 */
  role: "boundary" | "zone" | "obstacle" | "corridor" | "entrance" | "exit";
  /** 名称（含「观影」或「sweet」视为黄金观影区覆盖） */
  name: string;
  /** 世界米制中心坐标 */
  position: { x: number; y: number; z: number };
  /** 顺时针旋转角（度） */
  rotation: number;
  /** 宽度（米） */
  width: number;
  /** 纵深（米） */
  depth: number;
  /** 是否锁定防误触 */
  locked?: boolean;
  /** 视觉样式 */
  style?: CinemaSweetSpotGuide["style"];
}

/**
 * 判断空间参考区是否标记为影院「黄金观影区」。
 *
 * @param feature 待检测的空间参考区
 * @returns 若属于黄金观影区覆盖则返回 `true`
 */
export function isSweetSpotFeature(feature: SpatialFeatureLike): boolean {
  if (feature.role !== "zone") return false;
  const name = feature.name.trim().toLowerCase();
  return (
    name.includes("观影") ||
    name.includes("黄金") ||
    name.includes("sweet") ||
    feature.id.startsWith("sweet-spot-")
  );
}

/**
 * 将黄金观影区引导几何转换为 SDK 原生 `VenueSpatialFeature`（默认锁定防误触）。
 *
 * @param floorId 所属楼层 ID
 * @param guide 自动或自定义观影区几何
 * @param options 可选覆盖 ID、名称与锁定状态
 * @returns 不含或含 id 的空间参考区对象
 */
export function guideToSpatialFeature(
  floorId: string,
  guide: CinemaSweetSpotGuide,
  options?: { id?: string; name?: string; locked?: boolean },
): SpatialFeatureLike {
  const [dMin, dMax] = guide.sweetDepthRange;
  const midDepth = (dMin + dMax) / 2;
  const cx = guide.screenCenter.x + guide.depthAxis.x * midDepth;
  const cz = guide.screenCenter.z + guide.depthAxis.z * midDepth;
  const rotation =
    (Math.atan2(guide.lateralAxis.z, guide.lateralAxis.x) * 180) / Math.PI;
  return {
    id: options?.id ?? `sweet-spot-${floorId}`,
    floorId,
    role: "zone",
    name: options?.name ?? "黄金观影区",
    position: { x: cx, y: 0, z: cz },
    rotation,
    width: Math.max(0.5, guide.sweetHalfWidth * 2),
    depth: Math.max(0.5, dMax - dMin),
    locked: options?.locked ?? true,
    style: guide.style ?? {
      fill: "#f43f5e",
      fillAlpha: 0.04,
      stroke: "#f43f5e",
      strokeWidth: 1.4,
      strokeAlpha: 0.68,
      dashed: true,
      dashPx: 7,
      gapPx: 5,
    },
  };
}

/**
 * 将手动编辑的黄金观影区 `VenueSpatialFeature` 解析为统一渲染与推荐引导几何。
 *
 * @param feature 黄金观影区参考区
 * @param baseGuide 可选的基础自动引导（用于继承银幕中心与中轴线终点）
 * @returns 统一的黄金观影区引导描述
 */
export function featureToSweetSpotGuide(
  feature: SpatialFeatureLike,
  baseGuide?: CinemaSweetSpotGuide,
): CinemaSweetSpotGuide {
  const rad = (feature.rotation * Math.PI) / 180;
  const lx = baseGuide ? baseGuide.lateralAxis.x : Math.cos(rad);
  const lz = baseGuide ? baseGuide.lateralAxis.z : Math.sin(rad);
  const ux = baseGuide ? baseGuide.depthAxis.x : -lz;
  const uz = baseGuide ? baseGuide.depthAxis.z : lx;
  const screenCenter = baseGuide
    ? baseGuide.screenCenter
    : {
        x: feature.position.x - ux * (feature.depth * 1.5),
        z: feature.position.z - uz * (feature.depth * 1.5),
      };
  const centerDepth =
    (feature.position.x - screenCenter.x) * ux +
    (feature.position.z - screenCenter.z) * uz;
  const halfDepth = Math.max(0.25, feature.depth / 2);
  const dMin = centerDepth - halfDepth;
  const dMax = centerDepth + halfDepth;
  return {
    screenCenter,
    depthAxis: { x: ux, z: uz },
    lateralAxis: { x: lx, z: lz },
    sweetCenter: { x: feature.position.x, z: feature.position.z },
    sweetDepthRange: [dMin, dMax],
    sweetHalfWidth: Math.max(0.25, feature.width / 2),
    axisEnd: baseGuide?.axisEnd ?? {
      x: screenCenter.x + ux * (dMax + 0.8),
      z: screenCenter.z + uz * (dMax + 0.8),
    },
    featureId: feature.id,
    style: feature.style,
    source: "feature",
  };
}

/**
 * 统一解析楼层黄金观影区：
 * 优先级：可自由编辑的不规则 `boundary(objectType="sweet-spot")` 多边形
 *       > 矩形 `VenueSpatialFeature`
 *       > 自动推算 `computeCinemaSweetSpot()`。
 *
 * @param floorId 当前楼层 ID
 * @param features 文档空间参考区列表
 * @param objects 当前楼层物体摘要（米制）
 * @param seatPoints 当前楼层座位米制坐标
 * @param entities 可选文档实体列表（用于识别不规则 boundary 观影区）
 * @returns 生效的黄金观影区引导几何，无则返回 `undefined`
 */
export function resolveSweetSpotGuide(
  floorId: string,
  features: readonly SpatialFeatureLike[] | undefined,
  objects: readonly SceneFocalObject[],
  seatPoints: readonly { x: number; z: number }[],
  entities?: readonly SweetSpotBoundaryLike[],
): CinemaSweetSpotGuide | undefined {
  const autoGuide = computeCinemaSweetSpot(objects, seatPoints);
  const boundary = entities?.find(
    (e) => e.floorId === floorId && isSweetSpotBoundary(e),
  );
  if (boundary?.outline && boundary.outline.length >= 3) {
    const polygon = boundary.outline.map((p) => ({ x: p.x, z: p.z }));
    let cx = 0;
    let cz = 0;
    for (const p of polygon) {
      cx += p.x;
      cz += p.z;
    }
    cx /= polygon.length;
    cz /= polygon.length;
    const ux = autoGuide?.depthAxis.x ?? 0;
    const uz = autoGuide?.depthAxis.z ?? 1;
    const lx = autoGuide?.lateralAxis.x ?? -uz;
    const lz = autoGuide?.lateralAxis.z ?? ux;
    const screenCenter = autoGuide?.screenCenter ?? { x: cx, z: cz - 6 };
    let dMin = Infinity;
    let dMax = -Infinity;
    let maxLat = 0;
    for (const p of polygon) {
      const dx = p.x - screenCenter.x;
      const dz = p.z - screenCenter.z;
      const d = dx * ux + dz * uz;
      const lat = Math.abs(dx * lx + dz * lz);
      if (d < dMin) dMin = d;
      if (d > dMax) dMax = d;
      if (lat > maxLat) maxLat = lat;
    }
    const color = boundary.appearance?.color || "#f43f5e";
    return {
      screenCenter,
      depthAxis: { x: ux, z: uz },
      lateralAxis: { x: lx, z: lz },
      sweetCenter: { x: cx, z: cz },
      sweetDepthRange: [dMin, dMax],
      sweetHalfWidth: Math.max(0.25, maxLat),
      axisEnd: autoGuide?.axisEnd ?? {
        x: screenCenter.x + ux * (dMax + 0.8),
        z: screenCenter.z + uz * (dMax + 0.8),
      },
      featureId: boundary.id,
      polygon,
      style: {
        fill: color,
        fillAlpha: 0.055,
        stroke: color,
        strokeWidth: 1.5,
        strokeAlpha: 0.72,
        dashed: true,
        dashPx: 7,
        gapPx: 5,
      },
      source: "polygon",
    };
  }
  const matched = features?.find(
    (f) => f.floorId === floorId && isSweetSpotFeature(f),
  );
  if (matched) {
    return featureToSweetSpotGuide(matched, autoGuide);
  }
  return autoGuide ? { ...autoGuide, source: "auto" } : undefined;
}

/**
 * 将引导框原始边界对齐到相邻座位之间的空隙中点，避免虚线框压住座位边缘。
 * 若边界一侧无座位则保留原值；当空隙较大（如宽过道）时，可按单侧最大留白收敛。
 *
 * @param raw 原始边界值（米）
 * @param values 参与对齐的座位投影坐标集合（米）
 * @param maxEdgeOffset 距离较小侧相邻座位的最大偏移（米）
 * @returns 对齐后的边界值（米）
 */
function snapToSeatGap(
  raw: number,
  values: readonly number[],
  maxEdgeOffset?: number,
): number {
  let inner = -Infinity;
  let outer = Infinity;
  for (const v of values) {
    if (v <= raw && v > inner) inner = v;
    if (v > raw && v < outer) outer = v;
  }
  if (!Number.isFinite(inner) || !Number.isFinite(outer)) return raw;
  const mid = (inner + outer) / 2;
  return maxEdgeOffset !== undefined ? Math.min(mid, inner + maxEdgeOffset) : mid;
}

/**
 * 计算影厅银幕中轴线与黄金观影区（厅深 50%–78%、中心点 62%）的米制几何参数。
 * 边界会自动对齐至相邻座位空隙中点，避免画布虚线框贴边或压住座位。
 *
 * @param objects 当前楼层物体列表（米制）
 * @param seatPoints 当前楼层所有座位的米制平面坐标
 * @returns 若存在银幕（或可回退舞台）且有座位则返回几何描述，否则返回 `undefined`
 */
export function computeCinemaSweetSpot(
  objects: readonly SceneFocalObject[],
  seatPoints: readonly { x: number; z: number }[],
): CinemaSweetSpotGuide | undefined {
  if (!seatPoints.length) return undefined;
  const screens = objects.filter((b) => isCinemaScreenObject(b));
  const focals = screens.length
    ? screens
    : objects.filter((b) => isStageFocalObject(b, false));
  if (!focals.length) return undefined;
  const screen = focals[0];
  const sx = screen.x;
  const sz = screen.z;
  let cx = 0;
  let cz = 0;
  for (const p of seatPoints) {
    cx += p.x;
    cz += p.z;
  }
  cx /= seatPoints.length;
  cz /= seatPoints.length;
  const vx = cx - sx;
  const vz = cz - sz;
  const norm = Math.hypot(vx, vz);
  const ux = norm > 1e-6 ? vx / norm : 0;
  const uz = norm > 1e-6 ? vz / norm : 1;
  const lx = -uz;
  const lz = ux;

  let minDepth = Infinity;
  let maxDepth = -Infinity;
  let maxLateral = 0;
  const projected: { d: number; absLat: number }[] = [];
  for (const p of seatPoints) {
    const dx = p.x - sx;
    const dz = p.z - sz;
    const d = dx * ux + dz * uz;
    const absLat = Math.abs(dx * lx + dz * lz);
    projected.push({ d, absLat });
    if (d < minDepth) minDepth = d;
    if (d > maxDepth) maxDepth = d;
    if (absLat > maxLateral) maxLateral = absLat;
  }
  const span = Math.max(0.5, maxDepth - minDepth);
  const sweetDepth = minDepth + 0.62 * span;
  const rawMinSweet = minDepth + 0.46 * span;
  const rawMaxSweet = minDepth + 0.80 * span;
  const screenHalf = screen.w ? screen.w * 0.32 : 0;
  const rawHalfWidth = Math.max(
    1.2,
    screenHalf > 0
      ? Math.min(maxLateral * 0.65 || screenHalf, screenHalf)
      : maxLateral * 0.55,
  );
  const sweetLaterals = projected
    .filter((p) => p.d >= rawMinSweet - 0.5 && p.d <= rawMaxSweet + 0.5)
    .map((p) => p.absLat);
  const sweetHalfWidth = snapToSeatGap(
    rawHalfWidth,
    sweetLaterals.length ? sweetLaterals : projected.map((p) => p.absLat),
  );
  const sweetDepths = projected
    .filter((p) => p.absLat <= sweetHalfWidth)
    .map((p) => p.d);
  const depthValues = sweetDepths.length ? sweetDepths : projected.map((p) => p.d);
  const minSweet = snapToSeatGap(rawMinSweet, depthValues);
  const maxSweet = snapToSeatGap(rawMaxSweet, depthValues, 0.36);
  return {
    screenCenter: { x: sx, z: sz },
    depthAxis: { x: ux, z: uz },
    lateralAxis: { x: lx, z: lz },
    sweetCenter: {
      x: sx + ux * sweetDepth,
      z: sz + uz * sweetDepth,
    },
    sweetDepthRange: [minSweet, maxSweet],
    sweetHalfWidth,
    axisEnd: {
      x: sx + ux * (maxDepth + 0.8),
      z: sz + uz * (maxDepth + 0.8),
    },
  };
}

/**
 * 构建面向特定场景模式（影院黄金观影位 / 演唱会主舞台+延伸台 / 通用剧场）的座位推荐代价评分函数（值越小越优先）。
 *
 * @param objects 当前楼层物体摘要（米制坐标）
 * @param seatPoints 当前楼层全部座位的米制坐标
 * @param mode 场次场景模式（默认 `"auto"`）
 * @param customGuide 可选覆盖的黄金观影区引导几何（来自手动编辑的空间参考区）
 * @returns 接收座位米制坐标与退化局部偏移并返回推荐代价值的评分器
 */
export function createSceneSeatScorer(
  objects: readonly SceneFocalObject[],
  seatPoints: readonly { x: number; z: number }[],
  mode: SceneMode | undefined = "auto",
  customGuide?: CinemaSweetSpotGuide,
): (x: number, z: number, fallbackDistance: number) => number {
  const effective = resolveEffectiveSceneMode(mode, objects);
  if (effective === "cinema") {
    const guide = customGuide ?? computeCinemaSweetSpot(objects, seatPoints);
    if (guide) {
      if (guide.polygon && guide.polygon.length >= 3) {
        const poly = guide.polygon;
        const { sweetCenter } = guide;
        return (x: number, z: number) => {
          const dist = Math.hypot(x - sweetCenter.x, z - sweetCenter.z);
          return pointInPolygon(x, z, poly) ? dist : dist + 100;
        };
      }
      const { screenCenter, depthAxis, lateralAxis, sweetCenter } = guide;
      let minDepth = Infinity;
      let maxDepth = -Infinity;
      for (const p of seatPoints) {
        const d =
          (p.x - screenCenter.x) * depthAxis.x +
          (p.z - screenCenter.z) * depthAxis.z;
        if (d < minDepth) minDepth = d;
        if (d > maxDepth) maxDepth = d;
      }
      const span = Math.max(0.5, maxDepth - minDepth);
      const sweetDepth =
        (sweetCenter.x - screenCenter.x) * depthAxis.x +
        (sweetCenter.z - screenCenter.z) * depthAxis.z;
      const frontThreshold = minDepth + 0.24 * span;
      return (x: number, z: number) => {
        const dx = x - screenCenter.x;
        const dz = z - screenCenter.z;
        const depth = dx * depthAxis.x + dz * depthAxis.z;
        const lateral = Math.abs(dx * lateralAxis.x + dz * lateralAxis.z);
        const depthDiff = depth - sweetDepth;
        const weightedDepth =
          depthDiff < 0 ? Math.abs(depthDiff) * 1.85 : depthDiff * 1.05;
        const neckPenalty =
          guide.source !== "feature" && depth < frontThreshold
            ? (frontThreshold - depth) * 1.6 + 0.35 * span
            : 0;
        return Math.hypot(weightedDepth, lateral * 0.85) + neckPenalty;
      };
    }
  }
  if (effective === "concert") {
    const stages = objects.filter((b) => isStageFocalObject(b, true));
    if (stages.length) {
      const centerX =
        stages.reduce((s, t) => s + t.x, 0) / stages.length;
      return (x: number, z: number) => {
        let minSq = Infinity;
        for (const t of stages) {
          const dSq = (x - t.x) * (x - t.x) + (z - t.z) * (z - t.z);
          if (dSq < minSq) minSq = dSq;
        }
        return Math.sqrt(minSq) + Math.abs(x - centerX) * 0.05;
      };
    }
  }
  const fallbackStages = objects.filter(
    (b) => isStageFocalObject(b, true) || isCinemaScreenObject(b),
  );
  if (fallbackStages.length) {
    return (x: number, z: number) => {
      let minSq = Infinity;
      for (const t of fallbackStages) {
        const dSq = (x - t.x) * (x - t.x) + (z - t.z) * (z - t.z);
        if (dSq < minSq) minSq = dSq;
      }
      return Math.sqrt(minSq);
    };
  }
  return (_x: number, _z: number, fallbackDistance: number) => fallbackDistance;
}

/** 用于批量生成情侣双人连座的物理座位输入条目 */
export interface PairableSeatInput {
  /** 座位唯一 ID */
  id: string;
  /** 所属排块 ID */
  block: string;
  /** 零基物理行索引 */
  row: number;
  /** 零基物理列索引 */
  col: number;
  /** 是否有过道切分在该座位左侧 */
  aisle: boolean;
  /** 展示用排号（如 `"10"` 或 `"K"`） */
  rowLabel?: string;
  /** 展示用座号（如 `"1"`） */
  seatLabel?: string;
}

/**
 * 将物理有序的座位列表按「同排块、同行、无过道、无删座缺口」两两相邻配对为整组必连售情侣座（`mode: "whole"`）。
 *
 * @param seats 物理有序的候选座位列表
 * @param options 配对命名前缀与是否仅配对排块最后一排
 * @returns 生成的双人连售组合数组及因奇数落单被跳过的座位数
 */
export function pairAdjacentSeats(
  seats: readonly PairableSeatInput[],
  options?: { prefix?: string; onlyLastRow?: boolean },
): { groups: SaleGroup[]; skippedOddCount: number } {
  const prefix = options?.prefix?.trim() || "情侣座";
  let candidates = [...seats].sort(
    (a, b) =>
      a.block.localeCompare(b.block) || a.row - b.row || a.col - b.col,
  );
  if (options?.onlyLastRow && candidates.length) {
    const maxRowByBlock = new Map<string, number>();
    for (const s of candidates) {
      const prev = maxRowByBlock.get(s.block) ?? -1;
      if (s.row > prev) maxRowByBlock.set(s.block, s.row);
    }
    candidates = candidates.filter(
      (s) => s.row === maxRowByBlock.get(s.block),
    );
  }
  const runs: PairableSeatInput[][] = [];
  let current: PairableSeatInput[] = [];
  for (const s of candidates) {
    const prev = current.at(-1);
    if (
      !prev ||
      prev.block !== s.block ||
      prev.row !== s.row ||
      prev.col + 1 !== s.col ||
      s.aisle
    ) {
      current = [];
      runs.push(current);
    }
    current.push(s);
  }
  const groups: SaleGroup[] = [];
  let skippedOddCount = 0;
  for (const run of runs) {
    for (let i = 0; i + 1 < run.length; i += 2) {
      const a = run[i];
      const b = run[i + 1];
      const rowPart = a.rowLabel ? `${a.rowLabel}排 ` : `第${a.row + 1}排 `;
      const seatPart =
        a.seatLabel && b.seatLabel
          ? `${a.seatLabel}-${b.seatLabel}座`
          : `#${i + 1}-${i + 2}`;
      groups.push({
        name: `${prefix} · ${rowPart}${seatPart}`,
        mode: "whole",
        members: [a.id, b.id],
      });
    }
    if (run.length % 2 === 1) skippedOddCount += 1;
  }
  return { groups, skippedOddCount };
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
