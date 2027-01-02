/**
 * H5 浏览器存储统一收口模块。
 * 页面、组件与 Pinia Store 禁止直接访问 `localStorage` 或 `sessionStorage`，
 * 所有读写异常（无痕模式、配额限制、损坏 JSON）均在此安全兜底。
 */

/**
 * 从指定 Storage 实例安全读取并解析 JSON 数据。
 *
 * @param storage 目标 Storage 对象（`sessionStorage` 或 `localStorage`）
 * @param key 存储键名
 * @param fallback 缺失或解析失败时的默认值
 * @returns 解析后的数据或默认值
 */
function readJson<T>(
  storage: Storage | undefined,
  key: string,
  fallback: T,
): T {
  if (!storage) return fallback;
  try {
    const raw = storage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

/**
 * 向指定 Storage 实例安全写入或移除 JSON 数据。
 *
 * @param storage 目标 Storage 对象（`sessionStorage` 或 `localStorage`）
 * @param key 存储键名
 * @param value 待序列化值；传 `null` 或 `undefined` 时删除对应键
 */
function writeJson(
  storage: Storage | undefined,
  key: string,
  value: unknown,
): void {
  if (!storage) return;
  try {
    if (value === null || value === undefined) {
      storage.removeItem(key);
    } else {
      storage.setItem(key, JSON.stringify(value));
    }
  } catch {
    /** 忽略浏览器配额超限或隐私模式写入异常 */
  }
}

/**
 * 获取当前环境可用的 `sessionStorage` 实例。
 */
function safeSessionStorage(): Storage | undefined {
  return typeof window !== "undefined" ? window.sessionStorage : undefined;
}

/**
 * 获取当前环境可用的 `localStorage` 实例。
 */
function safeLocalStorage(): Storage | undefined {
  return typeof window !== "undefined" ? window.localStorage : undefined;
}

/**
 * 从 `sessionStorage` 安全读取并解析 JSON 数据。
 *
 * @param key 存储键名
 * @param fallback 缺失或解析失败时的默认值
 * @returns 解析后的数据或默认值
 */
export function readSessionJson<T>(key: string, fallback: T): T {
  return readJson(safeSessionStorage(), key, fallback);
}

/**
 * 将数据安全序列化写入 `sessionStorage`；传 `null` / `undefined` 时移除该键。
 *
 * @param key 存储键名
 * @param value 待写入数据
 */
export function writeSessionJson(key: string, value: unknown): void {
  writeJson(safeSessionStorage(), key, value);
}

/**
 * 从 `localStorage` 安全读取并解析 JSON 数据。
 *
 * @param key 存储键名
 * @param fallback 缺失或解析失败时的默认值
 * @returns 解析后的数据或默认值
 */
export function readLocalJson<T>(key: string, fallback: T): T {
  return readJson(safeLocalStorage(), key, fallback);
}

/**
 * 将数据安全序列化写入 `localStorage`；传 `null` / `undefined` 时移除该键。
 *
 * @param key 存储键名
 * @param value 待写入数据
 */
export function writeLocalJson(key: string, value: unknown): void {
  writeJson(safeLocalStorage(), key, value);
}
