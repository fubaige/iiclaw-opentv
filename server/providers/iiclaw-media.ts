/**
 * iiclaw / sub-site model gateway adapter.
 *
 * Implements the same exports as `opendesign.ts` (model catalog, image/video/
 * audio generation, task recovery, text generation, media quote) on top of the
 * sub-site `/api/opentv/*` partner gateway. Persisted model ids keep the
 * `opendesign:` prefix for compatibility with existing projects.
 */
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { currentGeneration } from '../generation-tracking.ts';
import { checkChargeAccount } from '../agents/charge.ts';
import { MissingProviderCredentialsError, VideoPendingError, VideoRecoveryAccessError } from './errors.ts';
import { validateProviderMediaInput } from '../media/validate-media.ts';
import { lowestVideoResolution, resolveSpeechVoice } from '../../shared/model-capabilities.ts';
import { documentedVideoAspectRatios, documentedVideoModelModes, isKling45VideoModelId, resolveDocumentedSeedanceRequest } from '../../shared/video-model-modes.ts';
import { isOfficialVideoUpscalerId, officialVideoUpscalerFallback } from '../../shared/official-upscaler.ts';
import { LinkError } from './link.ts';
import { OpenDesignMediaError } from './opendesign.ts';
import { downloadMediaOutput } from './atlascloud.ts';
const makeMediaError = (...args: ConstructorParameters<typeof OpenDesignMediaError>) => new OpenDesignMediaError(...args);
// Media errors share the legacy module's class; no import cycle: it only imports shared/other providers.
import {
  currentAccountScope,
  openTvAgentBase,
  openTvFetchJson,
  openTvGatewayBase,
  personalWorkspace,
  resolveOpenTvSession,
  type OpenTvSession,
} from './iiclaw-account.ts';
import type {
  AccountStatus,
  ModelCapabilities,
  ModelCatalogWarning,
  ModelDescriptor,
  ModelModality,
  ModelOutputProfile,
  ModelParamSpec,
  ModelPointsPricing,
  VideoOrder,
} from '../../shared/types.ts';

export const IICLAW_MEDIA_TASK_TIMEOUT_MS = 600_000;
export const IICLAW_AUDIO_TASK_TIMEOUT_MS = 600_000;

export interface OpenDesignVideoOptionsCompat {
  beforeDispatch?: (submission?: { workspaceId?: string }, spec?: Record<string, unknown>) => Promise<void>;
  onDispatchRejected?: () => void;
  onTerminalError?: (error: unknown) => void;
  onQueueState?: (state: any) => Promise<void> | void;
  onReceipt?: (receipt: any, spec: any) => Promise<void>;
  recoverableOrder?: boolean;
  onProgress?: (progress: number, message?: string) => void;
  model: string;
  mode?: string;
  prompt: string;
  image?: string | Buffer;
  lastImage?: string | Buffer;
  referenceImages?: Array<string | Buffer>;
  video?: string | Buffer;
  duration?: number;
  frames?: number;
  resolution?: string;
  aspectRatio?: string;
  generateAudio?: boolean;
  promptMode?: string;
  draftId?: string;
  idempotencyKey?: string;
  workspaceId?: string;
  workspaceByUser?: Record<string, string>;
  queueTicket?: number;
  queueMaxConcurrency?: number;
  queueAbortSignal?: AbortSignal;
  onQueueEntered?: () => void;
  videoQueue?: any;
  signal?: AbortSignal;
}

export function stripOpenTvPrefix(modelId: string): string {
  return modelId.startsWith('opendesign:') ? modelId.slice('opendesign:'.length) : modelId;
}

/**
 * Convert a reference image input (Buffer, data URL, remote URL, or local file
 * path) into a form the gateway can persist and hand to upstream generators.
 */
export async function toOpenTvImageReference(input: string | Buffer): Promise<string> {
  if (Buffer.isBuffer(input)) {
    return `data:image/png;base64,${input.toString('base64')}`;
  }
  const raw = String(input ?? '').trim();
  if (!raw) return '';
  if (/^(https?:|data:)/i.test(raw)) return raw;
  try {
    const bytes = await readFile(raw);
    const ext = path.extname(raw).toLowerCase();
    const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg'
      : ext === '.webp' ? 'image/webp'
      : ext === '.gif' ? 'image/gif' : 'image/png';
    return `data:${mime};base64,${bytes.toString('base64')}`;
  } catch {
    return '';
  }
}

export function buildOpenTvWorkspaceHeaders(workspaceId?: string): Record<string, string> {
  const trimmed = workspaceId?.trim();
  return trimmed ? { 'x-vela-workspace-id': trimmed } : {};
}

/**
 * Convert a source video (Buffer, data URL, remote URL, or local file path)
 * into a data URL / URL the gateway can persist to OSS before handing it to
 * the video-edit / enhance upstreams.
 */
export async function toOpenTvVideoReference(input: string | Buffer): Promise<string> {
  if (Buffer.isBuffer(input)) {
    return `data:video/mp4;base64,${input.toString('base64')}`;
  }
  const raw = String(input ?? '').trim();
  if (!raw) return '';
  if (/^(https?:|data:)/i.test(raw)) return raw;
  try {
    const bytes = await readFile(raw);
    const ext = path.extname(raw).toLowerCase();
    const mime = ext === '.webm' ? 'video/webm'
      : ext === '.mov' ? 'video/quicktime' : 'video/mp4';
    return `data:${mime};base64,${bytes.toString('base64')}`;
  } catch {
    return '';
  }
}

// ---------- Catalog ----------

interface OpenTvCapabilities {
  capabilities?: ModelCapabilities;
  defaultParams?: Record<string, string | number | boolean>;
  flags: { supportsReferenceImages: boolean; supportsFirstLastFrame: boolean; supportsAudioOutput: boolean };
}

