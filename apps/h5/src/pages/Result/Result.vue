<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { Button as VanButton } from "vant";
import MockQrDialog from "../../components/MockQrDialog/MockQrDialog.vue";
import SeatMoveSheet from "../../components/SeatMoveSheet/SeatMoveSheet.vue";
import { wholeSeatIds } from "@ep/scenarios/performance";
import { useBuyerStore } from "../../session/useBuyer";
import { formatCents } from "../../domain/pricing";
import { makeMockTicketCode } from "../../utils/qr";

const route = useRoute();
const router = useRouter();
const store = useBuyerStore();

/** 当前路由对应的场次 ID */
const showIdParam = computed(() => String(route.params.showId || "demo-a"));
/** 当前路由对应的订单 ID */
const orderIdParam = computed(() => String(route.params.orderId || ""));
/** 当前正在展示核验二维码的票据条目 */
const activeTicket = ref<{
  placeId: string;
  ticketId: string;
  qty: number;
  lineCents: number;
  code: string;
} | null>(null);
/** 自助换座弹层显示状态与初始待换原座位 */
const moveSheetOpen = ref(false);
const moveFromPlaceId = ref<string | undefined>(undefined);

/** 当前场次与时间是否允许自助换座 */
const canRelocateOrder = computed(() => {
  const s = store.show;
  if (!s?.allowMove) return false;
  if (s.startsAt) {
    const ms = Date.parse(s.startsAt);
    if (!Number.isNaN(ms) && ms <= Date.now()) return false;
  }
  return true;
});

/**
 * 判断订单内某位置是否支持单座自助更换。
 *
 * @param placeId 席位或站区 ID
 * @returns 是否允许单座更换
 */
function canMoveItem(placeId: string): boolean {
  if (!canRelocateOrder.value) return false;
  const p = store.places?.byId.get(placeId);
  if (p && p.kind !== "seat") return false;
  const whole = wholeSeatIds(store.show?.saleGroups);
  return !whole.has(placeId);
}

/**
 * 打开指定座位的自助换座面板。
 *
 * @param placeId 待更换原座位 ID
 */
function openMoveSeat(placeId: string): void {
  moveFromPlaceId.value = placeId;
  moveSheetOpen.value = true;
}

/** 当前核验二维码弹窗副标题 */
const activeTicketSubtitle = computed(() => {
  if (!activeTicket.value) return "";
  return `${itemTitle(activeTicket.value.placeId)} · ${ticketName(activeTicket.value.ticketId)} ×${activeTicket.value.qty}`;
});

/**
 * 基于订单、位置与序号生成稳定的电子票核销码。
 *
 * @param orderId 订单 ID
 * @param placeId 席位或站区 ID
 * @param idx 票据序号
 * @returns 电子票核销码
 */
function makeTicketCode(orderId: string, placeId: string, idx: number): string {
  return makeMockTicketCode(`${orderId}:${placeId}:${idx}`);
}

/**
 * 获取出票结果页中某位置对应的展示名称。
 *
 * @param placeId 席位或站区 ID
 * @returns 展示标题
 */
function itemTitle(placeId: string): string {
  const p = store.places?.byId.get(placeId);
  if (!p) return placeId;
  return p.kind === "standing" ? p.sectionName : `${p.sectionName} ${p.rowLabel}排${p.seatLabel}座`;
}

/**
 * 根据票种 ID 获取票种显示名称。
 *
 * @param ticketId 票种 ID
 * @returns 票种名称
 */
function ticketName(ticketId: string): string {
  return store.show?.tickets.find((t) => t.id === ticketId)?.name ?? ticketId;
}

onMounted(async () => {
  if (!store.show) {
    await store.loadShow(showIdParam.value);
  }
  if (!store.lastOrder || store.lastOrder.orderId !== orderIdParam.value) {
    try {
      store.lastOrder = await store.api.getOrder(
        showIdParam.value,
        orderIdParam.value,
      );
    } catch {
      // Keep fallback UI
    }
  }
});
</script>

