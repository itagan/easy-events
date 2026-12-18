import { samplePath } from "./path";
export { samplePath } from "./path";
import { ovalTurn, ovalRow, type Ellipse } from "./ellipse";
export * from "./ellipse";
export type Kind =
  "rows" | "table" | "standing" | "stage" | "text" | "boundary";
export type Override = {
  excluded?: boolean;
  offset?: Point;
  fit?: Point & { angle: number; aisleBefore?: boolean };
  band?: string;
  removed?: boolean;
  accessible?: boolean;
  companion?: boolean;
  note?: string;
  rowLabel?: string;
};
export interface Block {
  id: string;
  kind: Kind;
  name: string;
  band: string;
  x: number;
  y: number;
  z: number;
  rotation: number;
  mirrored?: boolean;
  section?: string;
  rowMode?: string;
  tableShape?: string;
  objectType?: string;
  fontSize?: number;
  polygon?: Point[];
  height: number;
  pitch: number;
  roll: number;
  modelUrl?: string;
  rise: number;
  w: number;
  h: number;
  rows: number;
  cols: number;
  gap: number;
  step: number;
  curve: number;
  fanAngle?: number;
  layout?: "直排" | "弧形" | "扇形" | "椭圆";
  ellipse?: Ellipse;
  stadiumId?: string;
  extra: number;
  start: number;
  first: number;
  letters: boolean;
  reverse: boolean;
  numbering: string;
  rowOffsets?: number[];
  path?: Point[];
  boundaryId?: string;
  rowWidths?: number[];
  aisles: string;
  capacity: number;
  color: string;
  rowBands?: Record<string, string>;
  // New slots share a compact allocation namespace. Reparented slots carry their original IDs.
  seatNamespace?: string;
  seatIds?: Record<string, string>;
  overrides: Record<string, Override>;
}
export interface Plan {
  id: string;
  name: string;
  version: 1;
  metersPerUnit: number;
  areas: { id: string; name: string; elevation: number; blocks: Block[] }[];
  bands: { id: string; name: string; color: string }[];
}
export const uid = () => globalThis.crypto.randomUUID();
export function block(
  kind: Kind,
  name: string,
  x: number,
  y: number,
  band: string,
  options: Partial<Block> = {},
): Block {
  return {
    id: uid(),
    ...(kind === "rows" || kind === "table" ? { seatNamespace: uid() } : {}),
    kind,
    name,
    x,
    y,
    band,
    z: 0,
    height: 0,
    pitch: 0,
    roll: 0,
    rise: 0,
    rotation: 0,
    w: 160,
    h: 54,
    rows: 1,
    cols: 8,
    gap: 19,
    step: 22,
    curve: 0,
    fanAngle: 90,
    extra: 0,
    start: 1,
    first: 1,
    letters: false,
    reverse: false,
    numbering: "连续",
    aisles: "",
    capacity: 100,
    color: "#193c40",
    overrides: {},
    ...options,
  };
}
export function rowMode(b: Block) {
  return b.rowMode || (b.letters ? "字母" : "数字");
}
function alphabet(mode: string) {
  return mode === "跳过 I 和 O"
    ? "ABCDEFGHJKLMNPQRSTUVWXYZ"
    : "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
}
export function rowText(mode: string, n: number) {
  if (mode === "无") return "";
  if (mode === "数字") return String(n);
  const letters = alphabet(mode);
  let result = "";
  while (n > 0) {
    result = letters[(n - 1) % letters.length] + result;
    n = Math.floor((n - 1) / letters.length);
  }
  return result;
}
export function rowIndex(mode: string, text: string) {
  if (mode === "数字") return Number(text);
  const chars = alphabet(mode);
  let n = 0;
  for (const c of text.toUpperCase()) {
    const i = chars.indexOf(c);
    if (i < 0) return 0;
    n = n * chars.length + i + 1;
  }
  return n;
}
function tableSeat(w: number, h: number, i: number, count: number) {
  // Distribute chairs by perimeter with half a seat of clearance at each corner.
  const sides = [w, h, w, h],
    counts = sides.map((v) => Math.floor((count * v) / (2 * (w + h))));
  while (counts.reduce((a, b) => a + b, 0) < count) {
    const ratios = sides.map((v, k) => v / (counts[k] + 1));
    counts[ratios.indexOf(Math.max(...ratios))]++;
  }
  const a = Math.max(w / 2, Math.max(counts[0], counts[2]) * 9),
    b = Math.max(h / 2, Math.max(counts[1], counts[3]) * 9);
  let side = 0;
  while (i >= counts[side]) i -= counts[side++];
  const t = (2 * (i + 0.5)) / counts[side] - 1;
  return [
    { x: a * t, y: -b - 12 },
    { x: a + 12, y: b * t },
    { x: -a * t, y: b + 12 },
    { x: -a - 12, y: -b * t },
  ][side];
}
export type Layout = NonNullable<Block["layout"]>;
export const layoutOf = (b: Block): Layout =>
  b.layout || (b.curve ? "弧形" : "直排");
