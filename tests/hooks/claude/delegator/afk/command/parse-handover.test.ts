import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  parseHandover,
} from '../../../../../../hooks/claude/delegator/afk/command/parse-handover.ts';

const HOURS_REFUSAL = '--hours takes hours above 0 and at most 72, with at most two decimals, '
  + 'such as --hours 3 or --hours 0.25; got ';

test('reads bare /afk as a start of 12 hours with nested sessions and no text', () => {
  assert.deepEqual(parseHandover('/afk'), {
    kind: 'start',
    hours: 12,
    nestedSessions: true,
    text: undefined,
  });
});

test('reads the text after the command as typed, its inner lines kept', () => {
  assert.deepEqual(parseHandover('/afk  it\'s "done";\n`npm test` passes $X  '), {
    kind: 'start',
    hours: 12,
    nestedSessions: true,
    text: 'it\'s "done";\n`npm test` passes $X',
  });
});

test('reads the command with the plugin prefix', () => {
  assert.deepEqual(parseHandover('/delegator:afk --hours 3 finish'), {
    kind: 'start',
    hours: 3,
    nestedSessions: true,
    text: 'finish',
  });
});

test('reads --hours with two decimals', () => {
  assert.deepEqual(parseHandover('/afk --hours 0.25'), {
    kind: 'start',
    hours: 0.25,
    nestedSessions: true,
    text: undefined,
  });
});

test('reads --no-nested alone and before --hours', () => {
  const handovers = [
    parseHandover('/afk --no-nested x'),
    parseHandover('/afk --no-nested --hours 2 x'),
  ];

  assert.deepEqual(handovers, [
    { kind: 'start', hours: 12, nestedSessions: false, text: 'x' },
    { kind: 'start', hours: 2, nestedSessions: false, text: 'x' },
  ]);
});

test('reads --no-nested after --hours', () => {
  assert.deepEqual(parseHandover('/afk --hours 72 --no-nested'), {
    kind: 'start',
    hours: 72,
    nestedSessions: false,
    text: undefined,
  });
});

test('refuses --hours 0, 73, three decimals, a word and nothing', () => {
  assert.deepEqual(
    [
      parseHandover('/afk --hours 0 x'),
      parseHandover('/afk --hours 73 x'),
      parseHandover('/afk --hours 0.125 x'),
      parseHandover('/afk --hours three x'),
      parseHandover('/afk --hours'),
    ],
    [
      { kind: 'failure', detail: `${ HOURS_REFUSAL }0` },
      { kind: 'failure', detail: `${ HOURS_REFUSAL }73` },
      { kind: 'failure', detail: `${ HOURS_REFUSAL }0.125` },
      { kind: 'failure', detail: `${ HOURS_REFUSAL }three` },
      { kind: 'failure', detail: `${ HOURS_REFUSAL }nothing` },
    ],
  );
});

test('refuses an option given twice', () => {
  assert.deepEqual(parseHandover('/afk --hours 2 --hours 3 x'), {
    kind: 'failure',
    detail: '--hours is given twice; give it once, before the text',
  });
});

test('refuses an unknown option before the text', () => {
  assert.deepEqual(parseHandover('/afk --hour 3 x'), {
    kind: 'failure',
    detail: '--hour is not an option of /afk; give --hours <n> or --no-nested before the text',
  });
});

test('reads a word that starts with -- after the text as text', () => {
  assert.deepEqual(parseHandover('/afk run it with --force'), {
    kind: 'start',
    hours: 12,
    nestedSessions: true,
    text: 'run it with --force',
  });
});

test('reads off and undo as words with what follows them', () => {
  assert.deepEqual([parseHandover('/afk off'), parseHandover('/afk undo 30T11-23-04Z_s1 ')], [
    { kind: 'word', word: 'off', rest: '' },
    { kind: 'word', word: 'undo', rest: '30T11-23-04Z_s1' },
  ]);
});

test('reads a first word that only starts with off as text', () => {
  assert.deepEqual(parseHandover('/afk offline mode'), {
    kind: 'start',
    hours: 12,
    nestedSessions: true,
    text: 'offline mode',
  });
});

test('reads no handover from a prompt that is not /afk', () => {
  assert.deepEqual(
    [parseHandover('/afkx'), parseHandover(' /afk'), parseHandover('go /afk'), parseHandover('')],
    [undefined, undefined, undefined, undefined],
  );
});
