import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  appendDecisionRow,
} from '../../../../../../hooks/shared/decisions/append-decision-row.ts';
import type {
  RestorePoint,
} from '../../../../../../hooks/claude/autonomia/afk/report/get-report-facts.ts';
import {
  writeReport,
} from '../../../../../../hooks/claude/autonomia/afk/report/write-report.ts';
import {
  STATE_TREE,
} from '../../../../../../hooks/claude/autonomia/afk/command/start-run.ts';
import {
  getTreeStamp,
} from '../../../../../../hooks/shared/afk/restore/get-tree-stamp.ts';
import type {
  RunState,
} from '../../../../../../hooks/claude/shared/afk/state/read-run-state.ts';
import type {
  BackupRow,
} from '../../../../../../hooks/claude/autonomia/afk/state/run-row-kinds.ts';
import {
  recordAgentRow,
} from '../../../../../../hooks/claude/orchestra/record-agent-row.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { runGit } from '../../../../../helpers/run-git.ts';
import {
  recordRestorePoint,
} from '../../../../../../hooks/shared/afk/restore/record-restore-point.ts';
import { type AfkRun, makeAfkRun } from '../../../shared/afk/helpers/make-afk-run.ts';
import { addLandingWorktree } from '../helpers/make-landing-run.ts';
import { getRunName } from '../../../../../../hooks/shared/afk/get-run-directory.ts';
import { hashText } from '../../../../../../hooks/shared/files/hash-text.ts';

const MAX_HEAD_LINES = 16;
const MASTER_PLAN = '2026-12/work';
const LANDING = 'feat/landing';
// A branch that exists at the handover, checked out nowhere.
const OLD = 'feat/old';
// A branch the work root switches to after the handover, beside a named one.
const WORK = 'feat/a';
// The fence counts of a finish list with no fence.
const NO_FENCES = 'Fences where git shows a change: 0 of 0 checked.';
const MODEL_ROW_TIME = '2026-12-01T10:00:00.000Z';
const EMAIL = 'person@example.invalid';
// The starts of the head's lines on the sub-plan branches.
const SUB_PLAN_LINES = ['- Push', '- Merge', '- Waits', '- Sub-plan branches'];
// The note the first line ends with in a run whose finish.json names no goal.
const NOT_VERIFIED = '; a goal of the handover is not verified';
const MOVED_COMMITS_LABEL = '- Commits on every branch moved since the handover, information '
  + 'only, each counted once, other work\'s commits included: ';
// The starts of the head's lines on the goals, the direction, the launches
// and the weekly limit, right after the first.
const RUN_LINES = ['- Goals', '- Goal ', '- Direction', '- Launches', '- Weekly limit'];
// Claude Code names a project's transcript directory after its path, each
// character but a letter or a digit read as '-'.
const NOT_ALPHANUMERIC = /[^a-zA-Z0-9]/gu;

const FINISH = {
  items: [
    {
      id: 'F1', text: 'the tests pass', criterion: 'A1',
      check: { kind: 'command', command: 'npm test', limitSeconds: 600 },
    },
    { id: 'F2', text: 'the parser reads `a`', check: { kind: 'review', paths: ['src/**'] } },
    {
      id: 'F3', text: 'the release is out',
      check: { kind: 'command', command: 'npm view x', limitSeconds: 60 },
    },
  ],
  fences: [
    { text: 'leave the docs alone', paths: ['docs/**'] },
    { text: 'leave the legacy code alone', paths: ['src/legacy'] },
    { text: 'leave the API alone', paths: [] },
  ],
};
const GOALS = [
  { id: 'G1', text: 'the help names the new option' },
  { id: 'G2', text: 'the old option still works' },
];
const RESULTS = {
  checkedAt: '2026-11-30T20:00:00.000Z',
  stamp: 'stamp',
  items: [
    { id: 'F1', outcome: 'pass', exitCode: 0, tail: 'ok' },
    { id: 'F2', outcome: 'fail', exitCode: 1, tail: 'no' },
    { id: 'F3', outcome: 'held' },
  ],
};
const ROWS = [
  { n: 1, time: 't', kind: 'revision', hash: 'h0', reason: 'the first list' },
  {
    n: 2, time: 't', kind: 'decision', source: 'recommendation', subject: 'cache',
    choice: 'keep it in memory', reason: 'no store', wayBack: 'revert abc', publicInterface: false,
  },
  { n: 3, time: 't', kind: 'question', text: 'which flag?', options: ['a', 'b'] },
  {
    n: 4, time: 't', kind: 'decision', source: 'plan', question: 3, subject: 'flag name',
    choice: '--fast', reason: 'the plan names it', wayBack: 'rename it', publicInterface: true,
  },
  {
    n: 5, time: 't', kind: 'skip', guard: 'others', command: 'git push origin main',
    reason: 'a push leaves the machine',
  },
  {
    n: 6, time: 't', kind: 'refuse', guard: 'no-backup', cause: 'size', command: 'rm -rf big',
    reason: 'copies over 100 MB',
  },
  { n: 7, time: 't', kind: 'hold', item: 'F3', row: 5 },
  {
    n: 8, time: 't', kind: 'backup', original: '/tmp/a.txt', copy: '/run/backups/tmp/a.txt',
    bytes: 12,
  },
  { n: 9, time: 't', kind: 'revision', hash: 'h1', reason: 'F4 had no command' },
  {
    n: 10, time: 't', kind: 'refuse', guard: 'no-backup', cause: 'not-literal', command: 'rm "$X"',
    reason: 'retry with literal paths',
  },
];

interface Scene {
  readonly run: AfkRun;
  readonly state: RunState;
  readonly restorePoint: RestorePoint;
}

test('writes every fact of the run equal to the git output and the rows it comes from', (t) => {
  const { run, state, restorePoint } = makeScene(t);
  const root = run.projectRoot;
  const report = writeReport(state, restorePoint, process.env);
  const text = readFileSync(report.path, 'utf8');
  const commits = runGit(['log', '--format=- `%h` %s', `${ restorePoint.commit }..HEAD`], root)
    .trimEnd();
  const docs = runGit(['ls-files', '--others', '--exclude-standard', 'docs'], root).trim();
  const cache = getCacheBackup(run, state);

  assert.deepEqual(
    [
      report.path,
      getSection(text, 'Commits since the handover'),
      getSection(text, 'Fences'),
      getSection(text, 'Finish items'),
      getSection(text, 'Backups'),
      getSection(text, 'Held items'),
      getSection(text, 'Restore point'),
    ],
    [
      join(state.runDirectory, 'return.md'),
      commits,
      [
        `- leave the docs alone (\`docs/**\`): git shows a change in \`${ docs }\`.`,
        '- leave the legacy code alone (`src/legacy`): git shows no change. '
          + 'Backed up before a delete or an overwrite: `src/legacy/cache.tmp`.',
        '- leave the API alone: not checked, it names no path.',
      ].join('\n'),
      [
        'Finish check of 2026-11-30T20:00:00.000Z:',
        '',
        '- F1, pass, exit 0: the tests pass',
        '- F2, fail, exit 1: the parser reads `a`',
        '- F3, held: the release is out',
      ].join('\n'),
      [
        '- `/tmp/a.txt` to `/run/backups/tmp/a.txt`, 12 bytes.',
        `- \`${ cache.original }\` to \`${ cache.copy }\`, 3 bytes.`,
      ].join('\n'),
      '- F3, held on row 5, others.',
      [
        `- Index: \`refs/yapus/afk/${ state.runId }/index\``,
        `- Working tree: \`refs/yapus/afk/${ state.runId }/working-tree\``,
        `- Branch checked out at the handover: \`refs/yapus/afk/${ state.runId }/${
          restorePoint.branch?.slice('refs/'.length) ?? '' }\``,
        `- Other copies: 1, under \`refs/yapus/afk/${ state.runId }/\`.`,
      ].join('\n'),
    ],
  );
});

test('shows the revisions first, then the decisions by row, public interface first', (t) => {
  const { state, restorePoint } = makeScene(t);
  const text = readFileSync(writeReport(state, restorePoint, process.env).path, 'utf8');
  const headings = text.split('\n').filter((line) => line.startsWith('## '));

  assert.deepEqual(
    [
      headings.slice(0, 2),
      getSection(text, 'Finish list revisions'),
      getSection(text, 'Decisions taken in your place'),
    ],
    [
      ['## Finish list revisions', '## Decisions taken in your place'],
      '- Revision 0, row 1: the first list\n- Revision 1, row 9: F4 had no command',
      [
        '- Decision 4, flag name: --fast',
        '  - Question, row 3: which flag?',
        '  - Changes a public interface.',
        '  - Source: plan.',
        '  - Your decision record: 2026-12:2.',
        '  - Reason: the plan names it',
        '  - Way back: rename it',
        '- Decision 2, cache: keep it in memory',
        '  - Source: recommendation, without precedent.',
        '  - Your decision record: not written.',
        '  - Reason: no store',
        '  - Way back: revert abc',
      ].join('\n'),
    ],
  );
});

test('orders the decisions public interface first, then those without precedent', (t) => {
  const run = makeAfkRun(t);
  const decision = {
    time: 't', kind: 'decision', subject: 's', choice: 'c', reason: 'r', wayBack: 'w',
    publicInterface: false,
  };

  writeRecordRows(run.state, [
    { ...decision, n: 1, source: 'plan' },
    { ...decision, n: 2, source: 'precedent', precedents: ['2026-11:3'] },
    { ...decision, n: 3, source: 'recommendation' },
    { ...decision, n: 4, source: 'project', publicInterface: true },
    { ...decision, n: 5, source: 'recommendation' },
    { ...decision, n: 6, source: 'project' },
    { ...decision, n: 7, source: 'agreement' },
  ]);

  assert.deepEqual(
    getSection(
      readFileSync(writeReport(run.state, getRestorePoint(run), process.env).path, 'utf8'),
      'Decisions taken in your place',
    ).split('\n').filter((line) => line.startsWith('- ')),
    [
      '- Decision 4, s: c',
      '- Decision 3, s: c',
      '- Decision 5, s: c',
      '- Decision 1, s: c',
      '- Decision 2, s: c',
      '- Decision 6, s: c',
      '- Decision 7, s: c',
    ],
  );
});

test('names the agreement as the source of a decision taken from it', (t) => {
  const run = makeAfkRun(t);
  const decision = {
    n: 1, time: 't', kind: 'decision', source: 'agreement', subject: 'cache',
    choice: 'memory', reason: 'agreement.md P3', wayBack: 'revert', publicInterface: false,
  };

  writeRecordRows(run.state, [decision]);

  assert.equal(
    getSection(
      readFileSync(writeReport(run.state, getRestorePoint(run), process.env).path, 'utf8'),
      'Decisions taken in your place',
    ).split('\n')[1],
    '  - Source: agreement.',
  );
});

test('names the past decisions a decision followed by their ids', (t) => {
  const run = makeAfkRun(t);
  const decision = {
    n: 1, time: 't', kind: 'decision', source: 'precedent',
    precedents: ['2026-11:3', '2026-12:1'], subject: 'cache', choice: 'memory',
    reason: 'as before', wayBack: 'revert', publicInterface: false,
  };

  writeRecordRows(run.state, [decision]);

  assert.equal(
    getSection(
      readFileSync(writeReport(run.state, getRestorePoint(run), process.env).path, 'utf8'),
      'Decisions taken in your place',
    ).split('\n')[1],
    '  - Source: precedent, 2026-11:3, 2026-12:1.',
  );
});

test('says so when the question row a decision names is not one of the record', (t) => {
  const run = makeAfkRun(t);
  const decision = {
    n: 2, time: 't', kind: 'decision', source: 'plan', question: 1, subject: 's', choice: 'c',
    reason: 'r', wayBack: 'w', publicInterface: false,
  };

  writeRecordRows(run.state, [
    { n: 1, time: 't', kind: 'revision', hash: 'h', reason: 'r' },
    decision,
  ]);

  assert.equal(
    getSection(
      readFileSync(writeReport(run.state, getRestorePoint(run), process.env).path, 'utf8'),
      'Decisions taken in your place',
    ).split('\n')[1],
    '  - Question, row 1: not a question row of the record.',
  );
});

test('takes the record ids of the run\'s own decisions alone', (t) => {
  const run = makeAfkRun(t);
  const { state } = run;
  const decision = {
    n: 1, time: 't', kind: 'decision', source: 'plan', subject: 's', choice: 'c', reason: 'r',
    wayBack: 'w', publicInterface: false,
  };
  const restorePoint = getRestorePoint(run);
  const getRecordLine = (): string | undefined => getSection(
    readFileSync(writeReport(state, restorePoint, process.env).path, 'utf8'),
    'Decisions taken in your place',
  ).split('\n')[2];

  writeRecordRows(state, [decision]);
  writeModelRow(state, 1, { run: 'other-run' });
  writeModelRow(state, 1, { project: '/other/project' });
  const before = getRecordLine();

  writeModelRow(state, 1);

  assert.deepEqual(
    [before, getRecordLine()],
    ['  - Your decision record: not written.', '  - Your decision record: 2026-12:3.'],
  );
});

test('says once why the person\'s decision record was not read', (t) => {
  const run = makeAfkRun(t);
  const state = { ...run.state, recordDirectory: undefined };
  const decision = {
    n: 1, time: 't', kind: 'decision', source: 'plan', subject: 's', choice: 'c', reason: 'r',
    wayBack: 'w', publicInterface: false,
  };

  writeRecordRows(state, [decision, { ...decision, n: 2 }]);

  assert.deepEqual(
    getSection(readFileSync(writeReport(state, getRestorePoint(run), process.env).path, 'utf8'),
      'Decisions taken in your place'),
    [
      'Your decision record was not read: the run names no decision record directory.',
      '',
      '- Decision 1, s: c',
      '  - Source: plan.',
      '  - Reason: r',
      '  - Way back: w',
      '- Decision 2, s: c',
      '  - Source: plan.',
      '  - Reason: r',
      '  - Way back: w',
    ].join('\n'),
  );
});

