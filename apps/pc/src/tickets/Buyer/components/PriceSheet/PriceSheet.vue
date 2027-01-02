<script setup lang="ts">
import Sheet from "../../../SheetDialog/SheetDialog.vue";
import type { PriceSheetEmits, PriceSheetProps } from "./type";

/** 组件外部传入属性 */
defineProps<PriceSheetProps>();
/** 组件对外派发事件 */
const emit = defineEmits<PriceSheetEmits>();
</script>

<template>
  <Sheet title="价目表" @close="emit('close')">
    <table class="price-table">
      <thead>
        <tr>
          <th>价位区</th>
          <th>余量</th>
          <th v-for="t in show.tickets" :key="t.id">{{ t.name }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="b in plan.bands" :key="b.id">
          <th>{{ b.name }}</th>
          <td>{{ bandLeft.get(b.id) ?? 0 }}</td>
          <td v-for="t in show.tickets" :key="t.id">
            {{
              Object.hasOwn(show.links[b.id], t.id)
                ? formatMoney(show.links[b.id][t.id] ?? t.price)
                : "—"
            }}
          </td>
        </tr>
      </tbody>
    </table>
    <p v-for="t in show.tickets" :key="t.id" class="ticket-desc">
      <strong>{{ t.name }}</strong>
      <span>
        ·
        {{
          [
            t.description?.trim(),
            t.perOrder ? "每单限 " + t.perOrder + " 张" : "",
          ]
            .filter(Boolean)
            .join(" · ") || "不限张数"
        }}
      </span>
    </p>
  </Sheet>
</template>

<style scoped lang="less">
.price-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}

.price-table th,
.price-table td {
  padding: 6px 8px;
  border-bottom: 1px solid #e5e7eb;
  text-align: left;
}

.ticket-desc {
  margin: 8px 0 0;
  font-size: 12px;
  color: #4b5563;
}
</style>
