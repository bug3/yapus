import { createHash } from 'node:crypto';

// The SHA-256 of the text in hex: the hash a revision row keeps of
// finish.json and a judge row of the diff a review reads.
export function hashText(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}
