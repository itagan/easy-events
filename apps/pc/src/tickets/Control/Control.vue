<script setup lang="ts">
import { ElOption, ElSelect } from "element-plus";
import "element-plus/es/components/option/style/css";
import "element-plus/es/components/select/style/css";
import { useData } from "../../data";
const remote = useData().mode === "http";
import { ref, computed, onMounted, onBeforeUnmount, watch } from "vue";
import { Maximize, Minus, Plus, Lock, Unlock, Scan } from "@lucide/vue";
import { createEditor } from "@itagan/venue-engine/core";
import { createScene } from "@itagan/venue-engine/editor";
import { createLookup } from "@itagan/venue-engine/seating";
import { type Plan } from "@itagan/venue-engine";
import { type Show, inventory, priceOptions } from "../sales";
import PrintMap from "../PrintMap/PrintMap.vue";
const printing = ref(false);
import Orders from "../Orders/Orders.vue";
const orders = ref(false);
import { usage } from "../stock";
import { useStock, paintStock } from "../useStock";
const props = defineProps<{ plan: Plan; show: Show }>();
const {
  stock,
  changeHolds,
  moveSeat,
  refresh,
  now,
  ready,
  error: stockError,
} = useStock(
  {
    map: props.plan,
    show: props.show,
  },
  "CONTROL",
);
const ed = createEditor(props.plan, { toggleSeats: true }),
  scene = createScene(ed, {
    labels: {
      companion: "伴",
      emptyBlock: "空",
      standingCapacity: (name, capacity) => `${name} · ${capacity} 人`,
      canvasAriaLabel: "控台座位图画布",
    },
  });
const host = ref<HTMLElement>(),
  area = ref(0),
  band = ref(""),
  filter = ref("全部"),
  reason = ref(""),
  query = ref(""),
  message = ref(""),
  busy = ref(false);
const quickReasons = ["VIP预留", "媒体席", "设备遮挡", "工作席"];
const ids = ref<string[]>([]),
  pan = ref(false);
const places = inventory(props.plan).filter((p) => !p.standing);
const expires = computed(() => {
  const times = new Map<string, string>();
  for (const [id, at] of Object.entries(stock.value.aggregate?.expires ?? {}))
    times.set(id, new Date(at).toLocaleTimeString("zh-CN"));
  for (const lock of Object.values(stock.value.locks)) {
    const time = new Date(lock.expires).toLocaleTimeString("zh-CN");
    for (const item of lock.items) times.set(item.id, time);
  }
  return times;
});
const used = computed(() => usage(stock.value));
const colors: Record<string, string> = {
  已售: "#385071",
  可选: "#16857c",
  预留: "#cc7622",
  锁座: "#7363b9",
  未开售: "#99a7af",
  其他: "#d7e1e1",
};
const statuses = ["可选", "预留", "锁座", "已售", "未开售"];
/**
 * 计算指定席位在售控视图中的当前状态分类。
 *
 * @param id 席位 ID
 * @param b 所属价位区 ID
 * @returns 状态字符串
 */
function status(id: string, b: string) {
  if (used.value.sold.has(id)) return "已售";
  if (stock.value.holds[id]) return "预留";
  if (used.value.seats.has(id)) return "锁座";
  return priceOptions(props.show, b).length ? "可选" : "未开售";
}
const rows = computed(() =>
  places
    .filter(
      (p) => p.index === area.value && (!band.value || p.band === band.value),
    )
    .map((p) => ({ ...p, state: status(p.id, p.band) })),
);
const lookup = computed(() => {
  const holds = stock.value.holds;
  return createLookup(rows.value, (p) => [
    p.section,
    p.label,
    `${p.section} · ${p.label}`,
    `${p.section} ${p.label}`,
    holds[p.id]?.reason ?? "",
  ]);
});
const visible = computed(() => {
  const q = query.value.trim();
  const base = q ? lookup.value.search(q) : rows.value;
  if (filter.value === "全部") return base;
  return base.filter((p) => p.state === filter.value);
});
const selected = computed(() => {
  const set = new Set(ids.value);
  return visible.value.filter((p) => set.has(p.id));
});
const free = computed(() => selected.value.filter((p) => p.state === "可选"));
const held = computed(() => selected.value.filter((p) => p.state === "预留"));
/**
 * 更新售控画布当前选中的席位 ID 集合。
 *
 * @param list 待选中的席位 ID 列表
 */
function select(list: string[]) {
  ed.select(list);
}
/**
 * 切换售控画布的平移或框选交互模式。
 *
 * @param move 是否进入平移模式
 */
function mode(move: boolean) {
  pan.value = move;
  ed.choose(move ? "pan" : "seat");
}
let lastDrawSignature = "";
/**
 * 计算当前楼层有效着色快照签名，避免无实际状态变化的库存刷新触发全量重绘。
 */
