// The seconds a test file takes, for each file long enough to matter.
export type Seconds = Readonly<Record<string, number>>;

export interface Part {
  // From 1 to count.
  readonly number: number;
  readonly count: number;
}

// About what a file not listed takes.
const SHORT_SECONDS = 1;

// The files of one of count parts that take about as long as each other: each file, the
// longest first, goes to the part that has the least so far. The same files give the same
// parts, whichever part is asked for.
export function getPart(files: readonly string[], long: Seconds, part: Part): string[] {
  const secondsOf = (file: string): number => long[file] ?? SHORT_SECONDS;
  const parts = Array.from({ length: part.count }, (): { seconds: number; files: string[] } =>
    ({ seconds: 0, files: [] }));
  // The sort keeps files of one length in the order of their names.
  const ordered = files.toSorted().sort((a, b) => secondsOf(b) - secondsOf(a));

  for (const file of ordered) {
    const least = parts.reduce((best, next) => next.seconds < best.seconds ? next : best);

    least.seconds += secondsOf(file);
    least.files.push(file);
  }

  return parts[part.number - 1]?.files.toSorted() ?? [];
}
