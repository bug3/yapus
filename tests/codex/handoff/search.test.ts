import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { searchSessions } from '../../../hooks/shared/handoff/search-sessions.ts';
import { makeLab } from '../fixtures/make-lab.ts';

test('does not turn the future work list into a suspended conversation', (t) => {
  const lab = makeLab(t);

  const work = join(lab.cwd, '.yapus/memory/work');

  mkdirSync(work, { recursive: true });
  writeFileSync(join(work, 'planned.md'), 'planned');
  assert.deepEqual(searchSessions(lab.cwd, { client: 'claude', query: 'planned' }, lab.env), []);
});
