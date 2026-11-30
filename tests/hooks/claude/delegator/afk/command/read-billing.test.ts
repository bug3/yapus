import assert from 'node:assert/strict';
import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  readBilling,
} from '../../../../../../hooks/claude/delegator/afk/command/read-billing.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

const EXECUTABLE = 0o755;
const UNKNOWN = { authMethod: 'unknown', apiProvider: 'unknown' };
// The values a claude.ai subscription printed (F17), with the account's
// others beside them.
const SUBSCRIPTION = JSON.stringify({
  loggedIn: true,
  authMethod: 'claude.ai',
  apiProvider: 'firstParty',
  email: 'person@example.invalid',
  subscriptionType: 'max',
});

test('keeps the login method and the provider of claude auth status', (t) => {
  const env = makeClaudeEnv(t, `printf '%s\\n' '${ SUBSCRIPTION }'`);

  assert.deepEqual(readBilling(env), { authMethod: 'claude.ai', apiProvider: 'firstParty' });
});

test('passes the arguments auth status --json', (t) => {
  const env = makeClaudeEnv(t, 'printf \'{"authMethod":"%s","apiProvider":"%s"}\' "$1$2" "$3"');

  assert.deepEqual(readBilling(env), { authMethod: 'authstatus', apiProvider: '--json' });
});

test('reads unknown when claude fails', (t) => {
  const env = makeClaudeEnv(t, `printf '%s\\n' '${ SUBSCRIPTION }'; exit 1`);

  assert.deepEqual(readBilling(env), UNKNOWN);
});

test('reads unknown when claude prints no JSON or no such values', (t) => {
  assert.deepEqual(
    [
      readBilling(makeClaudeEnv(t, 'echo logged in')),
      readBilling(makeClaudeEnv(t, 'echo \'{"authMethod":"claude.ai"}\'')),
    ],
    [UNKNOWN, UNKNOWN],
  );
});

test('reads unknown when claude is not on PATH', (t) => {
  assert.deepEqual(readBilling({ PATH: makeTempDir(t) }), UNKNOWN);
});

// PATH holds only a claude that runs the script, so the machine's own is
// never asked.
function makeClaudeEnv(t: TestContext, script: string): NodeJS.ProcessEnv {
  const bin = makeTempDir(t);
  const claude = join(bin, 'claude');

  writeFileSync(claude, `#!/bin/sh\n${ script }\n`);
  chmodSync(claude, EXECUTABLE);

  return { PATH: `${ bin }:/usr/bin:/bin` };
}
