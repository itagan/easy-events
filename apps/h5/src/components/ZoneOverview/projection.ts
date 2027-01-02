import { isCustomEntityKind, projectFloorOverview } from "@itagan/venue-engine/scene";
import type { VenueDocument, VenueEntity } from "@itagan/venue-engine";
import type { ZoneSummary } from "../../domain/places";

/**
 * 宏观选区图单个实体的 SVG 投影形状描述。
 * 若 `pathD` 存在则优先以世界坐标 `<path fill-rule="evenodd">` 渲染真实轮廓（支持孔洞），
 * 否则回退为以 `(x, y)` 为中心、旋转 `rotation` 度的 `<rect>`。
 */
export interface OverviewShape {
  /** 源场馆实体引用 */
  entity: VenueEntity;
  /** 中心或标签锚点 X（世界米制坐标） */
  x: number;
  /** 中心或标签锚点 Y（对应世界 Z 坐标） */
  y: number;
  /** 回退矩形宽（米） */
  w: number;
  /** 回退矩形高（米） */
  h: number;
  /** 回退矩形旋转角（度） */
  rotation: number;
  /** 真实多边形/孔洞 SVG 路径数据（含外环与可选内孔） */
  pathD?: string;
  /** 基于真实外环计算的推荐描边宽（米） */
  strokeWidth: number;
  /** 缩写标签文案 */
  label: string;
  /** 是否为舞台类实体 */
  isStage: boolean;
  /** 关联的可选看台摘要 */
  zone?: ZoneSummary;
}

/**
 * 宏观选区图完整 SVG 投影结果。
 */
export interface FloorOverviewProjection {
  /** SVG `viewBox` 字符串 */
  viewBox: string;
  /** 待渲染实体形状列表 */
  shapes: OverviewShape[];
  /** 全局建议标签字号（世界米制单位） */
  fontSize: number;
}

/**
 * 将三维世界坐标点环转换为 SVG 闭合子路径命令（`M ... L ... Z`）。
 *
 * @param ring 顶点数组（读取 `x` 与 `z`）
 * @returns SVG 子路径字符串
 */
function ringToPathD(ring: readonly { x: number; z: number }[]): string {
  if (ring.length < 3) return "";
  const segs = ring.map(
    (p, idx) => `${idx === 0 ? "M" : "L"}${p.x.toFixed(3)} ${p.z.toFixed(3)}`,
  );
  return `${segs.join("")}Z`;
}

/**
 * 计算平面简单多边形的包围盒、中心及质心（优先用于多边形标签居中）。
 */
function polygonMetrics(ring: readonly { x: number; z: number }[]): {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  cx: number;
  cy: number;
} {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let area2 = 0;
  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    minX = Math.min(minX, a.x);
    maxX = Math.max(maxX, a.x);
    minY = Math.min(minY, a.z);
    maxY = Math.max(maxY, a.z);
    const cross = a.x * b.z - b.x * a.z;
    area2 += cross;
    sumX += (a.x + b.x) * cross;
    sumY += (a.z + b.z) * cross;
  }
  if (Math.abs(area2) > 1e-6) {
    return {
      minX,
      maxX,
      minY,
      maxY,
      cx: sumX / (3 * area2),
      cy: sumY / (3 * area2),
    };
  }
  return {
    minX,
    maxX,
    minY,
    maxY,
    cx: (minX + maxX) / 2,
    cy: (minY + maxY) / 2,
  };
}

/**
 * 判断实体是否应呈现在楼层宏观选区分布图中。
 */
function isOverviewEntity(
  entity: VenueEntity,
  zoneById: ReadonlyMap<string, ZoneSummary>,
): boolean {
  return (
    entity.kind === "stage" ||
    entity.kind === "standing" ||
    entity.kind === "rows" ||
    entity.kind === "table" ||
    isCustomEntityKind(entity.kind) ||
    zoneById.has(entity.id)
  );
}

