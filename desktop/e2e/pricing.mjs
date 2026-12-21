import assert from 'node:assert/strict';

// Verify the active desktop policy without starting checkout.
export async function checkPricing(page, capture) {
  const pricing = '[data-testid="nav-pricing"]';
  const enabled = await page.evaluate(async () => {
    const response = await fetch('/api/runtime-config?wake=1');
    return (await response.json()).featureFlags.pricingPageEnabled;
  });
  if (enabled === false) {
    await page.waitForFunction(() => !document.querySelector(
      '[data-testid="nav-pricing"], [data-testid="sidebar-pricing-btn"], [data-testid="open-pricing-btn"]',
    ));
    await capture?.();
    return;
  }
  assert.equal(enabled, true);
  await page.waitForSelector(`${pricing}, [data-testid="sidebar-pricing-btn"]`);
  assert.ok(await page.$(pricing), 'Desktop candidate is missing the Pricing entry');
  assert.equal(await page.$('[data-testid="sidebar-pricing-btn"]'), null, 'Unexpected legacy membership entry');
  await page.click(pricing);
  await page.waitForSelector('.tv-pricing');
  assert.equal(new URL(page.url()).pathname, '/pricing');
  await capture?.();
  await page.click('[data-testid="nav-home"]');
  await page.waitForSelector('[data-testid="home-view"]');
}
