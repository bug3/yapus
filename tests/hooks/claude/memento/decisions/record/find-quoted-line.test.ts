import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  findQuotedLine,
} from '../../../../../../hooks/shared/decisions/find-quoted-line.ts';
import type {
  LoggedPrompt,
} from '../../../../../../hooks/shared/recall/format-recall.ts';
import {
  getHarnessDirectory,
  getSessionPath,
} from '../../../../../../hooks/shared/sessions/get-session-path.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

const SESSION = 'person-session';
const TYPED_AT = '2026-12-03T03:45:29.203Z';
// The keyboard put a no-break space (U+00A0) between "iki" and "işi".
const TYPED: LoggedPrompt = {
  time: TYPED_AT,
  prompt: 'Ama iki\u00A0işi de yapmak istiyorum.',
};

// A project whose session logged the prompts, and its root.
function makeProject(t: TestContext, prompts: readonly LoggedPrompt[]): string {
  const projectRoot = makeTempDir(t);
  const path = getSessionPath(getHarnessDirectory(projectRoot, 'claude'), SESSION, TYPED_AT);

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, prompts.map((logged) => `${ JSON.stringify(logged) }\n`).join(''));

  return projectRoot;
}

test('a quote with a plain space matches a line typed with a no-break space', (t) => {
  const projectRoot = makeProject(t, [TYPED]);

  assert.deepEqual(findQuotedLine(claudeLogs(projectRoot), SESSION, 'iki işi de yapmak'), {
    kind: 'line',
    time: TYPED_AT,
  });
});

test('a quote with a no-break space matches a line typed with a plain space', (t) => {
  const projectRoot = makeProject(t, [{ time: TYPED_AT, prompt: 'Ama iki işi de yapmak.' }]);

  assert.deepEqual(findQuotedLine(claudeLogs(projectRoot), SESSION, 'iki\u00A0işi'), {
    kind: 'line',
    time: TYPED_AT,
  });
});

test('other Unicode space separators read as plain spaces', (t) => {
  const projectRoot = makeProject(t, [
    { time: TYPED_AT, prompt: 'a\u2009b\u202Fc\u3000d' },
  ]);

  assert.deepEqual(findQuotedLine(claudeLogs(projectRoot), SESSION, 'a b c d'), {
    kind: 'line',
    time: TYPED_AT,
  });
});

test('a quote that differs from the typed line in a letter matches no line', (t) => {
  const projectRoot = makeProject(t, [TYPED]);

  assert.deepEqual(findQuotedLine(claudeLogs(projectRoot), SESSION, 'iki isi de yapmak'), {
    kind: 'failure',
    detail: 'no line the person typed in this session holds the quote "iki isi de yapmak"; '
      + 'quote the person\'s words as typed',
  });
});

function claudeLogs(projectRoot: string): string {
  return getHarnessDirectory(projectRoot, 'claude');
}
