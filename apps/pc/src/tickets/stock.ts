import {
  findOrphanSeat,
  incompleteGroup,
  wholeSeatIds,
} from "@ep/scenarios/performance";
import { uid } from "@itagan/venue-engine/layout";
import {
  diffVenueDocuments,
  toVenueDocument,
  type Plan,
} from "@itagan/venue-engine";
import {
  inventory,
  officeClosed,
  officeShow,
  payable,
  type CounterSale,
  type AttendeeInfo,
  balance,
  totalCents,
  priceOptions,
  quantity,
  checkTicketOrderRules,
  validateRealNameAttendees,
  type Item,
  type Place,
  type Show,
} from "./sales";

export type Binding = {
  planId?: string;
  planVersion?: number;
  showRevision?: number;
  status?: "DRAFT" | "ON_SALE" | "PAUSED" | "CLOSED";
  persisted?: boolean;
  show: Show;
  map: Plan;
};
export type Hold = { reason: string; at: number };
export type Lock = {
  channel?: "BUYER" | "COUNTER";
  subtotalCents?: number;
  expires: number;
  items: { id: string; ticket: string; qty: number }[];
};
export type Order = {
  items: Lock["items"];
  at: number;
  cents: number;
  extra?: { name: string; qty: number };
  guest: string;
  counter?: CounterSale;
  attendees?: AttendeeInfo[];
};
export type Stock = {
  aggregate?: {
    seats: Record<string, number>;
    tickets: Record<string, number>;
    sold: string[];
    expires: Record<string, string>;
  };
  orders: Record<string, Order>;
  holds: Record<string, Hold>;
  locks: Record<string, Lock>;
};
/**
 * 创建一个空的库存快照对象。
 *
 * @returns 初始化的空 `Stock`
 */
export const emptyStock = (): Stock => ({ holds: {}, locks: {}, orders: {} });

/**
 * 汇总当前库存中的座位占用、票种占用与已售订单映射。
 * 传入 `except` 时会扣除指定锁座单自身占用，便于重新校验。
 *
 * @param stock 库存快照
 * @param except 可选需要排除的锁座单 ID
 * @returns `seats`、`tickets` 占用计数与 `sold` 已售映射
 */
export function usage(stock: Stock, except?: string) {
  const seats = new Map<string, number>(),
    tickets = new Map<string, number>();
  const sold = new Map<string, string>();
  for (const [orderId, order] of Object.entries(stock.orders))
    for (const item of order.items) sold.set(item.id, orderId);
  /** 服务端聚合汇总已包含可见订单与当前锁座，排除自身时需做减法扣减。 */
  if (stock.aggregate) {
    const a = stock.aggregate;
    for (const id of a.sold) if (!sold.has(id)) sold.set(id, "");
    for (const [id, n] of Object.entries(a.seats)) if (n > 0) seats.set(id, n);
    for (const [id, n] of Object.entries(a.tickets))
      if (n > 0) tickets.set(id, n);
    /**
     * 从计数 Map 中扣减指定数量，归零时移除键。
     */
    function subtract(map: Map<string, number>, key: string, qty: number) {
      const rest = (map.get(key) ?? 0) - qty;
      if (rest > 0) map.set(key, rest);
      else map.delete(key);
    }
    if (except)
      for (const item of stock.locks[except]?.items ?? []) {
        subtract(seats, item.id, item.qty);
        subtract(tickets, item.ticket, item.qty);
      }
    return { seats, tickets, sold };
  }
  for (const lock of [
    ...Object.entries(stock.locks)
      .filter(([id]) => id !== except)
      .map(([, l]) => l),
    ...Object.values(stock.orders),
  ]) {
    for (const { id, ticket, qty } of lock.items) {
      seats.set(id, (seats.get(id) || 0) + qty);
      tickets.set(ticket, (tickets.get(ticket) || 0) + qty);
    }
  }
  for (const id of Object.keys(stock.holds)) seats.set(id, 1);
  return { seats, tickets, sold };
}
/**
 * 检查购物车与当前库存占用及场次规则之间是否存在冲突。
 *
 * @param show 场次配置
 * @param cart 购物车条目
 * @param used 当前占用统计
 * @returns 冲突提示文案；无冲突返回空字符串
 */
