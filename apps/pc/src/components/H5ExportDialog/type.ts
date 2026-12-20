import type { BundleStats } from "../../tickets/h5-bundle";
import type { Finding } from "../../tickets/preflight";
import type { Show } from "../../tickets/sales";

/**
 * H5 导出弹窗组件属性定义。
 */
export interface H5ExportDialogProps {
  /** 弹窗是否可见 */
  modelValue: boolean;
  /** 场馆规模与推荐模式统计 */
  stats: BundleStats | null;
  /** 发布前预检问题列表 */
  findings: Finding[];
  /** 非阻塞警告信息列表 */
  warnings: string[];
  /** 可选关联场次规则列表 */
  shows: Show[];
  /** 当前选中的场次索引 */
  showIndex: number;
  /** H5 预览服务源地址 */
  origin: string;
  /** 链接跳转目标页面 */
  target: "seats" | "detail";
  /** 生成的直达试选链接 */
  url: string;
  /** 导出快照 JSON 文本 */
  json: string;
  /** 快照体积说明文本 */
  sizeText: string;
  /** 复制或下载操作反馈文案 */
  copiedText: string;
}

/**
 * H5 导出弹窗组件事件定义。
 */
export interface H5ExportDialogEmits {
  /** 同步弹窗可见状态 */
  (event: "update:modelValue", value: boolean): void;
  /** 同步选中场次索引 */
  (event: "update:showIndex", value: number): void;
  /** 同步 H5 预览地址 */
  (event: "update:origin", value: string): void;
  /** 同步链接目标页面 */
  (event: "update:target", value: "seats" | "detail"): void;
  /** 触发重新构建快照 */
  (event: "rebuild"): void;
  /** 定位预检问题 */
  (event: "locate", finding: Finding): void;
  /** 复制链接或 JSON 文本 */
  (event: "copy", text: string, label: string): void;
  /** 下载快照 JSON 文件 */
  (event: "download"): void;
}
