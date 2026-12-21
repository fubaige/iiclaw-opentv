import { external, getHost } from '../host';

/**
 * Open an https URL in the system browser. Desktop uses the Electron shell so
 * login / authorization pages never navigate inside the app window.
 */
export function openExternalUrl(url: string): void {
  const host = getHost();
  if (host.surface === 'desktop' && host.available(external)) {
    void host.invoke<{ ok?: boolean }>(external, 'openExternal', { url }).then((result: { ok: boolean; data?: { ok?: boolean } }) => {
      if (result.ok && result.data?.ok) return;
      try { window.open(url, '_blank', 'noopener,noreferrer'); } catch { /* blocked */ }
    }).catch(() => {
      try { window.open(url, '_blank', 'noopener,noreferrer'); } catch { /* blocked */ }
    });
    return;
  }
  try {
    window.open(url, '_blank', 'noopener,noreferrer');
  } catch {
    try { window.location.assign(url); } catch { /* ignore */ }
  }
}
