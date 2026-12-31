import type { Plan } from "@itagan/venue-engine";
import type { FloorEnvelopeConfig } from "@ep/scenarios/envelope";
import type { VenueTemplate } from "@ep/scenarios/templates";

/**
 * 编辑器通用弹窗模式类型。
 */
export type EditorModalMode = "gallery" | "manage" | "settings" | "help" | null;

/**
 * 价位区数据条目类型。
 */
export interface BandItem {
  /** 价位区唯一 ID */
  id: string;
  /** 价位区显示名称 */
  name: string;
  /** 价位区十六进制颜色值 */
  color: string;
}

/**
 * 编辑器通用弹窗（座位图库 / 价位区管理 / 快捷键说明）属性定义。
 */
export interface EditorModalProps {
  /** 当前弹窗模式；为 null 时不展示 */
  mode: EditorModalMode;
  /** 座位图库列表 */
  library: Plan[];
  /** 当前座位图价位区列表 */
  bands: BandItem[];
  /** 各价位区座位数统计映射 */
  bandCounts: Record<string, number>;
  /** 物理禁用座位的统一显示颜色 */
  disabledSeatColor?: string;
  /** 楼层矢量外轮廓（大麦风圆角白底边界）配置 */
  floorEnvelope?: FloorEnvelopeConfig;
  /** 价位区管理内的提示消息 */
  message: string;
  /** 判断指定价位区是否允许删除 */
  canDropBand: (id: string) => boolean;
}

/**
 * 编辑器通用弹窗事件定义。
 */
export interface EditorModalEmits {
  /** 关闭弹窗 */
  (event: "close"): void;
  /** 打开指定座位图 */
  (event: "openPlan", plan: Plan, isTemplate?: boolean): void;
  /** 新建或复制座位图 */
  (event: "createPlan", base?: Plan): void;
  /** 选择预设模板 */
  (event: "chooseTemplate", template: VenueTemplate): void;
  /** 调整价位区顺序 */
  (event: "reorderBand", from: number, to: number): void;
  /** 开始拖拽排序价位区 */
  (event: "startBandSort", index: number): void;
  /** 结束拖拽排序价位区 */
  (event: "endBandSort"): void;
  /** 放置拖拽排序价位区 */
  (event: "dropBandAt", index: number): void;
  /** 修改价位区颜色 */
  (event: "setBandColor", band: BandItem, color: string): void;
  /** 修改禁用座位统一颜色 */
  (event: "setDisabledSeatColor", color: string): void;
  /** 更新楼层矢量外轮廓配置 */
  (event: "setFloorEnvelope", next: Partial<FloorEnvelopeConfig>): void;
  /** 修改价位区名称 */
  (event: "editBandName", band: BandItem, e: Event): void;
  /** 删除价位区 */
  (event: "dropBand", id: string): void;
  /** 新增默认价位区 */
  (event: "addBand"): void;
}
