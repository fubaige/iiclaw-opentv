import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ApiEnvironment } from '../../shared/api-environment.ts';
import { BRAND } from '../../shared/brand.ts';

const root = path.join(os.homedir(), BRAND.internal.homeDirName, 'desktop-candidate');
const preference = path.join(root, 'environment');

function readSelection() {
  try {
    const match = /^(prod|test) ([a-f0-9-]{36})$/.exec(readFileSync(preference, 'utf8'));
    if (match) return { environment: match[1] as ApiEnvironment, session: match[2] };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  return { environment: 'test' as const, session: 'initial' };
}

// Injected into candidate main, sidecar and stdio MCP only. A process never
// changes environment underneath an in-flight request or Vela subprocess.
const { environment, session } = readSelection();
const home = path.join(root, environment);
export const __OPENTV_DESKTOP_ENV__ = {
  environment,
  candidate: { home, velaHome: path.join(home, 'vela', session), saveSelection },
};

function saveSelection(next: ApiEnvironment) {
  if (next !== 'prod' && next !== 'test') throw new Error('Unknown API environment');
  // Never re-open old credentials, even if a late login finishes during shutdown.
  mkdirSync(root, { recursive: true, mode: 0o700 });
  // The sidecar has stopped. Retire this session, including any interrupted
  // Vela handoffs. Never follow a linked parent into a shared account.
  for (const dir of [path.dirname(root), root, home, path.join(home, 'vela')]) {
    const entry = lstatSync(dir, { throwIfNoEntry: false });
    if (entry && !entry.isDirectory()) throw new Error('Invalid candidate account directory');
  }
  const tmp = preference + '.' + randomUUID();
  writeFileSync(tmp, next + ' ' + randomUUID(), { mode: 0o600 });
  rmSync(__OPENTV_DESKTOP_ENV__.candidate.velaHome, { recursive: true, force: true, maxRetries: 5 });
  renameSync(tmp, preference);
}