export function rowCount(b: Block, r: number) {
  if (b.kind !== "rows") return b.cols;
  if (r > 0 && b.rowWidths?.[r])
    return b.cols + Math.max(0, b.rowWidths[r] - b.rowWidths[0]);
  if (b.ellipse)
    return b.cols + Math.floor((r * b.step * ovalTurn(b.ellipse)) / b.gap);
  if (b.layout !== "扇形") return b.cols + r * b.extra;
  return (
    b.cols +
    Math.floor((r * b.step * (((b.fanAngle ?? 90) * Math.PI) / 180)) / b.gap)
  );
}
export function capacity(b: Block) {
  let n = 0;
  for (let r = 0; r < b.rows; r++) n += rowCount(b, r);
  return n;
}
export function fanMetrics(b: Block) {
  const angle = ((b.fanAngle ?? 90) * Math.PI) / 180;
  const aisles = new Set(
    b.aisles
      .split(/[,，]/)
      .map(Number)
      .filter((i) => i > 0 && i < b.cols),
  ).size;
  const radius = ((b.cols + aisles) * b.gap) / angle;
  return { angle, radius, outer: radius + (b.rows - 1) * b.step };
}
// Use physical slots, including removed seats. Reverse before applying the rule.
export function seatNumber(
  b: Block,
  r: number,
  c: number,
  n: number,
  offset: number,
) {
  const i = b.reverse ? n - 1 - c : c;
  switch (b.numbering) {
    case "仅奇数":
      return b.first + Number(b.first % 2 === 0) + 2 * i;
    case "仅偶数":
      return b.first + Number(b.first % 2 !== 0) + 2 * i;
    case "隔号":
      return b.first + 2 * i;
    case "跨排":
      return b.first + offset + i;
    case "中心奇偶": {
      const d = i - Math.floor(n / 2);
      return d < 0 ? -2 * d : 2 * d + 1;
    }
    // Keep existing maps and show snapshots on their original sequence.
    case "中分":
      return b.first + Math.abs(2 * i - n + 1) + (2 * i < n - 1 ? -1 : 0);
    default:
      return b.first + i + (b.rowOffsets?.[r] ?? 0);
  }
}
export function seatId(b: Block, key: string) {
  return b.seatIds?.[key] ?? (b.seatNamespace ?? b.id) + "/" + key;
}
export function resetSeatIds(b: Block) {
  delete b.seatIds;
  if (b.kind === "rows" || b.kind === "table") b.seatNamespace = uid();
}
export function seats(b: Block) {
  const list = [];
  const table = b.kind === "table";
  if (!table && b.kind !== "rows") return [];
  const cuts = [
    ...new Set(
      b.aisles
        .split(/[,，]/)
        .map(Number)
        .filter((n) => n > 0),
    ),
  ];
  const path = b.path ? samplePath(b.path, b.gap, b.cols) : undefined;
  const fan = b.layout === "扇形" ? fanMetrics(b) : null;
  let offset = 0;
  for (let r = 0; r < (table ? 1 : b.rows); r++) {
    const oval = b.ellipse ? ovalRow(b.ellipse, r * b.step) : null;
    const n = rowCount(b, r),
      gaps =
        fan || oval
          ? cuts
              .filter((i) => i < b.cols)
              .map((i) => Math.round((i * n) / b.cols))
          : cuts.filter((i) => i < n);
    const row = rowText(rowMode(b), b.start + r);
    for (let c = 0; c < n; c++) {
      const key = r + "-" + c,
        meta = b.overrides[key] || {};
      if (meta.removed || meta.excluded) continue;
      const num = seatNumber(b, r, c, n, offset);
      const a = (c * 2 * Math.PI) / n,
        radius = Math.max(b.w / 2 + 12, n * 3);
      const rect =
        table && b.tableShape === "矩形" ? tableSeat(b.w, b.h, c, n) : null;
      const x = rect
        ? rect.x
        : table
          ? radius * Math.sin(a)
          : (c -
              (n - 1) / 2 +
              gaps.filter((k) => k <= c).length -
              gaps.length / 2) *
            b.gap;
      const span = Math.max(1, (n - 1 + gaps.length) * b.gap);
      const y = rect
        ? rect.y
        : table
          ? -radius * Math.cos(a)
          : (r - (b.rows - 1) / 2) * b.step - b.curve * ((2 * x) / span) ** 2;
      // Fixed angular limits. Each ring gains seats as its circumference grows.
      const theta = fan ? ((x / b.gap) * fan.angle) / (n + gaps.length) : 0;
      const distance = fan ? fan.radius + r * b.step : 0;
      const ovalSeat = oval?.at(0.5 + x / b.gap / (n + gaps.length));
      const projectedX = path
        ? path[c].x
        : ovalSeat
          ? ovalSeat.x
          : fan
            ? distance * Math.sin(theta)
            : x;
      const projectedY = path
        ? path[c].y
        : ovalSeat
          ? ovalSeat.y
          : fan
            ? distance * Math.cos(theta) - (fan.radius + fan.outer) / 2
            : y;
      const tangent = path
        ? -path[c].angle
        : ovalSeat
          ? ovalSeat.angle
          : fan
            ? theta
            : table
              ? 0
              : Math.atan((8 * x * b.curve) / (span * span));
      const direction = b.mirrored ? -1 : 1;
      list.push({
        angle: direction * ((meta.fit?.angle ?? 0) - (tangent * 180) / Math.PI),
        rowIndex: r,
        columnIndex: c,
        aisleBefore: meta.fit?.aisleBefore ?? gaps.includes(c),
        id: seatId(b, key),
        key,
        x:
          direction * (projectedX + (meta.fit?.x ?? 0) + (meta.offset?.x ?? 0)),
        y: projectedY + (meta.fit?.y ?? 0) + (meta.offset?.y ?? 0),
        z: b.z + b.rise * r,
        row: meta.rowLabel || row,
        autoRow: row,
        rowLabel: meta.rowLabel || "",
        companion: meta.companion,
        note: meta.note || "",
        num,
        band: meta.band || b.rowBands?.[r] || b.band,
        accessible: meta.accessible,
      });
    }
    offset += n;
  }
  return list;
}
export { pointDistance } from "./measure";
export { rulerTicks } from "./ruler";
export { fitViewport, focusViewport } from "./fit";
export { pointerRotation } from "./rotation";
export type Seat = ReturnType<typeof seats>[number];
export type Point = { x: number; y: number };
export function transform(p: Point, angle: number) {
  const a = (angle * Math.PI) / 180,
    c = Math.cos(a),
    s = Math.sin(a);
  return { x: p.x * c - p.y * s, y: p.x * s + p.y * c };
}
export function world(b: Block, p: Point) {
  const d = transform(p, b.rotation);
  return { x: b.x + d.x, y: b.y + d.y };
}
export function local(b: Block, p: Point) {
  return transform({ x: p.x - b.x, y: p.y - b.y }, -b.rotation);
}
export function geometry(b: Block) {
  const list = seats(b);
  let w = b.w,
    h = b.h,
    cy = 0;
  if (b.kind === "rows" || b.kind === "table") {
    let dx = b.kind === "table" ? w / 2 : 0,
      top = b.tableShape === "矩形" ? -h / 2 : -dx,
      bottom = -top;
    for (const s of list) {
      dx = Math.max(dx, Math.abs(s.x));
      top = Math.min(top, s.y);
      bottom = Math.max(bottom, s.y);
    }
    w = dx * 2 + 23;
    h = bottom - top + 23;
    cy = (top + bottom) / 2;
  }
  const handle =
    b.kind !== "rows" || b.ellipse || b.path || b.boundaryId
      ? undefined
      : b.layout === "扇形"
        ? fanHandle(b)
        : { x: w / 2 + 17, y: (-(b.rows - 1) * b.step) / 2 - b.curve };
  const clipped =
    b.kind === "rows" &&
    (!!b.path || Object.values(b.overrides).some((m) => m.excluded));
  return { b, list, w, h, cy, handle, clipped };
}
export function fanHandle(b: Block) {
  const { outer, angle, radius } = fanMetrics(b);
  return {
    x: (outer + 19) * Math.sin(angle / 2),
    y: (outer + 19) * Math.cos(angle / 2) - (radius + outer) / 2,
  };
}
export type Shape = ReturnType<typeof geometry>;
export function sample(): Plan {
  const bands = ["贵宾席", "标准席", "经济席"].map((name, i) => ({
    name,
    id: String(i),
    color: ["#e98549", "#248d86", "#778bd1"][i],
  }));
  function area(name: string, back: boolean) {
    const blocks = [block("stage", "主舞台", 0, -245, "0", { w: 432, h: 80 })];
    for (const side of [-1, 0, 1]) {
      const section = ["左区", "中区", "右区"][side + 1];
      if (back) {
        blocks.push(
          block("rows", section, side * 148, 0, "2", {
            rows: 5,
            cols: side ? 5 : 8,
            curve: 2,
            rotation: -side * 7,
            letters: true,
          }),
        );
        continue;
      }
      blocks.push(
        block("rows", section, side * 195, -90 - Math.abs(side) * 15, "0", {
          rows: 4,
          cols: side ? 8 : 10,
          rotation: -side * 9,
          curve: 3,
          letters: true,
          step: 23,
        }),
      );
      blocks.push(
        block("rows", section, side * 224, 67 - Math.abs(side) * 20, "1", {
          rows: 7,
          cols: side ? 9 : 12,
          rotation: -side * 10,
          curve: 4,
          start: 5,
          letters: true,
          step: 23,
        }),
      );
      if (side) {
        blocks.push(
          block("rows", side < 0 ? "左侧席" : "右侧席", side * 406, -14, "1", {
            cols: 5,
            rows: 6,
            rotation: -side * 29,
            curve: 5,
          }),
        );
        blocks.push(
          block("stage", "", side * 306, 207, "0", {
            w: 28,
            h: 28,
            color: "#c9c8d0",
          }),
        );
      }
    }
    if (!back)
      blocks.push(
        block("rows", "无障碍席", 0, 202, "1", {
          cols: 6,
          gap: 32,
          curve: 6,
          overrides: Object.fromEntries(
            Array.from({ length: 6 }, (_, i) => [
              "0-" + i,
              i % 2 ? { companion: true } : { accessible: true },
            ]),
          ),
        }),
      );
    blocks.push(
      block("text", "门厅", 0, 276, "0", { w: 140, h: 30, color: "#387265" }),
    );
    return { id: uid(), name, elevation: back ? 5 : 0, blocks };
  }
  return {
    version: 1,
    id: uid(),
    name: "星河剧院 · 演出厅",
    metersPerUnit: 0.03,
    bands,
    areas: [area("正厅", false), area("楼座", true)],
  };
}

