export const VENUE_ENGINE_SUBPATHS: readonly string[];

export function createVenueEngineAliases(
  distDir: string,
): Array<{ find: string; replacement: string }>;

export function createVenueSeatingAliases(
  distDir: string,
): Array<{ find: string; replacement: string }>;
