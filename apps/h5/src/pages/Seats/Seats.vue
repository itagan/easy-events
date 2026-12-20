<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  ActionSheet as VanActionSheet,
  Button as VanButton,
  Loading as VanLoading,
  showConfirmDialog,
  showDialog,
  showToast,
} from "vant";
import { useBuyerStore } from "../../session/useBuyer";
import { countAccessible, quoteGroup } from "../../domain/cart";
import type { PlaceRecord, ZoneSummary } from "../../domain/places";
import {
  formatCents,
  minBandCents,
  priceOptions,
  type ResolvedTicketOption,
} from "../../domain/pricing";
import SeatMap from "../../components/SeatMap/SeatMap.vue";
import ZoneOverview from "../../components/ZoneOverview/ZoneOverview.vue";
import FallbackList from "../../components/FallbackList/FallbackList.vue";
import CartBar from "../../components/CartBar/CartBar.vue";
import TicketSheet from "../../components/TicketSheet/TicketSheet.vue";

const route = useRoute();
const router = useRouter();
const store = useBuyerStore();

const conflictLabels=computed(()=>store.cart.filter(c=>c.conflictReason).map(c=>{
  const p=store.places?.byId.get(c.placeId);
  return p ? [p.sectionName,p.rowLabel,p.seatLabel].join(" ") : c.placeId;
}).join("、"));
const showIdParam = computed(() => String(route.params.showId || "demo-a"));
const seatMapRef = ref<InstanceType<typeof SeatMap> | null>(null);
const mapReady = ref(false);
const mapZoomPct = ref(100);
const webglError = ref<string | null>(null);
const pendingFocusSeatId = ref<string | null>(null);
const sessionSheetOpen = ref(false);
const checkingOut = ref(false);

// Ticket / standing bottom sheet state
const sheetOpen = ref(false);
const sheetPlace = ref<PlaceRecord | null>(null);
const sheetOptions = ref<ResolvedTicketOption[]>([]);
const sheetInitialQty = ref(1);
const sheetInitialTicketId = ref<string | undefined>(undefined);
const lastTicketId = ref<string | undefined>(undefined);
watch(showIdParam, () => { lastTicketId.value = undefined; });
const recCount = ref(2);
const maxRecCount = computed(() => Math.min(8, Math.max(1, store.show?.limit ?? 8)));

watch(
  [showIdParam, () => route.query.bundle] as const,
  async ([id, bundle]) => {
    mapReady.value = false;
    webglError.value =
      route.query.mockFailWebgl === "1"
        ? "WebGL 初始化受限"
        : null;
    store.fallbackListMode = !!webglError.value;
    if (typeof bundle === "string" && bundle.length > 0) {
      try {
        const res = await store.importBundleFromParam(bundle);
        if (res?.overlapWarnings.length) {
          showToast(res.overlapWarnings[0]);
        }
        return;
      } catch (err) {
        showToast(err instanceof Error ? err.message : "快照链接解析失败");
      }
    }
    await store.loadShow(id);
  },
  { immediate: true },
);

const isOffline = ref(typeof navigator !== "undefined" ? !navigator.onLine : false);
const sseConnected = ref(false);
let pollTimer: number | undefined;
let offSse: (() => void) | undefined;
let lastKnownStockVersion = 0;

function bindInventoryStream(showId: string) {
  offSse?.();
  offSse = undefined;
  sseConnected.value = false;
  lastKnownStockVersion = 0;
  if (!store.api.subscribeInventory) return;
  offSse = store.api.subscribeInventory(
    showId,
    (event) => {
      const prevVersion = lastKnownStockVersion;
      if (event.stockVersion > lastKnownStockVersion) {
        lastKnownStockVersion = event.stockVersion;
      }
      const cartIds = new Set(store.cart.map((item) => item.placeId));
      const hitSelected =
        (event.action === "LOCKED" || event.action === "SOLD") &&
        event.placeIds.some((id) => cartIds.has(id));
      const versionGap = prevVersion > 0 && event.stockVersion > prevVersion + 1;
      if (hitSelected || versionGap || event.placeIds.length > 0) {
        void store.refreshInventory().then(() => {
          if (hitSelected) {
            showToast("您选中的部分座位刚被他人抢走，请移除或重选");
          }
        });
      }
    },
    (connected) => {
      sseConnected.value = connected;
    },
  );
}