function parseCapabilities(raw: any, modality: ModelModality, row: any): OpenTvCapabilities {
  const flags = { supportsReferenceImages: false, supportsFirstLastFrame: false, supportsAudioOutput: false };
  if (!raw || typeof raw !== 'object') return { flags };
  const capabilities: ModelCapabilities = {};
  const defaults: Record<string, string | number | boolean> = {};
  if (Array.isArray(raw.aspectRatios) && raw.aspectRatios.length) {
    capabilities.aspectRatios = raw.aspectRatios.filter((v: unknown): v is string => typeof v === 'string');
    if (typeof raw.defaultAspectRatio === 'string') {
      capabilities.defaultAspectRatio = raw.defaultAspectRatio;
      defaults.aspectRatio = raw.defaultAspectRatio === 'adaptive' ? 'auto' : raw.defaultAspectRatio;
    }
  }
  if (Array.isArray(raw.resolutions) && raw.resolutions.length) {
    capabilities.resolutions = raw.resolutions.filter((v: unknown): v is string => typeof v === 'string');
    const declared = typeof raw.defaultResolution === 'string' ? raw.defaultResolution : undefined;
    const def = (modality === 'video' ? lowestVideoResolution(capabilities.resolutions ?? []) : undefined) ?? declared;
    if (def) {
      capabilities.defaultResolution = def;
      defaults.resolution = def;
    }
  }
  if (Array.isArray(raw.durations) && raw.durations.length) {
    capabilities.durations = raw.durations.filter((v: unknown): v is number => typeof v === 'number' && v > 0).sort((a: number, b: number) => a - b);
    if (typeof raw.defaultDuration === 'number') {
      capabilities.defaultDuration = raw.defaultDuration;
      defaults.durationSec = raw.defaultDuration;
    }
  }
  if (Array.isArray(raw.voices) && raw.voices.length) {
    capabilities.voices = raw.voices.filter((v: unknown): v is string => typeof v === 'string');
    if (typeof raw.defaultVoice === 'string') {
      capabilities.defaultVoice = raw.defaultVoice;
      defaults.voice = raw.defaultVoice;
    }
    if (raw.voiceRequired === true) capabilities.voiceRequired = true;
  }
  if (typeof raw.maxTextLength === 'number') capabilities.maxTextLength = raw.maxTextLength;
  if (typeof raw.maxInputImages === 'number') capabilities.maxInputImages = raw.maxInputImages;
  if (typeof raw.contextWindow === 'number' && raw.contextWindow > 0) capabilities.contextWindow = raw.contextWindow;
  if (typeof raw.maxTokens === 'number' && raw.maxTokens > 0) capabilities.maxTokens = raw.maxTokens;
  if (raw.supportsTools === true) capabilities.supportsTools = true;
  if (raw.supportsToolChoice === true) capabilities.supportsToolChoice = true;
  if (raw.supportsReasoning === true) capabilities.supportsReasoning = true;
  if (raw.supportsJson === true) capabilities.supportsJson = true;
  if (Array.isArray(raw.inputModalities) && raw.inputModalities.length) {
    capabilities.inputModalities = raw.inputModalities.filter((v: unknown): v is string => typeof v === 'string');
  }
  if (Array.isArray(raw.outputModalities) && raw.outputModalities.length) {
    capabilities.outputModalities = raw.outputModalities.filter((v: unknown): v is string => typeof v === 'string');
  }
  if (raw.supportsReferenceImages === true) flags.supportsReferenceImages = true;
  if (raw.supportsFirstLastFrame === true) flags.supportsFirstLastFrame = true;
  if (raw.supportsAudioOutput === true) flags.supportsAudioOutput = true;
  if (raw.supportsOmniReferenceExtend === true) capabilities.supportsOmniReferenceExtend = true;
  if (Array.isArray(raw.imageProfiles) && raw.imageProfiles.length) {
    capabilities.imageProfiles = raw.imageProfiles.filter((p: any) => p && typeof p.aspectRatio === 'string' && typeof p.resolution === 'string') as ModelOutputProfile[];
  }
  if (Array.isArray(raw.imageEditProfiles) && raw.imageEditProfiles.length) {
    capabilities.imageEditProfiles = raw.imageEditProfiles.filter((p: any) => p && typeof p.aspectRatio === 'string' && typeof p.resolution === 'string') as ModelOutputProfile[];
  }
  void modality;
  void row;
  const hasCaps = Object.keys(capabilities).length > 0;
  return {
    flags,
    ...(hasCaps ? { capabilities } : {}),
    ...(Object.keys(defaults).length ? { defaultParams: defaults } : {}),
  };
}

function buildParamSpecs(modelId: string, modality: ModelModality, kind: string | undefined, capabilities?: ModelCapabilities, defaultParams?: Record<string, string | number | boolean>): ModelParamSpec[] {
  const specs: ModelParamSpec[] = [];
  if (capabilities?.aspectRatios?.length) {
    specs.push({
      key: 'aspectRatio',
      label: 'Aspect Ratio',
      type: 'select',
      options: capabilities.aspectRatios.map((r) => (r === 'adaptive' ? 'auto' : r)),
      ...(typeof defaultParams?.aspectRatio === 'string' ? { defaultValue: defaultParams.aspectRatio } : {}),
    });
  }
  if (capabilities?.resolutions?.length) {
    specs.push({
      key: 'resolution',
      label: 'Resolution',
      type: 'select',
      options: [...capabilities.resolutions],
      ...(typeof defaultParams?.resolution === 'string' ? { defaultValue: defaultParams.resolution } : {}),
    });
  }
  if (modality === 'video' && capabilities?.durations?.length) {
    const sorted = [...capabilities.durations].sort((a, b) => a - b);
    const contiguous = sorted.length > 4 && sorted.every((v, i) => v === sorted[0] + i);
    specs.push({
      key: 'durationSec',
      label: 'Duration (seconds)',
      type: contiguous ? 'number' : 'select',
      ...(contiguous ? { min: sorted[0], max: sorted[sorted.length - 1], step: 1 } : { options: sorted }),
      ...(typeof defaultParams?.durationSec === 'number' ? { defaultValue: defaultParams.durationSec } : {}),
    });
  }
  if (modality === 'video' && isKling45VideoModelId(modelId)) {
    specs.push({
      key: 'promptMode',
      label: 'Prompt Mode',
      type: 'select',
      options: ['director', 'standard'],
      description: 'Kling 4.5 prompt_mode (optional).',
    });
    specs.push({
      key: 'generateAudio',
      label: 'Generate Audio',
      type: 'boolean',
      defaultValue: true,
    });
  }
  if (kind === 'audio_speech' || kind === 'audio') {
    specs.push({
      key: 'voice',
      label: 'Voice ID',
      type: capabilities?.voices?.length ? 'select' : 'string',
      ...(capabilities?.voices?.length ? { options: capabilities.voices, defaultValue: capabilities.defaultVoice } : {}),
      description: 'Provider voice identifier for text-to-speech synthesis.',
    });
  } else if (kind === 'audio_music') {
    specs.push({ key: 'durationSec', label: 'Duration (seconds)', type: 'number', min: 3, max: 600, step: 1 });
  }
  void modelId;
  return specs;
}

