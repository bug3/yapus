import { spawnSync } from 'node:child_process';
import { isRecord } from '../../../../shared/is-record.ts';
import type { Billing } from '../../../shared/afk/state/read-run-state.ts';

const AUTH_STATUS = ['auth', 'status', '--json'];
const TIMEOUT_MS = 10000;

// Read when claude cannot tell: the guard counts every value but the
// subscription's as billed, so nested sessions are then skipped.
export const UNKNOWN_BILLING: Billing = { authMethod: 'unknown', apiProvider: 'unknown' };

// The two values of claude auth status --json that tell a subscription from a
// billed login; the account's other values are not kept. When claude is
// missing, fails, runs past its limit or prints no such values, both read
// unknown.
export function readBilling(env: NodeJS.ProcessEnv): Billing {
  const run = spawnSync('claude', AUTH_STATUS, { encoding: 'utf8', env, timeout: TIMEOUT_MS });

  if (run.error !== undefined || run.status !== 0) {
    return UNKNOWN_BILLING;
  }

  let status: unknown;

  try {
    status = JSON.parse(run.stdout);
  } catch {
    return UNKNOWN_BILLING;
  }

  if (!isRecord(status)) {
    return UNKNOWN_BILLING;
  }

  const { authMethod, apiProvider } = status;

  return typeof authMethod === 'string' && typeof apiProvider === 'string'
    ? { authMethod, apiProvider }
    : UNKNOWN_BILLING;
}
