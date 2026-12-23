<script setup lang="ts">
import { ref, shallowRef } from "vue";
import type { Plan } from "@itagan/venue-engine";
import { ElConfigProvider } from "element-plus";
import zhCn from "element-plus/es/locale/lang/zh-cn";
import App from "./App.vue";
import { useData } from "./data";

const api = useData();
const plans = shallowRef<Plan[]>();
const error = ref("");
/**
 * 从数据适配器异步读取座位图库并初始化编辑器入口状态。
 */
async function load() {
  error.value = "";
  try {
    const result = await api.listPlans();
    if (!result.length) throw Error("暂无可用座位图");
    plans.value = result;
  } catch (e) {
    error.value = (e as Error).message;
  }
}
void load();
</script>
<template>
  <ElConfigProvider :locale="zhCn">
    <App v-if="plans" :plans="plans" />
    <main v-else role="status">
      {{ error || "正在读取座位图库…"
      }}<button v-if="error" class="outline" @click="load">重新加载</button>
    </main>
  </ElConfigProvider>
</template>
<style scoped lang="less">
main {
  display: grid;
  justify-items: center;
  align-content: center;
  height: 100vh;
  gap: 12px;
}
</style>
