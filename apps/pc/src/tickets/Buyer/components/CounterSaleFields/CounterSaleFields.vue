<script setup lang="ts">
import { ElInputNumber, ElOption, ElSelect } from "element-plus";
import "element-plus/es/components/input-number/style/css";
import "element-plus/es/components/option/style/css";
import "element-plus/es/components/select/style/css";
import type { CounterSaleFieldsProps } from "./type";

/** 组件外部传入属性 */
const props = defineProps<CounterSaleFieldsProps>();

/**
 * 将改价输入框数值转换为可空金额（元）。
 *
 * @param value 输入框数值或空值
 */
function updateOverride(value: number | null | undefined): void {
  props.counter.override = value == null ? null : Number(value);
}
</script>

<template>
  <label class="row"
    >{{ remote ? "收款方式" : "模拟收款"
    }}<ElSelect
      aria-label="收款方式"
      data-testid="counter-method-select"
      v-model="counter.method"
      style="width: 120px"
    >
      <ElOption value="现金" label="现金" />
      <ElOption value="刷卡机" label="刷卡机" />
      <ElOption value="赠票" label="赠票" />
    </ElSelect></label
  >
  <template v-if="counter.method !== '赠票'">
    <label class="row" v-if="allowOverride"
      >改价 ¥<ElInputNumber
        size="small"
        :controls="false"
        style="width: 120px"
        :min="0"
        :step="0.01"
        placeholder="沿用总价"
        :model-value="counter.override ?? undefined"
        @update:model-value="updateOverride"
    /></label>
    <label class="row" v-if="allowDiscount"
      >优惠比例 %<ElInputNumber
        size="small"
        controls-position="right"
        style="width: 96px"
        :min="0"
        :max="100"
        v-model="counter.discount"
    /></label>
  </template>
</template>
