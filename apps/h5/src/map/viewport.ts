import type { RowRailChip, ViewportSnapshot } from "./port";

/**
 * 查看器 `getViewportMetrics()` 返回值中用于计算快照的最小结构。
 */
export interface ViewerMetricsLike {
  zoom: number;
  scale: number;
  baseScale: number;
  screen: { width: number; height: number };
  availableScreen: { width: number; height: number };
  content: {
    worldBounds: { minX: number; maxX: number; minZ: number; maxZ: number };
    screenBounds: { minX: number; maxX: number; minY: number; maxY: number };
  };
}

/**
 * 基于查看器度量信息统一构建 H5 HUD 所需的 `ViewportSnapshot` 对象。
 *
 * @param metrics 查看器当前视口度量
 * @param seatPitchMeters 当前楼层最小同行座距（米）
 * @param hasCinemaGuide 当前楼层是否激活影院黄金区引导
 * @param rowRail 当前视口左侧固定排号条芯片列表
 * @returns 规范化视口快照
 */
export function buildViewportSnapshot(
  metrics: ViewerMetricsLike,
  seatPitchMeters: number,
  hasCinemaGuide: boolean,
  rowRail: readonly RowRailChip[],
): ViewportSnapshot {
  const wb = metrics.content.worldBounds;
  const sb = metrics.content.screenBounds;
  const sw = Math.max(1, sb.maxX - sb.minX);
  const sh = Math.max(1, sb.maxY - sb.minY);
  const ww = wb.maxX - wb.minX;
  const wh = wb.maxZ - wb.minZ;
  const seatPx = ww > 0 ? seatPitchMeters * (sw / ww) : 0;

  return {
    zoom: metrics.zoom,
    seatPx,
    rowRail,
    hasCinemaGuide,
    visibleRect: {
      x: wb.minX + ((0 - sb.minX) / sw) * ww,
      z: wb.minZ + ((0 - sb.minY) / sh) * wh,
      w: (metrics.screen.width / sw) * ww,
      h: (metrics.screen.height / sh) * wh,
    },
    worldBounds: {
      minX: wb.minX,
      maxX: wb.maxX,
      minZ: wb.minZ,
      maxZ: wb.maxZ,
    },
  };
}

/**
 * 根据点击屏幕坐标与目标缩放比例，反算 `focusBounds` 所需的世界坐标包围盒。
 *
 * @param metrics 当前视口度量
 * @param hostRect 画布容器屏幕矩形
 * @param clientPoint 点击屏幕坐标
 * @param targetScale 目标绝对缩放倍率
 * @returns 世界坐标包围盒
 */
export function computeBoundsForZoomAt(
  metrics: ViewerMetricsLike,
  hostRect: { left: number; top: number },
  clientPoint: { clientX: number; clientY: number },
  targetScale: number,
): { minX: number; maxX: number; minZ: number; maxZ: number } {
  const sb = metrics.content.screenBounds;
  const wb = metrics.content.worldBounds;
  const sw = Math.max(1, sb.maxX - sb.minX);
  const sh = Math.max(1, sb.maxY - sb.minY);
  const ww = wb.maxX - wb.minX;
  const wh = wb.maxZ - wb.minZ;
  const localX = clientPoint.clientX - hostRect.left;
  const localY = clientPoint.clientY - hostRect.top;
  const wx = wb.minX + ((localX - sb.minX) / sw) * ww;
  const wz = wb.minZ + ((localY - sb.minY) / sh) * wh;
  const ratio = metrics.scale / targetScale;
  const halfW = ((metrics.availableScreen.width / sw) * ww * ratio) / 2;
  const halfH = ((metrics.availableScreen.height / sh) * wh * ratio) / 2;
  return {
    minX: wx - halfW,
    maxX: wx + halfW,
    minZ: wz - halfH,
    maxZ: wz + halfH,
  };
}

/** 一次点击放大后期望达到的舒适拇指选座间距（CSS px） */
export const OPTIMAL_SEAT_PICK_PX = 36;
/** 触发一次点击自动放大的当前座位间距上限（CSS px），小于该值时直接一步到位放大 */
export const ONE_TAP_ZOOM_TRIGGER_PX = 30;
/** 已测得 seatPx 时的最小目标缩放百分比，避免小剧场过度放大丢失周边视野 */
const ONE_TAP_MIN_ZOOM_PCT = 160;
/** 尚未测得 seatPx 时的兜底目标缩放百分比 */
const ONE_TAP_FALLBACK_ZOOM_PCT = 260;

/**
 * 计算 H5 画布轻点时的一次性自动放大目标参数。
 * 在概览/中景（`seatPx < 30`）下直接一步放大至适合拇指点选的 `36px` 座位间距，
 * 避免用户需要连续两次点击才能进入舒适选座尺度。
 *
 * @param currentZoomPct 当前相对适屏的缩放百分比
 * @param seatPx 当前楼层最小同行座距对应的屏幕像素（未测得时传 0）
 * @returns 目标 `{ targetSeatPx, minZoomPct }`；若已处于合适尺度则返回 `undefined`
 */
export function resolveOneTapZoomTarget(
  currentZoomPct: number,
  seatPx: number,
): { targetSeatPx: number; minZoomPct: number } | undefined {
  if (seatPx > 0) {
    if (seatPx < ONE_TAP_ZOOM_TRIGGER_PX) {
      return {
        targetSeatPx: OPTIMAL_SEAT_PICK_PX,
        minZoomPct: ONE_TAP_MIN_ZOOM_PCT,
      };
    }
    return undefined;
  }
  if (currentZoomPct < 180) {
    return {
      targetSeatPx: OPTIMAL_SEAT_PICK_PX,
      minZoomPct: ONE_TAP_FALLBACK_ZOOM_PCT,
    };
  }
  return undefined;
}