/** Normalize a `/api/opentv/models` row into OpenTV's `ModelDescriptor`. */
export function normalizeOpenTvModelRow(row: Record<string, unknown>): ModelDescriptor | null {
  const modelId = typeof row.id === 'string' ? row.id.trim() : '';
  const modalityRaw = typeof row.modality === 'string' ? row.modality.trim().toLowerCase() : '';
  if (!modelId) return null;
  if (!['text', 'image', 'video', 'audio'].includes(modalityRaw)) return null;
  // Official site "大模型画质增强" (eh-llm) is listed as the video upscaler so
  // the canvas 高清放大 mode uses the same tool as the site's 高清超分 section.
  if (isOfficialVideoUpscalerId(modelId)) {
    const fallback = officialVideoUpscalerFallback();
    const available = row.available !== false;
    const name = String(row.name || fallback.name).trim() || fallback.name;
    return {
      ...fallback,
      name,
      displayName: name,
      ...(available ? {} : { available: false }),
    };
  }
  const modality = modalityRaw as ModelModality;
  const kind = typeof row.kind === 'string' ? row.kind.trim() : undefined;
  const capsRaw = row.capabilities && typeof row.capabilities === 'object' ? row.capabilities as Record<string, unknown> : {};
  const parsedCaps = parseCapabilities(capsRaw, modality, row);
  const { defaultParams, flags } = parsedCaps;
  let capabilities = parsedCaps.capabilities;
  const name = String(row.name || modelId).trim() || modelId;
  const available = row.available !== false;
  const categories: string[] = [];
  if (modality === 'image') categories.push('TEXT-TO-IMAGE');
  else if (modality === 'video') categories.push('IMAGE-TO-VIDEO', 'TEXT-TO-VIDEO');
  else if (modality === 'audio') categories.push(kind === 'audio_music' ? 'TEXT-TO-MUSIC' : kind === 'audio_sound_effects' ? 'TEXT-TO-SFX' : kind === 'audio_asr' ? 'SPEECH-TO-TEXT' : 'TEXT-TO-SPEECH');
  else {
    categories.push('LLM');
    if (capabilities?.inputModalities?.includes('image')) categories.push('VISION');
    if (capabilities?.inputModalities?.includes('video') || capabilities?.inputModalities?.includes('audio')) categories.push('MULTIMODAL');
    if (capabilities?.supportsTools) categories.push('TOOL-CALLING');
    if (capabilities?.supportsReasoning) categories.push('REASONING');
  }

  // Site official video models must be reported with the generation modes
  // published in the API docs (https://api.iiclaw.cn/docs/index.html) and the
  // platform's omni-reference availability: Seedance 2.0/2.5/2.5 Flash/2.6/2.6
  // Flash, Kling 4.5 Preview, MAGI-2, PixVerse V7, router/oio and minimax-h3-news
  // all accept omni-reference; first-last-frame is only advertised where the
  // model has independent start/end frame roles (Seedance 2.x, Kling 4.5,
  // MiniMax-H3-DMC).
  const documentedVideo = modality === 'video' ? documentedVideoModelModes(modelId) : undefined;
  if (modality === 'image') {
    flags.supportsReferenceImages = true;
  }
  if (modality === 'video') {
    if (documentedVideo) {
      flags.supportsReferenceImages = documentedVideo.modes.includes('reference-to-video');
      flags.supportsFirstLastFrame = documentedVideo.modes.includes('first-last-frame');
      flags.supportsAudioOutput = documentedVideo.audioOutput;
      if (
        documentedVideo.maxReferenceImages !== undefined &&
        !documentedVideo.modes.includes('first-last-frame')
      ) {
        capabilities = { ...(capabilities ?? {}), maxInputImages: documentedVideo.maxReferenceImages };
      }
      // Documented Seedance 2.x ratio list: rd-2.0-* has no 21:9 and no
      // adaptive; rd-2.5/2.6 add 21:9 + adaptive (used only for first-frame,
      // first-last-frame, edit and extend — see resolveDocumentedSeedanceRequest).
      const documentedRatios = documentedVideoAspectRatios(modelId);
      if (documentedRatios) {
        capabilities = {
          ...(capabilities ?? {}),
          aspectRatios: documentedRatios,
          defaultAspectRatio: (capabilities?.defaultAspectRatio && documentedRatios.includes(capabilities.defaultAspectRatio))
            ? capabilities.defaultAspectRatio
            : '16:9',
        };
      }
    } else {
      flags.supportsReferenceImages = true;
      flags.supportsFirstLastFrame = true;
      flags.supportsAudioOutput = true;
    }
  }
  const supportedModes: string[] = [];
  if (modality === 'image') {
    supportedModes.push('text-to-image');
    if (flags.supportsReferenceImages) supportedModes.push('image-to-image');
  }
  if (modality === 'video') {
    if (documentedVideo) {
      for (const mode of documentedVideo.modes) {
        supportedModes.push(mode === 'first-last-frame' ? 'first-last-frame-to-video' : mode);
      }
      if (supportedModes.includes('reference-to-video') && !categories.includes('REFERENCE-TO-VIDEO')) {
        categories.push('REFERENCE-TO-VIDEO');
      }
      if (supportedModes.includes('first-last-frame-to-video') && !categories.includes('FIRST-LAST-FRAME')) {
        categories.push('FIRST-LAST-FRAME');
      }
      if (supportedModes.includes('video-to-video') && !categories.includes('VIDEO-TO-VIDEO')) {
        categories.push('VIDEO-TO-VIDEO');
      }
      if (supportedModes.includes('video-extend') && !categories.includes('VIDEO-EXTEND')) {
        categories.push('VIDEO-EXTEND');
      }
      // Seedance omni-reference edit/extend flag (used by the canvas/director to
      // show the source-video ratio lock and gate extension).
      if (
        (documentedVideo.modes.includes('video-to-video') || documentedVideo.modes.includes('video-extend')) &&
        capabilities
      ) {
        capabilities = { ...capabilities, supportsOmniReferenceExtend: true };
      }
    } else {
      supportedModes.push('text-to-video', 'image-to-video');
      if (flags.supportsFirstLastFrame) supportedModes.push('first-last-frame-to-video');
      if (flags.supportsReferenceImages) supportedModes.push('reference-to-video');
    }
  }
  if (modality === 'audio') {
    if (kind === 'audio_music') supportedModes.push('text-to-music');
    else if (kind === 'audio_sound_effects') supportedModes.push('text-to-sound-effects');
    else if (kind === 'audio_asr') supportedModes.push('speech-to-text');
    else supportedModes.push('text-to-speech');
  }

  const price = row.price && typeof row.price === 'object' ? row.price as Record<string, unknown> : {};
  const pricePoints = Number(price.points) || 0;
  const priceUnitRaw = String(price.unit || '').toLowerCase();
  const priceUnit: ModelDescriptor['priceUnit'] =
    modality === 'image' ? 'image' : modality === 'video' ? 'second' : modality === 'text' ? 'request' : 'request';

  // Points pricing for media models (1 CNY = 100 points). Text chat models are
  // billed dynamically from returned tokens and intentionally carry no price label.
  let pointsPricing: ModelPointsPricing | undefined;
  if (modality !== 'text' && pricePoints > 0) {
    const resolutionPointsRaw = price.resolutionPoints && typeof price.resolutionPoints === 'object'
      ? price.resolutionPoints as Record<string, unknown> : {};
    const perResolution: Record<string, number> = {};
    for (const [key, value] of Object.entries(resolutionPointsRaw)) {
      const n = Number(value);
      if (key && Number.isFinite(n) && n > 0) perResolution[key.toLowerCase()] = n;
    }
    const tierRaw = Array.isArray(price.tierPoints) ? price.tierPoints as Array<Record<string, unknown>> : [];
    const tierPoints = tierRaw
      .map((tier) => ({ duration: Number(tier.duration) || 0, mode: String(tier.mode || 'std'), points: Number(tier.points) || 0 }))
      .filter((tier) => tier.duration > 0 && tier.points > 0);
    const unit: ModelPointsPricing['unit'] =
      priceUnitRaw === 'second' ? 'second' : priceUnitRaw === 'image' ? 'image' : 'request';
    const label = typeof price.label === 'string' && price.label.trim()
      ? price.label.trim()
      : `${pricePoints.toFixed(4)} 点`;
    pointsPricing = {
      currency: 'points',
      unit,
      points: pricePoints,
      label,
      ...(typeof price.pricingType === 'string' && price.pricingType.trim() ? { pricingType: price.pricingType.trim() } : {}),
      ...(Number(price.defaultDuration) > 0 ? { defaultDuration: Number(price.defaultDuration) } : {}),
      ...(typeof price.defaultResolution === 'string' && price.defaultResolution.trim() ? { defaultResolution: price.defaultResolution.trim().toLowerCase() } : {}),
      ...(Number(price.ossPoints) > 0 ? { ossPoints: Number(price.ossPoints) } : {}),
      ...(Number(price.fixedPointsPerSecond) > 0 ? { fixedPointsPerSecond: Number(price.fixedPointsPerSecond) } : {}),
      ...(unit === 'second' && Object.keys(perResolution).length > 0 ? { perSecondByResolution: perResolution } : {}),
      ...(unit === 'image' && Object.keys(perResolution).length > 0 ? { perImageByResolution: perResolution } : {}),
      ...(tierPoints.length > 0 ? { tierPoints } : {}),
    };
  }

  const paramSpecs = buildParamSpecs(modelId, modality, kind, capabilities, defaultParams);
  return {
    id: `opendesign:${modelId}`,
    name,
    displayName: name,
    providerId: 'opendesign-account',
    providerKind: 'opendesign-account',
    modality,
    categories,
    ...(typeof row.description === 'string' && row.description.trim() ? { description: row.description.trim().slice(0, 500) } : {}),
    costTier: 'standard',
    ...(pointsPricing
      ? { priceLabel: pointsPricing.label, pointsPricing }
      : modality === 'text'
        ? { priceLabel: undefined }
        : { priceLabel: pricePoints > 0 ? `${pricePoints} 点` : '点数' }),
    priceUsd: undefined,
    priceUnit: priceUnitRaw === 'image' ? 'image' : priceUnitRaw === 'second' ? 'second' : priceUnitRaw === 'request' ? 'request' : priceUnit,
    supportedModes,
    ...(capabilities ? { capabilities } : {}),
    ...(defaultParams ? { defaultParams } : {}),
    ...(paramSpecs.length ? { paramSpecs } : {}),
    supportsReferenceImages: flags.supportsReferenceImages,
    supportsFirstLastFrame: flags.supportsFirstLastFrame,
    ...(flags.supportsAudioOutput ? { supportsAudioOutput: true } : {}),
    ...(available ? {} : { available: false }),
  };
}

