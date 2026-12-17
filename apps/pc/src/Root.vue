<script setup lang="ts">
import { ref, shallowRef } from "vue";
import type { Plan } from "@ep/venue-model";
import App from "./App.vue";
import { useData } from "./data";

const api = useData();
const plans = shallowRef<Plan[]>();
const error = ref("");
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
  <App v-if="plans" :plans="plans" />
  <main v-else role="status">
    {{ error || "正在读取座位图库…"
    }}<button v-if="error" class="outline" @click="load">重新加载</button>
  </main>
</template>
<style scoped>
main {
  display: grid;
  justify-items: center;
  align-content: center;
  height: 100vh;
  gap: 12px;
}
</style>
