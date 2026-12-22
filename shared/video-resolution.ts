import { agnesVideoResolutions } from './compatible-provider.ts';
import type { ModelDescriptor } from './types.ts';

function videoResolutionScore(resolution: string): number {
  const match = /^(\d+(?:\.\d+)?)\s*([pk])$/i.exec(resolution.trim());
  if (!match) return Number.MAX_SAFE_INTEGER;
  const value = Number(match[1]);
  return match[2].toLowerCase() === 'k' ? value * 1000 : value;
}

/**
 * Lowest supported video resolution. 480p is preferred whenever the model
 * advertises it; otherwise the numerically lowest documented option wins.
 */
export function lowestVideoResolution(allowed: readonly string[]): string | undefined {
  if (allowed.length === 0) return undefined;
  const preferred480 = allowed.find((resolution) => resolution.trim().toLowerCase() === '480p');
  if (preferred480) return preferred480;
  return [...allowed].sort((a, b) => videoResolutionScore(a) - videoResolutionScore(b))[0];
}

/** Default output resolution for a video model: 480p if supported, else the lowest supported resolution. */
export function defaultVideoResolution(model?: ModelDescriptor): string {
  if (model?.capabilities?.resolutions?.length) {
    return lowestVideoResolution(model.capabilities.resolutions) ?? '480p';
  }
  if (model?.compatible?.protocol === 'agnes-video') {
    return lowestVideoResolution(agnesVideoResolutions(model.id)) ?? '720p';
  }
  if (model?.capabilities?.defaultResolution) {
    return model.capabilities.defaultResolution;
  }
  if (typeof model?.defaultParams?.resolution === 'string') {
    return model.defaultParams.resolution;
  }
  return '480p';
}
