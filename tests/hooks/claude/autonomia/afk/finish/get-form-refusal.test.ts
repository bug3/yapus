import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  getFormRefusal,
  type PlanCriteria,
} from '../../../../../../hooks/claude/autonomia/afk/finish/get-form-refusal.ts';
import { hashText } from '../../../../../../hooks/shared/files/hash-text.ts';
import type {
  StoredRow,
} from '../../../../../../hooks/claude/shared/afk/record/read-run-rows.ts';
import type {
  FinishItem,
  FinishList,
} from '../../../../../../hooks/shared/afk/finish-limits.ts';

const PLAN: PlanCriteria = { plan: '2026-11/some-topic', criteria: ['A1', 'A2'] };
const GOAL = { id: 'G1', text: 'the help names the new option' } as const;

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

test('refuses a goal id that is not G<n> or that two goals share', () => {
  const goals = (ids: readonly string[]): FinishList => ({
    ...makeList([command('F1', 600)]),
    goals: ids.map((id) => ({ id, text: 'the help names the new option' })),
  });

  assert.deepEqual(
    [
      refuse(goals(['G01'])),
      refuse(goals(['G0'])),
      refuse(goals(['G1', 'G1'])),
      refuse(goals([''])),
    ],
    [
      '"G01" is not a goal id of the form G<n> used once; give each goal its own id, G1 to Gn',
      '"G0" is not a goal id of the form G<n> used once; give each goal its own id, G1 to Gn',
      '"G1" is not a goal id of the form G<n> used once; give each goal its own id, G1 to Gn',
      '"" is not a goal id of the form G<n> used once; give each goal its own id, G1 to Gn',
    ],
  );
});

test('refuses a goal whose text is blank', () => {
  const list = { ...makeList([command('F1', 600)]), goals: [GOAL, { id: 'G2', text: ' \n' }] };

  assert.equal(
    refuse(list),
    'goal G2 has no text; write in it the goal of the handover in the person\'s own words',
  );
});

test('passes goals G1 to G10 with text', () => {
  const goals = Array.from(Array(10).keys(), (index) => ({
    id: `G${ String(index + 1) }`,
    text: 't',
  }));

  assert.equal(refuse({ ...makeList([command('F1', 600)]), goals }), undefined);
});

test('passes goals an older version froze in revision 0 out of their form', () => {
  const list = {
    ...makeList([command('F1', 600)]),
    goals: [{ id: 'G01', text: 'one' }, { id: 'G01', text: ' ' }],
  };

  assert.equal(refuseAfter(list, list), undefined);
});

test('refuses a list whose goals differ from those of revision 0', () => {
  const kept = { ...makeList([command('F1', 600)]), goals: [GOAL] };
  const list = { ...kept, goals: [{ id: 'G1', text: 'the help reads well' }] };

  assert.equal(
    refuseAfter(kept, list),
    'finish.json changes the goals of revision 0 (row 1); put them back as revision 0 has them, '
      + 'since the goals stay as the handover gave them',
  );
});

test('refuses a list that drops the goals of revision 0', () => {
  const kept = { ...makeList([command('F1', 600)]), goals: [GOAL] };

  assert.match(refuseAfter(kept, makeList([command('F1', 600)])) ?? '', /goals of revision 0 /u);
});

test('passes a list that changes its items and keeps the goals of revision 0', () => {
  const kept = { ...makeList([command('F1', 600)]), goals: [GOAL] };

  assert.equal(refuseAfter(kept, { ...makeList([review('F1')]), goals: [GOAL] }), undefined);
});

test('does not compare the goals with a revision 0 that keeps no text', () => {
  const list = { ...makeList([command('F1', 600)]), goals: [GOAL] };
  const text = JSON.stringify(list);
  const rows = [
    row(1, 'revision', { hash: hashText('the first list'), reason: 'revision 0' }),
    row(2, 'revision', { hash: hashText(text), reason: 'goals added', list: text }),
  ];

  assert.equal(getFormRefusal({ list, text }, rows, undefined), undefined);
});

test('refuses goals other than those first kept after an older revision 0', () => {
  const kept = JSON.stringify({ ...makeList([command('F1', 600)]), goals: [GOAL] });
  const list = { ...makeList([command('F1', 600)]), goals: [{ id: 'G1', text: 'the help' }] };
  const text = JSON.stringify(list);
  const rows = [
    row(1, 'revision', { hash: hashText('the first list'), reason: 'revision 0' }),
    row(2, 'revision', { hash: hashText(kept), reason: 'goals added', list: kept }),
    row(3, 'revision', { hash: hashText(text), reason: 'G1 changed', list: text }),
  ];

  assert.match(
    getFormRefusal({ list, text }, rows, undefined) ?? '',
    /goals of revision 0 \(row 2\)/u,
  );
});

// The refusal for the list as the text of its second revision row, after a
// revision 0 that kept the text of the first list.
function refuseAfter(first: FinishList, list: FinishList): string | undefined {
  const firstText = JSON.stringify(first);
  const text = JSON.stringify(list);

  return getFormRefusal(
    { list, text },
    [
      row(1, 'revision', { hash: hashText(firstText), reason: 'revision 0', list: firstText }),
      row(2, 'revision', { hash: hashText(text), reason: 'revision 1', list: text }),
    ],
    undefined,
  );
}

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