watch(
  showIdParam,
  (id) => {
    bindInventoryStream(id);
  },
  { immediate: true },
);

function handleVisibility() {
  if (document.visibilityState === "visible") {
    void store.refreshInventory();
  }
}
function handleOnline() {
  isOffline.value = false;
  void store.refreshInventory();
  bindInventoryStream(showIdParam.value);
  showToast("网络已恢复，正在同步余票");
}
function handleOffline() {
  isOffline.value = true;
  sseConnected.value = false;
}

onMounted(() => {
  document.addEventListener("visibilitychange", handleVisibility);
  window.addEventListener("online", handleOnline);
  window.addEventListener("offline", handleOffline);
  pollTimer = window.setInterval(() => {
    if (
      document.visibilityState === "visible" &&
      !isOffline.value &&
      !sseConnected.value
    ) {
      void store.refreshInventory();
    }
  }, 15000);
});

onBeforeUnmount(() => {
  document.removeEventListener("visibilitychange", handleVisibility);
  window.removeEventListener("online", handleOnline);
  window.removeEventListener("offline", handleOffline);
  offSse?.();
  if (pollTimer) clearInterval(pollTimer);
});

const showMacroOverview = computed(
  () =>
    store.show?.mode === "zone-first" &&
    !store.activeZoneId &&
    !store.fallbackListMode,
);

const bandsWithMinPrice = computed(() => {
  const doc = store.document;
  const s = store.show;
  if (!doc || !s) return [];
  const palette = doc.presentation?.palette ?? [];
  return palette
    .map((b) => {
      const min = minBandCents(s, b.id);
      return { id: b.id, name: s.bandNames?.[b.id] || b.id, color: b.color, minCents: min };
    })
    .filter((b) => b.minCents !== null);
});

const crossFloorHint = computed(() => {
  const filter = store.priceFilter;
  const idx = store.places;
  if (filter === "all" || !idx || idx.floors.length <= 1 || !store.activeFloorId) {
    return null;
  }
  const counts = new Map<string, number>();
  for (const [id, place] of idx.byId.entries()) {
    if (place.styleId !== filter) continue;
    const inv = store.inventoryMap.get(id);
    if (!inv || inv.status !== "AVAILABLE") continue;
    counts.set(place.floorId, (counts.get(place.floorId) ?? 0) + 1);
  }
  if ((counts.get(store.activeFloorId) ?? 0) > 0) return null;
  for (const f of idx.floors) {
    const avail = counts.get(f.id) ?? 0;
    if (f.id !== store.activeFloorId && avail > 0) {
      return { floorId: f.id, floorName: f.name, count: avail };
    }
  }
  return null;
});

const sessionActions = computed(() =>
  store.shows.map((s) => ({
    name: `${s.name} · ${s.statusLabel}`,
    subname: s.id === store.showId ? "当前场次" : undefined,
    showId: s.id,
  })),
);

