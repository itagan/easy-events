/**
 * Shared PixiJS cache budget for the PC editor (`apps/pc/src/scene.ts`).
 * Viewer instances now use `@itagan/venue-engine@0.20.0-alpha.0` built-in scale profiles:
 * - PC buyer / control viewers: `profile: "high-density"` (4MB / 16MB / 2MB, `releaseInactive: true`) + `renderProfile: "auto"`
 * - H5 mobile viewer: `profile: "compact"` (4MB / 12MB / 2MB, `renderProfile: "compact"`)
 */
export const editorCacheBudget = {
  overviewBytes: 16 * 1024 ** 2,
  rowBytes: 12 * 1024 ** 2,
  releaseInactive: true,
} as const;

/**
 * Shared Chinese viewer labels across PC editor, PC buyer/control, and H5 viewer.
 * `@itagan/venue-engine@0.20.0-alpha.0` uses neutral English defaults, so the host supplies localized labels here.
 */
export function createViewerLabels(canvasAriaLabel: string) {
  return {
    companion: "伴",
    emptyBlock: "空",
    standingCapacity: (name: string, capacity: number) => `${name} · ${capacity} 人`,
    canvasAriaLabel,
  };
}
