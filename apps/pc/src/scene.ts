import { Graphics } from "pixi.js";
import { watch, onMounted, onBeforeUnmount, type Ref } from "vue";
import { createScene } from "@itagan/venue-engine/editor";
import type { Plan } from "@itagan/venue-engine";
import {
  resolveFloorEnvelopeConfig,
  type FloorEnvelopeConfig,
} from "@ep/scenarios/envelope";
import {
  collectBlockSeatWorldMeters,
  createDisabledSeatTheme,
  drawFloorEnvelopeLayer,
  type OverlayGraphics,
} from "@ep/scenarios/overlays";
import { resolveDisabledSeatColor } from "../../../config/seat-status";
import {
  createViewerLabels,
  editorCacheBudget,
} from "../../../config/viewer-budget";
import type { Editor, VueBindings } from "./editor";

/**
 * 将编辑器状态绑定至 PixiJS 场景画布，管理挂载、缩放、测距与指针交互生命周期。
 *
 * @param host 画布挂载容器 DOM 引用
 * @param ed PC 编辑器响应式状态实例
 * @returns 相机、缩放、聚焦、测距及多边形/曲线绘制控制接口
 */
export function useScene(host: Ref<HTMLElement | undefined>, ed: Editor) {
  const { preview, plan, shapes, tool } = ed;
  const readDisabledSeatColor = () =>
    resolveDisabledSeatColor(
      (plan.value as Plan & { disabledSeatColor?: string }).disabledSeatColor,
    );
  const readEditorTheme = (disabledColor = readDisabledSeatColor()) => ({
    ...createDisabledSeatTheme(disabledColor),
    /** 复用 SDK 0.50 按块分色 boundaryStyle（同时覆盖细节与概览）。 */
    boundaryStyle(
      _id: string,
      objectType: string | undefined,
      entityColor: string,
    ) {
      if (
        objectType !== "guide" &&
        objectType !== "sweet-spot" &&
        objectType !== "sightline-note"
      ) {
        return undefined;
      }
      return {
        color: entityColor || "#f43f5e",
        fillAlpha: 0.07,
        strokeWidth: 2.6,
      };
    },
  });
  const instance = createScene(ed, {
    /** 概览和座位行分开限额，切换到细节后释放全场贴图。 */
    cacheBudget: editorCacheBudget,
    /** 复用 SDK 原生禁用席与引导区 boundaryStyle 绘制。 */
    theme: readEditorTheme(),
    labels: createViewerLabels("演出场馆编辑画布"),
  });
  const scene = instance as VueBindings<typeof instance>;
  const { redraw, clearHover, space } = scene;
  watch(preview, () => instance.toolkit.sync());
  watch([tool, ed.brush, ed.band, shapes, space, preview], clearHover);
  watch([ed.brush, ed.band], () => {
    ed.brushCount.value = 0;
  });
  // createScene 已订阅 ed.on("change" | "selectionChange" | "areaChange")（含事务 preview/cancel），
  // 此处仅保留画布覆盖交互状态、禁用席主题与调色板颜色变更的重绘监听。
  watch(preview, redraw);
  watch(() => plan.value.bands.map((b) => b.color).join(","), redraw);
  watch(readDisabledSeatColor, (color) => {
    instance.setTheme(readEditorTheme(color));
  });

  let envGfx: Graphics | undefined;
  const envLayer = instance.registerLayer("floor-envelope", {
    before: "venue",
    draw(container, frame) {
      if (!envGfx || envGfx.destroyed) {
        envGfx = new Graphics();
        container.addChild(envGfx);
      }
      const cfg = resolveFloorEnvelopeConfig(
        (plan.value as Plan & { floorEnvelope?: Partial<FloorEnvelopeConfig> })
          .floorEnvelope,
      );
      const pts = cfg.enabled
        ? collectBlockSeatWorldMeters(shapes.value, plan.value.metersPerUnit)
        : [];
      drawFloorEnvelopeLayer(
        envGfx as unknown as OverlayGraphics,
        frame,
        pts,
        cfg,
      );
    },
  });
  watch(
    () =>
      JSON.stringify(
        (plan.value as Plan & { floorEnvelope?: Partial<FloorEnvelopeConfig> })
          .floorEnvelope ?? null,
      ),
    () => {
      envLayer.invalidate();
      redraw();
    },
  );

  onMounted(() => scene.mount(host.value!));
  onBeforeUnmount(scene.destroy);
  return scene;
}
