import { brandRechargeUrl } from '@shared/brand-runtime';
import { openExternalUrl } from './openExternalUrl';

/**
 * Sub-site builds top up and manage membership on the configured site's
 * `/recharge?tab=recharge` page instead of a bundled USD pricing page.
 *
 * Kept outside `platform/` so the model-catalog chunk never imports the API
 * transport / brand runtime (that would create a circular chunk dependency).
 */
export function openRechargePage(): void {
  openExternalUrl(brandRechargeUrl());
}
