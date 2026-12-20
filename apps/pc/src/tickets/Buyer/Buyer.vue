<script setup lang="ts">
import { ElCollapse, ElCollapseItem, ElInputNumber, ElOption, ElSelect } from "element-plus";
import "element-plus/es/components/collapse/style/css";
import "element-plus/es/components/collapse-item/style/css";
import "element-plus/es/components/input-number/style/css";
import "element-plus/es/components/option/style/css";
import "element-plus/es/components/select/style/css";
import { confirmAction } from "../../utils/confirm";
import { useData } from "../../data";
const remote = useData().mode === "http";
const openGroups = ref<string[]>([]);
import { ref, computed, onMounted, onBeforeUnmount, watch } from "vue";
import {
  Minus,
  Plus,
  Maximize,
  X,
  Map as MapIcon,
  List,
  Armchair,
} from "@lucide/vue";
import { createPixiViewer } from "@itagan/venue-engine/viewer";
import { toVenueDocument, type Plan } from "@itagan/venue-engine";
import {
  type Place,
  type Show,
  type Item,
  inventory,
  priceOptions,
  addItem,
  quantity,
  totalCents,
  recommend,
  money,
} from "../sales";

import Sheet from "../Sheet.vue";
import Orders from "../Orders/Orders.vue";
import PriceSheet from "./components/PriceSheet/PriceSheet.vue";
import { balance, officeClosed, payable, type CounterSale } from "../sales";
const preferred = defineModel<string>("preferred");
const orders = ref(false),
  detail = ref<Place>(),
  prices = ref(false),
  expanded = ref(false),
  extra = ref(0);
import { conflicts, usage, orphanRule } from "../stock";
import { useStock } from "../useStock";
const props = defineProps<{
  plan: Plan;
  show: Show;
  shared: boolean;
  original?: Show;
}>();
const lockId = ref("");
const savedShow = props.original ?? props.show;
const counter = ref<CounterSale>({
  method: "现金",
  discount: 0,
  override: null,
});
const closed = computed(
  () => props.original && officeClosed(props.original, now.value),
);

const {
  stock,
  now,
  createLock,
  releaseLock,
  createOrder,
  moveSeat,
  ready,
  error: stockError,
  refresh: reloadStock,
} = useStock(
  { map: props.plan, show: savedShow },
  !props.shared ? "PREVIEW" : props.original ? "COUNTER" : "BUYER",
);
const used = computed(() => usage(stock.value, lockId.value));
const pending = ref(false);
const countdown = computed(() => {
  const seconds = Math.min(
    remote ? Infinity : 900,
    Math.max(
      0,
      Math.ceil(
        ((stock.value.locks[lockId.value]?.expires || 0) - now.value) / 1000,
      ),
    ),
  );
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
});

const host = ref<HTMLElement>(),
  area = ref(0),
  filter = ref(""),
  list = ref(false),
  count = ref(props.show.limit === 1 ? 1 : 2);
const cart = ref<Item[]>([]),
  warning = ref(""),
  review = ref(false);
const places = inventory(props.plan);
const byId = new Map(places.map((p) => [p.id, p]));
const scene = createPixiViewer(toVenueDocument(props.plan));
const visible = computed(() =>
  places.filter(
    (p) => p.index === area.value && (!filter.value || filter.value === p.band),
  ),
);
// Sort a copy for display. Recommendations must iterate the original seat sequence.
const sort = ref("分区顺序");
const lowest = computed(
  () =>
    new Map(
      props.plan.bands.map((b) => [
        b.id,
        Math.min(...priceOptions(props.show, b.id).map((t) => t.price)),
      ]),
    ),
);
const listed = computed(() => {
  const rank = new Map(props.plan.bands.map((b, i) => [b.id, i]));
  return visible.value.slice().sort((a, b) => {
    if (sort.value === "票价从低到高")
      return lowest.value.get(a.band)! - lowest.value.get(b.band)!;
    if (sort.value === "靠近舞台") return a.distance - b.distance;
    if (sort.value === "排座号")
      return (a.section + a.label).localeCompare(b.section + b.label, "zh-CN", {
        numeric: true,
      });
    return rank.get(a.band)! - rank.get(b.band)!;
  });
});
const groups = computed(() => {
  const blocks = new Map<string, Place[]>();
  for (const p of listed.value) {
    const key = sort.value === "分区顺序" ? p.block : "all";
    if (!blocks.has(key)) blocks.set(key, []);
    blocks.get(key)!.push(p);
  }
  return [...blocks].map(([key, rows]) => ({ key, rows }));
});
/**
 * 统计指定席位集合中当前仍可售卖的数量。
 *
 * @param rows 席位或站区列表
 * @returns 剩余可售数量
 */