async function handlePlacePick(placeId: string) {
  if (!store.places || !store.show) return;
  const place = store.places.byId.get(placeId);
  if (!place) return;

  // Toggle off if already selected seat
  const existing = store.cart.find((c) => c.placeId === placeId);
  if (existing && place.kind === "seat") {
    const warn = store.removeItem(placeId);
    if (warn) showToast(warn);
    return;
  }

  const inv = store.inventoryMap.get(placeId);
  if (!inv || inv.status !== "AVAILABLE") {
    const msg =
      inv?.status === "SOLD"
        ? "该位置已售出"
        : inv?.status === "LOCKED"
          ? "该位置正被他人锁定"
          : "该位置暂不可售";
    showToast(msg);
    return;
  }

  const group=store.show.saleGroups?.find(g=>g.members.includes(placeId));
  if (group) {
    const show=store.show;
    const quote=()=>quoteGroup(group.members, store.cart, store.places!, show, store.inventoryMap,lastTicketId.value);
    const proposal=quote();
    if (proposal.items) {
      let single=false;
      try {
        await showConfirmDialog({
          title:group.name,
          message:group.members.length+" 座合计 "+formatCents(proposal.price)+"，按各座票价结算",
          confirmButtonText:"整组加入",
          cancelButtonText:group.mode==="mixed"?"只选此座":"取消",
          closeOnClickOverlay:false,
        });
      } catch(action) {
        if(group.mode!=="mixed" || action!=="cancel") return;
        single=true;
      }
      if(store.show!==show || !store.places) return;
      if(!single) {
        const latest=quote();
        if(!latest.items || latest.price!==proposal.price) {
          showToast(latest.error || "票价已变化，请重新选择");
          return;
        }
        store.cart=latest.items;
        return;
      }
    } else if (group.mode==="whole") {
      showToast(proposal.error);
      return;
    }
  }
  if (place.companion) {
    const acc = countAccessible(store.cart, store.places);
    if (acc.companion + 1 > acc.wheelchair) {
      void showDialog({
        title: "陪同座位配对说明",
        message:
          "这是供轮椅使用者陪同人员使用的陪同座位（需按 1:1 比例搭配）。请先选择一个轮椅席位，再添加此陪同席。",
        confirmButtonText: "知道了",
      });
      return;
    }
  }

  const opts = priceOptions(store.show, place.styleId);
  if (!opts.length) {
    showToast("该价位区暂未关联可售票种");
    return;
  }

  if (place.kind === "standing" || opts.length > 1) {
    sheetPlace.value = place;
    sheetOptions.value = opts;
    sheetInitialQty.value = existing?.qty ?? 1;
    const preferred =
      lastTicketId.value && opts.some((o) => o.id === lastTicketId.value)
        ? lastTicketId.value
        : opts[0].id;
    sheetInitialTicketId.value = existing?.ticketId ?? preferred;
    sheetOpen.value = true;
    return;
  }

  const res = store.addOrUpdateItem(placeId, opts[0].id, 1);
  if (!res.ok) {
    showToast(res.reason || "无法选择该座位");
  } else if (res.warning) {
    showToast(res.warning);
  }
}

function handleTicketConfirm(placeId: string, ticketId: string, qty: number) {
  const res = store.addOrUpdateItem(placeId, ticketId, qty);
  if (res.ok) lastTicketId.value = ticketId;
  if (!res.ok) {
    showToast(res.reason || "操作失败");
  } else if (res.warning) {
    showToast(res.warning);
  }
}

function handleSwitchTicket(placeId: string, currentTicketId: string) {
  if (!store.places || !store.show) return;
  const place = store.places.byId.get(placeId);
  if (!place) return;
  sheetPlace.value = place;
  sheetOptions.value = priceOptions(store.show, place.styleId);
  sheetInitialQty.value = 1;
  sheetInitialTicketId.value = currentTicketId;
  sheetOpen.value = true;
}

function handleZoneSelect(zone: ZoneSummary) {
  if (zone.kind === "standing") {
    const rem = store.inventoryMap.get(zone.entityId)?.remaining ?? 0;
    if (rem <= 0) {
      showToast(`${zone.name} 已售罄`);
      return;
    }
    handlePlacePick(zone.entityId);
    return;
  }
  const seats = store.places?.seatsByEntity.get(zone.entityId) ?? [];
  const hasAvail = seats.some(
    (s) => store.inventoryMap.get(s.id)?.status === "AVAILABLE",
  );
  if (!hasAvail) {
    showToast(`${zone.name} 已售罄`);
    return;
  }
  store.activeFloorId = zone.floorId;
  store.activeZoneId = zone.entityId;
  pendingFocusSeatId.value = zone.representativePlaceId;
  if (mapReady.value) {
    seatMapRef.value?.focus(zone.representativePlaceId);
    pendingFocusSeatId.value = null;
  }
}

