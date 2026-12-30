import { watch, onMounted, onBeforeUnmount, type Ref } from "vue";
import { createScene } from "@itagan/venue-engine/editor";
import type { Plan } from "@itagan/venue-engine";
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

  onMounted(() => scene.mount(host.value!));
  onBeforeUnmount(scene.destroy);
  return scene;
}
