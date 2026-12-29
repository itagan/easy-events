import { uid } from "@itagan/venue-engine/layout";
import { clone } from "@itagan/venue-engine/core";
import {
  inventory,
  officeClosed,
  officeShow,
  priceOptions,
} from "../../tickets/sales";
import {
  usage,
  conflicts,
  emptyStock,
  orphanRule,
  reserve,
  relocate,
  sell,
  type Binding,
  type Stock,
} from "../../tickets/stock";
import { DataError, type StockApi, type StockScope } from "../types";
import { parse, put, showKey, stockKey, type MockStorage } from "./storage";

/**
 * 读取指定场次的本地模拟库存快照并自动清理已过期的锁座单。
 *
 * @param store 存储适配器
 * @param id 场次唯一 ID
 * @param now 当前毫秒时间戳
 * @returns 清理后的库存快照
 */
export function readStock(store: MockStorage, id: string, now = Date.now()) {
  const stock = parse<Stock>(store.read(stockKey(id)), emptyStock());
  stock.orders ??= {};
  if (
    [stock.holds, stock.locks, stock.orders].some(
      (group) => !group || typeof group !== "object" || Array.isArray(group),
    ) ||
    [...Object.values(stock.locks), ...Object.values(stock.orders)].some(
      (entry) => !Array.isArray(entry?.items),
    )
  )
    throw new DataError("INVALID_DATA", "本机库存格式无效，请检查浏览器存储");
  for (const [key, lock] of Object.entries(stock.locks))
    if (lock.expires <= now) delete stock.locks[key];
  return stock;
}

/**
 * 创建绑定到指定场次与访问范围的本地模拟 `StockApi` 实例。
 *
 * @param store 存储适配器
 * @param source 场次与座位图绑定快照
 * @param scope 当前访问模式（售控 / 现场售票 / 预览）
 * @returns 符合 `StockApi` 契约的 Mock 实例
 */
export function createStockApi(
  store: MockStorage,
  source: Binding,
  scope: StockScope,
): StockApi {
  const issued = new Set<string>();

  /**
   * 校验操作是否属于当前会话权限范围；否则抛出 `FORBIDDEN`。
   */
  function requireScope(allowed: boolean) {
    if (!allowed) throw new DataError("FORBIDDEN", "当前操作不属于此场次会话");
  }
  const binding = clone(source);
  const { map, show } = binding;
  const key = stockKey(show.id),
    config = showKey(map.id);
  const places = inventory(map);
  const byId = new Map(places.map((p) => [p.id, p]));
  const disabledIds = new Set(places.filter((p) => p.disabled).map((p) => p.id));
  const read = () => readStock(store, show.id);
  /**
   * 在场次级互斥锁内读取最新库存、应用变更并回写存储（非释放操作会校验配置未变更）。
   *
   * @param change 对库存对象执行就地变更的回调
   * @param release 为 `true` 时跳过配置一致性校验（允许过期/退出释放锁座）
   * @returns 更新后的库存快照
   */
  function write(change: (data: Stock) => void, release = false) {
    return store.lock(config, () => {
      requireScope(scope !== "PREVIEW");
      if (!release) {
        const current = parse<Binding[]>(store.read(config), []).find(
          (b) => b.show.id === show.id,
        );
        if (
          !current ||
          JSON.stringify(current.show) !== JSON.stringify(show) ||
          JSON.stringify(current.map) !== JSON.stringify(map)
        )
          throw new DataError(
            "REVISION_CONFLICT",
            "配置尚未保存或其他页面已更新，请保存或重新打开场次",
          );
      }
      const data = read();
      change(data);
      put(store, key, JSON.stringify(data));
      return data;
    });
  }
  return {
    async getStock() {
      return read();
    },
    subscribe: (notify) => store.subscribe(key, notify),
    changeHolds({ placeIds, action, reason }) {
      return write((data) => {
        requireScope(scope === "CONTROL");
        if (
          new Set(placeIds).size !== placeIds.length ||
          placeIds.some((id) => {
            const p = byId.get(id);
            return (
              !p ||
              p.standing ||
              (action === "HOLD" && !priceOptions(show, p.band).length)
            );
          })
        )
          throw new DataError("INVALID_PLACE", "请选择有效且不重复的指定座");
        reserve(data, placeIds, reason ?? "", action === "RELEASE", disabledIds);
      });
    },
    async createLock({ items }) {
      const channel = scope;
      if (channel !== "COUNTER" && channel !== "BUYER")
        throw new DataError("FORBIDDEN", "当前模式不可锁座");
      const lockId = uid();
      const stock = await write((data) => {
        const offer = channel === "COUNTER" ? officeShow(show) : show;
        if (channel === "COUNTER" && officeClosed(show, Date.now()))
          throw Error("不在现场销售时间内");
        if (!items.length) throw Error("请先选择座位");
        const cart = items.map(({ placeId, ticketId, qty }) => {
          const place = byId.get(placeId);
          if (
            !place ||
            !Number.isSafeInteger(qty) ||
            qty <= 0 ||
            !priceOptions(offer, place.band).some((t) => t.id === ticketId)
          )
            throw new DataError("INVALID_LINE", "座位、票种或数量无效");
          return { place, ticket: ticketId, qty };
        });
        const used = usage(data);
        const error = conflicts(offer, cart, used);
        if (error) throw Error(error);
        if (orphanRule(offer, places, used.seats)(cart))
          throw Error("座位状态已更新，请避免留下孤座");
        data.locks[lockId] = {
          channel,
          expires: Date.now() + 900000,
          items: cart.map((i) => ({
            id: i.place.id,
            ticket: i.ticket,
            qty: i.qty,
          })),
        };
      });
      issued.add(lockId);
      return { lockId, stock };
    },
    releaseLock(id) {
      return write((data) => {
        requireScope(!data.locks[id] || issued.has(id));
        delete data.locks[id];
      }, true);
    },
    createOrder({ lockId, extraQty, counter, attendees }) {
      return write((data) => {
        requireScope(issued.has(lockId));
        const lock = data.locks[lockId];
        if (lock?.channel && (lock.channel === "COUNTER") !== !!counter)
          throw Error("核单与下单渠道不一致");
        if (extraQty && !show.extra) throw Error("本场未提供附加项");
        sell(data, lockId, binding, extraQty, counter, attendees);
      });
    },
    moveSeat({ orderId, fromPlaceId, toPlaceId }) {
      return write((data) =>
        relocate(
          data,
          binding,
          orderId,
          fromPlaceId,
          toPlaceId,
          scope === "CONTROL" || scope === "COUNTER",
        ),
      );
    },
    refundOrder(orderId) {
      return write((data) => {
        if (!data.orders[orderId]) throw new DataError("NOT_FOUND", "订单不存在");
        delete data.orders[orderId];
      });
    },
  };
}
