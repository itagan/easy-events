<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  Button as VanButton,
  Checkbox as VanCheckbox,
  Field as VanField,
  NavBar as VanNavBar,
  NoticeBar as VanNoticeBar,
  closeToast,
  showConfirmDialog,
  showToast,
} from "vant";
import { useBuyerStore } from "../../session/useBuyer";
import { formatCents } from "../../domain/pricing";
import { useAttendees } from "./useAttendees";

const route = useRoute();
const router = useRouter();
const store = useBuyerStore();

/** 当前路由对应的场次 ID */
const showIdParam = computed(() => String(route.params.showId || "demo-a"));
/** 当前路由对应的锁座单号 */
const lockIdParam = computed(() => String(route.params.lockId || ""));

/** 锁座剩余秒数 */
const remainingSec = ref(900);
/** 锁座是否已过期 */
const expired = ref(false);
/** 订单是否正在提交 */
const submitting = ref(false);
/** 是否已勾选购票须知与退改规则 */
const agreedTerms = ref(true);

/** 当前订单需匹配的观演人数量（按总票数计算，至少 1 人） */
const requiredAttendeeCount = computed(
  () => (store.activeLock?.items ?? []).reduce((s, it) => s + it.qty, 0) || 1,
);

const {
  mockAttendees,
  selectedAttendees,
  addingAttendee,
  newAttName,
  newAttIdLast4,
  addMockAttendee,
  toggleAttendee,
} = useAttendees(requiredAttendeeCount);

/** 当前场次是否强制启用一票一证实名制 */
const isRealNameRequired = computed(() => !!store.show?.requireRealName);

/** 当前已勾选的实名观演人详情列表 */
const chosenAttendeeRecords = computed(() =>
  selectedAttendees.value
    .map((id) => mockAttendees.value.find((a) => a.id === id))
    .filter((a): a is (typeof mockAttendees.value)[number] => !!a)
    .slice(0, requiredAttendeeCount.value)
    .map((a) => ({ name: a.name, idNo: a.idNo })),
);

/** 实名制前置校验阻塞文案（未开启实名制时为空） */
const realNameBlockReason = computed(() => {
  if (!isRealNameRequired.value) return "";
  if (chosenAttendeeRecords.value.length < requiredAttendeeCount.value) {
    return `本场实行一票一证实名制，还需选择 ${
      requiredAttendeeCount.value - chosenAttendeeRecords.value.length
    } 位观演人`;
  }
  const seen = new Set<string>();
  for (const att of chosenAttendeeRecords.value) {
    const key = att.idNo.trim().toUpperCase();
    if (seen.has(key)) {
      return `实名制场次每证限购 1 张（重复证件：${att.idNo}）`;
    }
    seen.add(key);
  }
  return "";
});

/**
 * 模拟当前锁座倒计时到期（用于 mock 演练）。
 */
function handleSimExpire() {
  if (!store.simulateExpireActiveLock()) return;
  expired.value = true;
  remainingSec.value = 0;
  if (timer) clearInterval(timer);
  showToast("锁座已超时，座位已释放");
}

let timer: number | undefined;
let baseRemainingMs = 900_000;
let baseMonoMs = performance.now();

/**
 * 基于单调时钟刷新锁座剩余倒计时秒数。
 */
function updateClock() {
  const elapsed = performance.now() - baseMonoMs;
  const leftMs = Math.max(0, baseRemainingMs - elapsed);
  remainingSec.value = Math.ceil(leftMs / 1000);
  if (leftMs <= 0) {
    expired.value = true;
    if (timer) clearInterval(timer);
  }
}

/**
 * 恢复并校验当前有效的锁座订单信息。
 */
async function hydrateLock() {
  if (!store.show) {
    await store.loadShow(showIdParam.value);
  }
  try {
    const lock = await store.syncLock(lockIdParam.value);
    const serverMs = Date.parse(lock.serverTime);
    const expMs = Date.parse(lock.expiresAt);
    baseRemainingMs = Math.max(0, expMs - serverMs);
    baseMonoMs = performance.now();
    expired.value = baseRemainingMs <= 0;
    updateClock();
  } catch (err) {
    expired.value = true;
    remainingSec.value = 0;
    showToast(err instanceof Error ? err.message : "锁座已失效");
  }
}

onMounted(() => {
  void hydrateLock();
  timer = window.setInterval(updateClock, 500);
});

