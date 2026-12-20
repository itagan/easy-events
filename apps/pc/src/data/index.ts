import { inject, type InjectionKey } from "vue";
import type { DataApi } from "./types";
export * from "./types";

export const dataKey: InjectionKey<DataApi> = Symbol("EasyEvents data");
/**
 * 从 Vue 依赖注入容器中获取当前生效的数据访问适配器实例。
 *
 * @returns DataApi 实例
 */
export function useData(): DataApi {
  const api = inject(dataKey);
  if (!api) throw Error("未配置 PC 数据访问服务");
  return api;
}
