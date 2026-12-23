import defaults from "../../data/defaults.json" with { type: "json" };

/** Base plugin version. Build stamps `1.1.0-b<N>` from data/build-number. */
export const PLUGIN_VERSION_BASE: string = defaults.version;

export function parseBuildNumber(raw: string): number {
  const n = Number.parseInt(raw.trim(), 10);
  if (!Number.isInteger(n) || n < 0) return 0;
  return n;
}

export function formatStampedVersion(base: string, build: number): string {
  const n = Number.isInteger(build) && build > 0 ? build : 0;
  return `${base}-b${n}`;
}
