<script setup lang="ts">
import { computed, ref, watch } from "vue";
import {
  ElButton,
  ElCollapse,
  ElCollapseItem,
  ElOption,
  ElSelect,
} from "element-plus";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/collapse/style/css";
import "element-plus/es/components/collapse-item/style/css";
import "element-plus/es/components/option/style/css";
import "element-plus/es/components/select/style/css";
import { seats } from "@itagan/venue-engine/layout";
import { type Plan } from "@itagan/venue-engine";
import type { SaleGroup } from "@ep/scenarios/performance";

const props = defineProps<{ map: Plan }>();
const groups = defineModel<SaleGroup[]>({ default: () => [] });
const key = ref("");
const activePanel = ref<string[]>([]);
const options = computed(() =>
  props.map.areas.flatMap((area) =>
    area.blocks
      .filter((b) => b.kind === "table" || b.kind === "rows")
      .map((b, i) => ({
        id: b.id,
        name:
          area.name + " · " + (b.section || b.name || "座席") + " #" + (i + 1),
        block: b,
      })),
  ),
);
watch(
  options,
  () => {
    key.value = options.value[0]?.id ?? "";
  },
  { immediate: true },
);
const selected = computed(() => options.value.find((b) => b.id === key.value));
const members = computed(() =>
  selected.value ? seats(selected.value.block).map((s) => s.id) : [],
);
/**
 * 按指定销售模式新增一条组票/连售分组配置。
 *
 * @param mode 分组销售模式
 */
function add(mode: SaleGroup["mode"]) {
  if (!selected.value || members.value.length < 2) return;
  const taken = new Set(members.value);
  groups.value = [
    ...groups.value.filter((g) => !g.members.some((id) => taken.has(id))),
    { name: selected.value.name, mode, members: members.value },
  ];
}
</script>

<template>
  <ElCollapse v-model="activePanel" class="sale-groups">
    <ElCollapseItem :title="`桌席与包厢 · ${groups.length} 组`" name="groups">
      <p>默认单座售卖。选择一张桌或一个独立排块作为整组，按各座票价合计。</p>
      <ElSelect
        v-model="key"
        aria-label="组合座席"
        data-testid="sale-group-select"
        style="width: 100%"
      >
        <ElOption v-for="o in options" :key="o.id" :value="o.id" :label="o.name" />
      </ElSelect>
      <div v-if="selected" class="actions">
        <span>{{ members.length }} 座</span>
        <ElButton size="small" :disabled="members.length < 2" @click="add('whole')">
          仅整组
        </ElButton>
        <ElButton size="small" :disabled="members.length < 2" @click="add('mixed')">
          单座与整组
        </ElButton>
      </div>
      <div v-for="(g, i) in groups" :key="g.members[0]" class="actions">
        <span
          >{{ g.name }} · {{ g.members.length }} 座 ·
          {{ g.mode === "whole" ? "仅整组" : "混售" }}</span
        >
        <ElButton size="small" @click="groups = groups.filter((_, n) => n !== i)">
          恢复单座
        </ElButton>
      </div>
    </ElCollapseItem>
  </ElCollapse>
</template>

<style scoped lang="less">
.sale-groups {
  margin: 12px 0;
  border-radius: 8px;
  font-size: 13px;
}
.actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 10px;
}
.actions span {
  flex: 1;
}
</style>
