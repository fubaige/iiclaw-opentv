import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { readBoundedResponse } from '../projects/prism-templates.ts';
import { lookupVideoJob } from './video-lookup.ts';
import { acceptedVideo, forgetFailedVideo, videoChannelHash, type VideoLookup, isSubmissionRejected, submitVideoOnce, type VideoSubmissions } from './video-submission.ts';
import { compatibleVideoProtocol, compatibleVideoResolution } from '../../shared/compatible-provider.ts';
import type { VideoOrderUpdate } from './media-recovery.ts';
import type { ModelDescriptor, VideoOrder, ProviderConfig } from '../../shared/types.ts';
import { canonicalizeVideoMode } from '../../shared/model-capabilities.ts';
import { resolveMediaBinaries, validateMp4Buffer } from '../media/ffmpeg.ts';
import { compatibleErrorDetail, compatibleFetch, compatHeaders, generateArkVideo, lookupArkVideo, readCompatibleImage } from './compatible.ts';
import { MissingProviderCredentialsError, VideoRecoveryAccessError } from './errors.ts';
import { readErrorBody } from './error-body.ts';
import type { VideoGenerationRequest } from './store.ts';

type Options = VideoGenerationRequest & { baseUrl: string; model: string; apiKey?: string; descriptor?: ModelDescriptor };
type Job = { id?: string; status?: string; progress?: number; error?: unknown };

function videoSize(ratio = '16:9', resolution = '720p') {
  const side = /^(480|720|1080|1440|2160)p$/i.exec(resolution)?.[1];
  const dimensions = /^(\d{1,2}):(\d{1,2})$/.exec(ratio === 'auto' ? '16:9' : ratio);
  if (!side || !dimensions || !Number(dimensions[1]) || !Number(dimensions[2])) {
    throw new Error('Unsupported compatible video size.');
  }
  const w = Number(dimensions[1]), h = Number(dimensions[2]);
  const scale = Number(side) / Math.min(w, h);
  return Math.round(w * scale / 2) * 2 + 'x' + Math.round(h * scale / 2) * 2;
}

function videoInputs(opts: Options) {
  const refs = opts.referenceImages ?? [];
  const mode = opts.mode ? canonicalizeVideoMode(opts.mode)
    : opts.image ? 'image-to-video' : refs.length ? 'reference-to-video' : 'text-to-video';
  if (opts.lastImage || opts.audio || opts.video) {
    throw new Error('Compatible text-to-video and image inputs cannot include end frames, video or audio inputs.');
  }
  const model = opts.descriptor;
  if (!mode || (model && !model.supportedModes?.includes(mode))) {
    throw new Error(`Compatible video model does not support ${mode}.`);
  }
  if (mode === 'text-to-video' && !opts.image && !refs.length) return;
  if (!model) throw new Error('Missing compatible video model.');
  // The workflow includes the direct first frame in the merged reference list.
  if (mode === 'image-to-video' && opts.image && refs.every(ref => ref === opts.image)) {
    return { field: 'input_reference', images: [opts.image] };
  }
  if (mode === 'reference-to-video' && !opts.image && refs.length) {
    const max = model.capabilities?.maxInputImages ?? 1;
    if (refs.length > max) throw new Error(`Compatible video accepts at most ${max} reference images.`);
    return { field: 'reference_images', images: refs };
  }
  throw new Error('Check video inputs. Supply one first frame or a separate set of reference images.');
}

async function videoPayload(opts: Options) {
  const inputs = videoInputs(opts);
  if (Object.values(opts.extraParams ?? {}).some(value => value !== undefined)) {
    throw new Error('Compatible video does not support extra parameters such as seed or negative prompt.');
  }
  if (!opts.prompt.trim() || (opts.duration !== undefined && (!Number.isInteger(opts.duration) || opts.duration <= 0))) {
    throw new Error('Compatible video requires a prompt and a positive whole number of seconds.');
  }
  const fields = {
    model: opts.model, prompt: opts.prompt,
    seconds: opts.duration === undefined ? undefined : String(opts.duration),
    size: videoSize(opts.aspectRatio, opts.resolution),
    generate_audio: opts.descriptor?.compatible?.audioControl === 'toggle' ? opts.generateAudio : undefined,
  };
  if (!inputs) return JSON.stringify(fields);
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) if (value !== undefined) form.set(name, String(value));
  let total = 0;
  for (const [index, input] of inputs.images.entries()) {
    opts.signal?.throwIfAborted();
    const source = await readCompatibleImage(input);
    if (typeof source === 'string') {
      const url = new URL(source);
      if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Use an HTTPS image URL without credentials.');
      form.append(inputs.field, source);
      continue;
    }
    const { bytes, format } = source;
    if (!['jpeg', 'png', 'webp'].includes(format)) throw new Error('Use JPEG, PNG or WebP video inputs.');
    total += bytes.length;
    if (total > 64 * 1024 * 1024) throw new Error('Compatible video inputs exceed 64 MiB.');
    const file = new Blob([new Uint8Array(bytes)], { type: `image/${format}` });
    form.append(inputs.field, file, `input-${index + 1}.${format}`);
  }
  return form;
}

