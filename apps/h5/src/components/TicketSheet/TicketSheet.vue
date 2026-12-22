<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import {
  Button as VanButton,
  Popup as VanPopup,
  Stepper as VanStepper,
} from "vant";
import type { PlaceRecord } from "../../domain/places";
import { formatCents, type ResolvedTicketOption } from "../../domain/pricing";

const props = defineProps<{
  open: boolean;
  place: PlaceRecord | null;
  options: readonly ResolvedTicketOption[];
  initialQty: number;
  initialTicketId?: string;
  maxLimit: number;
}>();

const emit = defineEmits<{
  "update:open": [val: boolean];
  confirm: [placeId: string, ticketId: string, qty: number];
}>();

const qty = ref(1);
const pickedTicketId = ref("");
const canCloseByOverlay = ref(false);
let overlayTimer: number | undefined;

watch(
  () => [props.open, props.place?.placeId, props.initialTicketId] as const,
  ([isOpen]) => {
    if (overlayTimer !== undefined) {
      window.clearTimeout(overlayTimer);
      overlayTimer = undefined;
    }
    if (!isOpen) {
      canCloseByOverlay.value = false;
      return;
    }
    canCloseByOverlay.value = false;
    overlayTimer = window.setTimeout(() => {
      canCloseByOverlay.value = true;
      overlayTimer = undefined;
    }, 250);
    qty.value = Math.max(1, props.initialQty);
    pickedTicketId.value =
      props.initialTicketId || props.options[0]?.id || "";
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  if (overlayTimer !== undefined) {
    window.clearTimeout(overlayTimer);
    overlayTimer = undefined;
  }
});

const isStanding = computed(() => props.place?.kind === "standing");
const selectedOption = computed(
  () =>
    props.options.find((o) => o.id === pickedTicketId.value) ??
    props.options[0],
);

/**
 * 为当前固定座位选定票种并立即派发确认事件。
 *
 * @param ticketId 选中的票种 ID
 */
function selectSeatTicket(ticketId: string) {
  if (!props.place) return;
  emit("confirm", props.place.placeId, ticketId, 1);
  emit("update:open", false);
}

/**
 * 确认站立区所选票种及购买数量并派发事件。
 */
function confirmStanding() {
  if (!props.place || !selectedOption.value) return;
  emit("confirm", props.place.placeId, selectedOption.value.id, qty.value);
  emit("update:open", false);
}
</script>

<template>
  <van-popup
    :show="open"
    position="bottom"
    round
    safe-area-inset-bottom
    :close-on-click-overlay="canCloseByOverlay"
    :style="{ maxHeight: '68dvh' }"
    @update:show="(v) => emit('update:open', v)"
  >
    <div v-if="place" class="ticket-sheet">
      <div class="sheet-head">
        <div class="sheet-title">
          {{
            isStanding
              ? `${place.floorName}·${place.sectionName} · 选择数量`
              : `选择票种 · ${place.floorName}·${place.sectionName} ${place.rowLabel}排${place.seatLabel}座`
          }}
        </div>
        <button
          type="button"
          class="sheet-close"
          @click="emit('update:open', false)"
        >
          ✕
        </button>
      </div>

      <div class="sheet-body">
        <div class="ticket-list">
          <template v-if="isStanding">
            <button
              v-for="opt in options"
              :key="opt.id"
              type="button"
              class="ticket-card"
              :class="{ 'is-active': opt.id === pickedTicketId }"
              @click="pickedTicketId = opt.id"
            >
              <div>
                <div class="t-name">{{ opt.name }}</div>
                <div class="t-desc">{{ opt.description || "自由站席入场" }}</div>
              </div>
              <div class="t-price tnum">
                {{ opt.unitCents === 0 ? "免费 ¥0" : formatCents(opt.unitCents) }}
              </div>
            </button>
          </template>
          <template v-else>
            <button
              v-for="opt in options"
              :key="opt.id"
              type="button"
              class="ticket-card"
              :class="{ 'is-active': opt.id === initialTicketId }"
              :data-testid="`ticket-opt-${opt.id}`"
              @click="selectSeatTicket(opt.id)"
            >
              <div>
                <div class="t-name">{{ opt.name }}</div>
                <div class="t-desc">{{ opt.description || "标准观众票" }}</div>
              </div>
              <div class="t-price tnum">
                {{ opt.unitCents === 0 ? "免费 ¥0" : formatCents(opt.unitCents) }}
              </div>
            </button>
          </template>
        </div>

        <div v-if="isStanding" class="standing-footer">
          <div class="standing-qty-row">
            <span>购买数量（限购 {{ maxLimit }} 张）</span>
            <van-stepper v-model="qty" :min="1" :max="maxLimit" integer />
          </div>

          <van-button
            type="primary"
            round
            block
            data-testid="btn-confirm-standing"
            @click="confirmStanding"
          >
            确认添加
          </van-button>
        </div>
      </div>
    </div>
  </van-popup>
</template>

<style scoped>
.ticket-sheet {
  display: flex;
  flex-direction: column;
  max-height: 68dvh;
  padding-bottom: 8px;
}

.sheet-head {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 16px 10px;
  border-bottom: 1px solid #f1f5f9;
}

.sheet-title {
  font-size: 15px;
  font-weight: 700;
}

.sheet-close {
  width: 32px;
  height: 32px;
  border-radius: 50%;
  border: none;
  background: #f0f2f5;
  cursor: pointer;
}

.sheet-body {
  flex: 1;
  min-height: 0;
  padding: 12px 16px 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  overflow: hidden;
}

.ticket-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 8px;
  -webkit-overflow-scrolling: touch;
}

.standing-footer {
  flex-shrink: 0;
  padding-top: 8px;
  border-top: 1px solid #f1f5f9;
  display: flex;
  flex-direction: column;
  gap: 10px;
  background: #ffffff;
}

.ticket-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px;
  border-radius: 12px;
  border: 1.5px solid #e5e7eb;
  background: #ffffff;
  text-align: left;
  cursor: pointer;
}

.ticket-card.is-active {
  border-color: #ff3b5c;
  background: #fff0f3;
}

.t-name {
  font-weight: 600;
  font-size: 14px;
}

.t-desc {
  font-size: 12px;
  color: #6b7280;
  margin-top: 2px;
}

.t-price {
  font-size: 16px;
  font-weight: 700;
  color: #ff3b5c;
}

.standing-qty-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 0;
  font-size: 13px;
}
</style>
