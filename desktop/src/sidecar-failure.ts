import { sidecarErrno } from '../../shared/sidecar-errno.ts';

type Reason = 'entry' | 'port' | 'spawn' | 'exit' | 'disconnect' | 'origin' | 'timeout' | 'cancelled' | 'ipc';
type ExitDetails = { code?: number | null; signal?: string | null; startupErrno?: string };
export type StopAction = 'none' | 'shutdown' | 'term' | 'kill';

function exitStatus({ signal, code }: ExitDetails) {
  if (signal) return ['SIGKILL', 'SIGTERM', 'SIGABRT', 'SIGSEGV'].includes(signal) ? signal : 'other';
  return code === 0 ? 'zero' : typeof code === 'number' ? 'nonzero' : 'other';
}

// Keep the original error (and its existing category) without taking telemetry
// properties from an exception, an IPC payload or the child's output.
const failures = new WeakMap<Error, Record<string, string>>();

export function sidecarFailure(reason: Reason, cause: unknown, { code, signal, startupErrno }: ExitDetails = {}) {
  const error = cause instanceof Error ? cause : new Error('Sidecar startup failed', { cause });
  const facts: Record<string, string> = { sidecar_failure: reason };
  if (reason === 'exit') {
    facts.sidecar_exit = exitStatus({ code, signal });
    facts.sidecar_stop_action = 'none';
  }
  const errno = sidecarErrno(startupErrno ?? Object.getOwnPropertyDescriptor(error, 'code')?.value);
  if (errno) facts.sidecar_errno = errno;
  failures.set(error, facts);
  return error;
}

export function sidecarFacts(error: unknown) {
  return error instanceof Error ? failures.get(error) : undefined;
}

// Node often delivers disconnect before exit. A later SIGKILL alone does
// not establish that the manager killed the process, or why it disconnected.
export function recordCleanup(error: unknown, action: StopAction, exit?: (ExitDetails & { forced?: boolean }) | 'unconfirmed') {
  const facts = sidecarFacts(error);
  if (!facts || !exit) return;
  facts.sidecar_stop_action = action;
  if (exit === 'unconfirmed') {
    facts.sidecar_cleanup = exit;
    return;
  }
  facts.sidecar_exit ??= exitStatus(exit);
  if (action === 'kill') facts.sidecar_cleanup = exit.forced ? 'forced' : 'unconfirmed';
  else if (action !== 'none') facts.sidecar_cleanup = facts.sidecar_exit === 'zero' ? 'clean' : 'abnormal';
}
