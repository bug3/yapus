import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { hashReview } from '../../../../../hooks/claude/autonomia/afk/record/judge/hash-review.ts';
import { writeRecord } from '../../../../../hooks/shared/files/write-record.ts';

// A prepared judge whose glob can name more files than the patch does.
export function writeReview(directory: string, patch: string): string {
  const text = 'Keep the parser backwards compatible';
  const diff = join(directory, 'judge/F1.diff');
  const check = { kind: 'review', paths: ['**'] };
  const hash = hashReview(text, patch);

  mkdirSync(join(directory, 'judge'), { recursive: true });
  writeFileSync(diff, patch);
  writeRecord(join(directory, 'finish.json'), { items: [{ id: 'F1', text, check }], fences: [] });
  writeRecord(join(directory, 'record.jsonl'), {
    n: 1, time: new Date().toISOString(), kind: 'judge', item: 'F1', hash, diff,
  });

  return hash;
}