function left(rows: Place[]) {
  return rows.reduce(
    (n, p) =>
      n +
      (available(p.band)
        ? Math.max(0, p.capacity - (used.value.seats.get(p.id) || 0))
        : 0),
    0,
  );
}
const bandLeft = computed(() => {
  const counts = new Map<string, number>();
  for (const p of places)
    counts.set(
      p.band,
      (counts.get(p.band) ?? 0) +
        (available(p.band)
          ? Math.max(0, p.capacity - (used.value.seats.get(p.id) ?? 0))
          : 0),
    );
  return counts;
});
const chosen = computed(() => new Set(cart.value.map((i) => i.place.id)));
const total = computed(() => cart.value.reduce((n, i) => n + i.qty, 0));
/**
 * 收起底部移动端展开的选座购物车抽屉。
 */
function collapse() {
  if (!expanded.value) return false;
  expanded.value = false;
  return true;
}
defineExpose({ total, collapse });
const sum = computed(
  () =>
    payable(
      (stock.value.locks[lockId.value]?.subtotalCents ??
        totalCents(props.show, cart.value)) +
        (review.value
          ? Math.round((props.show.extra?.price ?? 0) * 100) *
            Number(extra.value)
          : 0),
      props.original && review.value ? counter.value : undefined,
    ) / 100,
);
const leavesSingle = computed(() =>
  orphanRule(props.show, places, used.value.seats),
);
const conflict = computed(() => conflicts(props.show, cart.value, used.value));
/**
 * 判断指定座位或站区是否不可被当前买家选择。
 *
 * @param p 席位或站区数据
 * @returns 不可选时返回 true
 */
function blocked(p: Place) {
  return (used.value.seats.get(p.id) || 0) >= p.capacity;
}
/**
 * 计算当前锁座订单的剩余有效秒数。
 *
 * @returns 剩余秒数
 */
function remaining() {
  return {
    ...props.show,
    tickets: props.show.tickets
      .filter((t) => !t.quota || t.quota > (used.value.tickets.get(t.id) || 0))
      .map((t) => ({
        ...t,
        quota: t.quota ? t.quota - (used.value.tickets.get(t.id) || 0) : null,
      })),
  };
}
const invalid = computed(
  () =>
    conflict.value ||
    (leavesSingle.value(cart.value)
      ? "会留下单个空座，请靠边选择或使用推荐连座"
      : ""),
);
const available = (id: string) => Number.isFinite(lowest.value.get(id));
const bandName = (id: string) =>
  props.plan.bands.find((b) => b.id === id)?.name;
let prevPaletteKey = "";
let prevSeatStates = new Map<string, string>();
let hasAppliedSeatStates = false;

/**
 * 按最新库存状态重绘试选视图中的席位着色。
 */
function refresh() {
  const bands = props.plan.bands.map((b) => ({
    ...b,
    color:
      available(b.id) && (!filter.value || filter.value === b.id)
        ? b.color
        : "#c6d1d0",
  }));
  const paletteKey = bands.map((b) => `${b.id}:${b.color}`).join(",");
  if (paletteKey !== prevPaletteKey) {
    prevPaletteKey = paletteKey;
    const palette = { 已售: "#385071", 预留: "#9aa5ac", 锁座: "#8783b4" };
    scene.setPalette([
      ...bands,
      ...Object.entries(palette).map(([id, color]) => ({
        id,
        name: id,
        color,
      })),
    ]);
  }
  const nextStates = new Map<string, string>();
  for (const [id, p] of byId) {
    if (blocked(p)) {
      nextStates.set(
        id,
        used.value.sold.has(id)
          ? "已售"
          : stock.value.holds[id]
            ? "预留"
            : "锁座",
      );
    }
  }
  if (!hasAppliedSeatStates) {
    hasAppliedSeatStates = true;
    const initial = new Map<string, { colorKey: string }>();
    for (const [id, colorKey] of nextStates) initial.set(id, { colorKey });
    scene.setSeatStates(initial);
  } else {
    const changes: Array<[string, { colorKey: string } | null]> = [];
    for (const [id, colorKey] of nextStates) {
      if (prevSeatStates.get(id) !== colorKey) {
        changes.push([id, { colorKey }]);
      }
    }
    for (const id of prevSeatStates.keys()) {
      if (!nextStates.has(id)) {
        changes.push([id, null]);
      }
    }
    if (changes.length > 0) {
      scene.patchSeatStates(changes);
    }
  }
  prevSeatStates = nextStates;
  syncSelection();
}
/**
 * 将当前购物车中的选中席位同步高亮到查看器。
 */
