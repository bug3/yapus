import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  getActiveMarkerPath,
  getPromptPath,
  getRunStatePath,
} from '../../../../../../hooks/claude/delegator/afk/state/get-run-state-path.ts';

test('names the state and the prompt file of the session in the sessions directory', () => {
  assert.deepEqual(
    [getRunStatePath('/data', 's1'), getPromptPath('/data', 's1')],
    ['/data/sessions/s1.afk.json', '/data/sessions/s1.afk-prompt.json'],
  );
});

test('names the active marker in the data dir', () => {
  assert.equal(getActiveMarkerPath('/data'), '/data/afk-active');
});
