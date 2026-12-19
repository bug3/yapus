import assert from 'node:assert/strict';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  machineRoot, machineStore, runtimePath, settingsRoot,
} from '../../../../../hooks/shared/store/layout/machine-store.ts';
import { makeTempDir } from '../../../../helpers/make-temp-dir.ts';
import { parseLayout } from '../../../../repository/store-layout/get-layout-violations.ts';
import { LAYOUT_DIRECTORY, readLayout } from '../../../../repository/store-layout/read-layout.ts';
import { type BasePaths, findReached, judgeTree } from '../../../../store/emitted/judge-tree.ts';

const { layout } = parseLayout(readLayout(LAYOUT_DIRECTORY));

const OPERATION = 'machine-store';

// The base of the roots under a Claude configuration directory.
const CLAUDE_CONFIG = 'claude-config';

interface Place {
  readonly home: string;
  readonly config: string;
  readonly roots: BasePaths;
}

// A HOME with no profile pointer, its Claude configuration .claude in it.
function makePlace(t: TestContext): Place {
  const home = makeTempDir(t);
  const config = join(home, '.claude');

  return { home, config, roots: { home, [CLAUDE_CONFIG]: config } };
}

// The judgments on a function's output and on a declared leaf appended to
// it, and the collections the leaf reaches; the output, an ancestor, reaches
// none of its own.
function judge(place: Place, output: string, leaf: string): object {
  const entries = [output, join(output, leaf)];

  return {
    judgments: judgeTree(layout, { roots: place.roots, entries }, OPERATION),
    reached: findReached(layout, { roots: place.roots, entries }),
  };
}

test('machineStore returns the store that holds the work records', (t) => {
  const place = makePlace(t);

  assert.deepEqual(judge(place, machineStore(place.home), 'projects/0a1b/work/session-1.json'), {
    judgments: [],
    reached: ['work-records'],
  });
});

test('machineRoot without a configuration returns the store of the Codex decisions', (t) => {
  const place = makePlace(t);

  assert.deepEqual(judge(place, machineRoot(place.home), 'decisions/2026-12.jsonl'), {
    judgments: [],
    reached: ['codex-decisions'],
  });
});

test('machineRoot with a configuration returns the store of the Claude decisions', (t) => {
  const place = makePlace(t);

  assert.deepEqual(
    judge(place, machineRoot(place.home, place.config), 'decisions/2026-12.jsonl'),
    { judgments: [], reached: ['claude-decisions'] },
  );
});

test('settingsRoot returns the folder of the Codex settings', (t) => {
  const place = makePlace(t);

  assert.deepEqual(judge(place, settingsRoot(place.home), 'mode.json'), {
    judgments: [],
    reached: ['codex-settings'],
  });
});

test('runtimePath returns the folder of a Codex session\'s plugin stamps', (t) => {
  const place = makePlace(t);

  assert.deepEqual(judge(place, runtimePath(place.home, 'session-1'), 'memento/active.json'), {
    judgments: [],
    reached: ['runtime-stamps'],
  });
});
