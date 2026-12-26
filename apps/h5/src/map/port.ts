export interface PaintState {
  /** 已解码的授权底图，调用方以新 Map 替换资源集合。 */
  underlayImages?: ReadonlyMap<string, HTMLImageElement | HTMLCanvasElement>;
  /** 隐藏时保留已解码底图，可直接切回。 */
  hideUnderlay?: boolean;
  palette: readonly { id: string; color: string }[];
  styles: ReadonlyMap<string, string>;
  selected: readonly string[];
}

export interface ViewportSnapshot {
  zoom: number;
  seatPx: number;
  visibleRect: { x: number; z: number; w: number; h: number };
  worldBounds: { minX: number; maxX: number; minZ: number; maxZ: number };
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