export function conflicts(
  show: Show,
  cart: Item[],
  used: ReturnType<typeof usage>,
) {
  const incomplete = incompleteGroup(
    show.saleGroups,
    cart.map((i) => i.place.id),
  );
  if (incomplete) return incomplete;
  if (balance(cart) < 0) return "每个陪同座位需配一个轮椅位";
  if (show.limit && cart.reduce((n, i) => n + i.qty, 0) > show.limit)
    return "超过场次限购";
  const counts = new Map<string, number>();
  for (const { place: p, qty } of cart) {
    if (p.disabled)
      return p.area + " · " + p.section + " " + p.label + " 已物理禁用，不可选";
    const total = (counts.get(p.id) || 0) + qty;
    counts.set(p.id, total);
    if (total + (used.seats.get(p.id) || 0) > p.capacity)
      return (
        p.area + " · " + p.section + " " + p.label + " 已被占用，请重新选择"
      );
  }
  for (const t of show.tickets) {
    if (t.perOrder && quantity(cart, t.id) > t.perOrder)
      return t.name + " 超过每单限购";
    if (
      t.quota &&
      quantity(cart, t.id) + (used.tickets.get(t.id) || 0) > t.quota
    )
      return t.name + " 余量不足，请更换票种";
  }
  const ticketRuleIssue = checkTicketOrderRules(show, cart);
  if (ticketRuleIssue) return ticketRuleIssue;
  return "";
}
/**
 * 批量预留或释放指定座位（原子检查全部目标座位状态，任一冲突则整批拒绝）。
 *
 * @param stock 待变更的库存对象
 * @param ids 目标座位 ID 列表
 * @param reason 预留原因
 * @param release 为 `true` 时执行释放，否则执行预留
 */
export function reserve(
  stock: Stock,
  ids: string[],
  reason: string,
  release: boolean,
  disabledIds?: ReadonlySet<string>,
) {
  if (!ids.length) throw Error("请先选择座位");
  if (!release && disabledIds && ids.some((id) => disabledIds.has(id)))
    throw Error("物理禁用座位不可添加运营预留");

  const used = usage(stock);
  if (ids.some((id) => (release ? !stock.holds[id] : used.seats.has(id))))
    throw Error("座位状态已变化，本次未提交，请重新选择");
  const at = Date.now();
  for (const id of ids) {
    if (release) delete stock.holds[id];
    else stock.holds[id] = { reason: reason.trim(), at };
  }
}

/**
 * 构造防孤座检查函数，仅统计本次选择新产生的孤立空座（过道、缺列、换价位区均会分段）。
 *
 * @param show 场次配置
 * @param places 场馆位置列表
 * @param occupied 当前已被占用的座位映射
 * @returns 接收购物车并返回首个孤立座位的检查函数
 */
export function orphanSeat(
  show: Show,
  places: Place[],
  occupied: Map<string, number>,
) {
  if (!show.preventSingles) return () => null;
  const whole = wholeSeatIds(show.saleGroups);
  const eligible = places.filter(
    (p) =>
      !whole.has(p.id) &&
      !p.standing &&
      !p.disabled &&
      !p.accessible &&
      !p.companion &&
      !occupied.has(p.id) &&
      priceOptions(show, p.band).length,
  );
  const byId = new Map(eligible.map((p) => [p.id, p]));
  const check = findOrphanSeat(eligible);
  return (cart: Item[]): Place | null => {
    const stranded = check(cart.map((i) => i.place.id));
    return stranded ? (byId.get(stranded.id) ?? null) : null;
  };
}

/**
 * 构造返回布尔值的防孤座判定函数。
 *
 * @param show 场次配置
 * @param places 场馆位置列表
 * @param occupied 当前已被占用的座位映射
 * @returns 返回是否会产生孤座的谓词函数
 */
