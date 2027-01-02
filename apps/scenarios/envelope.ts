/**
 * 楼层矢量外轮廓（大麦风白底浅灰圆角边界）配置项。
 */
export interface FloorEnvelopeConfig {
  /** 是否在画布底层显示楼层矢量外轮廓 */
  enabled: boolean;
  /** 外轮廓相对最外缘座心的外扩留白（米） */
  paddingM: number;
  /** 拐角圆角半径（米） */
  cornerRadiusM: number;
  /** 填充色（十六进制） */
  fill: string;
  /** 描边色（十六进制） */
  stroke: string;
  /** 描边线宽（逻辑像素） */
  strokeWidth: number;
}

/**
 * 平面二维点（米制世界坐标）。
 */
export interface EnvelopePoint {
  /** X 轴坐标（米） */
  x: number;
  /** Z 轴坐标（米） */
  z: number;
}

/**
 * 楼层矢量外轮廓默认配置（默认关闭以保持既有场馆外观零突变）。
 */
export const DEFAULT_FLOOR_ENVELOPE: FloorEnvelopeConfig = {
  enabled: false,
  paddingM: 0.72,
  cornerRadiusM: 0.55,
  fill: "#ffffff",
  stroke: "#d4dce2",
  strokeWidth: 1.5,
};

/**
 * 合并并规整楼层矢量外轮廓配置，确保数值落在安全范围内。
 *
 * @param raw 来自方案或界面的原始配置
 * @returns 规整后的完整配置对象
 */
export function resolveFloorEnvelopeConfig(
  raw?: Partial<FloorEnvelopeConfig> | null,
): FloorEnvelopeConfig {
  const clamp = (v: unknown, fallback: number, min: number, max: number) =>
    typeof v === "number" && Number.isFinite(v)
      ? Math.min(max, Math.max(min, v))
      : fallback;
  const color = (v: unknown, fallback: string) =>
    typeof v === "string" && /^#[0-9a-fA-F]{3,8}$/.test(v.trim())
      ? v.trim()
      : fallback;
  return {
    enabled: Boolean(raw?.enabled),
    paddingM: clamp(raw?.paddingM, DEFAULT_FLOOR_ENVELOPE.paddingM, 0.2, 4),
    cornerRadiusM: clamp(
      raw?.cornerRadiusM,
      DEFAULT_FLOOR_ENVELOPE.cornerRadiusM,
      0,
      3,
    ),
    fill: color(raw?.fill, DEFAULT_FLOOR_ENVELOPE.fill),
    stroke: color(raw?.stroke, DEFAULT_FLOOR_ENVELOPE.stroke),
    strokeWidth: clamp(
      raw?.strokeWidth,
      DEFAULT_FLOOR_ENVELOPE.strokeWidth,
      0.5,
      6,
    ),
  };
}

/**
 * 二维向量叉积 `(b - a) × (c - a)`，用于凸包拐向判断。
 */
function cross(a: EnvelopePoint, b: EnvelopePoint, c: EnvelopePoint): number {
  return (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
}

/**
 * 将楼层座位按垂直排带（Z 轴分桶）分组，构造保守且贴合凹凸形状的外包多边形：
 * 在相邻排带过渡处同时覆盖两带的外扩 X 范围，确保**绝无任何座位被斜边裁切**，
 * 同时紧密贴合两侧翼席、前排/后排错落与内凹看台。
 */
function buildRowBandConcaveHull(
  points: readonly EnvelopePoint[],
  paddingM: number,
): EnvelopePoint[] {
  const sortedByZ = [...points].sort((a, b) => a.z - b.z || a.x - b.x);
  // 估算典型排距：忽略同行极小 Δz（< 0.18m）后取中位数
  const dzList: number[] = [];
  for (let i = 1; i < sortedByZ.length; i++) {
    const dz = sortedByZ[i].z - sortedByZ[i - 1].z;
    if (dz >= 0.18) dzList.push(dz);
  }
  dzList.sort((a, b) => a - b);
  const medianRowStep = dzList.length ? dzList[Math.floor(dzList.length / 2)] : 0.85;
  const bandThreshold = Math.max(0.28, Math.min(1.0, medianRowStep * 0.55));

  interface Band {
    minZ: number;
    maxZ: number;
    minX: number;
    maxX: number;
  }
  const bands: Band[] = [];
  for (const p of sortedByZ) {
    const last = bands[bands.length - 1];
    if (last && p.z - last.maxZ <= bandThreshold) {
      if (p.z > last.maxZ) last.maxZ = p.z;
      if (p.x < last.minX) last.minX = p.x;
      if (p.x > last.maxX) last.maxX = p.x;
    } else {
      bands.push({ minZ: p.z, maxZ: p.z, minX: p.x, maxX: p.x });
    }
  }
  if (bands.length === 1) {
    const b = bands[0];
    return [
      { x: b.minX - paddingM, z: b.minZ - paddingM },
      { x: b.maxX + paddingM, z: b.minZ - paddingM },
      { x: b.maxX + paddingM, z: b.maxZ + paddingM },
      { x: b.minX - paddingM, z: b.maxZ + paddingM },
    ];
  }

  // 每条带至少覆盖 [minZ - pad, maxZ + pad] × [minX - pad, maxX + pad]；
  // 生成阶梯式右/左边界，确保所有座位点均严格位于轮廓内部。
  const rectBands = bands.map((b) => ({
    top: b.minZ - paddingM,
    bottom: b.maxZ + paddingM,
    left: b.minX - paddingM,
    right: b.maxX + paddingM,
  }));

  // 对相邻重叠排带的 X 范围做向内阶梯过渡
  const rightEdge: EnvelopePoint[] = [{ x: rectBands[0].right, z: rectBands[0].top }];
  const leftEdge: EnvelopePoint[] = [{ x: rectBands[0].left, z: rectBands[0].top }];
  for (let i = 0; i < rectBands.length - 1; i++) {
    const curr = rectBands[i];
    const next = rectBands[i + 1];
    // 过渡 Y 取两带各自外沿中更有利于完全包络的位置：
    // 若下一带更宽，在 next.top 就向外张开；若当前带更宽，保持到 curr.bottom 再向内收紧
    const rightZ = next.right > curr.right ? Math.min(curr.bottom, next.top) : Math.max(curr.bottom, next.top);
    const leftZ = next.left < curr.left ? Math.min(curr.bottom, next.top) : Math.max(curr.bottom, next.top);
    if (Math.abs(next.right - curr.right) > 0.05) {
      rightEdge.push({ x: curr.right, z: rightZ });
      rightEdge.push({ x: next.right, z: rightZ });
    }
    if (Math.abs(next.left - curr.left) > 0.05) {
      leftEdge.push({ x: curr.left, z: leftZ });
      leftEdge.push({ x: next.left, z: leftZ });
    }
  }
  const last = rectBands[rectBands.length - 1];
  rightEdge.push({ x: last.right, z: last.bottom });
  leftEdge.push({ x: last.left, z: last.bottom });

  const raw: EnvelopePoint[] = [...rightEdge, ...leftEdge.reverse()];
  return simplifyCollinear(raw);
}

/**
 * 剔除近似共线或间距极小的冗余顶点，避免圆角采样时产生尖刺。
 */
function simplifyCollinear(points: readonly EnvelopePoint[]): EnvelopePoint[] {
  if (points.length < 4) return [...points];
  const out: EnvelopePoint[] = [];
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const prev = points[(i - 1 + n) % n];
    const curr = points[i];
    const next = points[(i + 1) % n];
    if (Math.hypot(curr.x - prev.x, curr.z - prev.z) < 0.04) continue;
    const area2 = Math.abs(cross(prev, curr, next));
    const base = Math.hypot(next.x - prev.x, next.z - prev.z);
    if (base > 1e-5 && area2 / base < 0.025) continue;
    out.push(curr);
  }
  return out.length >= 3 ? out : [...points];
}

