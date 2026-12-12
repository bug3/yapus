import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  parseRecordArgs,
} from '../../../../../../hooks/claude/delegator/afk/record/parse-record-args.ts';

const DECIDE = [
  'decide',
  '--subject', 'the config format',
  '--choice', 'JSON',
  '--reason', 'the project reads JSON already',
  '--way-back', 'revert the commit',
];

test('reads a decision taken by recommendation with the four texts', () => {
  assert.deepEqual(parseRecordArgs(DECIDE), {
    kind: 'decide',
    source: 'recommendation',
    subject: 'the config format',
    choice: 'JSON',
    reason: 'the project reads JSON already',
    wayBack: 'revert the commit',
    publicInterface: false,
  });
});

test('reads the source, the question row and the public-interface flag in any order', () => {
  const args = [...DECIDE, '--public-interface', '--question', '4', '--source', 'plan'];

  assert.deepEqual(parseRecordArgs(args), {
    kind: 'decide',
    source: 'plan',
    question: 4,
    subject: 'the config format',
    choice: 'JSON',
    reason: 'the project reads JSON already',
    wayBack: 'revert the commit',
    publicInterface: true,
  });
});

test('reads a decision taken from the agreement', () => {
  assert.deepEqual(parseRecordArgs([...DECIDE, '--source', 'agreement']), {
    kind: 'decide',
    source: 'agreement',
    subject: 'the config format',
    choice: 'JSON',
    reason: 'the project reads JSON already',
    wayBack: 'revert the commit',
    publicInterface: false,
  });
});

test('reads a decision by precedents with their ids, each trimmed', () => {
  const args = [...DECIDE, '--precedents', '2026-11:3, 2026-12:14', '--source', 'precedent'];

  assert.deepEqual(parseRecordArgs(args), {
    kind: 'decide',
    source: 'precedent',
    precedents: ['2026-11:3', '2026-12:14'],
    subject: 'the config format',
    choice: 'JSON',
    reason: 'the project reads JSON already',
    wayBack: 'revert the commit',
    publicInterface: false,
  });
});

test('reads a rule proposal for every project with the decision rows it comes from', () => {
  const args = [
    'propose',
    '--decisions', '7, 12',
    '--scope', 'all',
    '--reason', 'the person took JSON twice',
    '--rule', 'Write configuration as JSON.',
  ];

  assert.deepEqual(parseRecordArgs(args), {
    kind: 'propose',
    rule: 'Write configuration as JSON.',
    scope: 'all',
    reason: 'the person took JSON twice',
    decisions: [7, 12],
  });
});

test('reads a rule proposal for the project with no decision rows', () => {
  const args = ['propose', '--rule', 'r', '--scope', 'project', '--reason', 'why'];

  assert.deepEqual(parseRecordArgs(args), {
    kind: 'propose',
    rule: 'r',
    scope: 'project',
    reason: 'why',
  });
});

test('keeps a text with quotes, a dollar sign, a semicolon and a backtick whole', () => {
  const text = 'it\'s "x"; $HOME `y`';
  const parsed = parseRecordArgs(['revise', '--reason', text]);

  assert.deepEqual(parsed, { kind: 'revise', reason: text });
});

test('reads a hold, a revision and a judge', () => {
  assert.deepEqual(
    [
      parseRecordArgs(['hold', 'F3', '12']),
      parseRecordArgs(['revise', '--reason', 'F2 has no command']),
      parseRecordArgs(['judge', 'F10']),
    ],
    [
      { kind: 'hold', item: 'F3', row: 12 },
      { kind: 'revise', reason: 'F2 has no command' },
      { kind: 'judge', item: 'F10' },
    ],
  );
});

test('reads ask with two items', () => {
  const args = ['ask', 'F2', 'F5', '--source', 'plan', '--reason', 'plan:42', '--question', 'Ok?'];

  assert.deepEqual(parseRecordArgs(args), {
    kind: 'ask',
    items: ['F2', 'F5'],
    question: 'Ok?',
    reason: 'plan:42',
    source: 'plan',
  });
});

