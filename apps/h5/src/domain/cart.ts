import {
  bestRun,
  findOrphanSeat,
  orphanChecker,
  ticketCapacity,
  wholeSeatIds,
  incompleteGroup,
} from "@ep/scenarios/performance";
import type { PlaceIndex, PlaceRecord } from "./places";
import {
  getTicketSaleStatus,
  priceOptions,
  resolvePreventSinglesMode,
  resolveUnitCents,
  type ShowConfig,
} from "./pricing";

/**
 * 席位或站立区的实时售卖状态枚举值。
 */
export type PlaceStatus =
  "AVAILABLE" | "LOCKED" | "RESERVED" | "SOLD" | "UNAVAILABLE";

/**
 * 单个席位或站立区的实时库存快照。
 */
export interface PlaceInventory {
  /** 席位或站立区唯一 ID */
  placeId: string;
  /** 当前售卖状态 */
  status: PlaceStatus;
  /** 站立区剩余可售张数 */
  remaining?: number;
  /** 指定票种的额外限量剩余（ticketId -> 剩余张数） */
  ticketRemaining?: Record<string, number>;
}

/**
 * 购物车中的单条选座或站区购票记录。
 */
export interface CartItem {
  /** 席位或站立区唯一 ID */
  placeId: string;
  /** 位置类型：指定座位或自由站区 */
  kind: "seat" | "standing";
  /** 关联票种 ID */
  ticketId: string;
  /** 购买数量（指定座固定为 1） */
  qty: number;
  /** 与最新库存对账后发现的冲突原因 */
  conflictReason?: string;
}

/**
 * 选座/加购规则校验结果。
 */
export interface ValidationResult {
  /** 是否允许加入或更新购物车 */
  ok: boolean;
  /** 拒绝原因（当 `ok` 为 `false` 时提供） */
  reason?: string;
  /** 非阻断提示（如孤座风险提示） */
  warning?: string;
}

/**
 * 统计购物车内全部票据的总张数。
 *
 * @param cart 当前购物车条目列表
 * @returns 总张数
 */
export function cartTotalQty(cart: readonly CartItem[]): number {
  return cart.reduce((sum, item) => sum + item.qty, 0);
}

/**
 * 计算购物车内所有有效条目的金额小计（单位：分）。
 *
 * @param cart 当前购物车条目列表
 * @param places 场馆位置索引
 * @param show 场次与票价配置
 * @returns 小计金额（分）
 */
export function cartSubtotalCents(
  cart: readonly CartItem[],
  places: PlaceIndex,
  show: ShowConfig,
): number {
  let total = 0;
  for (const item of cart) {
    const place = places.byId.get(item.placeId);
    if (!place) continue;
    const unit = resolveUnitCents(show, place.styleId, item.ticketId);
    if (unit !== null) total += unit * item.qty;
  }
  return total;
}

/**
 * 统计购物车中轮椅无障碍位与陪同座位的数量，用于配对校验。
 *
 * @param cart 当前购物车条目列表
 * @param places 场馆位置索引
 * @returns 轮椅位与陪同座数量统计
 */
export function countAccessible(
  cart: readonly CartItem[],
  places: PlaceIndex,
): { wheelchair: number; companion: number } {
  let wheelchair = 0;
  let companion = 0;
  for (const item of cart) {
    const place = places.byId.get(item.placeId);
    if (!place) continue;
    if (place.accessible) wheelchair += item.qty;
    if (place.companion) companion += item.qty;
  }
  return { wheelchair, companion };
}

/**
 * 校验向购物车新增或更新指定位置与票种的数量是否符合全部购票规则。
 * 依次检查位置状态、票种关联、站区余票、票种限量、整单限购、无障碍配对与孤座提示。
 *
 * @param cart 当前购物车条目列表
 * @param place 目标席位或站立区记录
 * @param ticketId 目标票种 ID
 * @param nextQty 变更后的目标数量
 * @param places 场馆位置索引
 * @param show 场次与票价配置
 * @param invMap 实时库存状态映射
 * @returns 校验结果（含拒绝原因或非阻断警告）
 */