function syncSelection() {
  scene.select(
    cart.value
      .filter((i) => !i.place.standing && !blocked(i.place))
      .map((i) => i.place.id),
  );
}
watch(chosen, syncSelection);
watch([filter, stock], refresh);
watch(conflict, (_, previous) => {
  if (previous && warning.value === previous) warning.value = "";
});
watch(stock, () => {
  if (
    props.shared &&
    review.value &&
    !pending.value &&
    !stock.value.locks[lockId.value]
  ) {
    review.value = false;
    warning.value = "锁座已到期，请重新核对座位";
  }
});
let disposed = false;
/**
 * 释放当前试选会话持有的临时锁座。
 */
async function release() {
  if (!props.shared || !lockId.value) return;
  await releaseLock(lockId.value);
  lockId.value = "";
}
/**
 * 校验购物车并创建锁座核单会话。
 */
async function checkout() {
  if (pending.value) return;
  if (!props.shared) {
    review.value = !review.value;
    return;
  }
  pending.value = true;
  warning.value = "";
  try {
    if (review.value) {
      await release();
      review.value = false;
      return;
    }
    lockId.value = await createLock({
      items: cart.value.map((i) => ({
        placeId: i.place.id,
        ticketId: i.ticket,
        qty: i.qty,
      })),
    });
    if (disposed) await release();
    else review.value = true;
  } catch (e) {
    warning.value = (e as Error).message;
  } finally {
    pending.value = false;
  }
}
/**
 * 确认提交当前试选订单并更新库存状态。
 */
async function submit() {
  if (pending.value) return;
  pending.value = true;
  try {
    await createOrder({
      lockId: lockId.value,
      extraQty: extra.value,
      counter: props.original ? { ...counter.value } : undefined,
    });
    lockId.value = "";
    review.value = false;
    cart.value = [];
    extra.value = 0;
    counter.value = { method: "现金", discount: 0, override: null };
    warning.value = "";
    orders.value = true;
  } catch (e) {
    warning.value = (e as Error).message;
    if (!stock.value.locks[lockId.value]) review.value = false;
  } finally {
    pending.value = false;
  }
}
/**
 * 根据推荐结果替换当前已选席位组合。
 */
function replaceSeats() {
  const n = total.value;
  if (!n || n > (props.show.limit ?? Infinity)) return;
  const sameBand = new Set(cart.value.map((i) => i.place.band));
  const candidates = visible.value.filter((p) => !blocked(p));
  const allowed = remaining();
  const find = (items: Place[]) =>
    recommend(
      allowed,
      items,
      [],
      n,
      (trial) => !leavesSingle.value(trial),
      preferred.value,
    );
  const next =
    find(candidates.filter((p) => sameBand.has(p.band))) ?? find(candidates);
  if (!next) {
    warning.value = "没有同等数量的可用连座，请切换区域或手动调整";
    return;
  }
  cart.value = next;
  warning.value = "已重新选座，请核对票种和金额";
}

/**
 * 切换试选视图显示的楼层区域。
 *
 * @param index 目标楼层索引
 */
function switchArea(index: number) {
  area.value = index;
  scene.switchFloor(props.plan.areas[index].id);
  refresh();
  warning.value = "";
}
/**
 * 从当前选区中移除指定 ID 的座位。
 *
 * @param id 待移除座位 ID
 */
