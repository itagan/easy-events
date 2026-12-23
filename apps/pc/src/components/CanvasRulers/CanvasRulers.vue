<script setup lang="ts">
import { computed } from "vue";
import { rulerTicks } from "@itagan/venue-engine/geometry";
const props = defineProps<{
  camera: {
    x: number;
    y: number;
    width: number;
    height: number;
    scale: number;
  };
  metersPerUnit: number;
}>();
/**
 * 根据视口偏移与长度计算标尺刻度坐标与显示标签。
 *
 * @param offset 像素偏移量
 * @param length 标尺可视长度
 * @returns 刻度列表
 */
function ticks(offset: number, length: number) {
  const px = props.camera.scale / props.metersPerUnit;
  return rulerTicks((20 - offset) / px, (length - offset) / px, px, 64).map(
    (t) => ({ ...t, position: Math.round(offset + t.value * px) + 0.5 }),
  );
}
const horizontal = computed(() => ticks(props.camera.x, props.camera.width));
const vertical = computed(() => ticks(props.camera.y, props.camera.height));
</script>
<template>
  <svg class="axes" aria-hidden="true">
    <rect width="100%" height="20" />
    <rect width="20" height="100%" />
    <path :d="'M20 ' + camera.height + 'V20H' + camera.width" />
    <g
      v-for="t in horizontal"
      :key="'x' + t.value"
      :transform="'translate(' + t.position + ',0)'"
    >
      <path :d="t.major ? 'M0 13V20' : 'M0 16V20'" />
      <text v-if="t.major" y="10">{{ t.label }}</text>
    </g>
    <g
      v-for="t in vertical"
      :key="'y' + t.value"
      :transform="'translate(0,' + t.position + ')'"
    >
      <path :d="t.major ? 'M13 0H20' : 'M16 0H20'" />
      <text v-if="t.major" transform="rotate(-90)" y="10">{{ t.label }}</text>
    </g>
    <rect width="20" height="20" />
    <text x="10" y="13">m</text>
  </svg>
</template>
<style scoped lang="less">
.axes {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  fill: #fff;
}
.axes path {
  stroke: #a6bdb9;
  fill: none;
}
.axes text {
  font: 10px system-ui;
  fill: #426663;
  text-anchor: middle;
}
</style>
