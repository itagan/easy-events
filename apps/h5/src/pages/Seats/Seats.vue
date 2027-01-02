<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  ActionSheet as VanActionSheet,
  Button as VanButton,
  Empty as VanEmpty,
  Loading as VanLoading,
  showConfirmDialog,
  showToast,
} from "vant";
import { useBuyerStore } from "../../session/useBuyer";
import {
  getOrphanSeatNotice,
  validateCheckoutPairing,
} from "../../domain/cart";
import {
  minBandCents,
  priceOptions,
  resolvePreventSinglesMode,
} from "../../domain/pricing";
import SeatMap from "../../components/SeatMap/SeatMap.vue";
import ZoneOverview from "../../components/ZoneOverview/ZoneOverview.vue";
import FallbackList from "../../components/FallbackList/FallbackList.vue";
import CartBar from "../../components/CartBar/CartBar.vue";
import TicketSheet from "../../components/TicketSheet/TicketSheet.vue";
import { useInventorySync } from "./useInventorySync";
import { useSeatSelection } from "./useSeatSelection";
import type { ViewportSnapshot } from "../../map/port";
import MinimapHud from "./components/MinimapHud/MinimapHud.vue";
import SeatsControlsBar from "./components/SeatsControlsBar/SeatsControlsBar.vue";
import LegendStrip from "./components/LegendStrip/LegendStrip.vue";
import SeatsHeader from "./components/SeatsHeader/SeatsHeader.vue";
import { resolveSeatSkin } from "../../map/seatSkins";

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
const sessionSheetOpen = ref(false);

const {
  checkingOut,
  sheetOpen,
  sheetPlace,
  sheetOptions,
  sheetInitialQty,
  sheetInitialTicketId,
  handlePlacePick,
  handleTicketConfirm,
  handleSwitchTicket,
  handleZoneSelect,
  handleMapReady,
  handleLocateSeat,
  handleCanvasTap,
  handleCheckout,
  handleRecommend,
} = useSeatSelection({
  store,
  router,
  showIdParam,
  seatMapRef,
  mapReady,
  mapZoomPct,
  viewportSnapshot,
});

const orphanBlocking = computed(
  () => resolvePreventSinglesMode(store.show) === "block",
);
const orphanWarning = computed(() => {
  if (!store.places || !store.show || !store.cart.length) return null;
  const notice = getOrphanSeatNotice(
    store.cart,
    store.places,
    store.show,
    store.inventoryMap,
  );
  if (notice) return notice;
  return validateCheckoutPairing(
    store.cart,
    store.places,
    store.show,
    store.inventoryMap,
  );
});

const coupleSeatIds = computed<ReadonlySet<string>>(
  () =>
    new Set(
      (store.show?.saleGroups ?? [])
        .filter((g) => g.mode === "whole" && g.members.length === 2)
        .flatMap((g) => g.members),
    ),
);

