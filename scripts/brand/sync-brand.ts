import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isScalar, parseDocument } from 'yaml';
import brandConfig from '../../shared/brand.json' with { type: 'json' };
import generatedJson from '../../shared/brand.generated.json' with { type: 'json' };

const generated = generatedJson as Record<string, any>;
import { isGitHubRepositorySlug } from '../../shared/brand.ts';

type Field = [path: (string | number)[], value: string | ((current: string) => string)];

// Only replace selected scalar ranges. Keep formatting, translations and unrelated URLs intact.
export function brandEdits(root: string) {
  const read = (file: string) => readFileSync(join(root, file), 'utf8');
  // The committed manifest lives in brand.generated.json (per sub-site build); tests may override shared/brand.json.
  const config = JSON.parse(read('shared/brand.json'));
  const repository = config.repository;
  if (!isGitHubRepositorySlug(repository.defaultSlug)) throw new Error('Invalid repository.defaultSlug');
  // Sub-site builds are driven by brand.generated.json (scripts/branding-sync.mjs);
  // the legacy brand.json manifest fields are only used by upstream branding tests.
  const legacyBrand = (brandConfig as Record<string, any>).brand || config.brand;
  const legacyInternal = (brandConfig as Record<string, any>).internal || config.internal;
  const camel = (value: string) => value.replace(/(^|-)([a-z])/g, (_m, _d, c: string) => c.toUpperCase()).replace(/-/g, '');
  const derivedPrefix = camel(generated.slug);
  const brand: Record<string, any> = {
    ...(legacyBrand || {}),
    ...generated,
    shortName: generated.siteName,
    artifactPrefix: generated.artifactPrefix || derivedPrefix,
    ...(config.brand || {}),
  };
  const internal: Record<string, any> = {
    ...(legacyInternal || {}),
    macBundleBaseName: generated.productName,
    winCandidateInstallDirName: `${generated.productName}-Test`,
    updateFeedOrigin: (() => { try { return new URL(generated.updateFeedUrl || generated.siteUrl).origin; } catch { return ''; } })(),
    updateFeedPrefix: `${generated.slug}/desktop`,
    updateFeedCompatArtifactPrefix: generated.artifactPrefix || derivedPrefix,
    ...(config.internal || {}),
  };
  const { displayName, websiteUrl, artifactPrefix } = brand;
  const github = 'https://github.com/' + repository.defaultSlug;
  const edits = new Map<string, string>();
  if (!/^[A-Za-z0-9-]+$/.test(artifactPrefix)) throw new Error('Invalid artifact prefix');
  // A sub-site build has no legacy brand.json fields; generated assets are authoritative.
  if (!legacyBrand && !legacyInternal) return edits;

  function replaceName(pattern: RegExp) {
    return (current: string) => {
      if (!pattern.test(current)) return displayName;
      return current.replace(pattern, () => displayName);
    };
  }

  function manifest(file: string, fields: Field[]) {
    const source = read(file);
    const yaml = file.endsWith('.yml');
    const doc = parseDocument(source, yaml ? {} : { schema: 'json' });
    if (doc.errors.length) throw new Error(`Invalid manifest: ${file}`);
    const changes = fields.map(([path, value]) => {
      const node = doc.getIn(path, true);
      if (!isScalar(node) || !node.range || typeof node.value !== 'string') {
        throw new Error(`Missing ${path.join('.')} in ${file}`);
      }
      const next = typeof value === 'string' ? value : value(node.value);
      return { start: node.range[0], end: node.range[1], current: node.value, next };
    });
    let result = source;
    for (const { start, end, current, next } of changes.sort((a, b) => b.start - a.start)) {
      if (next === current) continue;
      result = result.slice(0, start) + (yaml ? next : JSON.stringify(next)) + result.slice(end);
    }
    if (source !== result) edits.set(file, result);
  }

  manifest('package.json', [
    [['homepage'], github + '#readme'],
    [['repository', 'url'], github + '.git'],
    [['bugs', 'url'], github + '/issues'],
  ]);
  manifest('desktop/package.json', [
    [['productName'], internal.macBundleBaseName],
    [['description'], replaceName(/^.+?(?= cross-platform Electron )/)],
    [['homepage'], github],
  ]);
  manifest('packages/opentv/open-design.json', [
    [['title'], displayName],
    [['od', 'app', 'nav', 0, 'label'], displayName],
  ]);
  manifest('web/public/site.webmanifest', [
    [['name'], current => current || displayName],
    [['short_name'], brand.shortName],
    [['description'], current => {
      const host = new URL(websiteUrl).hostname;
      if (/—[^—]+——/.test(current)) return current.replace(/—[^—]+——/, '—' + host + '——');
      return current.includes('—') ? current : `${displayName} — ${host} —`;
    }],
  ]);

  // Keep crawler URLs in sync without touching XML namespaces, language queries or formatting.
  for (const [file, pattern] of [
    ['web/public/robots.txt', /(?<=^Sitemap: )https?:\/\/[^\s/]+(?=\/sitemap\.xml$)/gm],
    ['web/public/sitemap.xml', /(?<=<loc>|<xhtml:link [^>]*href=")https?:\/\/[^\s/"<]+(?=\/)/g],
  ] as const) {
    const source = read(file);
    if (!source.match(pattern)) {
      if (file.endsWith('robots.txt') && /^Sitemap: /m.test(source)) {
        const updated = source.replace(/^Sitemap: .+$/m, () => 'Sitemap: ' + websiteUrl + '/sitemap.xml');
        if (source !== updated) edits.set(file, updated);
      }
      continue;
    }
    const updated = source.replace(pattern, () => websiteUrl);
    if (source !== updated) edits.set(file, updated);
  }

  const plugin: Field[] = [[['displayName'], displayName], [['homepage'], websiteUrl], [['repository'], github]];
  manifest('.claude-plugin/plugin.json', [...plugin, [['author', 'url'], github]]);
  manifest('.cursor-plugin/plugin.json', plugin);
  manifest('.codex-plugin/plugin.json', [[['interface', 'displayName'], displayName]]);
  const marketplace = '.claude-plugin/marketplace.json';
  const index = JSON.parse(read(marketplace)).plugins.findIndex((item: { name: string }) => item.name === 'opentv');
  if (index < 0) throw new Error('Missing opentv marketplace entry');
  manifest(marketplace, [
    [['owner', 'url'], github],
    [['description'], replaceName(/(?<=^Official ).+?(?= Agent Plugin marketplace)/)],
    [['plugins', index, 'description'], replaceName(/(?<=^Drive local-first ).+?(?= infinite-canvas )/)],
    [['plugins', index, 'author', 'url'], github],
    [['plugins', index, 'repository'], github],
    [['plugins', index, 'homepage'], websiteUrl],
  ]);
  const issues = '.github/ISSUE_TEMPLATE/config.yml';
  const guide = parseDocument(read(issues)).toJS().contact_links.findIndex(
    (link: { name: string }) => link.name === 'Documentation & Setup Guide');
  if (guide < 0) throw new Error('Missing documentation link in issue template');
  manifest(issues, [[['contact_links', guide, 'url'], github + '#readme']]);

  const include = 'desktop/build/brand.nsh';
  if (!displayName || /["$\r\n]/.test(displayName)) throw new Error('Unsafe NSIS display name');
  const candidateDir = String(internal.winCandidateInstallDirName || '');
  if (legacyInternal ? !/^[A-Za-z0-9_-]+$/.test(candidateDir) : !candidateDir.trim() || /["$\r\n]/.test(candidateDir)) {
    throw new Error('Unsafe NSIS candidate directory');
  }
  const slugUpper = String(generated.slug || '').replace(/[^a-z0-9]+/gi, '-').toUpperCase();
  const winExe = String(generated.winExecutableName || generated.slug || '').trim();
  const shortcutName = String(generated.shortcutName || displayName).trim();
  const deepLinkScheme = String(generated.deepLinkScheme || generated.slug || '').trim();
  const updateScheme = String(generated.slug || '').trim() + '-update';
  const appId = String(generated.appId || '').trim();
  for (const [label, value] of [['winExecutableName', winExe], ['shortcutName', shortcutName], ['deepLinkScheme', deepLinkScheme], ['appId', appId]] as const) {
    if (!value || /["$\r\n]/.test(value)) throw new Error(`Unsafe NSIS ${label}`);
  }
  const contents = [
    '# Generated by scripts/brand/sync-brand.ts',
    `!define BRAND_DISPLAY_NAME "${displayName}"`,
    `!define BRAND_CANDIDATE_DIR "${candidateDir}"`,
    `!define BRAND_STABLE_APP_ID "${appId}"`,
    `!define BRAND_CANDIDATE_APP_ID "${appId}.candidate"`,
    `!define BRAND_DEEP_LINK_SCHEME "${deepLinkScheme}"`,
    `!define BRAND_UPDATE_SCHEME "${updateScheme}"`,
    `!define BRAND_FILE_ASSOC_PREFIX "${slugUpper}TV"`,
    `!define BRAND_PRIMARY_ARCHIVE_EXT ".${String(generated.slug || '').trim()}.zip"`,
  ].join('\n') + '\n';
  if (!existsSync(join(root, include)) || read(include) !== contents) edits.set(include, contents);

  const latest = `${internal.updateFeedOrigin}/${internal.updateFeedPrefix}/stable/latest/${artifactPrefix}-`;
  const cli = 'skills/opentv-cli/SKILL.md';
  for (const file of ['README.md', 'README.zh-CN.md', 'README.ja.md', 'README.ko.md', cli]) {
    const source = read(file);
    const section = file === cli ? source : source.match(/<a id="quick-start"><\/a>[\s\S]*?(?=\n<a id=|$)/)?.[0];
    if (!section) throw new Error(`Missing Quick Start in ${file}`);
    const suffixes = new Set(['mac-arm64.dmg', 'mac-x64.dmg', 'win-x64-setup.exe']);
    const updated = section.replace(/https?:\/\/[^\s)]+-(mac-(?:arm64|x64)\.dmg|win-x64-setup\.exe)(?=[\s)]|$)/g,
      (_, suffix: string) => {
        if (!suffixes.delete(suffix)) throw new Error(`Duplicate ${suffix} link in ${file}`);
        return latest + suffix;
      });
    if (suffixes.size) throw new Error(`Missing installer downloads in ${file}`);
    if (section !== updated) edits.set(file, source.replace(section, () => updated));
  }
  return edits;
}

if (import.meta.main) {
  for (const [file, source] of brandEdits(process.cwd())) {
    writeFileSync(file, source);
    console.log(`Updated ${file}`);
  }
}
