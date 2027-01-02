<script setup lang="ts">
import { formatCents } from "../../../../domain/pricing";
import SeatSkinIcon from "../../../../components/SeatSkinIcon/SeatSkinIcon.vue";
import type { SeatsControlsBarEmits, SeatsControlsBarProps } from "./type";

/** 组件外部传入属性 */
const props = defineProps<SeatsControlsBarProps>();

/** 组件对外派发事件 */
const emit = defineEmits<SeatsControlsBarEmits>();

/** 快捷连座推荐人数预设 */
const QUICK_RECOMMEND_COUNTS = [1, 2, 3, 4] as const;

/**
 * 减少自定义连座推荐人数（下限 1）。
 */
function decrementRecCount(): void {
  emit("update:recCount", Math.max(1, props.recCount - 1));
}

/**
 * 增加自定义连座推荐人数（上限 `maxRecCount`）。
 */
function incrementRecCount(): void {
  emit("update:recCount", Math.min(props.maxRecCount, props.recCount + 1));
}

/**
 * 触发当前自定义人数的连座推荐。
 */
function triggerCustomRecommend(): void {
  emit("recommend", Math.min(props.recCount, props.maxRecCount));
}
</script>

<template>
  <div class="controls-bar">
    <div v-if="!showMacroOverview" class="floor-tabs">
      <button
        v-if="zoneFirst"
        type="button"
        class="floor-tab"
        :class="{ 'is-active': !hasActiveZone && !fallbackListMode }"
        data-testid="btn-zone-overview"
        @click="emit('selectOverview')"
      >
        全场概览
      </button>
      <button
        v-for="f in floors"
        :key="f.id"
        type="button"
        class="floor-tab"
        :class="{
          'is-active':
            activeFloorId === f.id &&
            (!zoneFirst || hasActiveZone || fallbackListMode),
        }"
        @click="emit('selectFloor', f.id)"
      >
        {{ f.name }}
      </button>
    </div>

    <div class="price-chips">
      <button
        type="button"
        class="p-chip"
        :class="{ 'is-active': priceFilter === 'all' }"
        @click="emit('update:priceFilter', 'all')"
      >
        全部价位
      </button>
      <button
        v-for="b in bands"
        :key="b.id"
        type="button"
        class="p-chip"
        :class="{ 'is-active': priceFilter === b.id }"
        @click="emit('update:priceFilter', b.id)"
      >
        <SeatSkinIcon :skin="seatSkin" :color="b.color" :size="12" />
        <span class="tnum">
          {{ b.name }} {{ b.minCents !== null ? formatCents(b.minCents) : "" }}{{ b.hasMultiplePrices ? "起" : "" }}
        </span>
      </button>
    </div>

    <button
      v-if="crossFloorHint"
      type="button"
      class="cross-floor-hint"
      data-testid="cross-floor-hint"
      @click="emit('selectFloor', crossFloorHint.floorId)"
    >
      切至「{{ crossFloorHint.floorName }}」余 {{ crossFloorHint.count }} 席 →
    </button>

    <div
      v-if="showRecommend"
      class="recommend-row"
      data-testid="recommend-row"
    >
      <span class="rec-label">{{ recModeLabel || "智能连座" }}</span>
      <button
        v-for="n in QUICK_RECOMMEND_COUNTS"
        :key="n"
        type="button"
        class="rec-btn"
        :data-testid="`btn-rec-${n}`"
        @click="emit('recommend', n)"
      >
        {{ n }}座
      </button>
      <span class="rec-stepper">
        <button
          type="button"
          class="rec-step-btn"
          :disabled="recCount <= 1"
          aria-label="减少连座数量"
          @click="decrementRecCount"
        >
          −
        </button>
        <button
          type="button"
          class="rec-go-btn tnum"
          data-testid="btn-rec-custom"
          @click="triggerCustomRecommend"
        >
          找{{ Math.min(recCount, maxRecCount) }}座
        </button>
        <button
          type="button"
          class="rec-step-btn"
          :disabled="recCount >= maxRecCount"
          aria-label="增加连座数量"
          @click="incrementRecCount"
        >
          ＋
        </button>
      </span>
    </div>
  </div>
</template>

<style scoped lang="less">
.controls-bar {
  position: relative;
  flex-shrink: 0;
  background: #ffffff;
  border-bottom: 1px solid #e5e7eb;
  padding: 6px 12px 8px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  z-index: 14;
}

.floor-tabs {
  display: flex;
  gap: 6px;
  overflow-x: auto;
  scrollbar-width: none;
}

.floor-tab {
  flex-shrink: 0;
  min-height: 30px;
  padding: 0 12px;
  border-radius: 8px;
  border: none;
  background: #f0f2f5;
  font-size: 12px;
  font-weight: 500;
  color: #4b5563;
  cursor: pointer;
}

.floor-tab.is-active {
  background: #111827;
  color: #ffffff;
  font-weight: 600;
}

.price-chips {
  display: flex;
  gap: 6px;
  overflow-x: auto;
  scrollbar-width: none;
}

.p-chip {
  flex-shrink: 0;
  min-height: 28px;
  padding: 0 10px;
  border-radius: 999px;
  border: 1px solid #e5e7eb;
  background: #ffffff;
  font-size: 12px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  cursor: pointer;
}

.p-chip.is-active {
  border-color: #111827;
  background: #111827;
  color: #ffffff;
}

.dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}

.cross-floor-hint {
  position: absolute;
  top: 100%;
  left: 50%;
  transform: translateX(-50%);
  display: inline-flex;
  align-items: center;
  width: fit-content;
  margin-top: 8px;
  padding: 4px 12px;
  border: 1px solid #c7d2fe;
  border-radius: 999px;
  background: rgba(238, 242, 255, 0.96);
  backdrop-filter: blur(6px);
  box-shadow: 0 2px 10px rgba(67, 56, 202, 0.14);
  color: #4338ca;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
  z-index: 12;
}

.recommend-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding-top: 2px;
  min-height: 28px;
}

.rec-label {
  font-size: 11px;
  color: #6b7280;
  font-weight: 600;
  flex-shrink: 0;
}

.rec-btn {
  flex-shrink: 0;
  padding: 3px 10px;
  border-radius: 999px;
  border: 1px solid #fecdd3;
  background: #fff1f2;
  color: #e11d48;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}

.rec-stepper {
  margin-left: auto;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  border: 1px solid #e2e8f0;
  border-radius: 999px;
  background: #f8fafc;
  overflow: hidden;
}

.rec-step-btn {
  width: 24px;
  height: 22px;
  border: none;
  background: transparent;
  color: #334155;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
}

.rec-step-btn:disabled {
  color: #cbd5e1;
  cursor: not-allowed;
}

.rec-go-btn {
  height: 22px;
  padding: 0 7px;
  border: none;
  border-left: 1px solid #e2e8f0;
  border-right: 1px solid #e2e8f0;
  background: #ffffff;
  color: #4f46e5;
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
}
</style>
