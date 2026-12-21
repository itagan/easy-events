export interface PaintState {
  /** 已解码的授权底图，调用方以新 Map 替换资源集合。 */
  underlayImages?: ReadonlyMap<string, HTMLImageElement | HTMLCanvasElement>;
  palette: readonly { id: string; color: string }[];
  styles: ReadonlyMap<string, string>;
  selected: readonly string[];
}

export interface SeatMapHandle {
  update(next: PaintState): void;
  fit(): void;
  zoomBy(factor: number): void;
  switchFloor(floorId: string): void;
  focus(placeId: string): void;
  destroy(): void;
}
