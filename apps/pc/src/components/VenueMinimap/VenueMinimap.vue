<script setup lang="ts">
import { computed, ref } from "vue";
import { Map as MapIcon, Minimize2 } from "@lucide/vue";
import type { Block } from "@itagan/venue-engine";
import { geometry } from "@itagan/venue-engine/layout";
import {
  createMinimapProjection,
  documentBounds,
  entityBounds,
  type BoundsInput,
} from "@itagan/venue-engine/geometry";

/**
 * PC 座位设计器 2D 鸟瞰小地图（Minimap Navigator）。
 * 纯观察与视口导航组件：渲染当前区域排块/舞台/站区缩略轮廓与主画布视口框，
 * 单击或拖动即可将主画布相机中心平移至对应世界坐标。
 */
const props = defineProps<{
  blocks: readonly Block[];
  bands: readonly { id: string; color: string }[];
  camera: { x: number; y: number; scale: number; width: number; height: number };
  selectedIds?: readonly string[];
  open: boolean;
}>();

const emit = defineEmits<{
  toggle: [open: boolean];
  navigate: [x: number, y: number];
  fit: [];
}>();

const mapSvg = ref<SVGSVGElement>();
let dragging = false;

const selectedSet = computed(() => new Set(props.selectedIds ?? []));
const bandColors = computed(
  () => new Map(props.bands.map((b) => [b.id, b.color])),
);

const boundsInputs = computed<BoundsInput[]>(() =>
  props.blocks.map((b) => {
    const g = geometry(b);
    return {
      x: b.x,
      z: b.y,
      width: Math.max(8, g.w),
      depth: Math.max(8, g.h),
      rotation: b.rotation || 0,
    };
  }),
);

const items = computed(() =>
  props.blocks.map((b, idx) => {
    const box = entityBounds(boundsInputs.value[idx]);
    return {
      id: b.id,
      kind: b.kind,
      x: box.minX,
      y: box.minZ,
      w: Math.max(8, box.width),
      h: Math.max(8, box.depth),
      fill:
        b.kind === "stage"
          ? "#64748b"
          : b.kind === "text"
            ? "#cbd5e1"
            : bandColors.value.get(b.band) ?? "#248d86",
    };
  }),
);

/** 当前主画布视口对应的世界坐标矩形。 */
const viewport = computed(() => {
  const s = props.camera.scale || 1;
  return {
    x: -props.camera.x / s,
    y: -props.camera.y / s,
    w: props.camera.width / s,
    h: props.camera.height / s,
  };
});

/** 仅基于场馆对象计算鸟瞰图世界包围盒，避免平移或缩放主画布时底图抖动变形（复用 SDK documentBounds）。 */
const sdkWorldBox = computed(() =>
  boundsInputs.value.length > 0
    ? documentBounds(boundsInputs.value, 0.12)
    : documentBounds([], 0.12, {
        x: viewport.value.x,
        z: viewport.value.y,
        width: Math.max(200, viewport.value.w),
        depth: Math.max(120, viewport.value.h),
      }),
);

const worldBox = computed(() => ({
  x: sdkWorldBox.value.x,
  y: sdkWorldBox.value.z,
  w: Math.max(100, sdkWorldBox.value.width),
  h: Math.max(80, sdkWorldBox.value.depth),
}));

const projection = computed(() =>
  createMinimapProjection(
    {
      x: worldBox.value.x,
      z: worldBox.value.y,
      width: worldBox.value.w,
      depth: worldBox.value.h,
    },
    160,
    96,
    80,
    52,
  ),
);

const MINIMAP_WIDTH = 160;
const MINIMAP_HEIGHT = 96;

const mapSize = {
  width: MINIMAP_WIDTH,
  height: MINIMAP_HEIGHT,
};

/**
 * 将小地图上的指针屏幕坐标换算为场馆世界坐标（兼容 xMidYMid meet 等比居中）。
 *
 * @param event 指针事件对象
 * @returns 世界坐标点；超出可映射范围时返回 undefined
 */
function pointToWorld(event: PointerEvent): { x: number; y: number } | undefined {
  const svg = mapSvg.value;
  if (!svg) return undefined;
  const ctm = svg.getScreenCTM();
  if (ctm) {
    const pt = svg.createSVGPoint();
    pt.x = event.clientX;
    pt.y = event.clientY;
    const world = pt.matrixTransform(ctm.inverse());
    return { x: world.x, y: world.y };
  }
  const rect = svg.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return undefined;
  const rx = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
  const ry = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
  const pt = projection.value.toWorld(
    rx * projection.value.width,
    ry * projection.value.height,
  );
  return { x: pt.x, y: pt.z };
}

/**
 * 小地图按下指针时开始视口拖拽并立即定位中心。
 *
 * @param event 指针按下事件
 */
function onPointerDown(event: PointerEvent) {
  if (event.button !== 0 || !mapSvg.value) return;
  dragging = true;
  mapSvg.value.setPointerCapture(event.pointerId);
  const pt = pointToWorld(event);
  if (pt) emit("navigate", pt.x, pt.y);
}

