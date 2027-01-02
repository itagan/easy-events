import { computed, onBeforeUnmount, ref, watch } from "vue";
import type { Plan } from "@itagan/venue-engine";
import { world } from "@itagan/venue-engine/geometry";
import {
  resolveFloorEnvelopeConfig,
  type FloorEnvelopeConfig,
} from "@ep/scenarios/envelope";
import {
  computeCinemaSweetSpot,
  isCinemaScreenObject,
} from "@ep/scenarios/performance";
import { resolveDisabledSeatColor } from "../../../../config/seat-status";
import type { Editor } from "../editor";

/**
 * 集中管理方案级禁用席主题色、楼层矢量外轮廓（大麦风）及轻量引导参考区（黄金观影区 / 遮挡提示区）状态与操作。
 *
 * @param ed PC 编辑器实例
 * @returns 外观配置、引导区模式及操作方法
 */
export function useGuideAndEnvelope(ed: Editor) {
  const { plan, area, current, tool, edit, choose } = ed;

  /** 当前方案生效的物理禁用座位颜色 */
  const disabledSeatColor = computed(() =>
    resolveDisabledSeatColor(
      (plan.value as Plan & { disabledSeatColor?: string }).disabledSeatColor,
    ),
  );

  /**
   * 更新当前方案的物理禁用座位统一显示颜色。
   *
   * @param color 六位十六进制颜色值
   */
  function setDisabledSeatColor(color: string): void {
    const next = resolveDisabledSeatColor(color);
    edit(() => {
      (plan.value as Plan & { disabledSeatColor?: string }).disabledSeatColor =
        next;
    });
  }

  /** 引导区绘制模式（复用 native boundary 多边形交互，在 UI 中与排座边界区分） */
  const guideZoneMode = ref(false);
  /** 待转换的新绘引导区标记（在 SDK 提交新 boundary 块时消费） */
  let guideDrawingPending = false;

  /** 判断当前选中的块是否为轻量引导区（不用于生成座位） */
  const isGuideBoundary = computed(() => {
    const b = current.value;
    if (!b || b.kind !== "boundary") return false;
    return (
      b.objectType === "guide" ||
      b.objectType === "sweet-spot" ||
      b.objectType === "sightline-note"
    );
  });

  /**
   * 退出轻量引导区绘制模式并清除待打标状态。
   */
  function cancelGuideTool(): void {
    guideZoneMode.value = false;
    guideDrawingPending = false;
  }

  /**
   * 切换到轻量引导区绘制模式。
   */
  function chooseGuideTool(): void {
    guideZoneMode.value = true;
    guideDrawingPending = true;
    choose("boundary");
  }

  watch(tool, (next) => {
    if (next !== "boundary") {
      guideZoneMode.value = false;
    }
  });

  /**
   * 将引导区边界置于当前楼层 blocks 数组最前，确保在画布中始终渲染在所有座位下方。
   *
   * @param blockId 目标边界块 ID
   */
  function moveBoundaryToBottom(blockId: string): void {
    const blocks = area.value.blocks;
    const idx = blocks.findIndex((b) => b.id === blockId);
    if (idx > 0) {
      const [blk] = blocks.splice(idx, 1);
      blocks.unshift(blk);
    }
  }

  /** 监听 SDK 变更事件，在「引导区」模式下新绘制的 boundary 提交后自动打标为 guide 并沉底 */
  onBeforeUnmount(
    ed.on("change", (change) => {
      if (!guideDrawingPending || !change?.blockIds?.length) return;
      if (change.source === "preview") return;
      const target = area.value.blocks.find(
        (b) =>
          change.blockIds.includes(b.id) &&
          b.kind === "boundary" &&
          !b.objectType,
      );
      if (!target) return;
      guideDrawingPending = false;
      guideZoneMode.value = false;
      const targetId = target.id;
      queueMicrotask(() => {
        const blk = area.value.blocks.find((b) => b.id === targetId);
        if (!blk || blk.kind !== "boundary" || blk.objectType) return;
        edit(() => {
          blk.objectType = "guide";
          if (
            !blk.name ||
            blk.name.startsWith("区域边界") ||
            blk.name.startsWith("边界")
          ) {
            blk.name = "引导区";
          }
          if (!blk.color) blk.color = "#f43f5e";
          moveBoundaryToBottom(blk.id);
        });
        ed.select([targetId]);
      });
    }),
  );

  /** 当前方案生效的楼层矢量外轮廓（大麦风）配置 */
  const floorEnvelope = computed(() =>
    resolveFloorEnvelopeConfig(
      (plan.value as Plan & { floorEnvelope?: Partial<FloorEnvelopeConfig> })
        .floorEnvelope,
    ),
  );

  /**
   * 更新当前方案的楼层矢量外轮廓配置（随场馆文档保存并导出至 H5）。
   *
   * @param patch 需要更新的字段增量
   */
  function setFloorEnvelope(patch: Partial<FloorEnvelopeConfig>): void {
    const next = resolveFloorEnvelopeConfig({
      ...floorEnvelope.value,
      ...patch,
    });
    edit(() => {
      (
        plan.value as Plan & { floorEnvelope?: FloorEnvelopeConfig }
      ).floorEnvelope = next;
    });
  }

  /** 当前楼层是否包含影院银幕物体 */
  const hasCinemaScreen = computed(() =>
    area.value.blocks.some((b) =>
      isCinemaScreenObject({
        kind: b.kind,
        name: b.name,
        objectType: b.objectType,
      }),
    ),
  );

  /**
   * 按当前楼层银幕与座位分布一键生成可自由拖顶点、增删角点的「黄金观影区」多边形（native boundary）。
   * 座位坐标统一通过 SDK `world(o.b, s)` 变换，避免对已镜像的 `o.list` 重复镜像。
   */
  function generateSweetSpotPolygon(): void {
    const mpu = plan.value.metersPerUnit;
    const floorObjects = area.value.blocks.map((b) => ({
      id: b.id,
      kind: b.kind,
      name: b.name,
      objectType: b.objectType,
      x: b.x * mpu,
      z: b.y * mpu,
      w: b.w * mpu,
      h: b.h * mpu,
      rotation: b.rotation,
    }));
    const seatPts = ed.shapes.value.flatMap((o) =>
      o.list.map((s) => {
        const p = world(o.b, s);
        return { x: p.x * mpu, z: p.y * mpu };
      }),
    );
    const guide = computeCinemaSweetSpot(floorObjects, seatPts);
    if (!guide) return;
    const [dMin, dMax] = guide.sweetDepthRange;
    const hw = guide.sweetHalfWidth;
    const corner = (depth: number, lat: number) => ({
      x:
        (guide.screenCenter.x +
          guide.depthAxis.x * depth +
          guide.lateralAxis.x * lat) /
        mpu,
      y:
        (guide.screenCenter.z +
          guide.depthAxis.z * depth +
          guide.lateralAxis.z * lat) /
        mpu,
    });
    const corners = [
      corner(dMin, -hw),
      corner(dMin, hw),
      corner(dMax, hw),
      corner(dMax, -hw),
    ];
    const cx = corners.reduce((s, p) => s + p.x, 0) / corners.length;
    const cy = corners.reduce((s, p) => s + p.y, 0) / corners.length;
    const localPts = corners.map((p) => ({ x: p.x - cx, y: p.y - cy }));
    const xs = localPts.map((p) => p.x);
    const ys = localPts.map((p) => p.y);
    const w = Math.max(20, Math.max(...xs) - Math.min(...xs));
    const h = Math.max(20, Math.max(...ys) - Math.min(...ys));
    const normalizedPolygon = localPts.map((p) => ({ x: p.x / w, y: p.y / h }));
    const id = `sweet-spot-${area.value.id}`;
    edit(() => {
      const existing = area.value.blocks.find((b) => b.id === id);
      const nextBlock = {
        id,
        kind: "boundary" as const,
        name: "黄金观影区",
        objectType: "sweet-spot",
        color: "#f43f5e",
        x: cx,
        y: cy,
        z: 0,
        w,
        h,
        height: 0.1,
        rotation: 0,
        band: plan.value.bands[0]?.id ?? "",
        rows: 0,
        cols: 0,
        gap: 0,
        step: 0,
        curve: 0,
        rise: 0,
        pitch: 0,
        roll: 0,
        start: 1,
        first: 1,
        letters: false,
        reverse: false,
        aisles: "",
        overrides: {},
        extra: 0,
        numbering: "continuous" as const,
        capacity: 0,
        polygon: normalizedPolygon,
      };
      if (existing) {
        Object.assign(existing, nextBlock);
        moveBoundaryToBottom(existing.id);
      } else {
        area.value.blocks.unshift(nextBlock);
      }
    });
    ed.select([id]);
  }

  /**
   * 切换边界块用途（通用引导区 / 黄金观影区 / 遮挡提示 / 普通分区边界）。
   *
   * @param purpose 目标用途值
   */
  function setBoundaryPurpose(purpose: string): void {
    const b = current.value;
    if (!b || b.kind !== "boundary") return;
    edit(() => {
      if (purpose === "sweet-spot") {
        b.objectType = "sweet-spot";
        if (!b.color) b.color = "#f43f5e";
        if (
          b.name.startsWith("边界") ||
          b.name.startsWith("区域边界") ||
          b.name === "引导区"
        ) {
          b.name = "黄金观影区";
        }
        moveBoundaryToBottom(b.id);
      } else if (purpose === "guide") {
        b.objectType = "guide";
        if (!b.color) b.color = "#0ea5e9";
        if (b.name.startsWith("边界") || b.name.startsWith("区域边界")) {
          b.name = "引导区";
        }
        moveBoundaryToBottom(b.id);
      } else if (purpose === "sightline-note") {
        b.objectType = "sightline-note";
        if (!b.color) b.color = "#f59e0b";
        if (
          b.name.startsWith("边界") ||
          b.name.startsWith("区域边界") ||
          b.name === "引导区"
        ) {
          b.name = "遮挡提示区";
        }
        moveBoundaryToBottom(b.id);
      } else {
        delete b.objectType;
      }
    });
  }

  return {
    disabledSeatColor,
    setDisabledSeatColor,
    guideZoneMode,
    isGuideBoundary,
    chooseGuideTool,
    cancelGuideTool,
    moveBoundaryToBottom,
    floorEnvelope,
    setFloorEnvelope,
    hasCinemaScreen,
    generateSweetSpotPolygon,
    setBoundaryPurpose,
  };
}
