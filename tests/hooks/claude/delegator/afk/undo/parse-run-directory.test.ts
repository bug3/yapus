import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  getRunDirectory,
  getRunId,
} from '../../../../../../hooks/claude/delegator/afk/state/get-run-directory.ts';
import {
  parseRunDirectory,
} from '../../../../../../hooks/claude/delegator/afk/undo/parse-run-directory.ts';

const START = '2027-01-02T03:04:05.678Z';

test('reads back the run id and session id getRunDirectory names', () => {
  assert.deepEqual(
    parseRunDirectory(getRunDirectory('/work/app', 'b1cb5bea-6189', START)),
    { runId: getRunId(START), sessionId: 'b1cb5bea-6189' },
  );
});

test('gives undefined for a path of another form', () => {
  assert.deepEqual(
    [
      parseRunDirectory('/work/app/.yapus/afk/2027-01/02T03-04-05Z'),
      parseRunDirectory('/work/app/.yapus/afk/2027-1/02T03-04-05Z_a'),
      parseRunDirectory('/work/app'),
    ],
    [undefined, undefined, undefined],
  );
});