function computeDrawSignature() {
  const parts: string[] = [`${area.value}|${band.value}|${filter.value}`];
  for (const p of places) {
    if (p.index !== area.value) continue;
    const code = status(p.id, p.band);
    const visual =
      (band.value && band.value !== p.band) ||
      (filter.value !== "全部" && filter.value !== code)
        ? "其他"
        : code;
    parts.push(`${p.id}:${visual}`);
  }
  return parts.join(";");
}
/**
 * 根据当前库存与选中状态重新绘制售控画布。
 */
function draw(force = false) {
  const signature = computeDrawSignature();
  if (!force && signature === lastDrawSignature) {
    return;
  }
  const changed = paintStock(
    ed,
    props.plan,
    (id, b) => {
      const code = status(id, b);
      return (band.value && band.value !== b) ||
        (filter.value !== "全部" && filter.value !== code)
        ? "其他"
        : code;
    },
    colors,
  );
  lastDrawSignature = signature;
  select(selected.value.map((p) => p.id));
  if (force || changed) scene.redraw();
}
ed.on("selectionChange", () => {
  const valid = new Set(visible.value.map((p) => p.id));
  const next = ed.ids.value.filter((id) => valid.has(id));
  if (next.length !== ed.ids.value.length) {
    ed.select(next);
    return;
  }
  ids.value = next;
});
watch([stock, band, filter], () => draw(false));
/**
 * 切换售控视图当前显示的楼层区域。
 *
 * @param i 目标楼层索引
 */
function switchArea(i: number) {
  area.value = i;
  ed.switchArea(i);
  mode(false);
  draw(true);
  message.value = "";
}
/**
 * 批量锁定或释放当前选中的席位库存。
 *
 * @param release 为 true 时释放锁定，否则新增锁定
 */
