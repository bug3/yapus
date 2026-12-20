import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  getChangedItems,
} from '../../../../../../../hooks/claude/autonomia/afk/record/judge/get-changed-items.ts';

const CHECK = { kind: 'command', command: 'npm test' } as const;
const SITE = { text: 'leave the site alone', paths: ['site/**'] } as const;
const LIST = {
  goals: [{ id: 'G1', text: 'the help names the option' }],
  items: [
    { id: 'F1', text: 'the tests pass', check: CHECK },
    { id: 'F2', text: 'the help names it', criterion: 'A1', check: CHECK },
    { id: 'F3', text: 'the guide reads well', check: { kind: 'review', paths: ['docs/**'] } },
  ],
  fences: [SITE],
};

test('counts an item that is gone as removed', () => {
  const current = { ...LIST, items: LIST.items.slice(1) };

  assert.deepEqual(getChangedItems(toText(LIST), toText(current)), {
    items: ['F1'],
    fences: [],
    branch: false,
  });
});

test('counts an item whose text, criterion or check changed', () => {
  const current = {
    ...LIST,
    items: [
      { id: 'F1', text: 'the tests pass', check: { ...CHECK, limitSeconds: 60 } },
      { id: 'F2', text: 'the help names it', check: CHECK },
      { id: 'F3', text: 'the guide reads', check: { kind: 'review', paths: ['docs/**'] } },
    ],
  };

  assert.deepEqual(getChangedItems(toText(LIST), toText(current)), {
    items: ['F1', 'F2', 'F3'],
    fences: [],
    branch: false,
  });
});

test('counts a fence whose paths or text changed as removed', () => {
  const paths = { ...LIST, fences: [{ ...SITE, paths: ['site/index.md'] }] };
  const text = { ...LIST, fences: [{ ...SITE, text: 'leave the site' }] };

  assert.deepEqual(
    [getChangedItems(toText(LIST), toText(paths)), getChangedItems(toText(LIST), toText(text))],
    [
      { items: [], fences: ['leave the site alone'], branch: false },
      { items: [], fences: ['leave the site alone'], branch: false },
    ],
  );
});

test('counts nothing for an added item, an added fence or a review item moved', () => {
  const [first, second, third] = LIST.items;
  const current = {
    ...LIST,
    items: [{ id: 'F4', text: 'the build passes', check: CHECK }, third, first, second],
    fences: [SITE, { text: 'leave the logo', paths: ['logo.svg'] }],
  };

  assert.deepEqual(getChangedItems(toText(LIST), toText(current)), {
    items: [],
    fences: [],
    branch: false,
  });
});

test('counts command items that run in another order, since they share one tree', () => {
  const current = { ...LIST, items: LIST.items.toReversed() };

  assert.deepEqual(getChangedItems(toText(LIST), toText(current)), {
    items: ['F1', 'F2'],
    fences: [],
    branch: false,
  });
});

test('counts a branch that changed, came or went', () => {
  const named = { ...LIST, branch: 'feat/x' };

  assert.deepEqual(
    [
      getChangedItems(toText(named), toText({ ...LIST, branch: 'scratch' })),
      getChangedItems(toText(LIST), toText(named)),
      getChangedItems(toText(named), toText(LIST)),
      getChangedItems(toText(named), toText(named)),
    ],
    [
      { items: [], fences: [], branch: true },
      { items: [], fences: [], branch: true },
      { items: [], fences: [], branch: true },
      { items: [], fences: [], branch: false },
    ],
  );
});

test('compares nothing when a text is not a finish list', () => {
  assert.equal(getChangedItems('{"items":"none"}', toText(LIST)), undefined);
});

function toText(list: object): string {
  return `${ JSON.stringify(list, undefined, 2) }\n`;
}