/**
 * 小地图拖拽移动时连续同步主画布视口中心。
 *
 * @param event 指针移动事件
 */
function onPointerMove(event: PointerEvent) {
  if (!dragging) return;
  const pt = pointToWorld(event);
  if (pt) emit("navigate", pt.x, pt.y);
}

/**
 * 释放指针并结束小地图视口拖拽状态。
 *
 * @param event 指针抬起或取消事件
 */
function onPointerUp(event: PointerEvent) {
  if (!dragging) return;
  dragging = false;
  if (mapSvg.value?.hasPointerCapture(event.pointerId)) {
    mapSvg.value.releasePointerCapture(event.pointerId);
  }
}
</script>

<template>
  <div class="venue-minimap" :class="{ collapsed: !open }" aria-label="场馆鸟瞰小地图">
    <button
      v-if="!open"
      type="button"
      class="minimap-pill"
      aria-label="展开鸟瞰小地图"
      title="展开场馆鸟瞰导航图"
      @click="emit('toggle', true)"
    >
      <MapIcon :size="14" aria-hidden="true" />
      <span>鸟瞰</span>
    </button>
    <div v-else class="minimap-card">
      <button
        type="button"
        class="minimap-collapse-btn"
        aria-label="收起鸟瞰图"
        title="收起鸟瞰图"
        @click.stop="emit('toggle', false)"
      >
        <Minimize2 :size="12" aria-hidden="true" />
      </button>
      <svg
        ref="mapSvg"
        class="minimap-svg"
        :style="{ width: `${mapSize.width}px`, height: `${mapSize.height}px` }"
        :viewBox="`${worldBox.x} ${worldBox.y} ${worldBox.w} ${worldBox.h}`"
        preserveAspectRatio="xMidYMid meet"
        role="application"
        aria-label="点击或拖动可快速平移主画布视口"
        @pointerdown.stop="onPointerDown"
        @pointermove.stop="onPointerMove"
        @pointerup.stop="onPointerUp"
        @pointercancel.stop="onPointerUp"
      >
        <rect
          :x="worldBox.x"
          :y="worldBox.y"
          :width="worldBox.w"
          :height="worldBox.h"
          fill="#f8fafc"
        />
        <rect
          v-for="it in items"
          :key="it.id"
          :x="it.x"
          :y="it.y"
          :width="it.w"
          :height="it.h"
          :fill="it.fill"
          :fill-opacity="selectedSet.has(it.id) ? 0.95 : it.kind === 'stage' ? 0.8 : 0.65"
          :stroke="selectedSet.has(it.id) ? '#0f172a' : 'none'"
          stroke-width="1.2"
          vector-effect="non-scaling-stroke"
          pointer-events="none"
        />
        <rect
          class="minimap-view"
          :x="Math.max(worldBox.x, viewport.x)"
          :y="Math.max(worldBox.y, viewport.y)"
          :width="Math.max(10, Math.min(worldBox.x + worldBox.w, viewport.x + viewport.w) - Math.max(worldBox.x, viewport.x))"
          :height="Math.max(10, Math.min(worldBox.y + worldBox.h, viewport.y + viewport.h) - Math.max(worldBox.y, viewport.y))"
          vector-effect="non-scaling-stroke"
          pointer-events="none"
        />
      </svg>
    </div>
  </div>
</template>

<style scoped lang="less">
.venue-minimap {
  position: absolute;
  right: 16px;
  bottom: 58px;
  z-index: 6;
  pointer-events: auto;
}
.minimap-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 30px;
  padding: 0 10px;
  border: 1px solid #d7e2df;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.92);
  backdrop-filter: blur(8px);
  box-shadow: 0 4px 14px rgba(15, 23, 42, 0.08);
  color: #334155;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}
.minimap-pill:hover {
  border-color: #087764;
  color: #087764;
  background: #f0fdf9;
}
.minimap-card {
  position: relative;
  padding: 5px;
  border: 1px solid #d7e2df;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.94);
  backdrop-filter: blur(10px);
  box-shadow: 0 8px 22px rgba(15, 23, 42, 0.12);
}
.minimap-collapse-btn {
  position: absolute;
  top: 8px;
  right: 8px;
  z-index: 2;
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: 1px solid rgba(203, 213, 225, 0.8);
  border-radius: 5px;
  background: rgba(255, 255, 255, 0.86);
  backdrop-filter: blur(4px);
  color: #475569;
  cursor: pointer;
  opacity: 0.78;
  transition: opacity 0.15s ease, color 0.15s ease, border-color 0.15s ease, background 0.15s ease;
}
.minimap-card:hover .minimap-collapse-btn,
.minimap-collapse-btn:focus-visible {
  opacity: 1;
}
.minimap-collapse-btn:hover {
  background: #e6f4f1;
  border-color: #087764;
  color: #087764;
}
.minimap-svg {
  display: block;
  cursor: crosshair;
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
  touch-action: none;
}
.minimap-view {
  fill: rgba(8, 119, 100, 0.1);
  stroke: #087764;
  stroke-width: 1.5;
}
</style>
