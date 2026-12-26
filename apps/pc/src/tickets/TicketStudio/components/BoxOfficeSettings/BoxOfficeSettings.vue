<script setup lang="ts">
import { ref } from "vue";
import {
  ElCheckbox,
  ElCollapse,
  ElCollapseItem,
  ElDatePicker,
  ElInput,
} from "element-plus";
import "element-plus/es/components/checkbox/style/css";
import "element-plus/es/components/collapse/style/css";
import "element-plus/es/components/collapse-item/style/css";
import "element-plus/es/components/date-picker/style/css";
import "element-plus/es/components/input/style/css";
import type { BoxOfficeSettingsProps } from "./type";

/** 组件外部传入属性 */
const props = defineProps<BoxOfficeSettingsProps>();

/** 折叠面板展开项名称集合（默认收起） */
const openPanels = ref<string[]>([]);

/**
 * 切换是否启用现场售票处配置。
 */
function toggleOffice(): void {
  props.show.office = props.show.office
    ? undefined
    : {
        discount: true,
        override: false,
        instructions: "",
        start: "",
        end: "",
      };
}

/**
 * 在「销售全部票种」与「按票种勾选」模式之间切换。
 */
function toggleAllTickets(): void {
  if (!props.show.office) return;
  props.show.office.only = props.show.office.only
    ? undefined
    : props.show.tickets.map((t) => t.id);
}

/**
 * 切换指定票种在现场售票处的可售状态。
 *
 * @param ticketId 目标票种 ID
 */
function toggleTicketScope(ticketId: string): void {
  const only = props.show.office?.only;
  if (!props.show.office || !only) return;
  props.show.office.only = only.includes(ticketId)
    ? only.filter((id) => id !== ticketId)
    : [...only, ticketId];
}
</script>

<template>
  <ElCollapse v-model="openPanels" class="office">
    <ElCollapseItem title="现场售票设置" name="office">
      <ElCheckbox
        :model-value="!!show.office"
        :label="remote ? '启用售票处' : '启用模拟售票处'"
        @change="toggleOffice"
      />
      <template v-if="show.office">
        <p>保存后从左侧进入，库存与观众共享。</p>
        <ElCheckbox
          :model-value="!show.office.only"
          label="销售全部票种"
          @change="toggleAllTickets"
        />
        <template v-if="show.office.only">
          <ElCheckbox
            v-for="t in show.tickets"
            :key="t.id"
            :model-value="show.office.only.includes(t.id)"
            :label="t.name"
            @change="toggleTicketScope(t.id)"
          />
        </template>
        <ElCheckbox v-model="show.office.discount" label="允许折扣" />
        <ElCheckbox v-model="show.office.override" label="允许修改总价" />
        <label>
          工作人员说明
          <ElInput
            v-model="show.office.instructions"
            size="small"
            :maxlength="120"
            clearable
            style="margin-top: 6px"
          />
        </label>
        <label>
          现场销售开始
          <ElDatePicker
            v-model="show.office.start"
            type="datetime"
            format="YYYY-MM-DD HH:mm"
            value-format="YYYY-MM-DDTHH:mm"
            placeholder="选择开始时间"
            style="width: 100%; margin-top: 6px"
          />
        </label>
        <label>
          现场销售结束
          <ElDatePicker
            v-model="show.office.end"
            type="datetime"
            format="YYYY-MM-DD HH:mm"
            value-format="YYYY-MM-DDTHH:mm"
            placeholder="选择结束时间"
            style="width: 100%; margin-top: 6px"
          />
        </label>
      </template>
    </ElCollapseItem>
  </ElCollapse>
</template>

<style scoped lang="less">
.office {
  background: #f3f8f7;
  padding: 12px;
  border-radius: 8px;
  margin: 14px 0;

  label:not(.el-checkbox) {
    display: grid;
    gap: 6px;
    margin: 10px 0 0;
    flex: 1;
    color: #536966;
  }
}
</style>
