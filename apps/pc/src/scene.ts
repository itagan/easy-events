import { watch, onMounted, onBeforeUnmount, type Ref } from "vue";
import { createScene } from "@itagan/venue-engine/editor";
import { editorCacheBudget } from "../../../config/viewer-budget";
import type { Editor, VueBindings } from "./editor";

/**
 * 将编辑器状态绑定至 PixiJS 场景画布，管理挂载、缩放、测距与指针交互生命周期。
 *
 * @param host 画布挂载容器 DOM 引用
 * @param ed PC 编辑器响应式状态实例
 * @returns 相机、缩放、聚焦、测距及多边形/曲线绘制控制接口
 */
export function useScene(host: Ref<HTMLElement | undefined>, ed: Editor) {
  const instance = createScene(ed, {
    /** 概览和座位行分开限额，切换到细节后释放全场贴图。 */
    cacheBudget: editorCacheBudget,
    labels: {
      companion: "伴",
      emptyBlock: "空",
      standingCapacity: (name, capacity) => `${name} · ${capacity} 人`,
      canvasAriaLabel: "演出场馆编辑画布",
    },
  });
  const scene = instance as VueBindings<typeof instance>;
  const { redraw, clearHover, space } = scene;
  const { area, preview, plan, shapes, tool, chosen } = ed;
  watch(preview, () => instance.toolkit.sync());
  watch([tool, ed.brush, ed.band, shapes, space, preview], clearHover);
  watch([ed.brush, ed.band], () => {
    ed.brushCount.value = 0;
  });
  watch(
    [shapes, chosen, preview, () => plan.value.bands, () => area.value.blocks],
    redraw,
    { deep: false },
  );
  // 用轻量标量签名替代全排块二维数组深比较，避免大场馆每次响应变更分配大量临时数组。
  watch(() => {
    let sig = "";
    for (const b of area.value.blocks) {
      const poly = b.polygon ? b.polygon.map((p) => `${p.x},${p.y}`).join(",") : "";
      sig += `${b.id}:${b.x},${b.y},${b.rotation},${b.name},${b.color},${b.band},${b.capacity},${b.objectType},${b.tableShape},${b.fontSize},${b.section},${poly},${b.mirrored}|`;
    }
    return sig;
  }, redraw);
  watch(() => plan.value.bands.map((b) => b.color).join(","), redraw);

  onMounted(() => scene.mount(host.value!));
  onBeforeUnmount(scene.destroy);
  return scene;
}
