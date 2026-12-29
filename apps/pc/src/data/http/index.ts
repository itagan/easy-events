import { clone, validate } from "@itagan/venue-engine/core";
import { uid } from "@itagan/venue-engine/layout";
import { type Plan } from "@itagan/venue-engine";
import { newShow, validateShow } from "../../tickets/sales";
import {
  type DataApi,
  type PlanState,
  type PlanVersionInfo,
  type ShowRecord,
  type ShowWorkspace,
} from "../types";
import {
  createEndpoints,
  HttpError,
  invalid,
  type HttpOptions,
  type Schema,
} from "./client";
import {
  fromShow,
  toCreateShowRequest,
  toPlanDraftRequest,
  toUpdateShowRequest,
  type VenueClock,
} from "./mapping";
import { createStockApi } from "./stock";

/** 浏览器当前本地时区标识 */
const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

/**
 * 构造场馆时钟转换器（`datetime-local` 表单与售卖窗口均采用浏览器本地时钟）。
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
 * 校验服务端返回的 `PlanDraft` 结构与 ID 一致性。
 */
function checkedDraft(wire: Schema["PlanDraft"], id: string): PlanState {
  if (
    !id ||
    wire?.plan?.id !== id ||
    !wire.plan.areas?.length ||
    !wire.plan.bands?.length ||
    !Number.isSafeInteger(wire.draftRevision) ||
    wire.draftRevision < 1 ||
    !Number.isSafeInteger(wire.latestVersionNo) ||
    wire.latestVersionNo < 0 ||
    !Array.isArray(wire.versions)
  ) {
    invalid();
  }
  return {
    plan: clone(wire.plan as unknown as Plan),
    draftRevision: wire.draftRevision,
    latestVersionNo: wire.latestVersionNo,
    versions: wire.versions.map((v) => ({
      planId: v.planId,
      versionNo: v.versionNo,
      ...(v.label ? { label: v.label } : {}),
      seatCount: v.seatCount,
      standingCapacity: v.standingCapacity,
      disabledCount: v.disabledCount,
      createdAt: v.createdAt,
    })),
  };
}

/**
 * 校验并将协议层 `ShowDetail` 转换为 PC 内部 `ShowRecord`。
 */
function unpackShowDetail(
  detail: Schema["ShowDetail"],
  expectedPlanId: string,
  zones?: Map<string, string>,
): ShowRecord {
  if (
    !detail?.showId ||
    detail.planId !== expectedPlanId ||
    !Number.isSafeInteger(detail.planVersion) ||
    detail.planVersion < 1 ||
    !Number.isSafeInteger(detail.showRevision) ||
    detail.showRevision < 1 ||
    !detail.map?.areas?.length ||
    !detail.show?.id ||
    !Array.isArray(detail.show.tickets) ||
    !detail.show.linksCents
  ) {
    invalid();
  }
  const zone = detail.show.timeZone || zones?.get(detail.showId) || localZone;
  zones?.set(detail.showId, zone);
  const map = clone(detail.map as unknown as Plan);
  const decoded = fromShow(detail.show, clock(zone));
  for (const band of map.bands) decoded.links[band.id] ??= {};
  return {
    planId: detail.planId,
    planVersion: detail.planVersion,
    showRevision: detail.showRevision,
    status: detail.status,
    persisted: true,
    map,
    show: decoded,
  };
}

/**
 * 创建面向三层解耦 REST API 的 PC `DataApi` 适配器。
 * - `savePlan` 仅保存设计草稿，完全不触发场次与库存请求；
 * - `publishPlanVersion` 将草稿冻结为不可变 `versionNo`；
 * - `saveShows` / `applyVersionToShow` 独立按场次管理配价与版本切换。
 */