const isCinema = computed(() => store.show?.sceneMode === "cinema");
/** 当前生效的座位皮肤（供顶部价位胶囊、底部已选座芯片与图例同步图标形态） */
const seatSkin = computed(() =>
  resolveSeatSkin(
    store.show?.sceneMode,
    undefined,
    store.document?.seats.length,
  ),
);
/** 价位区 ID -> 颜色映射表 */
const bandColors = computed<Record<string, string>>(() => {
  const map: Record<string, string> = {};
  for (const b of store.document?.presentation?.palette ?? []) {
    map[b.id] = b.color;
  }
  return map;
});
const recModeLabel = computed(() => {
  const explicit = store.show?.sceneMode;
  if (explicit === "cinema") return "黄金观影推荐";
  if (explicit === "concert") return "前排抢座";
  const hasCinema = viewportSnapshot.value?.hasCinemaGuide;
  return hasCinema ? "黄金观影推荐" : "智能找座";
});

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
    if (place.styleId !== filter || place.disabled) continue;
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
      <SeatsControlsBar
        :show-macro-overview="showMacroOverview"
        :zone-first="store.show.mode === 'zone-first'"
        :has-active-zone="!!store.activeZoneId"
        :fallback-list-mode="store.fallbackListMode"
        :floors="store.document.floors"
        :active-floor-id="store.activeFloorId"
        v-model:price-filter="store.priceFilter"
        :bands="bandsWithMinPrice"
        :cross-floor-hint="crossFloorHint"
        :show-recommend="
          store.show.mode !== 'zone-first' || !!store.activeZoneId || store.fallbackListMode
        "
        v-model:rec-count="recCount"
        :rec-mode-label="recModeLabel"
        :max-rec-count="maxRecCount"
        :seat-skin="seatSkin"
        @select-overview="
          store.activeZoneId = null;
          store.fallbackListMode = false;
        "
        @select-floor="
          (floorId) => {
            store.activeFloorId = floorId;
            if (store.show && store.show.mode === 'zone-first' && !store.activeZoneId) {
              store.activeZoneId =
                store.zoneSummaries.find((z) => z.floorId === floorId)?.entityId ?? null;
            }
          }
        "
        @recommend="handleRecommend"
      />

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
            :scene-mode="store.show.sceneMode"
            :couple-seat-ids="coupleSeatIds"
            @place="handlePlacePick"
            @ready="handleMapReady"
            @failure="handleMapFailure"
            @zoom="(pct) => (mapZoomPct = pct)"
            @viewport="(snap) => (viewportSnapshot = snap)"
            @canvas-tap="handleCanvasTap"
          />

          <div
            v-if="!isCinema && mapZoomPct < 150"
            class="stage-floating"
            :class="{ 'is-with-back': store.show.mode === 'zone-first' && store.activeZoneId }"
            data-testid="stage-floating"
          >
            ▲ {{ recModeLabel === "黄金观影推荐" ? "银幕方向" : "舞台方向" }}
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

          <div
            class="zoom-fab-group"
            :class="{
              'is-above-chips': store.cart.length > 0 && !orphanWarning,
              'is-above-warning': !!orphanWarning,
            }"
            aria-label="画布缩放控制"
          >
            <button
              type="button"
              class="zoom-fab"
              aria-label="放大座位图"
              data-testid="btn-zoom-in"
              @click="seatMapRef?.zoomBy(1.35)"
            >
              +
            </button>
            <button
              type="button"
              class="zoom-fab"
              aria-label="缩小座位图"
              data-testid="btn-zoom-out"
              @click="seatMapRef?.zoomBy(1 / 1.35)"
            >
              −
            </button>
            <button
              type="button"
              class="zoom-fab is-fit"
              aria-label="复位全图"
              data-testid="btn-zoom-fit"
              @click="seatMapRef?.fit()"
            >
              全图
            </button>
          </div>
        </template>
      </div>

      <LegendStrip v-if="!store.fallbackListMode" :cinema="isCinema" :seat-skin="seatSkin" />

      <CartBar
        :cart="store.cart"
        :places="store.places"
        :show="store.show"
        :total-qty="store.totalQty"
        :subtotal-cents="store.subtotalCents"
        :has-conflicts="store.hasConflicts"
        :orphan-warning="orphanWarning"
        :orphan-blocking="orphanBlocking"
        :submitting="checkingOut"
        :cinema="isCinema"
        :seat-skin="seatSkin"
        :band-colors="bandColors"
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
.center-state {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 24px;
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

.cinema-screen-banner {
  position: absolute;
  top: 4px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 5;
  display: flex;
  flex-direction: column;
  align-items: center;
  pointer-events: none;
  width: 220px;
}

.cinema-screen-arc {
  width: 100%;
  height: 14px;
  display: block;
}

.cinema-screen-text {
  margin-top: -1px;
  font-size: 10px;
  font-weight: 500;
  color: #64748b;
  letter-spacing: 0.04em;
  white-space: nowrap;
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

.zoom-fab-group {
  position: absolute;
  right: 10px;
  bottom: 12px;
  z-index: 11;
  display: flex;
  flex-direction: column;
  border-radius: 10px;
  overflow: hidden;
  background: rgba(255, 255, 255, 0.94);
  backdrop-filter: blur(8px);
  border: 1px solid rgba(15, 23, 42, 0.1);
  box-shadow: 0 3px 12px rgba(15, 23, 42, 0.14);
  transition: bottom 0.16s ease;
}

.zoom-fab-group.is-above-chips {
  bottom: 30px;
}

.zoom-fab-group.is-above-warning {
  bottom: 60px;
}

.zoom-fab {
  width: 34px;
  height: 32px;
  border: none;
  background: transparent;
  color: #1f2937;
  font-size: 16px;
  font-weight: 600;
  line-height: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  padding: 0;
}

.zoom-fab + .zoom-fab {
  border-top: 1px solid rgba(15, 23, 42, 0.08);
}

.zoom-fab:active {
  background: #f1f5f9;
}

.zoom-fab.is-fit {
  font-size: 10px;
  font-weight: 600;
  color: #0f766e;
}
</style>
