import { onBeforeUnmount, onMounted, ref, watch, type Ref } from "vue";
import { showToast } from "vant";
import type { useBuyerStore } from "../../session/useBuyer";

/** 购票会话 Store 实例类型 */
type BuyerStore = ReturnType<typeof useBuyerStore>;

/**
 * 实时库存同步组合式逻辑的依赖参数。
 */
export interface UseInventorySyncOptions {
  /** 购票会话 Store 实例 */
  store: BuyerStore;
  /** 当前路由场次 ID 引用 */
  showId: Ref<string>;
}

/**
 * 管理选座页的库存实时同步生命周期：SSE 订阅、前后台切换刷新、离线/重连检测及兜底轮询。
 *
 * @param options Store 实例与场次 ID 引用
 * @returns 离线状态与 SSE 连接状态引用
 */
export function useInventorySync(options: UseInventorySyncOptions) {
  /** 当前浏览器是否处于离线状态 */
  const isOffline = ref(
    typeof navigator !== "undefined" ? !navigator.onLine : false,
  );
  /** 当前 SSE 实时推送连接是否已建立 */
  const sseConnected = ref(false);
  /** SSE 断线后的兜底轮询定时器句柄 */
  let pollTimer: number | undefined;
  /** 当前 SSE 取消订阅函数 */
  let offSse: (() => void) | undefined;
  /** 已观测到的最新库存版本号，用于识别断档补拉 */
  let lastKnownStockVersion = 0;
  let streamGeneration = 0;

  /**
   * 绑定指定场次的库存实时 SSE 推送流并处理断档刷新与被抢提示。
   *
   * @param showId 场次唯一标识
   */
  function bindInventoryStream(showId: string): void {
    const generation = ++streamGeneration;
    offSse?.();
    offSse = undefined;
    sseConnected.value = false;
    lastKnownStockVersion = 0;
    if (!options.store.api.subscribeInventory) return;
    offSse = options.store.api.subscribeInventory(
      showId,
      (event) => {
        if (generation !== streamGeneration || showId !== options.showId.value) return;
        const prevVersion = lastKnownStockVersion;
        if (prevVersion && event.stockVersion <= prevVersion) return;
        if (event.stockVersion > lastKnownStockVersion) {
          lastKnownStockVersion = event.stockVersion;
        }
        const cartIds = new Set(options.store.cart.map((item) => item.placeId));
        const hitSelected =
          (event.action === "LOCKED" || event.action === "SOLD") &&
          event.placeIds.some((id) => cartIds.has(id));
        const versionGap =
          prevVersion > 0 && event.stockVersion > prevVersion + 1;
        if (hitSelected || versionGap || event.placeIds.length > 0) {
          void options.store.refreshInventory().then(() => {
            if (generation === streamGeneration && hitSelected) {
              showToast("您选中的部分座位刚被他人抢走，请移除或重选");
            }
          });
        }
      },
      (connected) => {
        if (generation !== streamGeneration) return;
        if (connected && !sseConnected.value) void options.store.refreshInventory();
        sseConnected.value = connected;
      },
    );
  }

  /**
   * 页面切回前台时主动刷新库存快照。
   */
  function handleVisibility(): void {
    if (document.visibilityState === "visible") {
      void options.store.refreshInventory();
    }
  }

  /**
   * 网络恢复时重置离线标记、刷新库存并重新订阅 SSE。
   */
  function handleOnline(): void {
    isOffline.value = false;
    void options.store.refreshInventory();
    bindInventoryStream(options.showId.value);
    showToast("网络已恢复，正在同步余票");
  }

  /**
   * 网络断开时更新离线标记并重置 SSE 状态。
   */
  function handleOffline(): void {
    isOffline.value = true;
    sseConnected.value = false;
  }

  watch(
    options.showId,
    (id) => {
      bindInventoryStream(id);
    },
    { immediate: true },
  );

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
        void options.store.refreshInventory();
      }
    }, 15000);
  });

  onBeforeUnmount(() => {
    document.removeEventListener("visibilitychange", handleVisibility);
    window.removeEventListener("online", handleOnline);
    window.removeEventListener("offline", handleOffline);
    streamGeneration++;
    offSse?.();
    if (pollTimer) clearInterval(pollTimer);
  });

  return {
    isOffline,
    sseConnected,
  };
}
