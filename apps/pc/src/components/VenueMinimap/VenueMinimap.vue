<script setup lang="ts">
import { computed, ref } from "vue";
import { Map as MapIcon, Maximize, Minimize2 } from "@lucide/vue";
import type { Block } from "@itagan/venue-engine";
import { geometry } from "@itagan/venue-engine/layout";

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

const items = computed(() =>
  props.blocks.map((b) => {
    const g = geometry(b);
    const rad = ((b.rotation || 0) * Math.PI) / 180;
    const cos = Math.abs(Math.cos(rad));
    const sin = Math.abs(Math.sin(rad));
    const bw = Math.max(8, g.w * cos + g.h * sin);
    const bh = Math.max(8, g.w * sin + g.h * cos);
    return {
      id: b.id,
      kind: b.kind,
      x: b.x - bw / 2,
      y: b.y - bh / 2,
      w: bw,
      h: bh,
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

/** 联合所有对象与当前视口计算鸟瞰图世界包围盒。 */
const worldBox = computed(() => {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const it of items.value) {
    minX = Math.min(minX, it.x);
    minY = Math.min(minY, it.y);
    maxX = Math.max(maxX, it.x + it.w);
    maxY = Math.max(maxY, it.y + it.h);
  }
  if (!Number.isFinite(minX)) {
    minX = viewport.value.x;
    minY = viewport.value.y;
    maxX = viewport.value.x + Math.max(200, viewport.value.w);
    maxY = viewport.value.y + Math.max(120, viewport.value.h);
  }
  const spanX = Math.max(100, maxX - minX);
  const spanY = Math.max(80, maxY - minY);
  const padX = spanX * 0.1;
  const padY = spanY * 0.12;
  return {
    x: minX - padX,
    y: minY - padY,
    w: spanX + padX * 2,
    h: spanY + padY * 2,
  };
});

const mapSize = computed(() => {
  const maxW = 160;
  const maxH = 96;
  const scale = Math.min(maxW / worldBox.value.w, maxH / worldBox.value.h);
  return {
    width: Math.max(80, Math.round(worldBox.value.w * scale)),
    height: Math.max(52, Math.round(worldBox.value.h * scale)),
  };
});

/**
 * 将小地图上的指针屏幕坐标换算为场馆世界坐标。
 *
 * @param event 指针事件对象
 * @returns 世界坐标点；超出可映射范围时返回 undefined
 */
function pointToWorld(event: PointerEvent): { x: number; y: number } | undefined {
  const rect = mapSvg.value?.getBoundingClientRect();
  if (!rect || rect.width <= 0 || rect.height <= 0) return undefined;
  const rx = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
  const ry = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
  return {
    x: worldBox.value.x + rx * worldBox.value.w,
    y: worldBox.value.y + ry * worldBox.value.h,
  };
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
      <header class="minimap-head">
        <span>鸟瞰导航</span>
        <div class="minimap-actions">
          <button
            type="button"
            class="minimap-icon-btn"
            aria-label="适应全场"
            title="适应全场"
            @click="emit('fit')"
          >
            <Maximize :size="12" aria-hidden="true" />
          </button>
          <button
            type="button"
            class="minimap-icon-btn"
            aria-label="收起鸟瞰图"
            title="收起鸟瞰图"
            @click="emit('toggle', false)"
          >
            <Minimize2 :size="12" aria-hidden="true" />
          </button>
        </div>
      </header>
      <svg
        ref="mapSvg"
        class="minimap-svg"
        :style="{ width: `${mapSize.width}px`, height: `${mapSize.height}px` }"
        :viewBox="`${worldBox.x} ${worldBox.y} ${worldBox.w} ${worldBox.h}`"
        preserveAspectRatio="none"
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

<style scoped>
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
  display: grid;
  gap: 4px;
  padding: 5px 6px;
  border: 1px solid #d7e2df;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.95);
  backdrop-filter: blur(10px);
  box-shadow: 0 8px 22px rgba(15, 23, 42, 0.12);
}
.minimap-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  height: 18px;
  padding: 0 2px;
  font-size: 11px;
  color: #475569;
  font-weight: 500;
}
.minimap-actions {
  display: flex;
  align-items: center;
  gap: 2px;
}
.minimap-icon-btn {
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: #475569;
  cursor: pointer;
}
.minimap-icon-btn:hover {
  background: #e6f4f1;
  color: #087764;
}
.minimap-svg {
  display: block;
  cursor: crosshair;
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
