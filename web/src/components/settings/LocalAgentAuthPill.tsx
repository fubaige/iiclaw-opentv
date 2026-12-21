import { getLocalAgentProbeState } from '@shared/agent-utils';
import type { LocalAgentInfo } from '@shared/types';
import type { LocalAgentProbeCopy } from '../../i18n/local-agents';

export function localAgentAuthStatus(agent: LocalAgentInfo) {
  const state = getLocalAgentProbeState(agent);
  if (state !== 'ready') return state;
  // Discovery can succeed without checking credentials, even for custom CLIs.
  if (agent.auth === 'missing') return 'auth_required';
  // Only these discovery strategies derive ready auth exclusively from login status.
  const explicit = agent.discovery === 'codex' || agent.discovery === 'claude';
  return agent.auth === 'ready' && explicit && !agent.isCustom ? 'ready' : 'unknown';
}

export function LocalAgentAuthPill({ agent, copy, inspecting }: {
  agent: LocalAgentInfo;
  copy: LocalAgentProbeCopy;
  inspecting: boolean;
}) {
  const status = localAgentAuthStatus(agent);
  const tone = inspecting ? undefined
    : status === 'ready' ? 'success'
    : status === 'auth_required' ? 'warning'
    : status === 'failed' ? 'danger'
    : undefined;
  return (
    <span
      data-testid="local-agent-auth-pill"
      data-auth-status={inspecting ? 'checking' : status}
      className={tone ? `otv-sc-pill otv-sc-pill--${tone}` : 'otv-sc-pill'}
    >
      {inspecting ? copy.checking : copy.authStatusLabel[status]}
    </span>
  );
}
