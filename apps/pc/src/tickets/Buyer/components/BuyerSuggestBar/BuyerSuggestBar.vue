<script setup lang="ts">
import { ElInputNumber } from "element-plus";
import "element-plus/es/components/input-number/style/css";
import { Minus, Plus } from "@lucide/vue";
import type { BuyerSuggestBarEmits, BuyerSuggestBarProps } from "./type";

/** 组件外部传入属性 */
const props = defineProps<BuyerSuggestBarProps>();

/** 组件对外派发事件 */
const emit = defineEmits<BuyerSuggestBarEmits>();

/**
 * 同步连座人数变更到父组件。
 *
 * @param value 输入框数值或空值
 */
function updateCount(value: number | null | undefined): void {
  if (typeof value === "number" && Number.isFinite(value)) {
    emit("update:count", value);
  }
}
</script>

<template>
  <div class="suggest">
    <h3>推荐连座</h3>
    <div class="row">
      <button
        title="减少人数"
        :disabled="count <= 1"
        @click="emit('update:count', Math.max(1, count - 1))"
      >
        <Minus /></button
      ><ElInputNumber
        size="small"
        :controls="false"
        aria-label="连座人数"
        :model-value="count"
        :min="1"
        :max="limit ?? undefined"
        style="width: 56px"
        @update:model-value="updateCount"
      /><button
        title="增加人数"
        :disabled="!!limit && count >= limit"
        @click="emit('update:count', props.count + 1)"
      >
        <Plus /></button
      ><button class="outline" @click="emit('suggest')">查找连座</button>
    </div>
    <p>优先靠近舞台，不跨排、过道和价位区。</p>
  </div>
</template>

<style scoped lang="less">
.suggest {
  padding: 18px;
  border-bottom: 1px solid var(--line);

  button[title] {
    flex: none;
    padding: 5px;
  }

  button:not([title]) {
    flex: 1;
  }
}
</style>
