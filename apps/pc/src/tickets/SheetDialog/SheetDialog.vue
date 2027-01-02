<script setup lang="ts">
import { ElDialog } from "element-plus";
import "element-plus/es/components/dialog/style/css";

/** 票务浮层弹窗属性 */
defineProps<{
  /** 弹窗标题文本 */
  title: string;
}>();

/** 票务浮层弹窗事件 */
defineEmits<{
  /** 关闭弹窗事件 */
  close: [];
}>();
</script>
<template>
  <ElDialog
    :model-value="true"
    :aria-label="title"
    :show-close="false"
    width="auto"
    append-to-body
    align-center
    class="ticketSheet"
    @keydown.esc.stop
    @close="$emit('close')"
  >
    <template #header>
      <div class="sheetHead">
        <span class="el-dialog__title">{{ title }}</span>
        <button type="button" @click="$emit('close')">关闭</button>
      </div>
    </template>
    <slot />
  </ElDialog>
</template>
<style scoped lang="less">
:global(.ticketSheet.el-dialog) {
  --el-dialog-bg-color: #ffffff;
  --el-bg-color: #ffffff;
  min-width: 390px;
  max-width: 85vw;
  max-height: 85vh;
  overflow: auto;
  background: #ffffff !important;
  background-color: #ffffff !important;
  border: 1px solid var(--line);
  border-radius: 14px;
  color: #203b39;
  box-shadow: 0 16px 55px #193b4233;
  padding: 18px 20px;
}

:global(.ticketSheet .el-dialog__header),
:global(.ticketSheet .el-dialog__body) {
  background: #ffffff;
}

:global(.ticketSheet .sheetHead) {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

:global(.ticketSheet .el-dialog__title) {
  font-size: 16px;
  font-weight: 600;
  color: #203b39;
}
</style>
