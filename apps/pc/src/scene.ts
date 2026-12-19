import { watch, onMounted, onBeforeUnmount, type Ref } from "vue";
import { createScene } from "@itagan/venue-engine/editor";
import type { Editor, VueBindings } from "./editor";

export function useScene(host: Ref<HTMLElement | undefined>, ed: Editor) {
  const instance = createScene(ed);
  const scene = instance as VueBindings<typeof instance>;
  const { redraw, clearHover, clearPolygon, space } = scene;
  const { area, preview, plan, shapes, tool, chosen } = ed;
  watch(preview, clearPolygon);
  watch([tool, ed.brush, ed.band, shapes, space, preview], clearHover);
  watch([ed.brush, ed.band], () => {
    ed.brushCount.value = 0;
  });
  watch(
    [shapes, chosen, preview, () => plan.value.bands, () => area.value.blocks],
    redraw,
    { deep: false },
  );
  watch(
    () =>
      area.value.blocks.map((b) => [
        b.x,
        b.y,
        b.rotation,
        b.name,
        b.color,
        b.band,
        b.capacity,
        b.objectType,
        b.tableShape,
        b.fontSize,
        b.section,
        b.polygon,
        b.mirrored,
      ]),
    redraw,
  );
  watch(() => plan.value.bands.map((b) => b.color), redraw);

  onMounted(() => scene.mount(host.value!));
  onBeforeUnmount(scene.destroy);
  return scene;
}
