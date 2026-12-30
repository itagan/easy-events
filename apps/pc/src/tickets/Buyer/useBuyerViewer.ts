import { Graphics } from "pixi.js";
import { ref, type ComputedRef, type Ref } from "vue";
import {
  createSceneViewer,
  type SeatOverlay,
} from "@itagan/venue-engine/profiles";
import { createSeatOverlaySync, createSeatStateSync } from "@itagan/venue-engine/scene";
import {
  toVenueDocument,
  type Plan,
  type SeatVisualState,
} from "@itagan/venue-engine";
import {
  computeCinemaSweetSpot,
  resolveEffectiveSceneMode,
  type CinemaSweetSpotGuide,
} from "@ep/scenarios/performance";
import { resolveDisabledSeatColor } from "../../../../../config/seat-status";
import { createViewerLabels } from "../../../../../config/viewer-budget";
import type { Item, Place, Show } from "../sales";
import type { Stock } from "../stock";

/**
 * 购票试选查看器组合式逻辑的依赖参数。
 */
export interface UseBuyerViewerOptions {
  /** 当前场馆座位图 */
  plan: Plan;
  /** 当前场次配置（用于识别情侣座、推荐模式与银幕引导层） */
  show: Show;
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
 * 在 Pixi Graphics 上绘制世界坐标虚线折线。
 *
 * @param g Pixi Graphics 实例
 * @param points 绘制单位坐标点数组
 * @param dashLen 虚线实线段长度
 * @param gapLen 虚线间隔长度
 */
function drawDashedPath(
  g: Graphics,
  points: readonly { x: number; y: number }[],
  dashLen: number,
  gapLen: number,
  close = false,
): void {
  const count = close ? points.length : points.length - 1;
  for (let i = 0; i < count; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len <= 1e-4) continue;
    const ux = dx / len;
    const uy = dy / len;
    for (let t = 0; t < len; t += dashLen + gapLen) {
      const end = Math.min(len, t + dashLen);
      g.moveTo(a.x + ux * t, a.y + uy * t).lineTo(
        a.x + ux * end,
        a.y + uy * end,
      );
    }
  }
}

/**
 * 封装 PC 购票试选端 PixiJS 查看器的实例管理、增量着色、SeatOverlay 角标、银幕黄金区引导层与固定排号条同步。
 *
 * @param options 查看器所需的场馆、场次、库存与选区依赖
 * @returns 查看器实例、左侧固定排号条列表及 refresh / syncSelection 同步方法
 */
