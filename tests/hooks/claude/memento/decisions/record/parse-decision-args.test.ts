import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  parseDecisionArgs,
} from '../../../../../../hooks/shared/decisions/parse-decision-args.ts';

const QUOTE = ['--quote', 'use JSON'];

test('reads decide with its question, choice and quote in any order', () => {
  assert.deepEqual(
    parseDecisionArgs(['decide', ...QUOTE, '--choice', 'JSON', '--question', 'Which format?']),
    {
      kind: 'request',
      request: { kind: 'decide', question: 'Which format?', choice: 'JSON', quote: 'use JSON' },
    },
  );
});

test('reads agree with its choice and quote in any order', () => {
  assert.deepEqual(parseDecisionArgs(['agree', ...QUOTE, '--choice', 'agreement 0123456789ab']), {
    kind: 'request',
    request: { kind: 'agree', choice: 'agreement 0123456789ab', quote: 'use JSON' },
  });
});

test('reads agree with the answer of a question box in place of a quote', () => {
  const answer = ['--answer', 'Approve (Recommended)'];

  assert.deepEqual(parseDecisionArgs(['agree', ...answer, '--choice', 'agreement 0123456789ab']), {
    kind: 'request',
    request: {
      kind: 'agree-box',
      choice: 'agreement 0123456789ab',
      answer: 'Approve (Recommended)',
    },
  });
});

test('reads correct with and without its question and the id it corrects', () => {
  assert.deepEqual(parseDecisionArgs(['correct', '--choice', 'YAML', ...QUOTE]), {
    kind: 'request',
    request: { kind: 'correct', choice: 'YAML', quote: 'use JSON' },
  });
  assert.deepEqual(
    parseDecisionArgs([
      'correct', '--choice', 'YAML', ...QUOTE, '--question', 'Which?', '--corrects', '2026-12:4',
    ]),
    {
      kind: 'request',
      request: {
        kind: 'correct',
        choice: 'YAML',
        quote: 'use JSON',
        question: 'Which?',
        corrects: '2026-12:4',
      },
    },
  );
});

test('reads correct and confirm of a row number, with and without the run', () => {
  assert.deepEqual(parseDecisionArgs(['correct', '3', '--choice', 'YAML', ...QUOTE]), {
    kind: 'request',
    request: { kind: 'correct-run', row: 3, choice: 'YAML', quote: 'use JSON' },
  });
  assert.deepEqual(parseDecisionArgs(['confirm', '3', ...QUOTE, '--run', '01T10-00-00Z_s']), {
    kind: 'request',
    request: { kind: 'confirm-run', row: 3, quote: 'use JSON', run: '01T10-00-00Z_s' },
  });
});

test('reads lesson with and without its path, with no quote', () => {
  assert.deepEqual(
    parseDecisionArgs(['lesson', '2026-12:4', '--reason', 'will not recur', '--home', 'nothing']),
    {
      kind: 'request',
      request: { kind: 'lesson', row: '2026-12:4', home: 'nothing', reason: 'will not recur' },
    },
  );
  assert.deepEqual(
    parseDecisionArgs([
      'lesson', '2026-12:4', '--home', 'project', '--path', 'a.md', '--reason', 'here only',
    ]),
    {
      kind: 'request',
      request: {
        kind: 'lesson', row: '2026-12:4', home: 'project', path: 'a.md', reason: 'here only',
      },
    },
  );
});

test('names a missing quote apart from the usage', () => {
  assert.deepEqual(
    parseDecisionArgs(['decide', '--question', 'Which?', '--choice', 'JSON']),
    { kind: 'no-quote' },
  );
  assert.deepEqual(parseDecisionArgs(['correct', '--choice', 'YAML']), { kind: 'no-quote' });
  assert.deepEqual(parseDecisionArgs(['correct', '2', '--choice', 'YAML']), { kind: 'no-quote' });
  assert.deepEqual(parseDecisionArgs(['confirm', '2']), { kind: 'no-quote' });
  assert.deepEqual(parseDecisionArgs(['agree', '--choice', 'a']), { kind: 'no-quote' });
});

test('is the usage for anything else', () => {
  const argsList = [
    [],
    ['write', ...QUOTE],
    ['decide', '--choice', 'JSON', ...QUOTE],
    ['decide', '--question', 'Which?', '--choice', ' ', ...QUOTE],
    ['decide', '--question', 'Which?', '--choice', 'JSON', ...QUOTE, ...QUOTE],
    ['decide', '--question', 'Which?', '--choice', 'JSON', '--quote'],
    ['agree', ...QUOTE],
    ['agree', '--question', 'Which?', '--choice', 'a', ...QUOTE],
    ['agree', '2', '--choice', 'a', ...QUOTE],
    ['agree', '--choice', 'a', '--answer', 'Approve', ...QUOTE],
    ['agree', '--answer', 'Approve'],
    ['decide', '--question', 'Which?', '--choice', 'a', '--answer', 'Approve'],
    ['correct', '--choice', 'YAML', ...QUOTE, '--run', 'r'],
    ['correct', '2', '--choice', 'YAML', ...QUOTE, '--corrects', '2026-12:1'],
    ['confirm', ...QUOTE],
    ['confirm', '0', ...QUOTE],
    ['confirm', '2', '--choice', 'YAML', ...QUOTE],
    ['sorting', '2026-12:4'],
    ['lesson', '2026-12:4', '--home', 'nothing'],
    ['lesson', '2026-12:4', '--home', 'nothing', '--reason', ' '],
    ['lesson', '2026-12:4', '--home', 'rules', '--reason', 'r'],
    ['lesson', '2026-12:4', '--reason', 'r'],
    ['lesson', '--home', 'nothing', '--reason', 'r'],
    ['lesson', ' ', '--home', 'nothing', '--reason', 'r'],
    ['lesson', '2026-12:4', '--home', 'nothing', '--reason', 'r', ...QUOTE],
  ];

  assert.deepEqual(
    argsList.map((args) => parseDecisionArgs(args)),
    argsList.map(() => ({ kind: 'usage' })),
  );
});
