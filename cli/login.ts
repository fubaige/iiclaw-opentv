import { setTimeout as delay } from 'node:timers/promises';
import { BRAND } from '../shared/brand.ts';
import { CLI_EXIT, CliError, getBoolFlag, getNumberFlag, hasFlag, type ParsedArgv } from './args.ts';
import type { CommandRuntime } from './commands.ts';
import { openUrlInBrowser } from './open.ts';

export async function loginCommand(parsed: ParsedArgv, rt: CommandRuntime) {
  const explicitNoWait = hasFlag(parsed, 'no-wait');
  const wait = hasFlag(parsed, 'wait', 'no-wait')
    ? getBoolFlag(parsed, 'wait', false)
    : rt.client.mode === 'local';
  if (!wait && explicitNoWait && rt.client.mode === 'local') {
    throw new CliError(
      'LOGIN_WAIT_REQUIRED',
      `\`opentv login --no-wait\` requires a running ${BRAND.displayName} Studio server; in local mode the login session exits when the CLI exits.`,
      {
        exitCode: CLI_EXIT.USAGE,
        hint: 'Run `opentv login --wait` (or omit `--no-wait`) to complete browser login locally.',
      },
    );
  }
  const shouldOpenBrowser = getBoolFlag(parsed, 'open', true);
  const timeoutSec = getNumberFlag(parsed, 'timeout') ?? 180;
  const loginRes = await rt.client.callTool<{
    signedIn?: boolean;
    pending?: boolean;
    authUrl?: string;
    message?: string;
  }>('opentv_account_login', {});
  if (loginRes.signedIn) {
    return { ...loginRes, waited: false };
  }
  if (!loginRes.authUrl) {
    throw new CliError('LOGIN_URL_MISSING', 'No authorization link received. Check vela and retry login.', {
      exitCode: CLI_EXIT.AUTH,
    });
  }
  if (
    shouldOpenBrowser &&
    !rt.env.CI &&
    !rt.env.NODE_TEST_CONTEXT
  ) {
    openUrlInBrowser(loginRes.authUrl);
  }
  if (!wait) {
    return { ...loginRes, waited: false };
  }
  await rt.writeStderr(`Open this URL in your browser to sign in: ${loginRes.authUrl}\n`);
  const deadline = Date.now() + Math.max(5, timeoutSec) * 1000;
  let latest: Record<string, unknown> = loginRes;
  while (Date.now() < deadline) {
    await delay(2_000);
    latest = await rt.client.callTool('opentv_account_status', {});
    if (latest.signedIn) {
      return { ...latest, waited: true };
    }
    if (!latest.pending) {
      if (latest.loginError === 'timeout') {
        throw new CliError('LOGIN_TIMEOUT', 'Browser authorization expired. Retry login.', { exitCode: CLI_EXIT.AUTH });
      }
      if (latest.loginError && latest.loginError !== 'cancelled') {
        throw new CliError('LOGIN_FAILED', 'OpenDesign sign-in failed. Check vela and your connection.', { exitCode: CLI_EXIT.AUTH });
      }
      throw new CliError('LOGIN_CANCELLED', 'OpenDesign sign-in did not complete. Retry `opentv login --wait`.', {
        exitCode: CLI_EXIT.AUTH,
      });
    }
  }
  throw new CliError('LOGIN_TIMEOUT', `Timed out waiting ${timeoutSec}s for browser login confirmation.`, {
    exitCode: CLI_EXIT.AUTH,
    hint: 'Finish authorizing in your browser and run `opentv status` to verify.',
  });
}
