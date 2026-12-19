import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  getActiveMarkerPath,
  getLimitRecordPath,
  getPromptPath,
  getRunIndexPath,
  getRunStatePath,
} from '../../../../../../hooks/claude/shared/afk/state/get-run-state-path.ts';

test('names the state and the prompt file of the session in the sessions directory', () => {
  assert.deepEqual(
    [getRunStatePath('/data', 's1'), getPromptPath('/data', 's1')],
    ['/data/sessions/s1/autonomia/afk.json', '/data/sessions/s1_afk-prompt.json'],
  );
});

test('names the record of the session\'s launch limit in the sessions directory', () => {
  assert.equal(
    getLimitRecordPath('/data', 's1'),
    '/data/sessions/s1/autonomia/afk-launch-limit.json',
  );
});

test('names the active marker and the run index in the data dir', () => {
  assert.deepEqual(
    [getActiveMarkerPath('/data'), getRunIndexPath('/data')],
    ['/data/afk-active', '/data/global/autonomia/afk-runs.jsonl'],
  );
});
