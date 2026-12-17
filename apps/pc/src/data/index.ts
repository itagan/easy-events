import { inject, type InjectionKey } from "vue";
import type { DataApi } from "./types";
export * from "./types";

export const dataKey: InjectionKey<DataApi> = Symbol("EasyEvents data");
export function useData(): DataApi {
  const api = inject(dataKey);
  if (!api) throw Error("未配置 PC 数据访问服务");
  return api;
}
