import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { runJob } from '../../../../../../hooks/claude/orchestra/codex/job/run-job.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

test('stops Codex and its child when the last poll is too old', async (t) => {
  const directory = makeTempDir(t);
  const bin = makeTempDir(t);
  const dataDir = makeTempDir(t);

  writeFileSync(join(bin, 'codex'), `#!${ process.execPath }
const child = require('node:child_process').spawn(process.execPath, [
  '-e', 'setTimeout(() => {}, 15000)',
]);
require('node:fs').writeFileSync('group', process.pid + ' ' + child.pid);
`, { mode: 0o700 });
  writeFileSync(join(directory, 'brief.md'), 'Look');
  writeFileSync(join(directory, 'poll'), '');
  await runJob({
    directory, dataDir, folder: directory, startedAt: Date.now(), model: 'gpt-x', effort: 'high',
    access: 'read', use: 'other',
  }, { PATH: bin }, 1000);

  const [pid, child] = readFileSync(join(directory, 'group'), 'utf8').split(' ');

  assert.match(readFileSync(join(directory, 'result.json'), 'utf8'), /"kind":"stopped"/u);
  await setTimeout(100);
  assert.throws(() => process.kill(Number(pid), 0), { code: 'ESRCH' });
  assert.throws(() => process.kill(Number(child), 0), { code: 'ESRCH' });
});
