import { join } from 'node:path';

const EXTENSION = '.jsonl';
const MONTH_LENGTH = 'YYYY-MM'.length;

// The name of a month file of the record, <YYYY-MM>.jsonl, which leaves out
// the ignore file and a writer's lock file beside it.
export const MONTH_FILE_NAME = /^\d{4}-\d{2}\.jsonl$/u;

// The UTC month of the time, <YYYY-MM>, and the path of its month file in
// the record directory. Throws a RangeError on a time Date cannot read, so
// no row goes to a file the reader never lists.
export function getMonthFile(
  directory: string,
  time: string,
): { readonly month: string; readonly path: string } {
  const month = new Date(time).toISOString().slice(0, MONTH_LENGTH);

  return { month, path: join(directory, `${ month }${ EXTENSION }`) };
}
