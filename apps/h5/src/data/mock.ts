import { incompleteGroup, groupIssue, orphanChecker, wholeSeatIds } from "@ep/scenarios/performance";
import { readPlan, type Plan } from "@itagan/venue-engine";
import { buildPlaceIndex } from "../domain/places";
import { resolveUnitCents } from "../domain/pricing";
import { countAccessible, validateCheckoutPairing, type PlaceInventory } from "../domain/cart";
import {
  buildCustomCatalogFromPlan,
  createDemoCatalogs,
  type DemoCatalog,
  type SeriesSummary,
  type ShowSummary,
} from "../fixtures/demos";
import {
  BuyerApiError,
  type BuyerApi,
  type CatalogSnapshot,
  type InventoryPushEvent,
  type InventorySnapshot,
  type LockItem,
  type LockReceipt,
  type OrderAttendee,
  type OrderReceipt,
} from "./buyer-api";
import { clearDocumentCache, normalizeCatalog, normalizeInventory } from "./normalize";
import { findStandingOverlaps, type PcH5Bundle, type PcShowInput } from "./bundle";

interface StoredLock extends LockReceipt {
  expiresAtMs: number;
  consumed: boolean;
}

export interface MockOptions {
  lockTtlMs?: number;
  now?: () => number;
}

/**
 * 创建内存态 H5 观众端 Mock `BuyerApi`，完整模拟锁座超时、幂等键重放、
 * 防孤座/无障碍配对校验、票种限量与 SSE 库存推送事件。
 *
 * @param options 可选锁座 TTL 与自定义时钟
 * @returns `BuyerApi` 实现及演示辅助方法（模拟抢座/过期/重置/导入自定义场馆）
 */
