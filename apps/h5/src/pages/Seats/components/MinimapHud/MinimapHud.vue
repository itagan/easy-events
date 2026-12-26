<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import type { VenueDocument, VenueEntity } from "@itagan/venue-engine";
import type { ViewportSnapshot } from "../../../../map/port";

/** 组件外部传入属性 */
const props = defineProps<{
  /** 场馆渲染文档 */
  document: VenueDocument;
  /** 当前展示楼层 ID */
  floorId: string;
  /** 实时视口与世界边界快照 */
  viewport: ViewportSnapshot | null;
  /** 价位区颜色调色板 */
  palette: readonly { id: string; color: string }[];
}>();

/** 组件对外派发事件 */
const emit = defineEmits<{
  fit: [];
  panTo: [x: number, z: number];
}>();

/** 停止操作后自动隐藏鸟瞰图并切回复位按钮的等待时长（毫秒） */
const IDLE_HIDE_MS = 2000;
/** 当前是否显示鸟瞰图卡片（隐藏时退化为「回到全局」按钮） */
const showMinimap = ref(false);
/** 鸟瞰图 SVG 元素引用，用于 pointer 坐标换算 */
const svgRef = ref<SVGSVGElement | null>(null);
/** 自动隐藏计时器句柄 */
let idleTimer: ReturnType<typeof setTimeout> | undefined;
/** 是否正在鸟瞰图上拖拽定位 */
let dragging = false;

/** 当前缩放倍率是否已超出全局视图阈值（超过 108% 显示 HUD） */
const isZoomed = computed(() => (props.viewport?.zoom ?? 100) > 108);

/**
 * 清除鸟瞰图自动隐藏定时器。
 */
function clearIdleTimer() {
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = undefined;
  }
}

/**
 * 重新调度鸟瞰图在空闲 `IDLE_HIDE_MS` 后自动收起。
 */
function scheduleHide() {
  clearIdleTimer();
  idleTimer = setTimeout(() => {
    if (!dragging) showMinimap.value = false;
  }, IDLE_HIDE_MS);
}

watch(
  () => [
    props.viewport?.zoom,
    props.viewport?.visibleRect.x,
    props.viewport?.visibleRect.z,
  ],
  ([zoom]) => {
    if ((zoom ?? 100) <= 108) {
      clearIdleTimer();
      showMinimap.value = false;
      return;
    }
    showMinimap.value = true;
    scheduleHide();
  },
);

onBeforeUnmount(() => {
  clearIdleTimer();
});

const bandColorMap = computed(
  () => new Map(props.palette.map((p) => [p.id, p.color])),
);

const floorEntities = computed<VenueEntity[]>(() => {
  const entities = props.document.entities;
  if (!props.floorId) return entities;
  return entities.filter((e) => e.floorId === props.floorId);
});

const mapBox = computed(() => {
  const wb = props.viewport?.worldBounds;
  let minX = wb?.minX ?? Infinity;
  let maxX = wb?.maxX ?? -Infinity;
  let minZ = wb?.minZ ?? Infinity;
  let maxZ = wb?.maxZ ?? -Infinity;

  if (!Number.isFinite(minX) || !Number.isFinite(maxX) || maxX <= minX) {
    minX = Infinity;
    maxX = -Infinity;
    minZ = Infinity;
    maxZ = -Infinity;
    for (const e of floorEntities.value) {
      const hw = Math.max(1, (e.width || 4) / 2);
      const hd = Math.max(1, (e.depth || 4) / 2);
      const r = Math.hypot(hw, hd);
      minX = Math.min(minX, e.position.x - r);
      maxX = Math.max(maxX, e.position.x + r);
      minZ = Math.min(minZ, e.position.z - r);
      maxZ = Math.max(maxZ, e.position.z + r);
    }
  }
  if (!Number.isFinite(minX) || maxX <= minX) {
    return { minX: -50, maxX: 50, minZ: -50, maxZ: 50, w: 100, h: 100 };
  }
  const spanX = Math.max(10, maxX - minX);
  const spanZ = Math.max(10, maxZ - minZ);
  const padX = spanX * 0.08;
  const padZ = spanZ * 0.08;
  return {
    minX: minX - padX,
    maxX: maxX + padX,
    minZ: minZ - padZ,
    maxZ: maxZ + padZ,
    w: spanX + padX * 2,
    h: spanZ + padZ * 2,
  };
});

const viewBoxStr = computed(() => {
  const b = mapBox.value;
  return `${b.minX.toFixed(2)} ${b.minZ.toFixed(2)} ${b.w.toFixed(2)} ${b.h.toFixed(2)}`;
});

const strokeUnit = computed(() => Math.max(0.2, Math.max(mapBox.value.w, mapBox.value.h) / 110));

const viewportRect = computed(() => {
  const vr = props.viewport?.visibleRect;
  if (!vr || vr.w <= 0 || vr.h <= 0) return null;
  return { x: vr.x, y: vr.z, w: vr.w, h: vr.h };
});

/**
 * 计算场馆实体在鸟瞰图中的填充色。
 *
 * @param e 场馆实体
 * @returns 十六进制颜色字符串
 */
function entityFill(e: VenueEntity): string {
  if (e.kind === "stage") return "#9ca3af";
  if (e.kind === "rows" || e.kind === "standing" || e.kind === "table") {
    return (e.styleId && bandColorMap.value.get(e.styleId)) || "#cbd5e1";
  }
  return "#94a3b8";
}

