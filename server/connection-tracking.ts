import { classifyTrackingError } from '../shared/tracking-config.ts';
import { extractRequestTrackingContext, type OpenTvTracker } from './tracking.ts';

const failureCategories = {
  not_detected: 'not_found',
  auth_missing: 'auth',
  discovery_failed: 'runtime',
  cancelled: 'cancelled',
  host_failed: 'runtime',
  partial_failure: 'runtime',
} as const;

type ConnectionResult = boolean | undefined | keyof typeof failureCategories;

// One result per attempted operation. Never inspect host names, transport
// configs, agent IDs or probe output. Undefined means no connection attempted.
export async function observeConnection<T>(
  tracker: OpenTvTracker, request: Request | undefined,
  action: 'inspect' | 'mcp_setup' | 'mcp_check' | 'mcp_sync' | 'auto_connect' | undefined,
  run: () => Promise<T>, classify: (result: T) => ConnectionResult,
): Promise<T> {
  if (!action) return run();
  const start = performance.now();
  const record = (status: ConnectionResult, error?: unknown) => {
    if (status === undefined) return;
    const ctx = request ? extractRequestTrackingContext(request) : { surface: 'server' as const };
    if ('dnt' in ctx && ctx.dnt) return;
    const reason = typeof status === 'string' && Object.hasOwn(failureCategories, status) ? status : undefined;
    const ok = status === true;
    const category = reason ? failureCategories[reason] : error ? classifyTrackingError(error) : 'unknown';
    tracker.capture('agent_connect_finished', {
      action, outcome: ok ? 'success' : 'failure', duration_ms: Math.round(performance.now() - start),
      ...(!ok && { error_category: category }),
      ...(!ok && (action === 'inspect' || action === 'auto_connect') && { connection_reason: reason ?? 'exception' }),
    }, ctx);
  };
  // Multiple requests can share one probe. Only the detached caller was cancelled.
  const cancelled = () => action === 'inspect' && request?.signal.aborted;
  let result: T;
  try {
    result = await run();
  } catch (error) {
    record(cancelled() ? 'cancelled' : false, error);
    throw error;
  }
  record(cancelled() ? 'cancelled' : classify(result));
  return result;
}

type Inspection = Pick<import('../shared/types.ts').LocalAgentInfo, 'installed' | 'auth' | 'discoveryError' | 'probeState'>;

export function inspectionResult(info: Inspection) {
  if (!info.installed) return 'not_detected';
  if (info.discoveryError || info.probeState === 'failed') return 'discovery_failed';
  if (info.auth === 'missing' || info.probeState === 'auth_required') return 'auth_missing';
  return true;
}

export function autoConnectResult(value: { failedHosts?: readonly string[]; connectedHosts: readonly string[] }) {
  if (value.failedHosts?.length) return value.connectedHosts.length ? 'partial_failure' : 'host_failed';
  return value.connectedHosts.length ? true : undefined;
}
