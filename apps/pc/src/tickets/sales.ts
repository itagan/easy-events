import { ticketCapacity, stageMetric, bestRun, wholeSeatIds, groupIssue } from "@ep/scenarios/performance";
import { type Plan } from "@itagan/venue-engine";
import { seats, uid } from "@itagan/venue-engine/layout";
import { world } from "@itagan/venue-engine/geometry";
export type Ticket = {
  id: string;
  name: string;
  price: number;
  description?: string;
  perOrder?: number | null;
  quota: number | null;
};
export type Show = {
  id: string;
  seriesId?: string;
  city?: string;
  venueId?: string;
  venueName?: string;
  name: string;
  limit: number | null;
  allowMove?: boolean;
  startsAt?: string;
  office?: {
    discount: boolean;
    override: boolean;
    instructions: string;
    start: string;
    end: string;
    only?: string[];
  };
  extra?: { name: string; price: number };
  saleGroups?: import("@ep/scenarios/performance").SaleGroup[];
  preventSingles?: boolean;
  tickets: Ticket[];
  // A missing key means unlinked. Null inherits the base price, zero is a free ticket.
  links: Record<string, Record<string, number | null>>;
};
export function newShow(plan: Plan, i: number): Show {
  const tickets = [
    { id: uid(), name: "全价票", price: i ? 480 : 580, quota: null },
    { id: uid(), name: "学生票", price: i ? 280 : 380, quota: null },
  ];
  const show: Show = {
    id: uid(),
    name:
      i === 0 ? "周五 · 19:30" : i === 1 ? "周六 · 19:30" : "场次 " + (i + 1),
    limit: 6,
    tickets,
    links: {},
  };
  for (const b of plan.bands) {
    if (!["贵宾席", "标准席", "经济席"].includes(b.name)) {
      show.links[b.id] = {};
      continue;
    }
    const premium = b.name === "贵宾席",
      economy = b.name === "经济席";
    show.links[b.id] = {
      [tickets[0].id]: premium
        ? tickets[0].price + 300
        : economy
          ? tickets[0].price - 200
          : null,
    };
    if (!premium)
      show.links[b.id][tickets[1].id] = economy ? tickets[1].price - 100 : null;
  }
  return show;
}
export function priceOptions(show: Show, band: string) {
  const links = show.links[band] || {};
  return show.tickets
    .filter((t) => Object.hasOwn(links, t.id))
    .map((t) => ({ ...t, price: links[t.id] ?? t.price }));
}
export function validateShow(show: Show, plan?: Plan) {
  if (plan && show.saleGroups?.length) {
    const issue = groupIssue(
      show.saleGroups,
      inventory(plan)
        .filter((p) => !p.standing)
        .map((p) => p.id),
      show.limit,
    );
    if (issue) return issue;
  }
  const price = (n: number) =>
    Number.isFinite(n) &&
    n >= 0 &&
    n <= 9999999 &&
    Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;
  const office = show.office;
  if (office?.start && office.end && office.start >= office.end)
    return "现场销售结束时间须晚于开始时间";
  if (office?.only && !show.tickets.some((t) => office.only?.includes(t.id)))
    return "请勾选现场可售票种";
  if (!show.name.trim()) return "请填写场次名称";
  if (show.extra && (!show.extra.name.trim() || !price(show.extra.price)))
    return "请填写附加项名称和有效价格";
  if (
    show.limit !== null &&
    (!Number.isInteger(show.limit) || show.limit < 1 || show.limit > 100)
  )
    return "每单限购须为 1 至 100 的整数";
  const names = new Set<string>();
  for (const t of show.tickets) {
    if (!t.name.trim() || names.has(t.name.trim()))
      return "票种名称不能为空或重复";
    names.add(t.name.trim());
    if (!price(t.price)) return "金额须为非负数，最多两位小数";
    if (t.perOrder != null && (!Number.isInteger(t.perOrder) || t.perOrder < 1))
      return "票种每单上限须为正整数或留空";
    if (t.quota !== null && (!Number.isInteger(t.quota) || t.quota < 1))
      return "票种限量须为正整数或留空";
  }
  if (
    Object.values(show.links).some((group) =>
      Object.values(group).some((n) => n !== null && !price(n)),
    )
  )
    return "分区价格无效，请输入非负金额或留空";
}
export function inventory(plan: Plan) {
  return plan.areas.flatMap((area, index) => {
    const scale = plan.metersPerUnit;
    const distanceToStage = stageMetric(area.blocks.map(b => ({
      id: b.id, name: b.name, kind: b.kind, objectType: b.objectType,
      x: b.x * scale, z: b.y * scale,
    })));
    return area.blocks.flatMap((b) => {
      const section = b.section || b.name;
      const basic = { index, area: area.name, section, block: b.id };
      const list = seats(b).map((s) => {
        const pos = world(b, s);
        return {
          ...basic,
          id: s.id,
          band: s.band,
          label: (s.row ? s.row + "排 " : "") + s.num + "座",
          note: s.note,
          accessible: !!s.accessible,
          companion: !!s.companion,
          capacity: 1,
          standing: false,
          row: s.rowIndex,
          col: s.columnIndex,
          aisle: s.aisleBefore,
          distance: distanceToStage(pos.x * scale, pos.y * scale, s.x * scale, s.rowIndex * b.step * scale),
        };
      });
      if (b.kind === "standing")
        list.push({
          ...basic,
          id: b.id,
          band: b.band,
          label: "站区",
          note: "",
          accessible: false,
          companion: false,
          capacity: b.capacity,
          standing: true,
          row: 0,
          col: 0,
          aisle: false,
          distance: Infinity,
        });
      return list;
    });
  });
}
export type Place = ReturnType<typeof inventory>[number];
export type Item = { place: Place; ticket: string; qty: number };
export function balance(cart: Item[]) {
  return cart.reduce(
    (sum, i) =>
      sum + i.qty * (i.place.companion ? -1 : i.place.accessible ? 1 : 0),
    0,
  );
}
export function addItem(
  show: Show,
  cart: Item[],
  place: Place,
  preferred?: string,
) {
  if (place.companion && balance(cart) <= 0)
    return "每个陪同座位需配一个轮椅位";
  if (cart.reduce((n, i) => n + i.qty, 0) >= (show.limit ?? Infinity))
    return "每单最多选择 " + show.limit + " 张";
  const options = priceOptions(show, place.band);
  if (!options.length) return "该价位区未关联票种，暂不可选";
  const used = cart.filter((i) => i.place.id === place.id);
  if (used.reduce((n, i) => n + i.qty, 0) >= place.capacity)
    return "该位置已选满";
  const eligible = options.filter(
    (t) =>
      quantity(cart, t.id) <
      ticketCapacity(t),
  );
  const t = eligible.find((t) => t.name === preferred) ?? eligible[0];
  if (!t) return "该区可用票种已达限量";
  const existing = used.find((i) => i.ticket === t.id);
  if (existing) existing.qty++;
  else cart.push({ place, ticket: t.id, qty: 1 });
}
export function quantity(cart: Item[], id: string) {
  return cart.reduce((n, i) => n + (i.ticket === id ? i.qty : 0), 0);
}
export function totalCents(show: Show, cart: Item[]) {
  return cart.reduce(
    (sum, i) =>
      sum +
      i.qty *
        Math.round(
          priceOptions(show, i.place.band).find((t) => t.id === i.ticket)!
            .price * 100,
        ),
    0,
  );
}
// Iterate in physical seat order. A numbering reversal or odd/even labels never change adjacency.
export function recommend(
  show: Show,
  places: Place[],
  cart: Item[],
  count: number,
  accept: (trial: Item[]) => boolean = () => true,
  preferred?: string,
) {
  const taken = new Set(cart.map((i) => i.place.id));
  let best: Item[] | undefined;
  const whole = wholeSeatIds(show.saleGroups);
  const eligible = places.filter(
    (p) =>
      !whole.has(p.id) &&
      !p.standing &&
      !p.accessible &&
      !p.companion &&
      !taken.has(p.id) &&
      priceOptions(show, p.band).length,
  );
  bestRun(eligible, count, (run) => {
    const trial = cart.map((i) => ({ ...i }));
    if (run.some((v) => addItem(show, trial, v, preferred)) || !accept(trial))
      return false;
    best = trial;
    return true;
  });
  return best;
}
export const money = (n: number) =>
  "¥" +
  Number(n).toLocaleString("zh-CN", {
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  });

export function officeShow(show: Show) {
  const only = show.office?.only;
  return only
    ? { ...show, tickets: show.tickets.filter((t) => only.includes(t.id)) }
    : show;
}
export function officeClosed(show: Show, now: number) {
  const o = show.office;
  return (
    !o ||
    !!(
      (o.start && Date.parse(o.start) > now) ||
      (o.end && Date.parse(o.end) <= now)
    )
  );
}
export type CounterSale = {
  method: "现金" | "刷卡机" | "赠票";
  discount: number;
  override: number | null;
};
export function payable(cents: number, sale?: CounterSale) {
  if (!sale) return cents;
  if (sale.method === "赠票") return 0;
  const base = sale.override === null ? cents : Math.round(sale.override * 100);
  return Math.round((base * (100 - sale.discount)) / 100);
}
