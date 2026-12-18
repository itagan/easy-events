import type { PlaceIndex, PlaceRecord } from "./places";
import { priceOptions, resolveUnitCents, type ShowConfig } from "./pricing";

export type PlaceStatus =
  | "AVAILABLE"
  | "LOCKED"
  | "RESERVED"
  | "SOLD"
  | "UNAVAILABLE";

export interface PlaceInventory {
  placeId: string;
  status: PlaceStatus;
  remaining?: number;
  ticketRemaining?: Record<string, number>;
}

export interface CartItem {
  placeId: string;
  kind: "seat" | "standing";
  ticketId: string;
  qty: number;
  conflictReason?: string;
}

export interface ValidationResult {
  ok: boolean;
  reason?: string;
  warning?: string;
}

export function cartTotalQty(cart: readonly CartItem[]): number {
  return cart.reduce((sum, item) => sum + item.qty, 0);
}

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
    (c) => c.placeId === place.placeId && c.ticketId === ticketId,
  );
  const prevQty = prevItem?.qty ?? 0;
  const totalAfter = cartTotalQty(cart) - prevQty + nextQty;
  if (show.limit !== null && totalAfter > show.limit) {
    return { ok: false, reason: `每单最多限购 ${show.limit} 张` };
  }

  // Per-ticket limit
  if (ticket.perOrder !== null) {
    const ticketTotalAfter =
      cart
        .filter((c) => c.ticketId === ticketId)
        .reduce((s, c) => s + c.qty, 0) -
      prevQty +
      nextQty;
    if (ticketTotalAfter > ticket.perOrder) {
      return {
        ok: false,
        reason: `「${ticket.name}」每单限购 ${ticket.perOrder} 张`,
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
  if (
    show.preventSingles &&
    place.kind === "seat" &&
    !prevItem &&
    wouldCreateOrphanSeat(cart, place, places, invMap)
  ) {
    warning = "提示：该选法将在同排留下单个孤立空座";
  }

  return { ok: true, warning };
}

export function wouldCreateOrphanSeat(
  cart: readonly CartItem[],
  candidate: PlaceRecord,
  places: PlaceIndex,
  invMap: ReadonlyMap<string, PlaceInventory>,
): boolean {
  const entitySeats = places.seatsByEntity.get(candidate.entityId);
  if (!entitySeats) return false;
  const rowSeats = entitySeats
    .filter(
      (s) =>
        s.rowLabel === candidate.rowLabel &&
        (s.styleId ?? "") === candidate.styleId,
    )
    .sort((a, b) => (a.columnIndex ?? 0) - (b.columnIndex ?? 0));

  if (rowSeats.length < 3) return false;

  const selected = new Set(cart.map((c) => c.placeId));
  selected.add(candidate.placeId);

  const isOccupied = (id: string) => {
    if (selected.has(id)) return true;
    const inv = invMap.get(id);
    return !inv || inv.status !== "AVAILABLE";
  };

  for (let i = 0; i < rowSeats.length; i++) {
    const cur = rowSeats[i];
    if (isOccupied(cur.id)) continue;

    const prev = i > 0 ? rowSeats[i - 1] : null;
    const next = i + 1 < rowSeats.length ? rowSeats[i + 1] : null;

    const prevBlocked =
      !prev ||
      cur.aisleBefore ||
      (prev.columnIndex !== undefined &&
        cur.columnIndex !== undefined &&
        cur.columnIndex - prev.columnIndex > 1) ||
      isOccupied(prev.id);

    const nextBlocked =
      !next ||
      next.aisleBefore ||
      (next.columnIndex !== undefined &&
        cur.columnIndex !== undefined &&
        next.columnIndex - cur.columnIndex > 1) ||
      isOccupied(next.id);

    if (prevBlocked && nextBlocked) {
      if (
        (prev && prev.id === candidate.placeId) ||
        (next && next.id === candidate.placeId)
      ) {
        return true;
      }
    }
  }
  return false;
}

export function reconcileCartWithInventory(
  cart: readonly CartItem[],
  places: PlaceIndex,
  show: ShowConfig,
  invMap: ReadonlyMap<string, PlaceInventory>,
): CartItem[] {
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
    const { conflictReason: _cleared, ...clean } = item;
    return clean;
  });
}

export function validateCheckoutPairing(
  cart: readonly CartItem[],
  places: PlaceIndex,
): string | null {
  if (cart.some((c) => !!c.conflictReason)) {
    return "购物车中存在冲突座位，请先处理后再确认";
  }
  const { wheelchair, companion } = countAccessible(cart, places);
  if (companion > wheelchair) {
    return "陪同座数量不能超过轮椅席位，请补充轮椅位或移除陪同座";
  }
  return null;
}

export interface RecommendOptions {
  floorId?: string;
  entityId?: string;
  bandId?: string;
}

/**
 * Find the best contiguous available seats (1..N) prioritized by proximity and centrality to the stage.
 * Respects aisles (aisleBefore), missing column gaps, and excludes accessible/companion seats.
 */
export function findBestContiguousSeats(
  count: number,
  places: PlaceIndex,
  show: ShowConfig,
  invMap: ReadonlyMap<string, PlaceInventory>,
  options: RecommendOptions = {},
): PlaceRecord[] {
  if (count < 1) return [];

  const groups = new Map<string, PlaceRecord[]>();
  for (const place of places.byId.values()) {
    if (place.kind !== "seat") continue;
    if (place.accessible || place.companion) continue;
    if (options.floorId && place.floorId !== options.floorId) continue;
    if (options.entityId && place.entityId !== options.entityId) continue;
    if (options.bandId && options.bandId !== "all" && place.styleId !== options.bandId) {
      continue;
    }
    if (priceOptions(show, place.styleId).length === 0) continue;
    const inv = invMap.get(place.placeId);
    if (!inv || inv.status !== "AVAILABLE") continue;

    const key = `${place.entityId}::${place.rowLabel}::${place.styleId}`;
    const list = groups.get(key) ?? [];
    list.push(place);
    groups.set(key, list);
  }

  let bestRun: PlaceRecord[] = [];
  let bestScore = Number.POSITIVE_INFINITY;

  for (const row of groups.values()) {
    if (row.length < count) continue;
    row.sort((a, b) => (a.columnIndex ?? 0) - (b.columnIndex ?? 0));

    let run: PlaceRecord[] = [];
    for (let i = 0; i < row.length; i++) {
      const cur = row[i];
      if (run.length === 0) {
        run = [cur];
      } else {
        const prev = run[run.length - 1];
        const contiguous =
          !cur.aisleBefore &&
          prev.columnIndex !== undefined &&
          cur.columnIndex !== undefined &&
          cur.columnIndex - prev.columnIndex === 1;
        if (contiguous) {
          run.push(cur);
        } else {
          run = [cur];
        }
      }

      if (run.length >= count) {
        const slice = run.slice(run.length - count);
        const avgZ = slice.reduce((s, p) => s + p.position.z, 0) / count;
        const avgAbsX =
          slice.reduce((s, p) => s + Math.abs(p.position.x), 0) / count;
        const score = avgZ + avgAbsX * 0.35;
        if (score < bestScore) {
          bestScore = score;
          bestRun = slice;
        }
      }
    }
  }

  return bestRun;
}