export async function listOpenTvModelsDetailed(
  forceRefresh: boolean,
  modality?: ModelModality,
  options?: { workspaceId?: string }
): Promise<{ models: ModelDescriptor[]; warnings: ModelCatalogWarning[] }> {
  const warnings: ModelCatalogWarning[] = [];
  const session = await resolveOpenTvSession();
  if (!session) return { models: [], warnings };
  const res = await openTvFetchJson(`${openTvGatewayBase()}/models`, session.token, {
    timeoutMs: 12_000,
  });
  if (!res.ok) {
    if (res.status === 401) {
      warnings.push({ providerId: 'opendesign-account', code: 'media_catalog_failed', recheckAccount: true, message: '站点登录已过期，请重新登录。' });
    } else {
      warnings.push({ providerId: 'opendesign-account', code: 'media_catalog_failed', message: `加载模型目录失败（HTTP ${res.status}）。` });
    }
    return { models: [], warnings };
  }
  const rows = Array.isArray(res.data?.models) ? res.data.models : [];
  const seen = new Set<string>();
  const models: ModelDescriptor[] = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const normalized = normalizeOpenTvModelRow(row as Record<string, unknown>);
    if (!normalized || seen.has(normalized.id)) continue;
    if (modality && normalized.modality !== modality) continue;
    seen.add(normalized.id);
    models.push(normalized);
  }
  // The site gateway's catalog only advertises generation models. The official
  // "大模型画质增强" video enhancer (eh-llm, the 高清超分 tool) is exposed as a
  // first-class OpenTV video upscaler model so the canvas 高清放大 mode works
  // with the signed-in account without requiring an AtlasCloud key.
  if (!modality || modality === 'video') {
    const upscalerId = officialVideoUpscalerFallback().id;
    if (!seen.has(upscalerId)) {
      const fallback = officialVideoUpscalerFallback();
      models.push({
        ...fallback,
        providerId: 'opendesign-account',
      });
    }
  }
  void options;
  return { models, warnings };
}

