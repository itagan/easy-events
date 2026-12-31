import { Graphics } from "pixi.js";
import { watch, onMounted, onBeforeUnmount, type Ref } from "vue";
import { createScene } from "@itagan/venue-engine/editor";
import type { Plan } from "@itagan/venue-engine";
import {
  computeFloorEnvelope,
  resolveFloorEnvelopeConfig,
  type FloorEnvelopeConfig,
} from "@ep/scenarios/envelope";
import { resolveDisabledSeatColor } from "../../../config/seat-status";
import {
  createViewerLabels,
  editorCacheBudget,
} from "../../../config/viewer-budget";
import type { Editor, VueBindings } from "./editor";

/**
 * 构造编辑器物理禁用席的原生主题配置。
 *
 * @param color 方案级禁用席颜色
 * @returns SDK 0.46 禁用席主题对象
 */
function disabledSeatTheme(color: string) {
  return {
    seat: {
      disabled: {
        color,
        strike: true,
        showNote: false,
      },
    },
  };
}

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
  const instance = createScene(ed, {
    /** 概览和座位行分开限额，切换到细节后释放全场贴图。 */
    cacheBudget: editorCacheBudget,
    /** 复用 SDK 0.46 原生禁用席绘制，替代宿主叠加 SVG。 */
    theme: disabledSeatTheme(readDisabledSeatColor()),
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
    instance.setTheme(disabledSeatTheme(color));
  });

  let envGfx: Graphics | undefined;
  const envLayer = instance.registerLayer("floor-envelope", {
    before: "venue",
    draw(container, frame) {
      if (!envGfx || envGfx.destroyed) {
        envGfx = new Graphics();
        container.addChild(envGfx);
      }
      envGfx.clear();
      const cfg = resolveFloorEnvelopeConfig(
        (plan.value as Plan & { floorEnvelope?: Partial<FloorEnvelopeConfig> })
          .floorEnvelope,
      );
      if (!cfg.enabled) return;
      const mpu = plan.value.metersPerUnit;
      const pts: { x: number; z: number }[] = [];
      for (const o of shapes.value) {
        const rad = (o.b.rotation * Math.PI) / 180;
        const c = Math.cos(rad);
        const s = Math.sin(rad);
        const mirror = o.b.mirrored ? -1 : 1;
        for (const seat of o.list) {
          const lx = seat.x * mirror;
          const ly = seat.y;
          pts.push({
            x: (o.b.x + lx * c - ly * s) * mpu,
            z: (o.b.y + lx * s + ly * c) * mpu,
          });
        }
      }
      const poly = computeFloorEnvelope(pts, cfg);
      if (poly.length < 3) return;
      const drawn = poly.map((p) => frame.toDraw(p.x, p.z));
      envGfx.moveTo(drawn[0].x, drawn[0].y);
      for (let i = 1; i < drawn.length; i++) {
        envGfx.lineTo(drawn[i].x, drawn[i].y);
      }
      envGfx.closePath();
      envGfx.fill({ color: cfg.fill, alpha: 0.92 });
      envGfx.stroke({
        color: cfg.stroke,
        width: frame.worldStrokeWidth(cfg.strokeWidth),
        alpha: 0.95,
      });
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

  let guideGfx: Graphics | undefined;
  const guideLayer = instance.registerLayer("guide-zone-color", {
    draw(container, frame) {
      if (!guideGfx || guideGfx.destroyed) {
        guideGfx = new Graphics();
        container.addChild(guideGfx);
      }
      guideGfx.clear();
      const mpu = plan.value.metersPerUnit;
      for (const o of shapes.value) {
        const b = o.b;
        if (
          b.kind !== "boundary" ||
          (b.objectType !== "guide" &&
            b.objectType !== "sweet-spot" &&
            b.objectType !== "sightline-note")
        ) {
          continue;
        }
        const color = b.color || "#f43f5e";
        const rad = (b.rotation * Math.PI) / 180;
        const c = Math.cos(rad);
        const s = Math.sin(rad);
        const mirror = b.mirrored ? -1 : 1;
        const rawPts = b.polygon?.length
          ? b.polygon.map((p) => ({ x: p.x * b.w, y: p.y * b.h }))
          : [
              { x: -b.w / 2, y: -b.h / 2 },
              { x: b.w / 2, y: -b.h / 2 },
              { x: b.w / 2, y: b.h / 2 },
              { x: -b.w / 2, y: b.h / 2 },
            ];
        const pts = rawPts.map((p) => {
          const lx = p.x * mirror;
          return frame.toDraw(
            (b.x + lx * c - p.y * s) * mpu,
            (b.y + lx * s + p.y * c) * mpu,
          );
        });
        if (pts.length < 3) continue;
        guideGfx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) {
          guideGfx.lineTo(pts[i].x, pts[i].y);
        }
        guideGfx.closePath();
        // 使用 2.4 绘制单位线宽覆盖 SDK 内置 2px 价位区颜色边框，让引导区独立颜色即时生效
        guideGfx.stroke({
          color,
          width: 2.6,
          alpha: 0.96,
        });
      }
    },
  });
  watch(
    () =>
      shapes.value
        .filter((o) => o.b.kind === "boundary")
        .map(
          (o) =>
            `${o.b.id}:${o.b.objectType ?? ""}:${o.b.color ?? ""}:${o.b.x}:${o.b.y}:${o.b.w}:${o.b.h}:${o.b.rotation}:${o.b.polygon?.map((p) => `${p.x},${p.y}`).join(";") ?? ""}`,
        )
        .join("|"),
    () => {
      guideLayer.invalidate();
      redraw();
    },
  );

  onMounted(() => scene.mount(host.value!));
  onBeforeUnmount(scene.destroy);
  return scene;
}
