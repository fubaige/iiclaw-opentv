import type { ModelDescriptor } from './types.ts';

/**
 * Official site "大模型画质增强" video enhancer (`eh-llm`, the same endpoint
 * behind the site's 其他工具 → 高清超分 → 大模型画质增强 tool).
 *
 * OpenTV routes the video node's 高清放大 / upscale mode to this model instead
 * of AtlasCloud Video Upscaler when the signed-in official account is active.
 * It accepts a source video and a target output resolution.
 */
export const OFFICIAL_VIDEO_UPSCALER_ID = 'opendesign:eh-llm';
export const OFFICIAL_VIDEO_UPSCALER_SLUG = 'eh-llm';
export const OFFICIAL_VIDEO_UPSCALER_RESOLUTIONS = ['720p', '1080p', '2k', '4k'] as const;
export const OFFICIAL_VIDEO_UPSCALER_DEFAULT_RESOLUTION = '1080p';

export function isOfficialVideoUpscalerId(id?: string | null): boolean {
  const key = (id ?? '').trim().toLowerCase();
  return key === OFFICIAL_VIDEO_UPSCALER_ID || key === OFFICIAL_VIDEO_UPSCALER_SLUG || key === `opendesign:${OFFICIAL_VIDEO_UPSCALER_SLUG}`;
}

export function isOfficialVideoUpscalerModel(
  model?: Pick<ModelDescriptor, 'id' | 'modality'> | null,
): boolean {
  return Boolean(model && model.modality === 'video' && isOfficialVideoUpscalerId(model.id));
}

export function officialVideoUpscalerFallback(): ModelDescriptor {
  return {
    id: OFFICIAL_VIDEO_UPSCALER_ID,
    name: '大模型画质增强',
    displayName: '大模型画质增强',
    providerId: 'iiclaw-official',
    providerKind: 'opendesign-account',
    modality: 'video',
    categories: ['VIDEO-UPSCALE'],
    description: 'Official site LLM video enhancement (eh-llm) targeting 720p/1080p/2K/4K.',
    costTier: 'standard',
    supportedModes: ['upscale'],
    capabilities: {
      resolutions: [...OFFICIAL_VIDEO_UPSCALER_RESOLUTIONS],
      defaultResolution: OFFICIAL_VIDEO_UPSCALER_DEFAULT_RESOLUTION,
    },
  };
}
