import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  getFormRefusal,
  type PlanCriteria,
} from '../../../../../../hooks/claude/delegator/afk/finish/get-form-refusal.ts';
import { hashText } from '../../../../../../hooks/claude/delegator/afk/record/hash-text.ts';
import type {
  StoredRow,
} from '../../../../../../hooks/claude/delegator/afk/record/read-run-rows.ts';
import type {
  FinishItem,
  FinishList,
} from '../../../../../../hooks/claude/delegator/afk/state/finish-limits.ts';

const PLAN: PlanCriteria = { plan: '2026-11/some-topic', criteria: ['A1', 'A2'] };

test('passes a list of its last revision that covers every criterion', () => {
  const list = makeList([command('F1', 600, 'A1'), review('F2', 'A2')]);

  assert.equal(refuse(list, PLAN), undefined);
});

test('passes limits that add up to exactly 1800 seconds', () => {
  assert.equal(refuse(makeList([command('F1', 1000), command('F2', 800)])), undefined);
});

test('refuses a list with no revision row', () => {
  const list = makeList([command('F1', 600)]);

  assert.equal(
    getFormRefusal({ list, text: JSON.stringify(list) }, [], undefined),
    'finish.json has no revision row; record it with record revise --reason <why>',
  );
});

test('refuses a list changed after its last revision row', () => {
  const list = makeList([command('F1', 600)]);
  const text = JSON.stringify(list);
  const rows = [
    row(1, 'revision', { hash: hashText(text), reason: 'revision 0' }),
    row(2, 'revision', { hash: hashText('an older list'), reason: 'dropped F2' }),
  ];

  assert.equal(
    getFormRefusal({ list, text }, rows, undefined),
    'finish.json changed after its last revision row 2; record the change with record revise '
      + '--reason <why>',
  );
});

test('refuses an emptied list', () => {
  assert.equal(
    refuse(makeList([])),
    'finish.json has no item; add the items that say when the work is done',
  );
});

test('refuses an id that is not F<n> or is used twice', () => {
  const reason = ' is not an item id of the form F<n> used once; give each item its own id, '
    + 'F1 to Fn';

  assert.equal(refuse(makeList([command('F0', 600)])), `F0${ reason }`);
  assert.equal(refuse(makeList([command('item', 600)])), `item${ reason }`);
  assert.equal(refuse(makeList([command('F1', 600), review('F1')])), `F1${ reason }`);
});

test('refuses a limit outside 1 to 1800 seconds', () => {
  assert.equal(
    refuse(makeList([command('F1', 600), command('F2', 1801)])),
    'F2 has limitSeconds 1801; give a command item 1 to 1800 seconds',
  );
  assert.equal(
    refuse(makeList([command('F1', 0)])),
    'F1 has limitSeconds 0; give a command item 1 to 1800 seconds',
  );
});

test('refuses limits that add up to more than 1800 seconds', () => {
  assert.equal(
    refuse(makeList([command('F1', 1000), review('F2'), command('F3', 1000)])),
    'the limitSeconds of the command items add up to 2000; keep the sum at most 1800 seconds',
  );
});

test('refuses a list that leaves out a criterion of the plan', () => {
  assert.equal(
    refuse(makeList([command('F1', 600, 'A1')]), PLAN),
    'finish.json leaves out criterion A2 of the plan 2026-11/some-topic; add an item for it, '
      + 'or remove it with record revise --reason <why> naming A2',
  );
});

test('passes a criterion that a revision row removes by naming it', () => {
  const list = makeList([command('F1', 600, 'A1')]);
  const text = JSON.stringify(list);
  const rows = [
    row(1, 'revision', { hash: hashText('the first list'), reason: 'revision 0' }),
    row(2, 'revision', { hash: hashText(text), reason: 'A2 (the docs) is out of scope' }),
  ];

  assert.equal(getFormRefusal({ list, text }, rows, PLAN), undefined);
});

test('keeps a criterion removed by an earlier revision removed in every later one', () => {
  const list = makeList([command('F1', 600)]);
  const text = JSON.stringify(list);
  const rows = [
    row(1, 'revision', { hash: hashText('the first list'), reason: 'revision 0' }),
    row(2, 'revision', { hash: hashText('the second list'), reason: 'drop A1' }),
    row(3, 'revision', { hash: hashText(text), reason: 'drop A2' }),
  ];

  assert.equal(getFormRefusal({ list, text }, rows, PLAN), undefined);
});

test('does not take a criterion as removed by a reason that names no criterion', () => {
  const list = makeList([command('F1', 600, 'A1')]);
  const text = JSON.stringify(list);
  const rows = [
    row(1, 'revision', { hash: hashText('the first list'), reason: 'revision 0' }),
    row(2, 'revision', { hash: hashText(text), reason: 'restructure the list' }),
  ];

  assert.match(getFormRefusal({ list, text }, rows, PLAN) ?? '', /criterion A2 /u);
});

test('does not take a criterion as removed by a reason that names a longer id', () => {
  const list = makeList([command('F1', 600, 'A1')]);
  const text = JSON.stringify(list);
  const rows = [row(1, 'revision', { hash: hashText(text), reason: 'A21 is out of scope' })];

  assert.match(getFormRefusal({ list, text }, rows, PLAN) ?? '', /criterion A2 /u);
});

// The refusal for the list as the text of its one revision row.
function refuse(list: FinishList, plan?: PlanCriteria): string | undefined {
  const text = JSON.stringify(list);

  return getFormRefusal(
    { list, text },
    [row(1, 'revision', { hash: hashText(text), reason: 'revision 0' })],
    plan,
  );
}

function makeList(items: readonly FinishItem[]): FinishList {
  return { items, fences: [] };
}

function command(id: string, limitSeconds: number, criterion?: string): FinishItem {
  const check = { kind: 'command', command: 'true', limitSeconds } as const;

  return criterion === undefined
    ? { id, text: id, check }
    : { id, text: id, criterion, check };
}

function review(id: string, criterion?: string): FinishItem {
  const check = { kind: 'review', paths: ['docs/**'] } as const;

  return criterion === undefined
    ? { id, text: id, check }
    : { id, text: id, criterion, check };
}

function row(n: number, kind: string, fields: Readonly<Record<string, unknown>>): StoredRow {
  return { n, kind, fields: { n, kind, ...fields } };
}