export function validateAddOrUpdate(
  cart: readonly CartItem[],
  place: PlaceRecord,
  ticketId: string,
  nextQty: number,
  places: PlaceIndex,
  show: ShowConfig,
  invMap: ReadonlyMap<string, PlaceInventory>,
): ValidationResult {
  if (nextQty <= 0) return { ok: false, reason: "数量必须大于 0" };
  if (place.kind === "seat" && nextQty !== 1) {
    return { ok: false, reason: "指定座位每席最多选择 1 张" };
  }

  if (place.disabled) {
    return { ok: false, reason: "该座位已禁用（不可售）" };
  }
  const inv = invMap.get(place.placeId);
  if (!inv) return { ok: false, reason: "暂无该位置库存信息" };
  if (inv.status !== "AVAILABLE") {
    const msg =
      inv.status === "SOLD"
        ? "该位置已售出"
        : inv.status === "LOCKED"
          ? "该位置正被其他观众锁定"
          : inv.status === "RESERVED"
            ? "该位置为场馆预留"
            : "该位置暂不可售";
    return { ok: false, reason: msg };
  }

  const options = priceOptions(show, place.styleId);
  const ticket = options.find((o) => o.id === ticketId);
  if (!ticket) {
    return { ok: false, reason: "该价位区未关联所选票种" };
  }
  const saleStatus = getTicketSaleStatus(ticket);
  if (saleStatus === "upcoming") {
    return { ok: false, reason: `「${ticket.name}」尚未到开售时间` };
  }
  if (saleStatus === "ended") {
    return { ok: false, reason: `「${ticket.name}」已停止售票` };
  }

  // Remaining check
  if (place.kind === "standing") {
    const otherTicketQtyInStanding = cart
      .filter((c) => c.placeId === place.placeId && c.ticketId !== ticketId)
      .reduce((s, c) => s + c.qty, 0);
    const maxAvail = inv.remaining ?? place.capacity;
    if (otherTicketQtyInStanding + nextQty > maxAvail) {
      return { ok: false, reason: `站区余票不足（剩余 ${maxAvail} 张）` };
    }
  }

  if (inv.ticketRemaining && Object.hasOwn(inv.ticketRemaining, ticketId)) {
    const tRem = inv.ticketRemaining[ticketId];
    const otherSameTicket = cart
      .filter((c) => c.ticketId === ticketId && !(c.placeId === place.placeId))
      .reduce((s, c) => s + c.qty, 0);
    if (otherSameTicket + nextQty > tRem) {
      return { ok: false, reason: `「${ticket.name}」剩余配额不足` };
    }
  }

  // Order total limit
  const prevItem = cart.find(
    (c) =>
      c.placeId === place.placeId &&
      (place.kind === "seat" || c.ticketId === ticketId),
  );
  const prevQty = prevItem?.qty ?? 0;
  const totalAfter = cartTotalQty(cart) - prevQty + nextQty;
  if (show.limit !== null && totalAfter > show.limit) {
    return { ok: false, reason: `每单最多限购 ${show.limit} 张` };
  }

  // Per-ticket limit
  const ticketLimit = ticketCapacity(ticket);
  if (Number.isFinite(ticketLimit)) {
    const ticketTotalAfter =
      cart
        .filter((c) => c.ticketId === ticketId)
        .reduce((s, c) => s + c.qty, 0) -
      (prevItem?.ticketId === ticketId ? prevQty : 0) +
      nextQty;
    if (ticketTotalAfter > ticketLimit) {
      return {
        ok: false,
        reason: `「${ticket.name}」每单限购 ${ticketLimit} 张`,
      };
    }
  }

  // Accessible pairing: companion cannot exceed wheelchair
  if (place.companion && !prevItem) {
    const acc = countAccessible(cart, places);
    if (acc.companion + 1 > acc.wheelchair) {
      return {
        ok: false,
        reason: "陪同座需搭配轮椅席位一同购买，请先选择轮椅位",
      };
    }
  }

  // Prevent singles check (advisory warning in M1/M2 cart, enforced on lock)
  let warning: string | undefined;
  if (show.preventSingles && place.kind === "seat" && !prevItem) {
    const stranded = findCartOrphanSeat(
      [...cart, { placeId: place.placeId, kind: place.kind, ticketId: "", qty: 1 }],
      places,
      invMap,
      show,
    );
    if (stranded) {
      warning = formatOrphanSeatWarning(stranded, places);
    }
  }

  return { ok: true, warning };
}

/**
 * 格式化单个孤立空座的精确位置提示文案。
 *
 * @param seat 被孤立的座位信息
 * @param places 场馆位置索引
 * @returns 提示文案
 */
export function formatOrphanSeatWarning(
  seat: PlaceRecord,
  places: PlaceIndex,
): string {
  const floorPrefix =
    places.floors.length > 1 ? `${seat.floorName} · ` : "";
  const rowText = seat.rowLabel ? `${seat.rowLabel}排 ` : "";
  return `请勿留下单个空座位：${floorPrefix}${seat.sectionName} ${rowText}${seat.seatLabel}座`;
}

