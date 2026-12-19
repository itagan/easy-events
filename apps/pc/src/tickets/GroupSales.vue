<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { seats } from "@itagan/venue-engine/layout";
import { type Plan } from "@itagan/venue-engine";
import type { SaleGroup } from "@ep/scenarios/performance";

const props = defineProps<{ map: Plan }>();
const groups = defineModel<SaleGroup[]>({ default: () => [] });
const key = ref("");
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
  <details class="sale-groups">
    <summary>桌席与包厢 · {{ groups.length }} 组</summary>
    <p>默认单座售卖。选择一张桌或一个独立排块作为整组，按各座票价合计。</p>
    <select v-model="key" aria-label="组合座席">
      <option v-for="o in options" :key="o.id" :value="o.id">
        {{ o.name }}
      </option>
    </select>
    <div v-if="selected" class="actions">
      <span>{{ members.length }} 座</span>
      <button
        type="button"
        :disabled="members.length < 2"
        @click="add('whole')"
      >
        仅整组
      </button>
      <button
        type="button"
        :disabled="members.length < 2"
        @click="add('mixed')"
      >
        单座与整组
      </button>
    </div>
    <div v-for="(g, i) in groups" :key="g.members[0]" class="actions">
      <span
        >{{ g.name }} · {{ g.members.length }} 座 ·
        {{ g.mode === "whole" ? "仅整组" : "混售" }}</span
      >
      <button type="button" @click="groups = groups.filter((_, n) => n !== i)">
        恢复单座
      </button>
    </div>
  </details>
</template>

<style scoped>
.sale-groups {
  margin: 12px 0;
  padding: 12px;
  border: 1px solid #d8e3e1;
  border-radius: 8px;
  font-size: 13px;
}
summary {
  cursor: pointer;
  font-weight: 600;
}
select {
  width: 100%;
  max-width: 100%;
  padding: 6px;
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
