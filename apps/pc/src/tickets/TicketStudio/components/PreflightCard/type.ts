/**
 * 预检问题预览条目。
 */
export interface PreflightFindingItem {
  /** 问题说明文案 */
  message: string;
  /** 是否为阻塞发布的严重问题 */
  blocking?: boolean;
}

/**
 * 开票前体检汇总数据。
 */
export interface PreflightSummary {
  /** 场馆总容量（座位数 + 站立区容量） */
  total: number;
  /** 物理禁用席位数（不可售） */
  disabled?: number;
  /** 当前已关联票种的可售席位数 */
  sellable: number;
  /** 未关联票种的席位数 */
  unlinked: number;
  /** 按各价位区最高票价估算的理论最高票房（元） */
  maxRevenue: number;
  /** 阻塞问题数量 */
  blockingCount: number;
  /** 非阻塞提示数量 */
  warningCount: number;
  /** 发现问题总数 */
  totalFindings: number;
  /** 当前展示的问题预览列表（受展开/收起状态控制） */
  previewFindings: PreflightFindingItem[];
}

/**
 * 开票前体检摘要卡片组件属性定义。
 */
export interface PreflightCardProps {
  /** 预检汇总数据 */
  preflight: PreflightSummary;
  /** 是否展开全部预检提示 */
  showAllFindings: boolean;
}

/**
 * 开票前体检摘要卡片组件事件定义。
 */
export interface PreflightCardEmits {
  /** 切换全部预检提示的展开/收起状态 */
  (event: "update:showAllFindings", value: boolean): void;
}
