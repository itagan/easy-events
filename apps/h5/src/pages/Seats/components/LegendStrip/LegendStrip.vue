<script setup lang="ts">
import { computed } from "vue";
import type { SeatSkinId } from "../../../../map/seatSkins";
import SeatSkinIcon from "../../../../components/SeatSkinIcon/SeatSkinIcon.vue";

const props = defineProps<{
  cinema?: boolean;
  /** 当前生效的座位皮肤 ID（用于同步图例形状与文案） */
  seatSkin?: SeatSkinId;
}>();

const selectedLabel = computed(() => {
  if (props.cinema) return "已选";
  return props.seatSkin === "solid" || !props.seatSkin ? "描边=已选" : "对勾=已选";
});
const selectedColor = computed(() =>
  props.seatSkin === "armchair" ? "#3f3518" : "#10b981",
);
const isRound = computed(() => props.seatSkin === "circle");
</script>

<template>
  <div class="legend-strip" :class="{ 'is-cinema': cinema, 'is-circle': isRound }">
    <span class="leg">
      <SeatSkinIcon
        v-if="seatSkin === 'armchair'"
        skin="armchair"
        color="#e5e7eb"
        :size="11"
      />
      <i v-else class="swatch-sold" />
      已售
    </span>
    <span class="leg">
      <SeatSkinIcon
        v-if="seatSkin && seatSkin !== 'solid'"
        :skin="seatSkin"
        color="#e98549"
        :size="11"
      />
      <i v-else class="swatch-open" />
      {{ cinema ? "可选" : "价位色=可选" }}
    </span>
    <span class="leg">
      <i
        v-if="seatSkin && seatSkin !== 'solid'"
        class="swatch-check"
        :class="{ 'is-circle': isRound }"
        :style="{ background: selectedColor }"
      />
      <i v-else class="swatch-selected" />
      {{ selectedLabel }}
    </span>
    <span class="leg"><i class="swatch-disabled" />不可售</span>
    <span class="leg"><i class="swatch-access" />无障碍/陪同</span>
  </div>
</template>

<style scoped lang="less">
.legend-strip {
  flex-shrink: 0;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 4px 12px;
  padding: 6px 10px;
  background: #ffffff;
  border-top: 1px solid #e5e7eb;
  font-size: 11px;
  line-height: 1.3;
  color: #4b5563;
}

.leg {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  white-space: nowrap;
  flex-shrink: 0;
}

.leg i {
  width: 10px;
  height: 10px;
  flex-shrink: 0;
  border-radius: 3px;
  display: inline-block;
  box-sizing: border-box;
}

.legend-strip.is-circle .leg i {
  border-radius: 999px;
}

.swatch-open {
  background: linear-gradient(135deg, #e98549 0%, #248d86 50%, #778bd1 100%);
}

.swatch-selected {
  background: #0f172a;
  box-shadow: inset 0 0 0 2px #fff;
  border: 1.5px solid #0f172a;
}

.swatch-check {
  position: relative;
}

.swatch-check::after {
  content: "";
  position: absolute;
  left: 3px;
  top: 1.5px;
  width: 3px;
  height: 5.5px;
  border: solid #fff;
  border-width: 0 1.4px 1.4px 0;
  transform: rotate(40deg);
}

.swatch-sold {
  background: #d1d5db;
}

.swatch-disabled {
  background: #9ca3af;
}

.swatch-access {
  background: transparent;
  border: 1.5px solid #248d86;
}

.legend-strip.is-cinema {
  background: #f5f6f8;
  border-top: none;
  border-bottom: 1px solid #eceef2;
  color: #64748b;
}
</style>
