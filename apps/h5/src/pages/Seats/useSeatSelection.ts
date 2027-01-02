import { ref, watch, type ComputedRef, type Ref } from "vue";
import type { Router } from "vue-router";
import { showConfirmDialog, showDialog, showToast } from "vant";
import type { useBuyerStore } from "../../session/useBuyer";
import { countAccessible, quoteGroup } from "../../domain/cart";
import type { PlaceRecord, ZoneSummary } from "../../domain/places";
import {
  formatCents,
  priceOptions,
  type ResolvedTicketOption,
} from "../../domain/pricing";
import type { ViewportSnapshot } from "../../map/port";
import { resolveOneTapZoomTarget } from "../../map/viewport";

/** 购票会话 Store 实例类型 */
type BuyerStore = ReturnType<typeof useBuyerStore>;

/** 座位图组件实例所需控制接口 */
export interface SeatMapController {
  /** 聚焦到指定席位或站区 */
  focus: (placeId: string) => void;
  /** 按目标屏幕像素间距缩放至指定点 */
  zoomToSeatSize: (
    targetSeatPx: number,
    minZoomPct: number,
    clientPoint?: { clientX: number; clientY: number },
  ) => void;
}

/** 选座交互组合式逻辑依赖参数 */
export interface UseSeatSelectionOptions {
  /** 购票会话 Store */
  store: BuyerStore;
  /** 路由实例 */
  router: Router;
  /** 当前路由场次 ID */
  showIdParam: ComputedRef<string>;
  /** 座位图组件引用 */
  seatMapRef: Ref<SeatMapController | null>;
  /** 地图是否已完成挂载就绪 */
  mapReady: Ref<boolean>;
  /** 当前地图缩放百分比 */
  mapZoomPct: Ref<number>;
  /** 最新视口快照 */
  viewportSnapshot: Ref<ViewportSnapshot | null>;
}

/**
 * 封装选座页的交互编排逻辑：席位点选、整组专售与无障碍配对确认、票种弹窗、
 * 看台钻取、定位聚焦、双级点击放大、连座推荐与锁座结算跳页。
 *
 * @param options 页面状态引用与路由依赖
 * @returns 弹窗状态与全部交互事件处理器
 */
