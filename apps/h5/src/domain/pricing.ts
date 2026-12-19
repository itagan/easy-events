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
  name: string;
  title: string;
  venueName: string;
  address: string;
  mode: "direct" | "zone-first";
  startsAt?: string;
  timeZone?: string;
  limit: number | null;
  saleGroups?: import("@ep/venue-sdk/performance").SaleGroup[];
  preventSingles?: boolean;
  extra?: { name: string; priceCents: number };
  tickets: TicketRule[];
  linksCents: Record<string, Record<string, number | null>>;
  bandNames?: Record<string, string>;
}

export interface ResolvedTicketOption extends TicketRule {
  unitCents: number;
}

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

export function resolveUnitCents(
  show: Pick<ShowConfig, "tickets" | "linksCents">,
  bandId: string,
  ticketId: string,
): number | null {
  const option = priceOptions(show, bandId).find((o) => o.id === ticketId);
  return option ? option.unitCents : null;
}

export function minBandCents(
  show: Pick<ShowConfig, "tickets" | "linksCents">,
  bandId: string,
): number | null {
  const opts = priceOptions(show, bandId);
  if (!opts.length) return null;
  return Math.min(...opts.map((o) => o.unitCents));
}

export function formatCents(cents: number): string {
  const yuan = cents / 100;
  return Number.isInteger(yuan)
    ? `¥${yuan.toLocaleString("zh-CN")}`
    : `¥${yuan.toFixed(2)}`;
}
