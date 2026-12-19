import { syncGallery } from "./gallery-sync";
import { DataError } from "../types";
export const plansKey = "ep.plans.v1";
export const showKey = (id: string) => "ep.shows.v1." + id;
export const stockKey = (id: string) => "ep.stock.v1." + id;

export interface MockStorage {
  read(key: string): string | null;
  write(key: string, value: string | null): void;
  lock<T>(key: string, fn: () => T | Promise<T>): Promise<T>;
  subscribe(key: string, notify: () => void): () => void;
}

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
    if (key === plansKey) return fn();
    throw new DataError(
      "LOCK_UNAVAILABLE",
      "本机售控需要在 localhost 或 HTTPS 下使用支持 Web Locks 的浏览器",
    );
  },
  subscribe(key, notify) {
    function listener(event: StorageEvent) {
      if (event.key === null || event.key === key) notify();
    }
    window.addEventListener("storage", listener);
    return () => window.removeEventListener("storage", listener);
  },
};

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
export function put(store: MockStorage, key: string, value: string | null) {
  try {
    store.write(key, value);
  } catch {
    throw new DataError("SAVE_FAILED", "保存失败，请检查浏览器存储空间");
  }
}
