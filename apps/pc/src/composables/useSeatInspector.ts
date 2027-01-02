import { computed, type ComputedRef } from "vue";
import type { Block } from "@itagan/venue-engine";
import type { Editor } from "../editor";

/** 快捷座位状态标签预设 */
export const QUICK_SEAT_TAGS = ["损坏", "维修", "遮挡", "预留设备"] as const;

/**
 * 解析并去重用户输入的座位标签字符串（按中英文逗号、空格或换行分隔，保持输入顺序）。
 *
 * @param raw 原始标签文本
 * @returns 去重且非空白的标签数组
 */
export function parseSeatTags(raw: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of raw.split(/[,，\s]+/)) {
    const t = part.trim();
    if (!t || seen.has(t)) continue;
    seen.add(t);
    result.push(t);
  }
  return result;
}

/**
 * 单座与多座属性检查器组合式逻辑的依赖参数。
 */
export interface UseSeatInspectorOptions {
  /** PC 编辑器实例 */
  ed: Editor;
  /** 读取 DOM input change 事件字符串值 */
  readInputValue: (e: Event) => string;
  /** 当前处于检查中的排块引用 */
  rowBlock: ComputedRef<Block | null | undefined>;
  /** 当前排块的编号预览行列表（含被删除槽位元数据） */
  sampleNumbers: ComputedRef<
    { removed: { key: string; num: number }[] }[]
  >;
}

/**
 * 封装单座/多选座位的通用属性聚合、物理禁用、状态标签、轮椅/陪同、观众说明及恢复删座操作。
 *
 * @param options 编辑器及关联排块上下文
 * @returns 座位检查器状态与修改动作
 */
export function useSeatInspector(options: UseSeatInspectorOptions) {
  const { ed, readInputValue, rowBlock, sampleNumbers } = options;
  const { picks, edit } = ed;

  /** 当前选中座位的统一无障碍/陪同类型（混合时为空串） */
  const commonAccess = computed(() => {
    const values = new Set(
      picks.value.map(({ s }) =>
        s.companion ? "陪同座位" : s.accessible ? "轮椅位" : "无",
      ),
    );
    return values.size === 1 ? [...values][0] : "";
  });

  /** 当前选中座位的统一观众说明备注（混合时为 `null`） */
  const commonNote = computed(() =>
    new Set(picks.value.map((p) => p.s.note)).size === 1
      ? picks.value[0].s.note
      : null,
  );

  /** 当前选中座位的统一物理禁用状态（混合时为 `null`） */
  const commonDisabled = computed<boolean | null>(() => {
    if (!picks.value.length) return false;
    const values = new Set(picks.value.map(({ s }) => Boolean(s.disabled)));
    return values.size === 1 ? [...values][0] : null;
  });

  /** 当前选中座位的统一自定义标签文本（混合时为 `null`） */
  const commonTags = computed<string | null>(() => {
    if (!picks.value.length) return "";
    const values = new Set(
      picks.value.map(({ s }) => (s.tags ?? []).join("，")),
    );
    return values.size === 1 ? [...values][0] : null;
  });

  /** 当前选中座位的统一自定义行标签（混合时为空串） */
  const commonRow = computed(() => {
    const values = new Set(picks.value.map((p) => p.s.rowLabel));
    return values.size === 1 ? [...values][0] : "";
  });

  /** 当前排块中被移除的座位总数 */
  const removedCount = computed(() =>
    sampleNumbers.value.reduce((n, r) => n + r.removed.length, 0),
  );

  /**
   * 更新选中座位的物理禁用状态（保留原有覆盖字段与撤销历史）。
   *
   * @param disabled 是否禁用
   */
  function setSeatDisabled(disabled: boolean): void {
    edit(() => ed.patchSeats({ disabled }));
  }

  /**
   * 更新选中座位的自定义状态标签。
   *
   * @param raw 标签字符串或输入事件
   */
  function setSeatTags(raw: Event | string): void {
    const text = typeof raw === "string" ? raw : readInputValue(raw);
    const tags = parseSeatTags(text);
    edit(() => ed.patchSeats({ tags }));
  }

  /**
   * 快捷切换某个预设标签在当前选中座位上的挂载状态。
   *
   * @param tag 预设标签名
   */
  function toggleQuickSeatTag(tag: string): void {
    const currentTags = commonTags.value ? parseSeatTags(commonTags.value) : [];
    const next = currentTags.includes(tag)
      ? currentTags.filter((t) => t !== tag)
      : [...currentTags, tag];
    edit(() => ed.patchSeats({ tags: next }));
  }

  /**
   * 处理单个或多个选中座位的属性变更。
   *
   * @param key 座位属性字段名（`access`、`rowLabel`、`note`）
   * @param e 输入事件或新值
   */
  function seatChange(key: string, e: Event | string): void {
    const v = (typeof e === "string" ? e : readInputValue(e)).trim();
    edit(() =>
      ed.patchSeats(
        key === "access"
          ? { accessible: v === "轮椅位", companion: v === "陪同座位" }
          : { [key]: v },
      ),
    );
  }

  /**
   * 恢复指定键或全部被移除/覆盖的座位为默认状态。
   *
   * @param key 可选的单个座位覆写键
   */
  function restoreSeats(key?: string): void {
    const b = rowBlock.value;
    if (!b) return;
    const changes: Record<string, Block["overrides"][string] | null> = {};
    for (const line of sampleNumbers.value) {
      for (const slot of line.removed) {
        if (key && slot.key !== key) continue;
        const meta = { ...b.overrides[slot.key] };
        delete meta.removed;
        changes[slot.key] = Object.keys(meta).length ? meta : null;
      }
    }
    ed.execute([{ op: "overrides", blockId: b.id, changes }]);
  }

  return {
    commonAccess,
    commonNote,
    commonDisabled,
    commonTags,
    commonRow,
    removedCount,
    quickSeatTags: QUICK_SEAT_TAGS,
    parseSeatTags,
    setSeatDisabled,
    setSeatTags,
    toggleQuickSeatTag,
    seatChange,
    restoreSeats,
  };
}