test('lists no section for a proposal row of an older run and counts it unread', (t) => {
  const run = makeAfkRun(t);
  const restorePoint = getRestorePoint(run);

  writeRecordRows(run.state, [
    { n: 1, time: 't', kind: 'proposal', rule: 'r', scope: 'all', reason: 'w' },
  ]);

  const report = writeReport(run.state, restorePoint, process.env);
  const text = readFileSync(report.path, 'utf8');

  assert.deepEqual(
    [
      text.split('\n').filter((line) => line.startsWith('## Proposed')),
      report.head.split('\n').find((line) => line.startsWith('- Unread')),
    ],
    [[], '- Unread lines of record.jsonl: 1.'],
  );
});

test('lists each skipped step and size refusal with its command, not a retry', (t) => {
  const { state, restorePoint } = makeScene(t);
  const text = readFileSync(writeReport(state, restorePoint, process.env).path, 'utf8');

  assert.equal(
    getSection(text, 'Skipped steps'),
    [
      '- Row 5, others: a push leaves the machine',
      '',
      '  ```',
      '  git push origin main',
      '  ```',
      '- Row 6, no-backup (size): copies over 100 MB',
      '',
      '  ```',
      '  rm -rf big',
      '  ```',
    ].join('\n'),
  );
});

test('lists each API step let through with its command right before the skipped steps', (t) => {
  const run = makeAfkRun(t);
  const restorePoint = getRestorePoint(run);

  writeRecordRows(run.state, [
    { n: 1, time: 't', kind: 'api-step', command: 'ANTHROPIC_API_KEY=x node a.js' },
    { n: 2, time: 't', kind: 'skip', guard: 'others', command: 'git push', reason: 'r' },
    { n: 3, time: 't', kind: 'api-step', command: 'node b.js --with-api-key' },
  ]);

  const text = readFileSync(writeReport(run.state, restorePoint, process.env).path, 'utf8');
  const headings = text.split('\n').filter((line) => line.startsWith('## '));

  assert.deepEqual(
    [
      headings.slice(headings.indexOf('## Held items') + 1, headings.indexOf('## Fences')),
      getSection(text, 'API steps let through'),
    ],
    [
      ['## API steps let through', '## Skipped steps'],
      [
        '- Row 1:',
        '',
        '  ```',
        '  ANTHROPIC_API_KEY=x node a.js',
        '  ```',
        '- Row 3:',
        '',
        '  ```',
        '  node b.js --with-api-key',
        '  ```',
      ].join('\n'),
    ],
  );
});

test('gives a head of at most 16 lines that opens the report, outcome and counts first', (t) => {
  const { run, state, restorePoint } = makeScene(t);
  const report = writeReport(state, restorePoint, process.env);
  const text = readFileSync(report.path, 'utf8');
  const head = report.head.trimEnd().split('\n');

  assert.deepEqual(
    [
      head.length <= MAX_HEAD_LINES,
      text.startsWith(`# ${ report.head.trimEnd() }\n\n## `),
      head,
    ],
    [
      true,
      true,
      [
        `afk run ${ state.runId }: time limit, no final check ran; the last check, at `
          + '2026-11-30T20:00:00Z, found 1 pass, 1 held, 1 fail of 3 finish items'
          + `${ NOT_VERIFIED }.`,
        '- Goals not verified: finish.json names no goal.',
        '- Direction: no row.',
        '- Launches by agent type since the handover: none.',
        '- Weekly limit: not read at the start: no reading is recorded; not read at the end: no '
          + 'reading is recorded; other sessions spend it too.',
        '- Finish list revisions after the first: 1.',
        '- Decisions taken in your place: 2, 1 changing a public interface, 1 without precedent.',
        '- Answer by number: `<n> ok` confirms a decision, `<n> -> <choice>` corrects it.',
        '- Held items: 1. Skipped steps: 2. Backups: 2.',
        '- Commits since the handover: 2. Fences where git shows a change: 1 of 2 checked, 1 not checked.',
        '- Unread lines of record.jsonl: 1.',
        `- Push and pull request: \`git push -u origin ${ getBranch(run) } && gh pr create --fill\``,
        `- Merge, once the checks pass: \`gh pr merge ${ getBranch(run) }\``,
        `- Undo: \`/afk undo ${ getRunName(state.runDirectory) }\``,
        `- Report: \`${ report.path }\``,
      ],
    ],
  );
});

test('gives the answer line when the run took a decision, not for a proposal row', (t) => {
  const run = makeAfkRun(t);
  const restorePoint = getRestorePoint(run);
  const proposal = { n: 1, time: 't', kind: 'proposal', rule: 'r', scope: 'all', reason: 'w' };
  const getAnswerLine = (): string | undefined => writeReport(run.state, restorePoint, process.env)
    .head.split('\n').find((line) => line.startsWith('- Answer'));

  writeRecordRows(run.state, [proposal]);

  const before = getAnswerLine();

  writeRecordRows(run.state, [proposal, {
    n: 2, time: 't', kind: 'decision', source: 'plan', subject: 's', choice: 'c',
    reason: 'r', wayBack: 'w', publicInterface: false,
  }]);

  assert.deepEqual(
    [before, getAnswerLine()],
    [
      undefined,
      '- Answer by number: `<n> ok` confirms a decision, `<n> -> <choice>` corrects it.',
    ],
  );
});

test('counts and lists the held items of the last finish check, not the hold rows', (t) => {
  const run = makeAfkRun(t);
  const restorePoint = getRestorePoint(run);
  const rows = [
    { n: 1, time: 't', kind: 'skip', guard: 'others', command: 'git push', reason: 'r' },
    { n: 2, time: 't', kind: 'skip', guard: 'others', command: 'gh pr create', reason: 'r' },
    { n: 3, time: 't', kind: 'hold', item: 'F1', row: 1 },
    { n: 4, time: 't', kind: 'hold', item: 'F3', row: 1 },
    { n: 5, time: 't', kind: 'hold', item: 'F3', row: 2 },
  ];
  const getHeld = (): (string | undefined)[] => {
    const report = writeReport(run.state, restorePoint, process.env);

    return [
      report.head.split('\n').find((line) => line.startsWith('- Held items')),
      getSection(readFileSync(report.path, 'utf8'), 'Held items'),
    ];
  };

  writeFileSync(
    join(run.state.runDirectory, 'record.jsonl'),
    `${ rows.map((row) => JSON.stringify(row)).join('\n') }\n`,
  );
  const before = getHeld();

  writeFileSync(join(run.state.runDirectory, 'finish-results.json'), JSON.stringify(RESULTS));

  assert.deepEqual(
    [before, getHeld()],
    [
      ['- Held items: 0. Skipped steps: 2. Backups: 0.', 'None.'],
      ['- Held items: 1. Skipped steps: 2. Backups: 0.', '- F3, held on row 2, others.'],
    ],
  );
});

test(
  'counts asked items apart from passed ones and lists each ask first with its items and question',
  (t) => {
    const run = makeAfkRun(t);
    const restorePoint = getRestorePoint(run);

    writeFileSync(join(run.state.runDirectory, 'finish.json'), JSON.stringify(FINISH));
    // The check found F2 failing; the asks came after it, the first ended by a
    // reply, and a held item stays held under an ask.
    writeFileSync(join(run.state.runDirectory, 'finish-results.json'), JSON.stringify(RESULTS));
    writeRecordRows(run.state, [
      {
        n: 1, time: 't', kind: 'ask', items: ['F2'], question: 'old?', reason: 'r', source: 'plan',
      },
      { n: 2, time: 't', kind: 'reply' },
      {
        n: 3, time: 't', kind: 'ask', items: ['F2'], question: 'which README sentence?',
        reason: 'the plan leaves it to the person', source: 'plan',
      },
      {
        n: 4, time: 't', kind: 'ask', items: ['F2', 'F3'], question: 'may I publish?',
        reason: 'no token',
      },
    ]);

    const report = writeReport(run.state, restorePoint, process.env);
    const text = readFileSync(report.path, 'utf8');

    assert.deepEqual(
      [
        dropRunLines(report.head).slice(0, 3),
        text.split('\n').find((line) => line.startsWith('## ')),
        getSection(text, 'Asked items'),
        getSection(text, 'Finish items'),
      ],
      [
        [
          `afk run ${ run.state.runId }: running, 1 asked, 1 pass, 1 held of 3 finish items${
            NOT_VERIFIED }.`,
          '- Asked, F2: which README sentence? (row 3, plan)',
          '- Asked, F2, F3: may I publish? (row 4, the run\'s own finding)',
        ],
        '## Asked items',
        [
          '- Row 3, F2: which README sentence?',
          '  - Source: plan.',
          '  - Reason: the plan leaves it to the person',
          '- Row 4, F2, F3: may I publish?',
          '  - Source: the run\'s own finding.',
          '  - Reason: no token',
        ].join('\n'),
        [
          'Finish check of 2026-11-30T20:00:00.000Z:',
          '',
          '- F1, pass, exit 0: the tests pass',
          '- F2, asked, exit 1: the parser reads `a`',
          '- F3, held: the release is out',
        ].join('\n'),
      ],
    );
  },
);

test(
  'lists the ask behind an item still counted asked after a reply, at a time-limit end',
  (t) => {
    const run = makeAfkRun(t);
    const restorePoint = getRestorePoint(run);
    const state: RunState = {
      ...run.state,
      endedAt: new Date().toISOString(),
      endReason: 'time-limit',
    };
    const ask = { kind: 'ask', reason: 'the plan leaves it to the person', source: 'plan' };

    writeFileSync(join(state.runDirectory, 'finish.json'), JSON.stringify(FINISH));
    writeFileSync(join(state.runDirectory, 'finish-results.json'), JSON.stringify({
      ...RESULTS,
      items: [RESULTS.items[0], { id: 'F2', outcome: 'asked', exitCode: 1 }, RESULTS.items[2]],
    }));
    // The check of 20:00 found F2 asked under row 2, which replaced row 1; row
    // 3 came after the check, and the person's line ended every ask.
    writeRecordRows(state, [
      { ...ask, n: 1, time: '2026-11-30T19:00:00.000Z', items: ['F2'], question: 'old?' },
      {
        ...ask, n: 2, time: '2026-11-30T19:30:00.000Z', items: ['F2', 'F3'],
        question: 'which README sentence?',
      },
      { ...ask, n: 3, time: '2026-11-30T21:00:00.000Z', items: ['F2'], question: 'late?' },
      { n: 4, time: '2026-11-30T22:00:00.000Z', kind: 'reply' },
    ]);

    const report = writeReport(state, restorePoint, process.env);
    const text = readFileSync(report.path, 'utf8');

    assert.deepEqual(
      [dropRunLines(report.head).slice(0, 3), getSection(text, 'Asked items')],
      [
        [
          `afk run ${ state.runId }: time limit, no final check ran; the last check, at `
            + `2026-11-30T20:00:00Z, found 1 asked, 1 pass, 1 held of 3 finish items${
              NOT_VERIFIED }.`,
          '- Asked, F2, F3: which README sentence? (row 2, plan)',
          '- Finish list revisions after the first: 0.',
        ],
        [
          '- Row 2, F2, F3: which README sentence?',
          '  - Source: plan.',
          '  - Reason: the plan leaves it to the person',
        ].join('\n'),
      ],
    );
  },
);

test(
  'lists the ask a check read, recorded after its start, behind an item asked after a reply',
  (t) => {
    const run = makeAfkRun(t);
    const restorePoint = getRestorePoint(run);

    writeFileSync(join(run.state.runDirectory, 'finish.json'), JSON.stringify(FINISH));
    writeFileSync(join(run.state.runDirectory, 'finish-results.json'), JSON.stringify({
      ...RESULTS,
      lastRow: 1,
      items: [RESULTS.items[0], { id: 'F2', outcome: 'asked', exitCode: 1 }, RESULTS.items[2]],
    }));
    // The check of 20:00 waited for its lock while row 1 was recorded, read
    // it and found F2 asked under it; the person's line then ended the ask.
    writeRecordRows(run.state, [
      {
        n: 1, time: '2026-11-30T20:00:30.000Z', kind: 'ask', items: ['F2'],
        question: 'which README sentence?', reason: 'r', source: 'plan',
      },
      { n: 2, time: '2026-11-30T21:00:00.000Z', kind: 'reply' },
    ]);

    const report = writeReport(run.state, restorePoint, process.env);

    assert.deepEqual(dropRunLines(report.head).slice(0, 2), [
      `afk run ${ run.state.runId }: running, 1 asked, 1 pass, 1 held of 3 finish items${
        NOT_VERIFIED }.`,
      '- Asked, F2: which README sentence? (row 1, plan)',
    ]);
  },
);

test('lists no ask whose items all pass, at a finished end', (t) => {
  const run = makeAfkRun(t);
  const restorePoint = getRestorePoint(run);
  const state: RunState = {
    ...run.state,
    endedAt: new Date().toISOString(),
    endReason: 'finished',
  };

  writeFileSync(join(state.runDirectory, 'finish.json'), JSON.stringify(FINISH));
  writeFileSync(join(state.runDirectory, 'finish-results.json'), JSON.stringify({
    ...RESULTS,
    items: [RESULTS.items[0], { id: 'F2', outcome: 'pass', exitCode: 0 }, RESULTS.items[2]],
  }));
  // The run asked on F2, then passed it itself; no reply ended the ask.
  writeRecordRows(state, [
    {
      n: 1, time: '2026-11-30T19:00:00.000Z', kind: 'ask', items: ['F2'],
      question: 'may I bump the major version?', reason: 'r',
    },
  ]);

  const report = writeReport(state, restorePoint, process.env);

  assert.deepEqual(
    [
      dropRunLines(report.head).slice(0, 2),
      readFileSync(report.path, 'utf8').includes('## Asked items'),
    ],
    [
      [
        `afk run ${ state.runId }: finished, 2 pass, 1 held of 3 finish items${ NOT_VERIFIED }.`,
        '- Finish list revisions after the first: 0.',
      ],
      false,
    ],
  );
});

