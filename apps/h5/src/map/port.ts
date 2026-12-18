export interface PaintState {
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
