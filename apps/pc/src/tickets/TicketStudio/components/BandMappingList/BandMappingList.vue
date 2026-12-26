<script setup lang="ts">
import { ElCheckbox, ElInputNumber } from "element-plus";
import "element-plus/es/components/checkbox/style/css";
import "element-plus/es/components/input-number/style/css";
import { priceOptions } from "../../../sales";
import type { BandMappingListEmits, BandMappingListProps } from "./type";

/** 组件外部传入属性 */
const props = defineProps<BandMappingListProps>();

/** 组件对外派发事件 */
const emit = defineEmits<BandMappingListEmits>();

/**
 * 切换指定价位区与票种的关联关系并通知父组件。
 *
 * @param bandId 价位区 ID
 * @param ticketId 票种 ID
 */
function handleToggle(bandId: string, ticketId: string): void {
  const next = { ...props.show.links[bandId] };
  if (Object.hasOwn(next, ticketId)) delete next[ticketId];
  else next[ticketId] = null;
  props.show.links[bandId] = next;
  emit("toggleLink", bandId, ticketId);
}
</script>

<template>
  <div class="zone" v-for="b in bands" :key="b.id">
    <div class="row title">
      <b :style="{ background: b.color }" /><strong>{{ b.name }}</strong
      ><small
        >{{ stats.counts[b.id] || 0 }} 座<span v-if="stats.standing[b.id]">
          · 站区 {{ stats.standing[b.id] }} 人</span
        ></small
      >
      <span class="space" /><span
        class="pill"
        v-if="priceOptions(show, b.id).length"
        >已关联 {{ priceOptions(show, b.id).length }} 种</span
      ><span class="warn" v-else>未关联</span>
    </div>
    <div class="row link" v-for="t in show.tickets" :key="t.id">
      <ElCheckbox
        :aria-label="b.name + '关联' + t.name"
        :model-value="Object.hasOwn(show.links[b.id], t.id)"
        :label="t.name"
        @change="handleToggle(b.id, t.id)"
      />
      <small>{{
        Object.hasOwn(show.links[b.id], t.id) &&
        show.links[b.id][t.id] !== null
          ? "通常为 " + formatMoney(t.price)
          : "原价 " + formatMoney(t.price)
      }}</small
      ><span class="space" />
      <template v-if="Object.hasOwn(show.links[b.id], t.id)">
        <span>分区价 ¥</span
        ><ElInputNumber
          size="small"
          :controls="false"
          class="price"
          :min="0"
          :step="0.01"
          :aria-label="b.name + t.name + '分区价'"
          :placeholder="String(t.price)"
          :model-value="show.links[b.id][t.id] ?? undefined"
          style="width: 90px"
          @update:model-value="
            show.links[b.id][t.id] = nullableNumber($event)
          "
        /><button
          v-if="show.links[b.id][t.id] !== null"
          title="恢复使用票种原价"
          @click="show.links[b.id][t.id] = null"
        >
          使用票种价格
        </button> </template
      ><small v-else>不参与销售</small>
    </div>
  </div>
</template>

<style scoped lang="less">
.zone {
  background: white;
  border-radius: 12px;
  border: 1px solid #d9e5e3;
  margin: 16px 0;
  overflow: hidden;
}

.title,
.link {
  padding: 12px 18px;
  border-bottom: 1px solid #edf2f1;
  min-height: 58px;
}

.title b {
  border-radius: 50%;
  height: 12px;
  width: 12px;
  flex-shrink: 0;
}

.link {
  &:last-child {
    border: 0;
  }

  label {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 14px;
    width: 32%;
    margin: 0;
    cursor: pointer;
    overflow-wrap: anywhere;
  }

  .price {
    width: 100px !important;
  }

  span,
  small {
    font-size: 13px;
    white-space: nowrap;
  }
}

.pill {
  font-size: 12px;
  color: #08665d;
  background: #e4f5ef;
  padding: 4px 9px;
  border-radius: 5px;
}
</style>
