<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { VenueDocument } from "@itagan/venue-engine";
import type { ProjectedMarker } from "@itagan/venue-engine/profiles";
import type { SceneMode } from "@ep/scenarios/performance";
import { attachMap } from "../../map/pixi";
import type { PaintState, SeatMapHandle, ViewportSnapshot } from "../../map/port";

const props = defineProps<{
  document: VenueDocument;
  hideUnderlay?: boolean;
  underlayImages?: PaintState["underlayImages"];
  snapshotKey: string;
  palette: readonly { id: string; color: string }[];
  styles: ReadonlyMap<string, string>;
  selected: readonly string[];
  floorId: string;
  sceneMode?: SceneMode;
  coupleSeatIds?: ReadonlySet<string>;
}>();

const emit = defineEmits<{
  place: [placeId: string];
  ready: [];
  failure: [error: unknown];
  zoom: [pct: number];
  viewport: [snapshot: ViewportSnapshot];
  canvasTap: [point: { clientX: number; clientY: number }];
}>();

/**
 * 复用引擎的屏幕坐标与避让结果，标记不拦截画布手势。
 */
const cursor = ref<{ x: number; y: number; label: string }>();
const markers = ref<ProjectedMarker[]>([]);
const hostEl = ref<HTMLElement | null>(null);
let handle: SeatMapHandle | undefined;
let mounted = false;

/**
 * 销毁当前已挂载的 Pixi 地图查看器实例并释放引用。
 */
function teardown() {
  cursor.value = undefined;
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
      hideUnderlay: props.hideUnderlay,
      underlayImages: props.underlayImages,
      palette: props.palette,
      styles: props.styles,
      selected: props.selected,
      sceneMode: props.sceneMode,
      coupleSeatIds: props.coupleSeatIds,
    },
    (id) => emit("place", id),
    () => {
      if (props.floorId) handle?.switchFloor(props.floorId);
      emit("ready");
    },
    (err) => emit("failure", err),
    (pct) => emit("zoom", pct),
    (items) => { markers.value = items; },
    (point) => { cursor.value = point; },
    (snapshot) => {
      emit("viewport", snapshot);
    },
    (point) => emit("canvasTap", point),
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
  () =>
    [
      props.palette,
      props.styles,
      props.selected,
      props.underlayImages,
      props.hideUnderlay,
      props.sceneMode,
      props.coupleSeatIds,
    ] as const,
  ([
    palette,
    styles,
    selected,
    underlayImages,
    hideUnderlay,
    sceneMode,
    coupleSeatIds,
  ]) => {
    handle?.update({
      palette,
      styles,
      selected,
      underlayImages,
      hideUnderlay,
      sceneMode,
      coupleSeatIds,
    });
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
  zoomToAt: (
    targetZoomPct: number,
    clientPoint?: { clientX: number; clientY: number },
  ) => handle?.zoomToAt(targetZoomPct, clientPoint),
  zoomToSeatSize: (
    targetSeatPx: number,
    minZoomPct: number,
    clientPoint?: { clientX: number; clientY: number },
  ) => handle?.zoomToSeatSize(targetSeatPx, minZoomPct, clientPoint),
  panToWorld: (x: number, z: number) => handle?.panToWorld(x, z),
  focus: (placeId: string) => handle?.focus(placeId),
});
</script>

<template>
  <div
    class="seat-map-host"
    data-testid="seat-map-host"
    @contextmenu.prevent
  >
    <div ref="hostEl" class="seat-map-surface"></div>
    <span
      v-for="marker in markers"
      :key="marker.id"
      class="selection-marker"
      data-testid="selection-marker"
      aria-hidden="true"
      :style="{
        left: marker.x + 'px', top: marker.y + 'px',
        width: marker.width + 'px', height: marker.height + 'px',
        background: marker.background, color: marker.color,
      }"
    >{{ marker.label }}</span>
    <span v-if="cursor" class="keyboard-cursor" role="status"
      :style="{ left: cursor.x + 'px', top: cursor.y + 'px' }">{{ cursor.label }}</span>
  </div>
</template>

<style scoped lang="less">
.keyboard-cursor {
  position: absolute;
  z-index: 5;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  border: 3px solid #12365d;
  box-shadow: 0 0 0 2px white;
  transform: translate(-50%, -50%);
  pointer-events: none;
  overflow: hidden;
  white-space: nowrap;
  text-indent: 100%;
}
.seat-map-host {
  width: 100%;
  height: 100%;
  max-width: 100%;
  overflow: hidden;
  position: relative;
  touch-action: none;
  -webkit-touch-callout: none;
  -webkit-user-select: none;
  user-select: none;
  background: #eef1f6;
}

.seat-map-surface {
  position: absolute;
  inset: 0;
  -webkit-touch-callout: none;
  -webkit-user-select: none;
  user-select: none;
}
.selection-marker {
  position: absolute;
  transform: translate(-50%, -50%);
  display: grid;
  place-items: center;
  font: 600 12px system-ui, sans-serif;
  border-radius: 99px;
  pointer-events: none;
  box-shadow: 0 0 0 1px white;
}

.seat-map-host :deep(canvas) {
  display: block;
  max-width: 100%;
  max-height: 100%;
  -webkit-touch-callout: none;
  -webkit-user-select: none;
  user-select: none;
}
</style>
