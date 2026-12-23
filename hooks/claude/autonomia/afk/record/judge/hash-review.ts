import { hashText } from '../../../../../shared/files/hash-text.ts';

// The hash a judge row and its verdict carry for a review item: of what the
// reviewer was asked and the diff it read, so a verdict counts for neither
// another diff nor an item that asks for more by now.
export function hashReview(text: string, diff: string): string {
  return hashText(`${ text }\n${ diff }`);
}