export async function listOpenTvModels(forceRefresh = false, modality?: ModelModality): Promise<ModelDescriptor[]> {
  const { models } = await listOpenTvModelsDetailed(forceRefresh, modality);
  return models;
}

// ---------- Media generation ----------

export interface OpenTvTaskResult {
  urls: string[];
  taskId: string;
  actualCostUsd?: number;
  /** Actual deducted points reported by the sub-site gateway. */
  points?: number;
  resolution?: string;
  duration?: number;
  /** Kling 4.5 480p draft render credential for 1080p upscale. */
  draftId?: string;
}

/**
 * Actual points charged by the sub-site gateway. The display-only `actualCostUsd`
 * stays on the legacy USD scale for compatibility with existing project ledgers,
 * while official-account UI displays points (1 CNY = 100 points).
 */
function taskPointsToUsd(points: number | undefined): number | undefined {
  if (typeof points !== 'number' || !Number.isFinite(points) || points <= 0) return undefined;
  // 1 CNY = 100 points; OpenTV cost fields are USD for display purposes only.
  // Use a fixed 7.2 CNY/USD display conversion so local estimates stay stable.
  return Number(((points / 100) / 7.2).toFixed(6));
}

async function pollOpenTvTask(taskId: string, session: OpenTvSession, timeoutMs: number, signal?: AbortSignal, onProgress?: (progress: number, message?: string) => void): Promise<any> {
  const startedAt = Date.now();
  let pollCount = 0;
  for (;;) {
    signal?.throwIfAborted();
    if (Date.now() - startedAt > timeoutMs) throw new VideoPendingError(taskId, false);
    await delay(Math.min(5000, 800 + pollCount * 400), undefined, { signal });
    pollCount += 1;
    const res = await openTvFetchJson(`${openTvGatewayBase()}/tasks/${encodeURIComponent(taskId)}`, session.token, { timeoutMs: 30_000, signal });
    if (!res.ok) {
      if (res.status === 401 || res.status === 402 || res.status === 403) {
        throw makeMediaError('image', res.status, JSON.stringify(res.data || {}), undefined, undefined, 'poll');
      }
      if (res.status === 429 || res.status >= 500 || res.networkError) continue;
      throw new Error(`主系统任务查询失败（HTTP ${res.status}）`);
    }
    const task = res.data || {};
    const status = String(task.status || '').toLowerCase();
    if (status === 'succeeded') return task;
    if (['failed', 'expired', 'cancelled', 'canceled'].includes(status)) {
      const code = String(task.error || '').toLowerCase();
      if (code.includes('insufficient') || code.includes('余额不足')) {
        throw makeMediaError('image', 402, JSON.stringify({ error: { code: 'insufficient_balance', message: task.error } }));
      }
      throw new Error(`主系统任务失败：${task.error || status}`);
    }
    const elapsed = Date.now() - startedAt;
    const pct = Math.min(88, 15 + Math.round(73 * (1 - Math.exp(-elapsed / 60_000))));
    onProgress?.(pct, status === 'queued' ? `云端排队中（已等待 ${Math.max(1, Math.round(elapsed / 1000))} 秒）` : `云端生成中（已等待 ${Math.max(1, Math.round(elapsed / 1000))} 秒）`);
  }
}

async function submitAndPollTask(
  modality: 'image' | 'video' | 'audio',
  body: Record<string, unknown>,
  session: OpenTvSession,
  timeoutMs: number,
  signal?: AbortSignal,
  onProgress?: (progress: number, message?: string) => void
): Promise<OpenTvTaskResult> {
  const res = await openTvFetchJson(`${openTvGatewayBase()}/media/${modality}`, session.token, {
    method: 'POST',
    body,
    timeoutMs: 60_000,
    signal,
  });
  if (!res.ok) {
    if (res.networkError) throw new Error('无法连接主系统生成服务，请检查网络后重试');
    const errText = JSON.stringify(res.data || {});
    if (res.status === 401 || res.status === 402 || res.status === 403 || res.status === 429) {
      throw makeMediaError(modality, res.status, errText);
    }
    throw makeMediaError(modality, res.status, errText);
  }
  const taskId = String(res.data?.taskId || '');
  if (!taskId) throw new Error('主系统没有返回任务 ID');
  currentGeneration()?.accepted(taskId);
  const task = await pollOpenTvTask(taskId, session, timeoutMs, signal, onProgress);
  const urls: string[] = [];
  if (typeof task.contentUrl === 'string' && task.contentUrl) urls.push(task.contentUrl);
  if (Array.isArray(task.assets)) {
    for (const asset of task.assets) {
      if (asset && typeof asset.url === 'string' && !urls.includes(asset.url)) urls.push(asset.url);
    }
  }
  if (!urls.length) throw new Error('主系统任务完成但没有返回媒体地址');
  const actualPoints = Number(task.points);
  const actualCostUsd = taskPointsToUsd(Number(task.points));
  currentGeneration()?.recordCharge(actualCostUsd);
  const draftIdRaw =
    task.draft_id ?? task.draftId ?? task.result?.draft_id ?? task.result?.draftId ??
    task.result?.metadata?.draft_id ?? task.result?.metadata?.draftId ?? task.metadata?.draft_id ?? task.metadata?.draftId;
  const draftId = typeof draftIdRaw === 'string' && draftIdRaw.trim() ? draftIdRaw.trim() : undefined;
  return {
    urls,
    taskId,
    ...(Number.isFinite(actualPoints) && actualPoints > 0 ? { points: actualPoints } : {}),
    ...(actualCostUsd !== undefined ? { actualCostUsd } : {}),
    ...(typeof task.result?.resolution === 'string' ? { resolution: task.result.resolution } : {}),
    ...(typeof task.result?.duration === 'number' ? { duration: task.result.duration } : {}),
    ...(draftId ? { draftId } : {}),
  };
}

// Generated media is stored on large image/video CDNs. Reuse the shared downloader
// (idle-timeout + retry) so a slow transfer is never aborted after a fixed 120s cap.
async function downloadOpenTvMedia(url: string, signal: AbortSignal | undefined, label: string): Promise<Buffer> {
  try {
    const downloaded = await downloadMediaOutput(url, { signal });
    return downloaded.buffer;
  } catch (error) {
    if (signal?.aborted) throw signal.reason ?? error;
    const message = error instanceof Error ? error.message : String(error);
    const status = /\((\d{3})\)/.exec(message)?.[1];
    if (status) throw new Error(`${label}（HTTP ${status}）`);
    throw new Error(`${label}：${message}`);
  }
}