test('reads ask with one item and no source as the run\'s own finding', () => {
  const args = ['ask', 'F1', '--question', 'Ok?', '--reason', 'unreachable'];

  assert.deepEqual(parseRecordArgs(args), {
    kind: 'ask',
    items: ['F1'],
    question: 'Ok?',
    reason: 'unreachable',
  });
});

test('reads a search of one group and of two, each group one argument', () => {
  assert.deepEqual(
    [
      parseRecordArgs(['search', 'config format']),
      parseRecordArgs(['search', 'config format', 'yapılandırma biçimi']),
    ],
    [
      { kind: 'search', groups: ['config format'] },
      { kind: 'search', groups: ['config format', 'yapılandırma biçimi'] },
    ],
  );
});

const REFUSED: readonly (readonly string[])[] = [
  [],
  ['note'],
  DECIDE.slice(0, -2),
  [...DECIDE, '--choice', 'YAML'],
  [...DECIDE, '--source', 'guess'],
  [...DECIDE, '--source', 'precedent'],
  [...DECIDE, '--precedents', '2026-11:3'],
  [...DECIDE, '--source', 'plan', '--precedents', '2026-11:3'],
  [...DECIDE, '--source', 'precedent', '--precedents', '2026-11:3,'],
  [...DECIDE, '--source', 'precedent', '--precedents', '2026-11:3, '],
  [...DECIDE, '--source', 'precedent', '--precedents', '2026-11:3,2026-11:3'],
  [...DECIDE, '--question', '0'],
  [...DECIDE, '--question', 'x'],
  [...DECIDE, '--public-interface', '--public-interface'],
  [...DECIDE, 'extra'],
  ['decide', '--subject', '', '--choice', 'a', '--reason', 'b', '--way-back', 'c'],
  [...DECIDE.slice(0, -1)],
  ['propose', '--rule', 'r', '--scope', 'session', '--reason', 'why'],
  ['propose', '--rule', 'r', '--scope', 'All', '--reason', 'why'],
  ['propose', '--rule', 'r', '--reason', 'why'],
  ['propose', '--scope', 'all', '--reason', 'why'],
  ['propose', '--rule', 'r', '--scope', 'all'],
  ['propose', '--rule', 'r', '--scope', 'all', '--reason', 'why', '--decisions', '0'],
  ['propose', '--rule', 'r', '--scope', 'all', '--reason', 'why', '--decisions', '7,x'],
  ['propose', '--rule', 'r', '--scope', 'all', '--reason', 'why', '--decisions', '7,7'],
  ['propose', '--rule', 'r', '--scope', 'all', '--reason', 'why', '--decisions', '7,'],
  ['propose', '--rule', 'r', '--scope', 'all', '--reason', 'why', 'extra'],
  ['hold', 'F3'],
  ['hold', 'F0', '1'],
  ['hold', 'f3', '1'],
  ['hold', 'F3', '1.5'],
  ['hold', 'F3', '1', '2'],
  ['revise'],
  ['revise', '--reason'],
  ['revise', '--reason', ''],
  ['revise', 'why'],
  ['judge'],
  ['judge', 'F1', 'F2'],
  ['judge', 'A1'],
  ['ask'],
  ['ask', '--question', 'q', '--reason', 'r'],
  ['ask', 'F1', 'F1', '--question', 'q', '--reason', 'r'],
  ['ask', 'F1', '--question', 'q'],
  ['ask', 'F1', '--reason', 'r'],
  ['ask', 'F1', '--question', '', '--reason', 'r'],
  ['ask', 'F1', '--question', 'q', '--reason', 'r', '--source', 'recommendation'],
  ['ask', 'F1', '--question', 'q', '--reason', 'r', '--source', 'plan', '--source', 'plan'],
  ['ask', 'F1', '--question', 'q', '--reason', 'r', 'F2'],
  ['ask', 'f1', '--question', 'q', '--reason', 'r'],
  ['ask', 'F1', '--question', 'q', '--reason', 'r', '--public-interface'],
  ['search'],
  ['search', ''],
  ['search', 'config', ''],
];

for (const args of REFUSED) {
  test(`refuses ${ JSON.stringify(args) }`, () => {
    assert.equal(parseRecordArgs(args), undefined);
  });
}
