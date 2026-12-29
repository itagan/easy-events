<script setup lang="ts">
import { ref } from "vue";
import { ElCollapse, ElCollapseItem } from "element-plus";
import "element-plus/es/components/collapse/style/css";
import "element-plus/es/components/collapse-item/style/css";
import { Armchair } from "@lucide/vue";
import type { Place } from "../../../sales";
import type { BuyerSeatListEmits, BuyerSeatListProps } from "./type";

/** 组件外部传入属性 */
const props = defineProps<BuyerSeatListProps>();

/** 组件对外派发事件 */
const emit = defineEmits<BuyerSeatListEmits>();

/** 折叠面板当前展开的分组键名集合 */
const openGroups = ref<string[]>([]);

/**
 * 计算单个位置在列表按钮右侧显示的状态操作文案。
 *
 * @param p 目标可售位置
 * @returns 状态文案
 */
function rowActionLabel(p: Place): string {
  if (p.disabled) return "已禁用";
  if (props.isBlocked(p)) {
    if (props.soldIds.has(p.id)) return "已售";
    if (props.holds[p.id]) return "已预留";
    return "锁座中";
  }
  if (!props.isBandAvailable(p.band)) return "未开售";
  if (p.standing) return "添加一张";
  if (props.chosen.has(p.id)) return "已选";
  return "选择";
}
</script>

<template>
  <div class="listSeats">
    <template v-if="groups.length === 1 && groups[0].key === 'all'">
      <button
        v-for="p in groups[0].rows"
        :key="p.id"
        :aria-pressed="chosen.has(p.id)"
        :class="{ active: chosen.has(p.id) }"
        :disabled="!isBandAvailable(p.band) || isBlocked(p)"
        @click="emit('pick', p)"
      >
        <Armchair />{{ p.section }} · {{ p.label }}
        {{ p.accessible ? "轮椅位" : p.companion ? "陪同座位" : "" }}
        {{ p.note }}<span class="space" />{{ getBandName(p.band) }}
        {{ isBandAvailable(p.band) ? formatMoney(lowest.get(p.band)!) + " 起" : "" }} ·
        {{ rowActionLabel(p) }}
      </button>
    </template>
    <ElCollapse
      v-else
      :model-value="openGroups.length ? openGroups : groups[0] ? [groups[0].key] : []"
      @update:model-value="openGroups = ($event as string[])"
    >
      <ElCollapseItem
        v-for="group in groups"
        :key="group.key"
        :name="group.key"
        :title="`${group.rows[0].section} · ${getBandName(group.rows[0].band)} · 余 ${getGroupLeft(group.rows)}`"
      >
        <button
          v-for="p in group.rows"
          :key="p.id"
          :aria-pressed="chosen.has(p.id)"
          :class="{ active: chosen.has(p.id) }"
          :disabled="!isBandAvailable(p.band) || isBlocked(p)"
          @click="emit('pick', p)"
        >
          <Armchair />{{ p.section }} · {{ p.label }}
          {{ p.accessible ? "轮椅位" : p.companion ? "陪同座位" : "" }}
          {{ p.note }}<span class="space" />{{ getBandName(p.band) }}
          {{ isBandAvailable(p.band) ? formatMoney(lowest.get(p.band)!) + " 起" : "" }} ·
          {{ rowActionLabel(p) }}
        </button>
      </ElCollapseItem>
    </ElCollapse>
    <p v-if="!totalVisible">当前区域没有该价位的座位。</p>
  </div>
</template>

<style scoped lang="less">
.listSeats {
  flex: 1;
  overflow: auto;
  padding: 12px;

  button {
    width: 100%;
    min-height: 39px;
    height: auto;
    white-space: normal;
    overflow-wrap: anywhere;
    padding: 8px;
    border-bottom: 1px solid var(--line);
    font-weight: 400;
  }
}
</style>
