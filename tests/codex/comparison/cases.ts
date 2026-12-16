import { BEFORE } from '../fixtures/make-lab.ts';

const MECHANICAL = Array.from(Array(60).keys(), (index) =>
  `export const item${ String(index) } = ${ String(index) };`).join('\n');

export const cases = [
  {
    name: 'letters', before: BEFORE.trimEnd(),
    after: [
      'export function firstLetters(words: readonly string[]) {',
      '  return words.map((word) => word.slice(0, 1));',
      '}',
    ].join('\n'),
    oracle: `assert.deepEqual(words.firstLetters([]), []);
      assert.deepEqual(words.firstLetters(Object.freeze(['two', 'nine'])), ['t', 'n']);`,
  },
  {
    name: 'radix',
    before: 'export const parse = (words: readonly string[]) => words.map(parseInt);',
    after: 'export const parse = (words: readonly string[]) => words.map(w => parseInt(w, 10));',
    oracle: "assert.deepEqual(words.parse(Object.freeze(['12','08','10'])), [12,8,10]);",
  },
  {
    name: 'rename', before: MECHANICAL, after: MECHANICAL.replaceAll('item', 'entry'),
    oracle: `assert.equal(Object.keys(words).length, 60);
      for (let i = 0; i < 60; i++) assert.equal(words['entry'+i], i);`,
  },
] as const;

export type Example = (typeof cases)[number];
