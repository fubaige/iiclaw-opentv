/**
 * Official-account speech recognition.
 *
 * The sub-site OpenTV gateway (`/api/opentv/*`) is the default official
 * account. Preferred path: submit a speech-to-text task to
 * `POST /api/opentv/media/audio` with `kind: "asr"` and the `mimo-v2.5-asr`
 * model, poll `GET /api/opentv/tasks/:taskId`, and read `result.text` (billed
 * per hour, 62 points / hour).
 *
 * Compatibility fallback: when the gateway has not been updated with the ASR
 * task branch yet (or the task fails to start), forward the audio block to an
 * audio-capable chat model through `POST /api/opentv/chat/completions`, which
 * the site catalog exposes (e.g. `gemini-3.8-flash-max`).
 */
import { setTimeout as delay } from 'node:timers/promises';
import {
  openTvFetchJson,
  openTvGatewayBase,
  resolveOpenTvSession,
} from './providers/iiclaw-account.ts';

const CACHE_TTL_MS = 5 * 60_000;
const FAILURE_TTL_MS = 30_000;
const CATALOG_TIMEOUT_MS = 4_000;
const TASK_SUBMIT_TIMEOUT_MS = 30_000;
const TASK_POLL_TIMEOUT_MS = 15_000;
const TASK_MAX_WAIT_MS = 90_000;

const PREFERRED_ASR_MODELS = ['mimo-v2.5-asr', 'mimo-asr', 'deepseek-asr'];

// Prefer chat models the site documents as accepting audio input; fall back to
// any audio-capable text model the catalog exposes.
const PREFERRED_AUDIO_MODELS = [
  'gemini-3.8-flash-max',
  'gemini-3.8-flash-high',
  'gpt-6.3-astra-max',
  'gpt-6.3-astra-high',
  'doubao-seed-2-1-lite-260915',
  'gemini-4-argon-high',
  'gemini-4-carbon-max',
];

export interface OfficialAsrAvailability {
  ready: boolean;
  /** 'task' = official /media/audio kind asr task; 'chat' = audio-capable chat model fallback. */
  mode?: 'task' | 'chat';
  /** The model id reported in transcription responses (prefers mimo-v2.5-asr). */
  model?: string;
  /** Model id used by the task path. */
  asrModel?: string;
  /** Model id used by the chat fallback path. */
  chatModel?: string;
}

interface OfficialAsrCache extends OfficialAsrAvailability {
  token: string;
  at: number;
}

let cache: OfficialAsrCache | null = null;

function rowId(row: { id?: unknown; apiModel?: unknown }): string {
  return String(row.apiModel || row.id || '').trim();
}

function pickAsrModel(rows: unknown[]): string | undefined {
  const candidates = rows.filter((row) => {
    if (!row || typeof row !== 'object') return false;
    const r = row as { modality?: unknown; kind?: unknown; available?: unknown; id?: unknown; apiModel?: unknown };
    if (String(r.modality || '').toLowerCase() !== 'audio') return false;
    if (r.available === false) return false;
    const kind = String(r.kind || '').toLowerCase();
    const id = `${String(r.id || '')} ${String(r.apiModel || '')}`.toLowerCase();
    return kind === 'audio_asr' || /(?:^|[-_/\s])asr(?:$|[-_/\s])|transcrib/.test(id);
  }) as Array<{ id?: unknown; apiModel?: unknown }>;
  for (const preferred of PREFERRED_ASR_MODELS) {
    const hit = candidates.find((row) => rowId(row) === preferred || String(row.id || '').trim() === preferred);
    if (hit) return rowId(hit);
  }
  return candidates.length ? rowId(candidates[0]) : undefined;
}

function pickAudioInputModel(rows: unknown[]): string | undefined {
  const candidates = rows.filter((row) => {
    if (!row || typeof row !== 'object') return false;
    const r = row as { modality?: unknown; available?: unknown; capabilities?: { inputModalities?: unknown } };
    if (String(r.modality || '').toLowerCase() !== 'text') return false;
    if (r.available === false) return false;
    const modalities = r.capabilities?.inputModalities;
    return Array.isArray(modalities) && modalities.includes('audio');
  }) as Array<{ id?: unknown; apiModel?: unknown }>;
  for (const preferred of PREFERRED_AUDIO_MODELS) {
    const hit = candidates.find((row) => rowId(row) === preferred || String(row.id || '').trim() === preferred);
    if (hit) return rowId(hit);
  }
  return candidates.length ? rowId(candidates[0]) : undefined;
}

