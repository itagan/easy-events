import type { Block, VenueDocument } from "@itagan/venue-engine";
import { world } from "@itagan/venue-engine/geometry";
import {
  computeFloorEnvelope,
  type EnvelopePoint,
  type FloorEnvelopeConfig,
} from "./envelope";
import {
  resolveEffectiveSceneMode,
  resolveSweetSpotGuide,
  type CinemaSweetSpotGuide,
  type SceneMode,
} from "./performance";

/**
 * 与 PixiJS `Graphics` 兼容的轻量结构化绘图接口。
 * 使用结构化接口避免 `@ep/scenarios` 产生对 `pixi.js` 的运行时依赖。
 */
export interface OverlayGraphics {
  /** 清除此前绘制的全部几何指令 */
  clear(): unknown;
  /** 移动到指定绘图坐标 */
  moveTo(x: number, y: number): OverlayGraphics;
  /** 绘制直线到指定绘图坐标 */
  lineTo(x: number, y: number): OverlayGraphics;
  /** 闭合当前路径 */
  closePath(): OverlayGraphics;
  /** 使用纯色与透明度填充当前路径 */
  fill(style: { color: string; alpha?: number }): unknown;
  /** 使用纯色、线宽与透明度描边当前路径 */
  stroke(style: { color: string; width?: number; alpha?: number }): unknown;
}

/**
 * 渲染叠加层回调所需的楼层坐标与线宽转换器。
 */
export interface OverlayFrameTransform {
  /** 当前绘制楼层 ID */
  floorId: string;
  /** 将世界米制坐标 `(x, z)` 转为画布绘制坐标 */
  toDraw(x: number, z: number): { x: number; y: number };
  /** 将屏幕逻辑像素线宽换算为当前缩放下的绘制单位线宽 */
  worldStrokeWidth(px: number): number;
}

/**
 * 闭合虚线多边形绘制函数签名（由宿主传入 SDK 提供的 `drawDashedPolygon`）。
 */
export type DashedPolygonDrawer = (
  g: OverlayGraphics,
  points: readonly { x: number; y: number }[],
  dashLen: number,
  gapLen: number,
) => void;

/**
 * 影院银幕中轴与黄金观影区引导层的默认配色与线宽配置。
 */
export interface CinemaGuideVisualDefaults {
  /** 银幕中轴虚线颜色 */
  axisColor: string;
  /** 银幕中轴虚线宽度（逻辑像素） */
  axisWidth: number;
  /** 银幕中轴虚线透明度 */
  axisAlpha: number;
  /** 银幕中轴虚线实线段长度（逻辑像素） */
  axisDashPx: number;
  /** 银幕中轴虚线间隔长度（逻辑像素） */
  axisGapPx: number;
  /** 黄金观影区默认填充色 */
  zoneFill: string;
  /** 黄金观影区默认填充透明度 */
  zoneFillAlpha: number;
  /** 黄金观影区默认描边色 */
  zoneStroke: string;
  /** 黄金观影区默认描边宽度（逻辑像素） */
  zoneStrokeWidth: number;
  /** 黄金观影区默认描边透明度 */
  zoneStrokeAlpha: number;
  /** 黄金观影区默认虚线实线段长度（逻辑像素） */
  zoneDashPx: number;
  /** 黄金观影区默认虚线间隔长度（逻辑像素） */
  zoneGapPx: number;
}

/**
 * 物理禁用席原生主题配置选项。
 */
export interface DisabledSeatThemeOptions {
  /** 可选座号旋转策略（如跟随座位朝向 `"seat"`） */
  seatNumberRotation?: "seat";
  /** 可选座位基础形状（复用 SDK 原生快速路径，如话剧模式 `"circle"`） */
  seatShape?: "rounded-rect" | "circle";
  /** 可选原生选中态样式（`0.51.0+`，`"fill"` / `"inset"` 与座位同尺寸且保留快路径） */
  seatSelection?: {
    mode?: "outline" | "fill" | "inset";
    fill?: string;
    stroke?: string;
    iconColor?: string;
    strokeWidth?: number;
  };
}

/**
 * 编辑器排块形状条目最小结构定义。
 */
export interface EditorBlockShape {
  /** 所属区块对象（含坐标、旋转、镜像标记等） */
  b: Block;
  /** SDK 计算出的区块内局部座位列表（已包含镜像变换） */
  list: readonly { x: number; y: number }[];
}

