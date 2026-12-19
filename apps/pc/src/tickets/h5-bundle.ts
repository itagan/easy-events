import {
  analyzeVenueForHandoff,
  encodeVenueBundle,
  findStandingOverlaps as detectStandingOverlaps,
  toVenueDocument,
  type Plan,
  type VenueHandoffBundle,
  type VenueHandoffStats,
} from "@ep/venue-model";
import type { Show } from "./sales";

export type PcH5Bundle = VenueHandoffBundle<Show>;
export type BundleStats = VenueHandoffStats;

export function analyzePlanForH5(plan: Plan, show?: Show): BundleStats {
  return analyzeVenueForHandoff(plan, {
    hasTickets: show ? Boolean(show.tickets?.length) : undefined,
  });
}

export function findStandingOverlaps(plan: Plan): string[] {
  return detectStandingOverlaps(toVenueDocument(plan)).map(
    (issue) => `${issue.message}，建议移开后再导出`,
  );
}

export const encodeH5Bundle = (bundle: PcH5Bundle) => encodeVenueBundle(bundle);

export async function buildH5PreviewUrl(
  bundle: PcH5Bundle,
  h5Origin = "http://localhost:5181",
  target: "seats" | "detail" = "seats",
): Promise<string> {
  const encoded = await encodeVenueBundle(bundle);
  const route =
    target === "detail" ? "/#/shows/pc-custom" : "/#/shows/pc-custom/seats";
  return `${h5Origin.replace(/\/$/, "")}${route}?bundle=${encodeURIComponent(encoded)}`;
}