export async function generateOpenTvImage(opts: {
  beforeDispatch?: () => Promise<void>;
  onProgress?: (progress: number, message?: string) => void;
  model: string;
  prompt: string;
  aspectRatio?: string;
  resolution?: string;
  background?: 'auto' | 'opaque' | 'transparent';
  referenceImages?: Array<string | Buffer>;
  idempotencyKey?: string;
  workspaceId?: string;
  workspaceByUser?: Record<string, string>;
  signal?: AbortSignal;
}): Promise<{ urls: string[]; taskId: string; actualCostUsd?: number; resolution?: string }> {
  const session = await resolveOpenTvSession();
  if (!session) throw new MissingProviderCredentialsError('尚未登录站点账号，请先登录');
  await opts.beforeDispatch?.();
  await checkOpenTvCharge(opts.workspaceId);
  currentGeneration()?.move('submit');
  opts.onProgress?.(12, '已提交主系统，正在生成图片…');
  const modelId = stripOpenTvPrefix(opts.model);
  const referenceImages = (await Promise.all((opts.referenceImages ?? []).map(toOpenTvImageReference)))
    .filter(Boolean);
  const result = await submitAndPollTask('image', {
    model: modelId,
    prompt: opts.prompt,
    aspectRatio: opts.aspectRatio,
    resolution: opts.resolution,
    imageSize: opts.resolution,
    ...(opts.background ? { background: opts.background } : {}),
    ...(referenceImages.length ? { referenceImages } : {}),
  }, session, 300_000, opts.signal, opts.onProgress);
  opts.onProgress?.(92, '图片已生成，正在下载…');
  return result;
}

export async function generateOpenTvVideo(opts: OpenDesignVideoOptionsCompat): Promise<{ buffers: Buffer[]; taskId: string; actualCostUsd?: number; resolution?: string; duration?: number; draftId?: string }> {
  const session = await resolveOpenTvSession();
  if (!session) throw new MissingProviderCredentialsError('尚未登录站点账号，请先登录');
  const modelId = stripOpenTvPrefix(opts.model);
  const officialUpscale = isOfficialVideoUpscalerId(modelId);
  if (officialUpscale) {
    if (!opts.video) throw new Error('视频高清放大需要提供源视频（视频节点或上传源视频）。');
    const target = String(opts.resolution ?? '720p').trim().toLowerCase();
    if (!['720p', '1080p', '2k', '4k'].includes(target)) {
      throw new Error(`大模型画质增强仅支持目标分辨率 720p / 1080p / 2K / 4K，当前为「${opts.resolution || ''}」`);
    }
    await opts.beforeDispatch?.({ workspaceId: opts.workspaceId }, { resolution: target, durationSec: opts.duration });
    await checkOpenTvCharge(opts.workspaceId);
    currentGeneration()?.move('submit');
    opts.onProgress?.(12, '已提交主系统，大模型画质增强处理中…');
    const video = await toOpenTvVideoReference(opts.video);
    if (!video) throw new Error('无法读取源视频文件，请重新上传或连接视频节点。');
    const result = await submitAndPollTask('video', {
      model: 'eh-llm',
      prompt: String(opts.prompt ?? '').trim() || '视频高清放大',
      video,
      resolution: target,
      duration: 0,
    }, session, IICLAW_MEDIA_TASK_TIMEOUT_MS, opts.signal, opts.onProgress);
    opts.onProgress?.(92, '画质增强完成，正在下载成片…');
    const buffers: Buffer[] = [];
    for (const url of result.urls) {
      buffers.push(await downloadOpenTvMedia(url, opts.signal, '主系统增强视频下载失败'));
    }
    return { buffers, taskId: result.taskId, resolution: target };
  }
  if (opts.mode === 'video-extend' && !opts.video) throw new Error('视频续写需要提供源视频。');
  if ((opts.mode === 'video-to-video' || opts.mode === 'video-extend') && !opts.video) {
    throw new Error('视频编辑/视频延长需要提供源视频（视频节点或上传源视频）。');
  }
  const seedanceRequest = resolveDocumentedSeedanceRequest({
    modelId,
    mode: opts.mode,
    aspectRatio: opts.aspectRatio,
    duration: opts.duration,
    frames: opts.frames,
    hasSourceVideo: Boolean(opts.video),
  });
  await opts.beforeDispatch?.({ workspaceId: opts.workspaceId }, {
    resolution: opts.resolution,
    durationSec: seedanceRequest?.duration ?? opts.duration,
  });
  await checkOpenTvCharge(opts.workspaceId);
  currentGeneration()?.move('submit');
  opts.onProgress?.(12, '已提交主系统，正在排队生成视频…');
  const firstFrame = opts.image ? await toOpenTvImageReference(opts.image) : '';
  const lastFrame = opts.lastImage ? await toOpenTvImageReference(opts.lastImage) : '';
  const referenceImages = (await Promise.all((opts.referenceImages ?? []).map(toOpenTvImageReference)))
    .filter(Boolean);
  // Source-video modes: Seedance edit/extend uses the source clip as the single
  // reference video; other models (e.g. HappyWan V2V) still receive it as the
  // source video field.
  const sourceVideo = opts.video ? await toOpenTvVideoReference(opts.video) : '';
  if (sourceVideo && (opts.mode === 'video-to-video' || opts.mode === 'video-extend') && !seedanceRequest) {
    throw new Error('当前视频模型不支持视频编辑/延长。请切换为 Seedance 2.x（rd-2.0/2.5/2.6）模型。');
  }
  const kling45 = isKling45VideoModelId(modelId);
  const klingDraftId = kling45 ? String(opts.draftId ?? '').trim() : '';
  const klingPromptMode = kling45
    ? String(opts.promptMode ?? '').trim().toLowerCase()
    : '';
  const klingFrameMode = kling45 && (Boolean(firstFrame) || Boolean(lastFrame) ||
    ['image-to-video', 'first-last-frame', 'first_last_frame', 'first-last-frame-to-video', 'i2v', 'flf'].includes(
      String(opts.mode ?? '').trim().toLowerCase(),
    ));
  const klingRatioRaw = String(opts.aspectRatio ?? '').trim();
  const klingRatio = ['16:9', '9:16', '1:1'].includes(klingRatioRaw) ? klingRatioRaw : '16:9';
  const klingDuration = Math.min(30, Math.max(3, Math.round(Number(opts.duration) || 5)));
  const klingResolution = String(opts.resolution ?? '480p').trim().toLowerCase() === '1080p' ? '1080p' : '480p';
  const body = kling45
    ? klingDraftId
      ? { model: modelId, draft_id: klingDraftId }
      : {
          model: modelId,
          prompt: String(opts.prompt ?? '').trim(),
          duration: klingDuration,
          resolution: klingResolution,
          ...(klingFrameMode ? {} : { ratio: klingRatio }),
          ...(klingPromptMode === 'director' || klingPromptMode === 'standard' ? { promptMode: klingPromptMode } : {}),
          generateAudio: opts.generateAudio !== false,
          ...(firstFrame ? { firstFrame } : {}),
          ...(lastFrame ? { lastFrame } : {}),
        }
    : seedanceRequest
    ? {
        model: modelId,
        prompt: opts.prompt,
        mode: seedanceRequest.mode,
        aspectRatio: seedanceRequest.ratio,
        ratio: seedanceRequest.ratio,
        ...(seedanceRequest.omniReferenceTaskType
          ? { omniReferenceTaskType: seedanceRequest.omniReferenceTaskType }
          : {}),
        ...(seedanceRequest.frames !== undefined
          ? { frames: seedanceRequest.frames }
          : { duration: seedanceRequest.duration }),
        resolution: opts.resolution ?? '480p',
        ...(opts.generateAudio !== undefined ? { generateAudio: opts.generateAudio } : {}),
        ...(firstFrame ? { firstFrame } : {}),
        ...(lastFrame ? { lastFrame } : {}),
        ...(sourceVideo && seedanceRequest.omniReferenceTaskType ? { video: sourceVideo } : {}),
        ...(!seedanceRequest.omniReferenceTaskType && referenceImages.length ? { referenceImages } : {}),
      }
    : {
        model: modelId,
        prompt: opts.prompt,
        aspectRatio: opts.aspectRatio,
        ratio: opts.aspectRatio,
        duration: opts.duration,
        resolution: opts.resolution ?? '480p',
        generateAudio: opts.generateAudio,
        ...(firstFrame ? { firstFrame } : {}),
        ...(lastFrame ? { lastFrame } : {}),
        ...(referenceImages.length ? { referenceImages } : {}),
        ...(sourceVideo && (opts.mode === 'video-to-video' || opts.mode === 'video-extend') ? { video: sourceVideo } : {}),
      };
  const timeoutMs = kling45
    ? 1_800_000
    : opts.mode === 'video-to-video' || opts.mode === 'video-extend' || modelId.includes('rd-2.6')
    ? 1_800_000
    : IICLAW_MEDIA_TASK_TIMEOUT_MS;
  const result = await submitAndPollTask('video', body, session, timeoutMs, opts.signal, opts.onProgress);
  opts.onProgress?.(92, '视频已生成，正在下载成片…');
  const buffers: Buffer[] = [];
  for (const url of result.urls) {
    buffers.push(await downloadOpenTvMedia(url, opts.signal, '主系统视频下载失败'));
  }
  return {
    buffers,
    taskId: result.taskId,
    ...(result.actualCostUsd !== undefined ? { actualCostUsd: result.actualCostUsd } : {}),
    ...(result.resolution ? { resolution: result.resolution } : {}),
    ...(result.duration ? { duration: result.duration } : {}),
    ...(result.draftId ? { draftId: result.draftId } : {}),
  };
}

