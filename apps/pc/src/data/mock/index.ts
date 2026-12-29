import { sample } from "@ep/scenarios/fixtures";
import { diffVenueDocuments, toVenueDocument, type Plan } from "@itagan/venue-engine";
import { clone, validate } from "@itagan/venue-engine/core";
import { inventory, newShow, validateShow } from "../../tickets/sales";
import { usage, type Binding } from "../../tickets/stock";
import {
  type ApplyVersionReport,
  type DataApi,
  DataError,
  type PlanState,
  type PlanVersionInfo,
  type PublishConflictItem,
  type ShowRecord,
} from "../types";
import {
  browserStorage,
  parse,
  plansKey,
  put,
  showKey,
  versionsKey,
  type MockStorage,
} from "./storage";
import { createStockApi, readStock } from "./stock";

interface StoredPlanVersion extends PlanVersionInfo {
  plan: Plan;
}

/**
 * 统计座位图的指定座数、站区总容量与物理禁用座数。
 */
function summarizePlan(plan: Plan) {
  const doc = toVenueDocument(plan);
  let standingCapacity = 0;
  for (const e of doc.entities) {
    if (e.kind === "standing") standingCapacity += e.capacity ?? 100;
  }
  let disabledCount = 0;
  for (const s of doc.seats) {
    if (s.disabled) disabledCount++;
  }
  return {
    seatCount: doc.seats.length,
    standingCapacity,
    disabledCount,
  };
}

/**
 * 创建基于 `MockStorage` 的三层解耦 PC `DataApi` 实现（与服务端契约和发布门禁规则严格一致）。
 */
