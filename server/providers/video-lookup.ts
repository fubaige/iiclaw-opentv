import { setTimeout as delay } from 'node:timers/promises';
import { compatibleFetch, compatHeaders } from './compatible.ts';

// A lookup may retry the same accepted ID. This helper never takes a POST body.
export async function lookupVideoJob<T>(
  url: string, apiKey: string | undefined, signal: AbortSignal, interval: number, timeoutMs: number,
  read: (response: Response) => Promise<T>, once = false,
): Promise<T> {
  let wait = 0;
  for (;;) {
    signal.throwIfAborted();
    const timeout = AbortSignal.timeout(timeoutMs);
    let retryAfter = 0;
    try {
      const response = await compatibleFetch(url, {
        headers: compatHeaders(apiKey), redirect: 'error', signal: AbortSignal.any([signal, timeout]),
      });
      if (once || (response.status !== 408 && response.status !== 429 && response.status < 500)) return await read(response);
      retryAfter = Number(response.headers.get('retry-after')) * 1000;
      await response.body?.cancel();
    } catch (error) {
      signal.throwIfAborted();
      if (once || (!timeout.aborted && !(error instanceof TypeError && error.cause))) throw error;
    }
    wait = Math.min(60_000, Math.max(interval, wait * 2, Number.isFinite(retryAfter) ? retryAfter : 0));
    await delay(wait, undefined, { signal });
  }
}
