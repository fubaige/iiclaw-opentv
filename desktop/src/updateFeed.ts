import { getBrand } from '../../shared/brand-runtime.ts';
import { BRAND } from '../../shared/brand.ts';
import { compareVersions, releaseTag } from '../../shared/desktop-version.ts';

export type UpdateChannel = 'stable' | 'test' | 'none';
function feedOrigin(): string | null {
  const raw = getBrand().updateFeedUrl;
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' ? url.origin : null;
  } catch {
    return null;
  }
}

export function feedUrl(channel: UpdateChannel) {
  const brand = getBrand();
  const base = brand.updateFeedUrl || (brand.siteUrl ? brand.siteUrl.replace(/\/+$/, '') + '/updates/desktop' : '');
  if (!base) return '';
  return base.replace(/\/+$/, '') + '/' + channel + '/';
}

// Apply the same rules to every redirect. Keep the channel boundary intact
// even when an approved CDN places it under a different path prefix.
export function trustedUpdateUrl(value: string, channel: UpdateChannel) {
  const url = URL.parse(value);
  if (!url) return false;
  const parts = url.pathname.split('/');
  const origin = feedOrigin();
  return channel !== 'none' && Boolean(origin) && url.protocol === 'https:' && url.origin === origin && !url.username && !url.password &&
    !url.hash && !/%|\\/.test(url.pathname) && parts.includes(channel) &&
    !parts.includes(channel === 'stable' ? 'test' : 'stable');
}

export function validPayload(url: unknown, version: string, platform: NodeJS.Platform, arch = process.arch) {
  if (typeof url !== 'string' || !url.startsWith(version + '/')) return false;
  const name = url.slice(version.length + 1);
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,239}$/.test(name) || name.includes('..')) return false;
  if (platform === 'win32') return name.endsWith('-win-' + arch + '-setup.exe');
  // The same manifest serves both architectures. MacUpdater selects the
  // native ZIP, including when running the x64 build under Rosetta.
  return platform === 'darwin' && /-mac-(arm64|x64)\.(zip|dmg)$/.test(name);
}

export function requiresUpdate(current: string, offered: string, floor: unknown) {
  return typeof floor === 'string' && floor.length <= 64 &&
    /^\d+\.\d+\.\d+(?:-[a-zA-Z0-9]+(?:\.[a-zA-Z0-9]+)*)?$/.test(floor) &&
    releaseTag.test(current) && releaseTag.test(offered) &&
    compareVersions(floor, offered) <= 0 && compareVersions(current, floor) < 0;
}

export function requirePublisher(value: unknown) {
  const names = Array.isArray(value) ? value : [value];
  if (!names.length || !names.every(name => typeof name === 'string' && name.trim() && !/[*?]/.test(name))) {
    throw new Error('Missing update signing publisher');
  }
  return names as string[];
}

export function manualInstaller(channel: UpdateChannel, platform: NodeJS.Platform, arch: NodeJS.Architecture) {
  // Windows currently publishes only the x64 installer, including for ARM emulation.
  const suffix = platform === 'darwin' ? 'mac-' + arch + '.dmg' :
    platform === 'win32' ? 'win-x64-setup.exe' : 'linux-x86_64.AppImage';
  return feedUrl(channel) + 'latest/' + BRAND.artifactPrefix + '-' + suffix;
}