export function createMockBuyerApi(options: MockOptions = {}): BuyerApi & {
  simulateClaimSeats(showId: string, placeIds: string[]): void;
  simulateExpireLock(lockId: string): void;
  simulateReset(): void;
  importCustomPlan(planJson: string): {
    showId: string;
    title: string;
    seatCount: number;
    standingCount: number;
    overlapWarnings: string[];
  };
} {
  const lockTtlMs = options.lockTtlMs ?? 15 * 60 * 1000;
  const now = options.now ?? (() => Date.now());

  let catalogs = createDemoCatalogs();
  let stockVersions = new Map<string, number>();
  let inventories = new Map<string, Map<string, PlaceInventory>>();
  let locks = new Map<string, StoredLock>();
  let orders = new Map<string, OrderReceipt>();
  let idempotency = new Map<string, { payloadHash: string; result: unknown }>();
  const eventListeners = new Map<string, Set<(event: InventoryPushEvent) => void>>();

  /**
   * 向已订阅指定场次的 SSE 监听器广播库存变更事件。
   */
  function emitInventory(
    showId: string,
    action: InventoryPushEvent["action"],
    stockVersion: number,
    placeIds: string[],
  ) {
    const set = eventListeners.get(showId);
    if (!set || set.size === 0) return;
    const ev: InventoryPushEvent = {
      showId,
      stockVersion,
      action,
      placeIds,
      at: new Date(now()).toISOString(),
    };
    for (const fn of set) fn(ev);
  }

  /**
   * 初始化或重置全部演示场次目录、库存版本、锁座、订单与幂等记录。
   */
  function initState() {
    catalogs = createDemoCatalogs();
    stockVersions = new Map();
    inventories = new Map();
    locks = new Map();
    orders = new Map();
    idempotency = new Map();
    for (const [showId, cat] of catalogs.entries()) {
      stockVersions.set(showId, cat.initialStockVersion);
      inventories.set(
        showId,
        new Map(cat.initialInventory.map((p) => [p.placeId, { ...p }])),
      );
    }
  }
  initState();

  /**
   * 扫描并释放所有已到期且未转单的锁座记录。
   */
  function sweepExpiredLocks() {
    const t = now();
    for (const lock of locks.values()) {
      if (!lock.consumed && lock.expiresAtMs <= t) {
        releaseLockInternal(lock);
      }
    }
  }

  /**
   * 内部释放单条锁座并恢复对应座位状态或站立区余量。
   * 物理禁用座位不会恢复为 AVAILABLE。
   */
  function releaseLockInternal(lock: StoredLock) {
    const inv = inventories.get(lock.showId);
    if (!inv) return;
    const cat = catalogs.get(lock.showId);
    const disabledIds = new Set<string>();
    if (cat) {
      for (const s of buildPlaceIndex(readPlan(cat.plan).document).byId.values()) {
        if (s.disabled) disabledIds.add(s.placeId);
      }
    }
    let changed = false;
    for (const item of lock.items) {
      const p = inv.get(item.placeId);
      if (!p) continue;
      if (p.remaining !== undefined) {
        p.remaining += item.qty;
        changed = true;
      } else if (p.status === "LOCKED") {
        p.status = disabledIds.has(item.placeId) ? "UNAVAILABLE" : "AVAILABLE";
        changed = true;
      }
    }
    if (changed) {
      stockVersions.set(lock.showId, (stockVersions.get(lock.showId) ?? 1) + 1);
    }
    locks.delete(lock.lockId);
  }

  /**
   * 获取场次目录记录；不存在时抛出 404 `BuyerApiError`。
   */
  function getCatalogOrThrow(showId: string): DemoCatalog {
    const cat = catalogs.get(showId);
    if (!cat) {
      throw new BuyerApiError(404, "NOT_FOUND", `场次 ${showId} 不存在`);
    }
    return cat;
  }

  /**
   * 将场次目录记录转换为列表摘要对象。
   */
  function toSummary(cat: DemoCatalog): ShowSummary {
    return {
      id: cat.show.id,
      planId: cat.show.planId,
      seriesId: cat.show.seriesId,
      city: cat.show.city,
      venueId: cat.show.venueId,
      name: cat.show.name,
      title: cat.show.title,
      venueName: cat.show.venueName,
      startsAt: cat.show.startsAt,
      timeZone: cat.show.timeZone,
      statusLabel: cat.show.id.endsWith("-2") ? "仅剩少量" : "热卖中",
      revision: cat.revision,
    };
  }

  /**
   * 查询指定座位图关联的全部演示场次摘要。
   */
  async function listShows(planId: string, signal?: AbortSignal): Promise<ShowSummary[]> {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const list: ShowSummary[] = [];
    for (const cat of catalogs.values()) {
      if (planId && cat.show.planId !== planId) continue;
      list.push(toSummary(cat));
    }
    return list;
  }

  /**
   * 按巡演系列 ID 查询所属城市及排序后的场次列表。
   */
  async function listSeriesShows(
    seriesId: string,
    signal?: AbortSignal,
    city?: string,
  ): Promise<{ series: SeriesSummary; items: ShowSummary[] }> {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const all: ShowSummary[] = [];
    const citySet = new Set<string>();
    for (const cat of catalogs.values()) {
      if (cat.show.seriesId !== seriesId) continue;
      if (cat.show.city) citySet.add(cat.show.city);
      all.push(toSummary(cat));
    }
    if (!all.length) {
      throw new BuyerApiError(404, "NOT_FOUND", `巡演 ${seriesId} 不存在`);
    }
    const items = city ? all.filter((s) => s.city === city) : all;
    items.sort((a, b) => (a.startsAt ?? "").localeCompare(b.startsAt ?? "") || a.id.localeCompare(b.id));
    return {
      series: {
        id: seriesId,
        title: all[0].title,
        subtitle: "多城市巡回演出 · 跨城自动切换场馆底图",
        cities: [...citySet],
      },
      items,
    };
  }

  /**
   * 获取指定场次的标准化目录快照（含渲染文档与票务配置）。
   */
  async function getCatalog(showId: string, signal?: AbortSignal): Promise<CatalogSnapshot> {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const cat = getCatalogOrThrow(showId);
    return normalizeCatalog(
      { revision: cat.revision, map: cat.plan, show: cat.show },
      showId,
    );
  }

  /**
   * 计算各限量票种在当前有效锁座与已成交订单扣减后的剩余配额。
   */
  function remainingTickets(showId: string) {
    const cat = getCatalogOrThrow(showId);
    const remaining = Object.fromEntries(cat.show.tickets
      .filter(t => t.quota != null).map(t => [t.id, t.quota!]));
    if (!Object.keys(remaining).length) return remaining;
    // The mock retains consumed locks as receipts and removes expired/released locks.
    for (const lock of locks.values()) {
      if (lock.showId !== showId || lock.revision !== cat.revision) continue;
      for (const item of lock.items)
        if (Object.hasOwn(remaining, item.ticketId)) remaining[item.ticketId] -= item.qty;
    }
    return remaining;
  }

  /**
   * 拉取指定场次清理过期锁座后的最新库存快照。
   */
  async function getInventory(showId: string, signal?: AbortSignal): Promise<InventorySnapshot> {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    sweepExpiredLocks();
    const cat = getCatalogOrThrow(showId);
    const inv = inventories.get(showId)!;
    return normalizeInventory(
      {
        revision: cat.revision,
        stockVersion: stockVersions.get(showId) ?? cat.initialStockVersion,
        ticketRemaining: remainingTickets(showId),
        places: Array.from(inv.values()).map((p) => ({ ...p })),
      },
      showId,
    );
  }

  /**
   * 原子校验并创建锁座单（支持幂等键重放、套票/配对/防孤座及票种限量检查）。
   */
  async function createLock(
    showId: string,
    input: {
      revision: number;
      items: { placeId: string; ticketId: string; qty: number }[];
      idempotencyKey: string;
    },
    signal?: AbortSignal,
  ): Promise<LockReceipt> {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    sweepExpiredLocks();

    const idemKey = `lock:${showId}:${input.idempotencyKey}`;
    const payloadHash = JSON.stringify({ revision: input.revision, items: input.items });
    const cached = idempotency.get(idemKey);
    if (cached) {
      if (cached.payloadHash !== payloadHash) {
        throw new BuyerApiError(409, "IDEMPOTENCY_CONFLICT", "幂等键与请求内容不匹配");
      }
      return cached.result as LockReceipt;
    }

    const cat = getCatalogOrThrow(showId);
    if (input.revision !== cat.revision) {
      throw new BuyerApiError(409, "REVISION_CONFLICT", "场次座位配置已更新，请重新核对", {
        currentRevision: cat.revision,
      });
    }
    if (!input.items.length) {
      throw new BuyerApiError(422, "VALIDATION_FAILED", "请至少选择一个座位");
    }

    const catalogSnap = await getCatalog(showId);
    // Re-check idempotency after async boundary to match atomic DB lock semantics
    const cachedAfterAwait = idempotency.get(idemKey);
    if (cachedAfterAwait) {
      if (cachedAfterAwait.payloadHash !== payloadHash) {
        throw new BuyerApiError(409, "IDEMPOTENCY_CONFLICT", "幂等键与请求内容不匹配");
      }
      return cachedAfterAwait.result as LockReceipt;
    }
    const places = buildPlaceIndex(catalogSnap.document);
    const inv = inventories.get(showId)!;

    // Validate limits & accessible pairing
    const incomplete = incompleteGroup(cat.show.saleGroups,input.items.map(i=>i.placeId));
    if (incomplete) throw new BuyerApiError(422,"VALIDATION_FAILED",incomplete);
    const requested = new Map<string,number>();
    for (const i of input.items) {
      if(!Number.isSafeInteger(i.qty)||i.qty<1) throw new BuyerApiError(422,"VALIDATION_FAILED","数量无效");
      requested.set(i.placeId,(requested.get(i.placeId)??0)+i.qty);
    }
    const totalQty = input.items.reduce((s, it) => s + it.qty, 0);
    if (cat.show.limit !== null && totalQty > cat.show.limit) {
      throw new BuyerApiError(422, "LIMIT_EXCEEDED", `每单最多限购 ${cat.show.limit} 张`);
    }

    const { wheelchair, companion } = countAccessible(
      input.items.map((it) => ({
        placeId: it.placeId,
        kind: places.byId.get(it.placeId)?.kind ?? "seat",
        ticketId: it.ticketId,
        qty: it.qty,
      })),
      places,
    );
    if (companion > wheelchair) {
      throw new BuyerApiError(422, "COMPANION_REQUIRED", "陪同座数量不能超过轮椅席位");
    }

    const conflictIds: string[] = [];
    const lockItems: LockItem[] = [];
    let subtotalCents = 0;

    for (const reqItem of input.items) {
      const place = places.byId.get(reqItem.placeId);
      const pInv = inv.get(reqItem.placeId);
      if (!place || place.disabled || !pInv || pInv.status !== "AVAILABLE") {
        conflictIds.push(reqItem.placeId);
        continue;
      }
      if (place.kind === "standing") {
        const rem = pInv.remaining ?? place.capacity;
        if (requested.get(reqItem.placeId)! > rem) {
          conflictIds.push(reqItem.placeId);
          continue;
        }
      } else if (requested.get(reqItem.placeId)! !== 1) {
        throw new BuyerApiError(422, "VALIDATION_FAILED", "指定座数量必须为 1");
      }
      const unitCents = resolveUnitCents(cat.show, place.styleId, reqItem.ticketId);
      if (unitCents === null) {
        throw new BuyerApiError(422, "VALIDATION_FAILED", "所选票种无效");
      }
      const lineCents = unitCents * reqItem.qty;
      subtotalCents += lineCents;
      lockItems.push({
        placeId: reqItem.placeId,
        ticketId: reqItem.ticketId,
        qty: reqItem.qty,
        unitCents,
        lineCents,
      });
    }

    if (conflictIds.length > 0) {
      throw new BuyerApiError(409, "SEAT_UNAVAILABLE", "部分座位已被抢占或余票不足", {
        placeIds: conflictIds,
      });
    }

    const cart = input.items.map(item => ({
      ...item, kind: places.byId.get(item.placeId)!.kind,
    }));
    const issue = validateCheckoutPairing(cart, places, cat.show, inv);
    if (issue) throw new BuyerApiError(422, "ORPHAN_SEAT", issue);
    const remaining = remainingTickets(showId);
    for (const t of cat.show.tickets) {
      const n = cart.filter(i=>i.ticketId===t.id).reduce((sum,i)=>sum+i.qty,0);
      if(n>Math.min(t.perOrder??Infinity,t.quota??Infinity))
        throw new BuyerApiError(422, "LIMIT_EXCEEDED", t.name+" 超过可购数量");
      if (t.quota != null && n > remaining[t.id])
        throw new BuyerApiError(409, "TICKET_QUOTA_EXHAUSTED", t.name + " 剩余配额不足", {
          placeIds: cart.filter(i => i.ticketId === t.id).map(i => i.placeId),
        });
    }

    // Apply lock mutations atomically
    for (const li of lockItems) {
      const pInv = inv.get(li.placeId)!;
      if (pInv.remaining !== undefined) {
        pInv.remaining -= li.qty;
      } else {
        pInv.status = "LOCKED";
      }
    }

    const nextVer = (stockVersions.get(showId) ?? 1) + 1;
    stockVersions.set(showId, nextVer);

    const t = now();
    const expiresAtMs = t + lockTtlMs;
    const lockId = `lk-${Math.random().toString(36).slice(2, 8)}`;
    const receipt: StoredLock = {
      lockId,
      showId,
      revision: cat.revision,
      stockVersion: nextVer,
      items: lockItems,
      subtotalCents,
      serverTime: new Date(t).toISOString(),
      expiresAt: new Date(expiresAtMs).toISOString(),
      expiresAtMs,
      consumed: false,
    };
    locks.set(lockId, receipt);
    idempotency.set(idemKey, { payloadHash, result: receipt });
    return receipt;
  }

  /**
   * 查询指定锁座单当前状态与服务端相对时钟。
   */
  async function getLock(showId: string, lockId: string): Promise<LockReceipt> {
    sweepExpiredLocks();
    const lock = locks.get(lockId);
    if (!lock || lock.showId !== showId) {
      throw new BuyerApiError(410, "LOCK_EXPIRED", "锁座已过期或已释放");
    }
    if (lock.consumed) {
      throw new BuyerApiError(409, "LOCK_CONSUMED", "该锁座单已提交生成订单");
    }
    return {
      ...lock,
      serverTime: new Date(now()).toISOString(),
    };
  }

  /**
   * 主动释放未转单的锁座单。
   */
  async function releaseLock(showId: string, lockId: string): Promise<void> {
    const lock = locks.get(lockId);
    if (!lock || lock.showId !== showId || lock.consumed) return;
    releaseLockInternal(lock);
  }

  /**
   * 将有效锁座单核销为模拟订单（支持幂等键重放与附加项计费）。
   */
  async function createOrder(
    showId: string,
    input: {
      lockId: string;
      extraQty: number;
      attendees?: OrderAttendee[];
      idempotencyKey: string;
    },
    signal?: AbortSignal,
  ): Promise<OrderReceipt> {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    sweepExpiredLocks();

    const idemKey = `order:${showId}:${input.idempotencyKey}`;
    const payloadHash = JSON.stringify({
      lockId: input.lockId,
      extraQty: input.extraQty,
      ...(input.attendees?.length ? { attendees: input.attendees } : {}),
    });
    const cached = idempotency.get(idemKey);
    if (cached) {
      if (cached.payloadHash !== payloadHash) {
        throw new BuyerApiError(409, "IDEMPOTENCY_CONFLICT", "订单幂等键冲突");
      }
      return cached.result as OrderReceipt;
    }

    const lock = locks.get(input.lockId);
    if (!lock || lock.showId !== showId) {
      throw new BuyerApiError(410, "LOCK_EXPIRED", "锁座已过期，请重新选座");
    }
    if (lock.consumed) {
      throw new BuyerApiError(409, "LOCK_CONSUMED", "该锁座单已下单，请勿重复提交");
    }

    const cat = getCatalogOrThrow(showId);
    if (cat.show.requireRealName) {
      const totalQty = lock.items.reduce((s, it) => s + it.qty, 0);
      if (!input.attendees || input.attendees.length !== totalQty) {
        throw new BuyerApiError(
          422,
          "REAL_NAME_REQUIRED",
          `本场为实名制观演（一票一证），需选满 ${totalQty} 位观演人`,
        );
      }
      const seen = new Set<string>();
      for (const att of input.attendees) {
        const key = att.idNo.trim().toUpperCase();
        if (!att.name.trim() || key.length < 4) {
          throw new BuyerApiError(422, "REAL_NAME_REQUIRED", "观演人姓名或证件号无效");
        }
        if (seen.has(key)) {
          throw new BuyerApiError(422, "DUPLICATE_ATTENDEE", `同一订单内证件号不能重复（${att.idNo}）`);
        }
        seen.add(key);
      }
      for (const existingOrd of orders.values()) {
        if (existingOrd.showId !== showId || !existingOrd.attendees) continue;
        for (const prev of existingOrd.attendees) {
          const prevKey = prev.idNo.trim().toUpperCase();
          if (seen.has(prevKey)) {
            throw new BuyerApiError(409, "DUPLICATE_ATTENDEE", `证件 ${prev.idNo} 在本场已有出票记录`);
          }
        }
      }
    }

    const inv = inventories.get(showId)!;
    for (const item of lock.items) {
      const pInv = inv.get(item.placeId);
      if (pInv && pInv.remaining === undefined) {
        pInv.status = "SOLD";
      }
    }
    lock.consumed = true;
    const nextVer = (stockVersions.get(showId) ?? 1) + 1;
    stockVersions.set(showId, nextVer);

    const extraUnit = cat.show.extra?.priceCents ?? 0;
    const extraCents = Math.max(0, input.extraQty) * extraUnit;
    const orderId = `ORD-SIM-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    const receipt: OrderReceipt = {
      orderId,
      showId,
      lockId: lock.lockId,
      revision: lock.revision,
      version: 1,
      items: lock.items,
      ...(input.attendees?.length ? { attendees: input.attendees } : {}),
      extraQty: input.extraQty,
      extraCents,
      totalCents: lock.subtotalCents + extraCents,
      createdAt: new Date(now()).toISOString(),
      simulated: true,
    };
    orders.set(orderId, receipt);
    idempotency.set(idemKey, { payloadHash, result: receipt });
    emitInventory(
      showId,
      "SOLD",
      nextVer,
      lock.items.map((it) => it.placeId),
    );
    return receipt;
  }

  /**
   * 原子执行开演前同价位区自助换座。
   */
  async function moveSeat(
    showId: string,
    orderId: string,
    input: {
      orderVersion: number;
      fromPlaceId: string;
      toPlaceId: string;
      idempotencyKey: string;
    },
    signal?: AbortSignal,
  ): Promise<OrderReceipt> {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    sweepExpiredLocks();

    const idemKey = `move:${showId}:${orderId}:${input.idempotencyKey}`;
    const payloadHash = JSON.stringify({
      orderVersion: input.orderVersion,
      fromPlaceId: input.fromPlaceId,
      toPlaceId: input.toPlaceId,
    });
    const cached = idempotency.get(idemKey);
    if (cached) {
      if (cached.payloadHash !== payloadHash) {
        throw new BuyerApiError(409, "IDEMPOTENCY_CONFLICT", "换座幂等键冲突");
      }
      return cached.result as OrderReceipt;
    }

    const cat = getCatalogOrThrow(showId);
    if (!cat.show.allowMove) {
      throw new BuyerApiError(422, "MOVE_NOT_ALLOWED", "本场未开启开演前自助换座");
    }
    if (cat.show.startsAt) {
      const startMs = Date.parse(cat.show.startsAt);
      if (!Number.isNaN(startMs) && startMs <= now()) {
        throw new BuyerApiError(422, "MOVE_NOT_ALLOWED", "场次已开演，无法自助换座");
      }
    }

    const ord = orders.get(orderId);
    if (!ord || ord.showId !== showId) {
      throw new BuyerApiError(404, "NOT_FOUND", "订单不存在");
    }
    if (ord.version !== input.orderVersion) {
      throw new BuyerApiError(409, "REVISION_CONFLICT", "订单已变更，请刷新重试");
    }
    if (input.fromPlaceId === input.toPlaceId) {
      throw new BuyerApiError(422, "VALIDATION_FAILED", "请选择不同的目标座位");
    }

    const whole = wholeSeatIds(cat.show.saleGroups);
    if (whole.has(input.fromPlaceId) || whole.has(input.toPlaceId)) {
      throw new BuyerApiError(422, "VALIDATION_FAILED", "整组专售/情侣座位不支持单座更换");
    }

    const catalogSnap = await getCatalog(showId);
    const places = buildPlaceIndex(catalogSnap.document);
    const inv = inventories.get(showId)!;
    const fromSeat = places.byId.get(input.fromPlaceId);
    const toSeat = places.byId.get(input.toPlaceId);
    const lineIdx = ord.items.findIndex((it) => it.placeId === input.fromPlaceId);
    if (
      lineIdx < 0 ||
      !fromSeat ||
      !toSeat ||
      fromSeat.kind !== "seat" ||
      toSeat.kind !== "seat" ||
      fromSeat.styleId !== toSeat.styleId ||
      fromSeat.accessible !== toSeat.accessible ||
      fromSeat.companion !== toSeat.companion
    ) {
      throw new BuyerApiError(422, "VALIDATION_FAILED", "请选择同价位区、同类型的空闲座位");
    }

    if (toSeat.disabled) {
      throw new BuyerApiError(409, "SEAT_UNAVAILABLE", "目标座位已物理禁用，无法换入", {
        placeIds: [input.toPlaceId],
      });
    }

    const toInv = inv.get(input.toPlaceId);
    if (!toInv || toInv.status !== "AVAILABLE") {
      throw new BuyerApiError(409, "SEAT_UNAVAILABLE", "目标座位刚被抢占，请重新选择", {
        placeIds: [input.toPlaceId],
      });
    }

    if (cat.show.preventSingles) {
      const candidateSeats = [...places.byId.values()]
        .filter((p) => {
          if (
            p.kind !== "seat" ||
            p.disabled ||
            whole.has(p.placeId) ||
            p.accessible ||
            p.companion
          ) {
            return false;
          }
          if (p.placeId === input.fromPlaceId) return true;
          return inv.get(p.placeId)?.status === "AVAILABLE";
        })
        .map((p) => ({
          id: p.placeId,
          index: p.floorId,
          block: p.entityId,
          row: p.rowIndex ?? p.rowLabel,
          col: p.columnIndex ?? NaN,
          band: p.styleId,
          aisle: p.aisleBefore,
        }));
      if (orphanChecker(candidateSeats)([input.toPlaceId])) {
        throw new BuyerApiError(422, "ORPHAN_SEAT", "换到该位置会留下单个空座，请选择相邻座位");
      }
    }

    const fromInv = inv.get(input.fromPlaceId);
    if (fromInv) {
      fromInv.status = fromSeat.disabled ? "UNAVAILABLE" : "AVAILABLE";
    }
    toInv.status = "SOLD";

    const nextItems = ord.items.map((it, idx) =>
      idx === lineIdx ? { ...it, placeId: input.toPlaceId } : it,
    );
    const nextVer = (stockVersions.get(showId) ?? 1) + 1;
    stockVersions.set(showId, nextVer);
    const updated: OrderReceipt = {
      ...ord,
      version: ord.version + 1,
      items: nextItems,
    };
    orders.set(orderId, updated);
    idempotency.set(idemKey, { payloadHash, result: updated });
    emitInventory(showId, "RELEASED", nextVer, [input.fromPlaceId]);
    emitInventory(showId, "SOLD", nextVer, [input.toPlaceId]);
    return updated;
  }

  /**
   * 按订单 ID 查询已生成的模拟订单回执。
   */
  async function getOrder(showId: string, orderId: string): Promise<OrderReceipt> {
    const ord = orders.get(orderId);
    if (!ord || ord.showId !== showId) {
      throw new BuyerApiError(404, "NOT_FOUND", "模拟订单不存在");
    }
    return ord;
  }

  return {
    mode: "mock",
    listShows,
    listSeriesShows,
    getCatalog,
    getInventory,
    createLock,
    getLock,
    releaseLock,
    createOrder,
    getOrder,
    moveSeat,
    simulateClaimSeats(showId: string, placeIds: string[]) {
      const inv = inventories.get(showId);
      if (!inv) return;
      for (const id of placeIds) {
        const p = inv.get(id);
        if (p) p.status = "SOLD";
      }
      const nextVer = (stockVersions.get(showId) ?? 1) + 1;
      stockVersions.set(showId, nextVer);
      emitInventory(showId, "SOLD", nextVer, placeIds);
    },
    subscribeInventory(showId, onEvent, onStatus) {
      let set = eventListeners.get(showId);
      if (!set) {
        set = new Set();
        eventListeners.set(showId, set);
      }
      set.add(onEvent);
      onStatus?.(true);
      return () => {
        const current = eventListeners.get(showId);
        if (current) {
          current.delete(onEvent);
          if (current.size === 0) eventListeners.delete(showId);
        }
        onStatus?.(false);
      };
    },
    simulateExpireLock(lockId: string) {
      const lock = locks.get(lockId);
      if (lock && !lock.consumed) {
        releaseLockInternal(lock);
      }
    },
    simulateReset: initState,
    importCustomPlan(rawJson: string) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawJson);
      } catch {
        throw new Error("JSON 解析失败，请检查粘贴内容是否为合法的 JSON");
      }

      let plan: Plan;
      let pcShow: PcShowInput | undefined;
      let pcHolds: PcH5Bundle["holds"];
      if (
        typeof parsed === "object" &&
        parsed !== null &&
        (parsed as PcH5Bundle).schema === "ep-pc-h5-v1" &&
        (parsed as PcH5Bundle).plan
      ) {
        plan = (parsed as PcH5Bundle).plan;
        pcShow = (parsed as PcH5Bundle).show;
        pcHolds = (parsed as PcH5Bundle).holds;
      } else {
        plan = parsed as Plan;
      }

      const imported = readPlan(plan);
      plan = imported.plan;
      const doc = imported.document;
      const issue=groupIssue(pcShow?.saleGroups,doc.seats.map(s=>s.id),pcShow?.limit??null);
      if(issue) throw new Error(issue);
      const overlapWarnings = findStandingOverlaps(plan);
      const prevRev = catalogs.get("pc-custom")?.revision ?? 0;
      const nextCat = buildCustomCatalogFromPlan(
        plan,
        "pc-custom",
        prevRev + 1,
        pcShow,
        pcHolds,
      );
      catalogs.set("pc-custom", nextCat);
      stockVersions.set("pc-custom", nextCat.initialStockVersion);
      inventories.set(
        "pc-custom",
        new Map(nextCat.initialInventory.map((p) => [p.placeId, { ...p }])),
      );
      clearDocumentCache();
      return {
        showId: "pc-custom",
        title: nextCat.show.title,
        seatCount: doc.seats.length,
        standingCount: doc.entities
          .filter((e) => e.kind === "standing")
          .reduce((s, e) => s + (e.capacity ?? 0), 0),
        overlapWarnings,
      };
    },
  };
}
