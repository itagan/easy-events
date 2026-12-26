<script setup lang="ts">
import { ElInput, ElInputNumber } from "element-plus";
import "element-plus/es/components/input/style/css";
import "element-plus/es/components/input-number/style/css";
import { Plus, Ticket, Trash2 } from "@lucide/vue";
import type { TicketTypesSectionEmits, TicketTypesSectionProps } from "./type";

/** 组件外部传入属性 */
defineProps<TicketTypesSectionProps>();

/** 组件对外派发事件 */
const emit = defineEmits<TicketTypesSectionEmits>();
</script>

<template>
  <h3>
    <Ticket />本场票种<span class="space" /><button @click="emit('add')">
      <Plus />添加票种
    </button>
  </h3>
  <div class="ticketRow" v-for="t in tickets" :key="t.id">
    <div class="row">
      <ElInput
        size="small"
        aria-label="票种名称"
        :maxlength="20"
        v-model="t.name"
      /><button
        :title="'删除' + t.name"
        :disabled="tickets.length === 1"
        @click="emit('drop', t.id)"
      >
        <Trash2 />
      </button>
    </div>
    <div class="row">
      <label
        >原价 ¥<ElInputNumber
          size="small"
          controls-position="right"
          :min="0"
          :step="0.01"
          aria-label="票种原价"
          v-model="t.price"
          style="width: 100%; margin-top: 6px"
      /></label>
      <label
        >额外限量<ElInputNumber
          size="small"
          controls-position="right"
          :min="1"
          placeholder="不限"
          aria-label="票种限量"
          :model-value="t.quota ?? undefined"
          style="width: 100%; margin-top: 6px"
          @update:model-value="t.quota = nullableNumber($event)"
      /></label>
    </div>
    <label
      >每单票种上限<ElInputNumber
        size="small"
        controls-position="right"
        :min="1"
        placeholder="不限"
        :model-value="t.perOrder ?? undefined"
        style="width: 100%; margin-top: 6px"
        @update:model-value="t.perOrder = nullableNumber($event)"
    /></label>
    <label
      >票种说明<ElInput
        v-model="t.description"
        size="small"
        :maxlength="140"
        clearable
        placeholder="如学生票须出示证件"
        style="margin-top: 6px"
    /></label>
  </div>
</template>

<style scoped lang="less">
.ticketRow {
  margin: 12px 0 16px;
  padding: 12px;
  background: #f5f8f8;
  border: 1px solid #e4edeb;
  border-radius: 10px;

  label:not(.el-checkbox) {
    display: grid;
    gap: 6px;
    margin: 10px 0 0;
    flex: 1;
    color: #536966;
  }

  button {
    background: transparent;
  }
}
</style>
