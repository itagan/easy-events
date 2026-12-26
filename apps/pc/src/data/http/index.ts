import { clone, validate } from "@itagan/venue-engine/core";
import { uid } from "@itagan/venue-engine/layout";
import { type Plan } from "@itagan/venue-engine";
import { validateShow } from "../../tickets/sales";
import { DataError, type DataApi, type Workspace } from "../types";
import {
  createEndpoints,
  invalid,
  type HttpOptions,
  type Schema,
} from "./client";
import { fromShow, toShow, type VenueClock } from "./mapping";
import { createStockApi } from "./stock";

type Wire = Schema["Workspace"];
/** 浏览器当前本地时区标识 */
const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

/**
 * 构造场馆时钟转换器（`datetime-local` 表单与售卖窗口均采用浏览器本地时钟）。
 *
 * @param zone IANA 时区名称
 * @returns 编解码时钟对象
 */
function clock(zone = localZone): VenueClock {
  return {
    zone,
    encode: (time) => new Date(time).toISOString(),
    decode: (instant) => {
      const date = new Date(instant);
      return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
        .toISOString()
        .slice(0, -1)
        .replace(/:00\.000$/, "")
        .replace(/\.000$/, "");
    },
  };
}
/**
 * 将服务端工作区快照解包为 PC 内部 `Workspace` 结构；若尚无场次则初始化默认空场次。
 *
 * @param plan 基准座位图方案
 * @param wire 服务端返回的工作区数据
 * @returns PC 内部工作区对象
 */
function unpack(plan: Plan, wire?: Wire): Workspace {
  if (!wire?.bindings.length)
    return {
      revision: null,
      bindings: [
        {
          map: clone(plan),
          show: {
            id: uid(),
            name: "场次 1",
            tickets: [],
            limit: null,
            links: Object.fromEntries(plan.bands.map((b) => [b.id, {}])),
          },
        },
      ],
    };
  return {
    revision: String(wire.revision),
    bindings: wire.bindings.map(({ show, ...rest }) => {
      const decoded = fromShow(show, clock(show.timeZone));
      for (const band of rest.map.bands) decoded.links[band.id] ??= {};
      return { ...clone(rest), show: decoded };
    }),
  };
}
/**
 * 校验服务端返回的工作区响应结构与 ID 一致性。
 *
 * @param wire 待校验的工作区响应
 * @param id 期望的座位图 ID
 * @returns 校验通过后的原始对象
 */
function checked(wire: Wire, id: string) {
  if (
    !id ||
    wire.plan?.id !== id ||
    !wire.plan.areas?.length ||
    !wire.plan.bands?.length ||
    !Number.isSafeInteger(wire.revision) ||
    wire.revision < 1 ||
    !Array.isArray(wire.bindings) ||
    wire.bindings.some(
      (b) =>
        b.map?.id !== id ||
        !b.show?.id ||
        !Array.isArray(b.show.tickets) ||
        !b.show.linksCents,
    )
  )
    invalid();
  return wire;
}
/**
 * 创建面向真实后端 REST API 的 PC `DataApi` 适配器。
 *
 * @param options API 基址、鉴权 Token 提供器与超时配置
 * @returns `http` 模式的数据访问实例
 */
export function createHttpApi(options: HttpOptions): DataApi {
  const api = createEndpoints(options);
  let cache = new Map<string, Wire>();

  /**
   * 返回当前缓存中的全部座位图方案副本。
   */
  function plans() {
    return Array.from(cache.values(), (w) => clone(w.plan));
  }

  /**
   * 校验并保存座位图及可选场次工作区，成功后更新本地缓存版本。
   *
   * @param plan 座位图方案
   * @param workspace 可选场次工作区
   * @returns 服务端返回的最新工作区快照
   */
  async function save(plan: Plan, workspace?: Workspace) {
    const before = cache.get(plan.id);
    const issue = validate(plan);
    if (issue) throw Error(issue);
    let bindings = before?.bindings ?? [];
    if (workspace) {
      if (
        workspace.revision !==
        (bindings.length ? String(before?.revision) : null)
      )
        throw new DataError(
          "REVISION_CONFLICT",
          "配置已变化，请重新打开票务页面",
        );
      const zones = new Map(bindings.map((b) => [b.show.id, b.show.timeZone]));
      const ids = new Set(workspace.bindings.map((b) => b.show.id));
      if (
        ids.size !== workspace.bindings.length ||
        bindings.some((b) => !ids.has(b.show.id))
      )
        throw Error("场次重复或遗漏");
      bindings = workspace.bindings.map(({ show, ...rest }) => {
        const issue = validateShow(show) || validate(rest.map);
        if (issue || rest.map.id !== plan.id)
          throw Error(issue || "座位图不匹配");
        return { ...rest, show: toShow(show, clock(zones.get(show.id))) };
      });
    }
    const revision = before?.revision ?? 0;
    const saved = checked(
      await api.saveWorkspace({ plan, bindings, revision }),
      plan.id,
    );
    if (saved.revision <= revision) invalid();
    cache = new Map([
      [plan.id, saved],
      ...Array.from(cache).filter(([id]) => id !== plan.id),
    ]);
    return saved;
  }
  return {
    mode: "http",
    async listPlans() {
      const summaries = await api.listPlans();
      const rows: Wire[] = [];
      let next = 0;
      /**
       * 并发拉取队列中剩余座位图的完整工作区详情。
       */
      async function worker() {
        while (next < summaries.length) {
          const index = next++,
            id = summaries[index]?.id;
          if (!id) invalid();
          rows[index] = checked(await api.getWorkspace(id), id);
        }
      }
      await Promise.all(
        Array.from({ length: Math.min(4, summaries.length) }, worker),
      );
      cache = new Map(rows.map((w) => [w.plan.id, w]));
      if (!cache.size)
        return [
          {
            id: uid(),
            version: 1,
            name: "新建座位图",
            metersPerUnit: 0.03,
            areas: [{ id: uid(), name: "正厅", elevation: 0, blocks: [] }],
            bands: [{ id: uid(), name: "标准席", color: "#248d86" }],
          },
        ];
      return plans();
    },
    async getWorkspace(plan) {
      return unpack(plan, cache.get(plan.id));
    },
    async savePlan(plan) {
      await save(plan);
      return plans();
    },
    async saveWorkspace(plan, workspace) {
      const saved = await save(plan, workspace);
      return { plans: plans(), workspace: unpack(saved.plan, saved) };
    },
    forShow(binding, scope) {
      const wire = cache.get(binding.map.id);
      const revision = wire?.bindings.some((b) => b.show.id === binding.show.id)
        ? wire.revision
        : 0;
      return createStockApi(
        api.show(binding.show.id),
        binding,
        scope,
        revision,
      );
    },
  };
}
