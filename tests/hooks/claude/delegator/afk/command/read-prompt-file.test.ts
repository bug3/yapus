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

const FILE = {
  time: new Date().toISOString(),
  prompt: '/afk x',
  projectRoot: '/work/app',
  recordDirectory: '/home/p/.claude/.yapus/decisions',
};
const LIMIT_MS = 2000;
const SHORT_LIMIT_MS = 200;
const LATE_MS = 300;
const SECOND_MS = 1000;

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

test('removes a prompt file written over 60 seconds before and fails as with none', async (t) => {
  const dataDir = makeTempDir(t);

  writePromptFile(dataDir, 's1', { ...FILE, time: getTimeBefore(61) });

  assert.deepEqual(await readPromptFile(dataDir, 's1', SHORT_LIMIT_MS), {
    kind: 'failure',
    detail: `the prompt hook wrote no ${ getPromptPath(dataDir, 's1') } within 0.2 seconds; `
      + 'check that the delegator plugin is enabled, then type /afk again',
  });
  assert.equal(existsSync(getPromptPath(dataDir, 's1')), false);
});

test('waits past a prompt file over 60 seconds old for a new one within the limit', async (t) => {
  const dataDir = makeTempDir(t);
  const fresh = { ...FILE, prompt: '/afk fresh' };

  writePromptFile(dataDir, 's1', { ...FILE, prompt: '/afk undo', time: getTimeBefore(61) });

  const timer = setTimeout(() => writePromptFile(dataDir, 's1', fresh), LATE_MS);

  t.after(() => {
    clearTimeout(timer);
  });

  assert.deepEqual(await readPromptFile(dataDir, 's1', LIMIT_MS), { kind: 'prompt', file: fresh });
});

test('reads a prompt file with no record directory as one whose hook resolved none', async (t) => {
  const dataDir = makeTempDir(t);
  const file = { ...FILE, recordDirectory: undefined };

  writePromptFile(dataDir, 's1', file);

  assert.deepEqual(await readPromptFile(dataDir, 's1', LIMIT_MS), { kind: 'prompt', file });
});

test('fails on a prompt file whose record directory is not a string and removes it', async (t) => {
  const dataDir = makeTempDir(t);
  const path = getPromptPath(dataDir, 's1');

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify({ ...FILE, recordDirectory: 3 }));

  assert.deepEqual(await readPromptFile(dataDir, 's1', LIMIT_MS), {
    kind: 'failure',
    detail: `${ path } is not a prompt file; type /afk again`,
  });
  assert.equal(existsSync(path), false);
});

test('reads a prompt file written 59 seconds before', async (t) => {
  const dataDir = makeTempDir(t);
  const file = { ...FILE, time: getTimeBefore(59) };

  writePromptFile(dataDir, 's1', file);

  assert.deepEqual(await readPromptFile(dataDir, 's1', LIMIT_MS), { kind: 'prompt', file });
});

test('fails on a prompt file with a time it cannot read and removes it', async (t) => {
  const dataDir = makeTempDir(t);
  const path = getPromptPath(dataDir, 's1');

  writePromptFile(dataDir, 's1', { ...FILE, time: 'yesterday' });

  assert.deepEqual(await readPromptFile(dataDir, 's1', LIMIT_MS), {
    kind: 'failure',
    detail: `${ path } is not a prompt file; type /afk again`,
  });
  assert.equal(existsSync(path), false);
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

test('reads a prompt file with a work root', async (t) => {
  const dataDir = makeTempDir(t);
  const file = { ...FILE, workRoot: '/work/app-wt' };

  writePromptFile(dataDir, 's1', file);

  assert.deepEqual(await readPromptFile(dataDir, 's1', LIMIT_MS), { kind: 'prompt', file });
});

test('fails on a prompt file whose work root is relative or not a string', async (t) => {
  const dataDir = makeTempDir(t);
  const path = getPromptPath(dataDir, 's1');
  const failure = { kind: 'failure', detail: `${ path } is not a prompt file; type /afk again` };
  const reads = [];

  mkdirSync(dirname(path), { recursive: true });

  for (const workRoot of ['work/app-wt', 3]) {
    writeFileSync(path, JSON.stringify({ ...FILE, workRoot }));
    reads.push(await readPromptFile(dataDir, 's1', LIMIT_MS));
  }

  assert.deepEqual(reads, [failure, failure]);
  assert.equal(existsSync(path), false);
});

function getTimeBefore(seconds: number): string {
  return new Date(Date.now() - seconds * SECOND_MS).toISOString();
}