function handleMapReady() {
  mapReady.value = true;
  if (pendingFocusSeatId.value) {
    seatMapRef.value?.focus(pendingFocusSeatId.value);
    pendingFocusSeatId.value = null;
  }
}

function handleMapFailure(err: unknown) {
  webglError.value =
    err instanceof Error ? err.message : "渲染器不可用，已切换列表模式";
  store.fallbackListMode = true;
}

function handleLocateSeat(placeId: string) {
  const place = store.places?.byId.get(placeId);
  if (!place) return;
  store.activeFloorId = place.floorId;
  if (store.show?.mode === "zone-first") {
    store.activeZoneId = place.entityId;
  }
  store.fallbackListMode = false;
  pendingFocusSeatId.value = placeId;
  if (mapReady.value) {
    seatMapRef.value?.focus(placeId);
    pendingFocusSeatId.value = null;
  }
}

async function handleSelectSession(item: { showId?: string }) {
  sessionSheetOpen.value = false;
  if (!item.showId || item.showId === store.showId) return;
  if (store.totalQty > 0) {
    try {
      await showConfirmDialog({
        title: "切换场次",
        message: "切换场次将清空当前已选座位，是否继续？",
      });
    } catch {
      return;
    }
  }
  await router.replace(`/shows/${item.showId}/seats`);
}

async function handleCheckout() {
  if (checkingOut.value) return;
  checkingOut.value = true;
  try {
    const lock = await store.checkoutLock();
    await router.push(`/shows/${store.showId}/confirm/${lock.lockId}`);
  } catch (err) {
    showToast(err instanceof Error ? err.message : "锁座失败，请重试");
  } finally {
    checkingOut.value = false;
  }
}

function handleRecommend(count: number) {
  const res = store.recommendContiguous(count, lastTicketId.value);
  if (!res.ok) {
    showToast(res.reason || "暂无合适连座");
    return;
  }
  if (res.firstPlaceId) {
    handleLocateSeat(res.firstPlaceId);
  }
  if (lastTicketId.value && store.cart.some(i => i.ticketId !== lastTicketId.value))
    showToast("偏好票种不可用或余量不足，已搭配其他票种，请核对金额");
  else showToast({ message: `已为您优选 ${count} 连座`, position: "bottom" });
}

async function handleSimClaim() {
  if (!store.simulateClaimSelectedSeat()) {
    showToast("请先至少选择 1 个指定座位");
    return;
  }
  await store.refreshInventory();
  showToast("已模拟 409：部分已选座位刚被其他观众抢占");
}
</script>

