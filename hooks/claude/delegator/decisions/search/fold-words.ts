// A run of letters and digits of any script.
const WORD = /[\p{L}\p{N}]+/gu;
// A combining mark, such as an accent left apart by NFKD.
const MARK = /\p{M}/gu;

// The words of a text, each folded so that words of any language compare
// without a word list: Unicode NFKD, lower case taken without a locale, and
// every combining mark removed, so Décision gives decision and İ gives i.
export function foldWords(text: string): string[] {
  const folded = text.normalize('NFKD').toLowerCase().replace(MARK, '');

  return folded.match(WORD) ?? [];
}
