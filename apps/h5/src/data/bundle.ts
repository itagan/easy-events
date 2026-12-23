import {
  findStandingOverlaps as detectStandingOverlaps,
  toVenueDocument,
  type Plan,
} from "@itagan/venue-engine";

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
  city?: string;
  venueName?: string;
  limit?: number | null;
  startsAt?: string;
  extra?: { name: string; price: number };
  saleGroups?: import("@ep/scenarios/performance").SaleGroup[];
  preventSingles?: boolean;
  tickets: PcShowTicketInput[];
  links: Record<string, Record<string, number | null>>;
}

export interface PcH5Bundle {
  schema: "ep-pc-h5-v1";
  plan: Plan;
  show?: PcShowInput;
  /** 售控区预留座位（seatId -> 预留原因） */
  holds?: Record<string, { reason?: string }>;
}

export function findStandingOverlaps(plan: Plan): string[] {
  return detectStandingOverlaps(toVenueDocument(plan)).map((i) => i.message);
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
