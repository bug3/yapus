import { partForms } from '../part-forms.ts';

export interface Catalog {
  readonly path: string;
  readonly words: readonly string[];
}

export interface CatalogViolation {
  readonly violation: string;
}

// The catalog that the text read from path holds, or why it is none.
export function parseCatalog(
  path: string,
  catalogText: string,
  partName: keyof typeof partForms,
): Catalog | CatalogViolation {
  let words: unknown;

  try {
    words = JSON.parse(catalogText);
  } catch {
    return makeViolation(path, 'is not JSON');
  }

  return isWordList(words, new RegExp(`^(?:${ partForms[partName] })$`))
    ? { path, words }
    : makeViolation(path, 'is not a sorted array of distinct lowercase words');
}

function isWordList(words: unknown, wordForm: RegExp): words is string[] {
  const isWord = (word: unknown): word is string =>
    typeof word === 'string' && wordForm.test(word);

  return Array.isArray(words) && words.every(isWord) && isSortedAndDistinct(words);
}

function isSortedAndDistinct(words: readonly string[]): boolean {
  return words.every((word, index) => {
    const previous = words[index - 1];

    return previous === undefined || previous < word;
  });
}

export function makeViolation(path: string, reason: string): CatalogViolation {
  return { violation: `${ path } ${ reason }; blocked until the catalog is fixed` };
}
