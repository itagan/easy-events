<script setup lang="ts">
import { computed, onMounted } from "vue";
import { useRoute, useRouter } from "vue-router";
import { Button as VanButton } from "vant";
import { useBuyerStore } from "../session/useBuyer";
import { formatCents } from "../domain/pricing";

const route = useRoute();
const router = useRouter();
const store = useBuyerStore();

const showIdParam = computed(() => String(route.params.showId || "demo-a"));
const orderIdParam = computed(() => String(route.params.orderId || ""));

function itemTitle(placeId: string): string {
  const p = store.places?.byId.get(placeId);
  if (!p) return placeId;
  return p.kind === "standing" ? p.sectionName : `${p.sectionName} ${p.rowLabel}排${p.seatLabel}座`;
}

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
          v-for="item in store.lastOrder.items"
          :key="`${item.placeId}:${item.ticketId}`"
          class="row"
        >
          <span class="k">{{ itemTitle(item.placeId) }}</span>
          <span class="v tnum">{{ ticketName(item.ticketId) }} ×{{ item.qty }} · {{ formatCents(item.lineCents) }}</span>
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
          查看订单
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
  </div>
</template>

<style scoped>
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
