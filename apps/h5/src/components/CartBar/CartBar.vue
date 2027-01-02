<script setup lang="ts">
import { ref } from "vue";
import { Button as VanButton, Popup as VanPopup, Empty as VanEmpty } from "vant";
import type { CartItem } from "../../domain/cart";
import type { PlaceIndex } from "../../domain/places";
import { formatCents, resolveUnitCents, type ShowConfig } from "../../domain/pricing";
import type { SeatSkinId } from "../../map/seatSkins";
import SeatSkinIcon from "../SeatSkinIcon/SeatSkinIcon.vue";

const props = defineProps<{
  cart: readonly CartItem[];
  places: PlaceIndex;
  show: ShowConfig;
  totalQty: number;
  subtotalCents: number;
  hasConflicts: boolean;
  orphanWarning?: string | null;
  /** 是否在存在孤座提示时阻断确认选座（warn 模式为 false，block 模式为 true） */
  orphanBlocking?: boolean;
  submitting: boolean;
  cinema?: boolean;
  /** 当前生效的座位皮肤 ID（用于同步已选座位芯片图标） */
  seatSkin?: SeatSkinId;
  /** 价位区 ID -> 颜色映射表 */
  bandColors?: Readonly<Record<string, string>>;
}>();

/**
 * 查询购物车条目对应座位所属价位区的颜色。
 */
function itemColor(item: CartItem): string {
  const p = props.places.byId.get(item.placeId);
  if (!p?.styleId) return "#94a3b8";
  return props.bandColors?.[p.styleId] ?? "#94a3b8";
}

const emit = defineEmits<{
  locate: [placeId: string];
  remove: [placeId: string, ticketId: string];
  clearAll: [];
  switchTicket: [placeId: string, currentTicketId: string];
  checkout: [];
}>();

const drawerOpen = ref(false);

/**
 * 生成购物车项对应的座位或站区展示标题。
 *
 * @param item 购物车条目
 * @returns 展示标题
 */
function placeTitle(item: CartItem): string {
  const p = props.places.byId.get(item.placeId);
  if (!p) return item.placeId;
  const prefix = props.places.floors.length > 1 ? `${p.floorName}·` : "";
  if (p.kind === "standing") return `${prefix}${p.sectionName}（站区 ×${item.qty}）`;
  return `${prefix}${p.sectionName} ${p.rowLabel}排${p.seatLabel}座`;
}

/**
 * 根据票种 ID 查询票种显示名称。
 *
 * @param ticketId 票种唯一标识
 * @returns 票种名称
 */
function ticketName(ticketId: string): string {
  return props.show.tickets.find((t) => t.id === ticketId)?.name ?? ticketId;
}

/**
 * 计算并格式化购物车单行的应付金额文本。
 *
 * @param item 购物车条目
 * @returns 格式化金额字符串
 */
function linePrice(item: CartItem): string {
  const p = props.places.byId.get(item.placeId);
  if (!p) return "¥0";
  const unit = resolveUnitCents(props.show, p.styleId, item.ticketId) ?? 0;
  return formatCents(unit * item.qty);
}

/**
 * 判断该购物车座位是否支持切换其他票种。
 *
 * @param item 购物车条目
 * @returns 若存在多个可选票种则返回 true
 */
function canSwitchTicket(item: CartItem): boolean {
  const p = props.places.byId.get(item.placeId);
  if (!p) return false;
  const links = props.show.linksCents[p.styleId];
  return links ? Object.keys(links).length > 1 : false;
}
</script>

