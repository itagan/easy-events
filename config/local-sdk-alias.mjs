import { resolve } from "node:path";

/**
 * All 13 ESM entrypoints exported by `@itagan/venue-engine@0.14.0-alpha.0`.
 * Subpath entries must stay before the root package entry so Vite alias
 * prefix matching resolves subpaths to their dedicated bundles.
 */
export const VENUE_ENGINE_SUBPATHS = [
  "core",
  "editor",
  "viewer",
  "profiles",
  "geometry",
  "objects",
  "layout",
  "interaction",
  "scene",
  "seating",
  "space",
  "routing",
];

/**
 * Build a Vite `resolve.alias` array pointing `@itagan/venue-engine` and all
 * of its subpaths to a concrete `dist/` directory.
 *
 * @param {string} distDir
 * @returns {Array<{ find: string, replacement: string }>}
 */
export function createVenueEngineAliases(distDir) {
  return [
    ...VENUE_ENGINE_SUBPATHS.map((subpath) => ({
      find: `@itagan/venue-engine/${subpath}`,
      replacement: resolve(distDir, `${subpath}.js`),
    })),
    {
      find: "@itagan/venue-engine",
      replacement: resolve(distDir, "index.js"),
    },
  ];
}