async function update(release: boolean) {
  const targets = (release ? held : free).value.map((p) => p.id);
  busy.value = true;
  try {
    await changeHolds({
      placeIds: targets,
      reason: reason.value,
      action: release ? "RELEASE" : "HOLD",
    });
    message.value = (release ? "已释放 " : "已预留 ") + targets.length + " 座";
    select([]);
    reason.value = "";
  } catch (e) {
    message.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}
onMounted(async () => {
  mode(false);
  draw(true);
  await scene.mount(host.value!);
  if (!scene.ready.value) message.value = scene.tooltip.value;
});
onBeforeUnmount(() => {
  scene.destroy();
  ed.destroy();
});
</script>
<template>
  <div class="control" style="position: relative">
    <div class="stockNotice" v-if="!ready || stockError" role="status">
      {{ stockError || "正在读取库存…"
      }}<button v-if="stockError" @click="refresh">重试</button>
    </div>
    <div class="workspace" :inert="!ready || !!stockError">
      <div class="row areas">
        <button
          v-for="(a, i) in plan.areas"
          :key="a.id"
          :class="{ active: area === i }"
          @click="switchArea(i)"
        >
          {{ a.name }}
        </button>
        <div class="space" />
        <button class="printTrigger" @click="printing = true">打印座位图</button
        ><PrintMap
          v-if="printing"
          :map="plan"
          :show="show"
          :stock="stock"
          @close="printing = false"
        />
        <button @click="orders = true">
          {{ remote ? "订单" : "模拟订单" }}
        </button>
        <Orders
          v-if="orders"
          operator
          :map="plan"
          :show="show"
          :move-seat="moveSeat"
          :stock="stock"
          :now="now"
          @close="orders = false"
        />
        <button :class="{ active: !pan }" @click="mode(false)">框选</button
        ><button :class="{ active: pan }" @click="mode(true)">平移</button>
      </div>
      <div class="row chips">
        <button
          v-for="s in ['全部', ...statuses]"
          :key="s"
          :class="{ active: s === filter }"
          @click="filter = s"
        >
          <b v-if="s !== '全部'" :style="{ background: colors[s] }" />{{ s }}
          {{
            s === "全部"
              ? rows.length
              : rows.filter((p) => p.state === s).length
          }}
        </button>
      </div>
      <div class="canvasBox">
        <div ref="host" class="stageHost" />
        <div class="zoom">
          <button
            title="聚焦所选"
            :disabled="!ids.length"
            @click="scene.focusSelection"
          >
            <Scan /></button
          ><button title="缩小" @click="scene.scale(1 / 1.2)"><Minus /></button
          ><button title="放大" @click="scene.scale(1.2)"><Plus /></button
          ><button title="适屏" @click="scene.fit"><Maximize /></button>
        </div>
      </div>
    </div>
    <div class="side" :inert="!ready || !!stockError">
      <h3>
        指定座售控<span class="space" /><small>{{
          remote ? "服务器库存" : "本机模拟"
        }}</small>
      </h3>
      <ElSelect v-model="band" placeholder="全部价位区" aria-label="售控价位区" data-testid="control-band-select" style="width: 100%">
        <ElOption value="" label="全部价位区" />
        <ElOption v-for="b in plan.bands" :key="b.id" :value="b.id" :label="b.name" />
      </ElSelect>
      <input
        v-model="query"
        type="search"
        class="ctrl-search"
        placeholder="搜索分区 / 排座号 / 备注"
        aria-label="搜索座位"
        data-testid="control-seat-search"
      />
      <p>
        单击增减，拖框选择，Shift 追加。按上方状态筛选，灰显位置不参与批量操作。
      </p>
      <div class="row">
        <strong>已选 {{ selected.length }} 座</strong>
        <div class="space" />
        <button @click="select(visible.map((p) => p.id))">全选筛选结果</button
        ><button @click="select([])">清空</button>
      </div>
      <div class="listing">
        <div v-for="p in selected.length ? selected : visible" :key="p.id">
          <button
            @click="
              select(
                ids.includes(p.id)
                  ? ids.filter((id) => id !== p.id)
                  : [...ids, p.id],
              )
            "
          >
            {{ p.section }} · {{ p.label }}<span class="space" /><span
              :style="{ color: colors[p.state] }"
              >{{ p.state }}</span
            >
          </button>
          <small v-if="expires.has(p.id)">锁座至 {{ expires.get(p.id) }}</small>
          <small v-if="stock.holds[p.id]"
            >{{ stock.holds[p.id].reason }} ·
            {{ new Date(stock.holds[p.id].at).toLocaleString("zh-CN") }}</small
          >
        </div>
        <p v-if="!visible.length">当前范围没有符合条件的指定座。</p>
      </div>
      <div class="foot">
        <p role="status" v-if="message">{{ message }}</p>
        <div class="reason-chips">
          <button
            v-for="tag in quickReasons"
            :key="tag"
            type="button"
            class="reason-chip"
            @click="reason = tag"
          >
            {{ tag }}
          </button>
        </div>
        <input
          v-model="reason"
          type="text"
          maxlength="64"
          placeholder="预留原因（选填），如嘉宾、摄像机位"
          aria-label="预留原因"
        />
        <div class="row">
          <button
            class="primary"
            :disabled="busy || !free.length"
            @click="update(false)"
          >
            <Lock />预留 {{ free.length }} 座
          </button>
          <button
            class="outline"
            :disabled="busy || !held.length"
            @click="update(true)"
          >
            <Unlock />释放 {{ held.length }} 座
          </button>
        </div>
        <p>操作立即生效。观众锁座到期或退出核单后释放。</p>
      </div>
    </div>
  </div>
</template>
<style scoped>
.control {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 328px;
  flex: 1;
  min-height: 0;
}
.workspace,
.side {
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
}
.areas,
.chips {
  padding: 10px 14px;
  overflow: auto;
  flex: none;
}
.chips {
  padding-top: 0;
  border-bottom: 1px solid var(--line);
}
.chips b {
  height: 11px;
  width: 11px;
  border-radius: 4px;
}
.chips button {
  font-size: 13px;
  gap: 6px;
}
.canvasBox {
  flex: 1;
  position: relative;
  overflow: hidden;
  background: #f4f8f8;
}
.stageHost {
  position: absolute;
  inset: 0;
  touch-action: none;
}
.side {
  border-left: 1px solid var(--line);
  padding: 18px;
}
.side p {
  margin: 9px 0;
  font-size: 12px;
}
.side button {
  font-size: 13px;
  padding: 0 6px;
}
.listing {
  overflow: auto;
  flex: 1;
  background: #f6f9f8;
  border-radius: 8px;
  margin: 10px 0;
}
.listing button {
  width: 100%;
  background: transparent;
  padding: 0 10px;
}
.listing small {
  display: block;
  margin: 0;
  padding: 0 10px 8px;
  overflow-wrap: anywhere;
  font-size: 12px;
}
.listing > div {
  border-bottom: 1px solid #e1e9e7;
}
.foot button {
  flex: 1;
  margin-top: 10px;
}
.foot p[role] {
  color: #095d55;
  font-weight: 600;
}
.ctrl-search {
  width: 100%;
  height: 32px;
  margin-top: 8px;
  padding: 0 9px;
  border-radius: 6px;
  border: 1px solid #cfdddb;
  background: #ffffff;
  color: #193c40;
  font: inherit;
  font-size: 12px;
}
.reason-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 6px;
}
.reason-chip {
  height: 24px;
  padding: 0 8px;
  border-radius: 999px;
  border: 1px solid #cfdddb;
  background: #f5f9f8;
  color: #193c40;
  font-size: 11px;
  cursor: pointer;
}
.reason-chip:hover {
  border-color: #0f766e;
  color: #0f766e;
}
</style>
