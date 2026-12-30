<script setup lang="ts">
import { ElButton, ElInput, ElOption, ElSelect } from "element-plus";
import "element-plus/es/components/button/style/css";
import "element-plus/es/components/input/style/css";
import "element-plus/es/components/option/style/css";
import "element-plus/es/components/select/style/css";
import { useData } from "../../data";
const remote = useData().mode === "http";
import { ref, computed, onMounted, onBeforeUnmount, watch } from "vue";
import { Maximize, Minus, Plus, Lock, Unlock, Scan } from "@lucide/vue";
import { createSceneViewer } from "@itagan/venue-engine/profiles";
import { createSeatStateSync } from "@itagan/venue-engine/scene";
import { createLookup } from "@itagan/venue-seating";
import { resolveDisabledSeatColor } from "../../../../../config/seat-status";
import { createViewerLabels } from "../../../../../config/viewer-budget";
import {
  toVenueDocument,
  type Plan,
  type SeatVisualState,
} from "@itagan/venue-engine";
import { type Show, inventory, priceOptions } from "../sales";
import PrintMap from "../PrintMap/PrintMap.vue";
const printing = ref(false);
import Orders from "../Orders/Orders.vue";
const orders = ref(false);
import { usage } from "../stock";
import { useStock } from "../useStock";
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
const doc = toVenueDocument(props.plan);
const disabledSeatColor = resolveDisabledSeatColor(
  (props.plan as Plan & { disabledSeatColor?: string }).disabledSeatColor,
);
const viewer = createSceneViewer(doc, {
  profile: "high-density",
  renderProfile: "auto",
  marquee: { enabled: true, modifier: "none" },
  theme: {
    seat: {
      disabled: {
        color: disabledSeatColor,
        strike: true,
        showNote: false,
      },
    },
  },
  onMarqueeSelect(seatIds, event) {
    const valid = new Set(visible.value.map((p) => p.id));
    const hits = seatIds.filter((id) => valid.has(id));
    if (event.shiftKey) {
      const merged = new Set(ids.value);
      for (const id of hits) merged.add(id);
      select([...merged]);
    } else {
      select(hits);
    }
  },
  labels: createViewerLabels("控台座位图画布"),
});
const offs: Array<() => void> = [];
let disposed = false;
const seatStateSync = createSeatStateSync(viewer);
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
  pan = ref(false),
  onlySelected = ref(true);
const allPlaces = inventory(props.plan);
const places = allPlaces.filter((p) => !p.standing);
const standingRows = computed(() =>
  allPlaces
    .filter((p) => p.standing && p.index === area.value)
    .map((p) => {
      const taken = used.value.seats.get(p.id) ?? 0;
      const soldCount = used.value.sold.has(p.id)
        ? Object.values(stock.value.orders).reduce(
            (sum, o) =>
              sum +
              o.items
                .filter((i) => i.id === p.id)
                .reduce((s, i) => s + i.qty, 0),
            0,
          )
        : 0;
      return {
        ...p,
        sold: soldCount,
        taken,
        remaining: Math.max(0, p.capacity - taken),
      };
    }),
);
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
  已禁用: disabledSeatColor,
  可选: "#16857c",
  预留: "#cc7622",
  锁座: "#7363b9",
  未开售: "#99a7af",
  其他: "#d7e1e1",
};
const statuses = ["可选", "预留", "锁座", "已售", "已禁用", "未开售"];
/**
 * 计算指定席位在售控视图中的当前状态分类。
 *
 * @param id 席位 ID
 * @param b 所属价位区 ID
 * @param disabled 是否物理禁用
 * @returns 状态字符串
 */