<template>
  <div class="h5-page">
    <header class="res-nav">
      <div class="nav-title">模拟交易结果</div>
      <div class="nav-sub">订单号 {{ orderIdParam }}</div>
    </header>

    <div class="h5-scroll">
      <section class="hero-card">
        <div class="check-badge">✓</div>
        <h2>模拟下单成功</h2>
        <p class="sim-desc">
          本结果仅用于本地功能演示，未产生真实扣款与实际出票。
        </p>
        <div class="qr-placeholder">模拟电子票凭证<br />{{ orderIdParam }}</div>
      </section>

      <section v-if="store.lastOrder" class="card">
        <div class="card-title">订单摘要</div>
        <div class="row">
          <span class="k">演出</span>
          <span class="v">{{ store.show?.title || showIdParam }}</span>
        </div>
        <div class="row">
          <span class="k">场次</span>
          <span class="v">{{ store.show?.name || "" }}</span>
        </div>
        <div
          v-for="(item, idx) in store.lastOrder.items"
          :key="`${item.placeId}:${item.ticketId}`"
          class="row"
          style="align-items: center"
        >
          <span class="k">{{ itemTitle(item.placeId) }}</span>
          <span class="v tnum" style="display: flex; align-items: center; gap: 6px; justify-content: flex-end; flex-wrap: wrap">
            <span>{{ ticketName(item.ticketId) }} ×{{ item.qty }} · {{ formatCents(item.lineCents) }}</span>
            <van-button
              v-if="canMoveItem(item.placeId)"
              size="mini"
              round
              plain
              data-testid="btn-result-move-seat"
              style="flex-shrink: 0"
              @click="openMoveSeat(item.placeId)"
            >
              换座
            </van-button>
            <van-button
              size="mini"
              round
              plain
              type="primary"
              style="flex-shrink: 0"
              @click="activeTicket = { ...item, code: makeTicketCode(orderIdParam, item.placeId, idx) }"
            >
              入场码
            </van-button>
          </span>
        </div>
        <div
          v-if="store.lastOrder.attendees?.length"
          class="row"
        >
          <span class="k">实名观演人</span>
          <span class="v">
            {{
              store.lastOrder.attendees
                .map((a) => `${a.name}(${a.idNo.slice(-4)})`)
                .join("、")
            }}
          </span>
        </div>
        <div class="row">
          <span class="k">实付</span>
          <span class="v tnum price">{{ formatCents(store.lastOrder.totalCents) }}</span>
        </div>
      </section>
    </div>

    <footer class="bottom safe-bottom">
      <div class="btn-wrap" style="display: flex; gap: 8px">
        <van-button
          plain
          round
          block
          data-testid="btn-go-orders"
          @click="router.push('/orders')"
        >
          查看票夹
        </van-button>
        <van-button
          type="primary"
          round
          block
          data-testid="btn-back-home"
          @click="router.push(`/shows/${showIdParam}`)"
        >
          返回演出详情
        </van-button>
      </div>
    </footer>

    <MockQrDialog
      :show="!!activeTicket"
      title="模拟电子票核验码"
      :subtitle="activeTicketSubtitle"
      :code="activeTicket?.code ?? ''"
      @update:show="(v) => { if (!v) activeTicket = null; }"
    />
    <SeatMoveSheet
      v-model:show="moveSheetOpen"
      :order="store.lastOrder"
      :initial-from-place-id="moveFromPlaceId"
      @moved="(updated) => { store.lastOrder = updated; }"
    />
  </div>
</template>

<style scoped lang="less">
.res-nav {
  flex-shrink: 0;
  padding: 10px 14px;
  background: #ffffff;
  border-bottom: 1px solid #e5e7eb;
}

.nav-title {
  font-size: 16px;
  font-weight: 700;
}

.nav-sub {
  font-size: 11px;
  color: #6b7280;
}

.hero-card {
  margin: 14px 12px 0;
  padding: 24px 16px;
  background: #ffffff;
  border-radius: 14px;
  text-align: center;
}

.check-badge {
  width: 50px;
  height: 50px;
  border-radius: 50%;
  background: #ecfdf5;
  color: #10b981;
  display: inline-grid;
  place-items: center;
  font-size: 24px;
  font-weight: 700;
  margin-bottom: 10px;
}

.hero-card h2 {
  margin: 0 0 6px;
  font-size: 18px;
}

.sim-desc {
  margin: 0;
  font-size: 12px;
  color: #6b7280;
}

.qr-placeholder {
  margin: 14px auto 0;
  width: 124px;
  height: 124px;
  border-radius: 12px;
  border: 1px dashed #d1d5db;
  background: #f9fafb;
  display: grid;
  place-items: center;
  font-size: 11px;
  color: #9ca3af;
}

.card {
  margin: 12px 12px 0;
  padding: 14px;
  background: #ffffff;
  border-radius: 12px;
}

.card-title {
  font-size: 14px;
  font-weight: 700;
  margin-bottom: 8px;
}

.row {
  display: flex;
  justify-content: space-between;
  padding: 7px 0;
  border-bottom: 1px solid #f1f5f9;
  font-size: 13px;
}

.row:last-child {
  border-bottom: none;
}

.k {
  color: #9ca3af;
}

.price {
  font-weight: 700;
  color: #ff3b5c;
}

.bottom {
  flex-shrink: 0;
  background: #ffffff;
  border-top: 1px solid #e5e7eb;
}

.btn-wrap {
  padding: 10px 14px;
}
</style>
