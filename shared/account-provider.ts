/**
 * Account provider identity helpers.
 *
 * Two providers share the "official account" model namespace (`opendesign:*`
 * model ids, `providerKind: 'opendesign-account'`):
 *   - `iiclaw-official`  — sub-site gateway (default, listed first)
 *   - `opendesign-account` — original OpenDesign Vela/AMR account (kept intact)
 */
export const IICLAW_OFFICIAL_PROVIDER_ID = 'iiclaw-official';
export const OPENDESIGN_ACCOUNT_PROVIDER_ID = 'opendesign-account';

/**
 * The legacy OpenDesign account implementation stays in the codebase, but it is
 * hidden from the product UI so the official site gateway is the only account
 * interface users see and use.
 */
export const LEGACY_OPENDESIGN_ACCOUNT_VISIBLE = false;

export type AccountProviderKind = 'iiclaw-official' | 'opendesign-account';

export function isAccountProviderKind(kind: string | undefined | null): kind is AccountProviderKind {
  return kind === IICLAW_OFFICIAL_PROVIDER_ID || kind === OPENDESIGN_ACCOUNT_PROVIDER_ID;
}

export function isAccountProviderId(id: string | undefined | null): boolean {
  return id === IICLAW_OFFICIAL_PROVIDER_ID || id === OPENDESIGN_ACCOUNT_PROVIDER_ID;
}

/** Model descriptors always carry `providerKind: 'opendesign-account'`; accept both provider ids. */
export function isAccountProviderModel(model: { providerKind?: string; providerId?: string } | undefined | null): boolean {
  if (!model) return false;
  return model.providerKind === 'opendesign-account' || isAccountProviderId(model.providerId);
}
