import { testEndpoints } from './test-endpoints.ts';
import tracking from './tracking-config.json' with { type: 'json' };
import { OPENTV_PRISM_PUBLIC_ORIGIN, OPENTV_R2_PUBLIC_ORIGIN } from './prism-templates.ts';
import { PINNED_SITE_URL } from './brand-runtime.ts';

export type ApiEnvironment = 'prod' | 'test';

// Original OpenDesign Cloud endpoints. The sub-site gateway (PINNED_SITE_URL)
// is the default official account; the OpenDesign provider keeps using its
// own Vela/AMR endpoints so both accounts can sign in and list models
// independently.
export const OPENDESIGN_ENDPOINTS = {
  prod: {
    api: 'https://amr-api.open-design.ai',
    link: 'https://amr-link.open-design.ai',
    web: 'https://open-design.ai',
    go: 'https://go.open-design.ai',
  },
  test: {
    api: testEndpoints.api,
    link: testEndpoints.link,
    web: testEndpoints.web,
    go: testEndpoints.go,
  },
} as const;

export const API_ENDPOINTS = {
  prod: {
    // Sub-site build: gateway origin comes from shared/brand.generated.json.
    api: PINNED_SITE_URL,
    link: PINNED_SITE_URL,
    web: PINNED_SITE_URL,
    go: PINNED_SITE_URL,
    prism: OPENTV_PRISM_PUBLIC_ORIGIN,
    releases: OPENTV_R2_PUBLIC_ORIGIN,
    tracert: null,
  },
  test: {
    api: testEndpoints.api,
    link: testEndpoints.link,
    web: testEndpoints.web,
    go: testEndpoints.go,
    prism: testEndpoints.prism,
    releases: null,
    tracert: null,
  },
} as const;

// esbuild supplies a constant for releases and a startup snapshot for candidates.
// The renderer gets the sidecar's selection before any modules or links initialize.
interface DesktopEnvironment {
  testChannel?: boolean;
  environment: ApiEnvironment;
  candidate?: {
    home: string;
    velaHome: string;
    saveSelection: (next: ApiEnvironment) => void;
  };
}
declare const __OPENTV_DESKTOP_ENV__: DesktopEnvironment;
export const desktopEnvironment = typeof __OPENTV_DESKTOP_ENV__ !== 'undefined'
  ? __OPENTV_DESKTOP_ENV__ : undefined;
declare const __OPENTV_MOUNTED__: boolean;

function resolveEnvironment(): ApiEnvironment {
  if (desktopEnvironment) return desktopEnvironment.environment;
  const runtime = typeof document !== 'undefined'
    ? document.documentElement?.dataset?.apiEnv
    : typeof process !== 'undefined' && process.env.OPENTV_API_ENV;
  return runtime === 'test' ? 'test' : 'prod';
}

const mounted = typeof __OPENTV_MOUNTED__ !== 'undefined' && __OPENTV_MOUNTED__;
export const API_ENV: ApiEnvironment = mounted ? 'prod' : resolveEnvironment();
export const endpoints = mounted ? API_ENDPOINTS.prod : API_ENDPOINTS[API_ENV];

export function isOpenDesignWebUrl(url: URL): boolean {
  if (url.protocol !== 'https:') return false;
  const web = OPENDESIGN_ENDPOINTS[API_ENV];
  return url.origin === web.web || url.origin === web.go;
}

export function isProductionHost(hostname: string): boolean {
  try {
    return hostname === new URL(PINNED_SITE_URL).hostname;
  } catch {
    return false;
  }
}

export function withApiEnvironment(html: string): string {
  return API_ENV === 'test' ? html.replace('<html ', '<html data-api-env="test" ') : html;
}
