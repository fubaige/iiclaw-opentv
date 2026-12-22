import type { ModelDescriptor, ProviderConfig } from '../../shared/types.ts';
import { compatibleSfxEndpoint } from '../../shared/compatible-capabilities.ts';
import { isArkProvider } from '../../shared/compatible-provider.ts';
import { normalizeAudioMode } from '../../shared/node-validation.ts';
import { currentGeneration } from '../generation-tracking.ts';
import { validateProviderMediaInput } from '../media/validate-media.ts';
import { readBoundedResponse } from '../projects/prism-templates.ts';
import { MissingProviderCredentialsError } from './errors.ts';
import type { AudioGenerationRequest } from './store.ts';

// Only mode-only requests may pick a model. Preserve the channel's audio
// default when it supports effects, then use its first available SFX entry.
export function compatibleSfxDefault(models: ModelDescriptor[], provider?: ProviderConfig): string {
  if (provider?.kind !== 'openai-compatible') return '';
  const candidates = models.filter(m => m.providerId === provider.id && m.available !== false &&
    m.compatible?.protocol === 'elevenlabs-sfx' && m.supportedModes?.includes('text-to-sfx'));
  return (candidates.find(m => m.id === provider.defaultAudioModel?.trim()) ?? candidates[0])?.id ?? '';
}

// ElevenLabs returns a synchronous audio file. A timeout or job receipt is
// ambiguous: never retry the POST, follow redirects, or fall back to speech.
export async function sendCompatibleSfx(
  request: (url: string, init: RequestInit) => Promise<Response>,
  baseUrl: string, apiKey: string | undefined, model: ModelDescriptor, req: AudioGenerationRequest,
) {
  const { prompt, duration, signal } = req;
  if (isArkProvider(model.providerId, baseUrl) || model.compatible?.protocol !== 'elevenlabs-sfx' ||
      model.available === false || model.modality !== 'audio' || !model.supportedModes?.includes('text-to-sfx') ||
      (req.mode?.trim() && normalizeAudioMode(req.mode) !== 'text-to-sfx') ||
      (req.audioTrackKind && req.audioTrackKind !== 'sfx') || req.voice?.trim()) {
    throw new Error('Incompatible sound effect model or track.');
  }
  const key = apiKey?.trim();
  if (!key || !/^[!-~]+$/.test(key)) throw new MissingProviderCredentialsError('Sound effects require a valid API key.');
  const text = prompt.trim();
  if (!text) throw new Error('Sound effect text is empty.');
  const { maxTextLength: max, durations } = model.capabilities ?? {};
  if (max !== undefined && Array.from(text).length > max) throw new Error('Sound effect text exceeds the model limit.');
  if (duration !== undefined && (!Number.isFinite(duration) || duration < 0.5 || duration > 30)) {
    throw new Error('Sound effect duration must be between 0.5 and 30 seconds.');
  }
  if (duration !== undefined && durations?.length && !durations.includes(duration)) {
    throw new Error('Unsupported sound effect duration.');
  }
  const endpoint = compatibleSfxEndpoint(baseUrl);
  if (!endpoint) throw new Error('Invalid sound effects base URL.');
  signal?.throwIfAborted();
  await req.beforeDispatch?.();
  signal?.throwIfAborted();
  currentGeneration()?.move('submit');
  const timeout = AbortSignal.timeout(120_000);
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const response = await request(endpoint, {
    method: 'POST', redirect: 'error',
    headers: { 'xi-api-key': key, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
    body: JSON.stringify({ model_id: model.id, text, duration_seconds: duration }),
    signal: requestSignal,
  });
  currentGeneration()?.response(response.status);
  const mimeType = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
  if (response.status !== 200 || !mimeType || (!mimeType.startsWith('audio/') && mimeType !== 'application/octet-stream')) {
    await response.body?.cancel();
    throw new Error(`Expected sound effect audio (HTTP ${response.status}).`);
  }
  const buffer = await readBoundedResponse(response, 8 * 1024 * 1024);
  await validateProviderMediaInput(buffer, 'audio', { signal: requestSignal, label: 'sound effect' });
  requestSignal.throwIfAborted();
  // The default ElevenLabs output format is MP3, including generic binary downloads.
  return { buffer, mimeType: mimeType === 'application/octet-stream' ? 'audio/mpeg' : mimeType };
}
