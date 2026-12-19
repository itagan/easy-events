<script setup lang="ts">
import { computed, ref } from "vue";
import { useRouter } from "vue-router";
import {
  Button as VanButton,
  Empty as VanEmpty,
  Popup as VanPopup,
  Tag as VanTag,
} from "vant";
import { useBuyerStore } from "../session/useBuyer";
import { formatCents } from "../domain/pricing";

const router = useRouter();
const store = useBuyerStore();

const activeOrder = ref<(typeof store.orderHistory)[number] | null>(null);

function makeOrderCode(orderId: string): string {
  let h = 2166136261;
  for (let i = 0; i < orderId.length; i++) {
    h ^= orderId.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const hex = (h >>> 0).toString(16).toUpperCase().padStart(8, "0");
  return `SIM-${hex.slice(0, 4)}-${hex.slice(4, 8)}`;
}

const qrCells = computed(() => {
  const code = activeOrder.value ? makeOrderCode(activeOrder.value.orderId) : "";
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

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString("zh-CN", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}
</script>

<template>
  <div class="h5-page">
    <header class="orders-nav">
      <button type="button" class="nav-back" aria-label="返回" @click="router.back()">
        ←
      </button>
      <div class="nav-title">我的订单 / 票夹</div>
      <div style="width: 36px" />
    </header>

    <div class="h5-scroll">
      <div v-if="!store.orderHistory.length" class="empty-wrap">
        <van-empty description="暂无模拟订单，去挑选演出座位吧">
          <van-button
            type="primary"
            round
            size="small"
            @click="router.push('/shows/demo-a')"
          >
            浏览演出
          </van-button>
        </van-empty>
      </div>

      <div v-else class="order-list" data-testid="orders-list">
        <div
          v-for="ord in store.orderHistory"
          :key="ord.orderId"
          class="order-card"
          @click="router.push(`/shows/${ord.showId}/orders/${ord.orderId}`)"
        >
          <div class="ord-head">
            <span class="ord-id tnum">{{ ord.orderId }}</span>
            <van-tag type="success" plain>模拟已出票</van-tag>
          </div>
          <div class="ord-title">{{ ord.showTitle }}</div>
          <div class="ord-meta">
            {{ ord.showName }} · {{ ord.items.reduce((s, i) => s + i.qty, 0) }} 张
          </div>
          <div class="ord-foot">
            <span class="ord-time tnum">{{ formatTime(ord.createdAt) }}</span>
            <div style="display: flex; align-items: center; gap: 8px">
              <button
                type="button"
                class="qr-btn"
                data-testid="btn-order-qr"
                @click.stop="activeOrder = ord"
              >
                出示电子票
              </button>
              <span class="ord-price tnum">{{ formatCents(ord.totalCents) }}</span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <van-popup
      :show="!!activeOrder"
      round
      position="center"
      :style="{ width: '300px', padding: '18px 16px' }"
      @update:show="(v) => { if (!v) activeOrder = null; }"
    >
      <div v-if="activeOrder" style="text-align: center">
        <div style="font-size: 15px; font-weight: 700; color: #111827">
          {{ activeOrder.showTitle }}
        </div>
        <div style="font-size: 12px; color: #6b7280; margin-top: 4px">
          {{ activeOrder.showName }} · {{ activeOrder.items.reduce((s, i) => s + i.qty, 0) }} 张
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
          {{ makeOrderCode(activeOrder.orderId) }}
        </div>
        <div style="font-size: 11px; color: #9ca3af; margin: 6px 0 12px">
          仅供演示，非真实入场凭证
        </div>
        <van-button block round size="small" type="primary" @click="activeOrder = null">
          关闭
        </van-button>
      </div>
    </van-popup>
  </div>
</template>

<style scoped>
.orders-nav {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 50px;
  padding: 6px 10px;
  background: #ffffff;
  border-bottom: 1px solid #e5e7eb;
}

.nav-back {
  width: 36px;
  height: 36px;
  border: none;
  background: transparent;
  font-size: 18px;
  cursor: pointer;
}

.nav-title {
  font-size: 15px;
  font-weight: 700;
}

.empty-wrap {
  padding-top: 48px;
}

.order-list {
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.order-card {
  width: 100%;
  background: #ffffff;
  border: 1px solid #e5e7eb;
  border-radius: 12px;
  padding: 12px 14px;
  text-align: left;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ord-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  color: #6b7280;
}

.ord-title {
  font-size: 14px;
  font-weight: 700;
  color: #111827;
}

.ord-meta {
  font-size: 12px;
  color: #4b5563;
}

.ord-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-top: 6px;
  border-top: 1px solid #f1f5f9;
}

.ord-time {
  font-size: 11px;
  color: #9ca3af;
}

.qr-btn {
  border: 1px solid #c7d2fe;
  background: #eef2ff;
  color: #4f46e5;
  font-size: 11px;
  font-weight: 600;
  padding: 3px 9px;
  border-radius: 999px;
  cursor: pointer;
}

.ord-price {
  font-size: 16px;
  font-weight: 700;
  color: #ff3b5c;
}
</style>