onBeforeUnmount(() => {
  if (timer) clearInterval(timer);
  closeToast();
});

const countdownText = computed(() => {
  const m = String(Math.floor(remainingSec.value / 60)).padStart(2, "0");
  const s = String(remainingSec.value % 60).padStart(2, "0");
  return `${m}:${s}`;
});

const ticketSubtotalCents = computed(
  () => store.activeLock?.subtotalCents ?? store.subtotalCents,
);
const extraTotalCents = computed(
  () => store.lockExtraQty * (store.show?.extra?.priceCents ?? 0),
);
const totalCents = computed(() => ticketSubtotalCents.value + extraTotalCents.value);

/**
 * 获取订单项对应的座位或站区展示标题。
 *
 * @param placeId 席位或站区 ID
 * @returns 展示标题
 */
function itemLabel(placeId: string): string {
  const p = store.places?.byId.get(placeId);
  if (!p) return placeId;
  const floorPrefix = p.floorName ? `${p.floorName} · ` : "";
  if (p.kind === "standing") return `${floorPrefix}${p.sectionName}`;
  return `${floorPrefix}${p.sectionName} ${p.rowLabel}排${p.seatLabel}座`;
}

/**
 * 根据票种 ID 查询订单项中的票种名称。
 *
 * @param ticketId 票种 ID
 * @returns 票种名称
 */
function ticketLabel(ticketId: string): string {
  return store.show?.tickets.find((t) => t.id === ticketId)?.name ?? ticketId;
}

/**
 * 主动释放当前锁座并返回选座页。
 */
async function handleBackToSeats() {
  if (!expired.value && store.activeLock) {
    try {
      await showConfirmDialog({
        title: "返回选座？",
        message: "返回将释放当前锁定的座位，是否确认继续？",
        confirmButtonText: "释放并返回",
        cancelButtonText: "留在本页",
      });
    } catch {
      return;
    }
  }
  await store.cancelLock();
  void router.replace(`/shows/${showIdParam.value}/seats`);
}

/**
 * 校验并提交当前锁座订单完成模拟支付。
 */
