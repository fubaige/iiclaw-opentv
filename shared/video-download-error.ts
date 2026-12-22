import videoErrorCopy from './video-error-copy.json' with { type: 'json' };

const VIDEO_DOWNLOAD_RE = /opendesign\s+video\s+download/i;
const VIDEO_DOWNLOAD_AUTH_RE = /\bHTTP\s*401\b|session[_\s]*expired|auth[_\s]*expired/i;

type VideoErrorRecord = {
  phase?: unknown;
  message?: unknown;
  body?: unknown;
};

function isVideoDownloadRecord(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const record = value as VideoErrorRecord;
  if (record.phase === 'download') return true;
  if (typeof record.message === 'string' && VIDEO_DOWNLOAD_RE.test(record.message)) return true;
  return isVideoDownloadRecord(record.body);
}

export function isOpenDesignVideoDownloadError(value: unknown): boolean {
  if (typeof value === 'string') return VIDEO_DOWNLOAD_RE.test(value);
  return isVideoDownloadRecord(value);
}

export function isOpenDesignVideoDownloadAuthExpiredMessage(value: string): boolean {
  return VIDEO_DOWNLOAD_AUTH_RE.test(value);
}

const localeForBoolean = { false: 'en-US', true: 'zh-CN' } as const;

export function videoDownloadFailureMessage(locale: string | boolean): string {
  const key = typeof locale === 'boolean' ? localeForBoolean[String(locale) as 'false' | 'true'] : locale;
  const messages = videoErrorCopy.videoDownloadFailed as Record<string, string>;
  return messages[key] ?? messages['en-US'];
}

export function videoDownloadAdaptRecoveryMessage(locale: string | boolean): string {
  const key = typeof locale === 'boolean' ? localeForBoolean[String(locale) as 'false' | 'true'] : locale;
  const messages = videoErrorCopy.videoDownloadAdaptRecovery as Record<string, string>;
  return messages[key] ?? messages['en-US'];
}

export function videoDownloadAuthExpiredMessage(locale: string | boolean): string {
  const key = typeof locale === 'boolean' ? localeForBoolean[String(locale) as 'false' | 'true'] : locale;
  const messages = videoErrorCopy.videoDownloadAuthExpired as Record<string, string>;
  return messages[key] ?? messages['en-US'];
}
