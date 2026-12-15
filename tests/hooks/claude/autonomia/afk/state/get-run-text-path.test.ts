import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  getRunTextPath,
} from '../../../../../../hooks/claude/autonomia/afk/state/get-run-text-path.ts';

test('names run.md in the run directory as the caller gives it', () => {
  assert.equal(getRunTextPath('.yapus/afk/runs/a1'), '.yapus/afk/runs/a1/run.md');
  assert.equal(getRunTextPath('/root/.yapus/afk/runs/a1/'), '/root/.yapus/afk/runs/a1/run.md');
});
