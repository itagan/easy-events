import type { SceneMode } from "@ep/scenarios/performance";

export interface TicketRule {
  id: string;
  name: string;
  description?: string;
  priceCents: number;
  perOrder: number | null;
  minPerOrder?: number | null;
  quota: number | null;
  saleStartAt?: string;
  saleEndAt?: string;
}

export interface PriceBand {
  id: string;
  name: string;
  color: string;
}

export interface ShowConfig {
  id: string;
  planId: string;
  seriesId?: string;
  city?: string;
  venueId?: string;
  name: string;
  title: string;
  venueName: string;
  address: string;
  mode: "direct" | "zone-first";
  startsAt?: string;
  timeZone?: string;
  allowMove?: boolean;
  sceneMode?: SceneMode;
  formatTag?: string;
  durationMinutes?: number | null;
  requireRealName?: boolean;
  limit: number | null;
  saleGroups?: import("@ep/scenarios/performance").SaleGroup[];
  /** 防孤座规则模式（off 关闭 / warn 仅弱提示不阻断 / block 强拦截） */
  preventSinglesMode?: "off" | "warn" | "block";
  preventSingles?: boolean;
  extra?: { name: string; priceCents: number };
  tickets: TicketRule[];
  linksCents: Record<string, Record<string, number | null>>;
  bandNames?: Record<string, string>;
}

export interface ResolvedTicketOption extends TicketRule {
  unitCents: number;
}

/**
 * 规整场次防孤座规则模式（向后兼容旧版布尔字段 `preventSingles`）。
 *
 * @param show 场次配置
 * @returns 生效的防孤座模式（`"off"` | `"warn"` | `"block"`）
 */
export function resolvePreventSinglesMode(
  show?: Pick<ShowConfig, "preventSingles" | "preventSinglesMode"> | null,
): "off" | "warn" | "block" {
  if (show?.preventSinglesMode) return show.preventSinglesMode;
  return show?.preventSingles ? "block" : "off";
}

/**
 * 判断票种在给定时刻是否处于可售时间窗内。
 *
 * @param ticket 票种规则
 * @param nowMs 当前毫秒时间戳
 * @returns `"upcoming"` | `"active"` | `"ended"`
 */
export function getTicketSaleStatus(
  ticket: Pick<TicketRule, "saleStartAt" | "saleEndAt">,
  nowMs = Date.now(),
): "upcoming" | "active" | "ended" {
  if (ticket.saleStartAt) {
    const start = Date.parse(ticket.saleStartAt);
    if (!Number.isNaN(start) && start > nowMs) return "upcoming";
  }
  if (ticket.saleEndAt) {
    const end = Date.parse(ticket.saleEndAt);
    if (!Number.isNaN(end) && end <= nowMs) return "ended";
  }
  return "active";
}

/**
 * 返回指定价位区允许售卖的所有票种选项及对应单价。
 */
export function priceOptions(
  show: Pick<ShowConfig, "tickets" | "linksCents">,
  bandId: string,
): ResolvedTicketOption[] {
  const links = show.linksCents[bandId];
  if (!links) return [];
  const out: ResolvedTicketOption[] = [];
  for (const ticket of show.tickets) {
    if (!Object.hasOwn(links, ticket.id)) continue;
    const override = links[ticket.id];
    out.push({
      ...ticket,
      unitCents: override === null ? ticket.priceCents : override,
    });
  }
  return out;
}

/**
 * 解析某价位区与票种组合下的单价（单位：分）。
 */
export function resolveUnitCents(
  show: Pick<ShowConfig, "tickets" | "linksCents">,
  bandId: string,
  ticketId: string,
): number | null {
  const option = priceOptions(show, bandId).find((o) => o.id === ticketId);
  return option ? option.unitCents : null;
}

/**
 * 计算指定价位区在当前场次下的最低起步票价（单位：分）。
 * 优先取正价票种的最低价，避免 0 元公益/惠民票导致整档价位区误显为 ¥0；仅当全为 0 元票时返回 0。
 */
export function minBandCents(
  show: Pick<ShowConfig, "tickets" | "linksCents">,
  bandId: string,
): number | null {
  const opts = priceOptions(show, bandId);
  if (!opts.length) return null;
  const paid = opts.filter((o) => o.unitCents > 0);
  const pool = paid.length ? paid : opts;
  return Math.min(...pool.map((o) => o.unitCents));
}

/**
 * 将以分为单位的整数金额格式化为人民币展示字符串。
 *
 * @param cents 金额（分）
 * @returns 如 "¥380" 或 "¥99.5" 的展示文案
 */
export function formatCents(cents: number): string {
  const yuan = cents / 100;
  return Number.isInteger(yuan)
    ? `¥${yuan.toLocaleString("zh-CN")}`
    : `¥${yuan.toFixed(2)}`;
}