export async function recoverOpenTvVideo(
  order: VideoOrder,
  _scope: unknown,
  update: (status: 'succeeded' | 'failed' | 'pending', cost?: number) => Promise<void>
): Promise<Buffer | undefined> {
  const session = await resolveOpenTvSession();
  if (!session) throw new VideoRecoveryAccessError(401);
  if (order.workspaceId && order.workspaceId !== 'personal') throw new VideoRecoveryAccessError(403);
  if (order.accountHash && order.accountHash !== session.userId && order.accountHash !== session.token) {
    // Best-effort: accept when account hash cannot be compared (legacy orders).
  }
  const res = await openTvFetchJson(`${openTvGatewayBase()}/tasks/${encodeURIComponent(order.taskId)}`, session.token, { timeoutMs: 30_000 });
  if (!res.ok) throw new Error(`主系统任务查询失败（HTTP ${res.status}）`);
  const task = res.data || {};
  const status = String(task.status || '').toLowerCase();
  if (['failed', 'expired', 'cancelled', 'canceled'].includes(status)) {
    await update('failed');
    return undefined;
  }
  if (status !== 'succeeded') {
    await update('pending');
    return undefined;
  }
  await update('succeeded', taskPointsToUsd(Number(task.points)));
  const url = typeof task.contentUrl === 'string' && task.contentUrl
    ? task.contentUrl
    : Array.isArray(task.assets) && typeof task.assets[0]?.url === 'string'
      ? task.assets[0].url
      : '';
  if (!url) return undefined;
  return await downloadOpenTvMedia(url, undefined, '主系统视频下载失败');
}

export async function generateOpenTvAudio(opts: {
  beforeDispatch?: () => Promise<void>;
  model: string;
  prompt: string;
  voice?: string;
  duration?: number;
  categories?: string[];
  idempotencyKey?: string;
  workspaceId?: string;
  workspaceByUser?: Record<string, string>;
  signal?: AbortSignal;
}): Promise<{ urls: string[]; taskId: string; voiceId?: string; actualCostUsd?: number }> {
  const session = await resolveOpenTvSession();
  if (!session) throw new MissingProviderCredentialsError('尚未登录站点账号，请先登录');
  const modelId = stripOpenTvPrefix(opts.model);
  const cats = (opts.categories ?? []).join(' ').toLowerCase();
  const isSfx = cats.includes('sfx') || modelId.includes('sound-effects');
  const isMusic = cats.includes('music') || modelId.includes('music');
  if (!isSfx && !isMusic && !opts.prompt?.trim()) {
    throw new Error('请先填写配音台词后再生成语音。');
  }
  await opts.beforeDispatch?.();
  await checkOpenTvCharge(opts.workspaceId);
  currentGeneration()?.move('submit');
  const kind = isSfx ? 'sfx' : isMusic ? 'music' : 'speech';
  const result = await submitAndPollTask('audio', {
    model: modelId,
    prompt: opts.prompt,
    text: opts.prompt,
    kind,
    voice: opts.voice,
    duration: opts.duration,
  }, session, IICLAW_AUDIO_TASK_TIMEOUT_MS, opts.signal);
  return {
    urls: result.urls,
    taskId: result.taskId,
    ...(opts.voice ? { voiceId: opts.voice } : {}),
    ...(result.actualCostUsd !== undefined ? { actualCostUsd: result.actualCostUsd } : {}),
  };
}

