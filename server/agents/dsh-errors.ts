import textErrors from '../../shared/dsh-text-errors.json' with { type: 'json' };
import { AgentTurnError } from './turn-error.ts';

const stages = {
  cli_unavailable: 'discovery',
  missing_provider: 'config',
  config_error: 'config',
  launch_error: 'launch',
  missing_credential: 'exit',
  terminal_error: 'exit',
  reported_error: 'exit',
  nonzero_exit: 'exit',
  empty_output: 'exit',
  timeout: 'exit',
} as const;

export function dshFailure(reason: keyof typeof stages, message: string) {
  return new AgentTurnError('dsh_' + reason, message);
}

export function dshDiagnostics(error: unknown) {
  if (!(error instanceof AgentTurnError)) return {};
  for (const [reason, stage] of Object.entries(stages)) {
    if (error.code === 'dsh_' + reason) return { dsh_stage: stage, dsh_reason: reason };
  }
  return {};
}

export function dshTextFailure(reason: keyof typeof stages, hasText: boolean) {
  if (hasText) return dshFailure(reason, textErrors.interrupted['en-US']);
  if (reason === 'empty_output') return dshFailure(reason, textErrors.empty['en-US']);
  return dshFailure(reason, textErrors.failed['en-US']);
}