export function useSeatSelection(options: UseSeatSelectionOptions) {
  const {
    store,
    router,
    showIdParam,
    seatMapRef,
    mapReady,
    mapZoomPct,
    viewportSnapshot,
  } = options;

  /** 等待地图就绪后自动聚焦的目标席位 ID */
  const pendingFocusSeatId = ref<string | null>(null);
  /** 结算锁座提交中状态 */
  const checkingOut = ref(false);
  /** 票种/数量选择底部弹窗显隐状态 */
  const sheetOpen = ref(false);
  /** 当前打开票种弹窗的目标席位或站区 */
  const sheetPlace = ref<PlaceRecord | null>(null);
  /** 当前票种弹窗可选票种列表 */
  const sheetOptions = ref<ResolvedTicketOption[]>([]);
  /** 票种弹窗初始数量 */
  const sheetInitialQty = ref(1);
  /** 票种弹窗初始选中票种 ID */
  const sheetInitialTicketId = ref<string | undefined>(undefined);
  /** 用户上一次确认选用的票种偏好 ID */
  const lastTicketId = ref<string | undefined>(undefined);

  watch(showIdParam, () => {
    lastTicketId.value = undefined;
    sheetOpen.value = false;
    sheetPlace.value = null;
  });

  /**
   * 处理用户在地图或列表中点选座位/站区的交互。
   *
   * @param placeId 席位或站区 ID
   */
  async function handlePlacePick(placeId: string): Promise<void> {
    if (!store.places || !store.show) return;
    const place = store.places.byId.get(placeId);
    if (!place) return;

    const existing = store.cart.find((c) => c.placeId === placeId);
    if (existing && place.kind === "seat") {
      store.removeItem(placeId);
      return;
    }

    if (place.disabled) {
      const tagText = place.tags?.length ? `（${place.tags.join("、")}）` : "";
      showToast(`该座位已禁用${tagText}`);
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

    const group = store.show.saleGroups?.find((g) => g.members.includes(placeId));
    if (group) {
      const show = store.show;
      const quote = () =>
        quoteGroup(
          group.members,
          store.cart,
          store.places!,
          show,
          store.inventoryMap,
          lastTicketId.value,
        );
      const proposal = quote();
      if (proposal.items) {
        let single = false;
        try {
          await showConfirmDialog({
            title: group.name,
            message:
              group.members.length +
              " 座合计 " +
              formatCents(proposal.price) +
              "，按各座票价结算",
            confirmButtonText: "整组加入",
            cancelButtonText: group.mode === "mixed" ? "只选此座" : "取消",
            closeOnClickOverlay: false,
          });
        } catch (action) {
          if (group.mode !== "mixed" || action !== "cancel") return;
          single = true;
        }
        if (store.show !== show || !store.places) return;
        if (!single) {
          const latest = quote();
          if (!latest.items || latest.price !== proposal.price) {
            showToast(latest.error || "票价已变化，请重新选择");
            return;
          }
          store.cart = latest.items;
          return;
        }
      } else if (group.mode === "whole") {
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

    if (
      store.priceFilter !== "all" &&
      place.styleId !== store.priceFilter &&
      !existing
    ) {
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
    }
  }

  /**
   * 确认将选定票种与数量加入或更新至购物车。
   */
  function handleTicketConfirm(
    placeId: string,
    ticketId: string,
    qty: number,
  ): void {
    const res = store.addOrUpdateItem(placeId, ticketId, qty);
    if (res.ok) lastTicketId.value = ticketId;
    if (!res.ok) {
      showToast(res.reason || "操作失败");
    }
  }

  /**
   * 打开票种切换弹层以更换已选座位的票种。
   */
  function handleSwitchTicket(placeId: string, currentTicketId: string): void {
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
   */
  function handleZoneSelect(zone: ZoneSummary): void {
    if (zone.kind === "standing") {
      const rem = store.inventoryMap.get(zone.entityId)?.remaining ?? 0;
      if (rem <= 0) {
        showToast(`${zone.name} 已售罄`);
        return;
      }
      void handlePlacePick(zone.entityId);
      return;
    }
    const seats = store.places?.seatsByEntity.get(zone.entityId) ?? [];
    const hasAvail = seats.some(
      (s) => !s.disabled && store.inventoryMap.get(s.id)?.status === "AVAILABLE",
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
   * 标记座位图查看器已完成挂载就绪并消费待聚焦席位。
   */
  function handleMapReady(): void {
    mapReady.value = true;
    if (pendingFocusSeatId.value) {
      seatMapRef.value?.focus(pendingFocusSeatId.value);
      pendingFocusSeatId.value = null;
    }
  }

  /**
   * 将地图视口定位并聚焦到指定已选座位。
   */
  function handleLocateSeat(placeId: string): void {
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
   * 一次点击自动适配到最佳选座尺度：按真实座位屏幕像素间距一步放大至 ≥ 36px，
   * 避免概览模式下需要两轮点击才能达到适合拇指点选的大小。
   */
  function handleCanvasTap(point: { clientX: number; clientY: number }): void {
    if (!mapReady.value) return;
    const seatPx = viewportSnapshot.value?.seatPx ?? 0;
    const target = resolveOneTapZoomTarget(mapZoomPct.value, seatPx);
    if (target) {
      seatMapRef.value?.zoomToSeatSize(
        target.targetSeatPx,
        target.minZoomPct,
        point,
      );
    }
  }

  /**
   * 发起锁座校验并在成功后跳转至订单确认页。
   */
  async function handleCheckout(): Promise<void> {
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
   */
  function handleRecommend(count: number): void {
    const res = store.recommendContiguous(
      count,
      lastTicketId.value,
      store.priceFilter,
    );
    if (!res.ok) {
      showToast(res.reason || "暂无合适连座");
      return;
    }
    if (res.firstPlaceId) {
      handleLocateSeat(res.firstPlaceId);
    }
    if (
      lastTicketId.value &&
      store.cart.some((i) => i.ticketId !== lastTicketId.value)
    ) {
      showToast("偏好票种不可用或余量不足，已搭配其他票种，请核对金额");
    } else {
      showToast({ message: `已为您优选 ${count} 连座`, position: "top" });
    }
  }

  return {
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
  };
}
