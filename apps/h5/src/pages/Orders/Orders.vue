<script setup lang="ts">
import { computed, ref } from "vue";
import { useRouter } from "vue-router";
import { formatShortTime } from "../../utils/format";
import {
  Button as VanButton,
  Empty as VanEmpty,
  NavBar as VanNavBar,
  Tag as VanTag,
} from "vant";
import MockQrDialog from "../../components/MockQrDialog/MockQrDialog.vue";
import SeatMoveSheet from "../../components/SeatMoveSheet/SeatMoveSheet.vue";
import { useBuyerStore } from "../../session/useBuyer";
import { formatCents } from "../../domain/pricing";
import { makeMockTicketCode } from "../../utils/qr";

const router = useRouter();
const store = useBuyerStore();

/** 当前正在展示电子票二维码的订单 */
const activeOrder = ref<(typeof store.orderHistory)[number] | null>(null);
/** 当前正在执行自助换座的订单 */
const movingOrder = ref<(typeof store.orderHistory)[number] | null>(null);

/** 当前订单对应的展示用二维码短码 */
const activeOrderCode = computed(() =>
  activeOrder.value ? makeMockTicketCode(activeOrder.value.orderId) : "",
);

/** 当前订单对应的弹窗副标题 */
const activeOrderSubtitle = computed(() => {
  if (!activeOrder.value) return "";
  const qty = activeOrder.value.items.reduce((s, i) => s + i.qty, 0);
  return `${activeOrder.value.showName} · ${qty} 张`;
});

/**
 * 格式化订单时间显示文本。
 */
const formatTime = formatShortTime;
</script>

<template>
  <div class="h5-page">
    <van-nav-bar
      title="我的订单 / 票夹"
      left-arrow
      class="orders-nav-bar"
      @click-left="router.back()"
    />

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
            <span v-if="ord.attendees?.length">
              · 实名 {{ ord.attendees.map((a) => a.name).join("、") }}
            </span>
          </div>
          <div class="ord-foot">
            <span class="ord-time tnum">{{ formatTime(ord.createdAt) }}</span>
            <div style="display: flex; align-items: center; gap: 6px">
              <van-button
                size="mini"
                round
                plain
                data-testid="btn-order-move-seat"
                @click.stop="movingOrder = ord"
              >
                自助换座
              </van-button>
              <van-button
                size="mini"
                round
                plain
                type="primary"
                data-testid="btn-order-qr"
                @click.stop="activeOrder = ord"
              >
                出示电子票
              </van-button>
              <span class="ord-price tnum">{{ formatCents(ord.totalCents) }}</span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <MockQrDialog
      :show="!!activeOrder"
      :title="activeOrder?.showTitle ?? ''"
      :subtitle="activeOrderSubtitle"
      :code="activeOrderCode"
      @update:show="(v) => { if (!v) activeOrder = null; }"
    />
    <SeatMoveSheet
      :show="!!movingOrder"
      :order="movingOrder"
      @update:show="(v) => { if (!v) movingOrder = null; }"
    />
  </div>
</template>

<style scoped lang="less">
.orders-nav-bar {
  flex-shrink: 0;
  border-bottom: 1px solid #e5e7eb;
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
