import { createMockApi } from "./mock";
import { createHttpApi } from "./http";
import type { DataApi } from "./types";

declare global {
  interface Window {
    easyEventsAccessToken?: () => string | Promise<string>;
  }
}
export function createDataApi(env: {
  VITE_DATA_SOURCE?: string;
  VITE_API_BASE_URL?: string;
  VITE_API_TOKEN?: string;
}): DataApi {
  const mode = env.VITE_DATA_SOURCE?.trim() || "mock";
  if (mode === "mock") return createMockApi();
  if (mode !== "http") throw Error("VITE_DATA_SOURCE 仅支持 mock 或 http");
  return createHttpApi({
    baseUrl: env.VITE_API_BASE_URL?.trim() || "/api/v1",
    token: () => window.easyEventsAccessToken?.() || env.VITE_API_TOKEN?.trim(),
  });
}