export function polygonPoints(b: Block) {
  return b.polygon?.map(({ x, y }) => ({
    x: x * b.w * (b.mirrored ? -1 : 1),
    y: y * b.h,
  }));
}
export function inside(points: Point[], p: Point) {
  let result = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i],
      b = points[j];
    if (
      a.y > p.y !== b.y > p.y &&
      p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x
    )
      result = !result;
  }
  return result;
}
export function polygonBounds(points: Point[]) {
  if (points.length < 3) return;
  const cross = (a: Point, b: Point, c: Point) =>
    (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const next = (i: number) => points[(i + 1) % points.length];
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i],
      b = next(i);
    area += a.x * b.y - b.x * a.y;
    for (let j = i + 2; j < points.length; j++) {
      if (next(j) === a) continue;
      const c = points[j],
        d = next(j);
      if (
        Math.max(a.x, b.x) < Math.min(c.x, d.x) ||
        Math.max(c.x, d.x) < Math.min(a.x, b.x) ||
        Math.max(a.y, b.y) < Math.min(c.y, d.y) ||
        Math.max(c.y, d.y) < Math.min(a.y, b.y)
      )
        continue;
      if (
        cross(a, b, c) * cross(a, b, d) <= 0 &&
        cross(c, d, a) * cross(c, d, b) <= 0
      )
        return;
    }
  }
  if (Math.abs(area) < 1) return;
  const xs = points.map((p) => p.x),
    ys = points.map((p) => p.y);
  const w = Math.max(...xs) - Math.min(...xs),
    h = Math.max(...ys) - Math.min(...ys);
  const x = Math.min(...xs) + w / 2,
    y = Math.min(...ys) + h / 2;
  return {
    x,
    y,
    w,
    h,
    polygon: points.map((p) => ({ x: (p.x - x) / w, y: (p.y - y) / h })),
  };
}