/**
 * 检查当前购物车选座是否会在同排留下单个孤立空座，并返回首个被孤立的座位。
 *
 * @param cart 当前购物车条目
 * @param places 场馆位置索引
 * @param invMap 实时库存状态映射
 * @param show 场次配置
 * @returns 首个被孤立的座位，无孤座则返回 null
 */
export function findCartOrphanSeat(
  cart: readonly CartItem[],
  places: PlaceIndex,
  invMap: ReadonlyMap<string, PlaceInventory>,
  show?: ShowConfig | null,
): PlaceRecord | null {
  if (!show?.preventSingles) return null;
  const stranded = findOrphanSeat(availableSeats(places, invMap, show))(
    cart.map((i) => i.placeId),
  );
  return stranded ? (places.byId.get(stranded.id) ?? null) : null;
}

/**
 * 判断将候选座位加入当前购物车后是否会造成同排出现孤立空座。
 *
 * @param cart 当前购物车条目列表
 * @param candidate 候选席位记录
 * @param places 场馆位置索引
 * @param invMap 实时库存状态映射
 * @param show 场次配置
 * @returns 若会造成孤座返回 `true`
 */
export function wouldCreateOrphanSeat(
  cart: readonly CartItem[],
  candidate: PlaceRecord,
  places: PlaceIndex,
  invMap: ReadonlyMap<string, PlaceInventory>,
  show?: ShowConfig,
): boolean {
  return (
    findCartOrphanSeat(
      [...cart, { placeId: candidate.placeId, kind: candidate.kind, ticketId: "", qty: 1 }],
      places,
      invMap,
      show,
    ) !== null
  );
}

/**
 * 将购物车与最新场馆库存及票务配置对账，为失效或不足条目标记 `conflictReason`。
 *
 * @param cart 当前购物车条目列表
 * @param places 场馆位置索引
 * @param show 场次与票价配置
 * @param invMap 最新库存快照映射
 * @returns 更新冲突标记后的新购物车数组
 */
export function reconcileCartWithInventory(
  cart: readonly CartItem[],
  places: PlaceIndex,
  show: ShowConfig,
  invMap: ReadonlyMap<string, PlaceInventory>,
): CartItem[] {
  const ticketTotals = new Map<string, number>();
  const standingTotals = new Map<string, number>();
  for (const item of cart) {
    if (item.kind === "standing") {
      standingTotals.set(
        item.placeId,
        (standingTotals.get(item.placeId) ?? 0) + item.qty,
      );
    }
  }

  return cart.map((item) => {
    const place = places.byId.get(item.placeId);
    if (!place) {
      return { ...item, conflictReason: "该位置在当前版本已移除" };
    }
    if (place.disabled) {
      return { ...item, conflictReason: "该座位已禁用（不可售）" };
    }
    const unit = resolveUnitCents(show, place.styleId, item.ticketId);
    if (unit === null) {
      return { ...item, conflictReason: "该票种已取消关联" };
    }
    const inv = invMap.get(item.placeId);
    if (!inv || inv.status !== "AVAILABLE") {
      return {
        ...item,
        conflictReason:
          inv?.status === "SOLD"
            ? "已被其他观众购买"
            : inv?.status === "LOCKED"
              ? "已被他人临时锁定"
              : "当前不可售",
      };
    }
    if (item.kind === "standing") {
      const rem = inv.remaining ?? place.capacity;
      if ((standingTotals.get(item.placeId) ?? 0) > rem) {
        return { ...item, conflictReason: `站区余票不足（剩 ${rem} 张）` };
      }
    }
    const left = inv.ticketRemaining?.[item.ticketId];
    const required = (ticketTotals.get(item.ticketId) ?? 0) + item.qty;
    if (left != null && required > left)
      return { ...item, conflictReason: "票种余量不足，请更换票种或减少数量" };
    ticketTotals.set(item.ticketId, required);
    const { conflictReason: _cleared, ...clean } = item;
    return clean;
  });
}

/**
 * 返回当前购物车的孤座提示文案（不区分 warn / block，供 UI 底部轻量展示）。
 *
 * @param cart 当前购物车条目列表
 * @param places 场馆位置索引
 * @param show 场次配置
 * @param invMap 最新库存映射
 * @returns 提示文案；关闭防孤座或无孤座时返回 `null`
 */
