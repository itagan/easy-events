import { findStandingOverlaps as detectStandingOverlaps, summarizeVenueEntities, toVenueDocument, type Plan } from "@itagan/venue-engine";
import { DEFAULT_H5_ORIGIN } from "../../../../config/h5-preview";
import type { Show } from "./sales";

export interface PcH5Bundle {
  schema: "ep-pc-h5-v1";
  plan: Plan;
  show?: Show;
  /** 售控区预留座位（seatId -> 预留原因），供 H5 同步不可售状态 */
  holds?: Record<string, { reason?: string }>;
}

export interface BundleStats {
  floors: number;
  seatCount: number;
  standingZones: number;
  standingCapacity: number;
  bandCount: number;
  recommendedMode: "direct" | "zone-first";
  warnings: string[];
}

export function analyzePlanForH5(plan: Plan, show?: Show): BundleStats {
  const doc = toVenueDocument(plan);
  const summaries = summarizeVenueEntities(doc);
  let standingZones = 0;
  let standingCapacity = 0;
  for (const s of summaries) {
    if (s.kind === "standing") {
      standingZones++;
      standingCapacity += s.totalCount;
    }
  }
  const seatCount = doc.seats.length;
  const warnings = detectStandingOverlaps(doc).map(
    (issue) => `${issue.message}，建议移开后再导出`,
  );
  if (seatCount === 0 && standingCapacity === 0) {
    warnings.push("当前设计暂无可选座位或站立区，导入 H5 后观众无法下单");
  }
  if (show && (!show.tickets || show.tickets.length === 0)) {
    warnings.push("所选场次尚未配置票种，H5 将使用默认演示票种规则");
  }
  return {
    floors: doc.floors.length,
    seatCount,
    standingZones,
    standingCapacity,
    bandCount: plan.bands.length,
    recommendedMode: seatCount >= 1000 ? "zone-first" : "direct",
    warnings,
  };
}

export function findStandingOverlaps(plan: Plan): string[] {
  return detectStandingOverlaps(toVenueDocument(plan)).map(
    (issue) => `${issue.message}，建议移开后再导出`,
  );
}

function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function encodeH5Bundle(bundle: PcH5Bundle): Promise<string> {
  const json = JSON.stringify(bundle);
  const raw = new TextEncoder().encode(json);

  if (typeof CompressionStream !== "undefined") {
    const stream = new Blob([raw])
      .stream()
      .pipeThrough(new CompressionStream("gzip"));
    const compressed = new Uint8Array(await new Response(stream).arrayBuffer());
    return "gz_" + toBase64Url(compressed);
  }
  return "raw_" + toBase64Url(raw);
}

export { DEFAULT_H5_ORIGIN };

export async function buildH5PreviewUrl(
  bundle: PcH5Bundle,
  h5Origin = DEFAULT_H5_ORIGIN,
  target: "seats" | "detail" = "seats",
): Promise<string> {
  const encoded = await encodeH5Bundle(bundle);
  const route = target === "detail" ? "/#/shows/pc-custom" : "/#/shows/pc-custom/seats";
  return `${h5Origin.replace(/\/$/, "")}${route}?bundle=${encodeURIComponent(encoded)}`;
}