// Rotation is clockwise from the downward axis in canvas coordinates.
export function fanCenter(b: Block) {
  const { radius, outer } = fanMetrics(b);
  return world(b, { x: 0, y: -(radius + outer) / 2 });
}
export function placeFan(b: Block, center: Point, rotation: number) {
  const { radius, outer } = fanMetrics(b);
  const d = transform({ x: 0, y: (outer + radius) / 2 }, rotation);
  b.x = center.x + d.x;
  b.y = center.y + d.y;
  b.rotation = ((rotation % 360) + 360) % 360;
}
export function fanControls(b: Block, unit: number) {
  const { radius, outer, angle } = fanMetrics(b);
  const mid = (radius + outer) / 2;
  const r = outer + 19;
  const x = r * Math.sin(angle / 2),
    y = r * Math.cos(angle / 2) - mid;
  return {
    left: { x: -x, y },
    right: { x, y },
    inner: { x: 0, y: radius - mid - 12 * unit },
    outer: { x: 0, y: outer - mid + 12 * unit },
    turn: { x: 0, y: radius - mid - 40 * unit },
  };
}
export type FanGrip = keyof ReturnType<typeof fanControls>;
export const fanTips: Record<FanGrip, string> = {
  left: "拖动左边界 · 对侧固定",
  right: "拖动右边界 · 对侧固定",
  inner: "调整内半径 · 自动增减首排座位",
  outer: "调整排数 · 内圈固定",
  turn: "绕圆心旋转 · Shift 吸附 15°",
};
export * from "./document";
export * from "./hit";
