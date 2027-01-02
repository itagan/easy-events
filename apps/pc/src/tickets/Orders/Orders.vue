<script setup lang="ts">
import { ElButton, ElOption, ElSelect } from "element-plus";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/option/style/css";
import "element-plus/es/components/select/style/css";
import { useData } from "../../data";
const remote = useData().mode === "http";
import { computed, ref } from "vue";
import Sheet from "../SheetDialog/SheetDialog.vue";
import type { SeatMove } from "../../data";
import { type Stock, type Binding, usage, canMove } from "../stock";
import { inventory, money, type Place } from "../sales";
const props = defineProps<
  Binding & {
    stock: Stock;
    now: number;
    moveSeat: (input: SeatMove) => Promise<void>;
    operator?: boolean;
  }
>();
defineEmits(["close"]);
const places = inventory(props.map);
const byId = new Map(places.map((p) => [p.id, p]));
const occupied = computed(() => usage(props.stock).seats);
const label = (p: Place) => [p.area, p.section, p.label].join(" · ");
const orders = computed(() =>
  Object.entries(props.stock.orders)
    .reverse()
    .map(([id, o]) => ({
      ...o,
      id,
      rows: o.items.map((i) => ({ ...i, place: byId.get(i.id) })),
    })),
);
const edit = ref<{ order: string; from: Place }>(),
  target = ref(""),
  msg = ref(""),
  busy = ref(false);
const options = computed(() =>
  places.filter((q) => {
    const p = edit.value?.from;
    return (
      p &&
      !q.standing &&
      !q.disabled &&
      q.band === p.band &&
      q.accessible === p.accessible &&
      q.companion === p.companion &&
      !occupied.value.has(q.id)
    );
  }),
);
/**
 * 提交当前选定的换座操作并反馈结果。
 */
async function move() {
  const e = edit.value!;
  busy.value = true;
  try {
    await props.moveSeat({
      orderId: e.order,
      fromPlaceId: e.from.id,
      toPlaceId: target.value,
    });
    edit.value = undefined;
    msg.value = "换座成功，原座位已释放";
  } catch (err) {
    msg.value = (err as Error).message;
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <Sheet :title="remote ? '订单' : '本机模拟订单'" @close="$emit('close')">
    <p v-if="!orders.length">
      {{ remote ? "暂无可见订单。" : "当前场次还没有模拟订单。" }}
    </p>
    <p v-else>
      {{
        operator
          ? "售控换座"
          : canMove(show, now)
            ? "允许自助换座"
            : "本场未开放自助换座或已开场"
      }}
      · 仅同价位区同类型指定座，不收差价
    </p>
    <p role="status">{{ msg }}</p>
    <section v-for="o in orders" :key="o.id">
      <strong>{{ o.guest }} · {{ money(o.cents / 100) }}</strong> ·
      {{ new Date(o.at).toLocaleString() }} ·
      {{ o.counter ? "现场" + o.counter.method : "观众选座" }}
      <p v-if="o.extra">{{ o.extra.name }} × {{ o.extra.qty }}</p>
      <div v-for="(i, index) in o.rows" :key="index" class="row">
        {{ i.place ? label(i.place) : i.id }} ·
        {{ show.tickets.find((t) => t.id === i.ticket)?.name }} × {{ i.qty
        }}<span class="space" />
        <button
          v-if="
            i.place && !i.place.standing && (operator || canMove(show, now))
          "
          @click="
            edit = { order: o.id, from: i.place };
            target = '';
            msg = '';
          "
        >
          换座
        </button>
      </div>
      <div v-if="edit?.order === o.id" class="row">
        <div class="move-label">
          <span>{{ label(edit.from) }} 换至</span>
          <ElSelect
            aria-label="目标座位"
            data-testid="move-target-select"
            v-model="target"
            class="ticket-select"
            :placeholder="options.length ? '选择空座' : '暂无可换空座'"
            style="min-width: 180px; flex: 1"
          >
            <ElOption
              v-for="p in options"
              :key="p.id"
              :value="p.id"
              :label="`${label(p)} ${p.note || ''}`.trim()"
            />
          </ElSelect>
        </div>
        <ElButton
          type="primary"
          size="small"
          :disabled="busy || !options.some((p) => p.id === target)"
          @click="move"
        >
          确认换座
        </ElButton>
      </div>
    </section>
  </Sheet>
</template>
<style scoped lang="less">
section {
  padding: 15px 0;
  border-top: 1px solid var(--line);
}
.row {
  margin-top: 7px;
}
</style>
