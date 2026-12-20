const H5_ORIGIN_KEY = "ep_pc_h5_origin";

export function readStoredH5Origin(fallback: string): string {
  if (typeof window === "undefined") return fallback;
  return window.localStorage.getItem(H5_ORIGIN_KEY) || fallback;
}

export function saveStoredH5Origin(origin: string): void {
  const trimmed = origin.trim();
  if (typeof window === "undefined" || !trimmed) return;
  window.localStorage.setItem(H5_ORIGIN_KEY, trimmed);
}
