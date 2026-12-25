export interface TicketRule {
  id: string;
  name: string;
  description?: string;
  priceCents: number;
  perOrder: number | null;
  quota: number | null;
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
  limit: number | null;
  saleGroups?: import("@ep/scenarios/performance").SaleGroup[];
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