test('lists no ask whose items are all held, at a held end', (t) => {
  const run = makeAfkRun(t);
  const restorePoint = getRestorePoint(run);
  const state: RunState = { ...run.state, endedAt: new Date().toISOString(), endReason: 'held' };

  writeFileSync(join(state.runDirectory, 'finish.json'), JSON.stringify(FINISH));
  writeFileSync(join(state.runDirectory, 'finish-results.json'), JSON.stringify({
    ...RESULTS,
    items: [RESULTS.items[0], { id: 'F2', outcome: 'held' }, RESULTS.items[2]],
  }));
  // The run asked on F2, then held it; no reply ended the ask.
  writeRecordRows(state, [
    {
      n: 1, time: '2026-11-30T19:00:00.000Z', kind: 'ask', items: ['F2'],
      question: 'which README sentence?', reason: 'r', source: 'plan',
    },
  ]);

  const report = writeReport(state, restorePoint, process.env);

  assert.deepEqual(
    [
      dropRunLines(report.head).slice(0, 2),
      readFileSync(report.path, 'utf8').includes('## Asked items'),
    ],
    [
      [
        `afk run ${ state.runId }: held, 1 pass, 2 held of 3 finish items${ NOT_VERIFIED }.`,
        '- Finish list revisions after the first: 0.',
      ],
      false,
    ],
  );
});

test('says no final check ran when its results cannot be read, at a time-limit end', (t) => {
  const run = makeAfkRun(t);
  const restorePoint = getRestorePoint(run);
  const state: RunState = {
    ...run.state,
    endedAt: new Date().toISOString(),
    endReason: 'time-limit',
  };

  writeFileSync(join(state.runDirectory, 'finish.json'), JSON.stringify(FINISH));
  writeFileSync(join(state.runDirectory, 'finish-results.json'), '{');

  const report = writeReport(state, restorePoint, process.env);

  assert.equal(
    report.head.split('\n')[0],
    `afk run ${ state.runId }: time limit, no final check ran; `
      + `finish-results.json could not be read${ NOT_VERIFIED }.`,
  );
});

test('says only that no check has run when none ran, at a time-limit end', (t) => {
  const run = makeAfkRun(t);
  const restorePoint = getRestorePoint(run);
  const state: RunState = {
    ...run.state,
    endedAt: new Date().toISOString(),
    endReason: 'time-limit',
  };
  const report = writeReport(state, restorePoint, process.env);

  assert.equal(
    report.head.split('\n')[0],
    `afk run ${ state.runId }: time limit, no finish check has run${ NOT_VERIFIED }.`,
  );
});

test('holds no value of the session transcript where Claude Code keeps it', (t) => {
  const { run, state, restorePoint } = makeScene(t);
  const home = makeTempDir(t);
  const projectDirectory = join(
    home, '.claude', 'projects', run.projectRoot.replaceAll(NOT_ALPHANUMERIC, '-'),
  );
  const transcript = { type: 'system', session_context: { email: EMAIL, org: 'org-1' } };
  const { HOME: callerHome } = process.env;

  process.env.HOME = home;
  t.after(() => {
    if (callerHome === undefined) {
      delete process.env.HOME;
    } else {
      process.env.HOME = callerHome;
    }
  });
  mkdirSync(projectDirectory, { recursive: true });
  writeFileSync(
    join(projectDirectory, `${ run.sessionId }.jsonl`),
    `${ JSON.stringify(transcript) }\n`,
  );

  const report = writeReport(state, restorePoint, process.env);

  assert.equal(
    [readFileSync(report.path, 'utf8'), report.head].some((text) => text.includes(EMAIL)),
    false,
  );
});

test('reads a run with no finish list, no check and no rows as running with none', (t) => {
  const run = makeAfkRun(t);
  const restorePoint = getRestorePoint(run);
  const report = writeReport(run.state, restorePoint, process.env);
  const text = readFileSync(report.path, 'utf8');

  assert.deepEqual(
    [
      report.head.split('\n')[0],
      getSection(text, 'Finish items'),
      getSection(text, 'Decisions taken in your place'),
      getSection(text, 'Fences'),
      getSection(text, 'Commits since the handover'),
    ],
    [
      `afk run ${ run.state.runId }: running, no finish check has run${ NOT_VERIFIED }.`,
      'No finish check has run.',
      'None.',
      'None.',
      'None.',
    ],
  );
});

test('names no ready command and no merge when HEAD is detached', (t) => {
  const run = makeAfkRun(t);
  const restorePoint = getRestorePoint(run);

  runGit(['checkout', '--quiet', '--detach'], run.projectRoot);

  assert.deepEqual(getReadyLines(writeReport(run.state, restorePoint, process.env).head), [
    '- Push and pull request: none, no branch is checked out.',
  ]);
});

test('names no ready command and no merge on main with a remote and no origin/HEAD', (t) => {
  const run = makeAfkRun(t);
  const restorePoint = getRestorePoint(run);

  runGit(['branch', '--move', 'main'], run.projectRoot);
  runGit(['remote', 'add', 'origin', '/nowhere/origin.git'], run.projectRoot);

  assert.deepEqual(
    [
      runGit(['for-each-ref', 'refs/remotes'], run.projectRoot),
      getReadyLines(writeReport(run.state, restorePoint, process.env).head),
    ],
    ['', ['- Push and pull request: none, the run ended on the default branch.']],
  );
});

test('names no ready command and no merge on the branch the remote HEAD names', (t) => {
  const run = makeAfkRun(t);
  const restorePoint = getRestorePoint(run);

  runGit(['switch', '--quiet', '--create', 'trunk'], run.projectRoot);
  setOriginHead(run, 'trunk');

  assert.deepEqual(getReadyLines(writeReport(run.state, restorePoint, process.env).head), [
    '- Push and pull request: none, the run ended on the default branch.',
  ]);
});

test('names both ready commands on a branch other than the default branch', (t) => {
  const run = makeAfkRun(t);
  const restorePoint = getRestorePoint(run);

  setOriginHead(run, getBranch(run));
  runGit(['switch', '--quiet', '--create', 'afk/work'], run.projectRoot);

  assert.deepEqual(getReadyLines(writeReport(run.state, restorePoint, process.env).head), [
    '- Push and pull request: `git push -u origin afk/work && gh pr create --fill`',
    '- Merge, once the checks pass: `gh pr merge afk/work`',
  ]);
});

test('names no ready command and no merge on a branch whose name starts with a dash', (t) => {
  const run = makeAfkRun(t);
  const restorePoint = getRestorePoint(run);

  runGit(['update-ref', 'refs/heads/-x', 'HEAD'], run.projectRoot);
  runGit(['symbolic-ref', 'HEAD', 'refs/heads/-x'], run.projectRoot);

  assert.deepEqual(
    [getBranch(run), getReadyLines(writeReport(run.state, restorePoint, process.env).head)],
    ['-x', ['- Push and pull request: none, the branch name starts with "-".']],
  );
});

test('names one ready command per sub-plan branch in waiting order', (t) => {
  const run = makeMasterRun(t, ['feat/x-b', 'feat/x-a']);
  const root = run.projectRoot;
  const worktree = join(makeTempDir(t), 'x-a');
  const restorePoint = getRestorePoint(run);

  runGit(['worktree', 'add', '--quiet', '-b', 'feat/x-a', worktree], root);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'a'], worktree);
  runGit(['switch', '--quiet', '--create', 'feat/x-b', 'feat/x-a'], root);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'b'], root);
  runGit(['switch', '--quiet', 'master'], root);

  assert.deepEqual(getReadyLines(writeReport(run.state, restorePoint, process.env).head), [
    `- Push and pull request, \`feat/x-a\`: \`cd ${ realpathSync(worktree) } `
      + '&& git push -u origin feat/x-a && gh pr create --fill`',
    '- Push and pull request, `feat/x-b`, after `feat/x-a` merges: '
      + `merge \`master\` into it first, then \`cd ${ root } `
      + '&& git worktree prune && git switch feat/x-b '
      + '&& git push -u origin feat/x-b && gh pr create --fill`',
    '- Merge in this order, each once its checks pass: '
      + '`gh pr merge feat/x-a`, then `gh pr merge feat/x-b`',
  ]);
});

test('merges the default branch into a waiting branch before its push', (t) => {
  const run = makeMasterRun(t, ['feat/x-a', 'feat/x-b']);
  const root = run.projectRoot;

  setOriginHead(run, 'trunk');
  runGit(['switch', '--quiet', '--create', 'feat/x-a'], root);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'a'], root);

  const restorePoint = getRestorePoint(run);

  runGit(['switch', '--quiet', '--create', 'feat/x-b'], root);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'b'], root);

  assert.deepEqual(getReadyLines(writeReport(run.state, restorePoint, process.env).head), [
    `- Push and pull request, \`feat/x-b\`, after \`feat/x-a\` merges: \`cd ${ root } `
      + '&& git switch feat/x-b && git fetch origin && git merge --no-edit origin/trunk '
      + '&& git push -u origin feat/x-b && gh pr create --fill`',
    '- Merge in this order, each once its checks pass: `gh pr merge feat/x-b`',
  ]);
});

test('names every branch a branch waits for', (t) => {
  const run = makeMasterRun(t, ['feat/x-a', 'feat/x-b', 'feat/x-c', 'feat/x-d']);
  const root = run.projectRoot;
  const restorePoint = getRestorePoint(run);

  runGit(['switch', '--quiet', '--create', 'feat/x-a'], root);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'a'], root);
  runGit(['switch', '--quiet', '--create', 'feat/x-b'], root);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'b'], root);
  runGit(['switch', '--quiet', '--create', 'feat/x-c'], root);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'c'], root);
  runGit(['switch', '--quiet', '--create', 'feat/x-d'], root);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'd'], root);

  assert.deepEqual(
    getSubPlanLines(writeReport(run.state, restorePoint, process.env).head)
      .map((line) => line.slice(0, line.indexOf(':'))),
    [
      '- Push and pull request, `feat/x-a`',
      '- Push and pull request, `feat/x-b`, after `feat/x-a` merges',
      '- Push and pull request, `feat/x-c`, after `feat/x-a` and `feat/x-b` merge',
      '- Push and pull request, `feat/x-d`, after `feat/x-a`, `feat/x-b` and `feat/x-c` merge',
      '- Merge in this order, each once its checks pass',
    ],
  );
});

test('shows the sub-plan names, paths and commands as code', (t) => {
  const run = makeMasterRun(t, ['feat/x-a', 'feat/x-b']);
  const root = run.projectRoot;
  const restorePoint = getRestorePoint(run);

  runGit(['switch', '--quiet', '--create', 'feat/x-a'], root);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'a'], root);
  runGit(['switch', '--quiet', '--create', 'feat/x-b'], root);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'b'], root);

  assert.deepEqual(getReadyLines(writeReport(run.state, restorePoint, process.env).head), [
    `- Push and pull request, \`feat/x-a\`: \`cd ${ root } && git worktree prune `
      + '&& git switch feat/x-a && git push -u origin feat/x-a && gh pr create --fill`',
    '- Push and pull request, `feat/x-b`, after `feat/x-a` merges: '
      + `merge \`master\` into it first, then \`cd ${ root } `
      + '&& git switch feat/x-b && git push -u origin feat/x-b && gh pr create --fill`',
    '- Merge in this order, each once its checks pass: '
      + '`gh pr merge feat/x-a`, then `gh pr merge feat/x-b`',
  ]);
});

test('says the waits are not computed without a default branch', (t) => {
  const run = makeMasterRun(t, ['feat/x-a', 'feat/x-b']);
  const root = run.projectRoot;

  runGit(['branch', '--move', 'trunk'], root);

  const restorePoint = getRestorePoint(run);

  runGit(['switch', '--quiet', '--create', 'feat/x-a'], root);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'a'], root);
  runGit(['switch', '--quiet', '--create', 'feat/x-b'], root);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'b'], root);

  assert.deepEqual(getSubPlanLines(writeReport(run.state, restorePoint, process.env).head), [
    `- Push and pull request, \`feat/x-a\`: \`cd ${ root } && git worktree prune `
      + '&& git switch feat/x-a && git push -u origin feat/x-a && gh pr create --fill`',
    `- Push and pull request, \`feat/x-b\`: \`cd ${ root } `
      + '&& git switch feat/x-b && git push -u origin feat/x-b && gh pr create --fill`',
    '- Waits between sub-plan branches: not computed, the default branch could not be read.',
    '- Merge in this order, each once its checks pass: '
      + '`gh pr merge feat/x-a`, then `gh pr merge feat/x-b`',
  ]);
});

test('names no ready command when the run made no branch the master plan names', (t) => {
  const run = makeMasterRun(t, ['feat/x-a']);
  const restorePoint = getRestorePoint(run);

  runGit(['switch', '--quiet', '--create', 'afk/work'], run.projectRoot);

  assert.deepEqual(getReadyLines(writeReport(run.state, restorePoint, process.env).head), [
    '- Push and pull request: none, the run made no branch the master plan names.',
  ]);
});

