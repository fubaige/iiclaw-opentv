import type { ModelPointsPricing } from './types.ts';

export interface ModelPointsQuoteOptions {
  durationSec?: number;
  resolution?: string;
  count?: number;
  mode?: string;
}

const round4 = (n: number): number => Math.round((Number(n) || 0) * 10000) / 10000;

/** Official sub-site billing: 1 CNY = 100 points. */
export const POINTS_PER_CNY = 100;
/** Display-only USD conversion kept for legacy analytics ledgers. */
export const CNY_PER_USD_DISPLAY = 7.2;
export const POINTS_PER_USD_DISPLAY = POINTS_PER_CNY * CNY_PER_USD_DISPLAY;
export function pointsToUsd(points: number): number {
  if (!Number.isFinite(points) || points <= 0) return 0;
  return Number((points / POINTS_PER_USD_DISPLAY).toFixed(6));
}
export function usdToPoints(usd: number): number {
  if (!Number.isFinite(usd) || usd <= 0) return 0;
  return Number((usd * POINTS_PER_USD_DISPLAY).toFixed(4));
}

/**
 * Quote a sub-site official model's cost in points (1 CNY = 100 points).
 * Text chat models are billed dynamically from returned tokens, so they have
 * no fixed points quote. Returns undefined when the model has no points pricing.
 */
export function quoteModelPoints(
  pricing: ModelPointsPricing | undefined,
  opts: ModelPointsQuoteOptions = {},
): number | undefined {
  if (!pricing) return undefined;
  if (pricing.dynamicByTokens || pricing.unit === 'token') return undefined;
  const count = Math.max(1, Math.floor(Number(opts.count) || 1));
  const resolution = String(opts.resolution || '').trim().toLowerCase();

  if (pricing.unit === 'second') {
    const map = pricing.perSecondByResolution || {};
    const keys = Object.keys(map);
    const key = resolution && map[resolution] !== undefined
      ? resolution
      : pricing.defaultResolution && map[pricing.defaultResolution] !== undefined
        ? pricing.defaultResolution
        : keys[0];
    const perSecond = key !== undefined ? Number(map[key]) : Number(pricing.points) || 0;
    const duration = Number(opts.durationSec) > 0
      ? Number(opts.durationSec)
      : Number(pricing.defaultDuration) || 5;
    return round4(perSecond * duration * count + (Number(pricing.ossPoints) || 0) * count);
  }

  if (pricing.unit === 'image') {
    const map = pricing.perImageByResolution || {};
    const keys = Object.keys(map);
    const key = resolution && map[resolution] !== undefined ? resolution : keys[0];
    const unit = key !== undefined ? Number(map[key]) : Number(pricing.points) || 0;
    return round4(unit * count);
  }

  const tiers = pricing.tierPoints || [];
  if (tiers.length > 0) {
    const duration = Number(opts.durationSec) > 0 ? Math.round(Number(opts.durationSec)) : Number(tiers[0]?.duration) || 5;
    const mode = String(opts.mode || 'std').toLowerCase();
    const hit = tiers.find((tier) => Number(tier.duration) === duration && String(tier.mode).toLowerCase() === mode)
      || tiers.find((tier) => Number(tier.duration) === duration)
      || tiers[0];
    return round4((Number(hit?.points) || 0) * count);
  }

  return round4((Number(pricing.points) || 0) * count);
}

/** Format a points amount with 4 decimals, e.g. `19.8900 点`. */
export function formatPointsAmount(points: number | undefined | null): string {
  if (typeof points !== 'number' || !Number.isFinite(points)) return '';
  return `${points.toFixed(4)} 点`;
}
