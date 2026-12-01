import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { formatRunCommand } from '../../../../hooks/shared/shell/format-run-command.ts';

const RUN_SH = join(import.meta.dirname, '..', '..', '..', '..', 'hooks', 'run.sh');

test('runs the program through the hook tree\'s runner with each word quoted', () => {
  assert.equal(
    formatRunCommand('claude/delegator/afk/record', ['/tmp/my data', 'session-1']),
    `bash ${ RUN_SH } claude/delegator/afk/record '/tmp/my data' session-1`,
  );
});