async function handleSubmit() {
  if (submitting.value || expired.value) return;
  if (realNameBlockReason.value) {
    showToast(realNameBlockReason.value);
    return;
  }
  submitting.value = true;
  try {
    const order = await store.submitOrder(
      isRealNameRequired.value ? chosenAttendeeRecords.value : undefined,
    );
    await router.replace(`/shows/${showIdParam.value}/orders/${order.orderId}`);
  } catch (err) {
    showToast(err instanceof Error ? err.message : "提交失败，请重试");
    if (err instanceof Error && err.message.includes("过期")) {
      expired.value = true;
    }
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <div class="h5-page">
    <van-nav-bar
      left-arrow
      class="confirm-nav-bar"
      @click-left="handleBackToSeats"
    >
      <template #title>
        <div class="nav-mid">
          <div class="nav-t">确认订单</div>
          <div class="nav-s">锁座单号 {{ lockIdParam }}</div>
        </div>
      </template>
      <template #right>
        <van-button
          v-if="store.api.mode === 'mock' && !expired"
          size="mini"
          round
          plain
          type="warning"
          data-testid="btn-sim-expire"
          @click="handleSimExpire"
        >
          模拟超时
        </van-button>
      </template>
    </van-nav-bar>

    <div
      class="countdown-bar"
      :class="{ 'is-expired': expired, 'is-urgent': !expired && remainingSec <= 120 }"
      data-testid="lock-countdown"
    >
      <span>{{ expired ? "锁座已超时，座位已释放" : "座位已锁定，请在倒计时内提交" }}</span>
      <span class="tnum">{{ countdownText }}</span>
    </div>

    <div class="h5-scroll">
      <van-notice-bar
        class="sim-notice"
        wrapable
        :scrollable="false"
        color="#4338ca"
        background="#eef2ff"
        text="本地模拟核单演示：不连接真实支付通道，不产生真实扣款。"
      />

      <section v-if="store.show" class="card">
        <div class="card-title">{{ store.show.title }}</div>
        <div class="meta-line">{{ store.show.name }} · {{ store.show.venueName }}</div>
      </section>

      <section v-if="store.activeLock" class="card">
        <div class="card-title">已锁明细 ({{ store.activeLock.items.length }} 项)</div>
        <div
          v-for="item in store.activeLock.items"
          :key="`${item.placeId}:${item.ticketId}`"
          class="lock-row"
        >
          <div>
            <div class="lr-name">{{ itemLabel(item.placeId) }} ×{{ item.qty }}</div>
            <div class="lr-ticket">{{ ticketLabel(item.ticketId) }}</div>
          </div>
          <div class="tnum lr-price">{{ formatCents(item.lineCents) }}</div>
        </div>
      </section>

      <section class="card">
        <div class="card-title" style="display: flex; align-items: center; justify-content: space-between">
          <span>实名观演人（已选 {{ selectedAttendees.length }} / {{ requiredAttendeeCount }}）</span>
          <van-button
            size="mini"
            round
            plain
            type="primary"
            @click="addingAttendee = !addingAttendee"
          >
            {{ addingAttendee ? "取消" : "+ 添加观演人" }}
          </van-button>
        </div>
        <div
          v-if="addingAttendee"
          style="display: flex; gap: 6px; margin-bottom: 8px; align-items: center"
        >
          <van-field
            v-model="newAttName"
            placeholder="姓名（如 王小明）"
            class="att-field"
          />
          <van-field
            v-model="newAttIdLast4"
            placeholder="证件后4位"
            maxlength="4"
            class="att-field-last4"
          />
          <van-button
            size="small"
            type="primary"
            round
            style="flex-shrink: 0"
            @click="addMockAttendee"
          >
            添加
          </van-button>
        </div>
        <div class="att-list">
          <button
            v-for="att in mockAttendees"
            :key="att.id"
            type="button"
            class="att-chip"
            :class="{ 'is-active': selectedAttendees.includes(att.id) }"
            @click="toggleAttendee(att.id)"
          >
            <div class="lr-name">{{ att.name }}</div>
            <div class="lr-ticket tnum">{{ att.idNo }}</div>
          </button>
        </div>
        <div
          v-if="realNameBlockReason"
          style="margin-top: 8px; padding: 6px 8px; border-radius: 8px; background: #fef2f2; color: #dc2626; font-size: 12px; font-weight: 600"
          role="alert"
          data-testid="attendee-required-alert"
        >
          {{ realNameBlockReason }}（请勾选或点击右上角「+ 添加观演人」）
        </div>
        <div
          v-else-if="selectedAttendees.length < requiredAttendeeCount"
          style="margin-top: 8px; padding: 6px 8px; border-radius: 8px; background: #fffbeb; color: #b45309; font-size: 12px"
          data-testid="attendee-count-hint"
        >
          当前订单共 {{ requiredAttendeeCount }} 张票，已选 {{ selectedAttendees.length }} 位观演人（本场免实名限制，可直接提交）。
        </div>
        <div class="rule-note">
          {{
            isRealNameRequired
              ? "入场方式：本场实行一票一证强实名，须为每张门票选择不同实名观演人，凭本人有效身份证件及模拟电子票核验入场。"
              : "入场方式：凭模拟电子票二维码直接核验入场；如需备注多人信息可点击「+ 添加观演人」。"
          }}
        </div>
      </section>

      <section v-if="store.show?.extra" class="card">
        <div class="card-title">可选附加项</div>
        <div
          class="extra-row"
          style="cursor: pointer"
          @click="store.lockExtraQty = store.lockExtraQty > 0 ? 0 : 1"
        >
          <div>
            <div class="lr-name">{{ store.show.extra.name }}</div>
            <div class="lr-ticket tnum">{{ formatCents(store.show.extra.priceCents) }}</div>
          </div>
          <van-checkbox
            :model-value="store.lockExtraQty > 0"
            @click.stop
            @update:model-value="(v) => (store.lockExtraQty = v ? 1 : 0)"
          />
        </div>
      </section>
      <section class="card">
        <div class="card-title">费用明细</div>
        <div class="fee-row">
          <span>票品金额</span>
          <span class="tnum">{{ formatCents(ticketSubtotalCents) }}</span>
        </div>
        <div v-if="extraTotalCents > 0" class="fee-row">
          <span>周边附加项</span>
          <span class="tnum">{{ formatCents(extraTotalCents) }}</span>
        </div>
        <div class="fee-row is-total">
          <span>模拟应付总额</span>
          <span class="tnum" style="color: #ff3b5c">{{ formatCents(totalCents) }}</span>
        </div>
      </section>

      <div style="height: 96px" />
    </div>

    <footer class="confirm-bar safe-bottom">
      <div class="terms-row" style="padding: 6px 14px 2px; background: #fff">
        <van-checkbox v-model="agreedTerms" icon-size="16px">
          <span class="terms-txt">我已阅读并同意《购票须知》及退改签规则（模拟演示）</span>
        </van-checkbox>
      </div>
      <div class="bar-inner">
        <div>
          <div class="bar-label">模拟应付总额</div>
          <div class="bar-price tnum">{{ formatCents(totalCents) }}</div>
        </div>
        <van-button
          v-if="expired"
          type="primary"
          round
          @click="handleBackToSeats"
        >
          返回重新选座
        </van-button>
        <van-button
          v-else
          type="primary"
          round
          :disabled="!agreedTerms || !!realNameBlockReason"
          :loading="submitting"
          data-testid="btn-submit-order"
          @click="handleSubmit"
        >
          提交模拟订单
        </van-button>
      </div>
    </footer>
  </div>
</template>

<style scoped lang="less">
.confirm-nav-bar {
  flex-shrink: 0;
  border-bottom: 1px solid #e5e7eb;
}

.nav-mid {
  line-height: 1.25;
  text-align: center;
}

.nav-t {
  font-size: 15px;
  font-weight: 700;
}

.nav-s {
  font-size: 11px;
  color: #6b7280;
}

.countdown-bar {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 9px 14px;
  background: #fffbeb;
  color: #92400e;
  border-bottom: 1px solid #fde68a;
  font-size: 12px;
  font-weight: 600;
}

.countdown-bar.is-urgent {
  background: #fef2f2;
  color: #b91c1c;
  border-color: #fecaca;
}

.countdown-bar.is-expired {
  background: #fef2f2;
  color: #991b1b;
  border-color: #fecaca;
}

.fee-row {
  display: flex;
  justify-content: space-between;
  padding: 5px 0;
  font-size: 13px;
  color: #4b5563;
}

.fee-row.is-total {
  margin-top: 4px;
  padding-top: 8px;
  border-top: 1px solid #f1f5f9;
  font-weight: 700;
  color: #111827;
}

.terms-row {
  margin: 10px 14px 0;
}

.terms-txt {
  font-size: 12px;
  color: #4b5563;
}

.sim-notice {
  margin: 10px 12px 0;
  border-radius: 10px;
  font-size: 12px;
}

.att-field {
  flex: 1;
  min-width: 0;
  border: 1px solid #d1d5db;
  border-radius: 8px;
  padding: 4px 8px;
  font-size: 12px;
}

.att-field-last4 {
  width: 92px;
  flex-shrink: 0;
  border: 1px solid #d1d5db;
  border-radius: 8px;
  padding: 4px 8px;
  font-size: 12px;
}

.card {
  margin: 10px 12px 0;
  padding: 14px;
  background: #ffffff;
  border-radius: 12px;
}

.card-title {
  font-size: 14px;
  font-weight: 700;
  margin-bottom: 8px;
}

.meta-line {
  font-size: 13px;
  color: #4b5563;
}

.lock-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 0;
  border-bottom: 1px solid #f1f5f9;
}

.lock-row:last-child {
  border-bottom: none;
  padding-bottom: 0;
}

.lr-name {
  font-size: 13px;
  font-weight: 600;
}

.lr-ticket {
  font-size: 12px;
  color: #6b7280;
}

.lr-price {
  font-weight: 700;
}

.extra-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.confirm-bar {
  flex-shrink: 0;
  background: #ffffff;
  border-top: 1px solid #e5e7eb;
}

.bar-inner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 14px;
}

.bar-label {
  font-size: 12px;
  color: #6b7280;
}

.bar-price {
  font-size: 18px;
  font-weight: 700;
}



.att-list {
  display: flex;
  gap: 8px;
}

.att-chip {
  flex: 1;
  padding: 9px 10px;
  border-radius: 10px;
  border: 1.5px solid #e5e7eb;
  background: #ffffff;
  text-align: left;
  cursor: pointer;
}

.att-chip.is-active {
  border-color: #ff3b5c;
  background: #fff0f3;
}

.rule-note {
  margin-top: 8px;
  font-size: 11px;
  color: #6b7280;
}
</style>
