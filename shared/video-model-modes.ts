/**
 * Documented generation-mode matrix for official-account video models.
 *
 * Source of truth: https://api.iiclaw.cn/docs/index.html sections
 * #Randian (Seedance 2.0 / 2.5 / 2.5 Flash), #seedance-2.6,
 * #magi-2, #pixverse-v7, #kling-45-preview, #router-api-vod and the
 * router / oio / wan / minimax-h3-dmc video sections.
 *
 * The partner gateway's `/api/opentv/models` payload historically omitted
 * `supportedModes` (or reported only text-to-video / image-to-video), which made
 * the canvas believe Seedance 2.0/2.5/2.5 Flash/2.6/2.6 Flash lacked
 * omni-reference (reference-to-video) support. Keep the matrix here so the
 * catalog normalizer, canvas mode picker and dispatch validation agree.
 *
 * Per the platform's omni-reference availability, every listed official video
 * model accepts reference-to-video (reference images/videos/audios as allowed by
 * its reference caps). First-last-frame is only advertised where the model has
 * independent start/end frame roles; MAGI-2, PixVerse V7, the router/oio
 * models and minimax-h3-news do not.
 */

export type DocumentedVideoMode =
  | 'text-to-video'
  | 'image-to-video'
  | 'first-last-frame'
  | 'reference-to-video';

export interface DocumentedVideoModelModes {
  modes: DocumentedVideoMode[];
  /** Whether the model produces native audio / accepts a generate_audio toggle. */
  audioOutput: boolean;
  /** Maximum reference images documented for omni-reference mode, when stated. */
  maxReferenceImages?: number;
  /** Whether reference video clips are accepted in omni-reference mode. */
  referenceVideo: boolean;
  /** Whether reference audio clips are accepted in omni-reference mode. */
  referenceAudio: boolean;
}

/** Seedance 2.x family: text / first frame / first-last frame / omni-reference. */
const SEEDANCE_2X: DocumentedVideoModelModes = {
  modes: ['text-to-video', 'image-to-video', 'first-last-frame', 'reference-to-video'],
  audioOutput: true,
  referenceVideo: true,
  referenceAudio: true,
};

/** Omni-reference models without independent first/last frame roles. */
function omniOnly(opts: { audioOutput: boolean; referenceVideo: boolean; referenceAudio: boolean; maxReferenceImages?: number }): DocumentedVideoModelModes {
  return {
    modes: ['text-to-video', 'image-to-video', 'reference-to-video'],
    ...opts,
  };
}