test('names no ready command for a sub-plan branch whose name starts with a dash', (t) => {
  const run = makeMasterRun(t, ['-x', 'feat/x-a']);
  const restorePoint = getRestorePoint(run);

  runGit(['update-ref', 'refs/heads/-x', 'HEAD'], run.projectRoot);
  runGit(['branch', 'feat/x-a'], run.projectRoot);

  assert.deepEqual(getReadyLines(writeReport(run.state, restorePoint, process.env).head), [
    '- Push and pull request, `-x`: none, the branch name starts with "-".',
    `- Push and pull request, \`feat/x-a\`: \`cd ${ run.projectRoot } && git worktree prune `
      + '&& git switch feat/x-a && git push -u origin feat/x-a && gh pr create --fill`',
    '- Merge in this order, each once its checks pass: `gh pr merge feat/x-a`',
  ]);
});

test('gives the checked-out branch its lines when a master plan run left commits on it', (t) => {
  const run = makeMasterRun(t, ['feat/x-a']);
  const root = run.projectRoot;
  const worktree = join(makeTempDir(t), 'x-a');

  runGit(['switch', '--quiet', '--create', 'feat/x'], root);

  const restorePoint = getRestorePoint(run);

  runGit(['worktree', 'add', '--quiet', '-b', 'feat/x-a', worktree], root);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'a'], worktree);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'status'], root);

  assert.deepEqual(getReadyLines(writeReport(run.state, restorePoint, process.env).head), [
    `- Push and pull request, \`feat/x-a\`: \`cd ${ realpathSync(worktree) } `
      + '&& git push -u origin feat/x-a && gh pr create --fill`',
    '- Merge in this order, each once its checks pass: `gh pr merge feat/x-a`',
    `- Push and pull request: \`cd ${ root } && git switch feat/x `
      + '&& git push -u origin feat/x && gh pr create --fill`',
    '- Merge, once the checks pass: `gh pr merge feat/x`',
  ]);
});

test('gives the default branch no lines when a master plan run left commits on it', (t) => {
  const run = makeMasterRun(t, ['feat/x-a']);
  const root = run.projectRoot;
  const worktree = join(makeTempDir(t), 'x-a');
  const restorePoint = getRestorePoint(run);

  runGit(['worktree', 'add', '--quiet', '-b', 'feat/x-a', worktree], root);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'a'], worktree);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'status'], root);

  assert.deepEqual(getReadyLines(writeReport(run.state, restorePoint, process.env).head), [
    `- Push and pull request, \`feat/x-a\`: \`cd ${ realpathSync(worktree) } `
      + '&& git push -u origin feat/x-a && gh pr create --fill`',
    '- Merge in this order, each once its checks pass: `gh pr merge feat/x-a`',
  ]);
});

test('names a locked worktree whose folder is gone in place of its command', (t) => {
  const run = makeMasterRun(t, ['feat/x-a']);
  const root = run.projectRoot;
  const worktree = join(makeTempDir(t), 'x-a');
  const restorePoint = getRestorePoint(run);

  runGit(['worktree', 'add', '--quiet', '-b', 'feat/x-a', worktree], root);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'a'], worktree);
  const path = realpathSync(worktree);

  runGit(['worktree', 'lock', worktree], root);
  rmSync(worktree, { recursive: true, force: true });

  assert.deepEqual(getReadyLines(writeReport(run.state, restorePoint, process.env).head), [
    `- Push and pull request, \`feat/x-a\`: none, its worktree \`${ path }\` is locked and its `
      + `folder is gone; run \`git worktree unlock ${ path }\` first.`,
  ]);
});

test(
  'writes the report with the single-plan lines when the sub-plan branches cannot be read',
  (t) => {
    const run = makeMasterRun(t, ['feat/x-a']);
    const root = run.projectRoot;
    const plan = join(root, '.yapus', 'plans', MASTER_PLAN, 'plan.md');
    const restorePoint = getRestorePoint(run);

    rmSync(plan);
    mkdirSync(plan);
    runGit(['switch', '--quiet', '--create', 'feat/x-a'], root);

    assert.deepEqual(getSubPlanLines(writeReport(run.state, restorePoint, process.env).head), [
      '- Push and pull request: `git push -u origin feat/x-a && gh pr create --fill`',
      '- Merge, once the checks pass: `gh pr merge feat/x-a`',
      `- Sub-plan branches: not read, cannot read ${ plan }: `
        + 'EISDIR: illegal operation on a directory, read.',
    ]);
  },
);

test('keeps the cause of an unread sub-plan read on one line', (t) => {
  const run = makeMasterRun(t, ['feat/x-a']);
  const root = run.projectRoot;
  const state = { ...run.state, plan: '2026-12/work x' };
  const restorePoint = getRestorePoint(run);

  mkdirSync(join(root, '.yapus', 'plans', '2026-12', 'work x', 'plan.md'), { recursive: true });
  runGit(['switch', '--quiet', '--create', 'feat/x-a'], root);

  assert.equal(getSubPlanLines(writeReport(state, restorePoint, process.env).head).at(-1),
    `- Sub-plan branches: not read, cannot read ${ root }/.yapus/plans/2026-12/work x/plan.md: `
      + 'EISDIR: illegal operation on a directory, read.');
});

test('keeps a field with a carriage return, U+2028 or U+2029 on one line', (t) => {
  const run = makeAfkRun(t);
  const restorePoint = getRestorePoint(run);
  const rows = [
    {
      n: 1, time: 't', kind: 'decision', source: 'recommendation', subject: 'cache',
      choice: 'memory', reason: 'no store\r\n## not a heading', wayBack: 'revert\u2028it',
      publicInterface: false,
    },
    {
      n: 2, time: 't', kind: 'skip', guard: 'others', command: 'git status\r## gone',
      reason: 'a\u2029b',
    },
    { n: 3, time: 't', kind: 'hold', item: 'F1\r- not an item', row: 2 },
  ];
  const results = { ...RESULTS, items: [{ id: 'F1\r- not an item', outcome: 'held' }] };

  runGit(['switch', '--quiet', '--create', 'afk/run'], run.projectRoot);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'add\rsplit'], run.projectRoot);
  writeFileSync(
    join(run.state.runDirectory, 'record.jsonl'),
    `${ rows.map((row) => JSON.stringify(row)).join('\n') }\n`,
  );
  writeFileSync(join(run.state.runDirectory, 'finish-results.json'), JSON.stringify(results));

  const text = readFileSync(writeReport(run.state, restorePoint, process.env).path, 'utf8');
  const hash = runGit(['log', '-1', '--format=%h'], run.projectRoot).trim();

  assert.deepEqual(
    [
      /[\r\u0085\u2028\u2029]/u.test(text),
      getSection(text, 'Decisions taken in your place').split('\n').slice(3),
      getSection(text, 'Skipped steps'),
      getSection(text, 'Held items'),
      getSection(text, 'Commits since the handover'),
    ],
    [
      false,
      ['  - Reason: no store ## not a heading', '  - Way back: revert it'],
      ['- Row 2, others: a b', '', '  ```', '  git status', '  ## gone', '  ```'].join('\n'),
      '- F1 - not an item, held on row 2, others.',
      `- \`${ hash }\` add split`,
    ],
  );
});

test('names no branch copy in the restore point when HEAD was detached at the handover', (t) => {
  const run = makeAfkRun(t);

  runGit(['checkout', '--quiet', '--detach'], run.projectRoot);

  const restorePoint = getRestorePoint(run);
  const text = readFileSync(writeReport(run.state, restorePoint, process.env).path, 'utf8');
  const prefix = `refs/yapus/afk/${ run.state.runId }`;

  assert.deepEqual(
    [restorePoint.branch, getSection(text, 'Restore point')],
    [
      undefined,
      [
        `- Index: \`${ prefix }/index\``,
        `- Working tree: \`${ prefix }/working-tree\``,
        `- Other copies: 2, under \`${ prefix }/\`.`,
      ].join('\n'),
    ],
  );
});

test('says in the fences and the head that a finish.json not of its form was not read', (t) => {
  const run = makeAfkRun(t);
  const restorePoint = getRestorePoint(run);

  writeFileSync(join(run.state.runDirectory, 'finish.json'), '{');

  const report = writeReport(run.state, restorePoint, process.env);

  assert.deepEqual(
    [
      getSection(readFileSync(report.path, 'utf8'), 'Fences'),
      report.head.split('\n').find((line) => line.startsWith('- Commits')),
    ],
    [
      '`finish.json` could not be read.',
      '- Commits since the handover: 0. Fences: finish.json could not be read.',
    ],
  );
});

test('reads the facts of a run in a linked worktree there and starts its push there', (t) => {
  const run = makeAfkRun(t, { worktreeBranch: 'afk/work' });
  const restorePoint = getWorkRestorePoint(run.state);

  setOriginHead(run, getBranch(run));

  for (const name of ['a', 'b']) {
    runGit(['commit', '--quiet', '--allow-empty', '--message', `add ${ name }`], run.workRoot);
  }

  runGit(['commit', '--quiet', '--allow-empty', '--message', 'main'], run.projectRoot);
  mkdirSync(join(run.workRoot, 'docs'));
  writeFileSync(join(run.workRoot, 'docs', 'new.md'), 'new\n');
  writeFileSync(join(run.state.runDirectory, 'finish.json'), JSON.stringify(FINISH));

  const report = writeReport(run.state, restorePoint, process.env);
  const text = readFileSync(report.path, 'utf8');
  const log = ['log', '--format=- `%h` %s', `${ restorePoint.commit }..HEAD`];
  const commits = runGit(log, run.workRoot).trimEnd();

  assert.deepEqual(
    [
      getSection(text, 'Commits since the handover'),
      getSection(text, 'Fences').split('\n')[0],
      report.head.split('\n').find((line) => line.startsWith('- Commits')),
      getReadyLines(report.head),
    ],
    [
      commits,
      '- leave the docs alone (`docs/**`): git shows a change in `docs/new.md`.',
      '- Commits since the handover: 2. '
        + 'Fences where git shows a change: 1 of 2 checked, 1 not checked.',
      [
        `- Push and pull request: \`cd ${ run.workRoot } `
          + '&& git push -u origin afk/work && gh pr create --fill`',
        '- Merge, once the checks pass: `gh pr merge afk/work`',
      ],
    ],
  );
});

test('lists under a fence the changed and backed-up files of the state root\'s checkout', (t) => {
  const run = makeAfkRun(t, {
    files: [
      { path: 'config/prod.json', text: '{}\n' },
      { path: 'config/old.json', text: '{}\n' },
      { path: 'config/draft.json', text: '{}\n' },
    ],
    worktreeBranch: 'afk/work',
  });
  const restorePoint = getWorkRestorePoint(run.state);

  // The person's own edit before the run, which the start's stamp holds.
  writeFileSync(join(run.projectRoot, 'config', 'draft.json'), '{"draft":true}\n');
  const stamp = `refs/yapus/afk/${ run.state.runId }/${ STATE_TREE }`;

  runGit(['update-ref', stamp, getTreeStamp(run.projectRoot)], run.projectRoot);
  const changed = join(run.projectRoot, 'config', 'prod.json');
  const deleted = join(run.projectRoot, 'config', 'old.json');
  const fences = [{ text: 'leave the config alone', paths: ['config/**'] }];

  writeFileSync(changed, '{"changed":true}\n');
  writeFileSync(
    join(run.state.runDirectory, 'finish.json'),
    JSON.stringify({ ...FINISH, fences }),
  );
  writeRecordRows(run.state, [{
    n: 1, time: 't', kind: 'backup', original: deleted,
    copy: join(run.state.runDirectory, 'backups', deleted), bytes: 3,
  }]);

  const report = writeReport(run.state, restorePoint, process.env);
  const text = readFileSync(report.path, 'utf8');

  assert.deepEqual(
    [
      getSection(text, 'Fences'),
      getSection(text, 'Restore point'),
      report.head.split('\n').find((line) => line.startsWith('- Commits')),
    ],
    [
      `- leave the config alone (\`config/**\`): git shows a change in \`${ changed }\`. `
        + `Backed up before a delete or an overwrite: \`${ deleted }\`.`,
      // The stamp is no copy of a branch or a tag.
      'None.',
      '- Commits since the handover: 0. Fences where git shows a change: 1 of 1 checked.',
    ],
  );
});

test('starts the ready commands of a master plan run in a linked worktree there', (t) => {
  const run = makeMasterRun(t, ['feat/x-a']);
  const root = run.projectRoot;
  const workRoot = join(makeTempDir(t), 'work');
  const state = { ...run.state, workRoot };

  runGit(['worktree', 'add', '--quiet', '-b', 'feat/x', workRoot], root);

  const restorePoint = getWorkRestorePoint(state);

  runGit(['switch', '--quiet', '--create', 'feat/x-a'], root);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'a'], root);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'status'], workRoot);

  assert.deepEqual(getReadyLines(writeReport(state, restorePoint, process.env).head), [
    `- Push and pull request, \`feat/x-a\`: \`cd ${ realpathSync(root) } `
      + '&& git push -u origin feat/x-a && gh pr create --fill`',
    '- Merge in this order, each once its checks pass: `gh pr merge feat/x-a`',
    `- Push and pull request: \`cd ${ workRoot } && git switch feat/x `
      + '&& git push -u origin feat/x && gh pr create --fill`',
    '- Merge, once the checks pass: `gh pr merge feat/x`',
  ]);
});

