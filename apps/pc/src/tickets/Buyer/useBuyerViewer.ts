import { createPixiViewer } from "@itagan/venue-engine/viewer";
import { toVenueDocument, type Plan } from "@itagan/venue-engine";
import type { ComputedRef, Ref } from "vue";
import type { Item, Place } from "../sales";
import type { Stock } from "../stock";

/**
 * 购票试选查看器组合式逻辑的依赖参数。
 */
export interface UseBuyerViewerOptions {
  /** 当前场馆座位图 */
  plan: Plan;
  /** 按 ID 索引的席位/站区映射表 */
  byId: Map<string, Place>;
  /** 当前价位筛选条件 */
  filter: Ref<string>;
  /** 当前库存状态引用 */
  stock: Ref<Stock>;
  /** 已使用席位集合（已售等） */
  used: ComputedRef<{ sold: { has(id: string): boolean } }>;
  /** 当前购物车条目列表 */
  cart: Ref<Item[]>;
  /** 判断价位区是否可售 */
  available: (bandId: string) => boolean;
  /** 判断席位或站区是否不可选 */
  blocked: (place: Place) => boolean;
}

/**
 * 封装 PC 购票试选端 PixiJS 查看器的实例管理、增量着色刷新与选区高亮同步。
 *
 * @param options 查看器所需的场馆、库存与选区依赖
 * @returns 查看器实例及 refresh / syncSelection 同步方法
 */
export function useBuyerViewer(options: UseBuyerViewerOptions) {
  /** PixiJS 场馆查看器实例 */
  const scene = createPixiViewer(toVenueDocument(options.plan), {
    labels: {
      companion: "伴",
      emptyBlock: "空",
      standingCapacity: (name, capacity) => `${name} · ${capacity} 人`,
      canvasAriaLabel: "购票试选场馆画布",
    },
  });
  /** 上一次应用的调色板摘要键 */
  let prevPaletteKey = "";
  /** 上一次应用的席位状态颜色键映射 */
  let prevSeatStates = new Map<string, string>();
  /** 是否已完成首次全量席位状态写入 */
  let hasAppliedSeatStates = false;

  /**
   * 将当前购物车中的非站区可用席位同步高亮到查看器。
   */
  function syncSelection(): void {
    scene.select(
      options.cart.value
        .filter((i) => !i.place.standing && !options.blocked(i.place))
        .map((i) => i.place.id),
    );
  }

  /**
   * 按最新价位筛选与库存状态计算增量差异并重绘席位着色。
   */
  function refresh(): void {
    const bands = options.plan.bands.map((b) => ({
      ...b,
      color:
        options.available(b.id) &&
        (!options.filter.value || options.filter.value === b.id)
          ? b.color
          : "#c6d1d0",
    }));
    const paletteKey = bands.map((b) => `${b.id}:${b.color}`).join(",");
    if (paletteKey !== prevPaletteKey) {
      prevPaletteKey = paletteKey;
      const palette = { 已售: "#385071", 预留: "#9aa5ac", 锁座: "#8783b4" };
      scene.setPalette([
        ...bands,
        ...Object.entries(palette).map(([id, color]) => ({
          id,
          name: id,
          color,
        })),
      ]);
    }
    const nextStates = new Map<string, string>();
    for (const [id, p] of options.byId) {
      if (options.blocked(p)) {
        nextStates.set(
          id,
          options.used.value.sold.has(id)
            ? "已售"
            : options.stock.value.holds[id]
              ? "预留"
              : "锁座",
        );
      }
    }
    if (!hasAppliedSeatStates) {
      hasAppliedSeatStates = true;
      const initial = new Map<string, { colorKey: string }>();
      for (const [id, colorKey] of nextStates) initial.set(id, { colorKey });
      scene.setSeatStates(initial);
    } else {
      const changes: Array<[string, { colorKey: string } | null]> = [];
      for (const [id, colorKey] of nextStates) {
        if (prevSeatStates.get(id) !== colorKey) {
          changes.push([id, { colorKey }]);
        }
      }
      for (const id of prevSeatStates.keys()) {
        if (!nextStates.has(id)) {
          changes.push([id, null]);
        }
      }
      if (changes.length > 0) {
        scene.patchSeatStates(changes);
      }
    }
    prevSeatStates = nextStates;
    syncSelection();
  }

  return {
    scene,
    refresh,
    syncSelection,
  };
}
