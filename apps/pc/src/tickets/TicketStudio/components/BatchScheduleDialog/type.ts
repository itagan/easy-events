import type { SceneMode } from "@ep/scenarios/performance";

/**
 * 批量生成的单条场次排期草稿参数。
 */
export interface BatchScheduleDraftItem {
  /** 场次展示名称 */
  name: string;
  /** 开场本地时间字符串（`YYYY-MM-DDTHH:mm`） */
  startsAt: string;
  /** 推荐场景模式 */
  sceneMode: SceneMode;
  /** 制式或特色标签（如 `IMAX 3D`） */
  formatTag?: string;
  /** 片长或演出时长（分钟） */
  durationMinutes?: number | null;
  /** 是否开启防孤座 */
  preventSingles?: boolean;
  /** 是否开启一票一证实名制 */
  requireRealName?: boolean;
}

/**
 * 批量排场生成器弹窗输入属性。
 */
export interface BatchScheduleDialogProps {
  /** 弹窗显示状态 */
  modelValue: boolean;
  /** 当前模板场次已有的时长（分钟） */
  defaultDuration?: number | null;
  /** 当前模板场次已有的制式标签 */
  defaultFormatTag?: string;
  /** 当前工作区已存在场次名称集合（用于去重避让） */
  existingNames: readonly string[];
}

/**
 * 批量排场生成器弹窗输出事件。
 */
export interface BatchScheduleDialogEmits {
  /** 更新弹窗开关状态 */
  "update:modelValue": [open: boolean];
  /** 确认批量生成指定排期列表 */
  confirm: [items: BatchScheduleDraftItem[]];
}
