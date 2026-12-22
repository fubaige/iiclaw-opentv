import type { ModelModality } from './types.ts';

export interface ModelOutputProfile {
  aspectRatio: string;
  resolution: string;
}

export const compatibleProtocols = [
  'chat-completions', 'images', 'ark-images', 'ark-video', 'speech', 'unsupported',
  'openai-images-edit', 'openai-images-edit-json', 'openai-videos', 'agnes-video',
  'elevenlabs-music', 'elevenlabs-sfx', 'openai-speech', 'openai-transcription',
] as const;
export type CompatibleProtocol = typeof compatibleProtocols[number];

export type VideoAudioCapability = 'toggle' | 'always-on' | 'unsupported' | 'unknown';

/** Provider-scoped claims, never permission to dispatch. Zero is an explicit input limit. */
export interface CompatibleModelDeclaration {
  protocol?: CompatibleProtocol;
  modality?: ModelModality;
  available?: boolean;
  supportedModes?: string[];
  supportsImageEdits?: boolean;
  supportsFirstFrame?: boolean;
  supportsFirstLastFrame?: boolean;
  supportsReferenceImages?: boolean;
  supportsAudioOutput?: boolean;
  /** Only toggle declares a generate_audio boolean on the wire. */
  audioControl?: VideoAudioCapability;
  maxInputImages?: number;
  maxInputVideos?: number;
  audioTask?: 'speech' | 'music' | 'sound-effects' | 'transcription';
}

export interface CompatibleModelInfo {
  source: 'manual' | 'catalog' | 'known' | 'name' | 'fallback';
  protocol: CompatibleProtocol;
  declared: CompatibleModelDeclaration;
  audioControl?: VideoAudioCapability;
}

export interface ModelCapabilities {
  supportsImageEdits?: boolean;
  supportsFirstFrame?: boolean;
  maxInputVideos?: number;
  strictImageSize?: boolean;
  voices?: string[];
  defaultVoice?: string;
  voiceRequired?: boolean;
  acceptsVoiceId?: boolean;
  maxTextLength?: number;
  maxInputImages?: number;
  supportsOmniReferenceExtend?: boolean;
  durations?: number[];
  defaultDuration?: number;
  outscales?: number[];
  resolutions?: string[];
  defaultResolution?: string;
  aspectRatios?: string[];
  defaultAspectRatio?: string;
  imageProfiles?: ModelOutputProfile[];
  imageEditProfiles?: ModelOutputProfile[];
  defaultImageProfile?: ModelOutputProfile;
  defaultImageEditProfile?: ModelOutputProfile;
}