export function getOrphanSeatNotice(
  cart: readonly CartItem[],
  places: PlaceIndex,
  show?: ShowConfig | null,
  invMap?: ReadonlyMap<string, PlaceInventory>,
): string | null {
  if (!show || !invMap || resolvePreventSinglesMode(show) === "off") return null;
  const stranded = findCartOrphanSeat(cart, places, invMap, show);
  return stranded ? formatOrphanSeatWarning(stranded, places) : null;
}

/**
 * 在提交锁座前对整笔购物车执行组合销售、冲突状态、无障碍配对与孤座规则校验。
 *
 * @param cart 当前购物车条目列表
 * @param places 场馆位置索引
 * @param show 场次配置
 * @param invMap 最新库存映射
 * @returns 错误提示文案；校验通过时返回 `null`
 */
export function validateCheckoutPairing(
  cart: readonly CartItem[],
  places: PlaceIndex,
  show?: ShowConfig | null,
  invMap?: ReadonlyMap<string, PlaceInventory>,
): string | null {
  const incomplete = incompleteGroup(
    show?.saleGroups,
    cart.map((c) => c.placeId),
  );
  if (incomplete) return incomplete;
  if (cart.some((c) => !!c.conflictReason)) {
    return "购物车中存在冲突座位，请先处理后再确认";
  }
  if (cart.some((c) => places.byId.get(c.placeId)?.disabled)) {
    return "购物车中存在已禁用座位，请先移除后再确认";
  }
  const { wheelchair, companion } = countAccessible(cart, places);
  if (companion > wheelchair) {
    return "陪同座数量不能超过轮椅席位，请补充轮椅位或移除陪同座";
  }
  if (show) {
    const qtyByTicket = new Map<string, number>();
    for (const item of cart) {
      qtyByTicket.set(
        item.ticketId,
        (qtyByTicket.get(item.ticketId) ?? 0) + item.qty,
      );
    }
    for (const t of show.tickets) {
      const qty = qtyByTicket.get(t.id) ?? 0;
      if (!qty) continue;
      const st = getTicketSaleStatus(t);
      if (st === "upcoming") return `「${t.name}」尚未到开售时间`;
      if (st === "ended") return `「${t.name}」已停止售票`;
      if (t.minPerOrder != null && qty < t.minPerOrder) {
        return `「${t.name}」至少 ${t.minPerOrder} 张起购（当前已选 ${qty} 张）`;
      }
    }
  }
  if (resolvePreventSinglesMode(show) === "block" && invMap) {
    const stranded = findCartOrphanSeat(cart, places, invMap, show);
    if (stranded) return formatOrphanSeatWarning(stranded, places);
  }
  return null;
}

export interface RecommendOptions {
  floorId?: string;
  entityId?: string;
  bandId?: string;
  ticketId?: string;
}

/**
 * Find the best contiguous available seats (1..N) prioritized by scene mode (cinema sweet spot vs stage proximity).
 * Respects aisles (aisleBefore), missing column gaps, and excludes accessible/companion seats.
 */
export function findBestContiguousSeats(
  count: number,
  places: PlaceIndex,
  show: ShowConfig,
  invMap: ReadonlyMap<string, PlaceInventory>,
  options: RecommendOptions = {},
): PlaceRecord[] {
  if (
    !Number.isSafeInteger(count) ||
    count < 1 ||
    count > (show.limit ?? Infinity)
  )
    return [];

  const available = availableSeats(places, invMap, show);
  // A run never crosses styles. Skip entire sections whose tickets cannot
  // cover the party, including orders which need multiple ticket types.
  const capacities = new Map<string, number>();
  const filtered = available.filter(({ place: p }) => {
    if (
      (options.floorId && p.floorId !== options.floorId) ||
      (options.entityId && p.entityId !== options.entityId) ||
      (options.bandId &&
        options.bandId !== "all" &&
        p.styleId !== options.bandId)
    )
      return false;
    if (options.ticketId && options.ticketId !== "all") {
      const hasTicket = priceOptions(show, p.styleId).some(
        (t) =>
          t.id === options.ticketId && getTicketSaleStatus(t) === "active",
      );
      if (!hasTicket) return false;
    }
    let capacity = capacities.get(p.styleId);
    if (capacity === undefined) {
      const remaining = invMap.get(p.placeId)?.ticketRemaining;
      capacity = priceOptions(show, p.styleId)
        .filter((t) => getTicketSaleStatus(t) === "active")
        .reduce(
          (sum, t) => sum + ticketCapacity(t, remaining?.[t.id]),
          0,
        );
      capacities.set(p.styleId, capacity);
    }
    return capacity >= count;
  });
  const orphan = show.preventSingles ? orphanChecker(available) : undefined;
  return bestRun(filtered, count, (run) => !orphan?.(run.map((s) => s.id))).map(
    (s) => s.place,
  );
}

