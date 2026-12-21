import { lstatSync } from 'node:fs';
import { BRAND } from '../../shared/brand.ts';
import path from 'node:path';

export type Activation = { route: string } | { file: string };

// Match the entire wire format before any URL normalization or decoding. Links
// can preview a template or navigate to a project, never import a path or clone.
export function parseLink(raw: string, candidate: boolean): Activation | undefined {
  if (raw.length > 256 || /[\x00-\x20\x7f]/.test(raw)) return;
  const match = /^([a-z][a-z0-9-]{1,48}):\/\/(open\/?\?project|template\/?\?id)=([a-zA-Z0-9_-]{1,128})$/.exec(raw);
  if (!match) return;
  // Current brand scheme (+ candidate) and legacy OpenTV/OpenDesign links stay accepted.
  const current = candidate ? BRAND.internal.candidateDeepLinkSchemes : BRAND.internal.deepLinkSchemes;
  const legacy = (BRAND.internal as { legacyDeepLinkSchemes?: string[] }).legacyDeepLinkSchemes ?? ['opendesign-tv'];
  const accepted = new Set<string>([...current, ...(candidate ? legacy.map((scheme) => scheme + '-candidate') : legacy)]);
  if (!accepted.has(match[1])) return;
  return { route: match[2].startsWith('open') ? `/projects/${match[3]}/canvas` : `/?template=${match[3]}` };
}

export function findActivation(args: string[], candidate: boolean, cwd = process.cwd()): Activation | undefined {
  for (const arg of args) {
    if (arg.startsWith('-')) continue;
    if (/^[a-z][a-z0-9+.-]+:/i.test(arg)) return parseLink(arg, candidate);
    const ext = (BRAND.internal as { primaryArchiveExt?: string }).primaryArchiveExt ?? '.zip';
    if (!arg.toLowerCase().endsWith(ext.toLowerCase()) && !/\.(?:odtv|opendesign-tv\.zip|opentv\.zip)$/i.test(arg)) continue;
    const file = path.resolve(cwd, arg);
    try {
      if (lstatSync(file, { throwIfNoEntry: false })?.isFile()) return { file };
    } catch {
      // A removable volume or another user's file can be inaccessible.
    }
  }
}

export interface DesktopOpenTarget {
  projectId?: string;
  canvasId?: string;
  view?: string;
}

export function parseOpenTargetArgs(argv: readonly string[]): DesktopOpenTarget | null {
  let projectId: string | undefined;
  let canvasId: string | undefined;
  let view: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--open-project' && argv[i + 1]) {
      projectId = argv[++i];
    } else if (token?.startsWith('--open-project=')) {
      projectId = token.slice('--open-project='.length);
    } else if (token === '--open-canvas' && argv[i + 1]) {
      canvasId = argv[++i];
    } else if (token?.startsWith('--open-canvas=')) {
      canvasId = token.slice('--open-canvas='.length);
    } else if (token === '--open-view' && argv[i + 1]) {
      view = argv[++i];
    } else if (token?.startsWith('--open-view=')) {
      view = token.slice('--open-view='.length);
    }
  }
  if (!projectId && !view) return null;
  return {
    ...(projectId ? { projectId } : {}),
    ...(canvasId ? { canvasId } : {}),
    ...(view ? { view } : {}),
  };
}

export const viewPaths: Record<string, string> = {
  home: '/',
  projects: '/projects',
  assets: '/assets',
  plugins: '/plugins',
  featured: '/featured',
  settings: '/settings/providers',
  canvas: '/',
};

export function desktopTargetRoute(target: DesktopOpenTarget): string {
  if (target.projectId) {
    const base = `/projects/${encodeURIComponent(target.projectId)}/canvas`;
    return target.canvasId ? `${base}/${encodeURIComponent(target.canvasId)}` : base;
  }
  return target.view && Object.hasOwn(viewPaths, target.view) ? viewPaths[target.view] : '/';
}
