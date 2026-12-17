import { sample, type Plan } from "@ep/venue-model";
const key = "ep.plans.v1";
export class PlanConflict extends Error {}

// Every map shares a single localStorage entry. Lock the whole read/merge/write.
export async function withLibraryLock<T>(write: () => T) {
  if (!navigator.locks) return write();
  return navigator.locks.request(key, write);
}

function read(): Plan[] | null {
  return JSON.parse(localStorage.getItem(key) || "null");
}

export function openLibrary() {
  // Keep the unsaved sample stable until the first write.
  const initial = read();
  const seed = initial ?? [sample()];
  let baseline = initial;
  return {
    list: () => baseline ?? seed,
    // Called inside withLibraryLock by both the editor and ticket configuration.
    save(plan: Plan) {
      const current = read();
      const previous = baseline?.find((p) => p.id === plan.id);
      const latest = current?.find((p) => p.id === plan.id);
      if (JSON.stringify(previous) !== JSON.stringify(latest)) {
        throw new PlanConflict(
          "其他页面已更新此图，草稿已保留。请在编辑器另存为新图或刷新加载最新版",
        );
      }
      const all = [
        plan,
        ...(current ?? (baseline ? [] : seed)).filter((p) => p.id !== plan.id),
      ];
      localStorage.setItem(key, JSON.stringify(all));
      baseline = all;
      return all;
    },
  };
}