<template>
  <div class="cart-bar safe-bottom">
    <div
      v-if="orphanWarning || cart.length > 0"
      class="cart-floating-tray"
    >
      <div
        v-if="orphanWarning"
        class="orphan-warning-bar"
        :class="{ 'is-soft': orphanBlocking === false }"
        role="alert"
        data-testid="orphan-warning-bar"
      >
        {{ orphanWarning }}
      </div>
      <div v-if="cart.length > 0" class="quick-chips" data-testid="quick-seat-chips">
        <div
          v-for="item in cart"
          :key="`chip-${item.placeId}:${item.ticketId}`"
          class="seat-chip"
          :class="{ 'is-conflict': !!item.conflictReason }"
        >
          <button
            type="button"
            class="chip-label"
            @click="item.kind === 'seat' && emit('locate', item.placeId)"
          >
            <SeatSkinIcon
              v-if="item.kind === 'seat' && !item.conflictReason"
              :skin="seatSkin"
              :color="itemColor(item)"
              :size="12"
            />
            <span v-if="item.conflictReason" class="chip-conflict-tag">冲突</span>
            <span>{{ placeTitle(item) }}</span>
            <span class="chip-price tnum">{{ linePrice(item) }}</span>
          </button>
          <button
            type="button"
            class="chip-del"
            aria-label="移除"
            @click.stop="emit('remove', item.placeId, item.ticketId)"
          >
            ×
          </button>
        </div>
      </div>
    </div>

    <div class="cart-bar-inner" :class="{ 'is-cinema': cinema }">
      <button
        v-if="!cinema"
        type="button"
        class="cart-summary-trigger"
        data-testid="cart-drawer-trigger"
        @click="drawerOpen = true"
      >
        <div class="cart-count">
          {{ totalQty > 0 ? `已选 ${totalQty} 张 · 查看明细 ⌃` : "未选座位 · 请在图区点选" }}
        </div>
        <div class="cart-total tnum">{{ formatCents(subtotalCents) }}</div>
      </button>

      <van-button
        type="primary"
        round
        class="checkout-btn"
        :class="{ 'is-cinema-cta': cinema }"
        :disabled="totalQty === 0 || hasConflicts || (!!orphanWarning && orphanBlocking !== false)"
        :loading="submitting"
        data-testid="btn-checkout"
        @click="emit('checkout')"
      >
        {{
          cinema
            ? totalQty > 0
              ? `${formatCents(subtotalCents)} 确认选座`
              : "请先选座"
            : "确认选座"
        }}
      </van-button>
    </div>

    <van-popup
      v-model:show="drawerOpen"
      position="bottom"
      round
      closeable
      teleport="body"
      safe-area-inset-bottom
      :style="{ maxHeight: '72vh', display: 'flex', flexDirection: 'column' }"
    >
      <div class="drawer-header">
        <span class="drawer-title">已选明细 ({{ totalQty }} 张)</span>
        <div class="drawer-head-actions">
          <van-button
            v-if="cart.length > 0"
            size="mini"
            round
            plain
            data-testid="btn-clear-cart"
            @click="emit('clearAll'); drawerOpen = false"
          >
            清空已选
          </van-button>
        </div>
      </div>
      <div class="drawer-body">
        <van-empty v-if="cart.length === 0" description="暂未选择任何座位" />
        <div
          v-for="item in cart"
          :key="`${item.placeId}:${item.ticketId}`"
          class="drawer-item"
          :class="{ 'is-conflict': !!item.conflictReason }"
        >
          <div class="drawer-item-info">
            <div class="drawer-item-title">{{ placeTitle(item) }}</div>
            <div class="drawer-item-sub">
              <span class="tnum">{{ linePrice(item) }}</span>
              <button
                v-if="canSwitchTicket(item)"
                type="button"
                class="ticket-chip"
                @click="emit('switchTicket', item.placeId, item.ticketId)"
              >
                {{ ticketName(item.ticketId) }} ▾
              </button>
              <span v-else>{{ ticketName(item.ticketId) }}</span>
              <span v-if="item.conflictReason" class="conflict-text">
                {{ item.conflictReason }}
              </span>
            </div>
          </div>
          <div class="drawer-item-actions">
            <van-button
              v-if="item.kind === 'seat'"
              size="mini"
              round
              plain
              @click="
                drawerOpen = false;
                emit('locate', item.placeId);
              "
            >
              定位
            </van-button>
            <van-button
              size="mini"
              round
              plain
              type="danger"
              @click="emit('remove', item.placeId, item.ticketId)"
            >
              移除
            </van-button>
          </div>
        </div>
      </div>
    </van-popup>
  </div>
</template>

<style scoped lang="less">
.cart-bar {
  position: relative;
  flex-shrink: 0;
  background: #ffffff;
  border-top: 1px solid #e5e7eb;
  box-shadow: 0 -4px 16px rgba(17, 24, 39, 0.06);
  z-index: 15;
}

