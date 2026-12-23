// The seconds a test file takes, for each file long enough to matter.
export type Seconds = Readonly<Record<string, number>>;

export interface Part {
  // From 1 to count.
  readonly number: number;
  readonly count: number;
  // The files a part runs at a time.
  readonly atOnce: number;
}

// About what a file not listed takes.
const SHORT_SECONDS = 1;

// The files of one of count parts that end about when each other do: each file, the longest
// first, goes to the part that would end the soonest with it. The same files give the same
// parts, whichever part is asked for.
export function getPart(files: readonly string[], long: Seconds, part: Part): string[] {
  const secondsOf = (file: string): number => long[file] ?? SHORT_SECONDS;
  const parts = Array.from({ length: part.count }, (): string[] => []);
  // The sort keeps files of one length in the order of their names.
  const ordered = files.toSorted().sort((a, b) => secondsOf(b) - secondsOf(a));

  for (const file of ordered) {
    const ends = parts.map((held) => getEnd([...held, file].sort().map(secondsOf), part.atOnce));

    parts[ends.indexOf(Math.min(...ends))]?.push(file);
  }

  return parts[part.number - 1]?.toSorted() ?? [];
}

// When the last of the files ends and, as less than a second, how much work they are, which
// parts the ends that are equal. node --test starts files in the order of their names.
function getEnd(seconds: readonly number[], atOnce: number): number {
  const lanes = Array.from({ length: atOnce }, () => 0);
  let work = 0;

  for (const next of seconds) {
    const free = lanes.indexOf(Math.min(...lanes));

    lanes[free] = (lanes[free] ?? 0) + next;
    work += next;
  }

  return Math.max(...lanes) + work / 1e6;
}