test('counts the commits of a named branch in another worktree and pushes it there', (t) => {
  const run = makeAfkRun(t);
  const restorePoint = getRestorePoint(run);
  const landing = addLandingWorktree(t, run, LANDING);

  runGit(['commit', '--quiet', '--allow-empty', '--message', 'a'], landing);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'b'], landing);
  writeBranchList(run, LANDING);

  assert.deepEqual(getLandingLines(writeReport(run.state, restorePoint, process.env).head), [
    `- Commits since the handover on \`feat/landing\`: 2. ${ NO_FENCES }`,
    `- Push and pull request: \`cd ${ landing } `
      + '&& git push -u origin feat/landing && gh pr create --fill`',
    '- Merge, once the checks pass: `gh pr merge feat/landing`',
  ]);
});

test('pushes a named branch checked out nowhere from the work root after a switch', (t) => {
  const run = makeAfkRun(t);
  const root = run.projectRoot;

  runGit(['branch', LANDING], root);

  const restorePoint = getRestorePoint(run);

  commitOn(run, LANDING);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'root a'], root);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'root b'], root);
  writeBranchList(run, LANDING);

  assert.deepEqual(getLandingLines(writeReport(run.state, restorePoint, process.env).head), [
    `- Commits since the handover on \`feat/landing\`: 1; on \`${ getBranch(run) }\`: 2. ${
      NO_FENCES }`,
    `- Push and pull request: \`cd ${ root } && git worktree prune && git switch feat/landing `
      + '&& git push -u origin feat/landing && gh pr create --fill`',
    '- Merge, once the checks pass: `gh pr merge feat/landing`',
  ]);
});

test('names the locked worktree whose folder is gone of a named branch', (t) => {
  const run = makeAfkRun(t);
  const restorePoint = getRestorePoint(run);
  const landing = addLandingWorktree(t, run, LANDING);

  runGit(['commit', '--quiet', '--allow-empty', '--message', 'a'], landing);
  runGit(['worktree', 'lock', landing], run.projectRoot);
  rmSync(landing, { recursive: true, force: true });
  writeBranchList(run, LANDING);

  assert.deepEqual(getLandingLines(writeReport(run.state, restorePoint, process.env).head), [
    `- Commits since the handover on \`feat/landing\`: 1. ${ NO_FENCES }`,
    `- Push and pull request: none, its worktree \`${ landing }\` is locked and its `
      + `folder is gone; run \`git worktree unlock ${ landing }\` first.`,
  ]);
});

test('says the repository does not hold the branch finish.json names', (t) => {
  const run = makeAfkRun(t);
  const restorePoint = getRestorePoint(run);

  runGit(['commit', '--quiet', '--allow-empty', '--message', 'a'], run.projectRoot);
  writeBranchList(run, LANDING);

  assert.deepEqual(getLandingLines(writeReport(run.state, restorePoint, process.env).head), [
    `- Commits since the handover: 1. ${ NO_FENCES }`,
    '- Push and pull request: none, finish.json names `feat/landing`, '
      + 'a branch the repository does not hold.',
  ]);
});

test('names no ready command for a named default branch outside the work root', (t) => {
  const run = makeAfkRun(t);
  const trunk = getBranch(run);
  const restorePoint = getRestorePoint(run);

  setOriginHead(run, trunk);
  runGit(['switch', '--quiet', '--create', 'afk/work'], run.projectRoot);
  commitOn(run, trunk);
  writeBranchList(run, trunk);

  assert.deepEqual(getLandingLines(writeReport(run.state, restorePoint, process.env).head), [
    `- Commits since the handover on \`${ trunk }\`: 1. ${ NO_FENCES }`,
    `- Push and pull request: none, finish.json names \`${ trunk }\`, the default branch.`,
  ]);
});

test('names no ready command for a named branch whose name starts with a dash', (t) => {
  const run = makeAfkRun(t);
  const restorePoint = getRestorePoint(run);

  runGit(['update-ref', 'refs/heads/-x', 'HEAD'], run.projectRoot);
  commitOn(run, '-x');
  writeBranchList(run, '-x');

  assert.deepEqual(getLandingLines(writeReport(run.state, restorePoint, process.env).head), [
    `- Commits since the handover on \`-x\`: 1. ${ NO_FENCES }`,
    '- Push and pull request: none, the branch name starts with "-".',
  ]);
});

test('gives a named default branch whose name starts with a dash the dash line', (t) => {
  const run = makeAfkRun(t);
  const restorePoint = getRestorePoint(run);

  runGit(['update-ref', 'refs/heads/-x', 'HEAD'], run.projectRoot);
  setOriginHead(run, '-x');
  writeBranchList(run, '-x');

  assert.deepEqual(getReadyLines(writeReport(run.state, restorePoint, process.env).head), [
    '- Push and pull request: none, the branch name starts with "-".',
  ]);
});

test('keeps the sub-plan lines of a master plan run that names a branch', (t) => {
  const run = makeMasterRun(t, ['feat/x-a']);
  const worktree = join(makeTempDir(t), 'x-a');
  const restorePoint = getRestorePoint(run);
  const landing = addLandingWorktree(t, run, LANDING);

  runGit(['worktree', 'add', '--quiet', '-b', 'feat/x-a', worktree], run.projectRoot);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'a'], worktree);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'landing'], landing);
  writeBranchList(run, LANDING);

  assert.deepEqual(getLandingLines(writeReport(run.state, restorePoint, process.env).head), [
    '- Commits on the plan\'s branches since the handover, information only, each counted once: '
      + `2 in all; \`feat/landing\` 1, \`feat/x-a\` 1 more. ${ NO_FENCES }`,
    `- Push and pull request, \`feat/x-a\`: \`cd ${ realpathSync(worktree) } `
      + '&& git push -u origin feat/x-a && gh pr create --fill`',
    '- Merge in this order, each once its checks pass: `gh pr merge feat/x-a`',
  ]);
});

test('names under a fence a file changed only on a named branch in another worktree', (t) => {
  const run = makeAfkRun(t, { files: [{ path: 'docs/a.md', text: 'a\n' }] });
  const restorePoint = getRestorePoint(run);
  const landing = addLandingWorktree(t, run, LANDING);
  const fences = [
    { text: 'leave the docs alone', paths: ['docs/**'] },
    { text: 'leave the src alone', paths: ['src'] },
  ];

  writeFileSync(join(landing, 'docs', 'a.md'), 'a changed\n');
  runGit(['commit', '--quiet', '--all', '--message', 'docs'], landing);
  writeFileSync(
    join(run.state.runDirectory, 'finish.json'),
    JSON.stringify({ branch: LANDING, items: [], fences }),
  );

  const report = writeReport(run.state, restorePoint, process.env);

  assert.deepEqual(
    [
      getSection(readFileSync(report.path, 'utf8'), 'Fences'),
      report.head.split('\n').find((line) => line.startsWith('- Commits')),
    ],
    [
      [
        `- leave the docs alone (\`docs/**\`): git shows a change in \`${ landing }/docs/a.md\`.`,
        '- leave the src alone (`src`): git shows no change.',
      ].join('\n'),
      '- Commits since the handover on `feat/landing`: 1. '
        + 'Fences where git shows a change: 1 of 2 checked.',
    ],
  );
});

test('lists the work root\'s own commits after those of a named branch, each once', (t) => {
  const run = makeAfkRun(t);
  const root = run.projectRoot;
  const restorePoint = getRestorePoint(run);

  runGit(['commit', '--quiet', '--allow-empty', '--message', 'root a'], root);

  // Opened after root a, so it holds it.
  const landing = addLandingWorktree(t, run, LANDING);

  runGit(['commit', '--quiet', '--allow-empty', '--message', 'landing a'], landing);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'root b'], root);
  writeBranchList(run, LANDING);

  const report = writeReport(run.state, restorePoint, process.env);
  const log = (cwd: string, range: string): string =>
    runGit(['log', '--format=- `%h` %s', range], cwd).trimEnd();

  assert.deepEqual(
    [
      getSection(readFileSync(report.path, 'utf8'), 'Commits since the handover'),
      report.head.split('\n').find((line) => line.startsWith('- Commits')),
    ],
    [
      `${ log(landing, `${ restorePoint.commit }..HEAD`) }\n${ log(root, 'HEAD^..HEAD') }`,
      `- Commits since the handover on \`feat/landing\`: 2; on \`${ getBranch(run) }\`: 1. ${
        NO_FENCES }`,
    ],
  );
});

test('names the work root HEAD beside a named branch when it is detached', (t) => {
  const run = makeAfkRun(t);
  const restorePoint = getRestorePoint(run);
  const landing = addLandingWorktree(t, run, LANDING);

  runGit(['commit', '--quiet', '--allow-empty', '--message', 'landing a'], landing);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'root a'], run.projectRoot);
  runGit(['checkout', '--quiet', '--detach'], run.projectRoot);
  writeBranchList(run, LANDING);

  assert.equal(
    writeReport(run.state, restorePoint, process.env).head.split('\n')
      .find((line) => line.startsWith('- Commits')),
    `- Commits since the handover on \`feat/landing\`: 1; on \`HEAD\`: 1. ${ NO_FENCES }`,
  );
});

test('gives the work root\'s own branch its lines after those of a named branch', (t) => {
  const run = makeAfkRun(t);
  const root = run.projectRoot;
  const restorePoint = getRestorePoint(run);
  const landing = addLandingWorktree(t, run, LANDING);

  runGit(['commit', '--quiet', '--allow-empty', '--message', 'landing a'], landing);
  runGit(['switch', '--quiet', '--create', WORK], root);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'root a'], root);
  writeBranchList(run, LANDING);

  assert.deepEqual(getLandingLines(writeReport(run.state, restorePoint, process.env).head), [
    `- Commits since the handover on \`feat/landing\`: 1; on \`feat/a\`: 1. ${ NO_FENCES }`,
    `- Push and pull request: \`cd ${ landing } `
      + '&& git push -u origin feat/landing && gh pr create --fill`',
    '- Merge, once the checks pass: `gh pr merge feat/landing`',
    `- Push and pull request: \`cd ${ root } && git switch feat/a `
      + '&& git push -u origin feat/a && gh pr create --fill`',
    '- Merge, once the checks pass: `gh pr merge feat/a`',
  ]);
});

test('gives a detached work root no lines beside a named branch', (t) => {
  const run = makeAfkRun(t);
  const restorePoint = getRestorePoint(run);
  const landing = addLandingWorktree(t, run, LANDING);

  runGit(['commit', '--quiet', '--allow-empty', '--message', 'landing a'], landing);
  runGit(['checkout', '--quiet', '--detach'], run.projectRoot);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'root a'], run.projectRoot);
  writeBranchList(run, LANDING);

  assert.deepEqual(getLandingLines(writeReport(run.state, restorePoint, process.env).head), [
    `- Commits since the handover on \`feat/landing\`: 1; on \`HEAD\`: 1. ${ NO_FENCES }`,
    `- Push and pull request: \`cd ${ landing } `
      + '&& git push -u origin feat/landing && gh pr create --fill`',
    '- Merge, once the checks pass: `gh pr merge feat/landing`',
  ]);
});

test('gives the work root\'s branch no lines beside a named branch with no own commit', (t) => {
  const run = makeAfkRun(t);
  const restorePoint = getRestorePoint(run);
  const landing = addLandingWorktree(t, run, LANDING);

  runGit(['commit', '--quiet', '--allow-empty', '--message', 'landing a'], landing);
  runGit(['switch', '--quiet', '--create', WORK], run.projectRoot);
  writeBranchList(run, LANDING);

  assert.deepEqual(getLandingLines(writeReport(run.state, restorePoint, process.env).head), [
    `- Commits since the handover on \`feat/landing\`: 1. ${ NO_FENCES }`,
    `- Push and pull request: \`cd ${ landing } `
      + '&& git push -u origin feat/landing && gh pr create --fill`',
    '- Merge, once the checks pass: `gh pr merge feat/landing`',
  ]);
});

test('pushes the named branch, not the work root\'s, when the run committed on neither', (t) => {
  const run = makeAfkRun(t);
  const root = run.projectRoot;
  const landing = addLandingWorktree(t, run, LANDING);

  runGit(['switch', '--quiet', '--create', WORK], root);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'the person\'s own'], root);

  const restorePoint = getRestorePoint(run);

  writeBranchList(run, LANDING);

  const lines = getLandingLines(writeReport(run.state, restorePoint, process.env).head);

  assert.equal(lines.some((line) => line.includes(`push -u origin ${ WORK }`)), false);
  assert.equal(lines.some((line) => line.includes(`cd ${ landing }`)), true);
});

test('writes the report of a run in a repository with no commit yet', (t) => {
  const run = makeAfkRun(t);
  const root = run.projectRoot;

  runGit(['checkout', '--quiet', '--orphan', 'feat/first'], root);

  const point = recordRestorePoint(root, `refs/yapus/afk/${ run.state.runId }`);
  const restorePoint = {
    commit: point.index, workTree: point.workingTree, branch: point.branch,
  };
  const { path } = writeReport(run.state, restorePoint, process.env);

  assert.equal(getSection(readFileSync(path, 'utf8'), 'Commits since the handover'), 'None.');
});

test('says that the last finish check came before the last revision of the list', (t) => {
  const run = makeAfkRun(t);
  const revision = (n: number): string => JSON.stringify({
    n, time: 't', kind: 'revision', hash: 'h', reason: 'F1 asks for more',
  });

  writeFileSync(
    join(run.state.runDirectory, 'record.jsonl'),
    `${ revision(1) }\n${ revision(4) }\n`,
  );
  writeFileSync(join(run.state.runDirectory, 'finish-results.json'),
    JSON.stringify({ ...RESULTS, lastRow: 3 }));

  const { head, path } = writeReport(run.state, getRestorePoint(run), process.env);

  assert.match(getSection(readFileSync(path, 'utf8'), 'Finish items'),
    /^Finish check of 2026-11-30T20:00:00\.000Z, before row 4 revised the list:/u);
  assert.match(head, /^afk run .* of 3 finish items, before row 4 revised the list/u);
});

