// A run of letters and digits of any script.
const WORD = /[\p{L}\p{N}]+/gu;
// A combining mark, such as an accent left apart by NFKD.
const MARK = /\p{M}/gu;
// The lower-case dotless i, which no case mapping without a locale gives a
// dot: a capital I folds to i, so this one folds there too.
const DOTLESS_I = /\u0131/gu;

// The words of a text, each folded so that words of any language compare
// without a word list: Unicode NFKD, lower case taken without a locale, every
// combining mark removed and the dotless i taken as i, so Décision gives
// decision, and İ, I and ı give i.
export function foldWords(text: string): string[] {
  const folded = text.normalize('NFKD').toLowerCase().replace(MARK, '').replace(DOTLESS_I, 'i');

  return folded.match(WORD) ?? [];
}
