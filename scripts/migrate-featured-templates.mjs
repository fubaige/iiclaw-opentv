#!/usr/bin/env node
/**
 * One-off / repeatable migration of the published featured-template catalog
 * into the sub-site client.
 *
 * Source: Prism publication (the same catalog OpenTV/OpenDesign published) or
 * an already cached publication snapshot. Output:
 *   - templates/migrated/catalog.json      (server-side catalog)
 *   - templates/migrated/bundles/<sha>.zip (verified template bundles)
 *   - web/public/templates/covers/<file>   (local cover images served by web/dist)
 *
 * Legacy upstream brand names are rewritten to the generated sub-site brand,
 * and remote preview videos are intentionally not mirrored (they are large and
 * the detail view falls back to the local cover).
 *
 * Usage:
 *   node scripts/migrate-featured-templates.mjs
 *   node scripts/migrate-featured-templates.mjs --snapshot <publication.json>
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRAND } from '../shared/brand.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const RESOURCE_ID = '59e8f943-a7b5-4279-a93e-63230b575004';
const ORIGIN = 'https://r.open-design.ai';
const MANIFEST_URL = `${ORIGIN}/resources/${RESOURCE_ID}/channels/default/manifest.json`;
const MAIN_URL = `${ORIGIN}/resources/${RESOURCE_ID}/channels/default/main.json`;
const CATALOG_DIR = path.join(ROOT, 'templates', 'migrated');
const BUNDLE_DIR = path.join(CATALOG_DIR, 'bundles');
const COVER_DIR = path.join(ROOT, 'web', 'public', 'templates', 'covers');

const sha256 = (value) => createHash('sha256').update(value).digest('hex');

function cleanText(value) {
  if (typeof value !== 'string') return value;
  return value
    .replace(/OpenDesign\s*TV/gi, BRAND.displayName)
    .replace(/OpenTV/gi, BRAND.displayName)
    .replace(/OpenDesign/gi, BRAND.displayName);
}

function cleanCard(card) {
  const out = { ...card };
  for (const key of ['name', 'summary', 'badge', 'posterTag', 'author', 'creationPrompt']) {
    if (typeof out[key] === 'string') out[key] = cleanText(out[key]);
  }
  if (Array.isArray(out.tags)) out.tags = out.tags.map(cleanText);
  if (Array.isArray(out.beats)) {
    out.beats = out.beats.map((beat) => ({
      ...beat,
      ...(typeof beat?.title === 'string' ? { title: cleanText(beat.title) } : {}),
      ...(typeof beat?.description === 'string' ? { description: cleanText(beat.description) } : {}),
    }));
  }
  return out;
}

async function fetchOk(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  return response;
}

async function pool(items, concurrency, worker) {
  let index = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    for (;;) {
      const current = index++;
      if (current >= items.length) return;
      await worker(items[current], current);
    }
  });
  await Promise.all(runners);
}

async function loadPublication() {
  const snapshot = arg('--snapshot');
  if (snapshot) return JSON.parse(await readFile(path.resolve(snapshot), 'utf8'));
  const cacheDir = path.join(process.env.USERPROFILE || process.env.HOME || '', `.${BRAND.slug}`, 'cache', 'prism-templates', 'prod');
  const cached = path.join(cacheDir, `${RESOURCE_ID}.publication.json`);
  if (existsSync(cached)) {
    try {
      const parsed = JSON.parse(await readFile(cached, 'utf8'));
      if (parsed?.content && parsed.resourceId === RESOURCE_ID) return parsed;
    } catch { /* fall through to network */ }
  }
  const mainRes = await fetchOk(MAIN_URL);
  return mainRes.json();
}

const EXT_BY_MIME = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/svg+xml': '.svg',
};

