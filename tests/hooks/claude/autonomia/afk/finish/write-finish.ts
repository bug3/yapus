import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { hashText } from '../../../../../../hooks/claude/shared/afk/record/hash-text.ts';
import type { AfkRun } from '../../../shared/afk/helpers/make-afk-run.ts';

const TIME = '2026-11-30T12:00:00.000Z';

// Writes the run's finish.json and its record.jsonl: the rows, numbered from
// 1 in order, then a revision row of the list as written.
export function writeFinish(
  run: AfkRun,
  list: unknown,
  rows: readonly Readonly<Record<string, unknown>>[] = [],
): void {
  const { runDirectory } = run.state;
  const text = `${ JSON.stringify(list, undefined, 2) }\n`;
  const revision = { kind: 'revision', hash: hashText(text), reason: 'revision 0' };
  const lines = [...rows, revision]
    .map((row, index) => JSON.stringify({ n: index + 1, time: TIME, ...row }));

  writeFileSync(join(runDirectory, 'finish.json'), text);
  writeFileSync(join(runDirectory, 'record.jsonl'), `${ lines.join('\n') }\n`);
}
