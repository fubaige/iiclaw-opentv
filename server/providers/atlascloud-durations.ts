export const ATLAS_VIDEO_TIMEOUT_CAP_MS = 1_800_000;

export function atlasVideoTimeoutMs(durationSec?: number): number {
  const seconds = Number.isFinite(durationSec) && (durationSec ?? 0) > 0 ? durationSec! : 5;
  return Math.min(ATLAS_VIDEO_TIMEOUT_CAP_MS, Math.max(300_000, 120_000 + seconds * 15_000));
}
