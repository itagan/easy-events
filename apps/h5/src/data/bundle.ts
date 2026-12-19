import {
  decodeVenueBundle,
  findStandingOverlaps as detectStandingOverlaps,
  toVenueDocument,
  type Plan,
  type VenueHandoffBundle,
} from "@ep/venue-sdk";

export interface PcShowTicketInput {
  id: string;
  name: string;
  price: number;
  description?: string;
  perOrder?: number | null;
  quota: number | null;
}

export interface PcShowInput {
  id?: string;
  name?: string;
  limit?: number | null;
  startsAt?: string;
  extra?: { name: string; price: number };
  preventSingles?: boolean;
  tickets: PcShowTicketInput[];
  links: Record<string, Record<string, number | null>>;
}

export type PcH5Bundle = VenueHandoffBundle<PcShowInput>;

export function findStandingOverlaps(plan: Plan): string[] {
  return detectStandingOverlaps(toVenueDocument(plan)).map((i) => i.message);
}

export const decodeH5BundleParam = decodeVenueBundle;
