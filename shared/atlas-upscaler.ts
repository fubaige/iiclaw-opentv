import { isOfficialVideoUpscalerId, OFFICIAL_VIDEO_UPSCALER_ID } from './official-upscaler.ts';
import type { CanvasNodeData, ModelDescriptor, NodeType } from './types.ts';

export function atlasUpscalerId(type: NodeType, data: Pick<CanvasNodeData, 'model' | 'providerId' | 'mode'>) {
  if (type !== 'image' && type !== 'video') return;
  const id = data.model?.trim() ?? '';
  const mode = data.mode?.trim().toLowerCase() ?? '';
  if (type === 'video') {
    const officialProvider =
      data.providerId === 'opendesign-account' || data.providerId === 'iiclaw-official';
    const officialIntent =
      isOfficialVideoUpscalerId(id) ||
      (officialProvider && ['upscale', 'video-upscale', 'video_upscale'].includes(mode));
    if (officialIntent) return OFFICIAL_VIDEO_UPSCALER_ID;
    if (data.providerId && data.providerId !== 'atlascloud') return;
    const canonical = `atlascloud/${type}-upscaler`;
    if (id) return [canonical, `upscale-${type}`, `${type}-upscaler`].includes(id.toLowerCase()) ? canonical : undefined;
    if (['upscale', `${type}-upscale`, `${type}_upscale`].includes(mode)) return canonical;
    return;
  }
  if (data.providerId && data.providerId !== 'atlascloud') return;
  const canonical = `atlascloud/${type}-upscaler`;
  if (id) return [canonical, `upscale-${type}`, `${type}-upscaler`].includes(id.toLowerCase()) ? canonical : undefined;
  if (['upscale', `${type}-upscale`, `${type}_upscale`].includes(mode)) return canonical;
}

export function atlasUpscaler(model?: ModelDescriptor) {
  if (!model) return undefined;
  if (model.providerKind === 'atlascloud' &&
      (model.id === 'atlascloud/image-upscaler' || model.id === 'atlascloud/video-upscaler')) return model;
  if (model.providerKind === 'opendesign-account' &&
      model.modality === 'video' && isOfficialVideoUpscalerId(model.id)) return model;
  return undefined;
}