function removeSelection(id:string) {
  const group=props.show.saleGroups?.find(g=>g.mode==="whole" && g.members.includes(id));
  const ids=new Set(group?.members??[id]);
  cart.value=cart.value.filter(i=>!ids.has(i.place.id));
}
/**
 * 处理点击选中或取消某个座位/站区的逻辑。
 *
 * @param p 被点击的席位或站区
 * @param confirmed 是否已通过无障碍/陪同提示确认
 */
async function pick(p: Place, confirmed = false) {
  warning.value = "";
  if (!p.standing && chosen.value.has(p.id)) {
    removeSelection(p.id);
    return;
  }
  if (filter.value && filter.value !== p.band) {
    warning.value = "当前仅显示" + bandName(filter.value) + "，请先切换筛选";
    return;
  }
  if (blocked(p)) {
    warning.value = "该位置已售、预留或锁定";
    return;
  }
  if (
    p.standing &&
    cart.value
      .filter((i) => i.place.id === p.id)
      .reduce((n, i) => n + i.qty, 0) +
      (used.value.seats.get(p.id) || 0) >=
      p.capacity
  ) {
    warning.value = "站区余量不足";
    return;
  }
  const group = props.show.saleGroups?.find(g=>g.members.includes(p.id));
  if(group && !confirmed) {
    const trial=cart.value.map(i=>({...i}));
    const offer=remaining();
    let reason="";
    for(const id of group.members) {
      if(chosen.value.has(id)) continue;
      const member=byId.get(id);
      if(!member || blocked(member)) {reason="有座位不可售";break;}
      reason=addItem(offer,trial,member,preferred.value)||"";
      if(reason) break;
    }
    if(!reason) {
      const groupItems=trial.filter(i=>group.members.includes(i.place.id));
      const label=group.name+" · "+groupItems.length+" 座合计 "+money(totalCents(offer,groupItems)/100);
      if (
        await confirmAction(
          label +
            "，整组加入？" +
            (group.mode === "mixed" ? "取消则只选当前座位。" : ""),
        )
      ) {
        cart.value = trial;
        return;
      }
      if(group.mode==="whole") return;
    } else if(group.mode==="whole") {
      warning.value=group.name+" 无法整组购买，"+reason;
      return;
    }
  }
  if (!confirmed && (p.companion || p.accessible) && available(p.band)) {
    detail.value = p;
    return;
  }
  const show = remaining();
  if (!priceOptions(show, p.band).length && available(p.band)) {
    warning.value = "该区可用票种已达限量";
    return;
  }
  warning.value = addItem(show, cart.value, p, preferred.value) || "";
}
/**
 * 根据人数和偏好票档自动推荐连座组合。
 */
function suggest() {
  const n = count.value;
  if (
    !Number.isInteger(n) ||
    n < 1 ||
    n + total.value > (props.show.limit ?? Infinity)
  ) {
    warning.value = props.show.limit
      ? "请选择有效人数，每单最多 " + props.show.limit + " 张"
      : "请选择有效人数";
    return;
  }
  const next = recommend(
    remaining(),
    visible.value.filter((p) => !blocked(p)),
    cart.value,
    n,
    (trial) => !leavesSingle.value(trial),
    preferred.value,
  );
  if (!next) {
    warning.value = "当前区域没有符合条件的连座，请减少人数或切换价位";
    return;
  }
  cart.value = next;
  warning.value = "";
}
/**
 * 切换购物车中某条记录对应的票种。
 *
 * @param i 购物车条目
 * @param ticketId 目标票种 ID
 */
function changeTicket(i: Item, ticketId: string) {
  const t = props.show.tickets.find((t) => t.id === ticketId)!;
  if (
    t.quota &&
    quantity(cart.value, t.id) + i.qty + (used.value.tickets.get(t.id) || 0) >
      t.quota
  ) {
    warning.value = t.name + " 已达限量";
    return;
  }
  if (t.perOrder && quantity(cart.value, t.id) + i.qty > t.perOrder) {
    warning.value = t.name + " 超过每单限购";
    return;
  }
  preferred.value = t.name;
  i.ticket = t.id;
  warning.value = "";
}
/**
 * 从购物车中删除指定条目并同步画布选中态。
 *
 * @param i 待删除的购物车条目
 */
