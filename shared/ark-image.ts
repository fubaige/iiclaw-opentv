import { isArkProvider } from './compatible-provider.ts';
import { canonicalizeImageMode } from './model-capabilities.ts';
import type { CompatibleModelDeclaration, ModelDescriptor } from './types.ts';

const sizes: Record<string, Record<string, string>> = {
  '1K': { '1:1': '1024x1024', '16:9': '1280x720', '9:16': '720x1280', '4:3': '1152x864', '3:4': '864x1152' },
  '1.5K': { '1:1': '1536x1536', '16:9': '2048x1152', '9:16': '1152x2048', '4:3': '1792x1344', '3:4': '1344x1792' },
  '2K': { '1:1': '2048x2048', '16:9': '2816x1584', '9:16': '1584x2816', '4:3': '2368x1776', '3:4': '1776x2368' },
  '3K': { '1:1': '3072x3072', '16:9': '4096x2304', '9:16': '2304x4096', '4:3': '3456x2592', '3:4': '2592x3456' },
  '4K': { '1:1': '4096x4096', '16:9': '5376x3024', '9:16': '3024x5376', '4:3': '4608x3456', '3:4': '3456x4608' },
};

function seedreamProfile(model: string) {
  const version = /^(?:doubao-)?seedream-(.+?)(?:-\d{6,8})?$/i.exec(model)?.[1].toLowerCase();
  switch (version) {
    case '5-5':
    case '5-0-pro':
    case '5-0-flash':
      return { resolutions: ['1K', '1.5K', '2K'], maxInputImages: 10 };
    case '5-0-lite':
      return { resolutions: ['2K', '3K', '4K'], maxInputImages: 14 };
    case '4-5':
      return { resolutions: ['2K', '4K'], maxInputImages: 14 };
    case '4-0':
      return { resolutions: ['1K', '2K', '4K'], maxInputImages: 14 };
    case '3-0-t2i':
      return { resolutions: ['1K'], maxInputImages: 0 };
  }
}

export function arkImageFeatures(model: string, custom?: ModelDescriptor) {
  const profile = seedreamProfile(model);
  if (!profile) return;
  const maxInputImages = custom?.supportsReferenceImages === false ? 0 :
    Math.min(profile.maxInputImages, custom?.capabilities?.maxInputImages ?? profile.maxInputImages);
  const requested = custom?.supportedModes?.map(canonicalizeImageMode);
  const modes = (['text-to-image', 'image-to-image', 'upscale'] as const).filter(mode =>
    (mode === 'text-to-image' || maxInputImages > 0) && (!requested?.length || requested.includes(mode)));
  return {
    categories: modes.map(mode => mode.toUpperCase()),
    supportedModes: modes,
    supportsReferenceImages: modes.some(mode => mode !== 'text-to-image'),
    capabilities: {
      ...custom?.capabilities, ...profile, maxInputImages, defaultResolution: profile.maxInputImages ? '2K' : '1K', strictImageSize: true,
      imageProfiles: undefined, imageEditProfiles: undefined,
      aspectRatios: ['auto', ...Object.keys(sizes['2K'])],
    },
  };
}

// An image-like name classifies output only. Unknown deployments require
// an explicit editing protocol in the channel's manual model configuration.
export function standardImageFeatures(id: string, declared: CompatibleModelDeclaration = {}, manual = false) {
  const known = /^gpt-image-(?:1|1-mini|1\.5|2)$/i.test(id);
  const protocol = declared.protocol ?? (known ? 'openai-images-edit' : 'images');
  const limit = Math.min(16, declared.maxInputImages ?? 16);
  const edit = (known || manual) && (protocol === 'openai-images-edit' || protocol === 'openai-images-edit-json') &&
    declared.supportsImageEdits !== false && declared.supportsReferenceImages !== false && Number.isInteger(limit) && limit > 0;
  return {
    protocol: edit ? protocol : 'images' as const,
    supportedModes: edit ? ['text-to-image', 'image-to-image'] : ['text-to-image'],
    capabilities: { maxInputImages: edit ? limit : 0 },
  };
}

