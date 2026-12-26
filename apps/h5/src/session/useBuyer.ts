import { createInventoryRefresh } from "./inventoryRefresh";
import { defineStore } from "pinia";
import { computed, ref, shallowRef } from "vue";
import type { VenueDocument } from "@itagan/venue-engine";
import {
  buildPlaceIndex,
  listZoneSummaries,
  type PlaceIndex,
  type ZoneSummary,
} from "../domain/places";
import {
  quoteGroup,
  cartSubtotalCents,
  cartTotalQty,
  findBestContiguousSeats,
  reconcileCartWithInventory,
  validateAddOrUpdate,
  validateCheckoutPairing,
  type CartItem,
  type PlaceInventory,
} from "../domain/cart";
import { type ShowConfig } from "../domain/pricing";
import {
  BuyerApiError,
  type BuyerApi,
  type LockReceipt,
  type OrderReceipt,
} from "../data/buyer-api";
import { createMockBuyerApi } from "../data/mock";
import { createHttpBuyerApi } from "../data/http";
import { mergeInventory } from "../data/normalize";
import { decodeH5BundleParam } from "../data/bundle";
import type { SeriesSummary, ShowSummary } from "../fixtures/demos";

export const INVENTORY_STYLE_PALETTE = [
  { id: "__sold", color: "#d1d5db" },
  { id: "__locked", color: "#fca5a5" },
  { id: "__reserved", color: "#9ca3af" },
  { id: "__dimmed", color: "#e5e7eb" },
  { id: "__conflict", color: "#ef4444" },
  { id: "__standing_picked", color: "#ff3b5c" },
] as const;

function createApi(): BuyerApi {
  const source = import.meta.env.VITE_DATA_SOURCE;
  if (source === "http") {
    return createHttpBuyerApi({
      baseUrl: import.meta.env.VITE_API_BASE_URL || "/api/v1",
      getToken: () => import.meta.env.VITE_API_TOKEN || "dev-buyer-1",
    });
  }
  return createMockBuyerApi();
}

export interface SavedOrderEntry extends OrderReceipt {
  showTitle: string;
  showName: string;
}

const ORDERS_STORAGE_KEY = "ep_h5_orders_v1";
const IDEM_STORAGE_PREFIX = "ep_h5_idem_v1:";

function readSessionJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeSessionJson(key: string, value: unknown): void {
  try {
    if (value === null || value === undefined) {
      window.sessionStorage.removeItem(key);
    } else {
      window.sessionStorage.setItem(key, JSON.stringify(value));
    }
  } catch {
    // Ignore storage quota/privacy mode failures
  }
}