export function createHttpApi(options: HttpOptions): DataApi {
  const api = createEndpoints(options);
  let draftCache = new Map<string, PlanState>();
  const showZones = new Map<string, string>();
  const showRevisionCache = new Map<string, number>();

  /** 返回当前缓存中的全部设计草稿副本。 */
  function cachedPlans(): Plan[] {
    return Array.from(draftCache.values(), (s) => clone(s.plan));
  }

  /** 保存单个设计草稿并更新缓存。 */
  async function persistDraft(plan: Plan): Promise<PlanState> {
    const issue = validate(plan);
    if (issue) throw Error(issue);
    const prev = draftCache.get(plan.id);
    const baseRevision = prev?.draftRevision ?? 0;
    const wire = await api.savePlanDraft(
      plan.id,
      toPlanDraftRequest(plan, baseRevision),
    );
    const state = checkedDraft(wire, plan.id);
    if (state.draftRevision <= baseRevision) invalid();
    draftCache = new Map([
      [plan.id, state],
      ...Array.from(draftCache).filter(([id]) => id !== plan.id),
    ]);
    return state;
  }

  return {
    mode: "http",

    async listPlans() {
      const summaries = await api.listPlans();
      const rows: PlanState[] = [];
      let next = 0;
      async function worker() {
        while (next < summaries.length) {
          const index = next++;
          const id = summaries[index]?.id;
          if (!id) invalid();
          rows[index] = checkedDraft(await api.getPlanDraft(id), id);
        }
      }
      await Promise.all(
        Array.from({ length: Math.min(4, summaries.length) }, worker),
      );
      draftCache = new Map(rows.map((s) => [s.plan.id, s]));
      if (!draftCache.size) {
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
      }
      return cachedPlans();
    },

    async getPlanState(plan) {
      try {
        const fresh = checkedDraft(await api.getPlanDraft(plan.id), plan.id);
        draftCache.set(plan.id, fresh);
        return clone(fresh);
      } catch (e) {
        if (e instanceof HttpError && e.status === 404) {
          return {
            plan: clone(plan),
            draftRevision: 0,
            latestVersionNo: 0,
            versions: [],
          };
        }
        throw e;
      }
    },

    async savePlan(plan) {
      await persistDraft(plan);
      return cachedPlans();
    },

    async publishPlanVersion(plan, label) {
      let state = draftCache.get(plan.id);
      if (
        !state ||
        state.draftRevision === 0 ||
        JSON.stringify(state.plan) !== JSON.stringify(plan)
      ) {
        state = await persistDraft(plan);
      }
      const ver = await api.publishPlanVersion(plan.id, {
        draftRevision: state.draftRevision,
        ...(label?.trim() ? { label: label.trim() } : {}),
      });
      if (
        !ver ||
        ver.planId !== plan.id ||
        !Number.isSafeInteger(ver.versionNo) ||
        ver.versionNo <= state.latestVersionNo
      ) {
        invalid();
      }
      const versionInfo: PlanVersionInfo = {
        planId: ver.planId,
        versionNo: ver.versionNo,
        ...(ver.label ? { label: ver.label } : {}),
        seatCount: ver.seatCount,
        standingCapacity: ver.standingCapacity,
        disabledCount: ver.disabledCount,
        createdAt: ver.createdAt,
      };
      const updatedState: PlanState = {
        ...state,
        latestVersionNo: ver.versionNo,
        versions: [
          versionInfo,
          ...state.versions.filter((v) => v.versionNo !== ver.versionNo),
        ],
      };
      draftCache.set(plan.id, updatedState);
      return {
        plans: cachedPlans(),
        state: clone(updatedState),
        version: clone(versionInfo),
      };
    },

    async getShowWorkspace(plan) {
      const planState = await this.getPlanState(plan);
      if (planState.draftRevision === 0) {
        return {
          planState,
          shows: [
            {
              planId: plan.id,
              planVersion: 1,
              showRevision: 0,
              status: "ON_SALE",
              persisted: false,
              map: clone(plan),
              show: newShow(plan, 0),
            },
          ],
        };
      }
      const summaries = await api.listShows(plan.id);
      if (!summaries.length) {
        let baseMap = clone(planState.plan);
        const baseVer = planState.latestVersionNo || 1;
        if (planState.latestVersionNo > 0) {
          const verDetail = await api.getPlanVersion(
            plan.id,
            planState.latestVersionNo,
          );
          baseMap = clone(verDetail.plan as unknown as Plan);
        }
        return {
          planState,
          shows: [
            {
              planId: plan.id,
              planVersion: baseVer,
              showRevision: 0,
              status: "ON_SALE",
              persisted: false,
              map: baseMap,
              show: newShow(baseMap, 0),
            },
          ],
        };
      }

      const details = await Promise.all(
        summaries.map((s) => api.getShow(s.id)),
      );
      const shows = details.map((d) => {
        const rec = unpackShowDetail(d, plan.id, showZones);
        showRevisionCache.set(rec.show.id, rec.showRevision);
        return rec;
      });
      return { planState, shows };
    },

    async saveShows(plan, shows, options) {
      let planState = draftCache.get(plan.id) ?? (await this.getPlanState(plan));
      // 若包含全新待创建场次且母图尚未发布过任何版本，则先将当前设计草稿保存并定版 v1
      const hasNewShow = shows.some((s) => !s.persisted);
      if (hasNewShow && planState.latestVersionNo === 0) {
        const published = await this.publishPlanVersion(plan, "初始发布版本");
        planState = published.state;
      }

      const savedShows: ShowRecord[] = [];
      for (const rec of shows) {
        const issue = validateShow(rec.show, rec.map) || validate(rec.map);
        if (issue) throw Error(issue);
        const zone = showZones.get(rec.show.id) || localZone;
        if (!rec.persisted) {
          const targetVersion =
            rec.planVersion >= 1 && rec.planVersion <= planState.latestVersionNo
              ? rec.planVersion
              : planState.latestVersionNo;
          const created = await api.createShow(
            toCreateShowRequest(
              plan.id,
              targetVersion,
              rec.show,
              clock(zone),
              {
                status: rec.status || "ON_SALE",
                holdTags: options?.holdTags,
              },
            ),
          );
          const unpacked = unpackShowDetail(created, plan.id, showZones);
          showRevisionCache.set(unpacked.show.id, unpacked.showRevision);
          savedShows.push(unpacked);
        } else {
          const updated = await api.updateShow(
            rec.show.id,
            toUpdateShowRequest(
              rec.show,
              rec.showRevision,
              clock(zone),
              rec.status,
            ),
          );
          const unpacked = unpackShowDetail(updated, plan.id, showZones);
          showRevisionCache.set(unpacked.show.id, unpacked.showRevision);
          savedShows.push(unpacked);
        }
      }
      return { planState: clone(planState), shows: savedShows };
    },

    async applyVersionToShow(planId, showId, input) {
      const report = await api.applyShowVersion(showId, input);
      if (!report.applied) {
        return { report };
      }
      const detail = await api.getShow(showId);
      const show = unpackShowDetail(detail, planId, showZones);
      showRevisionCache.set(showId, show.showRevision);
      return { report, show };
    },

    forShow(binding, scope) {
      const revision =
        binding.showRevision ??
        showRevisionCache.get(binding.show.id) ??
        0;
      return createStockApi(
        api.show(binding.show.id),
        binding,
        scope,
        revision,
      );
    },
  };
}
