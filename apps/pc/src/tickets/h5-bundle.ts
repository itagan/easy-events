import { toVenueDocument, type Plan } from "@ep/venue-model";
import type { Show } from "./sales";

export interface PcH5Bundle {
  schema: "ep-pc-h5-v1";
  plan: Plan;
  show?: Show;
}

export function findStandingOverlaps(plan: Plan): string[] {
  const doc = toVenueDocument(plan);
  const warnings: string[] = [];
  const seatRadius = 0.22;

  for (const entity of doc.entities) {
    if (entity.kind !== "standing") continue;
    const hw = Math.max(0.1, entity.width / 2);
    const hd = Math.max(0.1, entity.depth / 2);
    const cx = entity.position.x;
    const cz = entity.position.z;

    let hitCount = 0;
    for (const seat of doc.seats) {
      if (seat.floorId !== entity.floorId) continue;
      if (
        Math.abs(seat.position.x - cx) <= hw + seatRadius &&
        Math.abs(seat.position.z - cz) <= hd + seatRadius
      ) {
        hitCount++;
      }
    }
    if (hitCount > 0) {
      warnings.push(
        `站立区「${entity.section || entity.name || "站区"}」与同楼层 ${hitCount} 个座位存在几何重叠，建议移开后再导出`,
      );
    }
  }

  return warnings;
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

export async function buildH5PreviewUrl(
  bundle: PcH5Bundle,
  h5Origin = "http://localhost:5181",
): Promise<string> {
  const encoded = await encodeH5Bundle(bundle);
  return `${h5Origin.replace(/\/$/, "")}/#/shows/pc-custom/seats?bundle=${encodeURIComponent(encoded)}`;
}
