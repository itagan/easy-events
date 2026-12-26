import { DataError } from "../types";

// Web Locks serialize callbacks, but another renderer can still have an older
// localStorage cache. IndexedDB transactions give the next writer an independent
// record of the snapshot it must observe before merging.
const storeName = "gallery";
const stampKey = "last-write";
type Stamp = { digest: string; time: number };

/**
 * 打开或初始化用于跨标签页图库版本核对的 IndexedDB 数据库。
 *
 * @returns 已打开的 `IDBDatabase` 实例
 */
function openDatabase() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("ep.mock.sync", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

/**
 * 读取或写入最近一次图库写入的 SHA-256 摘要与时间戳标记。
 *
 * @param db IndexedDB 实例
 * @param next 若传入则执行写入，否则执行读取
 * @returns 写入后的或读取到的版本标记
 */
function stamp(db: IDBDatabase, next?: Stamp) {
  return new Promise<Stamp | undefined>((resolve, reject) => {
    const tx = db.transaction(storeName, next ? "readwrite" : "readonly");
    const store = tx.objectStore(storeName);
    const request = next ? store.put(next, stampKey) : store.get(stampKey);
    tx.onabort = () => reject(tx.error);
    tx.oncomplete = () => resolve(next ?? request.result);
  });
}

/**
 * 计算字符串的 SHA-256 Base64 摘要，用于快速比较图库快照是否已同步。
 *
 * @param value 待摘要的原始 JSON 文本
 * @returns Base64 编码的 SHA-256 摘要
 */
async function digest(value: string | null) {
  const bytes = new TextEncoder().encode(value ?? "");
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return btoa(String.fromCharCode(...new Uint8Array(hash)));
}

/**
 * 在写入图库前校验 `localStorage` 视图是否与 IndexedDB 记录的最近写入摘要一致，
 * 防止跨标签页/渲染进程因缓存延迟导致静默覆盖。
 *
 * @param read 读取当前图库原始字符串的函数
 * @param change 实际执行图库变更与写入的回调
 * @returns `change` 的返回值
 */
export async function syncGallery<T>(
  read: () => string | null,
  change: () => T | Promise<T>,
) {
  const db = await openDatabase().catch(() => {
    throw new DataError("READ_FAILED", "无法核对图库版本，请检查浏览器存储权限");
  });
  try {
    const last = await stamp(db);
    // A recent mismatch must never be overwritten. Ignore expired markers so
    // manual removal of legacy browser data does not permanently block saves.
    if (last && Math.abs(Date.now() - last.time) < 60_000) {
      const started = performance.now();
      while ((await digest(read())) !== last.digest) {
        if (performance.now() - started > 1500)
          throw new DataError(
            "SYNC_PENDING",
            "图库同步未完成，草稿已保留，请稍后重试",
          );
        await new Promise((resolve) => setTimeout(resolve, 16));
      }
    }
    const result = await change();
    try {
      await stamp(db, { digest: await digest(read()), time: Date.now() });
    } catch {
      throw new DataError("PARTIAL_SAVE", "图库已写入，但未能记录同步版本，请刷新后核对");
    }
    return result;
  } finally {
    db.close();
  }
}
