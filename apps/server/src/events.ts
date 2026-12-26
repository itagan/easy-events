export type InventoryEventAction = "LOCKED" | "RELEASED" | "SOLD" | "RESET";

export interface InventoryPatchEvent {
  showId: string;
  stockVersion: number;
  action: InventoryEventAction;
  placeIds: string[];
  at: string;
}

type Listener = (event: InventoryPatchEvent) => void;

const MAX_HISTORY_PER_SHOW = 500;
const channels = new Map<string, Set<Listener>>();
const history = new Map<string, InventoryPatchEvent[]>();

/**
 * 订阅指定场次的实时库存变更事件。
 *
 * @param showId 场次唯一 ID
 * @param listener 事件回调函数
 * @returns 取消订阅函数
 */
export function subscribeInventory(showId: string, listener: Listener): () => void {
  let set = channels.get(showId);
  if (!set) {
    set = new Set();
    channels.set(showId, set);
  }
  set.add(listener);
  return () => {
    const current = channels.get(showId);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) channels.delete(showId);
  };
}

/**
 * 查询 (sinceVersion, currentVersion] 区间内变动过的 placeId 集合。
 * 返回 null 表示历史窗口已溢出或版本不连续，调用方应回退全量快照。
 */
export function getChangedPlaceIdsSince(
  showId: string,
  sinceVersion: number,
  currentVersion: number,
): string[] | null {
  if (sinceVersion >= currentVersion) return [];
  const log = history.get(showId);
  if (!log || log.length === 0) return null;
  const oldest = log[0];
  if (sinceVersion < oldest.stockVersion - 1) return null;
  const changed = new Set<string>();
  for (const ev of log) {
    if (ev.stockVersion > sinceVersion && ev.stockVersion <= currentVersion) {
      if (ev.action === "RESET") return null;
      for (const id of ev.placeIds) changed.add(id);
    }
  }
  return [...changed];
}

/**
 * 向指定场次的全部 SSE 订阅者发布库存变更事件并记录增量变更历史。
 */
export function publishInventoryEvent(
  showId: string,
  action: InventoryEventAction,
  stockVersion: number,
  placeIds: string[],
): void {
  const event: InventoryPatchEvent = {
    showId,
    stockVersion,
    action,
    placeIds,
    at: new Date().toISOString(),
  };
  if (stockVersion > 0) {
    let log = history.get(showId);
    if (!log) {
      log = [];
      history.set(showId, log);
    }
    log.push(event);
    if (log.length > MAX_HISTORY_PER_SHOW) {
      log.splice(0, log.length - MAX_HISTORY_PER_SHOW);
    }
  }
  const listeners = channels.get(showId);
  if (!listeners || listeners.size === 0) return;
  for (const fn of listeners) {
    try {
      fn(event);
    } catch {
      // Isolate slow/closed listener errors from sibling subscribers
    }
  }
}

/**
 * 获取当前订阅指定场次库存推送的活跃连接数。
 *
 * @param showId 场次唯一 ID
 * @returns 活跃订阅者数量
 */
export function getSubscriberCount(showId: string): number {
  return channels.get(showId)?.size ?? 0;
}
