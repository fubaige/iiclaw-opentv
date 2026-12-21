/**
 * Official-account speech recognition.
 *
 * The sub-site OpenTV gateway (`/api/opentv/*`) is the default official
 * account. Its `/api/opentv/media/audio` route currently implements TTS and
 * music only, while its OpenAI-compatible chat completions route forwards
 * audio content blocks to the upstream multimodal models (the site publishes
 * `mimo-v2.5-asr` for standalone callers and audio-capable chat models such as
 * `gemini-3.8-flash-max`). Until the gateway exposes a dedicated ASR task, use
 * the signed-in account's own audio-capable model so voice input works without
 * any local Whisper/SenseVoice server.
 */
import {
  openTvFetchJson,
  openTvGatewayBase,
  resolveOpenTvSession,
} from './providers/iiclaw-account.ts';

const CACHE_TTL_MS = 60_000;

// Prefer models the site documents as accepting audio input; fall back to any
// audio-capable text model the catalog exposes.
const PREFERRED_AUDIO_MODELS = [
  'gemini-3.8-flash-max',
  'gemini-3.8-flash-high',
  'gpt-6.3-astra-max',
  'gpt-6.3-astra-high',
  'doubao-seed-2-1-lite-260915',
  'gemini-4-argon-high',
  'gemini-4-carbon-max',
];

interface OfficialAsrCache {
  token: string;
  at: number;
  ready: boolean;
  model?: string;
}

let cache: OfficialAsrCache | null = null;

function pickAudioInputModel(rows: unknown[]): string | undefined {
  const candidates = rows.filter((row) => {
    if (!row || typeof row !== 'object') return false;
    const r = row as { modality?: unknown; available?: unknown; capabilities?: { inputModalities?: unknown } };
    if (String(r.modality || '').toLowerCase() !== 'text') return false;
    if (r.available === false) return false;
    const modalities = r.capabilities?.inputModalities;
    return Array.isArray(modalities) && modalities.includes('audio');
  }) as Array<{ id?: unknown; apiModel?: unknown }>;
  const idOf = (row: { id?: unknown; apiModel?: unknown }) => String(row.apiModel || row.id || '').trim();
  for (const preferred of PREFERRED_AUDIO_MODELS) {
    const hit = candidates.find((row) => idOf(row) === preferred || String(row.id || '').trim() === preferred);
    if (hit) return idOf(hit);
  }
  return candidates.length ? idOf(candidates[0]) : undefined;
}

/** Cached availability for the signed-in official account. Returns null when signed out. */
export async function officialAsrAvailability(force = false): Promise<{ ready: boolean; model?: string } | null> {
  const session = await resolveOpenTvSession();
  if (!session) {
    cache = null;
    return null;
  }
  if (!force && cache && cache.token === session.token && Date.now() - cache.at < CACHE_TTL_MS) {
    return { ready: cache.ready, ...(cache.model ? { model: cache.model } : {}) };
  }
  const res = await openTvFetchJson(`${openTvGatewayBase()}/models`, session.token, { timeoutMs: 8_000 });
  let model: string | undefined;
  if (res.ok && Array.isArray(res.data?.models)) {
    model = pickAudioInputModel(res.data.models);
  } else if (cache && cache.token === session.token && cache.model) {
    // Keep the last known model on a transient catalog failure.
    model = cache.model;
  }
  const ready = Boolean(model);
  cache = { token: session.token, at: Date.now(), ready, ...(model ? { model } : {}) };
  return { ready, ...(model ? { model } : {}) };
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
  if (!availability?.ready || !availability.model) return null;
  const session = await resolveOpenTvSession();
  if (!session) return null;
  const base64 = Buffer.from(wavBytes).toString('base64');
  const res = await openTvFetchJson(`${openTvGatewayBase()}/chat/completions`, session.token, {
    method: 'POST',
    timeoutMs: 60_000,
    ...(signal ? { signal } : {}),
    body: {
      model: availability.model,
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
  const text = content.replace(/\s+/g, ' ').trim();
  return { text, model: availability.model };
}
