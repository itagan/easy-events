<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { Button as VanButton, Popup as VanPopup } from "vant";
import { useBuyerStore } from "../../session/useBuyer";
import { formatCents } from "../../domain/pricing";

const route = useRoute();
const router = useRouter();
const store = useBuyerStore();

const showIdParam = computed(() => String(route.params.showId || "demo-a"));
const orderIdParam = computed(() => String(route.params.orderId || ""));
const activeTicket = ref<{
  placeId: string;
  ticketId: string;
  qty: number;
  lineCents: number;
  code: string;
} | null>(null);

/**
 * 基于订单、位置与序号生成稳定的电子票核销码。
 *
 * @param orderId 订单 ID
 * @param placeId 席位或站区 ID
 * @param idx 票据序号
 * @returns 电子票核销码
 */
function makeTicketCode(orderId: string, placeId: string, idx: number): string {
  let h = 2166136261;
  const s = `${orderId}:${placeId}:${idx}`;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const hex = (h >>> 0).toString(16).toUpperCase().padStart(8, "0");
  return `SIM-${hex.slice(0, 4)}-${hex.slice(4, 8)}`;
}

const qrCells = computed(() => {
  const code = activeTicket.value?.code || orderIdParam.value;
  let seed = 0;
  for (let i = 0; i < code.length; i++) seed = (seed * 31 + code.charCodeAt(i)) >>> 0;
  const cells: Array<{ x: number; y: number }> = [];
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      const corner = (r < 3 && c < 3) || (r < 3 && c > 5) || (r > 5 && c < 3);
      if (corner) {
        const edge = r === 0 || r === 2 || r === 6 || r === 8 || c === 0 || c === 2 || c === 6 || c === 8;
        const center = (r === 1 && c === 1) || (r === 1 && c === 7) || (r === 7 && c === 1);
        if (edge || center) cells.push({ x: c * 10, y: r * 10 });
      } else if (((seed >> ((r * 9 + c) % 24)) ^ (r * 7 + c * 13)) & 1) {
        cells.push({ x: c * 10, y: r * 10 });
      }
    }
  }
  return cells;
});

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
          <span class="v tnum" style="display: flex; align-items: center; gap: 6px; justify-content: flex-end">
            <span>{{ ticketName(item.ticketId) }} ×{{ item.qty }} · {{ formatCents(item.lineCents) }}</span>
            <button
              type="button"
              style="border: 1px solid #c7d2fe; background: #eef2ff; color: #4f46e5; font-size: 11px; font-weight: 600; padding: 2px 7px; border-radius: 999px; cursor: pointer; flex-shrink: 0"
              @click="activeTicket = { ...item, code: makeTicketCode(orderIdParam, item.placeId, idx) }"
            >
              入场码
            </button>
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

    <van-popup
      :show="!!activeTicket"
      round
      position="center"
      :style="{ width: '300px', padding: '18px 16px' }"
      @update:show="(v) => { if (!v) activeTicket = null; }"
    >
      <div v-if="activeTicket" style="text-align: center">
        <div style="font-size: 15px; font-weight: 700; color: #111827">模拟电子票核验码</div>
        <div style="font-size: 12px; color: #6b7280; margin-top: 4px">
          {{ itemTitle(activeTicket.placeId) }} · {{ ticketName(activeTicket.ticketId) }} ×{{ activeTicket.qty }}
        </div>
        <svg
          width="144"
          height="144"
          viewBox="0 0 90 90"
          style="margin: 14px auto; display: block; padding: 8px; background: #ffffff; border: 1px solid #e5e7eb; border-radius: 10px"
          role="img"
          aria-label="模拟电子票二维码"
        >
          <rect
            v-for="cell in qrCells"
            :key="`${cell.x}-${cell.y}`"
            :x="cell.x"
            :y="cell.y"
            width="9"
            height="9"
            rx="1.5"
            fill="#111827"
          />
        </svg>
        <div class="tnum" style="font-size: 13px; font-weight: 700; letter-spacing: 0.08em; color: #4f46e5">
          {{ activeTicket.code }}
        </div>
        <div style="font-size: 11px; color: #9ca3af; margin: 6px 0 12px">
          仅供演示，非真实入场凭证
        </div>
        <van-button block round size="small" type="primary" @click="activeTicket = null">
          关闭
        </van-button>
      </div>
    </van-popup>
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
