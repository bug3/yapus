const NUMBER_WORDS: readonly string[] = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
];

// The number as a word below ten, as the run text and the stop's reasons
// write it, or in digits.
export function getNumberWord(value: number): string {
  return NUMBER_WORDS[value] ?? String(value);
}
