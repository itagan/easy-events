import { syncGallery } from "./gallery-sync";
import { DataError } from "../types";
export const plansKey = "ep.plans.v1";
export const versionsKey = (id: string) => "ep.versions.v1." + id;
export const showKey = (id: string) => "ep.shows.v1." + id;
export const stockKey = (id: string) => "ep.stock.v1." + id;

export interface MockStorage {
  read(key: string): string | null;
  write(key: string, value: string | null): void;
  lock<T>(key: string, fn: () => T | Promise<T>): Promise<T>;
  subscribe(key: string, notify: () => void): () => void;
}

const fallbackLocks = new Map<string, Promise<unknown>>();

export const browserStorage: MockStorage = {
  read(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      throw new DataError(
        "READ_FAILED",
        "无法读取本机数据，请检查浏览器存储权限",
      );
    }
  },
  write(key, value) {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  },
  async lock(key, fn) {
    if (navigator.locks) {
      return navigator.locks.request(key, async () => {
        if (key === plansKey) return syncGallery(() => browserStorage.read(key), fn);
        // Web Locks and localStorage notifications use different browser queues.
        // Yield a task for pending storage changes before reading the shared snapshot.
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        return fn();
      });
    }
    // 非 HTTPS 局域网 IP 下浏览器不暴露 Web Locks，退化为单标签页串行锁，避免阻塞本机模拟保存与售控。
    const prev = fallbackLocks.get(key) ?? Promise.resolve();
    const run = prev.then(
      () => (key === plansKey ? syncGallery(() => browserStorage.read(key), fn) : fn()),
      () => (key === plansKey ? syncGallery(() => browserStorage.read(key), fn) : fn()),
    );
    fallbackLocks.set(key, run);
    try {
      return await run;
    } finally {
      if (fallbackLocks.get(key) === run) fallbackLocks.delete(key);
    }
  },
  subscribe(key, notify) {
    /**
     * 仅转发当前键（或整库清空）的跨标签页存储变更事件。
     */
    function listener(event: StorageEvent) {
      if (event.key === null || event.key === key) notify();
    }
    window.addEventListener("storage", listener);
    return () => window.removeEventListener("storage", listener);
  },
};

/**
 * 安全解析存储中的 JSON 字符串，格式损坏时抛出 `INVALID_DATA`。
 *
 * @param value 原始 JSON 字符串或 `null`
 * @param fallback 当键不存在或解析结果为空时的默认值
 * @returns 解析结果或默认值
 */
export function parse<T>(value: string | null, fallback: T): T {
  if (value === null) return fallback;
  try {
    return JSON.parse(value) ?? fallback;
  } catch {
    throw new DataError(
      "INVALID_DATA",
      "本机数据无法解析，已停止读写，请检查浏览器存储",
    );
  }
}
/**
 * 将序列化值写入存储适配器，配额或权限异常时统一转为 `SAVE_FAILED`。
 *
 * @param store 存储适配器
 * @param key 存储键名
 * @param value 待写入字符串（`null` 表示删除）
 */
export function put(store: MockStorage, key: string, value: string | null) {
  try {
    store.write(key, value);
  } catch {
    throw new DataError("SAVE_FAILED", "保存失败，请检查浏览器存储空间");
  }
}
