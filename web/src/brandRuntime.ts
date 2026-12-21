import { setRuntimeBrand, type BrandRuntimeConfig } from '@shared/brand-runtime';

function readInjectedBrandConfig(): Partial<BrandRuntimeConfig> | null {
  if (typeof document === 'undefined') return null;
  try {
    const raw = document.documentElement.dataset.brandConfig;
    if (!raw) return null;
    const parsed = JSON.parse(decodeURIComponent(raw));
    return parsed && typeof parsed === 'object' ? parsed as Partial<BrandRuntimeConfig> : null;
  } catch {
    return null;
  }
}

/**
 * Apply the sidecar's runtime brand snapshot (`data-brand-config`) before the
 * first render. The build-time brand in `shared/brand.generated.json` is the
 * fallback when the attribute is absent (e.g. Vite dev server).
 */
export function initWebBrand(): void {
  const injected = readInjectedBrandConfig();
  if (injected) setRuntimeBrand(injected);
}
