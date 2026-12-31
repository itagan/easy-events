<script setup lang="ts">
import { ArrowDownToLine, ScanLine, Trash2 } from "@lucide/vue";
import { ElInput, ElOption, ElSelect } from "element-plus";
import type { Block } from "@itagan/venue-engine";

/** 引导区独立属性面板入参 */
defineProps<{
  /** 当前选中的引导区多边形块 */
  block: Block;
  /** 落在当前多边形内的座位数 */
  enclosedCount: number;
}>();

/** 引导区独立属性面板对外事件 */
const emit = defineEmits<{
  /** 更新引导区名称 */
  (e: "rename", name: string): void;
  /** 切换引导区语义类型 */
  (e: "setPurpose", purpose: "guide" | "sweet-spot" | "sightline-note"): void;
  /** 更新引导区颜色（独立于票价区） */
  (e: "setColor", color: string): void;
  /** 选中当前多边形内的座位 */
  (e: "selectEnclosed"): void;
  /** 沉底到所有座位下方 */
  (e: "sendToBack"): void;
  /** 删除当前引导区 */
  (e: "remove"): void;
}>();

/** 常用视觉引导预设色 */
const PRESET_COLORS = [
  "#f43f5e",
  "#0ea5e9",
  "#f59e0b",
  "#10b981",
  "#8b5cf6",
  "#64748b",
];
</script>

<template>
  <div class="gz-panel" data-testid="guide-zone-panel">
    <h3 class="gz-title">
      <ScanLine class="gz-title-icon" />引导区属性
    </h3>
    <p class="gz-hint">
      纯视觉多边形轮廓，不占座位数、不参与售票。可直接在画布上拖动顶点自由调形。
    </p>

    <div class="gz-group">
      <span class="gz-label">引导区名称</span>
      <ElInput
        :model-value="block.name"
        maxlength="28"
        placeholder="如：黄金观影区"
        aria-label="引导区名称"
        @update:model-value="(v) => emit('rename', v)"
      />
    </div>

    <div class="gz-group">
      <span class="gz-label">引导类型</span>
      <ElSelect
        aria-label="引导类型"
        data-testid="guide-purpose-select"
        :model-value="block.objectType || 'guide'"
        style="width: 100%"
        @change="(v) => emit('setPurpose', v)"
      >
        <ElOption value="guide" label="通用引导区（纯视觉轮廓）" />
        <ElOption value="sweet-spot" label="黄金观影区（推荐联动）" />
        <ElOption value="sightline-note" label="遮挡提示区（视觉标注）" />
      </ElSelect>
    </div>

    <div class="gz-group">
      <span class="gz-label">轮廓颜色</span>
      <div class="gz-colors">
        <button
          v-for="c in PRESET_COLORS"
          :key="c"
          type="button"
          class="gz-swatch"
          :class="{ active: (block.color || '#f43f5e').toLowerCase() === c }"
          :style="{ background: c }"
          :aria-label="`选择颜色 ${c}`"
          @click="emit('setColor', c)"
        />
        <input
          type="color"
          class="gz-picker"
          :value="block.color || '#f43f5e'"
          aria-label="自定义引导区颜色"
          @input="(e) => emit('setColor', (e.target as HTMLInputElement).value)"
        />
      </div>
    </div>

    <div class="gz-actions">
      <button
        type="button"
        class="gz-btn"
        :disabled="!enclosedCount"
        @click="emit('selectEnclosed')"
      >
        选中区内 {{ enclosedCount }} 座
      </button>
      <button type="button" class="gz-btn" @click="emit('sendToBack')">
        <ArrowDownToLine class="gz-btn-icon" />沉底到座位下方
      </button>
    </div>

    <div class="gz-footer">
      <button
        type="button"
        class="gz-btn gz-btn-danger"
        @click="emit('remove')"
      >
        <Trash2 class="gz-btn-icon" />删除引导区
      </button>
    </div>
  </div>
</template>

<style scoped>
.gz-panel {
  display: flex;
  flex-direction: column;
  gap: 14px;
  text-align: left;
}

.gz-title {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  display: flex;
  align-items: center;
  gap: 6px;
  color: #0f172a;
}

.gz-title-icon {
  width: 15px;
  height: 15px;
  color: #08776d;
  flex-shrink: 0;
}

.gz-hint {
  margin: 0;
  font-size: 12px;
  color: #64748b;
  line-height: 1.5;
}

.gz-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
}

.gz-label {
  display: block;
  margin: 0;
  padding: 0;
  border: 0;
  font-size: 12px;
  font-weight: 500;
  color: #475569;
  line-height: 1.4;
  text-align: left;
}

.gz-colors {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 2px 0;
}

.gz-swatch {
  width: 22px;
  height: 22px;
  min-width: 22px;
  border-radius: 50%;
  border: 2px solid transparent;
  cursor: pointer;
  padding: 0;
  margin: 0;
  flex-shrink: 0;
  box-sizing: border-box;
}

.gz-swatch.active {
  border-color: #0f172a;
  box-shadow: 0 0 0 1px #ffffff inset;
}

.gz-picker {
  width: 28px;
  height: 22px;
  border: 1px solid #cbd5e1;
  border-radius: 4px;
  padding: 1px;
  margin: 0 0 0 auto;
  background: #fff;
  cursor: pointer;
  box-sizing: border-box;
}

.gz-actions {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.gz-btn {
  width: 100%;
  height: 32px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  margin: 0;
  padding: 0 12px;
  border: 1px solid #d5dddd;
  border-radius: 6px;
  background: #ffffff;
  color: #203636;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  box-sizing: border-box;
}

.gz-btn:hover:not(:disabled) {
  border-color: #08776d;
  color: #08776d;
  background: #f0fdfa;
}

.gz-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.gz-btn-icon {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
}

.gz-footer {
  padding-top: 10px;
  border-top: 1px solid #e2e8f0;
}

.gz-btn-danger {
  border-color: #fecaca;
  color: #dc2626;
  background: #fff5f5;
}

.gz-btn-danger:hover:not(:disabled) {
  border-color: #ef4444;
  color: #b91c1c;
  background: #fee2e2;
}
</style>
