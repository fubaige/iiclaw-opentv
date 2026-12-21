// Both ends of desktop IPC validate this. Never serialize a raw error code.
export function sidecarErrno(value: unknown) {
  if (value === undefined) return undefined;
  return typeof value === 'string' && [
    'ENOENT', 'EACCES', 'EPERM', 'EADDRINUSE', 'EADDRNOTAVAIL', 'EMFILE', 'ENFILE', 'ENOMEM', 'EAGAIN',
  ].includes(value) ? value : 'other';
}
