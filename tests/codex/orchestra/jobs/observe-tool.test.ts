import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { runCheck } from '../../../../hooks/codex/orchestra/commands/run-check.ts';
import { localAnswer } from '../../../../hooks/codex/orchestra/jobs/observe-tool.ts';
import type { Invocation } from '../../../../hooks/codex/orchestra/register.ts';
import { readRecord } from '../../../../hooks/shared/files/read-record.ts';
import { type Lab, makeLab } from '../../fixtures/make-lab.ts';

const SECRET = ['-e', '"token"'];

function runnerRequest(lab: Lab, command: string): Invocation {
  return {
    call: 'call', args: { role: 'runner', command }, name: 'start', session: 'session',
    initial: lab.cwd, runtime: lab.root, profile: '', plugin: '', model: '', effort: '',
    mode: 'on', env: lab.env,
  };
}

test('answers no runner request locally once the parent ran its exact check', (t) => {
  const lab = makeLab(t);
  const directory = join(lab.root, 'orchestra');
  const command = [process.execPath, ...SECRET];

  runCheck(directory, command, lab);

  assert.equal(localAnswer(runnerRequest(lab, command.join(' ')), directory), undefined);
});

test('keeps the redacted excerpt of a check command for display', (t) => {
  const lab = makeLab(t);
  const directory = join(lab.root, 'orchestra');

  runCheck(directory, [process.execPath, ...SECRET], lab);

  assert.equal(readRecord(join(directory, 'check.json')).command, '[sensitive entry omitted]');
});

test('runs a check without another index of its caller', (t) => {
  const lab = makeLab(t);
  const env = { ...lab.env, GIT_INDEX_FILE: join(lab.root, 'other-index') };
  const probe = 'process.exitCode = process.env.GIT_INDEX_FILE === undefined ? 0 : 1';

  assert.equal(runCheck(join(lab.root, 'orchestra'), [process.execPath, '-e', probe],
    { cwd: lab.cwd, env }).exit, 0);
});

test('runs a check with the Git author of its caller', (t) => {
  const lab = makeLab(t);
  const env = { ...lab.env, GIT_AUTHOR_NAME: 'Caller Author' };
  const probe = 'process.exitCode = process.env.GIT_AUTHOR_NAME === "Caller Author" ? 0 : 1';

  assert.equal(runCheck(join(lab.root, 'orchestra'), [process.execPath, '-e', probe],
    { cwd: lab.cwd, env }).exit, 0);
});

test('runs no check command when its record cannot be written', (t) => {
  const lab = makeLab(t);
  const directory = join(lab.root, 'orchestra');
  const marker = join(lab.root, 'ran');

  mkdirSync(directory, { mode: 0o500 });

  assert.throws(() => runCheck(directory, [process.execPath, '-e',
    `require('node:fs').writeFileSync(${ JSON.stringify(marker) }, '')`], lab), /EACCES/);
  assert.equal(existsSync(marker), false);
});