/**
 * 计算场馆实体在鸟瞰图中的透明度。
 *
 * @param e 场馆实体
 * @returns 0~1 透明度数值
 */
function entityOpacity(e: VenueEntity): number {
  if (e.kind === "stage") return 0.9;
  if (e.kind === "rows" || e.kind === "standing" || e.kind === "table") {
    return 0.72;
  }
  return 0.35;
}

/**
 * 将鸟瞰图 SVG 上的指针屏幕坐标换算为世界坐标并派发 `panTo` 事件。
 *
 * @param e 指针事件对象
 */
function panFromPointer(e: PointerEvent) {
  const svg = svgRef.value;
  if (!svg) return;
  const rect = svg.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;
  const b = mapBox.value;
  const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
  const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
  emit("panTo", b.minX + nx * b.w, b.minZ + ny * b.h);
}

/**
 * 处理鸟瞰图指针按下事件：开启拖拽、暂停自动隐藏并立即定位。
 *
 * @param e 指针事件对象
 */
function onPointerDown(e: PointerEvent) {
  dragging = true;
  clearIdleTimer();
  (e.currentTarget as Element | null)?.setPointerCapture?.(e.pointerId);
  panFromPointer(e);
}

/**
 * 处理鸟瞰图指针移动事件：拖拽中持续同步相机位置。
 *
 * @param e 指针事件对象
 */
function onPointerMove(e: PointerEvent) {
  if (!dragging) return;
  panFromPointer(e);
}

/**
 * 处理鸟瞰图指针抬起/取消事件：结束拖拽并重新开启自动隐藏计时。
 */
function onPointerUp() {
  if (!dragging) return;
  dragging = false;
  scheduleHide();
}
</script>

<template>
  <Transition name="hud-fade">
    <div v-if="isZoomed" class="minimap-hud-wrap">
      <Transition name="hud-swap" mode="out-in">
        <div
          v-if="showMinimap"
          key="minimap"
          class="minimap-card"
          data-testid="minimap-hud"
        >
          <svg
            ref="svgRef"
            class="minimap-svg"
            :viewBox="viewBoxStr"
            preserveAspectRatio="xMidYMid meet"
            @pointerdown.stop="onPointerDown"
            @pointermove.stop="onPointerMove"
            @pointerup.stop="onPointerUp"
            @pointercancel.stop="onPointerUp"
          >
            <g v-for="e in floorEntities" :key="e.id">
              <rect
                v-if="e.width && e.depth"
                :x="-e.width / 2"
                :y="-e.depth / 2"
                :width="e.width"
                :height="e.depth"
                :rx="strokeUnit"
                :fill="entityFill(e)"
                :fill-opacity="entityOpacity(e)"
                :transform="`translate(${e.position.x} ${e.position.z}) rotate(${e.rotation ?? 0})`"
              />
            </g>
            <rect
              v-if="viewportRect"
              class="minimap-viewport"
              :x="viewportRect.x"
              :y="viewportRect.y"
              :width="viewportRect.w"
              :height="viewportRect.h"
              :stroke-width="strokeUnit * 1.8"
              fill="rgba(236, 72, 153, 0.14)"
              stroke="#ec4899"
            />
          </svg>
        </div>

        <button
          v-else
          key="back"
          type="button"
          class="back-global-pill"
          data-testid="btn-back-to-global"
          @click="emit('fit')"
        >
          ⊞ 回到全局
        </button>
      </Transition>
    </div>
  </Transition>
</template>

<style scoped lang="less">
.minimap-hud-wrap {
  position: absolute;
  top: 10px;
  right: 10px;
  z-index: 12;
  pointer-events: auto;
}

.minimap-card {
  width: 118px;
  height: 118px;
  padding: 6px;
  border-radius: 10px;
  background: rgba(55, 65, 81, 0.88);
  backdrop-filter: blur(8px);
  box-shadow: 0 4px 14px rgba(15, 23, 42, 0.22);
  border: 1px solid rgba(255, 255, 255, 0.16);
  touch-action: none;
}

.minimap-svg {
  width: 100%;
  height: 100%;
  display: block;
  overflow: hidden;
  border-radius: 4px;
}

.minimap-viewport {
  pointer-events: none;
}

.back-global-pill {
  padding: 7px 12px;
  border-radius: 999px;
  border: 1px solid rgba(255, 255, 255, 0.18);
  background: rgba(31, 41, 55, 0.84);
  backdrop-filter: blur(8px);
  color: #ffffff;
  font-size: 12px;
  font-weight: 600;
  line-height: 1;
  box-shadow: 0 4px 12px rgba(15, 23, 42, 0.18);
  cursor: pointer;
}

.hud-fade-enter-active,
.hud-fade-leave-active {
  transition: opacity 0.22s ease, transform 0.22s cubic-bezier(0.22, 1, 0.36, 1);
}

.hud-fade-enter-from,
.hud-fade-leave-to {
  opacity: 0;
  transform: translateY(-6px) scale(0.94);
}

.hud-swap-enter-active,
.hud-swap-leave-active {
  transition: opacity 0.2s ease, transform 0.2s cubic-bezier(0.22, 1, 0.36, 1);
  transform-origin: top right;
}

.hud-swap-enter-from,
.hud-swap-leave-to {
  opacity: 0;
  transform: scale(0.9);
}
</style>
