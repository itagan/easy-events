import type { components } from "../../../../../docs/api/generated";
import type { Show, Item, CounterSale, AttendeeInfo } from "../../tickets/sales";
import type { Binding } from "../../tickets/stock";
import type { Plan } from "@itagan/venue-engine";
type Schema = components["schemas"];
/**
 * 宿主注入的场馆时区编解码器：
 * `encode` 将场馆当地墙上时间转为 ISO 字符串；`decode` 转回 `datetime-local` 字符串。
 */
export interface VenueClock {
  /** IANA 时区名称 */
  zone: string;
  /** 将当地时间字符串编码为 ISO UTC 时间戳 */
  encode: (wallTime: string) => string;
  /** 将 ISO 时间戳解码为表单 `datetime-local` 字符串 */
  decode: (instant: string) => string;
}

/**
 * 将元单位金额安全转换为分单位整数，并校验范围与最多两位小数精度。
 *
 * @param value 金额（元）
 * @returns 金额（分，非负整数）
 */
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
/**
 * 对价位区与票种关联定价映射执行统一的数值单位转换（保留 `null` 继承语义）。
 *
 * @param input 原始关联定价表
 * @param convert 数值转换函数（元->分 或 分->元）
 * @returns 转换后的关联定价表
 */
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
/**
 * 将 PC 内部 `Show` 对象编码为 OpenAPI `Show` 请求体（元转分、当地时间转 UTC）。
 *
 * @param show 内部场次对象
 * @param clock 场馆时区编解码器
 * @returns 协议层场次对象
 */
export function toShow(show: Show, clock: VenueClock): Schema["Show"] {
  const {
    office,
    extra,
    startsAt,
    seriesId,
    city,
    venueId,
    venueName,
    formatTag,
    durationMinutes,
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
    ...(trim(formatTag) ? { formatTag: trim(formatTag) } : {}),
    ...(durationMinutes !== undefined ? { durationMinutes } : {}),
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
    tickets: tickets.map(({ price, saleStartAt, saleEndAt, ...t }) => ({
      ...t,
      ...(saleStartAt ? { saleStartAt: clock.encode(saleStartAt) } : {}),
      ...(saleEndAt ? { saleEndAt: clock.encode(saleEndAt) } : {}),
      priceCents: cents(price),
    })),
    linksCents: links(prices, cents),
  };
}
/**
 * 将 OpenAPI `Show` 响应解码为 PC 内部 `Show` 对象（分转元、UTC 转当地时间）。
 *
 * @param show 协议层场次对象
 * @param clock 场馆时区编解码器
 * @returns 内部场次对象
 */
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
    tickets: tickets.map(({ priceCents, saleStartAt, saleEndAt, ...t }) => ({
      ...t,
      ...(saleStartAt ? { saleStartAt: clock.decode(saleStartAt) } : {}),
      ...(saleEndAt ? { saleEndAt: clock.decode(saleEndAt) } : {}),
      price: priceCents / 100,
    })),
    links: links(linksCents, (n) => n / 100),
  };
}
/**
 * 构建保存整个工作区（座位图 + 全部场次绑定 + 版本号）的 OpenAPI 请求体。
 *
 * @param plan 座位图方案
 * @param bindings 场次绑定列表
 * @param revision 当前乐观锁版本号
 * @param clock 场馆时区编解码器
 * @returns 协议层工作区对象
 */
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
/**
 * 构建锁座请求体。
 *
 * @param items 锁座明细列表
 * @param revision 场次配置版本号
 * @param channel 锁座渠道（观众端或售票处）
 * @returns 协议层锁座请求体
 */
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
/**
 * 构建提交订单请求体（可选附带现场售票结算参数）。
 *
 * @param lockId 锁座单 ID
 * @param extraQty 附加项购买数量
 * @param sale 可选现场售票结算信息
 * @returns 协议层下单请求体
 */
export function orderRequest(
  lockId: string,
  extraQty: number,
  sale?: CounterSale,
  attendees?: AttendeeInfo[],
): Schema["CreateOrder"] {
  const methods = {
    现金: "CASH",
    刷卡机: "CARD_TERMINAL",
    赠票: "COMPLIMENTARY",
  } as const;
  return {
    lockId,
    extraQty,
    ...(attendees?.length ? { attendees } : {}),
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
