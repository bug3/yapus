// The most words, and the longest one, that a text for an agent lists.
const MAX_WORDS = 200;
const MAX_WORD_LENGTH = 64;

// Whether a text that an agent reads may list the words of a catalog. A
// repository writes its own scopes, so without a bound a catalog could carry
// any amount of its text to the agent as part of a rule or a refusal.
export function canListWords(words: readonly string[]): boolean {
  return words.length <= MAX_WORDS && words.every((word) => word.length <= MAX_WORD_LENGTH);
}
