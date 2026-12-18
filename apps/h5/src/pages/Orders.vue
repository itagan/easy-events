<script setup lang="ts">
import { useRouter } from "vue-router";
import { Button as VanButton, Empty as VanEmpty, Tag as VanTag } from "vant";
import { useBuyerStore } from "../session/useBuyer";
import { formatCents } from "../domain/pricing";

const router = useRouter();
const store = useBuyerStore();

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
        <button
          v-for="ord in store.orderHistory"
          :key="ord.orderId"
          type="button"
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
            <span class="ord-price tnum">{{ formatCents(ord.totalCents) }}</span>
          </div>
        </button>
      </div>
    </div>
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

.ord-price {
  font-size: 16px;
  font-weight: 700;
  color: #ff3b5c;
}
</style>