/**
 * 对闭合多边形每个拐角做二次贝塞尔圆角采样，输出可直接绘制的平滑顶点数组。
 */
function roundPolygonCorners(
  polygon: readonly EnvelopePoint[],
  cornerRadiusM: number,
  arcSegments = 16,
): EnvelopePoint[] {
  const n = polygon.length;
  if (n < 3 || cornerRadiusM <= 0) return [...polygon];
  const result: EnvelopePoint[] = [];
  for (let i = 0; i < n; i++) {
    const prev = polygon[(i - 1 + n) % n];
    const curr = polygon[i];
    const next = polygon[(i + 1) % n];
    const v1x = prev.x - curr.x;
    const v1z = prev.z - curr.z;
    const v2x = next.x - curr.x;
    const v2z = next.z - curr.z;
    const len1 = Math.hypot(v1x, v1z);
    const len2 = Math.hypot(v2x, v2z);
    if (len1 < 1e-5 || len2 < 1e-5) {
      result.push(curr);
      continue;
    }
    const r = Math.min(cornerRadiusM, len1 * 0.42, len2 * 0.42);
    const p1 = { x: curr.x + (v1x / len1) * r, z: curr.z + (v1z / len1) * r };
    const p2 = { x: curr.x + (v2x / len2) * r, z: curr.z + (v2z / len2) * r };
    for (let s = 0; s <= arcSegments; s++) {
      const t = s / arcSegments;
      const omt = 1 - t;
      result.push({
        x: omt * omt * p1.x + 2 * omt * t * curr.x + t * t * p2.x,
        z: omt * omt * p1.z + 2 * omt * t * curr.z + t * t * p2.z,
      });
    }
  }
  return result;
}

/**
 * 基于当前楼层座位坐标计算贴合凹凸边缘的圆角矢量外轮廓（大麦风白底浅灰边界）。
 * 支持不规则阶梯看台、两侧翼席、弧形排与内凹轮廓。
 *
 * @param seatPoints 当前楼层座位米制世界坐标列表
 * @param options 外扩留白与圆角半径配置
 * @returns 闭合多边形顶点列表；无座位时返回空数组
 */
export function computeFloorEnvelope(
  seatPoints: readonly EnvelopePoint[],
  options?: Partial<Pick<FloorEnvelopeConfig, "paddingM" | "cornerRadiusM">>,
): EnvelopePoint[] {
  if (!seatPoints.length) return [];
  const paddingM = Math.max(
    0.2,
    options?.paddingM ?? DEFAULT_FLOOR_ENVELOPE.paddingM,
  );
  const cornerRadiusM = Math.max(
    0,
    options?.cornerRadiusM ?? DEFAULT_FLOOR_ENVELOPE.cornerRadiusM,
  );
  if (seatPoints.length <= 2) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const p of seatPoints) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }
    const rect: EnvelopePoint[] = [
      { x: minX - paddingM, z: minZ - paddingM },
      { x: maxX + paddingM, z: minZ - paddingM },
      { x: maxX + paddingM, z: maxZ + paddingM },
      { x: minX - paddingM, z: maxZ + paddingM },
    ];
    return roundPolygonCorners(rect, cornerRadiusM);
  }
  const concave = buildRowBandConcaveHull(seatPoints, paddingM);
  return roundPolygonCorners(concave, cornerRadiusM);
}
