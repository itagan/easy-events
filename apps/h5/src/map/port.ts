import type { SceneMode } from "@ep/scenarios/performance";

export interface RowRailChip {
  rowLabel: string;
  screenY: number;
  height: number;
}

export interface PaintState {
  /** 已解码的授权底图，调用方以新 Map 替换资源集合。 */
  underlayImages?: ReadonlyMap<string, HTMLImageElement | HTMLCanvasElement>;
  /** 隐藏时保留已解码底图，可直接切回。 */
  hideUnderlay?: boolean;
  palette: readonly { id: string; color: string }[];
  styles: ReadonlyMap<string, string>;
  selected: readonly string[];
  /** 当前场次场景模式（用于控制影院银幕中轴线与黄金观影区引导层） */
  sceneMode?: SceneMode;
  /** 整组情侣双人座成员 ID 集合（用于叠加双人角标覆盖层） */
  coupleSeatIds?: ReadonlySet<string>;
}

export interface ViewportSnapshot {
  zoom: number;
  seatPx: number;
  visibleRect: { x: number; z: number; w: number; h: number };
  worldBounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  /** 放大选座时的左侧悬浮固定排号条投影 */
  rowRail?: readonly RowRailChip[];
  /** 当前楼层是否激活了影院黄金观影区引导框 */
  hasCinemaGuide?: boolean;
}

export interface SeatMapHandle {
  update(next: PaintState): void;
  fit(): void;
  zoomBy(factor: number): void;
  zoomToAt(
    targetZoomPct: number,
    clientPoint?: { clientX: number; clientY: number },
  ): void;
  zoomToSeatSize(
    targetSeatPx: number,
    minZoomPct: number,
    clientPoint?: { clientX: number; clientY: number },
  ): void;
  panToWorld(x: number, z: number): void;
  switchFloor(floorId: string): void;
  focus(placeId: string): void;
  destroy(): void;
}
