<script setup lang="ts">
import { ElOption, ElSelect } from "element-plus";
import "element-plus/es/components/option/style/css";
import "element-plus/es/components/select/style/css";
import { Accessibility, Armchair, X } from "@lucide/vue";
import type { SeatExpansionItem, SeatInspectorPanelProps } from "./type";

/** 单座与多座检查器属性 */
defineProps<SeatInspectorPanelProps>();

/** 单座与多座检查器事件 */
const emit = defineEmits<{
  /** 退出编辑座位模式 */
  close: [];
  /** 切换框选或拖动微调模式 */
  "update:seatMove": [value: boolean];
  /** 恢复选中座位偏移原位 */
  "reset-offsets": [];
  /** 扩展选中范围（本排/本块/同分区/同价位） */
  "expand-seats": [scope: SeatExpansionItem["value"]];
  /** 恢复选中座位的自动排号 */
  "reset-row-label": [];
  /** 修改座位通用属性（rowLabel / access / note） */
  "seat-change": [key: string, value: Event | string];
  /** 设置物理禁用状态 */
  "set-disabled": [disabled: boolean];
  /** 批量替换自定义标签 */
  "set-tags": [value: Event];
  /** 快捷切换预设标签 */
  "toggle-tag": [tag: string];
}>();
</script>
<template>
  <section v-if="part === 'controls'" class="seat-panel">
    <h3>
      <Armchair />编辑座位<span class="space" /><button @click="emit('close')">
        <X />
      </button>
    </h3>
    <div class="segments">
      <button :class="{ active: !seatMove }" @click="emit('update:seatMove', false)">
        框选座位
      </button>
      <button :class="{ active: seatMove }" @click="emit('update:seatMove', true)">
        拖动座位
      </button>
    </div>
    <p v-if="seatMove" class="seat-hint">
      拖动选区微调位置，Shift
      限制方向。与其他座位或设施重叠时保留上一个有效位置。
    </p>
    <button
      class="outline wide seat-reset"
      v-if="picks.some((o) => o.b.overrides[o.s.key]?.offset)"
      @click="emit('reset-offsets')"
    >
      恢复座位原位
    </button>
    <div class="seat-summary">
      <strong>已选 {{ picks.length }} 个座位</strong>
      <p class="seat-meta">
        {{ areaName }} ·
        {{ picks.length ? selectedName : "点击或框选座位" }}
      </p>
      <p v-if="picks.length === 1" class="seat-meta">
        {{ picks[0].b.section || picks[0].b.name }} ·
        {{ picks[0].s.row ? picks[0].s.row + " 排" : "" }}
        {{ picks[0].s.num }} 座
      </p>
    </div>
    <div v-if="picks.length" class="pair seat-actions">
      <button
        v-for="scope in expansions"
        :key="scope.value"
        class="outline"
        @click="emit('expand-seats', scope.value)"
      >
        选中{{ scope.label }}
      </button>
    </div>
  </section>
  <section v-else-if="picks.length">
    <h3><Accessibility />座位属性</h3>
    <label>{{ picks.length === 1 ? "单座行标签" : "批量行标签" }}</label>
    <input
      class="field"
      :aria-label="picks.length === 1 ? '单座行标签' : '批量行标签'"
      maxlength="10"
      :value="commonRow"
      :placeholder="
        picks.length === 1
          ? '自动 · ' + (picks[0].s.autoRow || '无')
          : '输入统一标签，留空使用自动排号'
      "
      @change="emit('seat-change', 'rowLabel', $event)"
    />
    <button
      v-if="picks.some((p) => p.s.rowLabel)"
      class="outline wide restore"
      @click="emit('reset-row-label')"
    >
      恢复自动排号
    </button>
    <label>座位类型</label>
    <ElSelect
      aria-label="座位类型"
      data-testid="seat-access-select"
      :model-value="commonAccess"
      placeholder="多种类型"
      style="width: 100%"
      @change="(v: string) => emit('seat-change', 'access', v)"
    >
      <ElOption value="无" label="无" />
      <ElOption value="轮椅位" label="轮椅位" />
      <ElOption value="陪同座位" label="陪同座位" />
    </ElSelect>
    <label>物理状态</label>
    <div class="segments" data-testid="seat-disabled-segments">
      <button
        :class="{ active: commonDisabled === false }"
        @click="emit('set-disabled', false)"
      >
        正常可用
      </button>
      <button
        :class="{ active: commonDisabled === true }"
        @click="emit('set-disabled', true)"
      >
        物理禁用
      </button>
    </div>
    <label>状态标签（逗号分隔）</label>
    <input
      class="field"
      aria-label="座位标签"
      data-testid="seat-tags-input"
      maxlength="80"
      :value="commonTags ?? ''"
      :placeholder="
        commonTags === null
          ? '多种标签，输入后统一替换'
          : '例如：损坏, 维修'
      "
      @change="emit('set-tags', $event)"
    />
    <div class="segments" style="margin-top: 6px; flex-wrap: wrap">
      <button
        v-for="tag in quickSeatTags"
        :key="tag"
        :class="{
          active:
            commonTags !== null && parseSeatTags(commonTags).includes(tag),
        }"
        @click="emit('toggle-tag', tag)"
      >
        {{ tag }}
      </button>
    </div>
    <label>向观众显示的说明</label
    ><input
      class="field"
      aria-label="座位说明"
      maxlength="120"
      :value="commonNote || ''"
      :placeholder="
        commonNote === null
          ? '多种说明，输入后统一替换'
          : '例如：侧面视角，部分遮挡'
      "
      @change="emit('seat-change', 'note', $event)"
    />
  </section>
</template>