.cart-floating-tray {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 100%;
  background: rgba(255, 255, 255, 0.96);
  backdrop-filter: blur(8px);
  border-top: 1px solid #e5e7eb;
  box-shadow: 0 -4px 12px rgba(17, 24, 39, 0.06);
  z-index: 16;
}

.orphan-warning-bar {
  padding: 6px 12px;
  background: #fffbeb;
  border-bottom: 1px solid #fde68a;
  color: #b45309;
  font-size: 12px;
  font-weight: 600;
}

.orphan-warning-bar.is-soft {
  background: #f0f9ff;
  border-bottom-color: #bae6fd;
  color: #0369a1;
}

.quick-chips {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 12px;
  overflow-x: auto;
  scrollbar-width: none;
}

.quick-chips::-webkit-scrollbar {
  display: none;
}

.seat-chip {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  border-radius: 8px;
  background: #fff1f2;
  border: 1px solid #fecdd3;
  overflow: hidden;
}

.seat-chip.is-conflict {
  background: #fef2f2;
  border-color: #fca5a5;
}

.chip-label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 6px 4px 8px;
  border: none;
  background: transparent;
  font-size: 11px;
  font-weight: 600;
  color: #111827;
  cursor: pointer;
}

.chip-conflict-tag {
  font-size: 10px;
  font-weight: 700;
  color: #ffffff;
  background: #dc2626;
  padding: 0 4px;
  border-radius: 3px;
  line-height: 14px;
}

.chip-price {
  color: #e11d48;
}

.chip-del {
  padding: 4px 7px 4px 4px;
  border: none;
  background: transparent;
  font-size: 13px;
  color: #9ca3af;
  cursor: pointer;
}

.drawer-head-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.cart-bar-inner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 14px;
}

.cart-summary-trigger {
  flex: 1;
  min-width: 0;
  min-height: 44px;
  text-align: left;
  background: none;
  border: none;
  padding: 0;
  cursor: pointer;
}

.cart-count {
  font-size: 12px;
  color: #4b5563;
}

.cart-total {
  font-size: 18px;
  font-weight: 700;
  color: #111827;
}

.checkout-btn {
  min-width: 112px;
  height: 44px;
  font-weight: 600;
  font-size: 15px;
}

.cart-bar-inner.is-cinema .checkout-btn.is-cinema-cta {
  width: 100%;
  height: 44px;
  font-size: 15px;
  font-weight: 600;
  border: none;
  background: linear-gradient(90deg, #ff6473 0%, #ff3850 100%);
  box-shadow: 0 4px 12px rgba(255, 56, 80, 0.28);
}
.cart-bar-inner.is-cinema .checkout-btn.is-cinema-cta:disabled {
  background: #e2e8f0;
  color: #94a3b8;
  box-shadow: none;
  opacity: 1;
}
.drawer-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 44px 10px 16px;
  border-bottom: 1px solid #f1f5f9;
}

.drawer-title {
  font-weight: 700;
  font-size: 15px;
}

.drawer-body {
  flex: 1;
  min-height: 0;
  padding: 12px 16px 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  overflow-y: auto;
}

.drawer-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 12px;
  background: #f5f6f8;
  border: 1px solid #e5e7eb;
}

.drawer-item.is-conflict {
  background: #fef2f2;
  border-color: #fca5a5;
}

.drawer-item-title {
  font-weight: 600;
  font-size: 13px;
}

.drawer-item-sub {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 4px;
  font-size: 12px;
  color: #4b5563;
}

.ticket-chip {
  border: none;
  padding: 2px 7px;
  border-radius: 4px;
  background: #eef2ff;
  color: #4f46e5;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}

.conflict-text {
  color: #dc2626;
  font-weight: 600;
}

.drawer-item-actions {
  display: flex;
  gap: 6px;
  flex-shrink: 0;
}

.mini-action {
  min-height: 32px;
  padding: 0 10px;
  border-radius: 8px;
  border: 1px solid #e5e7eb;
  background: #ffffff;
  font-size: 12px;
  cursor: pointer;
}
</style>
