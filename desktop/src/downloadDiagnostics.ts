export const downloadModes = ['unobserved', 'no_cache', 'delta', 'fallback'] as const;
export type DownloadMode = typeof downloadModes[number];
export const downloadFailures = ['connection', 'timeout', 'http_4xx', 'http_5xx', 'cancelled', 'other'] as const;
export type DownloadFailure = typeof downloadFailures[number];

// Only recognize transport signals. A network category alone also covers
// policy blocks, aborted requests, certificate errors and permanent HTTP errors.
export function downloadFailure(error: unknown): DownloadFailure {
  const { code, statusCode, message } = (error ?? {}) as NodeJS.ErrnoException & { statusCode?: number };
  const text = typeof message === 'string' ? message : '';
  const status = statusCode ?? Number(/^Cannot download "https?:\/\/[^"]+", status ([45]\d\d):/.exec(text)?.[1]);
  if (Number.isInteger(status) && status >= 400 && status < 600) return status >= 500 ? 'http_5xx' : 'http_4xx';
  const signal = code || text;
  if (/^(?:net::)?(?:ERR_ABORTED|ABORT_ERR|ERR_CANCELLED|cancelled|canceled)\b/i.test(signal)) return 'cancelled';
  if (/^(?:net::)?(?:ETIMEDOUT|ERR_TIMED_OUT|ERR_CONNECTION_TIMED_OUT|Request timed out)\b/i.test(signal)) return 'timeout';
  if (/^(?:net::)?(?:ECONNRESET|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|ERR_CONNECTION_(?:RESET|CLOSED|ABORTED)|ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED|socket hang up)\b/.test(signal)) return 'connection';
  return 'other';
}