export function orphanRule(
  show: Show,
  places: Place[],
  occupied: Map<string, number>,
) {
  const check = orphanSeat(show, places, occupied);
  return (cart: Item[]) => check(cart) !== null;
}
/**
 * 校验场次配置与座位图变更是否破坏已有锁座、已售订单或预留席位约束。
 *
 * @param before 变更前绑定
 * @param after 变更后绑定
 * @param stock 当前库存快照
 * @returns 阻断原因；允许保存则返回 `undefined`
 */
export function checkUpdate(before: Binding, after: Binding, stock: Stock) {
  if (
    Object.keys(stock.locks).length &&
    JSON.stringify(before) !== JSON.stringify(after)
  )
    return "有试选锁座，请等待释放后再更改本场配置";
  const { sold, tickets, seats: usageSold } = usage(stock);
  if (!sold.size && !Object.keys(stock.holds).length) return;
  for (const [id, n] of tickets) {
    const t = after.show.tickets.find((t) => t.id === id);
    if (!t || (t.quota && t.quota < n))
      return "已售票种不能删除或调低至已售数量以下";
  }
  const beforeDoc = toVenueDocument(before.map);
  const afterDoc = toVenueDocument(after.map);
  const standingIds = new Set(
    beforeDoc.entities.filter((e) => e.kind === "standing").map((e) => e.id),
  );
  const soldSeatIds: string[] = [];
  const soldEntityIds: string[] = [];
  const minEntityCapacity = new Map<string, number>();
  for (const id of sold.keys()) {
    if (standingIds.has(id)) {
      soldEntityIds.push(id);
      minEntityCapacity.set(id, usageSold.get(id) || 0);
    } else {
      soldSeatIds.push(id);
    }
  }
  if (soldSeatIds.length || soldEntityIds.length) {
    const diff = diffVenueDocuments(beforeDoc, afterDoc, {
      protectedSeatIds: soldSeatIds,
      protectedEntityIds: soldEntityIds,
      ignoreMoved: true,
      conflictKinds: [
        "removed",
        "relabelled",
        "attributeChanged",
        "capacityChanged",
      ],
      minEntityCapacity,
    });
    if (diff.conflicts.length > 0) return "不能删除或改变已售座位";
  }
  // 业务差量校验：diffVenueDocuments 未涵盖 section/area 展示名变更，以及预留席位仅禁删/换价位区的细粒度规则。
  const next = new Map(inventory(after.map).map((p) => [p.id, p]));
  for (const p of inventory(before.map)) {
    const q = next.get(p.id);
    if (
      sold.has(p.id) &&
      (!q || q.section !== p.section || q.area !== p.area)
    )
      return "不能删除或改变已售座位";
    if (stock.holds[p.id] && next.get(p.id)?.band !== p.band)
      return "预留座位不能删除或换价位区，请先在售控中释放";
  }
}
/**
 * 将指定锁座单转为正式模拟订单，执行到期、占用、防孤座及现场售票权限校验。
 *
 * @param data 待变更库存对象
 * @param owner 锁座单 ID
 * @param binding 场次与座位图绑定
 * @param qty 附加项购买数量（0–99）
 * @param counter 可选现场售票结算参数
 */