// ---------- Speech voice validation ----------

export async function validateOpenTvSpeechVoice(
  model: ModelDescriptor,
  requested: string | undefined,
  _options: unknown,
  _signal?: AbortSignal
): Promise<void> {
  const session = await resolveOpenTvSession();
  if (!session) throw new MissingProviderCredentialsError('尚未登录站点账号，请先登录');
  const { models } = await listOpenTvModelsDetailed(true, 'audio');
  const current = models.find((m) => m.id === model.id) ?? model;
  const voice = resolveSpeechVoice(current, requested);
  if (!voice) {
    throw new Error(`${model.displayName || model.id}: no supported voice selected. 请为本镜选择可用音色。`);
  }
}

// ---------- Text ----------

export interface OpenTvChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | Array<{ type: 'text' | 'image_url'; text?: string; image_url?: { url: string } }> | null;
  tool_calls?: any[];
  tool_call_id?: string;
  name?: string;
}

export async function generateOpenTvText(opts: {
  model: string;
  messages: Array<any>;
  temperature?: number;
  maxTokens?: number;
  stream?: boolean;
  responseFormat?: unknown;
  tools?: any[];
  headers?: Record<string, string>;
  signal?: AbortSignal;
  onDelta?: (delta: string) => void;
  onReasoningDelta?: (delta: string) => void;
  authorizeText?: (route: { providerId: string; baseUrl: string; apiKey: string; workspaceId?: string }) => Promise<void>;
  workspaceId?: string;
  workspaceByUser?: Record<string, string>;
  conversationKey?: string;
}): Promise<{ content: string; reasoning?: string; toolCalls: any[]; finishReason?: string; usage?: any }> {
  const session = await resolveOpenTvSession();
  if (!session) throw new LinkError(401);
  const baseUrl = openTvAgentBase();
  await opts.authorizeText?.({ providerId: 'iiclaw-official', baseUrl, apiKey: session.token, workspaceId: 'personal' });
  await checkOpenTvCharge(opts.workspaceId);
  const { generateCompatibleText } = await import('./compatible.ts');
  try {
    // The site gateway rejects response_format=json_object unless the prompt
    // mentions "json"; our prompts ask for JSON in Chinese, so add a short hint.
    let responseFormat = opts.responseFormat as { type?: string } | undefined;
    let messages = opts.messages;
    if (responseFormat?.type === 'json_object') {
      const mentionsJson = JSON.stringify(messages).toLowerCase().includes('json');
      if (!mentionsJson) {
        const hint = '\nReturn a single valid JSON object only.';
        const copy = [...messages];
        for (let i = copy.length - 1; i >= 0; i--) {
          const message = copy[i];
          if (message && typeof message.content === 'string') {
            copy[i] = { ...message, content: message.content + hint };
            break;
          }
        }
        messages = copy;
      }
      responseFormat = { type: 'json_object' };
    }
    const res = await generateCompatibleText({
      ...opts,
      messages,
      ...(responseFormat ? { responseFormat } : {}),
      baseUrl,
      apiKey: session.token,
      headers: {
        ...buildOpenTvWorkspaceHeaders('personal'),
        ...(opts.headers ?? {}),
      },
      model: stripOpenTvPrefix(opts.model),
      redirect: 'error',
      httpError: (status: number | undefined, body: unknown) => new LinkError(status, body),
    } as any);
    const { reasoning: _ignoredReasoning, ...safeRes } = res as any;
    return safeRes;
  } catch (error) {
    if (opts.signal?.aborted || error instanceof LinkError) throw error;
    throw new LinkError();
  }
}

// ---------- Media quote ----------

export async function fetchOpenTvMediaQuote(auth: { token: string }, spec: { model: string; modality?: string } & Record<string, unknown>): Promise<number | undefined> {
  const res = await openTvFetchJson(`${openTvGatewayBase()}/media/quote`, auth.token, {
    method: 'POST',
    body: { ...spec, modality: spec.modality ?? (spec.duration !== undefined ? 'video' : 'image') },
    timeoutMs: 5_000,
  });
  if (!res.ok || !res.data) return undefined;
  const points = Number(res.data.points) || 0;
  if (points <= 0) return undefined;
  return Number(((points / 100) / 7.2).toFixed(6));
}

// ---------- Agent link profile ----------

export async function getOpenTvAgentLinkProfile(): Promise<{ runtimeKey?: string; linkBaseUrl: string; workspaceId?: string } | null> {
  const session = await resolveOpenTvSession();
  if (!session) return null;
  return {
    runtimeKey: session.token,
    linkBaseUrl: openTvAgentBase(),
    workspaceId: 'personal',
  };
}

export async function getOpenTvAgentSessionIdentity(): Promise<{ owner: string; login: string } | undefined> {
  const session = await resolveOpenTvSession();
  if (!session) return undefined;
  const { createHash } = await import('node:crypto');
  return {
    owner: createHash('sha256').update(JSON.stringify([session.userId, 'personal'])).digest('hex'),
    login: createHash('sha256').update(JSON.stringify([session.userId, session.token, openTvAgentBase()])).digest('hex'),
  };
}


// Must match the shape returned by getOpenTvAccountStatus(): checkChargeAccount
// compares the full chargeScope(), including activeWorkspace.workspaceId and
// the live accountScope managed by iiclaw-account.
export function openTvChargeStatus(session: OpenTvSession, scope = currentAccountScope(session)): AccountStatus {
  const workspace = personalWorkspace();
  return {
    mode: 'byok',
    signedIn: true,
    userId: session.userId,
    workspaceId: 'personal',
    workspaceName: '个人空间',
    workspaceType: 'personal',
    workspaceRole: 'owner',
    activeWorkspace: workspace,
    workspaces: [workspace],
    accountScope: scope,
    connectorInstalled: true,
    checkedAt: new Date().toISOString(),
  };
}

async function getCachedStatusForCharge(): Promise<AccountStatus | undefined> {
  const session = await resolveOpenTvSession();
  if (!session) return undefined;
  return openTvChargeStatus(session);
}

/** Verify the approved charge snapshot against the signed-in site account. */
export async function checkOpenTvCharge(workspaceId?: string): Promise<void> {
  const status = await getCachedStatusForCharge();
  checkChargeAccount(status, workspaceId ?? status?.workspaceId);
}

export { randomUUID };