function remove(i: Item) {
  if (!i.place.standing) removeSelection(i.place.id);
  else if (--i.qty <= 0) cart.value.splice(cart.value.indexOf(i), 1);
  warning.value = "";
}
scene.onPick((id) => {
  const place = byId.get(id);
  if (place) pick(place);
});
onMounted(async () => {
  refresh();
  try {
    await scene.mount(host.value!);
  } catch {
    warning.value = "画布初始化失败，请确认浏览器已启用 WebGL 后刷新";
  }
});
onBeforeUnmount(() => {
  disposed = true;
  void release().catch(() => {});
  scene.destroy();
});
</script>
<template>
  <div class="buyer" :class="{ expanded }">
    <div class="stockNotice" v-if="!ready || stockError" role="status">
      {{ stockError || "正在读取库存…"
      }}<button v-if="stockError" @click="reloadStock">重试</button>
    </div>
    <Orders
      v-if="orders"
      :map="plan"
      :show="savedShow"
      :operator="!!original"
      :stock="stock"
      :move-seat="moveSeat"
      :now="now"
      @close="orders = false"
    />
    <PriceSheet
      v-if="prices"
      :plan="plan"
      :show="show"
      :band-left="bandLeft"
      :format-money="money"
      @close="prices = false"
    />
    <Sheet
      v-if="detail"
      :title="detail.companion ? '陪同座位' : '轮椅位'"
      @close="detail = undefined"
    >
      <strong
        >{{ detail.area }} · {{ detail.section }} · {{ detail.label }} ·
        {{ money(lowest.get(detail.band)!) }} 起</strong
      >
      <p>{{ detail.note }}</p>
      <p>
        {{
          detail.companion
            ? "每个陪同座位需配一个轮椅位，已选轮椅位还可配 " +
              Math.max(0, balance(cart)) +
              " 个陪同座位。"
            : "此位置供使用轮椅的观众使用，请确认符合需求。"
        }}
      </p>
      <button
        class="primary"
        :disabled="blocked(detail) || (detail.companion && balance(cart) <= 0)"
        @click="
          pick(detail, true);
          detail = undefined;
        "
      >
        选择此座位
      </button>
    </Sheet>
    <div class="view" :inert="review || pending || !ready || !!stockError">
      <div class="switches">
        <button
          v-for="(a, i) in plan.areas"
          :key="a.id"
          :class="{ active: area === i }"
          @click="switchArea(i)"
        >
          {{ a.name }}
        </button>
        <div class="space" />
        <ElSelect
          v-if="list"
          aria-label="选座排序"
          data-testid="buyer-sort-select"
          v-model="sort"
          style="width: 140px"
        >
          <ElOption value="分区顺序" label="分区顺序" />
          <ElOption value="排座号" label="排座号" />
          <ElOption value="靠近舞台" label="靠近舞台" />
          <ElOption value="票价从低到高" label="票价从低到高" />
        </ElSelect>
        <button @click="prices = true">价目表</button>
        <button v-if="shared" @click="orders = true">
          {{ remote ? "订单" : "模拟订单" }}
        </button>
        <button @click="expanded = !expanded">
          {{ expanded ? "退出全屏" : "全屏选座" }}
        </button>
        <button @click="list = !list">
          <MapIcon v-if="list" /><List v-else />{{
            list ? "地图选座" : "列表选座"
          }}
        </button>
      </div>
      <div class="filters">
        <button :class="{ active: !filter }" @click="filter = ''">
          全部价位
        </button>
        <button
          v-for="b in plan.bands"
          :key="b.id"
          :class="{ active: filter === b.id }"
          @click="filter = filter === b.id ? '' : b.id"
        >
          <b :style="{ background: available(b.id) ? b.color : '#c6d1d0' }" />{{
            b.name
          }}
          {{
            available(b.id)
              ? money(
                  Math.min(...priceOptions(show, b.id).map((t) => t.price)),
                ) + (priceOptions(show, b.id).length > 1 ? " 起" : "")
              : "未开售"
          }}<span v-if="available(b.id)">余 {{ bandLeft.get(b.id) ?? 0 }}</span>
        </button>
      </div>
      <div class="mapFrame" v-show="!list">
        <div class="mapHost" ref="host" />
        <div class="zoom">
          <button title="缩小选座图" @click="scene.scale(1 / 1.2)">
            <Minus /></button
          ><button title="放大选座图" @click="scene.scale(1.2)"><Plus /></button
          ><button title="全图" @click="scene.fit"><Maximize /></button>
        </div>
        <div class="mapHelp">
          <b style="background: #9aa5ac" />预留或未开售
          <b style="background: #8783b4" />锁座中
          <b style="background: #385071" />已售
        </div>
      </div>
      <div class="listSeats" v-if="list">
        <template v-if="groups.length === 1 && groups[0].key === 'all'">
          <button
            v-for="p in groups[0].rows"
            :aria-pressed="chosen.has(p.id)"
            :key="p.id"
            :class="{ active: chosen.has(p.id) }"
            :disabled="!available(p.band) || blocked(p)"
            @click="pick(p)"
          >
            <Armchair />{{ p.section }} · {{ p.label }}
            {{ p.accessible ? "轮椅位" : p.companion ? "陪同座位" : "" }}
            {{ p.note }}<span class="space" />{{ bandName(p.band) }}
            {{ available(p.band) ? money(lowest.get(p.band)!) + " 起" : "" }} ·
            {{
              blocked(p)
                ? used.sold.has(p.id)
                  ? "已售"
                  : stock.holds[p.id]
                    ? "已预留"
                    : "锁座中"
                : !available(p.band)
                  ? "未开售"
                  : p.standing
                    ? "添加一张"
                    : chosen.has(p.id)
                      ? "已选"
                      : "选择"
            }}
          </button>
        </template>
        <ElCollapse
          v-else
          :model-value="openGroups.length ? openGroups : groups[0] ? [groups[0].key] : []"
          @update:model-value="openGroups = ($event as string[])"
        >
          <ElCollapseItem
            v-for="group in groups"
            :key="group.key"
            :name="group.key"
            :title="`${group.rows[0].section} · 余 ${left(group.rows)}`"
          >
            <button
              v-for="p in group.rows"
              :aria-pressed="chosen.has(p.id)"
              :key="p.id"
              :class="{ active: chosen.has(p.id) }"
              :disabled="!available(p.band) || blocked(p)"
              @click="pick(p)"
            >
              <Armchair />{{ p.section }} · {{ p.label }}
              {{ p.accessible ? "轮椅位" : p.companion ? "陪同座位" : "" }}
              {{ p.note }}<span class="space" />{{ bandName(p.band) }}
              {{ available(p.band) ? money(lowest.get(p.band)!) + " 起" : "" }} ·
              {{
                blocked(p)
                  ? used.sold.has(p.id)
                    ? "已售"
                    : stock.holds[p.id]
                      ? "已预留"
                      : "锁座中"
                  : !available(p.band)
                    ? "未开售"
                    : p.standing
                      ? "添加一张"
                      : chosen.has(p.id)
                        ? "已选"
                        : "选择"
              }}
            </button>
          </ElCollapseItem>
        </ElCollapse>
        <p v-if="!visible.length">当前区域没有该价位的座位。</p>
      </div>
    </div>
    <div class="basket" :inert="pending || !ready || !!stockError">
      <div class="suggest" v-if="!review && !total">
        <h3>推荐连座</h3>
        <div class="row">
          <button title="减少人数" :disabled="count <= 1" @click="count--">
            <Minus /></button
          ><ElInputNumber
            size="small"
            :controls="false"
            aria-label="连座人数"
            v-model="count"
            :min="1"
            :max="show.limit ?? undefined"
            style="width: 56px"
          /><button
            title="增加人数"
            :disabled="!!show.limit && count >= show.limit"
            @click="count++"
          >
            <Plus /></button
          ><button class="outline" @click="suggest">查找连座</button>
        </div>
        <p>优先靠近舞台，不跨排、过道和价位区。</p>
      </div>
      <div class="summary">
        <h3>
          {{ review ? (remote ? "订单明细" : "模拟订单明细") : "已选票座"
          }}<span class="space" /><small
            >{{ total }} {{ show.limit ? "/ " + show.limit : "" }} 张</small
          >
        </h3>
        <p v-if="!total">请在左侧选择座位或站区。</p>
        <div
          class="chosenSeat"
          v-for="(i, n) in cart"
          :key="i.place.id + '-' + n"
        >
          <div class="row">
            <strong
              >{{ i.place.area }} · {{ i.place.section }} ·
              {{ i.place.label }}</strong
            ><span class="space" /><button
              v-if="!review"
              title="移除一张"
              @click="remove(i)"
            >
              <X />
            </button>
          </div>
          <small class="warn" v-if="blocked(i.place)">已被占用</small>
          <small
            >{{ bandName(i.place.band) }} {{ i.place.note }}
            {{
              i.place.accessible
                ? "轮椅位"
                : i.place.companion
                  ? "陪同座位"
                  : ""
            }}</small
          >
          <div class="row">
            <ElSelect
              :disabled="review"
              aria-label="所选票种"
              data-testid="buyer-ticket-select"
              :model-value="i.ticket"
              style="flex: 1; min-width: 120px"
              @change="(val: string) => changeTicket(i, val)"
            >
              <ElOption
                v-for="t in priceOptions(show, i.place.band)"
                :value="t.id"
                :key="t.id"
                :label="`${t.name} · ${money(t.price)}`"
              />
            </ElSelect>
            × {{ i.qty }}
          </div>
          <small>{{
            show.tickets.find((t) => t.id === i.ticket)?.description
          }}</small>
        </div>
      </div>
      <div class="bottom">
        <p v-if="closed" class="warn">不在现场销售时间内</p>
        <p v-else-if="original?.office?.instructions">
          {{ original.office.instructions }}
        </p>
        <template v-if="review && original?.office">
          <label class="row"
            >{{ remote ? "收款方式" : "模拟收款"
            }}<ElSelect aria-label="收款方式" data-testid="counter-method-select" v-model="counter.method" style="width: 120px">
              <ElOption value="现金" label="现金" />
              <ElOption value="刷卡机" label="刷卡机" />
              <ElOption value="赠票" label="赠票" />
            </ElSelect></label
          >
          <template v-if="counter.method !== '赠票'">
            <label class="row" v-if="original.office.override"
              >改价 ¥<ElInputNumber
                size="small"
                :controls="false"
                style="width: 120px"
                :min="0"
                :step="0.01"
                placeholder="沿用总价"
                :model-value="counter.override ?? undefined"
                @update:model-value="
                  counter.override = $event == null ? null : Number($event)
                "
            /></label>
            <label class="row" v-if="original.office.discount"
              >优惠比例 %<ElInputNumber
                size="small"
                controls-position="right"
                style="width: 96px"
                :min="0"
                :max="100"
                v-model="counter.discount"
            /></label> </template
        ></template>
        <label v-if="review && show.extra" class="row"
          >{{ show.extra.name }} · {{ money(show.extra.price)
          }}<ElInputNumber
            size="small"
            controls-position="right"
            style="width: 84px"
            aria-label="附加项数量"
            :min="0"
            :max="99"
            v-model="extra"
        /></label>
        <button
          v-if="shared && review"
          class="outline wide"
          :disabled="pending || !!invalid || closed"
          @click="submit"
        >
          {{ remote ? "提交订单" : "提交模拟订单" }}
        </button>
        <p v-if="shared && review" class="locktime">
          {{ remote ? "锁座剩余" : "本机锁座剩余" }} {{ countdown }}
        </p>
        <p class="warn" role="alert" v-if="warning || invalid">
          {{ warning || invalid }}
        </p>
        <button
          v-if="!review && total && (conflict || leavesSingle(cart))"
          class="outline wide"
          @click="replaceSeats"
        >
          重新推荐 {{ total }} 座
        </button>
        <div class="row">
          合计<span class="space" /><strong>{{ money(sum) }}</strong>
        </div>
        <button
          class="primary wide"
          :disabled="pending || !total || (!review && (!!invalid || closed))"
          @click="checkout"
        >
          {{ review ? "返回选座" : remote ? "核对订单" : "核对模拟订单" }}
        </button>
        <p>
          {{
            shared
              ? remote
                ? "核单将锁定服务器库存，提交将创建真实订单。"
                : "核单锁座 15 分钟。提交将记为本机已售，不收款。"
              : "未保存的试选仅核价，不共享锁座。"
          }}
        </p>
      </div>
    </div>
    <div class="shield" v-if="review">
      {{ remote ? "订单" : "模拟订单" }} · {{ show.name }}
    </div>
  </div>