async function main() {
  await mkdir(BUNDLE_DIR, { recursive: true });
  await mkdir(COVER_DIR, { recursive: true });
  const publication = await loadPublication();
  const content = publication.content || {};
  const primaryLocale = Object.hasOwn(content, 'zh-CN') ? 'zh-CN' : (publication.defaultLocale || Object.keys(content)[0]);
  if (!primaryLocale || !content[primaryLocale]) throw new Error('Publication has no template pages');
  const primaryCards = content[primaryLocale].templates || [];

  const rowsById = new Map();
  const orderedIds = [];
  for (const card of primaryCards) {
    if (!card?.id || card.isVisible === false) continue;
    if (!orderedIds.includes(card.id)) orderedIds.push(card.id);
  }
  for (const [locale, page] of Object.entries(content)) {
    for (const card of page?.templates || []) {
      if (!card?.id || !orderedIds.includes(card.id)) continue;
      const rows = rowsById.get(card.id) || new Map();
      rows.set(locale, cleanCard(card));
      rowsById.set(card.id, rows);
    }
  }

  const coverUrls = new Set();
  const bundleJobs = [];
  for (const id of orderedIds) {
    const rows = rowsById.get(id);
    const primary = rows?.get(primaryLocale) || rows?.get(publication.defaultLocale);
    if (!primary) continue;
    if (primary.coverImageUrl) coverUrls.add(primary.coverImageUrl);
    if (typeof primary.bundleSha256 === 'string' && /^[a-f0-9]{64}$/.test(primary.bundleSha256)) {
      bundleJobs.push({
        id,
        sha: primary.bundleSha256,
        url: primary.bundleUrl || `${ORIGIN}/files/${primary.bundleSha256}`,
        bytes: Number(primary.bundleBytes) || undefined,
      });
    }
  }

  const coverMap = new Map();
  let coverCount = 0;
  await pool([...coverUrls], 6, async (url) => {
    try {
      const res = await fetchOk(url);
      const buffer = Buffer.from(await res.arrayBuffer());
      if (!buffer.length) throw new Error('empty cover');
      const mime = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      const ext = EXT_BY_MIME[mime] || path.extname(new URL(url).pathname) || '.jpg';
      const name = `${sha256(url).slice(0, 20)}${ext}`;
      await writeFile(path.join(COVER_DIR, name), buffer);
      coverMap.set(url, `/templates/covers/${name}`);
      coverCount += 1;
    } catch (error) {
      console.warn(`[migrate-templates] cover skipped ${url}: ${error.message}`);
    }
  });

  const legacyCacheDir = path.join(process.env.USERPROFILE || process.env.HOME || '', `.${BRAND.slug}`, 'cache', 'template-bundles');
  let bundleCount = 0;
  const missingBundles = new Set();
  await pool(bundleJobs, 4, async (job) => {
    const target = path.join(BUNDLE_DIR, `${job.sha}.zip`);
    const verify = (buffer) => {
      if (!buffer?.length) return false;
      if (sha256(buffer) !== job.sha) return false;
      if (job.bytes && buffer.length !== job.bytes) return false;
      return true;
    };
    for (const candidate of [target, path.join(legacyCacheDir, `${job.sha}.zip`)]) {
      if (!existsSync(candidate)) continue;
      const buffer = await readFile(candidate).catch(() => null);
      if (verify(buffer)) {
        if (candidate !== target) await writeFile(target, buffer);
        bundleCount += 1;
        return;
      }
    }
    try {
      const res = await fetchOk(job.url);
      const buffer = Buffer.from(await res.arrayBuffer());
      if (!verify(buffer)) throw new Error('sha256/size mismatch');
      await writeFile(target, buffer);
      bundleCount += 1;
    } catch (error) {
      missingBundles.add(job.id);
      console.warn(`[migrate-templates] bundle skipped ${job.id}: ${error.message}`);
    }
  });

  const templates = [];
  for (const id of orderedIds) {
    const rows = rowsById.get(id);
    const primary = rows?.get(primaryLocale) || rows?.get(publication.defaultLocale);
    if (!primary) continue;
    const i18n = {};
    for (const [locale, row] of rows || []) {
      if (row.isVisible === false) continue;
      i18n[locale] = {
        name: cleanText(row.name || primary.name),
        description: cleanText(row.summary || primary.summary || ''),
        ...(row.badge ? { badge: cleanText(row.badge) } : {}),
        ...(row.posterTag ? { posterTag: cleanText(row.posterTag) } : {}),
      };
    }
    const nodes = Array.isArray(primary.workflow?.nodes) ? primary.workflow.nodes : [];
    const edges = Array.isArray(primary.workflow?.edges) ? primary.workflow.edges : [];
    const bundleSha256 = typeof primary.bundleSha256 === 'string' && /^[a-f0-9]{64}$/.test(primary.bundleSha256)
      && !missingBundles.has(id) ? primary.bundleSha256 : undefined;
    const bundleBytes = bundleSha256 && Number.isFinite(Number(primary.bundleBytes)) ? Number(primary.bundleBytes) : undefined;
    templates.push({
      id,
      name: cleanText(primary.name || id),
      description: cleanText(primary.summary || ''),
      category: primary.category || 'short-drama',
      ...(primary.kind ? { kind: primary.kind } : {}),
      aspectRatio: primary.aspectRatio || '9:16',
      tags: Array.isArray(primary.tags) ? [...new Set(primary.tags.map(cleanText).filter(Boolean))] : [],
      builtin: true,
      source: 'prism',
      author: cleanText(primary.author || BRAND.displayName),
      ...(primary.badge ? { badge: cleanText(primary.badge) } : {}),
      ...(primary.estCost ? { estCost: primary.estCost } : {}),
      nodeCount: primary.nodeCount ?? nodes.length,
      canvasCount: primary.canvasCount ?? 1,
      ...(primary.coverImageUrl && coverMap.has(primary.coverImageUrl) ? { coverImageUrl: coverMap.get(primary.coverImageUrl) } : {}),
      ...(primary.posterGradient ? { posterGradient: primary.posterGradient } : {}),
      ...(primary.posterAccent ? { posterAccent: primary.posterAccent } : {}),
      ...(primary.posterTag ? { posterTag: cleanText(primary.posterTag) } : {}),
      ...(primary.creationPrompt ? { creationPrompt: cleanText(primary.creationPrompt) } : {}),
      ...(primary.durationLabel ? { durationLabel: primary.durationLabel } : {}),
      ...(primary.episodesLabel ? { episodesLabel: primary.episodesLabel } : {}),
      ...(primary.sourceUrl ? { sourceUrl: primary.sourceUrl } : {}),
      ...(Array.isArray(primary.models) ? { models: primary.models } : {}),
      ...(Array.isArray(primary.beats) ? { beats: cleanCard({ beats: primary.beats }).beats } : {}),
      ...(primary.workflowMode === 'canvas' || primary.workflowMode === 'agent-remix' ? { workflowMode: primary.workflowMode } : {}),
      ...(primary.featured === true ? { featured: true } : {}),
      ...(bundleSha256 ? { bundleSha256, ...(bundleBytes ? { bundleBytes } : {}) } : {}),
      publicationId: publication.publicationId,
      i18n,
      nodes,
      ...(bundleSha256 ? {} : { edges }),
      createdAt: primary.createdAt || new Date().toISOString(),
      ...(primary.updatedAt ? { updatedAt: primary.updatedAt } : {}),
    });
  }

  const catalog = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    publicationId: publication.publicationId,
    version: publication.version || null,
    templates,
  };
  await writeFile(path.join(CATALOG_DIR, 'catalog.json'), `${JSON.stringify(catalog)}\n`, 'utf8');
  console.log(`[migrate-templates] templates=${templates.length} covers=${coverCount} bundles=${bundleCount} missingBundles=${missingBundles.size}`);
}

main().catch((error) => {
  console.error(error?.stack || error);
  process.exit(1);
});