/**
 * 纯函数投影指定楼层的宏观选区 SVG `viewBox` 与实体形状。
 * 复用 SDK `0.50` 的 `projectFloorOverview` 计算楼层包围盒与实体足迹（消除手算旋转包围盒），
 * 对含 `outline` / `holes` 的实体输出真实多边形 `<path>`，其余回退为圆角 `<rect>`。
 *
 * @param doc 场馆渲染文档
 * @param floorId 目标楼层 ID（传 `"all"` 表示汇总全部楼层）
 * @param zoneById 看台实体 ID 到摘要信息的映射
 * @param formatLabel 标签缩写函数
 * @returns SVG 投影结构
 */
export function projectOverviewShapes(
  doc: VenueDocument | null | undefined,
  floorId: string,
  zoneById: ReadonlyMap<string, ZoneSummary>,
  formatLabel: (name: string) => string,
): FloorOverviewProjection {
  if (!doc) {
    return { viewBox: "0 0 360 220", shapes: [], fontSize: 10 };
  }
  const entityById = new Map(doc.entities.map((e) => [e.id, e]));
  const kinds = [
    ...new Set(
      doc.entities
        .filter((e) => isOverviewEntity(e, zoneById))
        .map((e) => e.kind),
    ),
  ];
  const floorIds =
    floorId === "all" ? doc.floors.map((f) => f.id) : [floorId];
  const items: ReturnType<typeof projectFloorOverview>["items"] = [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const fid of floorIds) {
    const projected = projectFloorOverview(doc, {
      floorId: fid,
      kinds,
      padding: 0,
    });
    for (const item of projected.items) {
      items.push(item);
    }
    if (projected.viewBox) {
      minX = Math.min(minX, projected.viewBox.x);
      maxX = Math.max(maxX, projected.viewBox.x + projected.viewBox.width);
      minY = Math.min(minY, projected.viewBox.z);
      maxY = Math.max(maxY, projected.viewBox.z + projected.viewBox.depth);
    }
  }

  if (items.length === 0 || !Number.isFinite(minX)) {
    return { viewBox: "0 0 360 220", shapes: [], fontSize: 10 };
  }

  const shapes: OverviewShape[] = [];
  for (const item of items) {
    const e = entityById.get(item.entityId);
    if (!e) continue;
    const isStage =
      e.kind === "stage" ||
      (isCustomEntityKind(e.kind) && e.kind.includes("stage"));
    const label = formatLabel(e.name || "");
    const zone = zoneById.get(e.id);

    if (e.outline && e.outline.length >= 3 && item.shape.polygon.length >= 3) {
      const m = polygonMetrics(item.shape.polygon);
      const holesD = (item.shape.holes ?? [])
        .filter((h) => h.length >= 3)
        .map(ringToPathD)
        .join("");
      const pathD = ringToPathD(item.shape.polygon) + holesD;
      const w = Math.max(m.maxX - m.minX, 0.8);
      const h = Math.max(m.maxY - m.minY, 0.6);
      shapes.push({
        entity: e,
        x: m.cx,
        y: m.cy,
        w,
        h,
        rotation: 0,
        pathD,
        strokeWidth: Math.max(w, h) * 0.02,
        label,
        isStage,
        zone,
      });
      continue;
    }

    const w = Math.max(e.width || 1.2, 0.8);
    const h = Math.max(e.depth || 0.8, 0.6);
    shapes.push({
      entity: e,
      x: item.shape.center.x,
      y: item.shape.center.z,
      w,
      h,
      rotation: e.rotation,
      strokeWidth: Math.max(w, h) * 0.02,
      label,
      isStage,
      zone,
    });
  }

  const spanX = Math.max(maxX - minX, 4);
  const spanY = Math.max(maxY - minY, 3);
  const padX = spanX * 0.07;
  const padY = spanY * 0.09;
  const viewBox = `${(minX - padX).toFixed(2)} ${(minY - padY).toFixed(2)} ${(spanX + padX * 2).toFixed(2)} ${(spanY + padY * 2).toFixed(2)}`;
  const fontSize = Math.max(spanX, spanY) * 0.029;
  return { viewBox, shapes, fontSize };
}