/**
 * 构造 SDK `0.49` 原生禁用席位主题对象，可选附带座号旋转策略。
 *
 * @param color 方案级禁用席十六进制颜色
 * @param options 附加主题选项
 * @returns SDK `setTheme` / `theme` 参数对象
 */
export function createDisabledSeatTheme(
  color: string,
  options?: DisabledSeatThemeOptions,
) {
  return {
    ...(options?.seatNumberRotation
      ? {
          text: {
            seatNumber: { rotation: options.seatNumberRotation },
          },
        }
      : {}),
    seat: {
      ...(options?.seatShape ? { shape: options.seatShape } : {}),
      ...(options?.seatSelection ? { selection: options.seatSelection } : {}),
      disabled: {
        color,
        strike: true,
        showNote: false,
      },
    },
  };
}

/**
 * 在画布绘图上下文上绘制开放的两点虚线线段。
 * 闭合多边形请配合 SDK 的 `drawDashedPolygon` 使用。
 *
 * @param g 结构化绘图对象
 * @param a 起点（绘制坐标）
 * @param b 终点（绘制坐标）
 * @param dashLen 虚线实线段长度（绘制单位）
 * @param gapLen 虚线间隔长度（绘制单位）
 */
export function drawDashedLine(
  g: OverlayGraphics,
  a: { x: number; y: number },
  b: { x: number; y: number },
  dashLen: number,
  gapLen: number,
): void {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len <= 1e-4) return;
  const ux = dx / len;
  const uy = dy / len;
  const step = Math.max(1e-4, dashLen + gapLen);
  for (let t = 0; t < len; t += step) {
    const end = Math.min(len, t + dashLen);
    g.moveTo(a.x + ux * t, a.y + uy * t).lineTo(
      a.x + ux * end,
      a.y + uy * end,
    );
  }
}

/**
 * 按楼层计算影院银幕中轴与黄金观影区引导几何信息映射。
 * 仅对判定为 `cinema` 模式的楼层生成记录。
 *
 * @param doc 展开后的 `VenueDocument`
 * @param sceneMode 场次显式指定的场景模式（缺省按 `auto` 自动判定）
 * @returns `floorId -> CinemaSweetSpotGuide` 映射表
 */
export function collectCinemaGuidesByFloor(
  doc: VenueDocument,
  sceneMode?: SceneMode,
): Map<string, CinemaSweetSpotGuide> {
  const result = new Map<string, CinemaSweetSpotGuide>();
  for (const floor of doc.floors) {
    const floorObjects = doc.entities
      .filter((e) => e.floorId === floor.id)
      .map((e) => ({
        id: e.id,
        kind: e.kind,
        name: e.name,
        objectType: e.appearance?.objectType,
        x: e.position.x,
        z: e.position.z,
        w: e.width,
        h: e.depth,
        rotation: e.rotation,
      }));
    if (resolveEffectiveSceneMode(sceneMode, floorObjects) !== "cinema") {
      continue;
    }
    const seatPts = doc.seats
      .filter((s) => s.floorId === floor.id)
      .map((s) => ({ x: s.position.x, z: s.position.z }));
    const guide = resolveSweetSpotGuide(
      floor.id,
      doc.features,
      floorObjects,
      seatPts,
      doc.entities,
    );
    if (guide) result.set(floor.id, guide);
  }
  return result;
}

/**
 * 从编辑器排块形状列表中提取全部座位的世界米制坐标。
 * 统一复用 `@itagan/venue-engine/geometry` 的 `world(b, seat)` 变换，
 * 避免调用方对已经包含镜像偏移的 `shape.list` 重复乘以 `-1`。
 *
 * @param shapes 当前楼层的编辑器区块形状集合
 * @param metersPerUnit 方案单位到米的换算系数
 * @returns 座位世界米制坐标数组
 */
export function collectBlockSeatWorldMeters(
  shapes: readonly EditorBlockShape[],
  metersPerUnit: number,
): EnvelopePoint[] {
  const pts: EnvelopePoint[] = [];
  for (const shape of shapes) {
    for (const seat of shape.list) {
      const p = world(shape.b, seat);
      pts.push({
        x: p.x * metersPerUnit,
        z: p.y * metersPerUnit,
      });
    }
  }
  return pts;
}

/**
 * 将楼层矢量外轮廓（凹包圆角边界）绘制到指定图形对象。
 *
 * @param g 绘图对象（调用前会自动清空）
 * @param frame 当前楼层坐标与线宽转换器
 * @param seatPoints 当前楼层座位的世界米制坐标点集
 * @param cfg 已规整的楼层包络配置
 * @returns 是否实际绘制了有效多边形
 */