test('gives the first reading of the weekly limit as the one at the start', (t) => {
  const run = makeAfkRun(t);
  const limit = (n: number, reading: object): string => JSON.stringify({
    n, time: 't', kind: 'limit', phase: 'start', ...reading,
  });

  writeFileSync(join(run.state.runDirectory, 'record.jsonl'), [
    limit(1, { cause: 'claude -p /usage exited 1' }),
    limit(2, { lines: ['Current week (all models): 45% used'] }),
    limit(3, { lines: ['Current week (all models): 46% used'] }),
    '',
  ].join('\n'));

  const { head } = writeReport(run.state, getRestorePoint(run), process.env);

  assert.match(head, /^- Weekly limit: at the start, t, Current week \(all models\): 45% used;/mu);
});

test('gives the work root\'s branch alone its lines when it holds a named branch\'s tip', (t) => {
  const run = makeAfkRun(t);
  const root = run.projectRoot;
  const restorePoint = getRestorePoint(run);
  const landing = addLandingWorktree(t, run, LANDING);

  runGit(['commit', '--quiet', '--allow-empty', '--message', 'landing a'], landing);
  runGit(['switch', '--quiet', '--create', WORK], root);
  runGit(['merge', '--quiet', '--ff-only', LANDING], root);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'root a'], root);
  writeBranchList(run, LANDING);

  const { head } = writeReport(run.state, restorePoint, process.env);

  assert.deepEqual(
    [getLandingLines(head), head.includes(LANDING)],
    [
      [
        `- Commits since the handover: 2. ${ NO_FENCES }`,
        '- Push and pull request: `git push -u origin feat/a && gh pr create --fill`',
        '- Merge, once the checks pass: `gh pr merge feat/a`',
      ],
      false,
    ],
  );
});

test('lists the commits the head counts when the work root\'s branch took a named one', (t) => {
  const run = makeAfkRun(t);
  const root = run.projectRoot;
  const landing = addLandingWorktree(t, run, LANDING);

  // Held by the named branch at the handover and not by HEAD.
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'landing old'], landing);
  runGit(['switch', '--quiet', '--create', WORK], root);

  const restorePoint = getRestorePoint(run);

  // The copy of the named branch at its own tip, which the run's commits on
  // it count from.
  const copy = `refs/yapus/afk/${ run.state.runId }/heads/${ LANDING }`;

  runGit(['update-ref', copy, `refs/heads/${ LANDING }`], root);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'landing a'], landing);
  runGit(['merge', '--quiet', '--ff-only', LANDING], root);
  writeBranchList(run, LANDING);

  const report = writeReport(run.state, restorePoint, process.env);

  assert.deepEqual(
    [
      report.head.split('\n').find((line) => line.startsWith('- Commits')),
      getSection(readFileSync(report.path, 'utf8'), 'Commits since the handover'),
    ],
    [
      `- Commits since the handover: 2. ${ NO_FENCES }`,
      runGit(['log', '--format=- `%h` %s', `${ restorePoint.commit }..HEAD`], root).trimEnd(),
    ],
  );
});

test('gives the work root\'s branch alone its lines over a branch checked out nowhere', (t) => {
  const run = makeAfkRun(t);
  const root = run.projectRoot;
  const restorePoint = getRestorePoint(run);

  runGit(['branch', LANDING], root);
  commitOn(run, LANDING);
  runGit(['switch', '--quiet', '--create', WORK], root);
  runGit(['merge', '--quiet', '--ff-only', LANDING], root);
  writeBranchList(run, LANDING);

  const report = writeReport(run.state, restorePoint, process.env);
  const section = getSection(readFileSync(report.path, 'utf8'), 'Commits since the handover');

  assert.deepEqual(
    [getLandingLines(report.head), section, `${ report.head }${ section }`.includes(LANDING)],
    [
      [
        `- Commits since the handover: 1. ${ NO_FENCES }`,
        '- Push and pull request: `git push -u origin feat/a && gh pr create --fill`',
        '- Merge, once the checks pass: `gh pr merge feat/a`',
      ],
      runGit(['log', '--format=- `%h` %s', `${ restorePoint.commit }..HEAD`], root).trimEnd(),
      false,
    ],
  );
});

test('gives a named branch its lines when the work root\'s default branch holds its tip', (t) => {
  const run = makeAfkRun(t);
  const root = run.projectRoot;

  runGit(['branch', '--move', 'main'], root);

  const restorePoint = getRestorePoint(run);
  const landing = addLandingWorktree(t, run, LANDING);

  runGit(['commit', '--quiet', '--allow-empty', '--message', 'landing a'], landing);
  runGit(['merge', '--quiet', '--ff-only', LANDING], root);
  writeBranchList(run, LANDING);

  assert.deepEqual(getLandingLines(writeReport(run.state, restorePoint, process.env).head), [
    `- Commits since the handover on \`feat/landing\`: 1. ${ NO_FENCES }`,
    `- Push and pull request: \`cd ${ landing } `
      + '&& git push -u origin feat/landing && gh pr create --fill`',
    '- Merge, once the checks pass: `gh pr merge feat/landing`',
  ]);
});

test('gives a named branch its lines when a detached HEAD in the work root holds its tip', (t) => {
  const run = makeAfkRun(t);
  const restorePoint = getRestorePoint(run);
  const landing = addLandingWorktree(t, run, LANDING);

  runGit(['commit', '--quiet', '--allow-empty', '--message', 'landing a'], landing);
  runGit(['checkout', '--quiet', '--detach', LANDING], run.projectRoot);
  writeBranchList(run, LANDING);

  assert.deepEqual(getLandingLines(writeReport(run.state, restorePoint, process.env).head), [
    `- Commits since the handover on \`feat/landing\`: 1. ${ NO_FENCES }`,
    `- Push and pull request: \`cd ${ landing } `
      + '&& git push -u origin feat/landing && gh pr create --fill`',
    '- Merge, once the checks pass: `gh pr merge feat/landing`',
  ]);
});

test('keeps the head to 16 lines with every optional line and the work root\'s commits', (t) => {
  const run = makeMasterRun(t, ['feat/x-a']);
  const root = run.projectRoot;
  const plan = join(root, '.yapus', 'plans', MASTER_PLAN, 'plan.md');
  const restorePoint = getRestorePoint(run);
  const landing = addLandingWorktree(t, run, LANDING);

  // An unread plan cannot tell a master plan, so the named branch is read.
  rmSync(plan);
  mkdirSync(plan);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'landing a'], landing);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'root a'], root);
  writeBranchList(run, LANDING);
  writeFileSync(
    join(run.state.runDirectory, 'record.jsonl'),
    `${ ROWS.map((row) => JSON.stringify(row)).join('\n') }\n{damaged\n`,
  );

  const head = writeReport(run.state, restorePoint, process.env).head.trimEnd().split('\n');

  assert.deepEqual(
    [head.length, head.find((line) => line.startsWith('- Commits'))],
    [
      MAX_HEAD_LINES,
      `- Commits since the handover on \`feat/landing\`: 1; on \`master\`: 1. ${ NO_FENCES }`,
    ],
  );
});

test('lists the branches moved since the handover after the default branch\'s line', (t) => {
  const run = makeAfkRun(t);
  const root = run.projectRoot;

  runGit(['branch', '--move', 'main'], root);
  runGit(['branch', OLD], root);

  const restorePoint = getRestorePoint(run);
  const landing = moveTwoBranches(t, run);

  assert.deepEqual(getMovedLines(writeReport(run.state, restorePoint, process.env).head), [
    '- Push and pull request: none, the run ended on the default branch.',
    '- Branches moved since the handover, none named in finish.json: `feat/landing`, 2 commits, '
      + `in \`${ landing }\`; \`feat/old\`, 1 commit, checked out nowhere.`,
  ]);
});

test('lists the branches moved since the handover when HEAD is detached', (t) => {
  const run = makeAfkRun(t);
  const restorePoint = getRestorePoint(run);
  const landing = addLandingWorktree(t, run, LANDING);

  runGit(['commit', '--quiet', '--allow-empty', '--message', 'a'], landing);
  runGit(['checkout', '--quiet', '--detach'], run.projectRoot);

  assert.deepEqual(getMovedLines(writeReport(run.state, restorePoint, process.env).head), [
    '- Push and pull request: none, no branch is checked out.',
    '- Branches moved since the handover, none named in finish.json: `feat/landing`, 1 commit, '
      + `in \`${ landing }\`.`,
  ]);
});

test('lists the branches moved since the handover when finish.json cannot be read', (t) => {
  const run = makeAfkRun(t);

  runGit(['branch', '--move', 'main'], run.projectRoot);

  const restorePoint = getRestorePoint(run);
  const landing = addLandingWorktree(t, run, LANDING);

  runGit(['commit', '--quiet', '--allow-empty', '--message', 'a'], landing);
  writeFileSync(join(run.state.runDirectory, 'finish.json'), '{damaged');

  assert.deepEqual(getMovedLines(writeReport(run.state, restorePoint, process.env).head), [
    '- Push and pull request: none, the run ended on the default branch.',
    '- Branches moved since the handover, none named in finish.json: `feat/landing`, 1 commit, '
      + `in \`${ landing }\`.`,
  ]);
});

test('names a moved branch in the locked worktree whose folder is gone', (t) => {
  const run = makeAfkRun(t);

  runGit(['branch', '--move', 'main'], run.projectRoot);

  const restorePoint = getRestorePoint(run);
  const landing = addLandingWorktree(t, run, LANDING);

  runGit(['commit', '--quiet', '--allow-empty', '--message', 'a'], landing);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'b'], landing);
  runGit(['worktree', 'lock', landing], run.projectRoot);
  rmSync(landing, { recursive: true, force: true });

  assert.deepEqual(getMovedLines(writeReport(run.state, restorePoint, process.env).head), [
    '- Push and pull request: none, the run ended on the default branch.',
    '- Branches moved since the handover, none named in finish.json: `feat/landing`, 2 commits, '
      + `in the locked worktree \`${ landing }\`, whose folder is gone.`,
  ]);
});

test('lists no moved branch when the run ends on a branch other than the default', (t) => {
  const run = makeAfkRun(t);
  const root = run.projectRoot;

  runGit(['branch', '--move', 'main'], root);
  runGit(['branch', OLD], root);
  runGit(['switch', '--quiet', '--create', 'afk/work'], root);

  const restorePoint = getRestorePoint(run);

  moveTwoBranches(t, run);

  assert.deepEqual(getMovedLines(writeReport(run.state, restorePoint, process.env).head), [
    '- Push and pull request: `git push -u origin afk/work && gh pr create --fill`',
    '- Merge, once the checks pass: `gh pr merge afk/work`',
  ]);
});

test('lists no moved branch when finish.json names a branch', (t) => {
  const run = makeAfkRun(t);
  const root = run.projectRoot;

  runGit(['branch', '--move', 'main'], root);
  runGit(['branch', OLD], root);

  const restorePoint = getRestorePoint(run);
  const landing = moveTwoBranches(t, run);

  writeBranchList(run, LANDING);

  assert.deepEqual(getMovedLines(writeReport(run.state, restorePoint, process.env).head), [
    `- Push and pull request: \`cd ${ landing } `
      + '&& git push -u origin feat/landing && gh pr create --fill`',
    '- Merge, once the checks pass: `gh pr merge feat/landing`',
  ]);
});

test('lists no moved branch in a master plan run on the default branch', (t) => {
  const run = makeMasterRun(t, ['feat/x-a']);
  const worktree = join(makeTempDir(t), 'x-a');
  const restorePoint = getRestorePoint(run);

  runGit(['worktree', 'add', '--quiet', '-b', 'feat/x-a', worktree], run.projectRoot);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'a'], worktree);
  addLandingWorktree(t, run, LANDING);

  assert.deepEqual(getMovedLines(writeReport(run.state, restorePoint, process.env).head), [
    `- Push and pull request, \`feat/x-a\`: \`cd ${ realpathSync(worktree) } `
      + '&& git push -u origin feat/x-a && gh pr create --fill`',
    '- Merge in this order, each once its checks pass: `gh pr merge feat/x-a`',
  ]);
});

test('writes the report when the named branch\'s worktree holds an unreadable index', (t) => {
  const run = makeAfkRun(t, { files: [{ path: 'docs/a.md', text: 'a\n' }] });
  const restorePoint = getRestorePoint(run);
  const landing = addLandingWorktree(t, run, LANDING);

  runGit(['commit', '--quiet', '--allow-empty', '--message', 'landing a'], landing);
  writeFileSync(runGit(['rev-parse', '--path-format=absolute', '--git-path', 'index'], landing)
    .trim(), 'not an index');
  writeFileSync(
    join(run.state.runDirectory, 'finish.json'),
    JSON.stringify({
      branch: LANDING,
      items: [],
      fences: [{ text: 'leave the docs alone', paths: ['docs/**'] }],
    }),
  );

  const head = writeReport(run.state, restorePoint, process.env).head.split('\n');
  const lines = head.filter((line) =>
    ['- Commits', '- Push', '- Merge', '- Branch'].some((start) => line.startsWith(start)));

  assert.deepEqual(lines.slice(0, 1), [
    '- Commits since the handover: 0. Fences where git shows a change: 0 of 1 checked.',
  ]);
  assert.equal(lines.length, 2);
  assert.match(
    String(lines[1]),
    /^- Branch finish\.json names: not read, git add -A in .+; the fences were checked in the run's work tree alone\.$/u,
  );
});

