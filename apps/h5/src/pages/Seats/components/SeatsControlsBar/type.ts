/**
 * 楼层切换标签项。
 */
export interface FloorTabItem {
  /** 楼层 ID */
  id: string;
  /** 楼层显示名称 */
  name: string;
}

/**
 * 价位筛选胶囊项（含最低起步价信息）。
 */
export interface PriceBandChipItem {
  /** 价位区 ID */
  id: string;
  /** 价位区名称 */
  name: string;
  /** 价位区颜色 */
  color: string;
  /** 该价位区最低票价（单位：分；无价格时为 `null`） */
  minCents: number | null;
  /** 是否关联多个不同价格票种（为 `true` 时文案附带「起」） */
  hasMultiplePrices: boolean;
}

/**
 * 跨楼层有票提示信息。
 */
export interface CrossFloorHint {
  /** 目标楼层 ID */
  floorId: string;
  /** 目标楼层名称 */
  floorName: string;
  /** 目标楼层该价位剩余可售席位数 */
  count: number;
}

/**
 * 选座页顶部控制栏（楼层切换 / 价位筛选 / 跨层提示 / 连座推荐）属性定义。
 */
export interface SeatsControlsBarProps {
  /** 是否处于先看台后选座的宏观概览视图 */
  showMacroOverview: boolean;
  /** 当前场次是否采用先看台后选座模式 */
  zoneFirst: boolean;
  /** 当前是否已选中某个看台分区 */
  hasActiveZone: boolean;
  /** 当前是否处于列表降级模式 */
  fallbackListMode: boolean;
  /** 场馆楼层列表 */
  floors: FloorTabItem[];
  /** 当前激活楼层 ID */
  activeFloorId: string;
  /** 当前选中的价位筛选 ID（`"all"` 表示全部） */
  priceFilter: string;
  /** 带起步价的价位筛选列表 */
  bands: PriceBandChipItem[];
  /** 跨楼层切换提示 */
  crossFloorHint: CrossFloorHint | null;
  /** 是否展示连座推荐条 */
  showRecommend: boolean;
  /** 自定义连座推荐人数 */
  recCount: number;
  /** 连座推荐最大人数上限 */
  maxRecCount: number;
  /** 当前连座推荐锁定的票档 ID（`"all"` 为不限票档） */
  recBandId?: string;
  /** 当前场景推荐策略短标签（如 `"黄金观影位"` / `"近舞台优先"`） */
  recModeLabel?: string;
}

/**
 * 选座页顶部控制栏事件定义。
 */
export interface SeatsControlsBarEmits {
  /** 切换回全场看台概览 */
  (event: "selectOverview"): void;
  /** 切换目标楼层 */
  (event: "selectFloor", floorId: string): void;
  /** 更新价位筛选 */
  (event: "update:priceFilter", value: string): void;
  /** 更新自定义连座推荐人数 */
  (event: "update:recCount", value: number): void;
  /** 更新智能推荐锁定的目标票档 */
  (event: "update:recBandId", value: string): void;
  /** 触发指定人数的连座推荐 */
  (event: "recommend", count: number): void;
}
