<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  ActionSheet as VanActionSheet,
  Button as VanButton,
  Empty as VanEmpty,
  Loading as VanLoading,
  showConfirmDialog,
  showDialog,
  showToast,
} from "vant";
import { useBuyerStore } from "../../session/useBuyer";
import {
  countAccessible,
  findCartOrphanSeat,
  formatOrphanSeatWarning,
  quoteGroup,
} from "../../domain/cart";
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
import { useInventorySync } from "./useInventorySync";
import type { ViewportSnapshot } from "../../map/port";
import MinimapHud from "./components/MinimapHud/MinimapHud.vue";
import LegendStrip from "./components/LegendStrip/LegendStrip.vue";
import SeatsHeader from "./components/SeatsHeader/SeatsHeader.vue";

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
const viewportSnapshot = ref<ViewportSnapshot | null>(null);
const webglError = ref<string | null>(null);
const pendingFocusSeatId = ref<string | null>(null);
const sessionSheetOpen = ref(false);
const checkingOut = ref(false);

const orphanWarning = computed(() => {
  if (!store.places || !store.show || !store.cart.length) return null;
  const stranded = findCartOrphanSeat(
    store.cart,
    store.places,
    store.inventoryMap,
    store.show,
  );
  return stranded ? formatOrphanSeatWarning(stranded, store.places) : null;
});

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
  [showIdParam, () => route.query.bundle, () => route.query.b] as const,
  async ([id, bundle, shortId]) => {
    mapReady.value = false;
    webglError.value =
      route.query.mockFailWebgl === "1"
        ? "WebGL 初始化受限"
        : null;
    store.fallbackListMode = !!webglError.value;
    let resolvedBundle = typeof bundle === "string" ? bundle : "";
    if (!resolvedBundle && typeof shortId === "string" && shortId.length > 0) {
      try {
        const resp = await fetch(`/__bundle?id=${encodeURIComponent(shortId)}`);
        if (resp.ok) {
          const data = (await resp.json()) as { bundle?: string };
          if (data.bundle) resolvedBundle = data.bundle;
        }
      } catch {
        // Ignore relay errors and fall back
      }
    }
    if (resolvedBundle.length > 0) {
      try {
        const res = await store.importBundleFromParam(resolvedBundle);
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

/** 实时库存同步状态（SSE 连接与离线检测） */
const { isOffline, sseConnected } = useInventorySync({
  store,
  showId: showIdParam,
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
      const opts = priceOptions(s, b.id);
      return {
        id: b.id,
        name: s.bandNames?.[b.id] || b.id,
        color: b.color,
        minCents: min,
        hasMultiplePrices: opts.length > 1,
      };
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
    name: `${s.city ? `${s.city} · ` : ""}${s.name} · ${s.statusLabel}`,
    subname: s.id === store.showId ? "当前场次" : s.venueName,
    showId: s.id,
  })),
);

/**
 * 处理用户在地图或列表中点选座位/站区的交互。
 *
 * @param placeId 席位或站区 ID
 */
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
  if (place.accessible && !existing) {
    try {
      await showConfirmDialog({
        title: "轮椅位使用确认",
        message: "此位置供使用轮椅的观众使用，请确认符合需求后继续选座。",
        confirmButtonText: "确认符合",
        cancelButtonText: "取消",
        closeOnClickOverlay: false,
      });
    } catch {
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
        closeOnClickOverlay: false,
      });
      return;
    }
  }

  if (store.priceFilter !== "all" && place.styleId !== store.priceFilter && !existing) {
    showToast("当前已筛选价位区，请切换筛选或选择高亮席位");
    return;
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

/**
 * 确认将选定票种与数量加入或更新至购物车。
 *
 * @param placeId 席位或站区 ID
 * @param ticketId 票种 ID
 * @param qty 购买数量
 */
function handleTicketConfirm(placeId: string, ticketId: string, qty: number) {
  const res = store.addOrUpdateItem(placeId, ticketId, qty);
  if (res.ok) lastTicketId.value = ticketId;
  if (!res.ok) {
    showToast(res.reason || "操作失败");
  } else if (res.warning) {
    showToast(res.warning);
  }
}

/**
 * 打开票种切换弹层以更换已选座位的票种。
 *
 * @param placeId 席位 ID
 * @param currentTicketId 当前已选票种 ID
 */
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

/**
 * 处理总览模式下点击看台或站区的跳转/选票逻辑。
 *
 * @param zone 被选中的看台摘要
 */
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

/**
 * 标记座位图查看器已完成挂载就绪。
 */
function handleMapReady() {
  mapReady.value = true;
  if (pendingFocusSeatId.value) {
    seatMapRef.value?.focus(pendingFocusSeatId.value);
    pendingFocusSeatId.value = null;
  }
}

/**
 * 处理 WebGL 渲染失败或上下文丢失并降级为列表选座。
 *
 * @param err 渲染异常对象
 */
function handleMapFailure(err: unknown) {
  webglError.value =
    err instanceof Error ? err.message : "渲染器不可用，已切换列表模式";
  store.fallbackListMode = true;
}

/**
 * 将地图视口定位并聚焦到指定已选座位。
 *
 * @param placeId 目标座位 ID
 */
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

/**
 * 大麦风格两级点击放大：按真实座位屏幕像素间距自适应计算目标倍率，
 * 概览下确保每座间距 ≥ 22px（中景），再次点击放大至 ≥ 36px（最佳拇指选座）。
 */
function handleCanvasTap(point: { clientX: number; clientY: number }) {
  if (!mapReady.value) return;
  const seatPx = viewportSnapshot.value?.seatPx ?? 0;
  if (mapZoomPct.value < 150 || (seatPx > 0 && seatPx < 19)) {
    seatMapRef.value?.zoomToSeatSize(22, 180, point);
  } else if (mapZoomPct.value < 230 || (seatPx > 0 && seatPx < 31)) {
    seatMapRef.value?.zoomToSeatSize(36, 260, point);
  }
}

/**
 * 切换演出场次并重新载入对应场馆与库存数据。
 *
 * @param item 选中的场次菜单项
 */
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

/**
 * 发起锁座校验并在成功后跳转至订单确认页。
 */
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

/**
 * 按人数一键推荐最佳连座组合并加入购物车。
 *
 * @param count 期望连座人数
 */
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
  else showToast({ message: `已为您优选 ${count} 连座`, position: "top" });
}