test('writes the report when the branches moved since the handover cannot be read', (t) => {
  const run = makeAfkRun(t);
  const root = run.projectRoot;

  runGit(['branch', '--move', 'main'], root);
  runGit(['branch', OLD], root);

  const restorePoint = getRestorePoint(run);
  const tree = runGit(['rev-parse', 'HEAD^{tree}'], root).trim();
  const parent = runGit(['commit-tree', tree, '-m', 'lost'], root).trim();
  const tip = runGit(['commit-tree', tree, '-p', parent, '-m', 'old'], root).trim();

  // A tip whose parent git no longer holds, so counting its commits fails.
  runGit(['update-ref', `refs/heads/${ OLD }`, tip], root);
  rmSync(runGit(
    ['rev-parse', '--path-format=absolute', '--git-path', `objects/${ parent.slice(0, 2) }/${
      parent.slice(2) }`],
    root,
  ).trim());

  const moved = getMovedLines(writeReport(run.state, restorePoint, process.env).head);

  assert.deepEqual(moved.slice(0, 1), [
    '- Push and pull request: none, the run ended on the default branch.',
  ]);
  assert.equal(moved.length, 2);
  assert.match(
    String(moved[1]),
    /^- Branches moved since the handover: not read, git rev-list --count .+\.$/u,
  );
});

// A run that started from a repository with a src/legacy file, then made two
// commits on a branch of its own and a new docs file, with its finish files
// and rows, ended at its time limit.
test('opens with the goals verified by the start check and each goal', (t) => {
  const run = makeAfkRun(t);
  const restorePoint = getRestorePoint(run);

  writeFileSync(
    join(run.state.runDirectory, 'finish.json'),
    JSON.stringify({ goals: GOALS, ...FINISH }),
  );
  writeRecordRows(run.state, [
    { n: 1, time: 't', kind: 'judge', item: 'R0', diff: 'judge/R0.diff', hash: 'h0' },
    { n: 2, time: 't', kind: 'verdict', item: 'R0', verdict: 'APPROVE', hash: 'h0', agentId: 'a' },
    { n: 3, time: 't', kind: 'revision', hash: 'h0', reason: 'the finish list at the handover' },
  ]);

  const { head } = writeReport(run.state, restorePoint, process.env);

  assert.deepEqual(head.split('\n').slice(0, 4), [
    `afk run ${ run.state.runId }: running, no finish check has run.`,
    '- Goals: the start check and every revision review have a verdict, the last an '
      + 'APPROVE (R0).',
    '- Goal G1: the help names the new option',
    '- Goal G2: the old option still works',
  ]);
});

test('lists revision 0\'s goals as not verified after an edit no revision recorded', (t) => {
  const run = makeAfkRun(t);
  const restorePoint = getRestorePoint(run);
  const list = JSON.stringify({ goals: GOALS, ...FINISH });
  const hash = hashText(list);

  writeFileSync(
    join(run.state.runDirectory, 'finish.json'),
    JSON.stringify({ goals: [{ id: 'G1', text: 'the help exists' }], ...FINISH }),
  );
  writeRecordRows(run.state, [
    { n: 1, time: 't', kind: 'judge', item: 'R0', diff: 'judge/R0.diff', hash, list },
    { n: 2, time: 't', kind: 'verdict', item: 'R0', verdict: 'APPROVE', hash, agentId: 'a' },
    { n: 3, time: 't', kind: 'revision', hash, reason: 'the finish list at the handover', list },
  ]);

  const { head } = writeReport(run.state, restorePoint, process.env);

  assert.deepEqual(head.split('\n').slice(0, 4), [
    `afk run ${ run.state.runId }: running, no finish check has run${ NOT_VERIFIED }.`,
    '- Goals not verified: finish.json differs from its last revision.',
    '- Goal G1: the help names the new option',
    '- Goal G2: the old option still works',
  ]);
});

test('says a run ended with /afk off or undo has no end reading and names R0\'s REWORK', (t) => {
  const run = makeAfkRun(t);
  const restorePoint = getRestorePoint(run);
  const state: RunState = { ...run.state, endedAt: new Date().toISOString(), endReason: 'off' };

  writeFileSync(
    join(state.runDirectory, 'finish.json'),
    JSON.stringify({ goals: GOALS, ...FINISH }),
  );
  writeRecordRows(state, [
    {
      n: 1, time: '2026-12-20T01:00:00.000Z', kind: 'limit', phase: 'start',
      lines: ['Current week (all models): 12% used', 'Current week (Sonnet only): 3% used'],
    },
    { n: 2, time: 't', kind: 'verdict', item: 'R0', verdict: 'REWORK', hash: 'h0', agentId: 'a' },
    { n: 3, time: 't', kind: 'revision', hash: 'h0', reason: 'the finish list at the handover' },
  ]);

  const head = writeReport(state, restorePoint, process.env).head.split('\n');

  assert.deepEqual([...head.slice(0, 2), head.find((line) => line.startsWith('- Weekly'))], [
    `afk run ${ state.runId }: off, no finish check has run; you ended the run with /afk off `
      + 'or /afk undo, and a goal of the handover is not verified.',
    '- Goals not verified: the start check R0 found a goal the list can pass without (REWORK).',
    '- Weekly limit: at the start, 2026-12-20T01:00:00Z, Current week (all models): 12% used, '
      + 'Current week (Sonnet only): 3% used; at the end, not read, since /afk off and /afk undo '
      + 'end a run without a reading; other sessions spend it too.',
  ]);
});

test('lists the last direction row, the direction reviews and the weekly limit readings', (t) => {
  const run = makeAfkRun(t);
  const restorePoint = getRestorePoint(run);
  const state: RunState = {
    ...run.state,
    endedAt: new Date().toISOString(),
    endReason: 'finished',
  };
  const direction = { kind: 'direction', drift: 'none' };
  const judge = { time: 't', kind: 'judge', diff: 'judge/D.diff', hash: 'h' };
  const verdict = { time: 't', kind: 'verdict', hash: 'h', agentId: 'a' };
  const check = { time: 't', kind: 'check', scope: 'direction', done: [], ready: [] };

  writeRecordRows(state, [
    { n: 1, time: 't', kind: 'limit', phase: 'start', cause: 'claude -p /usage exited 1' },
    {
      ...direction, n: 2, time: '2026-12-20T01:30:00.000Z', stand: 'G1 not started',
      next: 'start S2',
    },
    { ...judge, n: 3, item: 'D1' },
    { ...verdict, n: 4, item: 'D1', verdict: 'REWORK' },
    { ...verdict, n: 5, item: 'D1', verdict: 'APPROVE' },
    { ...judge, n: 6, item: 'D2' },
    { ...verdict, n: 7, item: 'D2', verdict: 'REWORK' },
    {
      ...direction, n: 8, time: '2026-12-20T02:00:00.000Z', stand: 'G1 half done',
      spent: 'G1: 30', next: 'start S3', previous: 'S2 started',
    },
    {
      n: 9, time: '2026-12-20T03:00:00.000Z', kind: 'limit', phase: 'end',
      lines: ['Current week (all models): 40% used'],
    },
    // Asked, and its review returned no verdict.
    { ...judge, n: 10, item: 'D3' },
    { ...check, n: 11, review: { id: 'D1', causes: ['hour'] } },
    { ...check, n: 12, review: { id: 'D2', causes: ['hour'] } },
    { ...check, n: 13, review: { id: 'D3', causes: ['hour'] } },
    // A judge row whose check row was not written, so its review was never asked.
    { ...judge, n: 14, item: 'D4' },
  ]);

  const report = writeReport(state, restorePoint, process.env);

  assert.deepEqual(
    [
      report.head.split('\n').slice(2, 6),
      getSection(readFileSync(report.path, 'utf8'), 'Direction'),
    ],
    [
      [
        '- Direction: 2 rows; the last, at 2026-12-20T02:00:00Z: G1 half done; drift: none; '
          + 'next: start S3.',
        '- Direction reviews: 3 asked, 2 with a verdict, 1 with none; REWORK in D2.',
        '- Launches by agent type since the handover: none.',
        '- Weekly limit: not read at the start: claude -p /usage exited 1; at the end, '
          + '2026-12-20T03:00:00Z, Current week (all models): 40% used; other sessions spend it '
          + 'too.',
      ],
      [
        '- Row 2, 2026-12-20T01:30:00.000Z: G1 not started; drift: none; next: start S2',
        '- Row 8, 2026-12-20T02:00:00.000Z: G1 half done; spent: G1: 30; drift: none; next: start S3; '
          + 'previous: S2 started',
      ].join('\n'),
    ],
  );
});

test('counts the session\'s allowed launches since the start by type, nested ones too', (t) => {
  const run = makeAfkRun(t);
  const restorePoint = getRestorePoint(run);
  const later = new Date(Date.parse(run.state.startedAt) + 1000).toISOString();
  const launch = (subject: string, given: object = {}): void => {
    recordAgentRow(run.dataDir, {
      time: later, sessionId: run.sessionId, subject, allowed: true, reason: '',
      hook: 'launch', description: '[deep] S3 build', toolUseId: undefined,
      promptId: undefined, model: undefined, effort: undefined, callerId: undefined, ...given,
    });
  };

  launch('orchestra:finisher', { time: '2026-01-01T00:00:00.000Z' });
  launch('orchestra:finisher');
  launch('orchestra:diff-reviewer', { callerId: 'agent-1' });
  launch('orchestra:finisher');
  launch('orchestra:builder', { sessionId: 'other-session' });
  launch('orchestra:plan-writer', { allowed: false });
  launch('orchestra:bug-hunter');

  const head = writeReport(run.state, restorePoint, run.env).head.split('\n');

  assert.equal(
    head.find((line) => line.startsWith('- Launches')),
    '- Launches by agent type since the handover: 2 orchestra:finisher, '
      + '1 orchestra:bug-hunter, 1 orchestra:diff-reviewer.',
  );
});

test('counts no launch after the end of a run that has ended', (t) => {
  const run = makeAfkRun(t);
  const restorePoint = getRestorePoint(run);
  const at = (seconds: number): string =>
    new Date(Date.parse(run.state.startedAt) + seconds * 1000).toISOString();
  const state: RunState = { ...run.state, endedAt: at(2), endReason: 'off' };
  const launch = (time: string, subject: string): void => {
    recordAgentRow(run.dataDir, {
      time, sessionId: run.sessionId, subject, allowed: true, reason: '', hook: 'launch',
      description: '[deep] S3 build', toolUseId: undefined, promptId: undefined,
      model: undefined, effort: undefined, callerId: undefined,
    });
  };

  launch(at(1), 'orchestra:finisher');
  launch(at(2), 'orchestra:diff-reviewer');
  launch(at(3), 'orchestra:builder');

  const head = writeReport(state, restorePoint, run.env).head.split('\n');

  assert.equal(
    head.find((line) => line.startsWith('- Launches')),
    '- Launches by agent type since the handover: 1 orchestra:diff-reviewer, '
      + '1 orchestra:finisher.',
  );
});

test('counts the commits on the plan\'s branches once in a run bound to a plan', (t) => {
  const text = '# work\n\n## Slices\n\n| Id | Intent | Needs |\n|---|---|---|\n'
    + '| S01 | a | none |\n| S02 | b | none |\n';
  const run = makeAfkRun(t, {
    files: [{ path: `.yapus/plans/${ MASTER_PLAN }/plan.md`, text }],
    state: { plan: MASTER_PLAN, planSource: 'prompt-log' },
  });
  const root = run.projectRoot;
  const restorePoint = getRestorePoint(run);

  runGit(['switch', '--quiet', '--create', 'feat/x'], root);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'a'], root);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'b'], root);
  runGit(['branch', 'feat/x-s02'], root);
  commitOn(run, 'feat/x-s02');
  runGit(['branch', 'feat/other', restorePoint.commit], root);
  commitOn(run, 'feat/other');
  // Another work's branch, named as the plan's branch and no row of it.
  runGit(['branch', 'feat/x-export', restorePoint.commit], root);
  commitOn(run, 'feat/x-export');

  const { head } = writeReport(run.state, restorePoint, process.env);

  assert.deepEqual(head.split('\n').filter((line) => line.startsWith('- Commits')), [
    '- Commits on the plan\'s branches since the handover, information only, each counted once: '
      + `3 in all; \`feat/x\` 2, \`feat/x-s02\` 1 more. ${ NO_FENCES }`,
  ]);
});

test('counts the moved branches\' commits once when the plan names no branch', (t) => {
  const run = makePlanRun(t);
  const restorePoint = getRestorePoint(run);

  moveTwoWorktreeBranches(t, run);

  const { head } = writeReport(run.state, restorePoint, process.env);

  assert.deepEqual(head.split('\n').filter((line) => line.startsWith('- Commits')), [
    `${ MOVED_COMMITS_LABEL }3 in all; \`feat/landing\` 2, \`feat/next\` 1 more. ${ NO_FENCES }`,
  ]);
});

test('counts the plan\'s branches alone when finish.json names a branch', (t) => {
  const run = makePlanRun(t);
  const restorePoint = getRestorePoint(run);

  moveTwoWorktreeBranches(t, run);
  writeBranchList(run, LANDING);

  const { head } = writeReport(run.state, restorePoint, process.env);

  assert.deepEqual(head.split('\n').filter((line) => line.startsWith('- Commits')), [
    '- Commits on the plan\'s branches since the handover, information only, each counted once: '
      + `2 in all; \`feat/landing\` 2. ${ NO_FENCES }`,
  ]);
});

