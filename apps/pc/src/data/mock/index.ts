import { sample } from "@ep/scenarios/fixtures";
import { type Plan } from "@itagan/venue-engine";
import { clone, validate } from "@itagan/venue-engine/core";
import { newShow, validateShow } from "../../tickets/sales";
import { checkUpdate, type Binding } from "../../tickets/stock";
import { type DataApi, DataError } from "../types";
import {
  browserStorage,
  parse,
  plansKey,
  showKey,
  put,
  type MockStorage,
} from "./storage";
import { createStockApi, readStock } from "./stock";

/**
 * 创建基于 `MockStorage`（默认浏览器 `localStorage` + Web Locks）的 PC `DataApi` 实现。
 *
 * @param store 可注入的存储适配器（测试中可传入内存实现）
 * @returns `mock` 模式的数据访问实例
 */
export function createMockApi(store: MockStorage = browserStorage): DataApi {
  /**
   * 解析并校验座位图列表 JSON，格式非法时抛出 `INVALID_DATA`。
   */
  function plansFrom(raw: string | null) {
    const plans = parse<Plan[] | null>(raw, null);
    if (
      plans &&
      (!Array.isArray(plans) ||
        plans.some((p) => !p?.id || !p.areas?.length || !p.bands?.length))
    )
      throw new DataError("INVALID_DATA", "图库格式无效");
    return plans;
  }
  /**
   * 解析并校验场次绑定列表 JSON，格式非法时抛出 `INVALID_DATA`。
   */
  function bindingsFrom(raw: string | null) {
    const records = parse<Binding[]>(raw, []);
    if (
      !Array.isArray(records) ||
      records.some(
        (b) =>
          !b?.map?.areas?.length ||
          !b.show?.id ||
          !b.show.links ||
          !Array.isArray(b.show.tickets),
      )
    )
      throw new DataError("INVALID_DATA", "场次配置格式无效");
    return records;
  }
  let baseline: Plan[] | null = null;
  let seed: Plan[] | undefined;
  /**
   * 将当前编辑的座位图合入存储列表，若基线已被其他标签页修改则抛出 `PLAN_CONFLICT`。
   */
  function merge(plan: Plan, raw: string | null) {
    const error = validate(plan);
    if (error) throw Error(error);
    const current = plansFrom(raw);
    const previous = baseline?.find((p) => p.id === plan.id);
    const latest = current?.find((p) => p.id === plan.id);
    if (JSON.stringify(previous) !== JSON.stringify(latest))
      throw new DataError(
        "PLAN_CONFLICT",
        "其他页面已更新此图，草稿已保留。请在编辑器另存为新图或刷新加载最新版",
      );
    return [
      plan,
      ...(current ?? (baseline ? [] : (seed ?? []))).filter(
        (p) => p.id !== plan.id,
      ),
    ];
  }
  return {
    mode: "mock",
    async listPlans() {
      baseline = plansFrom(store.read(plansKey));
      return clone(baseline?.length ? baseline : (seed ??= [sample()]));
    },
    savePlan(input) {
      const plan = clone(input);
      return store.lock(plansKey, () => {
        const all = merge(plan, store.read(plansKey));
        put(store, plansKey, JSON.stringify(all));
        baseline = all;
        return clone(all);
      });
    },
    async getWorkspace(plan) {
      const revision = store.read(showKey(plan.id));
      const bindings = bindingsFrom(revision);
      if (!bindings.length)
        return {
          revision: null,
          bindings: [0, 1].map((i) => ({
            map: clone(plan),
            show: newShow(plan, i),
          })),
        };
      return { bindings, revision };
    },
    saveWorkspace(input, workspace) {
      const plan = clone(input),
        bindings = clone(workspace.bindings),
        version = workspace.revision;
      const key = showKey(plan.id);
      return store.lock(plansKey, () =>
        store.lock(key, () => {
          const raw = store.read(key);
          const stored = bindingsFrom(raw);
          if ((stored.length ? raw : null) !== version)
            throw new DataError(
              "REVISION_CONFLICT",
              "其他页面已保存配置，请重新打开票务页面",
            );
          const names = new Set<string>(),
            ids = new Set<string>();
          for (const next of bindings) {
            const { show, map } = next;
            const issue = validateShow(show,map) || validate(map);
            if (issue) throw Error(issue);
            if (
              map.id !== plan.id ||
              ids.has(show.id) ||
              names.has(show.name.trim())
            )
              throw Error("场次与图不匹配，或场次重复");
            ids.add(show.id);
            names.add(show.name.trim());
            const before = stored.find((b) => b.show.id === show.id);
            if (before) {
              const issue = checkUpdate(
                before,
                next,
                readStock(store, show.id),
              );
              if (issue) throw Error(show.name + " · " + issue);
            }
          }
          if (stored.some((b) => !ids.has(b.show.id)))
            throw Error("不能遗漏已有场次");
          const old = store.read(plansKey);
          const plans = merge(plan, old);
          const revision = JSON.stringify(bindings);
          put(store, plansKey, JSON.stringify(plans));
          try {
            put(store, key, revision);
          } catch (e) {
            // Compensate for a failed second write while both locks are still held.
            try {
              put(store, plansKey, old);
            } catch {
              throw new DataError(
                "PARTIAL_SAVE",
                "图库回滚失败，请重新加载并检查本机数据",
              );
            }
            throw e;
          }
          baseline = plans;
          return { plans: clone(plans), workspace: { revision, bindings } };
        }),
      );
    },
    forShow: (binding, scope) => createStockApi(store, binding, scope),
  };
}
