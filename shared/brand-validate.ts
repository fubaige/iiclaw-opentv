/**
 * Pure brand validation helpers (no Node or DOM imports).
 * Shared by build-time scripts (branding-sync) and runtime modules.
 */
export function validSiteOrigin(raw: unknown): string {
  const value = (typeof raw === 'string' ? raw : '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(value)) throw new Error(`Invalid brand siteUrl: ${value || '(empty)'}`);
  let url: URL;
  try { url = new URL(value); } catch { throw new Error(`Invalid brand siteUrl: ${value}`); }
  if (url.username || url.password || url.search || url.hash) throw new Error(`Invalid brand siteUrl: ${value}`);
  return url.origin;
}
