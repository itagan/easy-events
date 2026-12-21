import type { components } from "../../../../../docs/api/generated";
import type { Show, Item, CounterSale } from "../../tickets/sales";
import type { Binding } from "../../tickets/stock";
import type { Plan } from "@itagan/venue-engine";
type Schema = components["schemas"];
// 时间转换由宿主注入，encode 处理场馆当地时间，decode 返回 datetime-local 字符串。
export interface VenueClock {
  zone: string;
  encode: (wallTime: string) => string;
  decode: (instant: string) => string;
}
function cents(value: number) {
  const n = Math.round(value * 100);
  if (
    !Number.isSafeInteger(n) ||
    value < 0 ||
    value > 9999999 ||
    Math.abs(n - value * 100) > 1e-6
  )
    throw new RangeError("金额须在 0–9999999 元内，最多两位小数");
  return n;
}
function links(
  input: Show["links"],
  convert: (n: number) => number,
): Show["links"] {
  return Object.fromEntries(
    Object.entries(input).map(([band, options]) => [
      band,
      Object.fromEntries(
        Object.entries(options).map(([ticket, n]) => [
          ticket,
          n === null ? null : convert(n),
        ]),
      ),
    ]),
  );
}
export function toShow(show: Show, clock: VenueClock): Schema["Show"] {
  const {
    office,
    extra,
    startsAt,
    seriesId,
    city,
    venueId,
    venueName,
    tickets,
    links: prices,
    ...rest
  } = show;
  const trim = (v?: string) => (v && v.trim() ? v.trim() : undefined);
  return {
    ...rest,
    ...(trim(seriesId) ? { seriesId: trim(seriesId) } : {}),
    ...(trim(city) ? { city: trim(city) } : {}),
    ...(trim(venueId) ? { venueId: trim(venueId) } : {}),
    ...(trim(venueName) ? { venueName: trim(venueName) } : {}),
    currency: "CNY",
    timeZone: clock.zone,
    ...(startsAt ? { startsAt: clock.encode(startsAt) } : {}),
    ...(office
      ? {
          office: {
            ...office,
            start: office.start ? clock.encode(office.start) : undefined,
            end: office.end ? clock.encode(office.end) : undefined,
          },
        }
      : {}),
    ...(extra
      ? { extra: { name: extra.name, priceCents: cents(extra.price) } }
      : {}),
    tickets: tickets.map(({ price, ...t }) => ({
      ...t,
      priceCents: cents(price),
    })),
    linksCents: links(prices, cents),
  };
}
export function fromShow(show: Schema["Show"], clock: VenueClock): Show {
  const {
    office,
    extra,
    startsAt,
    tickets,
    linksCents,
    currency,
    timeZone,
    ...rest
  } = show;
  if (currency !== "CNY" || timeZone !== clock.zone)
    throw Error("请使用场次对应的币种和时区");
  return {
    ...rest,
    ...(startsAt ? { startsAt: clock.decode(startsAt) } : {}),
    ...(office
      ? {
          office: {
            ...office,
            start: office.start ? clock.decode(office.start) : "",
            end: office.end ? clock.decode(office.end) : "",
          },
        }
      : {}),
    ...(extra
      ? { extra: { name: extra.name, price: extra.priceCents / 100 } }
      : {}),
    tickets: tickets.map(({ priceCents, ...t }) => ({
      ...t,
      price: priceCents / 100,
    })),
    links: links(linksCents, (n) => n / 100),
  };
}
export function toWorkspace(
  plan: Plan,
  bindings: Binding[],
  revision: number,
  clock: VenueClock,
): Schema["Workspace"] {
  return {
    plan,
    revision,
    bindings: bindings.map(({ show, ...b }) => ({
      ...b,
      show: toShow(show, clock),
    })),
  };
}
export function lockRequest(
  items: Item[],
  revision: number,
  channel: Schema["CreateLock"]["channel"] = "BUYER",
): Schema["CreateLock"] {
  return {
    revision,
    channel,
    items: items.map(({ place, ticket, qty }) => ({
      placeId: place.id,
      ticketId: ticket,
      qty,
    })),
  };
}
export function orderRequest(
  lockId: string,
  extraQty: number,
  sale?: CounterSale,
): Schema["CreateOrder"] {
  const methods = {
    现金: "CASH",
    刷卡机: "CARD_TERMINAL",
    赠票: "COMPLIMENTARY",
  } as const;
  return {
    lockId,
    extraQty,
    ...(sale
      ? {
          counter: {
            method: methods[sale.method],
            discountPercent: sale.discount,
            ...(sale.override === null
              ? {}
              : { overrideCents: cents(sale.override) }),
          },
        }
      : {}),
  };
}
