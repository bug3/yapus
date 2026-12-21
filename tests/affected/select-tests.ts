import type { Reach } from './reach/read-reach.ts';
import { isTestFile } from './reach/read-reach.ts';

// A changed path between the base and the working tree; retyped is a path
// whose type changed, such as a file that became a symbolic link.
export type Change =
  | { kind: 'edited'; path: string }
  | { kind: 'retyped'; path: string }
  | { kind: 'deleted'; path: string }
  | { kind: 'renamed'; path: string; previous: string };

// Why a change makes every test file run, as a stable id.
type ChangeReason = 'unreached' | 'kind' | 'deleted-or-renamed' | 'absent-today';

interface ChangeFallBack {
  reason: ChangeReason;
  change: Change;
}

// Why every test file runs: a change, or a selection that would hold no
// test file, which never counts as a pass.
export type FallBack = ChangeFallBack | { reason: 'empty' };

// The test files to run, sorted: the selected ones, or every test file with
// the changes that make every test file run.
export type Selection =
  | { kind: 'some'; tests: readonly string[] }
  | { kind: 'all'; tests: readonly string[]; fallBacks: readonly FallBack[] };

interface Judgment {
  tests: readonly string[];
  reasons: readonly ChangeReason[];
}

// The runner script and the dependencies of every test file.
const RUNNER_FILES: readonly string[] = ['package.json', 'package-lock.json'];
// A docs page or a rule file no test reaches selects nothing: the tests that
// list the repository, which always run, read it, and a test that builds the
// site reaches every docs page through its run-time reads.
const WAIVED_PREFIXES: readonly string[] = ['docs/', '.claude/rules/'];

// The test files a change can affect: every test file whose reach holds a
// changed file, every changed test file, and the test files of unknown
// reach; every test file when a changed file is deleted or renamed, is not
// in the tree, changes its type, is of a kind the graph does not follow, or
// is a file no test reaches outside docs/ and .claude/rules/; and every test
// file, too, when
// the selection would hold none. Pure.
export function selectTests(reach: Reach, changes: readonly Change[]): Selection {
  const judged = changes.map((change) => ({ change, ...judge(change, reach) }));
  const fallBacks = judged.flatMap(({ change, reasons }) =>
    reasons.map((reason): ChangeFallBack => ({ reason, change })));
  const unreached = fallBacks.filter(({ reason }) => reason === 'unreached');
  const isWaived = unreached.every(({ change }) => isWaivedPath(change.path));
  const kept = isWaived ? fallBacks.filter(({ reason }) => reason !== 'unreached') : fallBacks;

  if (kept.length > 0) {
    const ranked = kept.toSorted((left, right) => rankFallBack(left) - rankFallBack(right));

    return { kind: 'all', tests: reach.tests, fallBacks: ranked };
  }

  const tests = new Set([...judged.flatMap((judgment) => judgment.tests), ...reach.unknown]);

  return tests.size === 0
    ? { kind: 'all', tests: reach.tests, fallBacks: [{ reason: 'empty' }] }
    : { kind: 'some', tests: [...tests].sort() };
}

function isWaivedPath(path: string): boolean {
  return WAIVED_PREFIXES.some((prefix) => path.startsWith(prefix));
}

// The order a reader meets the fall-backs in: the file kinds, the moves and
// the paths missing from the tree, then the unreached files, docs pages and
// rule files last.
function rankFallBack({ reason, change }: ChangeFallBack): number {
  switch (reason) {
    case 'kind':
      return 0;
    case 'deleted-or-renamed':
      return 1;
    case 'absent-today':
      return 2;
    case 'unreached':
      return isWaivedPath(change.path) ? 4 : 3;
  }
}

function judge(change: Change, reach: Reach): Judgment {
  const isMoved = change.kind === 'deleted' || change.kind === 'renamed';
  const moved: readonly ChangeReason[] = isMoved ? ['deleted-or-renamed'] : [];

  if (change.kind === 'deleted') {
    return { tests: [], reasons: moved };
  }

  const fileKind = reach.kinds.get(change.path);
  const found = [...reach.reachers.get(change.path) ?? []];

  if (fileKind === undefined) {
    return { tests: [], reasons: [...moved, 'absent-today'] };
  }

  if (change.kind === 'retyped' || RUNNER_FILES.includes(change.path) || fileKind !== 'text') {
    return { tests: found, reasons: [...moved, 'kind'] };
  }

  if (isTestFile(change.path)) {
    return { tests: [change.path], reasons: moved };
  }

  return { tests: found, reasons: found.length > 0 ? moved : [...moved, 'unreached'] };
}
