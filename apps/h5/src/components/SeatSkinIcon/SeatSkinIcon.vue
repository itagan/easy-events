<script setup lang="ts">
import { computed } from "vue";
import type { SeatSkinId } from "../../map/seatSkins";

/**
 * 与画布座位皮肤保持一致的轻量 HUD 缩略图标组件（用于价位胶囊、已选座芯片与图例）。
 */
const props = withDefaults(
  defineProps<{
    /** 目标座位皮肤 ID */
    skin?: SeatSkinId;
    /** 图标主色（六位十六进制颜色字符串） */
    color?: string;
    /** 图标显示边长（像素，默认 12） */
    size?: number;
  }>(),
  {
    skin: "solid",
    color: "#94a3b8",
    size: 12,
  },
);

/**
 * 将十六进制颜色按比例压暗，用于扶手椅 SVG 描边层次。
 */
function darkenHex(hex: string, factor = 0.72): string {
  const clean = hex.trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return "#475569";
  const r = Math.max(0, Math.round(parseInt(clean.slice(0, 2), 16) * factor));
  const g = Math.max(0, Math.round(parseInt(clean.slice(2, 4), 16) * factor));
  const b = Math.max(0, Math.round(parseInt(clean.slice(4, 6), 16) * factor));
  return (
    "#" +
    r.toString(16).padStart(2, "0") +
    g.toString(16).padStart(2, "0") +
    b.toString(16).padStart(2, "0")
  );
}

/** 扶手椅描边色 */
const chairStroke = computed(() => darkenHex(props.color, 0.72));

/** 内联基础几何样式 */
const boxStyle = computed(() => ({
  width: `${props.size}px`,
  height: `${props.size}px`,
}));
</script>

<template>
  <svg
    v-if="skin === 'armchair'"
    class="seat-skin-icon is-armchair"
    :style="boxStyle"
    viewBox="0 0 18 18"
    aria-hidden="true"
  >
    <rect
      x="3.3"
      y="2.3"
      width="11.4"
      height="11.0"
      rx="3.2"
      :fill="color"
      :stroke="chairStroke"
      stroke-width="1.15"
    />
    <rect
      x="2.0"
      y="6.0"
      width="3.2"
      height="8.6"
      rx="1.4"
      :fill="color"
      :stroke="chairStroke"
      stroke-width="1.05"
    />
    <rect
      x="12.8"
      y="6.0"
      width="3.2"
      height="8.6"
      rx="1.4"
      :fill="color"
      :stroke="chairStroke"
      stroke-width="1.05"
    />
    <rect
      x="4.2"
      y="11.2"
      width="9.6"
      height="3.4"
      rx="1.2"
      :fill="color"
      :stroke="chairStroke"
      stroke-width="1.0"
    />
  </svg>
  <span
    v-else-if="skin === 'hollow'"
    class="seat-skin-icon is-hollow"
    :style="{ ...boxStyle, borderColor: color }"
    aria-hidden="true"
  />
  <span
    v-else-if="skin === 'circle'"
    class="seat-skin-icon is-circle"
    :style="{ ...boxStyle, background: color }"
    aria-hidden="true"
  />
  <span
    v-else
    class="seat-skin-icon is-solid"
    :style="{ ...boxStyle, background: color }"
    aria-hidden="true"
  />
</template>

<style scoped lang="less">
.seat-skin-icon {
  display: inline-block;
  flex-shrink: 0;
  box-sizing: border-box;
  vertical-align: middle;
}

.seat-skin-icon.is-circle {
  border-radius: 999px;
}

.seat-skin-icon.is-solid {
  border-radius: 3px;
}

.seat-skin-icon.is-hollow {
  border-radius: 3px;
  background: #ffffff;
  border: 1.6px solid currentColor;
}
</style>
