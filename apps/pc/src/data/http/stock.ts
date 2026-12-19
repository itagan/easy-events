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

function lines(items: Schema["PricedLine"][]) {
  return items.map(({ placeId, ticketId, qty }) => ({
    id: placeId,
    ticket: ticketId,
    qty,
  }));
}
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
  function check(value: number) {
    if (!revision || value !== revision)
      throw new DataError("REVISION_CONFLICT", "场次配置已变化，请刷新页面");
  }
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
  function requireWrite(control = false) {
    if (scope === "PREVIEW" || control !== (scope === "CONTROL"))
      throw new DataError("FORBIDDEN", "当前模式不允许此操作");
    check(revision);
    generation++;
  }
  function publish(next: Stock, stockVersion = version) {
    generation++;
    state = next;
    version = Math.max(version, stockVersion);
    // Reconcile separately. A failed read must not turn a confirmed write into a failed one.
    for (const notify of listeners) notify();
    return clone(state);
  }
  function adjust(next: Stock, items: Lock["items"], sign: number) {
    const a = next.aggregate;
    if (!a) return;
    for (const { id, ticket, qty } of items) {
      a.seats[id] = (a.seats[id] ?? 0) + sign * qty;
      a.tickets[ticket] = (a.tickets[ticket] ?? 0) + sign * qty;
    }
  }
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
    async createOrder({ lockId, extraQty, counter }) {
      requireWrite();
      if (!Object.hasOwn(state.locks, lockId))
        throw new DataError("LOCK_EXPIRED", "请重新核对座位");
      if (Boolean(counter) !== (scope === "COUNTER"))
        throw new DataError("FORBIDDEN", "订单渠道与锁座渠道不一致");
      const o = await api.createOrder(orderRequest(lockId, extraQty, counter));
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
  };
}