const terminalStatuses = new Set(['failed', 'cancelled', 'canceled', 'expired']);

function terminalFailure(job: Job, opts: Pick<Options, 'apiKey' | 'onTerminalError'>): never {
  const error = new Error(`Compatible video failed. ${compatibleErrorDetail(job, opts.apiKey)}`);
  opts.onTerminalError?.(error);
  throw error;
}

async function readJob(response: Response, opts: Pick<Options, 'signal' | 'apiKey'>, rejected?: () => void): Promise<Job> {
  if (!response.ok) {
    const detail = compatibleErrorDetail(await readErrorBody(response), opts.apiKey);
    if (isSubmissionRejected(response.status)) rejected?.();
    throw new Error(`Compatible video failed (HTTP ${response.status}) ${detail}`);
  }
  const job = await response.json().catch(error => {
    opts.signal?.throwIfAborted();
    if (error instanceof TypeError && error.cause) throw error;
    throw new Error('Invalid compatible video response.');
  }) as Job;
  if (!job || typeof job !== 'object') throw new Error('Invalid compatible video response.');
  return job;
}

async function download(url: string, apiKey: string | undefined, signal: AbortSignal) {
  // Fetch strips Authorization on cross-origin redirects to signed media URLs.
  const response = await compatibleFetch(url, {
    headers: compatHeaders(apiKey), signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]),
  });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new Error(`Compatible video download failed (HTTP ${response.status}).`);
  }
  return readBoundedResponse(response, 256 * 1024 * 1024);
}

export async function generateCompatibleVideo(opts: Options & { providerId: string; descriptor: ModelDescriptor }, tasks: VideoSubmissions) {
  const protocol = compatibleVideoProtocol(opts.providerId, opts.baseUrl, opts.model);
  const model = opts.descriptor;
  if (!opts.apiKey?.trim()) throw new MissingProviderCredentialsError('Compatible video API key is missing.');
  if (model.available === false || model.modality !== 'video' || protocol === 'unsupported' || model.compatible?.protocol !== protocol) {
    throw new Error('Unsupported compatible video protocol or model.');
  }
  if (opts.generateAudio !== undefined && typeof opts.generateAudio !== 'boolean') {
    throw new Error('Video generateAudio must be a boolean.');
  }
  await opts.onQueueState?.({ status: 'running', reason: 'direct' });
  const caps = model.capabilities;
  const resolution = opts.useModelResolution ? compatibleVideoResolution(model) ?? opts.resolution : opts.resolution;
  // Record the selected specification at the same boundary as the actual POST.
  const request = {
    ...opts, resolution, apiKey: opts.apiKey,
    // Older canvases can retain the audio toggle after switching to a silent model.
    generateAudio: model.supportsAudioOutput ? opts.generateAudio : undefined,
    beforeDispatch: async () => opts.beforeDispatch?.(undefined, { durationSec: opts.duration, resolution }),
  };
  if (protocol === 'ark-video') {
    const mode = opts.mode ? canonicalizeVideoMode(opts.mode) : opts.lastImage ? 'first-last-frame' :
      opts.image ? 'image-to-video' : opts.referenceImages?.length ? 'reference-to-video' : 'text-to-video';
    if (!mode || !model.supportedModes?.includes(mode) ||
        (mode === 'reference-to-video' && (opts.referenceImages?.length ?? 0) > (caps?.maxInputImages ?? Infinity))) {
      throw new Error('Ark model does not support these video inputs.');
    }
    return generateArkVideo(request, tasks);
  }
  if (protocol === 'agnes-video') {
    const { generateAgnesVideo } = await import('./agnes-video.ts');
    return generateAgnesVideo(request, tasks);
  }
  return generateOpenAIVideo(request, tasks);
}