<template>
  <div class="h5-page">
    <header class="seats-nav">
      <button
        type="button"
        class="nav-icon-btn"
        aria-label="返回"
        @click="router.push(`/shows/${store.showId}`)"
      >
        ←
      </button>
      <div class="nav-center">
        <div class="nav-title">{{ store.show?.title || "选座购票" }}</div>
        <div class="nav-sub">
          <span>{{ store.show?.name || "" }}</span>
          <span
            class="live-badge"
            :class="{ 'is-live': sseConnected && !isOffline }"
            data-testid="live-sync-status"
          >
            <i class="live-dot" />
            {{ isOffline ? "离线" : sseConnected ? "实时" : "同步中" }}
          </span>
        </div>
      </div>
      <div class="nav-right">
        <button
          v-if="store.api.mode === 'mock' && store.selectedSeatIds.length > 0"
          type="button"
          class="pill-btn is-warn"
          data-testid="btn-sim-claim"
          @click="handleSimClaim"
        >
          模拟被抢
        </button>
        <button
          type="button"
          class="pill-btn"
          data-testid="btn-switch-session"
          @click="sessionSheetOpen = true"
        >
          切场
        </button>
        <button
          type="button"
          class="pill-btn"
          data-testid="btn-toggle-list"
          @click="store.fallbackListMode = !store.fallbackListMode"
        >
          {{ store.fallbackListMode ? "图面" : "列表" }}
        </button>
      </div>
    </header>

    <div v-if="store.loading && !store.document" class="center-state">
      <van-loading size="28" vertical>正在载入座位图...</van-loading>
    </div>

    <div v-else-if="store.errorMessage" class="center-state">
      <p>{{ store.errorMessage }}</p>
      <van-button type="primary" round size="small" @click="store.loadShow(showIdParam)">
        重新加载
      </van-button>
    </div>

    <template v-else-if="store.document && store.show && store.places">
      <div class="controls-bar">
        <div class="floor-tabs">
          <button
            v-if="store.show.mode === 'zone-first'"
            type="button"
            class="floor-tab"
            :class="{ 'is-active': !store.activeZoneId && !store.fallbackListMode }"
            data-testid="btn-zone-overview"
            @click="
              store.activeZoneId = null;
              store.fallbackListMode = false;
            "
          >
            全场概览
          </button>
          <button
            v-for="f in store.document.floors"
            :key="f.id"
            type="button"
            class="floor-tab"
            :class="{
              'is-active':
                store.activeFloorId === f.id &&
                (store.show.mode !== 'zone-first' || !!store.activeZoneId || store.fallbackListMode),
            }"
            @click="
              store.activeFloorId = f.id;
              if (store.show.mode === 'zone-first' && !store.activeZoneId) {
                store.activeZoneId = store.zoneSummaries.find((z) => z.floorId === f.id)?.entityId ?? null;
              }
            "
          >
            {{ f.name }}
          </button>
        </div>

        <div class="price-chips">
          <button
            type="button"
            class="p-chip"
            :class="{ 'is-active': store.priceFilter === 'all' }"
            @click="store.priceFilter = 'all'"
          >
            全部价位
          </button>
          <button
            v-for="b in bandsWithMinPrice"
            :key="b.id"
            type="button"
            class="p-chip"
            :class="{ 'is-active': store.priceFilter === b.id }"
            @click="store.priceFilter = b.id"
          >
            <span class="dot" :style="{ background: b.color }" />
            <span class="tnum">{{ b.name }} {{ formatCents(b.minCents!) }}</span>
          </button>
        </div>

        <button
          v-if="crossFloorHint"
          type="button"
          class="cross-floor-hint"
          data-testid="cross-floor-hint"
          @click="store.activeFloorId = crossFloorHint.floorId"
        >
          本层暂无该价位，点击切换至「{{ crossFloorHint.floorName }}」（余 {{ crossFloorHint.count }} 席）→
        </button>

        <div v-if="store.totalQty === 0" class="recommend-row" data-testid="recommend-row">
          <span class="rec-label">连座推荐</span>
          <button
            v-for="n in [1, 2, 3, 4]"
            :key="n"
            type="button"
            class="rec-btn"
            :data-testid="`btn-rec-${n}`"
            @click="handleRecommend(n)"
          >
            {{ n }}座
          </button>
          <span class="rec-stepper">
            <button
              type="button"
              class="rec-step-btn"
              :disabled="recCount <= 1"
              aria-label="减少连座数量"
              @click="recCount = Math.max(1, recCount - 1)"
            >
              −
            </button>
            <button
              type="button"
              class="rec-go-btn tnum"
              data-testid="btn-rec-custom"
              @click="handleRecommend(Math.min(recCount, maxRecCount))"
            >
              找{{ Math.min(recCount, maxRecCount) }}座
            </button>
            <button
              type="button"
              class="rec-step-btn"
              :disabled="recCount >= maxRecCount"
              aria-label="增加连座数量"
              @click="recCount = Math.min(maxRecCount, recCount + 1)"
            >
              ＋
            </button>
          </span>
        </div>
      </div>

      <div v-if="isOffline" class="overlap-bar" data-testid="offline-banner">
        <span>网络已断开，已保留当前选座，恢复后自动同步库存</span>
      </div>

      <div v-if="!isOffline && store.inventoryStale" class="conflict-bar" role="status">
        <span>余票同步失败，已保留选座</span>
        <button type="button" class="conflict-btn" @click="store.refreshInventory()">重新同步</button>
      </div>
      <div v-if="store.overlapWarnings.length" class="overlap-bar" data-testid="overlap-warning">
        <span>⚠ {{ store.overlapWarnings[0] }}</span>
      </div>

      <div v-if="store.hasConflicts" class="conflict-bar" role="alert">
        <span>部分已选座位状态已变化，请先移除冲突座位。{{ conflictLabels }}</span>
        <button type="button" class="conflict-btn" @click="store.clearConflicts()">
          一键移除
        </button>
      </div>

      <div class="viewport-wrap">
        <ZoneOverview
          v-if="showMacroOverview"
          :document="store.document"
          :zones="store.zoneSummaries"
          :bands="store.document.presentation?.palette ?? []"
          :show="store.show"
          :inventory-map="store.inventoryMap"
          :price-filter="store.priceFilter"
          :seats-by-entity="store.places.seatsByEntity"
          @select-zone="handleZoneSelect"
        />

        <FallbackList
          v-else-if="store.fallbackListMode"
          :places="store.places"
          :show="store.show"
          :floor-id="store.activeFloorId"
          :price-filter="store.priceFilter"
          :inventory-map="store.inventoryMap"
          :cart="store.cart"
          :reason="webglError || undefined"
          @place="handlePlacePick"
        />

        <template v-else>
          <SeatMap
            ref="seatMapRef"
            :document="store.document"
            :snapshot-key="`${store.showId}@${store.revision}`"
            :palette="store.mapPalette"
            :styles="store.mapStyles"
            :selected="store.selectedSeatIds"
            :floor-id="store.activeFloorId"
            @place="handlePlacePick"
            @ready="handleMapReady"
            @failure="handleMapFailure"
            @zoom="(pct) => (mapZoomPct = pct)"
          />

          <div
            class="stage-floating"
            :class="{ 'is-with-back': store.show.mode === 'zone-first' && store.activeZoneId }"
            data-testid="stage-floating"
          >
            ▲ 舞台方向
          </div>

          <button
            v-if="store.show.mode === 'zone-first' && store.activeZoneId"
            type="button"
            class="back-overview-pill"
            data-testid="btn-back-overview"
            @click="store.activeZoneId = null"
          >
            ← 返回全场看台
          </button>

          <div class="camera-pad">
            <button
              type="button"
              class="cam-btn"
              :disabled="!mapReady"
              aria-label="放大"
              @click="seatMapRef?.zoomBy(1.3)"
            >
              ＋
            </button>
            <button
              type="button"
              class="cam-btn"
              :disabled="!mapReady"
              aria-label="缩小"
              @click="seatMapRef?.zoomBy(0.75)"
            >
              －
            </button>
            <button
              type="button"
              class="cam-btn is-txt"
              :disabled="!mapReady"
              @click="seatMapRef?.fit()"
            >
              全图
            </button>
            <div
              v-if="mapReady"
              class="tnum"
              data-testid="map-zoom-badge"
              style="font-size: 10px; font-weight: 600; color: #475569; background: rgba(255,255,255,0.92); border: 1px solid #e2e8f0; border-radius: 999px; padding: 1px 6px; text-align: center"
            >
              {{ mapZoomPct }}%
            </div>
          </div>
        </template>
      </div>

      <div v-if="!store.fallbackListMode" class="legend-strip">
        <span class="leg"><i style="background: #e98549" />价位色=可选</span>
        <span class="leg"><i style="background: #0f172a; box-shadow: inset 0 0 0 2px #fff; border: 1.5px solid #0f172a; box-sizing: border-box" />描边=已选</span>
        <span class="leg"><i style="background: #d1d5db" />已售</span>
        <span class="leg"><i style="background: #9ca3af" />不可售</span>
        <span class="leg"><i style="background: transparent; border: 1.5px solid #248d86; box-sizing: border-box" />无障碍/陪同</span>
      </div>

      <CartBar
        :cart="store.cart"
        :places="store.places"
        :show="store.show"
        :total-qty="store.totalQty"
        :subtotal-cents="store.subtotalCents"
        :has-conflicts="store.hasConflicts"
        :submitting="checkingOut"
        @locate="handleLocateSeat"
        @remove="(id, tId) => store.removeItem(id, tId)"
        @clear-all="store.cart = []"
        @switch-ticket="handleSwitchTicket"
        @checkout="handleCheckout"
      />

      <TicketSheet
        v-model:open="sheetOpen"
        :place="sheetPlace"
        :options="sheetOptions"
        :initial-qty="sheetInitialQty"
        :initial-ticket-id="sheetInitialTicketId"
        :max-limit="store.show.limit ?? 6"
        @confirm="handleTicketConfirm"
      />

      <van-action-sheet
        v-model:show="sessionSheetOpen"
        :actions="sessionActions"
        cancel-text="取消"
        close-on-click-action
        @select="handleSelectSession"
      />
    </template>
  </div>
