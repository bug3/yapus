import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { test } from 'node:test';
import {
  writePromptFile,
} from '../../../../../../hooks/claude/delegator/afk/prompt/write-prompt-file.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

const FILE = {
  time: '2026-11-30T11:23:04.539Z',
  prompt: '/afk x',
  projectRoot: '/work/app',
  recordDirectory: '/home/p/.claude/.yapus/decisions',
};
const OWNER_ONLY = 0o600;
const PERMISSION_BITS = 0o777;

test('writes the prompt file as one JSON line under the sessions directory', (t) => {
  const dataDir = makeTempDir(t);
  const path = writePromptFile(dataDir, 's1', FILE);

  assert.equal(path, `${ dataDir }/sessions/s1_afk-prompt.json`);
  assert.equal(
    readFileSync(path, 'utf8'),
    '{"time":"2026-11-30T11:23:04.539Z","prompt":"/afk x","projectRoot":"/work/app",'
      + '"recordDirectory":"/home/p/.claude/.yapus/decisions"}\n',
  );
});

test('leaves out a record directory the hook resolved none of', (t) => {
  const path = writePromptFile(makeTempDir(t), 's1', { ...FILE, recordDirectory: undefined });

  assert.equal(
    readFileSync(path, 'utf8'),
    '{"time":"2026-11-30T11:23:04.539Z","prompt":"/afk x","projectRoot":"/work/app"}\n',
  );
});

test('keeps the prompt file to its owner and leaves no staging file', (t) => {
  const path = writePromptFile(makeTempDir(t), 's1', FILE);

  assert.equal(statSync(path).mode & PERMISSION_BITS, OWNER_ONLY);
  assert.deepEqual(readdirSync(dirname(path)), ['s1_afk-prompt.json']);
});

test('replaces an earlier prompt file of the session', (t) => {
  const dataDir = makeTempDir(t);

  writePromptFile(dataDir, 's1', FILE);
  const path = writePromptFile(dataDir, 's1', { ...FILE, prompt: '/afk off' });

  assert.match(readFileSync(path, 'utf8'), /"prompt":"\/afk off"/u);
});