export const useBuyerStore = defineStore("buyer", () => {
  const api = createApi();

  // Session concurrency guard (A->B->A stale response protection)
  let sessionSeq = 0;
  let activeAbort: AbortController | null = null;

  const loading = ref(false);
  const errorMessage = ref<string | null>(null);
  const overlapWarnings = ref<string[]>([]);
  let lastBundleParam: string | null = null;
  const series = ref<SeriesSummary | null>(null);
  const shows = ref<ShowSummary[]>([]);
  const seriesCities = computed<string[]>(() => {
    if (series.value?.cities?.length) return series.value.cities;
    const set = new Set<string>();
    for (const s of shows.value) {
      if (s.city) set.add(s.city);
    }
    return [...set];
  });
  const showsByCity = computed<Map<string, ShowSummary[]>>(() => {
    const map = new Map<string, ShowSummary[]>();
    for (const s of shows.value) {
      const key = s.city ?? "";
      const list = map.get(key) ?? [];
      list.push(s);
      map.set(key, list);
    }
    return map;
  });
  const showId = ref<string>("demo-a");
  const revision = ref<number>(0);
  const inventoryStale = ref(false);
  let refreshSeq = 0;
  const stockVersion = ref<number>(0);

  // Heavy geometry & indexes kept in shallowRef
  const document = shallowRef<VenueDocument | null>(null);
  const show = shallowRef<ShowConfig | null>(null);
  const places = shallowRef<PlaceIndex | null>(null);
  const inventoryMap = shallowRef<ReadonlyMap<string, PlaceInventory>>(new Map());

  const activeFloorId = ref<string>("");
  const activeZoneId = ref<string | null>(null);
  const priceFilter = ref<string>("all");
  const fallbackListMode = ref(false);

  const cart = ref<CartItem[]>([]);
  const activeLock = ref<LockReceipt | null>(null);
  const lockExtraQty = ref(0);
  const lastOrder = ref<OrderReceipt | null>(null);
  const orderHistory = ref<SavedOrderEntry[]>(
    readSessionJson<SavedOrderEntry[]>(ORDERS_STORAGE_KEY, []),
  );
  const pendingOrderIdempotencyKey = ref<string | null>(null);
  const pendingLockIdempotencyKey = ref<string | null>(null);

  const zoneSummaries = computed<ZoneSummary[]>(() => {
    if (!document.value || !places.value) return [];
    return listZoneSummaries(document.value, places.value);
  });

  const totalQty = computed(() => cartTotalQty(cart.value));
  const subtotalCents = computed(() => {
    if (!places.value || !show.value) return 0;
    return cartSubtotalCents(cart.value, places.value, show.value);
  });
  const hasConflicts = computed(() => cart.value.some((c) => !!c.conflictReason));
  const selectedSeatIds = computed(() =>
    cart.value.filter((c) => c.kind === "seat").map((c) => c.placeId),
  );

  const mapPalette = computed(() => {
    const base = document.value?.presentation?.palette ?? [];
    return [...base, ...INVENTORY_STYLE_PALETTE];
  });

  const mapStyles = computed<ReadonlyMap<string, string>>(() => {
    const styles = new Map<string, string>();
    const idx = places.value;
    if (!idx) return styles;
    const conflictSet = new Set(
      cart.value.filter((c) => !!c.conflictReason).map((c) => c.placeId),
    );
    const standingPicked = new Set(
      cart.value.filter((c) => c.kind === "standing").map((c) => c.placeId),
    );
    const selectedSet = new Set(cart.value.map((c) => c.placeId));

    for (const [id, place] of idx.byId.entries()) {
      if (conflictSet.has(id)) {
        styles.set(id, "__conflict");
        continue;
      }
      const inv = inventoryMap.value.get(id);
      if (!inv || inv.status === "SOLD") {
        styles.set(id, "__sold");
        continue;
      }
      if (inv.status === "LOCKED") {
        styles.set(id, "__locked");
        continue;
      }
      if (inv.status === "RESERVED" || inv.status === "UNAVAILABLE") {
        styles.set(id, "__reserved");
        continue;
      }
      if (place.kind === "standing" && standingPicked.has(id)) {
        styles.set(id, "__standing_picked");
        continue;
      }
      if (
        priceFilter.value !== "all" &&
        !selectedSet.has(id) &&
        place.styleId !== priceFilter.value
      ) {
        styles.set(id, "__dimmed");
      }
    }
    return styles;
  });

  async function resolveSeriesEntry(seriesId: string): Promise<string> {
    if (!api.listSeriesShows) {
      throw new Error("当前接口未启用巡演查询");
    }
    const seq = ++sessionSeq;
    activeAbort?.abort();
    activeAbort = new AbortController();
    loading.value = true;
    errorMessage.value = null;
    try {
      const res = await api.listSeriesShows(seriesId, activeAbort.signal);
      if (seq !== sessionSeq) return showId.value;
      series.value = res.series;
      shows.value = res.items;
      const first = res.items.find((s) => !s.soldOut) ?? res.items[0];
      if (!first) {
        throw new Error(`巡演 ${seriesId} 暂无可见场次`);
      }
      return first.id;
    } catch (err) {
      if (seq === sessionSeq && !(err instanceof DOMException && err.name === "AbortError")) {
        errorMessage.value = err instanceof Error ? err.message : "加载巡演信息失败";
      }
      throw err;
    } finally {
      if (seq === sessionSeq) loading.value = false;
    }
  }

  async function loadShow(nextShowId: string, preserveCartIfSameShow = false) {
    const seq = ++sessionSeq;
    activeAbort?.abort();
    activeAbort = new AbortController();
    const signal = activeAbort.signal;

    loading.value = true;
    errorMessage.value = null;

    if (!preserveCartIfSameShow || showId.value !== nextShowId) {
      cart.value = [];
      activeLock.value = null;
      lockExtraQty.value = 0;
      activeZoneId.value = null;
      priceFilter.value = "all";
      pendingLockIdempotencyKey.value = null;
      pendingOrderIdempotencyKey.value = null;
    }
    showId.value = nextShowId;

    try {
      const [cat, inv] = await Promise.all([
        api.getCatalog(nextShowId, signal),
        api.getInventory(nextShowId, signal),
      ]);
      if (seq !== sessionSeq) return;

      // Bounded re-read if revision mismatch
      let finalCat = cat;
      let finalInv = inv;
      if (finalCat.revision !== finalInv.revision) {
        finalCat = await api.getCatalog(nextShowId, signal);
        finalInv = await api.getInventory(nextShowId, signal);
        if (seq !== sessionSeq) return;
        if (finalCat.revision !== finalInv.revision) {
          throw new Error("场次配置与库存版本不一致，请重试");
        }
      }

      const idx = buildPlaceIndex(finalCat.document);
      const nextInvMap = new Map(finalInv.places.map((p) => [p.placeId, p]));

      revision.value = finalCat.revision;
      inventoryStale.value = false;
      stockVersion.value = finalInv.stockVersion;
      document.value = finalCat.document;
      show.value = finalCat.show;
      places.value = idx;
      inventoryMap.value = nextInvMap;
      activeFloorId.value = finalCat.document.floors[0]?.id ?? "";

      if (finalCat.show.seriesId && api.listSeriesShows) {
        const res = await api.listSeriesShows(finalCat.show.seriesId, signal);
        if (seq === sessionSeq) {
          series.value = res.series;
          shows.value = res.items;
        }
      } else {
        const list = await api.listShows(finalCat.show.planId, signal);
        if (seq === sessionSeq) {
          series.value = null;
          shows.value = list;
        }
      }
    } catch (err) {
      if (seq !== sessionSeq) return;
      if (err instanceof DOMException && err.name === "AbortError") return;
      errorMessage.value =
        err instanceof Error ? err.message : "加载场次数据失败，请重试";
    } finally {
      if (seq === sessionSeq) loading.value = false;
    }
  }

  const refresh = createInventoryRefresh(
    () => JSON.stringify([sessionSeq, showId.value, revision.value]),
    fetchInventory,
  );

  /**
   * SSE、前台恢复和轮询共享在途请求。期间有变动时，最后补拉一次。
   */
  function refreshInventory() {
    return refresh();
  }

  /**
   * 只有当前场次和版本可接收响应。跳号或配置更新时重新拉取权威数据。
   */
  async function fetchInventory() {
    const request = ++refreshSeq;
    const seq = sessionSeq;
    const currentId = showId.value;
    try {
      const since = stockVersion.value > 0 ? stockVersion.value : undefined;
      let inv = await api.getInventory(currentId, undefined, inventoryStale.value ? undefined : since);
      if (inv.incremental && inv.stockVersion > (since ?? 0) + 1) {
        inv = await api.getInventory(currentId);
      }
      if (seq !== sessionSeq || showId.value !== currentId) return;
      if (inv.revision !== revision.value) {
        await loadShow(currentId, true);
        return;
      }
      if (inv.stockVersion < stockVersion.value) return;
      if (request === refreshSeq) inventoryStale.value = false;
      if (inv.incremental && inv.places.length === 0 && inv.stockVersion === stockVersion.value) {
        return;
      }
      stockVersion.value = inv.stockVersion;
      inventoryMap.value = mergeInventory(inventoryMap.value, inv);
      if (places.value && show.value) {
        cart.value = reconcileCartWithInventory(
          cart.value,
          places.value,
          show.value,
          inventoryMap.value,
        );
      }
    } catch {
      if (seq === sessionSeq && request === refreshSeq) inventoryStale.value = true;
    }
  }

  function addOrUpdateItem(
    placeId: string,
    ticketId: string,
    qty = 1,
  ): { ok: boolean; reason?: string; warning?: string } {
    if (!places.value || !show.value) {
      return { ok: false, reason: "场次尚未加载完成" };
    }
    const place = places.value.byId.get(placeId);
    if (!place) return { ok: false, reason: "未找到对应位置" };

    const res = validateAddOrUpdate(
      cart.value,
      place,
      ticketId,
      qty,
      places.value,
      show.value,
      inventoryMap.value,
    );
    if (!res.ok) return res;

    const existingIdx =
      place.kind === "seat"
        ? cart.value.findIndex((c) => c.placeId === placeId)
        : cart.value.findIndex(
            (c) => c.placeId === placeId && c.ticketId === ticketId,
          );

    const nextItem: CartItem = {
      placeId,
      kind: place.kind,
      ticketId,
      qty,
    };

    if (existingIdx >= 0) {
      const copy = [...cart.value];
      copy[existingIdx] = nextItem;
      cart.value = copy;
    } else {
      cart.value = [...cart.value, nextItem];
    }

    return { ok: true, warning: res.warning };
  }

  function removeItem(placeId: string, ticketId?: string): string | null {
    const group=show.value?.saleGroups?.find(g=>g.mode==="whole" && g.members.includes(placeId));
    cart.value = cart.value.filter((c) =>
      group ? !group.members.includes(c.placeId) : ticketId
        ? !(c.placeId === placeId && c.ticketId === ticketId)
        : c.placeId !== placeId,
    );
    if (places.value) {
      return validateCheckoutPairing(cart.value, places.value, show.value, inventoryMap.value);
    }
    return null;
  }

  function clearConflicts() {
    const invalid=new Set(cart.value.filter(c=>c.conflictReason).map(c=>c.placeId));
    for(const group of show.value?.saleGroups??[]) {
      if(group.mode==="whole" && group.members.some(id=>invalid.has(id)))
        for(const id of group.members) invalid.add(id);
    }
    cart.value = cart.value.filter(c=>!invalid.has(c.placeId));
  }

  async function checkoutLock(): Promise<LockReceipt> {
    if (!places.value || !show.value) {
      throw new Error("场次未加载");
    }
    const pairingErr = validateCheckoutPairing(cart.value, places.value, show.value, inventoryMap.value);
    if (pairingErr) throw new Error(pairingErr);

    if (!pendingLockIdempotencyKey.value) {
      pendingLockIdempotencyKey.value = crypto.randomUUID();
    }

    try {
      const lock = await api.createLock(showId.value, {
        revision: revision.value,
        items: cart.value.map((c) => ({
          placeId: c.placeId,
          ticketId: c.ticketId,
          qty: c.qty,
        })),
        idempotencyKey: pendingLockIdempotencyKey.value,
      });
      pendingLockIdempotencyKey.value = null;
      activeLock.value = lock;
      pendingOrderIdempotencyKey.value = null;
      await refreshInventory();
      return lock;
    } catch (err) {
      if (err instanceof BuyerApiError) {
        if (err.status === 409 && ["SEAT_UNAVAILABLE", "TICKET_QUOTA_EXHAUSTED"].includes(err.code)) {
          pendingLockIdempotencyKey.value = null;
          await refreshInventory();
        } else if (err.status === 409 && err.code === "REVISION_CONFLICT") {
          pendingLockIdempotencyKey.value = null;
          await loadShow(showId.value, true);
        } else if (err.status === 422) {
          pendingLockIdempotencyKey.value = null;
        }
      }
      throw err;
    }
  }

  async function syncLock(lockId: string): Promise<LockReceipt> {
    const lock = await api.getLock(showId.value, lockId);
    activeLock.value = lock;
    return lock;
  }

  async function cancelLock(): Promise<void> {
    const lock = activeLock.value;
    activeLock.value = null;
    pendingOrderIdempotencyKey.value = null;
    if (lock) {
      await api.releaseLock(lock.showId, lock.lockId);
      await refreshInventory();
    }
  }

  async function submitOrder(): Promise<OrderReceipt> {
    const lock = activeLock.value;
    if (!lock) throw new Error("锁座已失效，请重新选座");

    if (!pendingOrderIdempotencyKey.value) {
      const storageKey = `${IDEM_STORAGE_PREFIX}order:${showId.value}:${lock.lockId}`;
      const existing = readSessionJson<string | null>(storageKey, null);
      pendingOrderIdempotencyKey.value = existing || crypto.randomUUID();
      writeSessionJson(storageKey, pendingOrderIdempotencyKey.value);
    }

    try {
      const order = await api.createOrder(showId.value, {
        lockId: lock.lockId,
        extraQty: lockExtraQty.value,
        idempotencyKey: pendingOrderIdempotencyKey.value,
      });
      writeSessionJson(
        `${IDEM_STORAGE_PREFIX}order:${showId.value}:${lock.lockId}`,
        null,
      );
      pendingOrderIdempotencyKey.value = null;
      lastOrder.value = order;
      const entry: SavedOrderEntry = {
        ...order,
        showTitle: show.value?.title || showId.value,
        showName: show.value?.name || "",
      };
      orderHistory.value = [
        entry,
        ...orderHistory.value.filter((o) => o.orderId !== order.orderId),
      ];
      writeSessionJson(ORDERS_STORAGE_KEY, orderHistory.value);
      activeLock.value = null;
      cart.value = [];
      lockExtraQty.value = 0;
      await refreshInventory();
      return order;
    } catch (err) {
      if (err instanceof BuyerApiError && err.status === 410) {
        pendingOrderIdempotencyKey.value = null;
        activeLock.value = null;
        await refreshInventory();
      }
      throw err;
    }
  }

  function simulateClaimSelectedSeat() {
    if (api.mode !== "mock") return false;
    const target = cart.value.find((c) => c.kind === "seat");
    if (!target) return false;
    const mockApi = api as ReturnType<typeof createMockBuyerApi>;
    mockApi.simulateClaimSeats(showId.value, [target.placeId]);
    return true;
  }

  function simulateExpireActiveLock() {
    if (api.mode !== "mock" || !activeLock.value) return false;
    const mockApi = api as ReturnType<typeof createMockBuyerApi>;
    mockApi.simulateExpireLock(activeLock.value.lockId);
    return true;
  }

  function recommendContiguous(count: number, preferred?: string): {
    ok: boolean;
    reason?: string;
    firstPlaceId?: string;
  } {
    if (!places.value || !show.value) {
      return { ok: false, reason: "场次尚未加载完成" };
    }
    if (show.value.limit !== null && count > show.value.limit) {
      return { ok: false, reason: `每单最多限购 ${show.value.limit} 张` };
    }

    if (cart.value.length) return { ok: false, reason: "请先核对已有选择" };
    const candidates = findBestContiguousSeats(
      count,
      places.value,
      show.value,
      inventoryMap.value,
      {
        floorId:
          show.value.mode === "zone-first" && !activeZoneId.value
            ? undefined
            : activeFloorId.value || undefined,
        entityId: activeZoneId.value || undefined,
        bandId: priceFilter.value,
      },
    );

    if (!candidates.length) {
      return {
        ok: false,
        reason: `当前筛选条件下暂无 ${count} 连座，请切换楼层或价位重试`,
      };
    }

    const quote = quoteGroup(candidates.map(p=>p.placeId), [], places.value, show.value, inventoryMap.value, preferred);
    if (!quote.items) return { ok: false, reason: quote.error };
    cart.value = quote.items;
    activeFloorId.value = candidates[0].floorId;
    if (show.value.mode === "zone-first") {
      activeZoneId.value = candidates[0].entityId;
    }
    return { ok: true, firstPlaceId: candidates[0].placeId };
  }

  async function importCustomPlan(planJson: string) {
    if (api.mode !== "mock") {
      throw new Error("仅本地 Mock 模式支持直接导入 Plan JSON");
    }
    const mockApi = api as ReturnType<typeof createMockBuyerApi>;
    const res = mockApi.importCustomPlan(planJson);
    overlapWarnings.value = res.overlapWarnings;
    await loadShow(res.showId, false);
    return res;
  }

  async function importBundleFromParam(encoded: string) {
    if (!encoded || encoded === lastBundleParam) return;
    lastBundleParam = encoded;
    const json = await decodeH5BundleParam(encoded);
    return importCustomPlan(json);
  }

  return {
    api,
    loading,
    errorMessage,
    overlapWarnings,
    series,
    seriesCities,
    showsByCity,
    shows,
    showId,
    revision,
    inventoryStale,
    stockVersion,
    document,
    show,
    places,
    inventoryMap,
    zoneSummaries,
    activeFloorId,
    activeZoneId,
    priceFilter,
    fallbackListMode,
    cart,
    totalQty,
    subtotalCents,
    hasConflicts,
    selectedSeatIds,
    mapPalette,
    mapStyles,
    activeLock,
    lockExtraQty,
    lastOrder,
    orderHistory,
    loadShow,
    resolveSeriesEntry,
    refreshInventory,
    addOrUpdateItem,
    removeItem,
    clearConflicts,
    checkoutLock,
    syncLock,
    cancelLock,
    submitOrder,
    simulateClaimSelectedSeat,
    simulateExpireActiveLock,
    recommendContiguous,
    importCustomPlan,
    importBundleFromParam,
  };
});
