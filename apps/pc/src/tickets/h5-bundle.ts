import {
  findStandingOverlaps as detectStandingOverlaps,
  toVenueDocument,
  type Plan,
} from "@ep/venue-model";
import type { Show } from "./sales";

export interface PcH5Bundle {
  schema: "ep-pc-h5-v1";
  plan: Plan;
  show?: Show;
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

export async function buildH5PreviewUrl(
  bundle: PcH5Bundle,
  h5Origin = "http://localhost:5181",
): Promise<string> {
  const encoded = await encodeH5Bundle(bundle);
  return `${h5Origin.replace(/\/$/, "")}/#/shows/pc-custom/seats?bundle=${encodeURIComponent(encoded)}`;
}