</template>

<style scoped>
.seats-nav {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 50px;
  padding: 6px 10px;
  background: #ffffff;
  border-bottom: 1px solid #e5e7eb;
}

.nav-icon-btn {
  width: 36px;
  height: 36px;
  border-radius: 50%;
  border: none;
  background: transparent;
  font-size: 18px;
  cursor: pointer;
}

.nav-center {
  flex: 1;
  min-width: 0;
}

.nav-title {
  font-size: 14px;
  font-weight: 700;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.nav-sub {
  font-size: 11px;
  color: #6b7280;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.live-badge {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 10px;
  color: #b45309;
  background: #fffbeb;
  border: 1px solid #fde68a;
  padding: 0 5px;
  border-radius: 999px;
  line-height: 15px;
}

.live-badge.is-live {
  color: #047857;
  background: #ecfdf5;
  border-color: #a7f3d0;
}

.live-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: currentColor;
}

.nav-right {
  display: flex;
  gap: 6px;
  flex-shrink: 0;
}

.pill-btn {
  min-height: 32px;
  padding: 0 10px;
  border-radius: 999px;
  border: none;
  background: #f0f2f5;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.pill-btn.is-warn {
  background: #fffbeb;
  color: #b45309;
  border: 1px solid #fde68a;
}

.recommend-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding-top: 2px;
}

