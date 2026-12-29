import type { components } from "../../../../../docs/api/generated";
import type { Show, Item, CounterSale, AttendeeInfo } from "../../tickets/sales";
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
 * 将 SDK `Plan`（含 `readonly string[]` 的 `Override.tags`）无损转换为 OpenAPI 可变协议 `Plan` 类型。
 *
 * @param plan SDK 座位图对象
 * @returns 符合 OpenAPI `Plan` 结构的深拷贝对象
 */
export function toWirePlan(plan: Plan): Schema["Plan"] {
  return structuredClone(plan) as Schema["Plan"];
}

/**
 * 构建纯设计器保存草稿请求体（与场次/订单完全解耦）。
 *
 * @param plan 座位图方案
 * @param draftRevision 当前草稿乐观锁版本号（0 表示新建）
 * @returns 协议层草稿保存请求体
 */
export function toPlanDraftRequest(
  plan: Plan,
  draftRevision: number,
): Schema["SavePlanDraft"] {
  return {
    plan: toWirePlan(plan),
    draftRevision,
  };
}
/**
 * 构建创建场次并绑定明确座位图版本的请求体。
 *
 * @param planId 座位图 ID
 * @param planVersion 绑定的不可变座位图版本号
 * @param show 内部场次对象
 * @param clock 场馆时区编解码器
 * @param options 可选场次状态与标签转预留配置
 * @returns 协议层创建场次请求体
 */
export function toCreateShowRequest(
  planId: string,
  planVersion: number,
  show: Show,
  clock: VenueClock,
  options?: { status?: Schema["ShowStatus"]; holdTags?: string[] },
): Schema["CreateShow"] {
  return {
    planId,
    planVersion,
    ...(options?.status ? { status: options.status } : {}),
    ...(options?.holdTags?.length ? { holdTags: options.holdTags } : {}),
    show: toShow(show, clock),
  };
}
/**
 * 构建更新场次规则与票务配置的请求体（不改动图纸几何）。
 *
 * @param show 内部场次对象
 * @param showRevision 当前场次配置版本号
 * @param clock 场馆时区编解码器
 * @param status 可选场次状态
 * @returns 协议层更新场次请求体
 */
export function toUpdateShowRequest(
  show: Show,
  showRevision: number,
  clock: VenueClock,
  status?: Schema["ShowStatus"],
): Schema["UpdateShow"] {
  return {
    showRevision,
    ...(status ? { status } : {}),
    show: toShow(show, clock),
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