test('counts the work root\'s own commits beside a named branch in another worktree', (t) => {
  const run = makePlanRun(t);
  const restorePoint = getRestorePoint(run);
  const landing = addLandingWorktree(t, run, LANDING);

  for (const name of ['a', 'b', 'c']) {
    runGit(['commit', '--quiet', '--allow-empty', '--message', name], landing);
  }

  runGit(['switch', '--quiet', '--create', 'wip'], run.projectRoot);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'stray a'], run.projectRoot);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'stray b'], run.projectRoot);
  writeBranchList(run, LANDING);

  const commitsLine = (): string | undefined =>
    writeReport(run.state, restorePoint, process.env).head.split('\n')
      .find((line) => line.startsWith('- Commits'));
  const label = '- Commits on the plan\'s branches since the handover, information only, '
    + 'each counted once: ';
  const withStray = commitsLine();

  runGit(['reset', '--quiet', '--hard', restorePoint.commit], run.projectRoot);

  assert.deepEqual([withStray, commitsLine()], [
    `${ label }5 in all; \`feat/landing\` 3, \`wip\` 2 more. ${ NO_FENCES }`,
    `${ label }3 in all; \`feat/landing\` 3. ${ NO_FENCES }`,
  ]);
});

test('counts a branch the run switched to from its copy at the handover', (t) => {
  const run = makePlanRun(t);
  const root = run.projectRoot;

  // A branch two commits ahead of main at the handover.
  runGit(['branch', 'feat/x'], root);
  commitOn(run, 'feat/x');
  commitOn(run, 'feat/x');

  const restorePoint = getRestorePoint(run);

  // The start copies each branch at its own tip.
  runGit(['update-ref', `refs/yapus/afk/${ run.state.runId }/heads/feat/x`, 'feat/x'], root);
  runGit(['switch', '--quiet', 'feat/x'], root);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'the run\'s'], root);
  writeBranchList(run, 'feat/x');

  const { head } = writeReport(run.state, restorePoint, process.env);

  assert.deepEqual(head.split('\n').filter((line) => line.startsWith('- Commits')), [
    '- Commits on the plan\'s branches since the handover, information only, each counted once: '
      + `1 in all; \`feat/x\` 1. ${ NO_FENCES }`,
  ]);
});

test('lists and counts only the run\'s commits on a branch it switched to, with no plan', (t) => {
  const run = makeAfkRun(t);
  const root = run.projectRoot;

  // A branch two commits ahead of the checked-out one at the handover.
  runGit(['branch', 'feat/x'], root);
  commitOn(run, 'feat/x');
  commitOn(run, 'feat/x');

  const restorePoint = getRestorePoint(run);

  // The start copies each branch at its own tip.
  runGit(['update-ref', `refs/yapus/afk/${ run.state.runId }/heads/feat/x`, 'feat/x'], root);
  runGit(['switch', '--quiet', 'feat/x'], root);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'the run\'s'], root);

  const report = writeReport(run.state, restorePoint, process.env);

  assert.deepEqual(
    [
      report.head.split('\n').find((line) => line.startsWith('- Commits')),
      getSection(readFileSync(report.path, 'utf8'), 'Commits since the handover'),
    ],
    [
      `- Commits since the handover: 1. ${ NO_FENCES }`,
      runGit(['log', '--format=- `%h` %s', 'HEAD^..HEAD'], root).trimEnd(),
    ],
  );
});

test('says the moved branches\' commits were not read when git fails', (t) => {
  const run = makePlanRun(t);
  const root = run.projectRoot;

  runGit(['branch', OLD], root);

  const restorePoint = getRestorePoint(run);
  const tree = runGit(['rev-parse', 'HEAD^{tree}'], root).trim();
  const parent = runGit(['commit-tree', tree, '-m', 'lost'], root).trim();
  const tip = runGit(['commit-tree', tree, '-p', parent, '-m', 'old'], root).trim();

  // A tip whose parent git no longer holds, so counting its commits fails.
  runGit(['update-ref', `refs/heads/${ OLD }`, tip], root);
  rmSync(runGit(
    ['rev-parse', '--path-format=absolute', '--git-path', `objects/${ parent.slice(0, 2) }/${
      parent.slice(2) }`],
    root,
  ).trim());

  const { head } = writeReport(run.state, restorePoint, process.env);
  const lines = head.split('\n').filter((line) => line.startsWith('- Commits'));

  assert.equal(lines.length, 1);
  assert.ok(
    String(lines[0]).startsWith(`${ MOVED_COMMITS_LABEL }not read, git rev-list --count `),
    lines[0],
  );
  assert.ok(String(lines[0]).endsWith(`. ${ NO_FENCES }`), lines[0]);
});

function makeScene(t: TestContext): Scene {
  const run = makeAfkRun(t, {
    files: [{ path: 'src/legacy/old.ts', text: 'old\n' }, { path: 'README.md', text: 'r\n' }],
  });
  const restorePoint = getRestorePoint(run);
  const state: RunState = {
    ...run.state,
    endedAt: new Date().toISOString(),
    endReason: 'time-limit',
  };

  runGit(['switch', '--quiet', '--create', 'afk/run'], run.projectRoot);

  for (const name of ['a', 'b']) {
    writeFileSync(join(run.projectRoot, `${ name }.ts`), `${ name }\n`);
    runGit(['add', '--all'], run.projectRoot);
    runGit(['commit', '--quiet', '--message', `add ${ name }`], run.projectRoot);
  }

  mkdirSync(join(run.projectRoot, 'docs'));
  writeFileSync(join(run.projectRoot, 'docs', 'new.md'), 'new\n');
  writeFileSync(join(state.runDirectory, 'finish.json'), JSON.stringify(FINISH));
  writeFileSync(join(state.runDirectory, 'finish-results.json'), JSON.stringify(RESULTS));
  writeFileSync(
    join(state.runDirectory, 'record.jsonl'),
    `${ [...ROWS, getCacheBackup(run, state)].map((row) => JSON.stringify(row)).join('\n') }\n`
      + '{damaged\n',
  );
  writeModelRow(state, 2, { run: 'earlier-run' });
  writeModelRow(state, 4);

  return { run, state, restorePoint };
}

// A run on a master plan whose Sub-plans rows name the branches in order, in
// a repository whose branch is master.
function makeMasterRun(t: TestContext, branches: readonly string[]): AfkRun {
  const rows = branches.map((branch, index) =>
    `| SP${ String(index + 1) } | part | \`${ branch }\` |`);
  const text = [
    '# work', '', '## Sub-plans', '', '| Id | Name | Branch |', '|---|---|---|', ...rows, '',
  ].join('\n');
  const run = makeAfkRun(t, {
    files: [{ path: `.yapus/plans/${ MASTER_PLAN }/plan.md`, text }],
    state: { plan: MASTER_PLAN, planSource: 'master' },
  });

  runGit(['branch', '--move', 'master'], run.projectRoot);
  // The report's git reads the machine's global and system config; an empty
  // local value overrides both and reads as unset.
  runGit(['config', 'init.defaultBranch', ''], run.projectRoot);

  return run;
}

// A run bound to a single plan, in a repository whose branch is main.
function makePlanRun(t: TestContext): AfkRun {
  const run = makeAfkRun(t, {
    files: [{ path: `.yapus/plans/${ MASTER_PLAN }/plan.md`, text: '# work\n' }],
    state: { plan: MASTER_PLAN, planSource: 'prompt-log' },
  });

  runGit(['branch', '--move', 'main'], run.projectRoot);

  return run;
}

// Opens LANDING in a worktree with 2 commits, then feat/next in another
// worktree from LANDING's tip with 1 more, so the two share 2 commits.
function moveTwoWorktreeBranches(t: TestContext, run: AfkRun): void {
  const landing = addLandingWorktree(t, run, LANDING);
  const next = join(makeTempDir(t), 'next');

  runGit(['commit', '--quiet', '--allow-empty', '--message', 'a'], landing);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'b'], landing);
  runGit(['worktree', 'add', '--quiet', '-b', 'feat/next', next, LANDING], run.projectRoot);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'c'], next);
}

function writeRecordRows(state: RunState, rows: readonly object[]): void {
  writeFileSync(
    join(state.runDirectory, 'record.jsonl'),
    `${ rows.map((row) => JSON.stringify(row)).join('\n') }\n`,
  );
}

// The model row decide writes into the person's decision record for the
// run's decision row n, in its file of 2026-12, with the run's id and
// project unless given.
function writeModelRow(
  state: RunState,
  runRow: number,
  given: { readonly run?: string; readonly project?: string } = {},
): void {
  appendDecisionRow(String(state.recordDirectory), {
    kind: 'model', project: given.project ?? state.projectRoot, session: 'afk-session',
    run: given.run ?? state.runId, runRow, subject: 's', choice: 'c', reason: 'r', source: 'plan',
  }, MODEL_ROW_TIME);
}

// The backup row of a file the run deleted under the legacy fence, inside the
// project and in neither git tree.
function getCacheBackup(run: AfkRun, state: RunState): BackupRow {
  const original = join(run.projectRoot, 'src', 'legacy', 'cache.tmp');

  return {
    n: ROWS.length + 1,
    time: 't',
    kind: 'backup',
    original,
    copy: join(state.runDirectory, 'backups', original),
    bytes: 3,
  };
}

// Points refs/remotes/origin/HEAD at the branch, as a clone of a remote whose
// default branch it is would.
function setOriginHead(run: AfkRun, branch: string): void {
  runGit(['update-ref', `refs/remotes/origin/${ branch }`, 'HEAD'], run.projectRoot);
  runGit(
    ['symbolic-ref', 'refs/remotes/origin/HEAD', `refs/remotes/origin/${ branch }`],
    run.projectRoot,
  );
}

// Writes the run's finish.json with no item and no fence, naming the branch.
function writeBranchList(run: AfkRun, branch: string): void {
  writeFileSync(
    join(run.state.runDirectory, 'finish.json'),
    JSON.stringify({ branch, items: [], fences: [] }),
  );
}

// Moves the branch by one empty commit, with no checkout.
function commitOn(run: AfkRun, branch: string): void {
  const root = run.projectRoot;
  const ref = `refs/heads/${ branch }`;
  const commit = runGit(['commit-tree', `${ ref }^{tree}`, '-p', ref, '-m', 'landing'], root);

  runGit(['update-ref', ref, commit.trim()], root);
}

// The head's commits line, then its lines for push, pull request and merge.
function getLandingLines(head: string): string[] {
  return [
    ...head.split('\n').filter((line) => line.startsWith('- Commits')),
    ...getReadyLines(head),
  ];
}

// Opens LANDING in a worktree with 2 commits, returning its real path, and
// moves OLD, checked out nowhere, by one.
function moveTwoBranches(t: TestContext, run: AfkRun): string {
  const landing = addLandingWorktree(t, run, LANDING);

  runGit(['commit', '--quiet', '--allow-empty', '--message', 'a'], landing);
  runGit(['commit', '--quiet', '--allow-empty', '--message', 'b'], landing);
  commitOn(run, OLD);

  return landing;
}

// The head's lines for push, pull request and merge, then the line of the
// branches that moved.
function getMovedLines(head: string): string[] {
  return head.split('\n').filter((line) =>
    ['- Push', '- Merge', '- Branches moved'].some((start) => line.startsWith(start)));
}

// The head's lines but those on the goals, the direction, the launches and
// the weekly limit.
function dropRunLines(head: string): string[] {
  return head.split('\n').filter((line) => !RUN_LINES.some((start) => line.startsWith(start)));
}

// The head's lines for push, pull request and merge.
function getReadyLines(head: string): string[] {
  return head.split('\n')
    .filter((line) => line.startsWith('- Push') || line.startsWith('- Merge'));
}

// The head's lines for push, pull request and merge, with those that say why
// the waits or the sub-plan branches were not read.
function getSubPlanLines(head: string): string[] {
  return head.split('\n').filter((line) => SUB_PLAN_LINES.some((start) => line.startsWith(start)));
}

// The handover of the run as now: HEAD, a commit of the working tree's stamp
// and the checked-out branch, with the refs of the restore point: the index
// and the working tree, and a copy of each branch and of a tag v1.
function getRestorePoint(run: AfkRun): RestorePoint {
  const root = run.projectRoot;
  const prefix = `refs/yapus/afk/${ run.state.runId }`;
  const commit = runGit(['rev-parse', 'HEAD'], root).trim();
  const args = ['commit-tree', getTreeStamp(root), '-p', commit, '-m', 'work tree'];
  const workTree = runGit(args, root).trim();
  const branch = getBranch(run);

  runGit(['tag', 'v1'], root);

  const copies = runGit(['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/tags'], root)
    .split('\n')
    .filter((ref) => ref !== '')
    .map((ref) => `${ prefix }/${ ref.slice('refs/'.length) }`);

  for (const ref of [`${ prefix }/index`, `${ prefix }/working-tree`, ...copies]) {
    runGit(['update-ref', ref, ref.endsWith('/working-tree') ? workTree : commit], root);
  }

  return { commit, workTree, branch: branch === '' ? undefined : `refs/heads/${ branch }` };
}

// The handover of a run in its work root as now: HEAD, a commit of the
// working tree's stamp and the checked-out branch, with no restore refs.
function getWorkRestorePoint(state: RunState): RestorePoint {
  const commit = runGit(['rev-parse', 'HEAD'], state.workRoot).trim();
  const args = ['commit-tree', getTreeStamp(state.workRoot), '-p', commit, '-m', 'work tree'];
  const branch = runGit(['branch', '--show-current'], state.workRoot).trim();

  return {
    commit,
    workTree: runGit(args, state.workRoot).trim(),
    branch: branch === '' ? undefined : `refs/heads/${ branch }`,
  };
}

function getBranch(run: AfkRun): string {
  return runGit(['branch', '--show-current'], run.projectRoot).trim();
}

// The lines under a heading of the report, up to the next heading, trimmed.
function getSection(text: string, heading: string): string {
  const start = text.indexOf(`\n## ${ heading }\n`);
  const body = text.slice(start + heading.length + 5);
  const end = body.indexOf('\n## ');

  return (end === -1 ? body : body.slice(0, end)).trim();
}
