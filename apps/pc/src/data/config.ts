import { createMockApi } from "./mock";
import { createHttpApi } from "./http";
import type { DataApi } from "./types";

declare global {
  interface Window {
    easyEventsAccessToken?: () => string | Promise<string>;
  }
}
/**
 * 根据环境变量创建对应模式（mock 或 http）的数据访问适配器。
 *
 * @param env Vite 注入的数据源与接口鉴权环境变量
 * @returns 初始化完成的 DataApi 实例
 */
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
