import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { test } from 'node:test';
import {
  readPromptFile,
} from '../../../../../../hooks/claude/delegator/afk/command/read-prompt-file.ts';
import {
  writePromptFile,
} from '../../../../../../hooks/claude/delegator/afk/prompt/write-prompt-file.ts';
import {
  getPromptPath,
} from '../../../../../../hooks/claude/delegator/afk/state/get-run-state-path.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

const FILE = { time: '2026-11-30T11:23:04.539Z', prompt: '/afk x', projectRoot: '/work/app' };
const LIMIT_MS = 2000;
const SHORT_LIMIT_MS = 200;
const LATE_MS = 300;

test('reads the prompt file and removes it', async (t) => {
  const dataDir = makeTempDir(t);

  writePromptFile(dataDir, 's1', FILE);

  assert.deepEqual(await readPromptFile(dataDir, 's1', LIMIT_MS), { kind: 'prompt', file: FILE });
  assert.equal(existsSync(getPromptPath(dataDir, 's1')), false);
});

test('waits for a prompt file written within the limit', async (t) => {
  const dataDir = makeTempDir(t);
  const timer = setTimeout(() => writePromptFile(dataDir, 's1', FILE), LATE_MS);

  t.after(() => {
    clearTimeout(timer);
  });

  assert.deepEqual(await readPromptFile(dataDir, 's1', LIMIT_MS), { kind: 'prompt', file: FILE });
});

test('fails naming the file when none comes within the limit', async (t) => {
  const dataDir = makeTempDir(t);

  assert.deepEqual(await readPromptFile(dataDir, 's1', SHORT_LIMIT_MS), {
    kind: 'failure',
    detail: `the prompt hook wrote no ${ getPromptPath(dataDir, 's1') } within 0.2 seconds; `
      + 'check that the delegator plugin is enabled, then type /afk again',
  });
});

test('fails on a prompt file with a relative project directory and removes it', async (t) => {
  const dataDir = makeTempDir(t);
  const path = getPromptPath(dataDir, 's1');

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify({ ...FILE, projectRoot: 'work/app' }));

  assert.deepEqual(await readPromptFile(dataDir, 's1', LIMIT_MS), {
    kind: 'failure',
    detail: `${ path } is not a prompt file; type /afk again`,
  });
  assert.equal(existsSync(path), false);
});