.rec-label {
  font-size: 11px;
  color: #6b7280;
  font-weight: 600;
}

.rec-btn {
  flex-shrink: 0;
  padding: 3px 10px;
  border-radius: 999px;
  border: 1px solid #fecdd3;
  background: #fff1f2;
  color: #e11d48;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}

.rec-stepper {
  margin-left: auto;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  border: 1px solid #e2e8f0;
  border-radius: 999px;
  background: #f8fafc;
  overflow: hidden;
}

.rec-step-btn {
  width: 24px;
  height: 22px;
  border: none;
  background: transparent;
  color: #334155;
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
}

.rec-step-btn:disabled {
  color: #cbd5e1;
  cursor: not-allowed;
}

.rec-go-btn {
  height: 22px;
  padding: 0 7px;
  border: none;
  border-left: 1px solid #e2e8f0;
  border-right: 1px solid #e2e8f0;
  background: #ffffff;
  color: #4f46e5;
  font-size: 11px;
  font-weight: 700;
  cursor: pointer;
}

.center-state {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 24px;
}

.controls-bar {
  flex-shrink: 0;
  background: #ffffff;
  border-bottom: 1px solid #e5e7eb;
  padding: 6px 12px 8px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.floor-tabs {
  display: flex;
  gap: 6px;
  overflow-x: auto;
  scrollbar-width: none;
}

.floor-tab {
  flex-shrink: 0;
  min-height: 30px;
  padding: 0 12px;
  border-radius: 8px;
  border: none;
  background: #f0f2f5;
  font-size: 12px;
  font-weight: 500;
  color: #4b5563;
  cursor: pointer;
}

.floor-tab.is-active {
  background: #111827;
  color: #ffffff;
  font-weight: 600;
}

.price-chips {
  display: flex;
  gap: 6px;
  overflow-x: auto;
  scrollbar-width: none;
}

.p-chip {
  flex-shrink: 0;
  min-height: 28px;
  padding: 0 10px;
  border-radius: 999px;
  border: 1px solid #e5e7eb;
  background: #ffffff;
  font-size: 12px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  cursor: pointer;
}

.p-chip.is-active {
  border-color: #111827;
  background: #111827;
  color: #ffffff;
}

.dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}

.conflict-bar {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 12px;
  background: #fef2f2;
  color: #991b1b;
  font-size: 12px;
  border-bottom: 1px solid #fecaca;
}

.overlap-bar {
  flex-shrink: 0;
  padding: 7px 12px;
  background: #fffbeb;
  color: #92400e;
  font-size: 12px;
  border-bottom: 1px solid #fde68a;
}

.conflict-btn {
  padding: 4px 10px;
  border-radius: 6px;
  border: 1px solid #fca5a5;
  background: #ffffff;
  color: #b91c1c;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}

.viewport-wrap {
  position: relative;
  flex: 1;
  min-height: 220px;
  overflow: hidden;
}

.back-overview-pill {
  position: absolute;
  top: 10px;
  left: 10px;
  z-index: 6;
  padding: 7px 12px;
  border-radius: 999px;
  border: none;
  background: #111827;
  color: #ffffff;
  font-size: 12px;
  font-weight: 600;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.18);
  cursor: pointer;
}

.stage-floating {
  position: absolute;
  top: 6px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 5;
  padding: 3px 10px;
  border-radius: 999px;
  background: rgba(17, 24, 39, 0.72);
  backdrop-filter: blur(4px);
  color: #ffffff;
  font-size: 10px;
  font-weight: 600;
  pointer-events: none;
  white-space: nowrap;
}

.stage-floating.is-with-back {
  left: auto;
  right: 10px;
  transform: none;
}

.camera-pad {
  position: absolute;
  right: 10px;
  bottom: 12px;
  z-index: 6;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.cam-btn {
  width: 44px;
  height: 44px;
  border-radius: 12px;
  border: 1px solid #e5e7eb;
  background: rgba(255, 255, 255, 0.94);
  font-size: 17px;
  font-weight: 600;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.08);
  cursor: pointer;
}

.cam-btn.is-txt {
  font-size: 11px;
}

.legend-strip {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-around;
  padding: 6px 10px;
  background: #ffffff;
  border-top: 1px solid #e5e7eb;
  font-size: 11px;
  color: #4b5563;
}

.leg {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.leg i {
  width: 10px;
  height: 10px;
  border-radius: 3px;
  display: inline-block;
}

.cross-floor-hint {
  display: inline-flex;
  align-items: center;
  width: fit-content;
  margin-top: 2px;
  padding: 4px 10px;
  border: 1px solid #c7d2fe;
  border-radius: 999px;
  background: #eef2ff;
  color: #4338ca;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}
</style>
