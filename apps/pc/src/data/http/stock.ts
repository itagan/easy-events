import { clone } from "@itagan/venue-engine/core";
import {
  emptyStock,
  type Binding,
  type Stock,
  type Lock,
  type Order,
} from "../../tickets/stock";
import { DataError, type StockApi, type StockScope } from "../types";
import { HttpError, invalid, type ShowEndpoints, type Schema } from "./client";
import { orderRequest } from "./mapping";

/**
 * 将接口返回的价格明细行转为 PC 内部库存条目格式。
 *
 * @param items 协议层明细列表
 * @returns 内部 `{ id, ticket, qty }` 列表
 */
function lines(items: Schema["PricedLine"][]) {
  return items.map(({ placeId, ticketId, qty }) => ({
    id: placeId,
    ticket: ticketId,
    qty,
  }));
}

/**
 * 将协议层订单对象映射为 PC 内部 `Order` 模型。
 *
 * @param o 协议层订单对象
 * @returns 内部订单对象
 */
function order(o: Schema["Order"]): Order {
  const c = o.counter;
  return {
    items: lines(o.items),
    at: Date.parse(o.createdAt),
    cents: o.totalCents,
    guest: o.guestLabel || o.id,
    extra: o.extra,
    counter: c
      ? {
          method: (
            {
              CASH: "现金",
              CARD_TERMINAL: "刷卡机",
              COMPLIMENTARY: "赠票",
            } as const
          )[c.method],
          discount: c.discountPercent,
          override:
            c.overrideCents === undefined ? null : c.overrideCents / 100,
        }
      : undefined,
  };
}
/**
 * 将服务端库存与可选售控快照投影为 PC 内部 `Stock` 聚合视图。
 *
 * @param inv 服务端库存快照
 * @param binding 场次与座位图绑定
 * @param control 可选售控详情（含预留原因与锁座过期时间）
 * @returns 投影后的 `Stock` 对象
 */
function project(
  inv: Schema["Inventory"],
  binding: Binding,
  control?: Schema["Control"],
): Stock {
  const stock = emptyStock();
  const seats: Record<string, number> = Object.create(null),
    tickets: Record<string, number> = Object.create(null),
    sold: string[] = [];
  if (
    !Array.isArray(inv.places) ||
    !inv.ticketRemaining ||
    !Number.isSafeInteger(inv.stockVersion)
  )
    invalid();
  for (const p of inv.places) {
    const n = p.held + p.locked + p.sold;
    if (!Number.isSafeInteger(n) || n < 0) invalid();
    if (n) seats[p.placeId] = n;
    if (p.sold) sold.push(p.placeId);
    if (p.held) stock.holds[p.placeId] = { reason: "", at: 0 };
  }
  for (const t of binding.show.tickets) {
    const left = inv.ticketRemaining[t.id];
    if (t.quota !== null) {
      if (left == null || !Number.isInteger(left)) invalid();
      tickets[t.id] = t.quota - left;
    }
  }
  for (const h of control?.holds ?? [])
    stock.holds[h.placeId] = { reason: h.reason, at: Date.parse(h.at) };
  stock.aggregate = {
    seats,
    tickets,
    sold,
    expires: control?.expiresAtBySeat ?? {},
  };
  return stock;
}

/**
 * 创建绑定到指定场次与权限范围的 HTTP 实时库存 API 适配器。
 *
 * @param api 场次维度 HTTP 端点集合
 * @param binding 场次与座位图绑定
 * @param scope 当前访问模式（售控 / 现场售票 / 预览）
 * @param revision 期望的场次配置版本号
 * @returns 符合 `StockApi` 契约的适配器实例
 */
