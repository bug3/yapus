import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseHandover } from '../../../hooks/shared/afk/parse-handover.ts';
import { finishLimits } from '../../../hooks/shared/afk/finish-limits.ts';

test('keeps the established hours, command deadlines and handoff flags', () => {
  assert.deepEqual(parseHandover('/afk'), {
    kind: 'start', hours: 12, nestedSessions: true, apiSteps: 0, text: undefined,
  });
  assert.deepEqual(parseHandover('/autonomia:afk --hours 72 --no-nested --api-steps 2 do it'), {
    kind: 'start', hours: 72, nestedSessions: false, apiSteps: 2, text: 'do it',
  });
  assert.equal(parseHandover('/afk --hours 72.01')?.kind, 'failure');
  assert.equal(parseHandover('/afk --hours 0')?.kind, 'failure');
  assert.deepEqual(parseHandover('/afk undo selected'), {
    kind: 'word', word: 'undo', rest: 'selected',
  });
  assert.deepEqual(parseHandover('/afk off'), { kind: 'word', word: 'off', rest: '' });
  assert.deepEqual(finishLimits, { defaultSeconds: 600, maxSeconds: 1800, maxTotalSeconds: 1800 });
});
