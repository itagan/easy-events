/**
 * 选座地图缩放控制盘组件属性定义。
 */
export interface CameraPadProps {
  /** 地图是否已完成挂载就绪 */
  ready: boolean;
  /** 当前地图缩放百分比 */
  zoomPct: number;
}

/**
 * 选座地图缩放控制盘组件事件定义。
 */
export interface CameraPadEmits {
  /** 按指定倍率缩放地图 */
  (event: "zoom", factor: number): void;
  /** 重置为全图适屏视角 */
  (event: "fit"): void;
}
