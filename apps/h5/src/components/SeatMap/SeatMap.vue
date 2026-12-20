<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { VenueDocument } from "@itagan/venue-engine";
import { attachMap } from "../../map/pixi";
import type { SeatMapHandle } from "../../map/port";

const props = defineProps<{
  document: VenueDocument;
  snapshotKey: string;
  palette: readonly { id: string; color: string }[];
  styles: ReadonlyMap<string, string>;
  selected: readonly string[];
  floorId: string;
}>();

const emit = defineEmits<{
  place: [placeId: string];
  ready: [];
  failure: [error: unknown];
  zoom: [pct: number];
}>();

const hostEl = ref<HTMLElement | null>(null);
let handle: SeatMapHandle | undefined;
let mounted = false;

/**
 * 销毁当前已挂载的 Pixi 地图查看器实例并释放引用。
 */
function teardown() {
  handle?.destroy();
  handle = undefined;
}

/**
 * 挂载并初始化 PixiJS 座位图查看器实例。
 */
async function mountViewer() {
  teardown();
  await nextTick();
  if (!mounted || !hostEl.value) return;
  handle = attachMap(
    hostEl.value,
    props.document,
    {
      palette: props.palette,
      styles: props.styles,
      selected: props.selected,
    },
    (id) => emit("place", id),
    () => {
      if (props.floorId) handle?.switchFloor(props.floorId);
      emit("ready");
    },
    (err) => emit("failure", err),
    (pct) => emit("zoom", pct),
  );
}

onMounted(() => {
  mounted = true;
  void mountViewer();
});

onBeforeUnmount(() => {
  mounted = false;
  teardown();
});

watch(
  () => props.snapshotKey,
  () => {
    void mountViewer();
  },
);

watch(
  () => [props.palette, props.styles, props.selected] as const,
  ([palette, styles, selected]) => {
    handle?.update({ palette, styles, selected });
  },
);

watch(
  () => props.floorId,
  (floorId) => {
    if (floorId) handle?.switchFloor(floorId);
  },
);

defineExpose({
  fit: () => handle?.fit(),
  zoomBy: (factor: number) => handle?.zoomBy(factor),
  focus: (placeId: string) => handle?.focus(placeId),
});
</script>

<template>
  <div ref="hostEl" class="seat-map-host" data-testid="seat-map-host"></div>
</template>

<style scoped>
.seat-map-host {
  width: 100%;
  height: 100%;
  max-width: 100%;
  overflow: hidden;
  position: relative;
  touch-action: none;
  background: #eef1f6;
}

.seat-map-host :deep(canvas) {
  display: block;
  max-width: 100%;
  max-height: 100%;
}
</style>
