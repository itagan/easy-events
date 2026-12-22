/**
 * Shared PixiJS cache budget for the PC editor (`apps/pc/src/scene.ts`).
 * Viewer instances (`preset: "performance"`) now use `@itagan/venue-engine`'s built-in 4MB/12MB/2MB budget and automatic pressure trim.
 */
export const editorCacheBudget = {
  overviewBytes: 16 * 1024 ** 2,
  rowBytes: 12 * 1024 ** 2,
  releaseInactive: true,
} as const;
