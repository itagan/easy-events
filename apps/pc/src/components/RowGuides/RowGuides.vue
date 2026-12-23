<script setup lang="ts">
import { computed, ref } from "vue";
import { aisleCuts } from "@itagan/venue-engine/core";
import { seats, rowCount } from "@itagan/venue-engine/layout";
import { world } from "@itagan/venue-engine/geometry";
import { type Block } from "@itagan/venue-engine";
const props = defineProps<{
  block: Block;
  camera: { x: number; y: number; scale: number };
  action: "拆分" | "过道";
}>();
const emit = defineEmits<{
  split: [after: number];
  aisles: [cuts: number[]];
}>();
const cuts = computed(() => aisleCuts(props.block));
const hover = ref(0),
  drag = ref(0);
const guides = computed(() => {
  const b = props.block,
    c = props.camera;
  const grid = seats({
    ...b,
    overrides: Object.fromEntries(
      Object.entries(b.overrides).map(([k, m]) => [
        k,
        { fit: m.fit, offset: m.offset },
      ]),
    ),
  });
  return Array.from({ length: b.cols - 1 }, (_, i) => {
    const after = i + 1;
    let offset = 0;
    const path = [];
    for (let r = 0; r < b.rows; r++) {
      const n = rowCount(b, r);
      const k =
        offset +
        (b.layout === "fan" ? Math.round((after * n) / b.cols) : after);
      const l = grid[k - 1],
        h = grid[k];
      const p = world(b, { x: (l.x + h.x) / 2, y: (l.y + h.y) / 2 });
      path.push({ x: p.x * c.scale + c.x, y: p.y * c.scale + c.y });
      offset += n;
    }
    return {
      after,
      label:
        (b.mirrored ? grid[after] : grid[after - 1]).num +
        " / " +
        (b.mirrored ? grid[after - 1] : grid[after]).num,
      path,
      active: cuts.value.includes(after),
      points: path.map((p) => p.x + "," + p.y).join(" "),
    };
  });
});
/**
 * 将指定的通道分割位置应用到当前编辑块。
 *
 * @param after 第几个座位之后插入通道
 */
function apply(after: number) {
  if (props.action === "拆分") return emit("split", after);
  const next = new Set(cuts.value);
  if (next.has(after)) next.delete(after);
  else next.add(after);
  emit("aisles", [...next]);
}
/**
 * 按下通道拖拽手柄并记录起始拖拽状态。
 *
 * @param e 指针按下事件
 * @param n 初始通道位置索引
 */
function down(e: PointerEvent, n: number) {
  if (e.button !== 0) return;
  drag.value = hover.value = n;
  (e.currentTarget as Element).setPointerCapture(e.pointerId);
}
/**
 * 拖拽过程中实时更新通道引导线位置。
 *
 * @param e 指针移动事件
 */
function move(e: PointerEvent) {
  if (
    !drag.value ||
    props.action === "拆分" ||
    !cuts.value.includes(drag.value)
  )
    return;
  const rect = (
    e.currentTarget as SVGElement
  ).ownerSVGElement!.getBoundingClientRect();
  let best = Infinity;
  for (const g of guides.value) {
    const p = g.path[0],
      dist = Math.hypot(
        p.x + rect.left - e.clientX,
        p.y + rect.top - e.clientY,
      );
    if (dist < best) {
      best = dist;
      hover.value = g.after;
    }
  }
}
/**
 * 释放指针并提交最终通道分割位置。
 */
function up() {
  const from = drag.value,
    to = hover.value;
  drag.value = hover.value = 0;
  if (!from || !to) return;
  if (from === to) apply(from);
  else if (!cuts.value.includes(to))
    emit("aisles", [...cuts.value.filter((n) => n !== from), to]);
}
</script>
<template>
  <svg class="guides">
    <g
      v-for="g in guides"
      :key="g.after"
      :class="{ active: g.active, hot: hover === g.after }"
    >
      <polyline
        v-if="g.active || hover === g.after"
        :points="g.points"
        stroke-width="3"
        fill="none"
        stroke-dasharray="5 3"
      />
      <g :transform="'translate(' + g.path[0].x + ',' + g.path[0].y + ')'">
        <circle
          :r="g.active || hover === g.after ? 7 : 4.5"
          role="button"
          tabindex="0"
          :aria-label="action + ' · 第 ' + g.after + ' 列后'"
          @pointerenter="!drag && (hover = g.after)"
          @pointerleave="!drag && (hover = 0)"
          @pointerdown="down($event, g.after)"
          @pointermove="move"
          @pointerup="up"
          @pointercancel="drag = hover = 0"
          @keydown.enter.stop="apply(g.after)"
        />
        <g v-if="hover === g.after">
          <rect
            x="-54"
            y="-34"
            width="108"
            height="21"
            rx="5"
            fill="#153b3a"
            stroke="none"
          />
          <text
            y="-19"
            stroke="none"
            fill="white"
            font-size="12"
            text-anchor="middle"
          >
            {{ g.label }} 座之间
          </text>
        </g>
      </g>
    </g>
  </svg>
</template>
<style scoped lang="less">
.guides {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  stroke: #096860;
}
circle:focus:not(:focus-visible) {
  outline: none;
}
circle {
  pointer-events: auto;
  cursor: pointer;
  touch-action: none;
  fill: white;
  stroke-width: 2;
}
.active,
.hot {
  stroke: #ea782f;
}
.active circle,
.hot circle {
  fill: #ea782f;
  stroke: white;
}
</style>