export function drawFloorEnvelopeLayer(
  g: OverlayGraphics,
  frame: OverlayFrameTransform,
  seatPoints: readonly EnvelopePoint[],
  cfg: FloorEnvelopeConfig,
): boolean {
  g.clear();
  if (!cfg.enabled) return false;
  const poly = computeFloorEnvelope(seatPoints, cfg);
  if (poly.length < 3) return false;
  const drawn = poly.map((p) => frame.toDraw(p.x, p.z));
  g.moveTo(drawn[0].x, drawn[0].y);
  for (let i = 1; i < drawn.length; i++) {
    g.lineTo(drawn[i].x, drawn[i].y);
  }
  g.closePath();
  g.fill({ color: cfg.fill, alpha: 0.92 });
  g.stroke({
    color: cfg.stroke,
    width: frame.worldStrokeWidth(cfg.strokeWidth),
    alpha: 0.95,
  });
  return true;
}

/**
 * 将影院银幕中轴虚线与黄金观影区多边形绘制到指定图形对象。
 *
 * @param g 绘图对象（调用前会自动清空）
 * @param frame 当前楼层坐标与线宽转换器
 * @param guide 目标楼层的影院引导区几何数据（为空时仅清空）
 * @param drawDashedPolygon 闭合虚线多边形绘制函数
 * @param defaults 宿主端默认配色与线宽配置
 * @returns 是否实际绘制了引导区
 */
export function drawCinemaGuideLayer(
  g: OverlayGraphics,
  frame: OverlayFrameTransform,
  guide: CinemaSweetSpotGuide | undefined,
  drawDashedPolygon: DashedPolygonDrawer,
  defaults: CinemaGuideVisualDefaults,
): boolean {
  g.clear();
  if (!guide) return false;

  const p0 = frame.toDraw(guide.screenCenter.x, guide.screenCenter.z);
  const p1 = frame.toDraw(guide.axisEnd.x, guide.axisEnd.z);
  drawDashedLine(
    g,
    p0,
    p1,
    frame.worldStrokeWidth(defaults.axisDashPx),
    frame.worldStrokeWidth(defaults.axisGapPx),
  );
  g.stroke({
    color: defaults.axisColor,
    width: frame.worldStrokeWidth(defaults.axisWidth),
    alpha: defaults.axisAlpha,
  });

  const [dMin, dMax] = guide.sweetDepthRange;
  const hw = guide.sweetHalfWidth;
  const corner = (depth: number, lat: number) =>
    frame.toDraw(
      guide.screenCenter.x +
        guide.depthAxis.x * depth +
        guide.lateralAxis.x * lat,
      guide.screenCenter.z +
        guide.depthAxis.z * depth +
        guide.lateralAxis.z * lat,
    );
  const rect = guide.polygon?.length
    ? guide.polygon.map((p) => frame.toDraw(p.x, p.z))
    : [
        corner(dMin, -hw),
        corner(dMin, hw),
        corner(dMax, hw),
        corner(dMax, -hw),
      ];
  g.moveTo(rect[0].x, rect[0].y);
  for (let i = 1; i < rect.length; i++) {
    g.lineTo(rect[i].x, rect[i].y);
  }
  g.closePath();

  const st = guide.style;
  g.fill({
    color: st?.fill ?? defaults.zoneFill,
    alpha: st?.fillAlpha ?? defaults.zoneFillAlpha,
  });
  if (st?.dashed === false) {
    g.stroke({
      color: st?.stroke ?? defaults.zoneStroke,
      width: frame.worldStrokeWidth(st?.strokeWidth ?? defaults.zoneStrokeWidth),
      alpha: st?.strokeAlpha ?? defaults.zoneStrokeAlpha,
    });
  } else {
    drawDashedPolygon(
      g,
      rect,
      frame.worldStrokeWidth(st?.dashPx ?? defaults.zoneDashPx),
      frame.worldStrokeWidth(st?.gapPx ?? defaults.zoneGapPx),
    );
    g.stroke({
      color: st?.stroke ?? defaults.zoneStroke,
      width: frame.worldStrokeWidth(st?.strokeWidth ?? defaults.zoneStrokeWidth),
      alpha: st?.strokeAlpha ?? defaults.zoneStrokeAlpha,
    });
  }
  return true;
}
