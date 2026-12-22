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
  | 'reference-to-video'
  | 'video-to-video'
  | 'video-extend';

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

/**
 * Seedance 2.x family (rd-2.0-* / rd-2.5* / rd-2.6*): text, first frame,
 * first-last frame, omni-reference, plus omni-reference video edit
 * (`omni_reference_task_type: "edit"`) and video extend
 * (`omni_reference_task_type: "extend"`).
 *
 * Doc rules: edit/extend require ratio=adaptive; edit requires duration=-1;
 * extend takes -1 or a concrete duration; text/reference require a concrete
 * ratio. `frames` (25+4n, 29..289) can replace `duration`.
 */
const SEEDANCE_2X: DocumentedVideoModelModes = {
  modes: [
    'text-to-video',
    'image-to-video',
    'first-last-frame',
    'reference-to-video',
    'video-to-video',
    'video-extend',
  ],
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
  // 同族官方/预设 ID：Seedance 2.x 与 Atlas 预设（不含旧 Vela/AMR 的 doubao-seedance-2-5-flash-261115 等）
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
  // Kling 4.5 Preview：文生 / 首帧 / 首尾帧；文档明确「暂不支持全能参考」，
  // reference_image_url / reference_video_url / reference_audio_url 会直接 400。
  // 原生生成音频默认开启（用户要求），画幅仅文生模式可选 16:9 / 9:16 / 1:1。
  {
    pattern: /^(?:kling-4\.5-preview|kling-45-preview)$/,
    entry: {
      modes: ['text-to-video', 'image-to-video', 'first-last-frame'],
      audioOutput: true,
      referenceVideo: false,
      referenceAudio: false,
    },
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

export function isKling45VideoModelId(modelId?: string | null): boolean {
  if (!modelId) return false;
  return /^(?:kling-4\.5-preview|kling-45-preview)$/.test(officialVideoModelKey(modelId));
}

/**
 * Full generation rules for the Seedance 2.x / Randian omni-reference family
 * (rd-2.0-*, rd-2.5*, rd-2.6*, seedance-2.x). Other documented models keep the
 * shape advertised by the gateway catalog.
 *
 * Doc source: https://api.iiclaw.cn/docs/index.html#Randian and #seedance-2.6
 *   - ratio: adaptive is required for first-frame / first-last-frame,
 *     video edit (`edit`) and video extend (`extend`) on every rd model;
 *     text-to-video and omni-reference (reference) require a concrete ratio.
 *     rd-2.0-* does not offer 21:9.
 *   - duration: -1 is automatic; edit tasks must use -1; extend takes -1 or a
 *     concrete value; other modes use the model range (rd-2.5 / 2.5-flash /
 *     2.6 / 2.6-flash: 4~30s, rd-2.0-*: 4~15s). First-frame / first-last-frame
 *     accept -1 only on the 4~30s models.
 *   - frames: may be supplied instead of duration; valid values are 25+4n in
 *     the 29~289 range (29, 33, 37, ... 289).
 *   - edit / extend require exactly one reference video and are dispatched with
 *     `omni_reference_task_type: "edit" | "extend"`.
 */
export interface DocumentedSeedanceVideoRules {
  family: 'rd-2.0' | 'rd-2.5' | 'rd-2.6';
  concreteAspectRatios: string[];
  minDuration: number;
  maxDuration: number;
  /** First-frame / first-last-frame may send duration=-1. */
  frameAutoDuration: boolean;
  editExtend: boolean;
}

const SEEDANCE_20_RATIOS = ['16:9', '9:16', '1:1', '4:3', '3:4'];
const SEEDANCE_25_RATIOS = ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16'];

export function documentedSeedanceVideoRules(modelId?: string | null): DocumentedSeedanceVideoRules | undefined {
  if (!modelId) return undefined;
  const key = officialVideoModelKey(modelId);
  if (!key) return undefined;
  if (/^(?:rd-2\.0-(?:mini|fast|full)|seedance-2\.0(?:-(?:mini|fast|full))?)$/.test(key)) {
    return {
      family: 'rd-2.0',
      concreteAspectRatios: [...SEEDANCE_20_RATIOS],
      minDuration: 4,
      maxDuration: 15,
      frameAutoDuration: false,
      editExtend: true,
    };
  }
  if (/^(?:rd-2\.5(?:-flash)?|rd-2\.6(?:-flash)?|seedance-2\.5(?:-flash)?|seedance-2\.6(?:-flash)?)$/.test(key)) {
    return {
      family: /^rd-2\.6|seedance-2\.6/.test(key) ? 'rd-2.6' : 'rd-2.5',
      concreteAspectRatios: [...SEEDANCE_25_RATIOS],
      minDuration: 4,
      maxDuration: 30,
      frameAutoDuration: true,
      editExtend: true,
    };
  }
  return undefined;
}

/** Catalog aspect ratios for documented video models; adaptive is kept for frame/edit/extend modes. */
export function documentedVideoAspectRatios(modelId?: string | null): string[] | undefined {
  const seedance = documentedSeedanceVideoRules(modelId);
  if (seedance) return ['adaptive', ...seedance.concreteAspectRatios];
  if (isKling45VideoModelId(modelId)) return ['16:9', '9:16', '1:1'];
  return undefined;
}

export function isValidSeedanceFrames(frames: unknown): frames is number {
  return typeof frames === 'number' && Number.isInteger(frames) && frames >= 29 && frames <= 289 && (frames - 25) % 4 === 0;
}

export type DocumentedVideoTaskMode =
  | 'text-to-video'
  | 'image-to-video'
  | 'first-last-frame'
  | 'reference-to-video'
  | 'video-to-video'
  | 'video-extend';

export interface DocumentedSeedanceRequest {
  mode: DocumentedVideoTaskMode;
  amode: 'text' | 'image' | 'first-last-frame' | 'reference' | 'edit' | 'extend';
  ratio: string;
  duration?: number;
  frames?: number;
  omniReferenceTaskType?: 'edit' | 'extend';
}

function normalizeSeedanceRequestMode(mode?: string | null): DocumentedVideoTaskMode | undefined {
  const lower = (mode ?? '').trim().toLowerCase();
  if (!lower) return undefined;
  if (lower === 'text-to-video' || lower === 't2v' || lower === 'text_to_video') return 'text-to-video';
  if (lower === 'image-to-video' || lower === 'i2v' || lower === 'image_to_video' || lower === 'first-frame') return 'image-to-video';
  if (lower === 'first-last-frame' || lower === 'flf' || lower === 'first_last_frame' || lower === 'first-last-frame-to-video') return 'first-last-frame';
  if (lower === 'reference-to-video' || lower === 'ref2v' || lower === 'reference_to_video') return 'reference-to-video';
  if (lower === 'video-to-video' || lower === 'v2v' || lower === 'video_to_video' || lower === 'edit') return 'video-to-video';
  if (lower === 'video-extend' || lower === 'extend' || lower === 'video_extend') return 'video-extend';
  return undefined;
}

/**
 * Resolve the documented payload rules for one Seedance 2.x request. Returns
 * undefined for models outside that family. Throws on invalid frames / missing
 * source video so both the canvas bridge and the site gateway fail before any
 * paid upstream submission.
 */
export function resolveDocumentedSeedanceRequest(input: {
  modelId?: string | null;
  mode?: string | null;
  aspectRatio?: string | null;
  duration?: number | null;
  frames?: number | null;
  hasSourceVideo?: boolean;
}): DocumentedSeedanceRequest | undefined {
  const rules = documentedSeedanceVideoRules(input.modelId);
  if (!rules) return undefined;
  const mode = normalizeSeedanceRequestMode(input.mode);
  if (!mode) return undefined;
  const rawFrames = input.frames;
  let frames: number | undefined;
  if (rawFrames !== undefined && rawFrames !== null) {
    if (!isValidSeedanceFrames(rawFrames)) {
      throw new Error('frames 必须满足 25+4n（范围 29~289，例如 29/33/37…289），且为整数');
    }
    frames = rawFrames;
  }
  const concrete = rules.concreteAspectRatios;
  const rawRatio = (input.aspectRatio ?? '').trim().toLowerCase();
  const isAdaptive = rawRatio === '' || rawRatio === 'adaptive' || rawRatio === 'auto';
  const pickConcrete = () => {
    if (!isAdaptive && concrete.includes(rawRatio)) return rawRatio;
    if (rawRatio === 'adaptive' || rawRatio === 'auto' || rawRatio === '') return '16:9';
    return concrete.includes(rawRatio) ? rawRatio : '16:9';
  };
  const rawDuration = input.duration;
  const concreteDuration = (): number | undefined => {
    if (rawDuration === undefined || rawDuration === null) return undefined;
    const n = Number(rawDuration);
    if (!Number.isFinite(n) || n <= 0) return undefined;
    return Math.min(rules.maxDuration, Math.max(rules.minDuration, Math.round(n)));
  };

  if (mode === 'video-to-video') {
    if (input.hasSourceVideo === false) throw new Error('视频编辑模式需要提供源视频（视频节点或上传源视频）');
    if (frames !== undefined) throw new Error('视频编辑任务固定使用 duration=-1，不能同时传 frames');
    return {
      mode,
      amode: 'edit',
      ratio: 'adaptive',
      duration: -1,
      omniReferenceTaskType: 'edit',
    };
  }
  if (mode === 'video-extend') {
    if (input.hasSourceVideo === false) throw new Error('视频延长模式需要提供源视频（视频节点或上传源视频）');
    if (frames !== undefined) return { mode, amode: 'extend', ratio: 'adaptive', frames, omniReferenceTaskType: 'extend' };
    const duration = rawDuration !== undefined && rawDuration !== null && Number(rawDuration) === -1
      ? -1
      : (concreteDuration() ?? -1);
    return { mode, amode: 'extend', ratio: 'adaptive', duration, omniReferenceTaskType: 'extend' };
  }
  if (mode === 'image-to-video' || mode === 'first-last-frame') {
    if (frames !== undefined) return { mode, amode: 'image', ratio: 'adaptive', frames };
    if (rawDuration !== undefined && rawDuration !== null && Number(rawDuration) === -1) {
      if (rules.frameAutoDuration) return { mode, amode: 'image', ratio: 'adaptive', duration: -1 };
      return { mode, amode: 'image', ratio: 'adaptive', duration: concreteDuration() ?? 5 };
    }
    return { mode, amode: 'image', ratio: 'adaptive', duration: concreteDuration() };
  }
  // Text-to-video and omni-reference require a concrete ratio.
  const ratio = pickConcrete();
  if (frames !== undefined) {
    return { mode, amode: mode === 'text-to-video' ? 'text' : 'reference', ratio, frames };
  }
  if (rawDuration !== undefined && rawDuration !== null && Number(rawDuration) === -1) {
    return { mode, amode: mode === 'text-to-video' ? 'text' : 'reference', ratio, duration: rules.maxDuration };
  }
  return {
    mode,
    amode: mode === 'text-to-video' ? 'text' : 'reference',
    ratio,
    duration: concreteDuration() ?? 5,
  };
}
