// The name both sides of a finish list diff carry.
const LIST_FILE = 'finish.json';
const NO_FILE = '/dev/null';
// The most cells of the longest common subsequence table the diff fills:
// one for each pair of lines, plus a row and a column of zeros. Past it,
// both texts are written whole, so that a long list never takes a hook's
// memory.
const MAX_CELLS = 1_000_000;

// The unified diff of finish.json from one text to the other, every line of
// both in one hunk, so the reviewer reads each change beside the goals and
// the items it leaves as they were; from undefined, the whole text as added
// lines. Texts whose lines would pass MAX_CELLS of comparison are written
// whole, every line of the one removed and of the other added, under a line
// that says so.
export function getListDiff(from: string | undefined, to: string): string {
  const before = toLines(from ?? '');
  const after = toLines(to);
  const cells = (before.length + 1) * (after.length + 1);
  const isWhole = cells > MAX_CELLS;
  const mark = isWhole
    ? [`# ${ LIST_FILE } is written whole on both sides, since comparing `
      + `${ String(before.length) } by ${ String(after.length) } lines fills ${ String(cells) } `
      + `cells, past the bound of ${ String(MAX_CELLS) }`]
    : [];
  const head = [
    `--- ${ from === undefined ? NO_FILE : `a/${ LIST_FILE }` }`,
    `+++ b/${ LIST_FILE }`,
    `@@ -${ toRange(before.length) } +${ toRange(after.length) } @@`,
  ];
  const lines = isWhole
    ? [...before.map((line) => `-${ line }`), ...after.map((line) => `+${ line }`)]
    : diffLines(before, after);

  return [...mark, ...head, ...lines].map((line) => `${ line }\n`).join('');
}

function toLines(text: string): readonly string[] {
  return text === '' ? [] : text.replace(/\n$/u, '').split('\n');
}

function toRange(count: number): string {
  return count === 0 ? '0,0' : `1,${ String(count) }`;
}

// The lines of both texts marked as kept, removed or added along a longest
// common subsequence, removals before additions at each change.
function diffLines(before: readonly string[], after: readonly string[]): readonly string[] {
  const common = getCommonLengths(before, after);
  const marked: string[] = [];

  let i = 0;
  let j = 0;

  while (i < before.length || j < after.length) {
    if (i < before.length && j < after.length && before[i] === after[j]) {
      marked.push(` ${ before[i] ?? '' }`);
      i += 1;
      j += 1;
    } else if (j === after.length
      || (i < before.length && getLength(common, i + 1, j) >= getLength(common, i, j + 1))) {
      marked.push(`-${ before[i] ?? '' }`);
      i += 1;
    } else {
      marked.push(`+${ after[j] ?? '' }`);
      j += 1;
    }
  }

  return marked;
}

// For each i and j, the length of the longest common subsequence of
// before from i and after from j.
function getCommonLengths(
  before: readonly string[],
  after: readonly string[],
): readonly (readonly number[])[] {
  const lengths = Array.from(
    { length: before.length + 1 },
    () => new Array<number>(after.length + 1).fill(0),
  );

  for (let i = before.length - 1; i >= 0; i -= 1) {
    for (let j = after.length - 1; j >= 0; j -= 1) {
      const row = lengths[i] ?? [];

      row[j] = before[i] === after[j]
        ? getLength(lengths, i + 1, j + 1) + 1
        : Math.max(getLength(lengths, i + 1, j), getLength(lengths, i, j + 1));
    }
  }

  return lengths;
}

function getLength(lengths: readonly (readonly number[])[], i: number, j: number): number {
  return lengths[i]?.[j] ?? 0;
}