</template>
<style scoped>
.buyer.expanded {
  position: fixed;
  inset: 0;
  background: white;
  z-index: 3;
}
summary {
  padding: 13px;
  background: #eef6f5;
  margin: 5px 0;
  cursor: pointer;
  font-weight: 600;
}
th,
td {
  padding: 11px;
  border-bottom: 1px solid var(--line);
  text-align: left;
}
.filters span {
  color: #56716e;
}
.suggest input[type="number"] {
  width: 58px;
}
.suggest button[title] {
  flex: none;
  padding: 5px;
}

.buyer {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 324px;
  position: relative;
  min-height: 0;
  flex: 1;
}
.view,
.basket {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}
.basket {
  border-left: 1px solid var(--line);
}
.switches,
.filters {
  display: flex;
  gap: 5px;
  padding: 10px 15px;
  overflow: auto;
  flex: none;
}
.filters {
  padding-top: 0;
  border-bottom: 1px solid var(--line);
}
.filters button {
  font-size: 12px;
}
.filters b {
  width: 11px;
  height: 11px;
}
.mapFrame {
  position: relative;
  flex: 1;
  min-height: 0;
  background: #f3f8f7;
  overflow: hidden;
}
.mapHost {
  position: absolute;
  inset: 0;
  touch-action: none;
}
.mapHelp b {
  width: 11px;
  height: 11px;
  border-radius: 3px;
}
.mapHelp {
  display: flex;
  gap: 6px;
  align-items: center;
  position: absolute;
  bottom: 20px;
  left: 18px;
  color: #496761;
  font-size: 12px;
  pointer-events: none;
}
.summary,
.bottom,
.suggest {
  padding: 18px;
  border-bottom: 1px solid var(--line);
}
.summary,
.listSeats {
  flex: 1;
  overflow: auto;
}
.listSeats {
  padding: 12px;
}
.listSeats button {
  width: 100%;
  min-height: 39px;
  height: auto;
  white-space: normal;
  overflow-wrap: anywhere;
  padding: 8px;
  border-bottom: 1px solid var(--line);
  font-weight: 400;
}
.suggest input {
  width: 84px;
}
.suggest button,
.chosenSeat select {
  flex: 1;
}
.chosenSeat {
  padding: 7px 0 12px;
  border-bottom: 1px solid var(--line);
}
.chosenSeat small {
  display: block;
  margin: 2px 0 8px;
}
.chosenSeat button {
  height: 26px;
}
.bottom {
  max-height: 62vh;
  overflow: auto;
}
.bottom label {
  margin-bottom: 8px;
  white-space: nowrap;
}
.bottom strong {
  font-size: 23px;
  color: #076960;
}
.bottom button {
  margin-top: 12px;
}
.bottom p {
  font-size: 12px;
  text-align: center;
}
.shield {
  position: absolute;
  inset: 0 324px 0 0;
  background: #f3f8f7b0;
  display: grid;
  place-items: center;
  font-size: 18px;
  font-weight: 600;
  backdrop-filter: blur(2px);
}
@media (max-width: 1060px) {
  .mapHelp b {
    width: 11px;
    height: 11px;
    border-radius: 3px;
  }
  .mapHelp {
    display: flex;
    gap: 6px;
    align-items: center;
    display: none;
  }
  .buyer {
    grid-template-columns: minmax(0, 1fr) 295px;
  }
  .shield {
    right: 295px;
  }
}
.bottom .locktime {
  background: #e3f4ee;
  color: #066756;
  border-radius: 7px;
  padding: 10px;
  font-size: 14px;
}
.bottom .row {
  margin-top: 8px;
}
@media (max-height: 740px) {
  .suggest,
  .summary,
  .bottom {
    padding: 10px 16px;
  }
  .suggest p {
    display: none;
  }
}
</style>