/**
 * 筛选参与连座推荐与孤座检查的普通可售座位（排除整组套票、无障碍/陪同席及未关联票种价位区）。
 *
 * @param places 场馆位置索引
 * @param invMap 实时库存状态映射
 * @param show 可选场次配置
 * @returns 适配 `@ep/scenarios/performance` 算法的候选座位数组
 */
function availableSeats(
  places: PlaceIndex,
  invMap: ReadonlyMap<string, PlaceInventory>,
  show?: ShowConfig,
) {
  const whole = wholeSeatIds(show?.saleGroups);
  const linked = show
    ? new Set(
        Object.keys(show.linksCents).filter((id) =>
          priceOptions(show, id).some((t) => getTicketSaleStatus(t) === "active"),
        ),
      )
    : undefined;
  const available = [];
  for (const place of places.byId.values()) {
    if (
      whole.has(place.placeId) ||
      place.kind !== "seat" ||
      place.disabled ||
      place.companion ||
      place.accessible ||
      invMap.get(place.placeId)?.status !== "AVAILABLE" ||
      (linked && !linked.has(place.styleId))
    )
      continue;
    const effectiveMode =
      show?.sceneMode && show.sceneMode !== "auto"
        ? show.sceneMode
        : (place.autoSceneMode ?? "general");
    const fallbackDist =
      place.stageDistance ?? Math.hypot(place.position.x, place.position.z);
    const score =
      effectiveMode === "cinema"
        ? (place.cinemaScore ?? fallbackDist)
        : effectiveMode === "concert"
          ? (place.concertScore ?? fallbackDist)
          : fallbackDist;
    available.push({
      place,
      id: place.placeId,
      index: place.floorId,
      block: place.entityId,
      row: place.rowIndex ?? place.rowLabel,
      col: place.columnIndex ?? NaN,
      band: place.styleId,
      aisle: place.aisleBefore,
      distance: score,
    });
  }
  return available;
}

/**
 * 为组合套票或整组推荐座位自动匹配可用票种并试算整组金额（单位：分）。
 * 优先按 `preferred` 票种匹配，并将陪同席排在轮椅席之后校验。
 *
 * @param members 目标组合内的座位 ID 列表
 * @param cart 当前购物车条目
 * @param places 场馆位置索引
 * @param show 场次与票价配置
 * @param inv 实时库存映射
 * @param preferred 优先选用的票种 ID
 * @returns 成功时返回合并后的购物车条目与本组价格，失败时返回 `{ error }`
 */
export function quoteGroup(
  members: readonly string[],
  cart: readonly CartItem[],
  places: PlaceIndex,
  show: ShowConfig,
  inv: ReadonlyMap<string, PlaceInventory>,
  preferred?: string,
) {
  // Check the complete selection at checkout. Avoid rebuilding the full row index for each member.
  const offer = { ...show, preventSingles: false };
  const trial = [...cart];
  const group = new Set(members);
  const ordered = members
    .map((id) => places.byId.get(id))
    .sort((a, b) => Number(!!a?.companion) - Number(!!b?.companion));
  for (const p of ordered) {
    if (
      !p ||
      p.kind !== "seat" ||
      p.disabled ||
      inv.get(p.placeId)?.status !== "AVAILABLE"
    )
      return { error: "部分座位已不可售" } as const;
    if (trial.some((c) => c.placeId === p.placeId)) continue;
    const options = priceOptions(show, p.styleId).sort(
      (a, b) => Number(b.id === preferred) - Number(a.id === preferred),
    );
    let reason = "未关联票种";
    const ticket = options.find((t) => {
      const res = validateAddOrUpdate(trial, p, t.id, 1, places, offer, inv);
      reason = res.reason ?? reason;
      return res.ok;
    });
    if (!ticket) return { error: reason } as const;
    trial.push({
      placeId: p.placeId,
      ticketId: ticket.id,
      kind: "seat",
      qty: 1,
    });
  }
  return {
    items: trial,
    price: cartSubtotalCents(
      trial.filter((i) => group.has(i.placeId)),
      places,
      show,
    ),
  } as const;
}