/**
 * 模拟当前已选座位被其他用户抢占（mock 演练用）。
 */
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
    <SeatsHeader
      :title="store.show?.title || '选座购票'"
      :session-name="store.show?.name || ''"
      :is-offline="isOffline"
      :sse-connected="sseConnected"
      :can-sim-claim="store.api.mode === 'mock' && store.selectedSeatIds.length > 0"
      :fallback-list-mode="store.fallbackListMode"
      @back="router.push(`/shows/${store.showId}`)"
      @sim-claim="handleSimClaim"
      @switch-session="sessionSheetOpen = true"
      @toggle-list-mode="store.fallbackListMode = !store.fallbackListMode"
    />

    <div v-if="store.loading && !store.document" class="center-state">
      <van-loading size="28" vertical>正在载入座位图...</van-loading>
    </div>

    <div v-else-if="store.errorMessage" class="center-state">
      <van-empty image="error" :description="store.errorMessage">
        <van-button type="primary" round size="small" @click="store.loadShow(showIdParam)">
          重新加载
        </van-button>
      </van-empty>
    </div>

    <template v-else-if="store.document && store.show && store.places">
      <div class="controls-bar">
        <div v-if="!showMacroOverview" class="floor-tabs">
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
            <span class="tnum">{{ b.name }} {{ formatCents(b.minCents!) }}{{ b.hasMultiplePrices ? "起" : "" }}</span>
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

        <div
          v-if="store.totalQty === 0 && (store.show.mode !== 'zone-first' || store.activeZoneId || store.fallbackListMode)"
          class="recommend-row"
          data-testid="recommend-row"
        >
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
        <van-button size="mini" round plain class="conflict-btn" @click="store.refreshInventory()">重新同步</van-button>
      </div>
      <div v-if="store.overlapWarnings.length" class="overlap-bar" data-testid="overlap-warning">
        <span>⚠ {{ store.overlapWarnings[0] }}</span>
      </div>

      <div v-if="store.hasConflicts" class="conflict-bar" role="alert">
        <span>部分已选座位状态已变化，请先移除冲突座位。{{ conflictLabels }}</span>
        <van-button size="mini" round plain type="danger" class="conflict-btn" @click="store.clearConflicts()">
          一键移除
        </van-button>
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
          floor-id="all"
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
            :inert="sheetOpen || sessionSheetOpen || checkingOut || undefined"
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
            @viewport="(snap) => (viewportSnapshot = snap)"
            @canvas-tap="handleCanvasTap"
          />

          <div
            v-if="mapZoomPct < 150"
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

          <MinimapHud
            :document="store.document"
            :floor-id="store.activeFloorId"
            :viewport="viewportSnapshot"
            :palette="store.mapPalette"
            @fit="seatMapRef?.fit()"
            @pan-to="(x, z) => seatMapRef?.panToWorld(x, z)"
          />
        </template>
      </div>

      <LegendStrip v-if="!store.fallbackListMode" />

      <CartBar
        :cart="store.cart"
        :places="store.places"
        :show="store.show"
        :total-qty="store.totalQty"
        :subtotal-cents="store.subtotalCents"
        :has-conflicts="store.hasConflicts"
        :orphan-warning="orphanWarning"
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

<style scoped lang="less">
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