export function createStockApi(
  api: ShowEndpoints,
  binding: Binding,
  scope: StockScope,
  revision: number,
): StockApi {
  let state = emptyStock(),
    version = -1,
    generation = 0;
  let versions = new Map<string, number>();
  const listeners = new Set<() => void>();
  /**
   * 校验服务端返回的版本号是否与当前页面绑定一致。
   *
   * @param value 服务端返回的 revision
   */
  function check(value: number) {
    if (!revision || value !== revision)
      throw new DataError("REVISION_CONFLICT", "场次配置已变化，请刷新页面");
  }

  /**
   * 将协议层锁座单转为本地相对时钟的 `Lock` 对象（避免客户端时钟偏差）。
   *
   * @param l 协议层锁座对象
   * @returns 内部锁座对象
   */
  function lock(l: Schema["Lock"]): Lock {
    check(l.revision);
    if (l.showId !== binding.show.id) invalid();
    return {
      expires:
        Date.now() + (Date.parse(l.expiresAt) - Date.parse(l.serverTime)),
      items: lines(l.items),
      subtotalCents: l.subtotalCents,
    };
  }

  /**
   * 查询单条锁座是否仍有效；已释放/过期或已转订单时静默返回 `undefined`。
   *
   * @param id 锁座单 ID
   * @returns 有效锁座对象或 `undefined`
   */
  async function active(id: string) {
    try {
      return lock(await api.getLock(id));
    } catch (e) {
      if (
        e instanceof HttpError &&
        ([404, 410].includes(e.status) || e.code === "LOCK_CONSUMED")
      )
        return;
      throw e;
    }
  }
  /**
   * 校验当前访问范围是否允许执行写操作（区分售控与售票操作）。
   *
   * @param control 为 `true` 表示需要售控权限
   */
  function requireWrite(control = false) {
    if (scope === "PREVIEW" || control !== (scope === "CONTROL"))
      throw new DataError("FORBIDDEN", "当前模式不允许此操作");
    check(revision);
    generation++;
  }

  /**
   * 更新本地缓存库存并通知所有订阅者重新拉取对账。
   *
   * @param next 新的库存状态
   * @param stockVersion 本次写入对应的服务端库存版本
   * @returns 深拷贝后的库存快照
   */
  function publish(next: Stock, stockVersion = version) {
    generation++;
    state = next;
    version = Math.max(version, stockVersion);
    /** 独立触发重读对账，避免后续读失败误把已确认的写入判定为失败。 */
    for (const notify of listeners) notify();
    return clone(state);
  }

  /**
   * 乐观更新聚合库存中座位与票种的占用计数。
   *
   * @param next 待修改的库存对象
   * @param items 变更明细列表
   * @param sign `+1` 增加占用，`-1` 释放占用
   */
  function adjust(next: Stock, items: Lock["items"], sign: number) {
    const a = next.aggregate;
    if (!a) return;
    for (const { id, ticket, qty } of items) {
      a.seats[id] = (a.seats[id] ?? 0) + sign * qty;
      a.tickets[ticket] = (a.tickets[ticket] ?? 0) + sign * qty;
    }
  }

  /**
   * 将服务端返回的订单结果写入本地库存缓存并发布变更。
   *
   * @param next 待更新的库存对象
   * @param result 服务端返回的订单对象
   * @returns 深拷贝后的库存快照
   */
  function record(next: Stock, result: Schema["Order"]) {
    if (result.showId !== binding.show.id) invalid();
    next.orders[result.id] = order(result);
    versions.set(result.id, result.version);
    return publish(next, result.stockVersion);
  }
  return {
    async getStock() {
      if (scope === "PREVIEW") return emptyStock();
      check(revision);
      const request = ++generation;
      const [snapshot, orders, locks] = await Promise.all([
        scope === "CONTROL" ? api.getControl() : api.getInventory(),
        api.listOrders(scope === "CONTROL" ? "ALL" : "MINE"),
        Promise.all(
          Object.keys(state.locks).map(
            async (id) => [id, await active(id)] as const,
          ),
        ),
      ]);
      if (request !== generation) return clone(state);
      const inv = "inventory" in snapshot ? snapshot.inventory : snapshot;
      check(inv.revision);
      if (
        inv.stockVersion < version ||
        orders.some((o) => o.stockVersion > inv.stockVersion)
      )
        throw new DataError("STALE_STOCK", "库存更新中，请稍后刷新");
      const next = project(
        inv,
        binding,
        "inventory" in snapshot ? snapshot : undefined,
      );
      for (const [id, l] of locks) if (l) next.locks[id] = l;
      for (const o of orders.slice().reverse()) {
        if (
          o.showId !== binding.show.id ||
          o.version < (versions.get(o.id) ?? 0)
        )
          invalid();
        if (o.status === "REFUNDED" || o.status === "CANCELLED") {
          delete next.orders[o.id];
          continue;
        }
        next.orders[o.id] = order(o);
      }
      versions = new Map(orders.map((o) => [o.id, o.version]));
      version = inv.stockVersion;
      state = next;
      return clone(state);
    },
    subscribe(notify) {
      if (scope === "PREVIEW") return () => {};
      listeners.add(notify);
      const timer = setInterval(notify, 15000);
      globalThis.addEventListener?.("focus", notify);
      return () => {
        listeners.delete(notify);
        clearInterval(timer);
        globalThis.removeEventListener?.("focus", notify);
      };
    },
    async changeHolds(input) {
      requireWrite(true);
      const c = await api.changeHolds({ ...input, revision });
      check(c.inventory.revision);
      if (c.inventory.stockVersion < version)
        throw new DataError("STALE_STOCK", "库存更新中，请刷新");
      const next = project(c.inventory, binding, c);
      next.orders = state.orders;
      return publish(next, c.inventory.stockVersion);
    },
    async createLock({ items }) {
      requireWrite();
      const l = await api.createLock({
        revision,
        items,
        channel: scope === "COUNTER" ? "COUNTER" : "BUYER",
      });
      const next = clone(state);
      next.locks[l.id] = lock(l);
      adjust(next, next.locks[l.id].items, 1);
      return { lockId: l.id, stock: publish(next, l.stockVersion) };
    },
    async releaseLock(id) {
      requireWrite();
      if (!Object.hasOwn(state.locks, id)) return clone(state);
      await api.releaseLock(id);
      const next = clone(state);
      if (next.locks[id]) adjust(next, next.locks[id].items, -1);
      delete next.locks[id];
      return publish(next);
    },
    async createOrder({ lockId, extraQty, counter, attendees }) {
      requireWrite();
      if (!Object.hasOwn(state.locks, lockId))
        throw new DataError("LOCK_EXPIRED", "请重新核对座位");
      if (Boolean(counter) !== (scope === "COUNTER"))
        throw new DataError("FORBIDDEN", "订单渠道与锁座渠道不一致");
      const o = await api.createOrder(
        orderRequest(lockId, extraQty, counter, attendees),
      );
      const next = clone(state);
      delete next.locks[lockId];
      return record(next, o);
    },
    async moveSeat({ orderId, ...move }) {
      requireWrite(scope === "CONTROL");
      const orderVersion = versions.get(orderId);
      if (
        !orderVersion ||
        (await api.getOrder(orderId)).version !== orderVersion
      )
        throw new DataError("ORDER_CONFLICT", "订单已更新，请刷新后重试");
      const o = await api.moveSeat(orderId, { ...move, orderVersion });
      const next = clone(state);
      const a = next.aggregate;
      if (a) {
        delete a.seats[move.fromPlaceId];
        a.seats[move.toPlaceId] = 1;
        a.sold = a.sold.filter((id) => id !== move.fromPlaceId);
      }
      return record(next, o);
    },
    async refundOrder(orderId, reason) {
      requireWrite(scope === "CONTROL");
      const orderVersion = versions.get(orderId);
      if (
        !orderVersion ||
        (await api.getOrder(orderId)).version !== orderVersion
      )
        throw new DataError("ORDER_CONFLICT", "订单已更新，请刷新后重试");
      const o = await api.refundOrder(orderId, {
        orderVersion,
        ...(reason ? { reason } : {}),
      });
      const next = clone(state);
      const prev = next.orders[orderId];
      if (prev && next.aggregate) {
        adjust(next, prev.items, -1);
        const releasedIds = new Set(prev.items.map((it) => it.id));
        next.aggregate.sold = next.aggregate.sold.filter(
          (id) => !releasedIds.has(id),
        );
      }
      delete next.orders[orderId];
      versions.set(o.id, o.version);
      return publish(next, o.stockVersion);
    },
  };
}