export function useBuyerViewer(options: UseBuyerViewerOptions) {
  const doc = toVenueDocument(options.plan);
  const disabledSeatColor = resolveDisabledSeatColor(
    (options.plan as Plan & { disabledSeatColor?: string }).disabledSeatColor,
  );

  /** 按楼层缓存影院银幕中轴线与黄金观影区几何数据 */
  const cinemaGuidesByFloor = new Map<string, CinemaSweetSpotGuide>();
  for (const floor of doc.floors) {
    const floorObjects = doc.entities
      .filter((e) => e.floorId === floor.id)
      .map((e) => ({
        id: e.id,
        kind: e.kind,
        name: e.name,
        objectType: e.appearance?.objectType,
        x: e.position.x,
        z: e.position.z,
        w: e.width,
        h: e.depth,
        rotation: e.rotation,
      }));
    const effective = resolveEffectiveSceneMode(
      options.show.sceneMode,
      floorObjects,
    );
    if (effective !== "cinema") continue;
    const seatPts = doc.seats
      .filter((s) => s.floorId === floor.id)
      .map((s) => ({ x: s.position.x, z: s.position.z }));
    const guide = computeCinemaSweetSpot(floorObjects, seatPts);
    if (guide) cinemaGuidesByFloor.set(floor.id, guide);
  }

  /** PixiJS 场馆查看器实例 */
  const scene = createSceneViewer(doc, {
    profile: "high-density",
    renderProfile: "auto",
    lod: {
      deferDetailDuringTransition: true,
      seatLabelPolicy: "settle",
    },
    theme: {
      seat: {
        disabled: {
          color: disabledSeatColor,
          strike: true,
          showNote: false,
        },
      },
    },
    overlayLabelMode: "none",
    labels: createViewerLabels("购票试选场馆画布"),
  });

  /** 当前楼层是否处于影院黄金观影区引导模式 */
  const hasCinemaGuide = ref(cinemaGuidesByFloor.has(scene.floorId));

  /** 注册影院银幕中轴虚线与黄金观影区虚线框世界图层 */
  let guideGraphics: Graphics | undefined;
  scene.registerLayer("cinema-guides", {
    before: "venue",
    draw(container, frame) {
      hasCinemaGuide.value = cinemaGuidesByFloor.has(frame.floorId);
      if (!guideGraphics || guideGraphics.destroyed) {
        guideGraphics = new Graphics();
        container.addChild(guideGraphics);
      }
      guideGraphics.clear();
      const guide = cinemaGuidesByFloor.get(frame.floorId);
      if (!guide) return;
      /** 1. 银幕中轴虚线 */
      const p0 = frame.toDraw(guide.screenCenter.x, guide.screenCenter.z);
      const p1 = frame.toDraw(guide.axisEnd.x, guide.axisEnd.z);
      drawDashedPath(
        guideGraphics,
        [p0, p1],
        frame.worldStrokeWidth(7),
        frame.worldStrokeWidth(5),
        false,
      );
      guideGraphics.stroke({
        color: "#0d9488",
        width: frame.worldStrokeWidth(1.4),
        alpha: 0.42,
      });

      /** 2. 黄金观影区虚线矩形框 */
      const [dMin, dMax] = guide.sweetDepthRange;
      const hw = guide.sweetHalfWidth;
      const corner = (depth: number, lat: number) =>
        frame.toDraw(
          guide.screenCenter.x +
            guide.depthAxis.x * depth +
            guide.lateralAxis.x * lat,
          guide.screenCenter.z +
            guide.depthAxis.z * depth +
            guide.lateralAxis.z * lat,
        );
      const rect = [
        corner(dMin, -hw),
        corner(dMin, hw),
        corner(dMax, hw),
        corner(dMax, -hw),
      ];
      guideGraphics.moveTo(rect[0].x, rect[0].y);
      for (let i = 1; i < rect.length; i++) {
        guideGraphics.lineTo(rect[i].x, rect[i].y);
      }
      guideGraphics.closePath();
      guideGraphics.fill({ color: "#f59e0b", alpha: 0.055 });
      drawDashedPath(
        guideGraphics,
        rect,
        frame.worldStrokeWidth(8),
        frame.worldStrokeWidth(5),
        true,
      );
      guideGraphics.stroke({
        color: "#d97706",
        width: frame.worldStrokeWidth(1.5),
        alpha: 0.52,
      });
    },
  });

  /** 上一次应用的调色板摘要键 */
  let prevPaletteKey = "";
  /** 席位视觉状态增量同步器 */
  const seatStateSync = createSeatStateSync(scene);
  /** 席位覆盖层（情侣双人座 & 视线受限角标）增量同步器 */
  const overlaySync = createSeatOverlaySync(scene);

  scene.onViewportChange(() => {
    hasCinemaGuide.value = cinemaGuidesByFloor.has(scene.floorId);
  });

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
   * 同步情侣座与视线受限座位的角标覆盖层。
   */
  function syncOverlays(): void {
    const coupleIds = new Set(
      (options.show.saleGroups ?? [])
        .filter((g) => g.mode === "whole" && g.members.length === 2)
        .flatMap((g) => g.members),
    );
    const overlays = new Map<string, SeatOverlay>();
    for (const [id, p] of options.byId) {
      if (p.standing || p.disabled) continue;
      const isRestricted = !!p.note && /视线|遮挡/.test(p.note);
      const isCouple = coupleIds.has(id);
      if (isRestricted) {
        overlays.set(id, {
          badgeColor: "#f59e0b",
          ringColor: "#f59e0b",
        });
      } else if (isCouple) {
        overlays.set(id, {
          ringColor: "#ec4899",
          badgeColor: "#ec4899",
        });
      }
    }
    overlaySync.update(overlays);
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
      const palette = {
        已售: "#385071",
        禁用: disabledSeatColor,
        预留: "#9aa5ac",
        锁座: "#8783b4",
      };
      scene.setPalette([
        ...bands,
        ...Object.entries(palette).map(([id, color]) => ({
          id,
          name: id,
          color,
        })),
      ]);
    }
    const nextStates = new Map<string, SeatVisualState>();
    for (const [id, p] of options.byId) {
      if (options.blocked(p)) {
        nextStates.set(id, {
          colorKey: options.used.value.sold.has(id)
            ? "已售"
            : p.disabled
              ? "禁用"
              : options.stock.value.holds[id]
                ? "预留"
                : "锁座",
        });
      }
    }
    seatStateSync.update(nextStates);
    syncOverlays();
    syncSelection();
    hasCinemaGuide.value = cinemaGuidesByFloor.has(scene.floorId);
  }

  return {
    scene,
    hasCinemaGuide,
    disabledSeatColor,
    refresh,
    syncSelection,
  };
}