export function sell(
  data: Stock,
  owner: string,
  binding: Binding,
  qty: number,
  counter?: CounterSale,
  attendees?: AttendeeInfo[],
) {
  const lock = data.locks[owner];
  if (!lock || lock.expires <= Date.now())
    throw Error("锁座已到期，请重新核对座位");
  const { show, map } = binding;
  const places = inventory(map);
  const index = new Map(places.map((p) => [p.id, p]));
  const items = lock.items.map((i) => ({ ...i, place: index.get(i.id)! }));
  const current = usage(data, owner);
  const problem = conflicts(show, items, current);
  if (problem) throw Error(problem);
  const stranded = orphanSeat(show, places, current.seats)(items);
  if (stranded)
    throw Error(
      `请勿留下单个空座位：${stranded.area} · ${stranded.section} ${stranded.label}`,
    );
  if (!Number.isInteger(qty) || qty < 0 || qty > 99)
    throw Error("附加项数量须为 0–99");
  const extra = show.extra && qty ? { name: show.extra.name, qty } : undefined;
  if (counter) {
    const office = show.office;
    const { override, discount } = counter;
    if (!office || officeClosed(show, Date.now()))
      throw Error("不在现场销售时间内");
    if (
      items.some(
        (i) => !officeShow(show).tickets.some((t) => t.id === i.ticket),
      )
    )
      throw Error("包含现场不可售票种");
    if (
      !Number.isInteger(discount) ||
      discount < 0 ||
      discount > 100 ||
      (!office.discount && discount)
    )
      throw Error("请填写 0–100 的整数优惠比例");
    if (
      override !== null &&
      (!office.override ||
        !Number.isFinite(override) ||
        override < 0 ||
        override > 9999999 ||
        Math.abs(override * 100 - Math.round(override * 100)) > 1e-6)
    )
      throw Error("请检查现场改价金额");
  }
  if (!counter && show.requireRealName) {
    const totalQty = lock.items.reduce((s, it) => s + it.qty, 0);
    const realNameIssue = validateRealNameAttendees(show, totalQty, attendees);
    if (realNameIssue) throw Error(realNameIssue);
    const usedIds = new Set(
      Object.values(data.orders).flatMap(
        (o) => o.attendees?.map((a) => a.idNo.trim().toUpperCase()) ?? [],
      ),
    );
    const dup = attendees?.find((a) => usedIds.has(a.idNo.trim().toUpperCase()));
    if (dup)
      throw Error(
        `证件 ${dup.idNo} 在本场已有出票记录，实名制场次每证限购 1 张`,
      );
  }
  data.orders[uid()] = {
    counter,
    ...(attendees?.length ? { attendees } : {}),
    items: lock.items,
    at: Date.now(),
    guest:
      attendees?.[0]?.name ||
      "模拟观众 " + (Object.keys(data.orders).length + 1),
    extra,
    cents: payable(
      totalCents(show, items) +
        Math.round((show.extra?.price ?? 0) * 100) * qty,
      counter,
    ),
  };
  delete data.locks[owner];
}
/**
 * 判断当前时间是否允许观众自助同区换座。
 *
 * @param show 场次配置
 * @param now 当前毫秒时间戳
 * @returns 是否允许自助换座
 */
export function canMove(show: Show, now: number) {
  return show.allowMove && (!show.startsAt || Date.parse(show.startsAt) > now);
}

/**
 * 将已售订单中的某个座位更换到同价位区、同类型的空座（遵循整组专售与防孤座规则）。
 *
 * @param data 待变更库存对象
 * @param binding 场次与座位图绑定
 * @param orderId 订单 ID
 * @param from 原座位 ID
 * @param to 目标座位 ID
 * @param operator 是否为场馆工作人员后台操作
 */
export function relocate(
  data: Stock,
  binding: Binding,
  orderId: string,
  from: string,
  to: string,
  operator = false,
) {
  const { map, show } = binding;
  if (!operator && !canMove(show, Date.now())) throw Error("当前不可自助换座");
  const order = data.orders[orderId];
  const whole = wholeSeatIds(show.saleGroups);
  if (whole.has(from) || whole.has(to)) throw Error("整组专售座位不能单独换座");
  const item = order?.items.find((i) => i.id === from);
  const places = inventory(map);
  const p = places.find((p) => p.id === from),
    q = places.find((p) => p.id === to);
  if (
    !item ||
    !p ||
    !q ||
    p.standing ||
    q.standing ||
    q.disabled ||
    p.band !== q.band ||
    p.accessible !== q.accessible ||
    p.companion !== q.companion ||
    usage(data).seats.has(to)
  )
    throw Error("请选择同价位区、同类型的空座");
  const taken = usage(data).seats;
  taken.delete(from);
  if (
    orphanRule(show, places, taken)([{ place: q, ticket: item.ticket, qty: 1 }])
  )
    throw Error("该调整会留下孤座");
  item.id = to;
}
