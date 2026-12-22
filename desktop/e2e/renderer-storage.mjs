// Before account bootstrap resolves, the composer accepts edits in memory only.
export function draftInput(session) {
  return session.ui('home-composer-input').and(session.page.locator('[data-draft-ready="true"]'));
}

export async function rendererStorage(session, method, params = {}) {
  const client = await session.page.context().newCDPSession(session.page);
  let sent = false;
  try {
    const result = await client.send(method, {
      storageId: { securityOrigin: session.origin, isLocalStorage: true }, ...params,
    });
    sent = true;
    return result;
  } finally {
    await client.detach().catch(error => {
      // Preserve the original command failure if the target disconnected.
      if (sent) throw error;
    });
  }
}

export async function rendererEntries(session) {
  const { entries } = await rendererStorage(session, 'DOMStorage.getDOMStorageItems');
  return entries;
}
