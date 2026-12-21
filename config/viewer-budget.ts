/**
 * Shared PixiJS cache budgets across H5/PC scene viewers and PC editor.
 * Keeps single-instance texture memory bounded and aligned with `apps/h5/tests/bench.mjs`.
 */
export const seatMapCacheBudget = {
  overviewBytes: 4 * 1024 ** 2,
  rowBytes: 12 * 1024 ** 2,
  stampBytes: 2 * 1024 ** 2,
} as const;

export const editorCacheBudget = {
  overviewBytes: 16 * 1024 ** 2,
  rowBytes: 12 * 1024 ** 2,
  releaseInactive: true,
} as const;