export async function generateOpenAIVideo(opts: Options, tasks: VideoSubmissions = new Map()) {
  const timeout = AbortSignal.timeout(90 * 60_000);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
  signal.throwIfAborted();
  const body = await videoPayload(opts);
  const { ffmpeg } = await resolveMediaBinaries();
  if (!ffmpeg) throw new Error('Install FFmpeg before generating compatible videos.');
  const url = opts.baseUrl.trim().replace(/\/+$/, '') + '/videos';
  const headers = compatHeaders(opts.apiKey, typeof body === 'string' ? { 'Content-Type': 'application/json' } : {});
  if (opts.idempotencyKey) headers['Idempotency-Key'] = createHash('sha256').update(opts.idempotencyKey).digest('hex');
  signal.throwIfAborted();
  await opts.beforeDispatch?.();
  signal.throwIfAborted();
  let job: Job | undefined;
  const id = await submitVideoOnce(tasks, opts, 'openai-videos', body, async rejected => {
    job = await readJob(await compatibleFetch(url, {
      method: 'POST', headers, body, redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]),
    }), opts, rejected);
    const id = job.id;
    if (typeof id !== 'string' || !id.trim() || id === '.' || id === '..') {
      if (job.error || terminalStatuses.has(job.status ?? '')) terminalFailure(job, opts);
      throw new Error('Missing or invalid video job ID.');
    }
    return id;
  });
  return acceptedVideo(opts, tasks, 'openai-videos', id, signal, context => lookupOpenAIVideo(context, id, ffmpeg, job));
}

async function lookupOpenAIVideo(opts: VideoLookup, id: string, ffmpeg: string, job?: Job) {
  const { signal } = opts;
  const url = opts.baseUrl.trim().replace(/\/+$/, '') + '/videos';
  const statusUrl = url + '/' + encodeURIComponent(id);
  for (;;) {
    if (job) {
      if (job.id !== undefined && job.id !== id) throw new Error('Mismatched compatible video job ID.');
      if (terminalStatuses.has(job.status ?? '')) {
        await opts.update('failed');
        if (opts.once) return;
        terminalFailure(job, opts);
      }
      if (job.error) throw new Error(`Compatible video failed. ${compatibleErrorDetail(job, opts.apiKey)}`);
      if (job.status === 'completed') break;
      if (opts.once) return;
      if (job.status !== 'queued' && job.status !== 'in_progress') throw new Error('Unknown compatible video job status.');
      await opts.onProgress?.(job.status);
      if (typeof job.progress === 'number' && Number.isFinite(job.progress)) {
        opts.onProgressUpdate?.(Math.max(0, Math.min(99, job.progress)));
      }
      await delay(3000, undefined, { signal });
    }
    job = await lookupVideoJob(statusUrl, opts.apiKey, signal, 3000, 60_000, response => readJob(response, opts), opts.once);
  }
  await opts.update('succeeded');
  const buffer = await download(statusUrl + '/content', opts.apiKey, signal);
  await validateMp4Buffer(buffer, ffmpeg, signal);
  return buffer;
}

// A recovery is a single status check, never catalog resolution or a new submission.
// Signed URLs expire, so Agnes and Ark fetch a fresh URL even for settled tasks.
export async function recoverCompatibleVideo(
  order: VideoOrder, provider: ProviderConfig | undefined, tasks: VideoSubmissions, update: VideoOrderUpdate, signal?: AbortSignal,
) {
  const { compatible, taskId, take } = order;
  const model = take.modelId;
  if (!compatible || !provider?.enabled || provider.id !== compatible.providerId || provider.kind !== 'openai-compatible' || !provider.baseUrl || !provider.apiKey?.trim() ||
      !model || provider.id !== take.providerId || compatibleVideoProtocol(provider.id, provider.baseUrl, model) !== compatible.protocol ||
      videoChannelHash(provider.id, compatible.protocol, provider.baseUrl, provider.apiKey) !== order.accountHash ||
      typeof taskId !== 'string' || !taskId.trim() || taskId === '.' || taskId === '..') {
    throw new VideoRecoveryAccessError(403);
  }
  const { ffmpeg } = await resolveMediaBinaries();
  if (!ffmpeg) throw new Error('Install FFmpeg before generating compatible videos.');
  signal?.throwIfAborted();
  const opts: VideoLookup = {
    baseUrl: provider.baseUrl, apiKey: provider.apiKey, model, signal: signal ?? new AbortController().signal,
    once: true,
    update: async status => {
      if (status === 'failed') forgetFailedVideo(tasks, order.accountHash, taskId);
      if (order.status !== status) await update(status);
    },
  };
  if (compatible.protocol === 'ark-video') return lookupArkVideo(opts, taskId, ffmpeg);
  if (compatible.protocol === 'agnes-video') {
    const { lookupAgnesVideo } = await import('./agnes-video.ts');
    return lookupAgnesVideo(opts, taskId, ffmpeg);
  }
  return lookupOpenAIVideo(opts, taskId, ffmpeg, order.status === 'succeeded' ? { status: 'completed' } : undefined);
}
