import type { ModelModality } from './types.ts';

export const DEFAULT_MODEL_BY_MODALITY: Record<ModelModality, string> = {
  text: 'deepseek-ai/deepseek-v4.1-flash',
  image: 'google/nano-banana-3/text-to-image',
  video: 'minimax/h3-developer/image-to-video',
  audio: 'google/gemini-2.5-flash-tts',
};

/**
 * Default models for the official (sub-site gateway) account provider.
 *
 * IDs use the `opendesign:` namespace kept for project/API compatibility; the
 * part after the prefix is the model id returned by `/api/opentv/models`.
 */
export const OFFICIAL_DEFAULT_MODEL_BY_MODALITY: Record<ModelModality, string> = {
  text: 'opendesign:deepseek-flash',
  image: 'opendesign:gpt-2.6-flare',
  video: 'opendesign:rd-2.0-mini',
  audio: 'opendesign:mimo-v2.5-tts',
};

/** Raw model ids (without the `opendesign:` prefix) for the official account. */
export const OFFICIAL_DEFAULT_MODEL_IDS: Record<ModelModality, string> = {
  text: 'deepseek-flash',
  image: 'gpt-2.6-flare',
  video: 'rd-2.0-mini',
  audio: 'mimo-v2.5-tts',
};
