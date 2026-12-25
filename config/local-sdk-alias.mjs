import { resolve } from "node:path";

/**
 * All 11 subpath ESM entrypoints exported by `@itagan/venue-engine@0.20.0-alpha.0`.
 * Subpath entries must stay before the root package entry so Vite alias
 * prefix matching resolves subpaths to their dedicated bundles.
 * Note: `@itagan/venue-engine/seating` was removed in 0.20.0-alpha.0 and moved
 * to the standalone `@itagan/venue-seating` package.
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

/**
 * Build a Vite `resolve.alias` entry pointing `@itagan/venue-seating` to a
 * local build `dist/` directory.
 *
 * @param {string} distDir
 * @returns {Array<{ find: string, replacement: string }>}
 */
export function createVenueSeatingAliases(distDir) {
  return [
    {
      find: "@itagan/venue-seating",
      replacement: resolve(distDir, "index.js"),
    },
  ];
}
