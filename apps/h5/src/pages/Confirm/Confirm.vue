<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  Button as VanButton,
  Checkbox as VanCheckbox,
  closeToast,
  showConfirmDialog,
  showToast,
} from "vant";
import { useBuyerStore } from "../../session/useBuyer";
import { formatCents } from "../../domain/pricing";

const route = useRoute();
const router = useRouter();
const store = useBuyerStore();

const showIdParam = computed(() => String(route.params.showId || "demo-a"));
const lockIdParam = computed(() => String(route.params.lockId || ""));

const remainingSec = ref(900);
const expired = ref(false);
const submitting = ref(false);
const ATTENDEES_STORAGE_KEY = "ep.h5.mock_attendees.v1";
const DEFAULT_ATTENDEES = [
  { id: "att-1", name: "张*明", idNo: "3101**********1234" },
  { id: "att-2", name: "李*华", idNo: "3101**********5678" },
];
function loadStoredAttendees() {
  try {
    const raw = localStorage.getItem(ATTENDEES_STORAGE_KEY);
    if (!raw) return [...DEFAULT_ATTENDEES];
    const parsed = JSON.parse(raw);
    if (
      Array.isArray(parsed) &&
      parsed.length > 0 &&
      parsed.every(
        (a) =>
          a &&
          typeof a.id === "string" &&
          typeof a.name === "string" &&
          typeof a.idNo === "string",
      )
    ) {
      return parsed as { id: string; name: string; idNo: string }[];
    }
  } catch {
    // ignore storage errors
  }
  return [...DEFAULT_ATTENDEES];
}
function saveStoredAttendees(list: { id: string; name: string; idNo: string }[]) {
  try {
    localStorage.setItem(ATTENDEES_STORAGE_KEY, JSON.stringify(list));
  } catch {
    // ignore storage errors
  }
}

const agreedTerms = ref(true);
const mockAttendees = ref(loadStoredAttendees());
const selectedAttendees = ref<string[]>([mockAttendees.value[0].id]);
const addingAttendee = ref(false);
const newAttName = ref("");
const newAttIdLast4 = ref("");

const requiredAttendeeCount = computed(() =>
  (store.activeLock?.items ?? []).reduce((s, it) => s + it.qty, 0) || 1,
);

/**
 * 新增一名模拟实名观演人并自动勾选。
 */
function addMockAttendee() {
  const name = newAttName.value.trim();
  const tail = newAttIdLast4.value.trim().slice(-4);
  if (!name) {
    showToast("请输入观演人姓名（演示可填昵称）");
    return;
  }
  const maskedName = name.length > 1 ? `${name[0]}*${name.slice(-1)}` : `${name}*`;
  const id = `att-${Date.now()}`;
  mockAttendees.value.push({
    id,
    name: maskedName,
    idNo: `3101**********${tail || "0000"}`,
  });
  saveStoredAttendees(mockAttendees.value);
  if (selectedAttendees.value.length < requiredAttendeeCount.value) {
    selectedAttendees.value = [...selectedAttendees.value, id];
  }
  newAttName.value = "";
  newAttIdLast4.value = "";
  addingAttendee.value = false;
  showToast("已添加模拟观演人");
}

/**
 * 切换指定观演人的勾选状态。
 *
 * @param id 观演人 ID
 */
function toggleAttendee(id: string) {
  if (selectedAttendees.value.includes(id)) {
    if (selectedAttendees.value.length > 1) {
      selectedAttendees.value = selectedAttendees.value.filter((x) => x !== id);
    }
  } else {
    selectedAttendees.value = [...selectedAttendees.value, id];
  }
}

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
  submitting.value = true;
  try {
    const order = await store.submitOrder();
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
    <header class="confirm-nav">
      <button type="button" class="back-btn" @click="handleBackToSeats">←</button>
      <div class="nav-mid" style="flex:1">
        <div class="nav-t">确认订单</div>
        <div class="nav-s">锁座单号 {{ lockIdParam }}</div>
      </div>
      <button
        v-if="store.api.mode === 'mock' && !expired"
        type="button"
        class="sim-exp-btn"
        data-testid="btn-sim-expire"
        @click="handleSimExpire"
      >
        模拟超时
      </button>
    </header>

    <div
      class="countdown-bar"
      :class="{ 'is-expired': expired, 'is-urgent': !expired && remainingSec <= 120 }"
      data-testid="lock-countdown"
    >
      <span>{{ expired ? "锁座已超时，座位已释放" : "座位已锁定，请在倒计时内提交" }}</span>
      <span class="tnum">{{ countdownText }}</span>
    </div>

    <div class="h5-scroll">
      <div class="sim-banner">
        本地模拟核单演示：不连接真实支付通道，不产生真实扣款。
      </div>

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
          <button
            type="button"
            style="border: 1px solid #c7d2fe; background: #eef2ff; color: #4f46e5; font-size: 11px; font-weight: 600; padding: 2px 8px; border-radius: 999px; cursor: pointer"
            @click="addingAttendee = !addingAttendee"
          >
            {{ addingAttendee ? "取消" : "+ 添加观演人" }}
          </button>
        </div>
        <div
          v-if="addingAttendee"
          style="display: flex; gap: 6px; margin-bottom: 8px; align-items: center"
        >
          <input
            v-model="newAttName"
            placeholder="姓名（如 王小明）"
            style="flex: 1; min-width: 0; height: 32px; border: 1px solid #d1d5db; border-radius: 8px; padding: 0 8px; font-size: 12px"
          />
          <input
            v-model="newAttIdLast4"
            placeholder="证件后4位"
            maxlength="4"
            style="width: 82px; height: 32px; border: 1px solid #d1d5db; border-radius: 8px; padding: 0 8px; font-size: 12px"
          />
          <button
            type="button"
            style="height: 32px; padding: 0 10px; border: none; border-radius: 8px; background: #4f46e5; color: #fff; font-size: 12px; font-weight: 600; cursor: pointer"
            @click="addMockAttendee"
          >
            添加
          </button>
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
          v-if="selectedAttendees.length < requiredAttendeeCount"
          style="margin-top: 8px; padding: 6px 8px; border-radius: 8px; background: #fffbeb; color: #b45309; font-size: 12px"
          data-testid="attendee-count-hint"
        >
          当前订单共 {{ requiredAttendeeCount }} 张票，已选 {{ selectedAttendees.length }} 位观演人（演示环境允许直接提交，正式环境需补齐实名信息）。
        </div>
        <div class="rule-note">
          入场方式：凭观演人本人有效身份证件及模拟电子票二维码核验入场。演示环境默认选择 1 位联系人即可提交订单，如需模拟多人可点击「+ 添加观演人」。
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

      <div style="height: 16px" />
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
          :disabled="!agreedTerms"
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
.confirm-nav {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 50px;
  padding: 6px 12px;
  background: #ffffff;
  border-bottom: 1px solid #e5e7eb;
}

.back-btn {
  width: 36px;
  height: 36px;
  border: none;
  background: transparent;
  font-size: 18px;
  cursor: pointer;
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

.sim-banner {
  margin: 10px 12px 0;
  padding: 10px 12px;
  border-radius: 10px;
  background: #f0f9ff;
  color: #0369a1;
  font-size: 12px;
  border: 1px solid #bae6fd;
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

.sim-exp-btn {
  padding: 5px 10px;
  border-radius: 999px;
  border: 1px solid #fde68a;
  background: #fffbeb;
  color: #b45309;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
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