const DOCUMENTED_VIDEO_MODELS: Array<{ pattern: RegExp; entry: DocumentedVideoModelModes }> = [
  // 字节跳动 Seedance 2.0 mini/fast/full、2.5 / 2.5 Flash、2.6 / 2.6 Flash
  { pattern: /^rd-2\.0-(?:mini|fast|full)$/, entry: SEEDANCE_2X },
  { pattern: /^rd-2\.5(?:-flash)?$/, entry: SEEDANCE_2X },
  { pattern: /^rd-2\.6(?:-flash)?$/, entry: SEEDANCE_2X },
  // 同族官方/预设 ID：Seedance 2.x 与 Ark/Atlas 预设
  { pattern: /^doubao-seedance-2-[056](?:$|-)/, entry: SEEDANCE_2X },
  { pattern: /^seedance-2\.0(?:-(?:mini|fast|full))?$/, entry: SEEDANCE_2X },
  { pattern: /^seedance-2\.5(?:-flash)?$/, entry: SEEDANCE_2X },
  { pattern: /^seedance-2\.6(?:-flash)?$/, entry: SEEDANCE_2X },
  // 特价 router-api Seedance / HappyWan：文生 + 多素材参考；无独立首尾帧角色参数
  {
    pattern: /^seedance-2\.5-router$/,
    entry: omniOnly({ audioOutput: true, referenceVideo: true, referenceAudio: true }),
  },
  {
    pattern: /^seedance-2\.0-full-router$/,
    entry: omniOnly({ audioOutput: true, referenceVideo: true, referenceAudio: true }),
  },
  {
    pattern: /^happywan-router$/,
    entry: omniOnly({ audioOutput: true, referenceVideo: true, referenceAudio: true }),
  },
  // 特价版 api happywan / -deal / -prime：文生 / 图生（多图）/ 全能参考
  {
    pattern: /^happywan(?:-(?:deal|prime))?$/,
    entry: omniOnly({ audioOutput: true, referenceVideo: true, referenceAudio: true }),
  },
  // minimax-h3-news (#router-api-vod)：文生 / 图生（参考图≤9）/ 图+音频参考；无参考视频与首尾帧
  {
    pattern: /^minimax-h3-(?:news|hailuo-3|hailuo-3-max)$/,
    entry: omniOnly({ audioOutput: true, referenceVideo: false, referenceAudio: true, maxReferenceImages: 9 }),
  },
  // MAGI-2：文生 / 图生（参考图）/ 多模态参考（图+视频+音频）；无独立首尾帧
  {
    pattern: /^magi-2$/,
    entry: omniOnly({ audioOutput: true, referenceVideo: true, referenceAudio: true, maxReferenceImages: 10 }),
  },
  // PixVerse V7：文生 / 首帧图生（单张）/ 全能参考；无首尾帧
  {
    pattern: /^pixverse-video-v7-y$/,
    entry: omniOnly({ audioOutput: true, referenceVideo: true, referenceAudio: true, maxReferenceImages: 10 }),
  },
  // Kling 4.5 Preview：文生 / 首帧 / 首尾帧 / 全能参考（平台已开放全能参考）
  {
    pattern: /^(?:kling-4\.5-preview|kling-45-preview)$/,
    entry: SEEDANCE_2X,
  },
  // crunai-video-1.5：图生视频 · 多参考图（1~7 张）
  {
    pattern: /^crunai-video-1\.5$/,
    entry: omniOnly({ audioOutput: false, referenceVideo: false, referenceAudio: false, maxReferenceImages: 7 }),
  },
  // 万相 3.0：文生 / 图生 / 多素材参考（图+视频+音频）；无首尾帧
  {
    pattern: /^wan-3\.0(?:-prime)?$/,
    entry: omniOnly({ audioOutput: true, referenceVideo: true, referenceAudio: true, maxReferenceImages: 10 }),
  },
  // MiniMax-H3-DMC：文生 / 关键帧首尾 / 参考素材（图+视频+音频）
  {
    pattern: /^minimax-h3-dmc$/,
    entry: {
      modes: ['text-to-video', 'image-to-video', 'first-last-frame', 'reference-to-video'],
      audioOutput: true,
      referenceVideo: true,
      referenceAudio: true,
      maxReferenceImages: 9,
    },
  },
  // MiniMax-H3 V2 参考生视频（RunningHub）
  {
    pattern: /^minimax-h3-v2$/,
    entry: { modes: ['reference-to-video'], audioOutput: true, referenceVideo: false, referenceAudio: true, maxReferenceImages: 9 },
  },
  // Omni Flash / Omni Flash 10 秒：文生 / 多图参考（无首帧/首尾帧）
  {
    pattern: /^omni[-_]flash(?:-10s)?$/,
    entry: { modes: ['text-to-video', 'reference-to-video'], audioOutput: true, referenceVideo: false, referenceAudio: false, maxReferenceImages: 7 },
  },
];

const MODE_SEGMENTS = new Set([
  'text-to-video',
  'image-to-video',
  'first-last-frame',
  'first-last-frame-to-video',
  'reference-to-video',
  'video-to-video',
  'video-extend',
  'lipsync',
  'upscale',
]);

/**
 * Bare official gateway model key (`opendesign:` prefix and mode/vendor
 * segments removed). Examples:
 *   opendesign:rd-2.0-mini            -> rd-2.0-mini
 *   bytedance/seedance-2.5/image-to-video -> seedance-2.5
 *   sand-ai/magi-2/reference-to-video  -> magi-2
 */
export function officialVideoModelKey(modelId: string): string {
  const key = modelId.trim().toLowerCase().replace(/^opendesign:/, '');
  if (!key) return '';
  const parts = key.split('/').filter(Boolean);
  if (parts.length <= 1) return key;
  let modelPart = parts[parts.length - 1];
  if (MODE_SEGMENTS.has(modelPart) && parts.length >= 2) modelPart = parts[parts.length - 2];
  return modelPart;
}

/**
 * Returns the documented generation modes for an official video model, or
 * undefined for models not covered by the published docs.
 */
export function documentedVideoModelModes(modelId?: string | null): DocumentedVideoModelModes | undefined {
  if (!modelId) return undefined;
  const key = officialVideoModelKey(modelId);
  if (!key) return undefined;
  const hit = DOCUMENTED_VIDEO_MODELS.find(({ pattern }) => pattern.test(key));
  if (!hit) return undefined;
  return { ...hit.entry, modes: [...hit.entry.modes] };
}
