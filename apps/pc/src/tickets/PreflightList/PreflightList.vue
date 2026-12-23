<script setup lang="ts">
import { ElButton } from "element-plus";
import type { Finding } from "../preflight";

/** 组件外部传入属性 */
defineProps<{ findings: Finding[] }>();
/** 组件对外派发事件 */
defineEmits<{ locate: [item: Finding] }>();
</script>

<template>
  <section v-if="findings.length" class="preflight" aria-label="导出前检查">
    <strong>导出前检查 · {{ findings.length }} 项</strong>
    <p v-if="findings.some((f) => f.blocking)" role="alert">
      请先修正组合配置，再导出 H5 试选链接或快照。
    </p>
    <div v-for="(item, n) in findings" :key="n">
      <span>{{ item.message }}</span>
      <ElButton size="small" @click="$emit('locate', item)">
        {{ item.floor < 0 ? "检查票务" : "定位" }}
      </ElButton>
    </div>
  </section>
</template>

<style scoped lang="less">
.preflight {
  background: #fff7e8;
  color: #82470f;
  padding: 12px;
  border-radius: 8px;
  max-height: 200px;
  overflow: auto;
  overflow-wrap: anywhere;
}
p {
  margin: 6px 0;
}
.preflight > div {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 8px;
  gap: 12px;
}
</style>
