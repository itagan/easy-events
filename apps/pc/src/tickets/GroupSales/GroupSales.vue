<script setup lang="ts">
import { computed, ref, watch } from "vue";
import {
  ElButton,
  ElCheckbox,
  ElCollapse,
  ElCollapseItem,
  ElOption,
  ElSelect,
} from "element-plus";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/checkbox/style/css";
import "element-plus/es/components/collapse/style/css";
import "element-plus/es/components/collapse-item/style/css";
import "element-plus/es/components/option/style/css";
import "element-plus/es/components/select/style/css";
import { seats } from "@itagan/venue-engine/layout";
import { type Plan } from "@itagan/venue-engine";
import { pairAdjacentSeats, type SaleGroup } from "@ep/scenarios/performance";

/** 组件外部传入场馆图属性 */
const props = defineProps<{ map: Plan }>();
/** 双向绑定的场次组合/情侣座售卖列表 */
const groups = defineModel<SaleGroup[]>({ default: () => [] });

/** 当前选中的目标排块或桌席 ID */
const key = ref("");
/** 折叠面板激活项 */
const activePanel = ref<string[]>([]);
/** 按排生成情侣双人座时是否仅针对该排块最后一排 */
const onlyLastRow = ref(false);
/** 最近一次批量配对提示文案 */
const pairNotice = ref("");

/** 可供配置组合或情侣座的全部桌席与排块选项 */
const options = computed(() =>
  props.map.areas.flatMap((area) =>
    area.blocks
      .filter((b) => b.kind === "table" || b.kind === "rows")
      .map((b, i) => {
        const baseLabel =
          b.section && b.name && b.section !== b.name
            ? `${b.section}（${b.name}）`
            : b.section || b.name || "座席";
        return {
          id: b.id,
          kind: b.kind,
          name: `${area.name} · ${baseLabel} #${i + 1}`,
          shortName: b.name || b.section || "座席",
          block: b,
        };
      }),
  ),
);

watch(
  options,
  () => {
    if (!options.value.some((o) => o.id === key.value)) {
      key.value = options.value[0]?.id ?? "";
    }
  },
  { immediate: true },
);

/** 当前选中的排块或桌席条目 */
const selected = computed(() => options.value.find((b) => b.id === key.value));
/** 当前选中对象的展开座位列表 */
const expandedSeats = computed(() =>
  selected.value ? seats(selected.value.block) : [],
);
/** 当前选中对象的全部座位 ID */
const members = computed(() => expandedSeats.value.map((s) => s.id));

/**
 * 将整个桌席或排块作为单一组合添加（仅整组或单座与整组混售）。
 *
 * @param mode 分组销售模式
 */
function add(mode: SaleGroup["mode"]) {
  if (!selected.value || members.value.length < 2) return;
  pairNotice.value = "";
  const taken = new Set(members.value);
  groups.value = [
    ...groups.value.filter((g) => !g.members.some((id) => taken.has(id))),
    { name: selected.value.name, mode, members: members.value },
  ];
}

/**
 * 将当前选中排块内的相邻座位两两成对生成「情侣双人座」（不跨过道、不跨缺座）。
 */
function pairCouples() {
  if (!selected.value || selected.value.kind !== "rows") return;
  const blockId = selected.value.id;
  const inputs = expandedSeats.value.map((s) => ({
    id: s.id,
    block: blockId,
    row: s.rowIndex,
    col: s.columnIndex,
    aisle: s.aisleBefore,
    rowLabel: s.row ? String(s.row) : "",
    seatLabel: String(s.num),
  }));
  const { groups: created, skippedOddCount } = pairAdjacentSeats(inputs, {
    prefix: `情侣座(${selected.value.shortName})`,
    onlyLastRow: onlyLastRow.value,
  });
  if (!created.length) {
    pairNotice.value = "该范围内没有可成对的相邻座位";
    return;
  }
  const replacedIds = new Set(created.flatMap((g) => g.members));
  groups.value = [
    ...groups.value.filter((g) => !g.members.some((id) => replacedIds.has(id))),
    ...created,
  ];
  pairNotice.value = `已生成 ${created.length} 对情侣双人座${
    skippedOddCount ? `（跳过 ${skippedOddCount} 个落单座）` : ""
  }`;
}

/**
 * 清空当前选中排块下已配置的所有组合/情侣座。
 */
function clearSelectedBlockGroups() {
  if (!members.value.length) return;
  const blockSet = new Set(members.value);
  groups.value = groups.value.filter(
    (g) => !g.members.some((id) => blockSet.has(id)),
  );
  pairNotice.value = "已清除该区块组合配置";
}
</script>

<template>
  <ElCollapse v-model="activePanel" class="sale-groups">
    <ElCollapseItem
      :title="`情侣座、桌席与包厢 · ${groups.length} 组`"
      name="groups"
    >
      <p>
        默认单座售卖。支持整桌/包厢整组打包，或将影厅排块按相邻两座批量配对为情侣座。
      </p>
      <ElSelect
        v-model="key"
        aria-label="组合座席"
        data-testid="sale-group-select"
        style="width: 100%"
      >
        <ElOption
          v-for="o in options"
          :key="o.id"
          :value="o.id"
          :label="o.name"
        />
      </ElSelect>
      <div v-if="selected" class="actions">
        <span>{{ members.length }} 座</span>
        <ElButton
          size="small"
          :disabled="members.length < 2"
          @click="add('whole')"
        >
          仅整组
        </ElButton>
        <ElButton
          size="small"
          :disabled="members.length < 2"
          @click="add('mixed')"
        >
          单座与整组
        </ElButton>
      </div>
      <div v-if="selected && selected.kind === 'rows'" class="couple-box">
        <div class="couple-head">
          <ElCheckbox
            v-model="onlyLastRow"
            label="仅配对最后一排"
            size="small"
          />
          <ElButton
            size="small"
            type="primary"
            plain
            data-testid="btn-pair-couples"
            :disabled="members.length < 2"
            @click="pairCouples"
          >
            按排生成情侣座
          </ElButton>
          <ElButton
            v-if="groups.length"
            size="small"
            text
            @click="clearSelectedBlockGroups"
          >
            清空本块
          </ElButton>
        </div>
        <small v-if="pairNotice" class="pair-notice">{{ pairNotice }}</small>
      </div>
      <div class="group-list">
        <div v-for="(g, i) in groups" :key="g.members[0]" class="actions">
          <span>
            {{ g.name }} · {{ g.members.length }} 座 ·
            {{ g.mode === "whole" ? "仅整组" : "混售" }}
          </span>
          <ElButton
            size="small"
            @click="groups = groups.filter((_, n) => n !== i)"
          >
            恢复单座
          </ElButton>
        </div>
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
.couple-box {
  margin-top: 10px;
  padding: 8px 10px;
  border-radius: 7px;
  background: #f4faf8;
  border: 1px solid #d7eae5;
  display: grid;
  gap: 4px;
}
.couple-head {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.pair-notice {
  color: #096860;
  font-size: 12px;
  margin: 0;
}
.group-list {
  max-height: 180px;
  overflow: auto;
}
</style>