// Missing input blocks dispatch, but model availability must allow wiring the source later.
export function compatibleImageSpec(
  providerId: string, baseUrl: string, entry: ModelDescriptor | string,
  params: { aspectRatio?: string; resolution?: string; mode?: string }, count?: number,
): { error?: string; inputError?: string; size?: string; edit?: 'multipart' | 'json' } {
  const ark = isArkProvider(providerId, baseUrl);
  const model = typeof entry === 'string' ? entry : entry.id;
  const features = ark ? arkImageFeatures(model, typeof entry === 'string' ? undefined : entry) : undefined;
  const profile = features?.capabilities;
  const mode = canonicalizeImageMode(params.mode) ?? 'text-to-image';
  const required = mode === 'upscale' ? mode : count || mode === 'image-to-image' ? 'image-to-image' : 'text-to-image';
  if (count !== undefined && (!Number.isInteger(count) || count < 0)) return { error: 'Invalid image count.' };
  if (!ark) {
    if (params.mode?.trim() && !canonicalizeImageMode(params.mode)) return { error: 'Unsupported image mode.' };
    const descriptor = typeof entry === 'string' ? undefined : entry;
    if (descriptor && (descriptor.available === false || descriptor.modality !== 'image' ||
        descriptor.providerKind !== 'openai-compatible' || descriptor.providerId !== providerId)) {
      return { error: 'Image model unavailable on this endpoint.' };
    }
    const fallback = standardImageFeatures(model);
    const modes = descriptor?.supportedModes ?? fallback.supportedModes;
    const protocol = descriptor?.compatible?.protocol ?? fallback.protocol;
    const edit = protocol === 'openai-images-edit-json' ? 'json' : protocol === 'openai-images-edit' ? 'multipart' : undefined;
    const max = Math.min(16, descriptor?.capabilities?.maxInputImages ?? 16);
    if (!modes.includes(required) || required === 'upscale' || (required === 'image-to-image' &&
        (!edit || descriptor?.supportsReferenceImages === false || descriptor?.capabilities?.supportsImageEdits === false ||
          !Number.isInteger(max) || max < 1))) {
      return { error: `${model} does not support ${required} on this endpoint.` };
    }
    if (required === 'text-to-image') return {};
    if (count === 0) return { inputError: 'Image editing requires a source image.' };
    if (count !== undefined && count > max) return { error: `${model} supports at most ${max} images.` };
    return { edit };
  }
  if (required !== 'text-to-image' && !features?.supportedModes.includes(required)) {
    return { error: `${model} does not support image editing or upscale on this endpoint. 此渠道不支持参考编辑或高清放大。` };
  }
  if (required === 'text-to-image' && features && !features.supportedModes.includes(required)) {
    return { error: `${model} does not support text-to-image. 当前模型不支持文生图。` };
  }
  if (params.mode?.trim() && !canonicalizeImageMode(params.mode)) {
    return { error: `Ark does not support image mode ${params.mode}.` };
  }
  if (mode === 'upscale' && count !== undefined && count > 1) {
    return { error: 'Ark upscale requires exactly one source image. 高清放大仅支持一张原图。' };
  }
  if (profile && count && count > profile.maxInputImages) {
    return { error: `Ark ${model} supports at most ${profile.maxInputImages} images.` };
  }
  const ratio = params.aspectRatio?.trim() || 'auto';
  if (!profile) {
    if (params.resolution || ratio !== 'auto') return { error: `Ark ${model} does not support a verified output size. 请选择支持指定尺寸的 Seedream 模型。` };
    return {};
  }
  const resolution = params.resolution?.trim().toUpperCase() || profile.defaultResolution;
  const size = ratio === 'auto' ? (profile.defaultResolution === '1K' ? '1024x1024' : resolution) : sizes[resolution]?.[ratio];
  if (!profile.resolutions.includes(resolution) || typeof size !== 'string') {
    return { error: `Ark ${model} does not support ${ratio} ${resolution}. 请选择支持的画幅和分辨率（${profile.resolutions.join(' / ')}）。` };
  }
  if (mode !== 'text-to-image' && count === 0) return { inputError: `Ark ${mode} requires a source image. 请连接原图。` };
  return { size };
}