/** Cached availability for the signed-in official account. Returns null when signed out. */
export async function officialAsrAvailability(force = false): Promise<OfficialAsrAvailability | null> {
  const session = await resolveOpenTvSession();
  if (!session) {
    cache = null;
    return null;
  }
  const ttl = cache?.ready ? CACHE_TTL_MS : FAILURE_TTL_MS;
  if (!force && cache && cache.token === session.token && Date.now() - cache.at < ttl) {
    return {
      ready: cache.ready,
      ...(cache.mode ? { mode: cache.mode } : {}),
      ...(cache.model ? { model: cache.model } : {}),
      ...(cache.asrModel ? { asrModel: cache.asrModel } : {}),
      ...(cache.chatModel ? { chatModel: cache.chatModel } : {}),
    };
  }
  const res = await openTvFetchJson(`${openTvGatewayBase()}/models`, session.token, { timeoutMs: CATALOG_TIMEOUT_MS });
  let asrModel: string | undefined;
  let chatModel: string | undefined;
  if (res.ok && Array.isArray(res.data?.models)) {
    asrModel = pickAsrModel(res.data.models);
    chatModel = pickAudioInputModel(res.data.models);
  } else if (cache && cache.token === session.token) {
    // Keep the last known selection on a transient catalog failure.
    asrModel = cache.asrModel;
    chatModel = cache.chatModel;
  }
  const mode: OfficialAsrAvailability['mode'] | undefined = asrModel ? 'task' : chatModel ? 'chat' : undefined;
  const model = asrModel || chatModel;
  const ready = Boolean(model);
  cache = {
    token: session.token,
    at: Date.now(),
    ready,
    ...(mode ? { mode } : {}),
    ...(model ? { model } : {}),
    ...(asrModel ? { asrModel } : {}),
    ...(chatModel ? { chatModel } : {}),
  };
  return {
    ready,
    ...(mode ? { mode } : {}),
    ...(model ? { model } : {}),
    ...(asrModel ? { asrModel } : {}),
    ...(chatModel ? { chatModel } : {}),
  };
}

async function transcribeViaTask(
  asrModel: string,
  wavBytes: ArrayBuffer,
  token: string,
  signal?: AbortSignal,
): Promise<{ text: string; model: string } | null> {
  const base64 = Buffer.from(wavBytes).toString('base64');
  const gateway = openTvGatewayBase();
  const submitted = await openTvFetchJson(`${gateway}/media/audio`, token, {
    method: 'POST',
    timeoutMs: TASK_SUBMIT_TIMEOUT_MS,
    ...(signal ? { signal } : {}),
    body: {
      model: asrModel,
      kind: 'asr',
      prompt: '语音转写',
      audioBase64: base64,
      mime: 'audio/wav',
      language: 'auto',
    },
  });
  if (!submitted.ok) return null;
  const taskId = String(submitted.data?.taskId || '').trim();
  if (!taskId) return null;

  const startedAt = Date.now();
  let pollCount = 0;
  while (Date.now() - startedAt < TASK_MAX_WAIT_MS) {
    signal?.throwIfAborted();
    await delay(Math.min(2000, 600 + pollCount * 300), undefined, signal ? { signal } : undefined);
    pollCount += 1;
    signal?.throwIfAborted();
    const res = await openTvFetchJson(`${gateway}/tasks/${encodeURIComponent(taskId)}`, token, {
      timeoutMs: TASK_POLL_TIMEOUT_MS,
      ...(signal ? { signal } : {}),
    });
    if (!res.ok) {
      if (res.networkError || res.status === 429 || res.status >= 500) continue;
      return null;
    }
    const payload = res.data || {};
    const status = String(payload.status || '').toLowerCase();
    if (status === 'succeeded') {
      let text = typeof payload.text === 'string' ? payload.text : '';
      if (!text && payload.result && typeof payload.result.text === 'string') text = payload.result.text;
      if (!text && typeof payload.contentUrl === 'string' && payload.contentUrl) {
        try {
          const contentRes = await fetch(payload.contentUrl, { signal: signal ?? AbortSignal.timeout(15_000) });
          if (contentRes.ok) text = await contentRes.text();
        } catch {
          // fail-open: the task text field is authoritative when present.
        }
      }
      return { text: text.replace(/\s+/g, ' ').trim(), model: asrModel };
    }
    if (['failed', 'expired', 'cancelled', 'canceled'].includes(status)) {
      return null;
    }
  }
  return null;
}

async function transcribeViaChat(
  chatModel: string,
  wavBytes: ArrayBuffer,
  token: string,
  signal?: AbortSignal,
): Promise<{ text: string; model: string } | null> {
  const base64 = Buffer.from(wavBytes).toString('base64');
  const res = await openTvFetchJson(`${openTvGatewayBase()}/chat/completions`, token, {
    method: 'POST',
    timeoutMs: 60_000,
    ...(signal ? { signal } : {}),
    body: {
      model: chatModel,
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: 'Transcribe the speech in this audio verbatim. Reply with only the transcript text, in the original spoken language. If there is no clear speech, reply with an empty string.',
            },
            { type: 'input_audio', input_audio: { data: `data:audio/wav;base64,${base64}` } },
          ],
        },
      ],
      max_tokens: 1024,
      temperature: 0,
      stream: false,
    },
  });
  if (!res.ok) return null;
  const content = res.data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string') return null;
  return { text: content.replace(/\s+/g, ' ').trim(), model: chatModel };
}

/**
 * Transcribe a WAV clip through the signed-in official account.
 * Returns null when signed out or when the request cannot be completed.
 */
export async function transcribeWithOfficialAsr(
  wavBytes: ArrayBuffer,
  signal?: AbortSignal,
): Promise<{ text: string; model: string } | null> {
  const availability = await officialAsrAvailability();
  if (!availability?.ready) return null;
  const session = await resolveOpenTvSession();
  if (!session) return null;

  if (availability.asrModel) {
    try {
      const viaTask = await transcribeViaTask(availability.asrModel, wavBytes, session.token, signal);
      if (viaTask) return viaTask;
    } catch (error) {
      if (signal?.aborted) throw error;
      // fail-open: fall through to the chat model when the ASR task path errors.
    }
  }
  if (availability.chatModel) {
    const viaChat = await transcribeViaChat(availability.chatModel, wavBytes, session.token, signal).catch(() => null);
    if (viaChat) return viaChat;
  }
  return null;
}