function status(id: string, b: string, disabled = false) {
  if (used.value.sold.has(id)) return "已售";
  if (disabled) return "已禁用";
  if (stock.value.holds[id]) return "预留";
  if (used.value.seats.has(id)) return "锁座";
  return priceOptions(props.show, b).length ? "可选" : "未开售";
}
const rows = computed(() =>
  places
    .filter(
      (p) => p.index === area.value && (!band.value || p.band === band.value),
    )
    .map((p) => ({ ...p, state: status(p.id, p.band, p.disabled) })),
);
const lookup = computed(() => {
  const holds = stock.value.holds;
  return createLookup(rows.value, (p) => [
    p.section,
    p.label,
    `${p.section} · ${p.label}`,
    `${p.section} ${p.label}`,
    holds[p.id]?.reason ?? "",
    ...(p.tags ?? []),
    p.disabled ? "已禁用 禁用" : "",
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
  const valid = new Set(visible.value.map((p) => p.id));
  const next = list.filter((id) => valid.has(id));
  ids.value = next;
  viewer.select(next);
}
/**
 * 切换售控画布的平移或框选交互模式。
 *
 * @param move 是否进入平移模式
 */
function mode(move: boolean) {
  pan.value = move;
  viewer.setMarquee(move ? false : { enabled: true, modifier: "none" });
}
/**
 * 聚焦当前选中的席位区域。
 */
function focusSelection() {
  if (!ids.value.length) return;
  if (ids.value.length === 1) {
    viewer.focusSeat(ids.value[0]);
    return;
  }
  viewer.focusSeats(ids.value);
}
/**
 * 计算当前楼层席位视觉状态并增量下发至只读查看器。
 */
function applySeatStates(force = false) {
  const nextStates = new Map<string, SeatVisualState>();
  for (const p of places) {
    if (p.index !== area.value) continue;
    const code = status(p.id, p.band);
    const visual =
      (band.value && band.value !== p.band) ||
      (filter.value !== "全部" && filter.value !== code)
        ? "其他"
        : code;
    nextStates.set(p.id, { colorKey: visual });
  }
  if (force) seatStateSync.reset();
  seatStateSync.update(nextStates);
  select(selected.value.map((p) => p.id));
}
watch([stock, band, filter], () => applySeatStates(false));
watch(query, () => {
  select(selected.value.map((p) => p.id));
});
/**
 * 在当前可见席位范围内执行反选。
 */
function invertSelection() {
  const current = new Set(ids.value);
  select(visible.value.filter((p) => !current.has(p.id)).map((p) => p.id));
}
/**
 * 切换售控视图当前显示的楼层区域。
 *
 * @param i 目标楼层索引
 */
function switchArea(i: number) {
  area.value = i;
  const floorId = props.plan.areas[i]?.id;
  if (floorId) viewer.switchFloor(floorId);
  mode(false);
  applySeatStates(true);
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
  viewer.setPalette(
    Object.entries(colors).map(([id, color]) => ({ id, name: id, color })),
  );
  mode(false);
  offs.push(
    viewer.onPickTarget((hit) => {
      if (disposed || hit.kind !== "seat") return;
      const valid = new Set(visible.value.map((p) => p.id));
      if (!valid.has(hit.id)) return;
      select(
        ids.value.includes(hit.id)
          ? ids.value.filter((id) => id !== hit.id)
          : [...ids.value, hit.id],
      );
    }),
  );
  offs.push(
    viewer.onContextLost(() => {
      if (!disposed) message.value = "WebGL 上下文丢失，请刷新页面重试";
    }),
  );
  offs.push(
    viewer.onRenderError((err) => {
      if (!disposed) message.value = err instanceof Error ? err.message : String(err);
    }),
  );
  try {
    await viewer.mount(host.value!);
    if (disposed) {
      viewer.destroy();
      return;
    }
    applySeatStates(true);
  } catch (e) {
    if (!disposed) message.value = e instanceof Error ? e.message : String(e);
  }
});
onBeforeUnmount(() => {
  disposed = true;
  for (const off of offs) off();
  offs.length = 0;
  viewer.destroy();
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
        <div
          ref="host"
          class="stageHost"
          :class="pan ? 'is-pan' : 'is-marquee'"
        />
        <div class="zoom" @pointerdown.stop @click.stop>
          <button
            title="聚焦所选"
            :disabled="!ids.length"
            @click="focusSelection"
          >
            <Scan /></button
          ><button title="缩小" @click="viewer.scale(1 / 1.2)"><Minus /></button
          ><button title="放大" @click="viewer.scale(1.2)"><Plus /></button
          ><button title="适屏" @click="() => viewer.fit()"><Maximize /></button>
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
      <ElInput
        v-model="query"
        size="small"
        clearable
        class="ctrl-search"
        placeholder="搜索分区 / 排座号 / 备注"
        aria-label="搜索座位"
        data-testid="control-seat-search"
      />
      <p>
        单击增减，拖框选择，Shift 追加。按上方状态筛选，灰显位置不参与批量操作。
      </p>
      <div v-if="standingRows.length" class="standing-summary" data-testid="control-standing-summary">
        <div class="standing-head">站立区库存（只读）</div>
        <div v-for="z in standingRows" :key="z.id" class="standing-row">
          <span>{{ z.section }}</span>
          <small>余 {{ z.remaining }} / {{ z.capacity }}</small>
        </div>
      </div>
      <div class="row">
        <strong>已选 {{ selected.length }} 座</strong>
        <button
          v-if="ids.length"
          type="button"
          @click="onlySelected = !onlySelected"
        >
          {{ onlySelected ? "看全部" : "仅看已选" }}
        </button>
        <div class="space" />
        <button :disabled="!visible.length" @click="select(visible.map((p) => p.id))">全选</button
        ><button :disabled="!visible.length" @click="invertSelection">反选</button
        ><button :disabled="!ids.length" @click="select([])">清空</button>
      </div>
      <div class="listing">
        <div v-for="p in selected.length && onlySelected ? selected : visible" :key="p.id">
          <button
            :class="{ chosen: ids.includes(p.id) }"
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
        <ElInput
          v-model="reason"
          size="small"
          clearable
          :maxlength="64"
          placeholder="预留原因（选填），如嘉宾、摄像机位"
          aria-label="预留原因"
        />
        <div class="row">
          <ElButton
            type="primary"
            class="ctrl-action-btn"
            :disabled="busy || !free.length"
            @click="update(false)"
          >
            <Lock />预留 {{ free.length }} 座
          </ElButton>
          <ElButton
            class="ctrl-action-btn"
            :disabled="busy || !held.length"
            @click="update(true)"
          >
            <Unlock />释放 {{ held.length }} 座
          </ElButton>
        </div>
        <p>操作立即生效。观众锁座到期或退出核单后释放。</p>
      </div>
    </div>
  </div>
</template>
<style scoped lang="less">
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
.stageHost.is-marquee {
  cursor: crosshair;
}
.stageHost.is-pan {
  cursor: grab;
}
.stageHost.is-pan:active {
  cursor: grabbing;
}
.standing-summary {
  margin: 8px 0 4px;
  padding: 8px 10px;
  border: 1px solid #d9e5e3;
  border-radius: 8px;
  background: #f5f9f8;
}
.standing-head {
  font-size: 12px;
  font-weight: 600;
  color: #193c40;
  margin-bottom: 4px;
}
.standing-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 12px;
  padding: 2px 0;
}
.standing-row small {
  color: #0f766e;
  font-weight: 600;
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
.listing button.chosen {
  background: #e6f4f1;
  font-weight: 600;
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
  margin-top: 8px;
}
.ctrl-action-btn {
  flex: 1;
  margin-top: 10px;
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
