/** 浏览器中保存的 H5 地址偏好。 */
const H5_ORIGIN_KEY = "ep_pc_h5_origin";

/**
 * 从本地存储读取上次保存的 H5 预览服务源地址。
 *
 * @param fallback 未存储或 SSR 环境下的默认回退地址
 * @returns H5 预览源地址
 */
export function readStoredH5Origin(fallback: string): string {
  if (typeof window === "undefined") return fallback;
  const stored = window.localStorage.getItem(H5_ORIGIN_KEY)?.trim();
  /** 旧版打开弹窗时会自动保存旧默认地址。 */
  if (stored?.replace(/\/$/, "") === "http://127.0.0.1:5176") {
    window.localStorage.removeItem(H5_ORIGIN_KEY);
    return fallback;
  }
  return stored || fallback;
}

/**
 * 将用户填写的 H5 预览服务源地址持久化到本地存储。
 *
 * @param origin 待保存的源地址
 */
export function saveStoredH5Origin(origin: string): void {
  const trimmed = origin.trim();
  if (typeof window === "undefined") return;
  if (trimmed) window.localStorage.setItem(H5_ORIGIN_KEY, trimmed);
  else window.localStorage.removeItem(H5_ORIGIN_KEY);
}
