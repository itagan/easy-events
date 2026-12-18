import { toVenueDocument, type Plan } from "@ep/venue-sdk";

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

export interface PcH5Bundle {
  schema: "ep-pc-h5-v1";
  plan: Plan;
  show?: PcShowInput;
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
        `站立区「${entity.section || entity.name || "站区"}」与同楼层 ${hitCount} 个座位存在几何重叠`,
      );
    }
  }

  return warnings;
}

function fromBase64Url(b64url: string): Uint8Array {
  const padLen = (4 - (b64url.length % 4)) % 4;
  const b64 = b64url.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat(padLen);
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

export async function decodeH5BundleParam(encoded: string): Promise<string> {
  if (encoded.startsWith("gz_")) {
    if (typeof DecompressionStream === "undefined") {
      throw new Error("当前浏览器不支持解压 H5 快照链接，请使用 JSON 文本导入");
    }
    const bytes = fromBase64Url(encoded.slice(3));
    const stream = new Blob([bytes as BlobPart])
      .stream()
      .pipeThrough(new DecompressionStream("gzip"));
    return await new Response(stream).text();
  }
  if (encoded.startsWith("raw_")) {
    const bytes = fromBase64Url(encoded.slice(4));
    return new TextDecoder().decode(bytes);
  }
  return encoded;
}
