// Live exclusions. Keep the two offline reference scenarios in CI.
export const liveFiles = new Set([
  'tests/provider-live.test.ts', // Signed-in Vela and real provider requests.
]);
export const liveCases = [
  '^SC-03, SC-04, SC-08, SC-09, SC-10 & SC-11:', // Invokes local Codex and agy.
  '^SC-07 live smoke & SC-12 release hygiene:', // Paid AtlasCloud upscale.
];
