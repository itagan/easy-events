export type InventoryEventAction = "LOCKED" | "RELEASED" | "SOLD" | "RESET";

/**
 * 实时库存推送事件负载结构。
 */
export interface InventoryPatchEvent {
  showId: string;
  stockVersion: number;
  action: InventoryEventAction;
  placeIds: string[];
  at: string;
}

type Listener = (event: InventoryPatchEvent) => void;

const MAX_HISTORY_PER_SHOW = 500;
const MAX_TRACKED_SHOWS = 1000;
const DEFAULT_MAX_SSE_PER_SHOW = 500;
const DEFAULT_MAX_SSE_TOTAL = 5000;

const channels = new Map<string, Set<Listener>>();
const history = new Map<string, InventoryPatchEvent[]>();
const closers = new Set<() => void>();

let totalSubscribers = 0;

/**
 * 读取正整数环境变量配置，缺失或非法时回退默认值。
 */
function readPositiveIntEnv(name: string, fallback: number): number {
  const raw = Number(process.env[name]);
  return Number.isInteger(raw) && raw > 0 ? raw : fallback;
}

/**
 * 获取单场次与全局 SSE 连接数上限。
 */
export function getSseLimits(): { maxPerShow: number; maxTotal: number } {
  return {
    maxPerShow: readPositiveIntEnv("MAX_SSE_PER_SHOW", DEFAULT_MAX_SSE_PER_SHOW),
    maxTotal: readPositiveIntEnv("MAX_SSE_TOTAL", DEFAULT_MAX_SSE_TOTAL),
  };
}

/**
 * 检查指定场次是否仍允许建立新的 SSE 实时订阅连接。
 *
 * @param showId 场次唯一 ID
 * @returns 允许接入返回 `true`，达到单场或全局上限返回 `false`
 */
export function canAcceptSubscriber(showId: string): boolean {
  const { maxPerShow, maxTotal } = getSseLimits();
  if (totalSubscribers >= maxTotal) return false;
  const current = channels.get(showId)?.size ?? 0;
  return current < maxPerShow;
}

/**
 * 订阅指定场次的实时库存变更事件。
 *
 * @param showId 场次唯一 ID
 * @param listener 事件回调函数
 * @returns 取消订阅函数（幂等）
 */
export function subscribeInventory(showId: string, listener: Listener): () => void {
  let set = channels.get(showId);
  if (!set) {
    set = new Set();
    channels.set(showId, set);
  }
  set.add(listener);
  totalSubscribers++;
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    totalSubscribers = Math.max(0, totalSubscribers - 1);
    const current = channels.get(showId);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) channels.delete(showId);
  };
}

/**
 * 注册 SSE 流关闭回调，用于服务优雅停机时主动断开全部长连接。
 *
 * @param close 关闭流资源的回调
 * @returns 注销该回调的函数
 */
export function registerSseCloser(close: () => void): () => void {
  closers.add(close);
  return () => {
    closers.delete(close);
  };
}

/**
 * 主动关闭当前进程内所有活跃 SSE 长连接（优雅停机）。
 */
export function closeAllSubscribers(): void {
  for (const close of [...closers]) {
    try {
      close();
    } catch {
      /** 忽略单连接关闭异常，确保其余连接全部清理 */
    }
  }
  closers.clear();
}

/**
 * 严格查询 `(sinceVersion, currentVersion]` 区间内变动过的 `placeId` 集合。
 * 只要历史窗口不足、版本序列存在任何缺口、最新记录落后于 `currentVersion`，
 * 或区间内包含 `"RESET"` 事件，一律返回 `null`，强制调用方回退全量快照。
 *
 * @param showId 场次唯一 ID
 * @param sinceVersion 客户端已知的库存版本号
 * @param currentVersion 服务端当前库存版本号
 * @returns 变动 `placeId` 数组；无法保证完整性时返回 `null`
 */
export function getChangedPlaceIdsSince(
  showId: string,
  sinceVersion: number,
  currentVersion: number,
): string[] | null {
  if (sinceVersion > currentVersion) return null;
  if (sinceVersion === currentVersion) return [];
  const log = history.get(showId);
  if (!log || log.length === 0) return null;

  const oldest = log[0];
  const latest = log[log.length - 1];
  if (sinceVersion < oldest.stockVersion - 1) return null;
  if (latest.stockVersion < currentVersion) return null;

  const changed = new Set<string>();
  let expected = sinceVersion + 1;
  for (const ev of log) {
    if (ev.stockVersion <= sinceVersion) continue;
    if (ev.stockVersion > currentVersion) break;
    if (ev.stockVersion !== expected) {
      /** 检测到版本跳号缺口，宁可全量回退也绝不返回残缺增量 */
      return null;
    }
    if (ev.action === "RESET") return null;
    for (const id of ev.placeIds) changed.add(id);
    expected++;
  }
  if (expected <= currentVersion) return null;
  return [...changed];
}

/**
 * 按 LRU 策略写入单条场次事件至内存环形窗口，避免长期运行内存无限增长。
 */
function recordHistoryEvent(showId: string, event: InventoryPatchEvent): void {
  let log = history.get(showId);
  if (log) {
    /** 刷新 Map 插入顺序实现简易 LRU 热度更新 */
    history.delete(showId);
  } else {
    log = [];
    if (history.size >= MAX_TRACKED_SHOWS) {
      const oldestKey = history.keys().next().value;
      if (oldestKey !== undefined) history.delete(oldestKey);
    }
  }
  const prev = log[log.length - 1];
  if (prev && event.stockVersion <= prev.stockVersion) {
    /** 非单调版本事件（如迟到或异常重放）不污染连续增量窗口 */
    history.set(showId, log);
    return;
  }
  log.push(event);
  if (log.length > MAX_HISTORY_PER_SHOW) {
    log.splice(0, log.length - MAX_HISTORY_PER_SHOW);
  }
  history.set(showId, log);
}

/**
 * 向指定场次的全部 SSE 订阅者发布库存变更事件并记录增量变更历史。
 *
 * @param showId 场次唯一 ID
 * @param action 库存变更类型
 * @param stockVersion 本次提交后的库存版本号
 * @param placeIds 变更涉及的 `placeId` 列表
 */
export function publishInventoryEvent(
  showId: string,
  action: InventoryEventAction,
  stockVersion: number,
  placeIds: string[],
): void {
  const uniqueIds = [...new Set(placeIds)];
  const event: InventoryPatchEvent = {
    showId,
    stockVersion,
    action,
    placeIds: uniqueIds,
    at: new Date().toISOString(),
  };
  if (stockVersion > 0) {
    recordHistoryEvent(showId, event);
  }
  const listeners = channels.get(showId);
  if (!listeners || listeners.size === 0) return;
  for (const fn of [...listeners]) {
    try {
      fn(event);
    } catch {
      /** 隔离慢客户端或异常监听器，避免影响同场次其他订阅者 */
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

/**
 * 获取当前进程内 SSE 总订阅连接数。
 */
export function getTotalSubscriberCount(): number {
  return totalSubscribers;
}

/**
 * 重置进程内事件总线历史与订阅状态（仅供自动化测试隔离使用）。
 */
export function resetInventoryEvents(): void {
  closeAllSubscribers();
  channels.clear();
  history.clear();
  totalSubscribers = 0;
}