export function createMockApi(store: MockStorage = browserStorage): DataApi {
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

  function versionsFrom(planId: string): StoredPlanVersion[] {
    const list = parse<StoredPlanVersion[]>(store.read(versionsKey(planId)), []);
    if (
      !Array.isArray(list) ||
      list.some(
        (v) =>
          !v ||
          !Number.isSafeInteger(v.versionNo) ||
          v.versionNo < 1 ||
          !v.plan?.areas?.length,
      )
    )
      throw new DataError("INVALID_DATA", "图纸版本数据格式无效");
    return list;
  }

  function showsFrom(raw: string | null, planId: string): ShowRecord[] {
    const records = parse<ShowRecord[]>(raw, []);
    if (
      !Array.isArray(records) ||
      records.some(
        (b) =>
          !b?.map?.areas?.length ||
          !b?.show?.id ||
          !b.show.links ||
          !Array.isArray(b.show.tickets),
      )
    )
      throw new DataError("INVALID_DATA", "场次配置格式无效");
    return records.map((b) => ({
      ...b,
      planId: b.planId || planId,
      planVersion: b.planVersion || 1,
      showRevision: b.showRevision || 1,
      status: b.status || "ON_SALE",
      persisted: true,
    }));
  }

  let baseline: Plan[] | null = null;
  let seed: Plan[] | undefined;
  const draftRevisions = new Map<string, number>();
  let lastSavedShowsSig = new Map<string, string>();

  function mergeDraft(plan: Plan, raw: string | null) {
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

  function buildPlanState(plan: Plan): PlanState {
    const versions = versionsFrom(plan.id)
      .slice()
      .sort((a, b) => b.versionNo - a.versionNo);
    const latestVersionNo = versions[0]?.versionNo ?? 0;
    const currentStored = plansFrom(store.read(plansKey))?.find(
      (p) => p.id === plan.id,
    );
    const rev = currentStored
      ? Math.max(1, draftRevisions.get(plan.id) ?? 1)
      : 0;
    return {
      plan: clone(currentStored ?? plan),
      draftRevision: rev,
      latestVersionNo,
      versions: versions.map(({ plan: _ignored, ...info }) => clone(info)),
    };
  }

  /**
   * 评估将目标不可变版本应用到指定场次时的变更摘要与受影响占用冲突（与后端 `apply-version` 语义一致）。
   */
  function evaluateVersionSwitch(
    planId: string,
    before: ShowRecord,
    targetVer: StoredPlanVersion,
  ): ApplyVersionReport {
    const prevDoc = toVenueDocument(before.map);
    const nextDoc = toVenueDocument(targetVer.plan);
    const prevPlaces = inventory(before.map);
    const nextPlaces = inventory(targetVer.plan);
    const prevById = new Map(prevPlaces.map((p) => [p.id, p]));
    const nextById = new Map(nextPlaces.map((p) => [p.id, p]));

    let added = 0;
    let removed = 0;
    let disabled = 0;
    let relabelled = 0;
    let bandChanged = 0;

    for (const id of nextById.keys()) {
      if (!prevById.has(id)) added++;
    }

    const affectedIds = new Set<string>();
    for (const prev of prevPlaces) {
      const next = nextById.get(prev.id);
      if (!next) {
        removed++;
        affectedIds.add(prev.id);
        continue;
      }
      if (!prev.disabled && next.disabled) {
        disabled++;
        affectedIds.add(prev.id);
      }
      if (
        prev.area !== next.area ||
        prev.section !== next.section ||
        prev.label !== next.label
      ) {
        relabelled++;
        affectedIds.add(prev.id);
      }
      if (
        prev.accessible !== next.accessible ||
        prev.companion !== next.companion ||
        JSON.stringify(prev.tags) !== JSON.stringify(next.tags)
      ) {
        affectedIds.add(prev.id);
      }
      if (prev.band !== next.band) {
        bandChanged++;
        affectedIds.add(prev.id);
      }
    }

    const stock = readStock(store, before.show.id);
    const { sold, seats: occupiedSeats } = usage(stock);
    const lockedExpiry = new Map<string, number>();
    const now = Date.now();
    for (const l of Object.values(stock.locks)) {
      const sec = Math.max(0, Math.ceil((l.expires - now) / 1000));
      for (const it of l.items) {
        lockedExpiry.set(it.id, Math.max(lockedExpiry.get(it.id) ?? 0, sec));
      }
    }

    // 双重校验 SDK diffVenueDocuments 保护已售席位
    if (sold.size > 0) {
      const standingIds = new Set(
        prevDoc.entities.filter((e) => e.kind === "standing").map((e) => e.id),
      );
      const sdkReport = diffVenueDocuments(prevDoc, nextDoc, {
        protectedSeatIds: [...sold.keys()].filter((id) => !standingIds.has(id)),
        protectedEntityIds: [...sold.keys()].filter((id) => standingIds.has(id)),
        ignoreMoved: true,
      });
      for (const c of sdkReport.conflicts) {
        if (!standingIds.has(c.id)) affectedIds.add(c.id);
      }
    }

    const conflicts: PublishConflictItem[] = [];
    for (const [id, usedQty] of occupiedSeats.entries()) {
      const next = nextById.get(id);
      if (next?.standing && !affectedIds.has(id)) {
        if (next.capacity < usedQty) {
          conflicts.push({
            placeId: id,
            reason: "STANDING_CAPACITY_BELOW_USED",
          });
        }
        continue;
      }
      if (!affectedIds.has(id)) continue;
      if (sold.has(id)) {
        conflicts.push({ placeId: id, reason: "SOLD" });
      } else if (lockedExpiry.has(id)) {
        conflicts.push({
          placeId: id,
          reason: "LOCKED",
          expiresInSec: lockedExpiry.get(id) ?? 0,
        });
      } else if (stock.holds[id]) {
        conflicts.push({ placeId: id, reason: "HELD" });
      }
    }

    return {
      canApply: conflicts.length === 0,
      applied: false,
      showId: before.show.id,
      planId,
      planVersion: targetVer.versionNo,
      showRevision: before.showRevision,
      summary: { added, removed, disabled, relabelled, bandChanged },
      conflicts,
    };
  }

  return {
    mode: "mock",

    async listPlans() {
      baseline = plansFrom(store.read(plansKey));
      return clone(baseline?.length ? baseline : (seed ??= [sample()]));
    },

    async getPlanState(plan) {
      return buildPlanState(plan);
    },

    savePlan(input) {
      const plan = clone(input);
      return store.lock(plansKey, () => {
        const all = mergeDraft(plan, store.read(plansKey));
        put(store, plansKey, JSON.stringify(all));
        baseline = all;
        draftRevisions.set(plan.id, (draftRevisions.get(plan.id) ?? 0) + 1);
        return clone(all);
      });
    },

    async publishPlanVersion(input, label) {
      const plan = clone(input);
      return store.lock(plansKey, () =>
        store.lock(versionsKey(plan.id), () => {
          const all = mergeDraft(plan, store.read(plansKey));
          const vKey = versionsKey(plan.id);
          const oldPlansRaw = store.read(plansKey);
          const existing = versionsFrom(plan.id);
          const versionNo =
            existing.reduce((m, v) => Math.max(m, v.versionNo), 0) + 1;
          const metrics = summarizePlan(plan);
          const created: StoredPlanVersion = {
            planId: plan.id,
            versionNo,
            ...(label?.trim() ? { label: label.trim() } : {}),
            ...metrics,
            createdAt: new Date().toISOString(),
            plan: clone(plan),
          };
          put(store, plansKey, JSON.stringify(all));
          try {
            put(store, vKey, JSON.stringify([...existing, created]));
          } catch (e) {
            put(store, plansKey, oldPlansRaw);
            throw e;
          }
          baseline = all;
          draftRevisions.set(plan.id, (draftRevisions.get(plan.id) ?? 0) + 1);
          const { plan: _ignored, ...version } = created;
          return {
            plans: clone(all),
            state: buildPlanState(plan),
            version: clone(version),
          };
        }),
      );
    },

    async getShowWorkspace(plan) {
      const planState = buildPlanState(plan);
      const raw = store.read(showKey(plan.id));
      const shows = showsFrom(raw, plan.id);
      lastSavedShowsSig.set(plan.id, raw ?? "");
      if (!shows.length) {
        const versions = versionsFrom(plan.id);
        const latestVer = versions.at(-1);
        const baseMap = clone(latestVer?.plan ?? plan);
        const baseVerNo = latestVer?.versionNo ?? 1;
        return {
          planState,
          shows: [0, 1].map((i) => ({
            planId: plan.id,
            planVersion: baseVerNo,
            showRevision: 0,
            status: "ON_SALE" as const,
            persisted: false,
            map: clone(baseMap),
            show: newShow(baseMap, i),
          })),
        };
      }
      return { planState, shows: clone(shows) };
    },

    async saveShows(inputPlan, incomingShows) {
      const plan = clone(inputPlan);
      const key = showKey(plan.id);
      return store.lock(plansKey, () =>
        store.lock(versionsKey(plan.id), () =>
          store.lock(key, () => {
            const raw = store.read(key);
            const stored = showsFrom(raw, plan.id);
            const expectedSig = lastSavedShowsSig.get(plan.id) ?? "";
            if ((raw ?? "") !== expectedSig) {
              throw new DataError(
                "REVISION_CONFLICT",
                "其他页面已保存场次配置，请重新打开票务页面",
              );
            }

            let versions = versionsFrom(plan.id);
            const oldPlansRaw = store.read(plansKey);
            const oldVersionsRaw = store.read(versionsKey(plan.id));
            let nextBaseline = baseline;

            // 若尚无任何已定版座位图，首次创建场次时先将当前草稿定版为 v1
            if (versions.length === 0) {
              const all = mergeDraft(plan, oldPlansRaw);
              const metrics = summarizePlan(plan);
              const v1: StoredPlanVersion = {
                planId: plan.id,
                versionNo: 1,
                label: "初始发布版本",
                ...metrics,
                createdAt: new Date().toISOString(),
                plan: clone(plan),
              };
              put(store, plansKey, JSON.stringify(all));
              try {
                put(store, versionsKey(plan.id), JSON.stringify([v1]));
              } catch (e) {
                put(store, plansKey, oldPlansRaw);
                throw e;
              }
              nextBaseline = all;
              versions = [v1];
            }

            const versionMap = new Map(versions.map((v) => [v.versionNo, v]));
            const latestVer = versions.at(-1)!;
            const names = new Set<string>();
            const ids = new Set<string>();
            const persistedRecords: ShowRecord[] = [];

            try {
              for (const next of clone(incomingShows)) {
                const ver =
                  versionMap.get(next.planVersion) ?? latestVer;
                const boundMap = clone(ver.plan);
                const issue =
                  validateShow(next.show, boundMap) || validate(boundMap);
                if (issue) throw Error(issue);
                if (
                  ids.has(next.show.id) ||
                  names.has(next.show.name.trim())
                ) {
                  throw Error("场次标识或名称重复");
                }
                ids.add(next.show.id);
                names.add(next.show.name.trim());

                const before = stored.find((b) => b.show.id === next.show.id);
                let nextRev = before ? before.showRevision : 1;

                if (before) {
                  const stock = readStock(store, next.show.id);
                  const { tickets: usedTickets } = usage(stock);
                  for (const [tid, usedQty] of usedTickets) {
                    const t = next.show.tickets.find((item) => item.id === tid);
                    if (!t || (t.quota != null && t.quota < usedQty)) {
                      throw Error(
                        `${next.show.name} · 已售或锁定中的票种不能删除或将配额调低至已用数量以下`,
                      );
                    }
                  }
                  if (before.planVersion !== ver.versionNo) {
                    const report = evaluateVersionSwitch(plan.id, before, ver);
                    if (!report.canApply) {
                      throw new DataError(
                        "PUBLISH_CONFLICT",
                        `${next.show.name} · 新版座位图影响已售、预留或锁座中的位置`,
                      );
                    }
                    nextRev++;
                  } else if (
                    JSON.stringify(before.show) !== JSON.stringify(next.show) ||
                    before.status !== (next.status || "ON_SALE")
                  ) {
                    nextRev++;
                  }
                }

                for (const b of boundMap.bands) {
                  next.show.links[b.id] ??= {};
                }
                persistedRecords.push({
                  planId: plan.id,
                  planVersion: ver.versionNo,
                  showRevision: nextRev,
                  status: next.status || "ON_SALE",
                  persisted: true,
                  map: boundMap,
                  show: next.show,
                });
              }

              if (stored.some((b) => !ids.has(b.show.id))) {
                throw Error("不能遗漏已有场次");
              }

              const serialized = JSON.stringify(persistedRecords);
              put(store, key, serialized);
              baseline = nextBaseline;
              lastSavedShowsSig.set(plan.id, serialized);
              return {
                planState: buildPlanState(plan),
                shows: clone(persistedRecords),
              };
            } catch (e) {
              // 若写场次失败，补偿回滚同事务内新建的初始草稿与版本
              try {
                put(store, plansKey, oldPlansRaw);
                put(store, versionsKey(plan.id), oldVersionsRaw);
              } catch {
                throw new DataError(
                  "PARTIAL_SAVE",
                  "回滚失败，请重新加载并检查本机数据",
                );
              }
              throw e;
            }
          }),
        ),
      );
    },

    async applyVersionToShow(planId, showId, input) {
      const key = showKey(planId);
      return store.lock(key, () => {
        const raw = store.read(key);
        const stored = showsFrom(raw, planId);
        const idx = stored.findIndex((s) => s.show.id === showId);
        if (idx < 0) throw new DataError("NOT_FOUND", `场次 ${showId} 不存在`);
        const before = stored[idx];
        if (before.showRevision !== input.expectedShowRevision) {
          throw new DataError("REVISION_CONFLICT", "场次配置已被更新，请刷新后重试");
        }
        const ver = versionsFrom(planId).find(
          (v) => v.versionNo === input.planVersion,
        );
        if (!ver) {
          throw new DataError(
            "NOT_FOUND",
            `未找到座位图版本 v${input.planVersion}`,
          );
        }

        const report = evaluateVersionSwitch(planId, before, ver);
        if (input.dryRun) {
          return { report };
        }
        if (!report.canApply) {
          throw new DataError(
            "PUBLISH_CONFLICT",
            "新版座位图影响已售、预留或锁座中的位置，草稿与版本已保留",
          );
        }

        const boundMap = clone(ver.plan);
        const nextShow = clone(before.show);
        nextShow.links = Object.fromEntries(
          boundMap.bands.map((b) => [b.id, nextShow.links[b.id] || {}]),
        );
        const updated: ShowRecord = {
          ...before,
          planVersion: ver.versionNo,
          showRevision: before.showRevision + 1,
          map: boundMap,
          show: nextShow,
        };
        stored[idx] = updated;
        const serialized = JSON.stringify(stored);
        put(store, key, serialized);
        lastSavedShowsSig.set(planId, serialized);
        return {
          report: {
            ...report,
            applied: true,
            showRevision: updated.showRevision,
          },
          show: clone(updated),
        };
      });
    },

    forShow: (binding: Binding, scope) => createStockApi(store, binding, scope),
  };
}
