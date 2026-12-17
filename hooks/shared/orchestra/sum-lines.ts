// The paths whose lines are not counted: tests, snapshots and test data in
// the forms of several languages, markdown, JSON, the lockfiles a tool writes
// and the project's .yapus folder. A fixtures folder outside a test folder
// counts, since it can hold code.
const LEFT_OUT: readonly RegExp[] = [
  /(?:^|\/)tests?\//u,
  /\.test\.[a-z]+$/u,
  /\.md$/u,
  /\.json$/u,
  /^\.yapus\//u,
  /(?:^|\/)__tests__\//u,
  /(?:^|\/)spec\//u,
  /\.spec\.[a-z]+$/u,
  /_test\.[a-z]+$/u,
  /(?:^|\/)test_[^/]*\.py$/u,
  /(?:^|\/)__snapshots__\//u,
  /(?:^|\/)testdata\//u,
  /(?:^|\/)[^/]+\.lock$/u,
  /(?:^|\/)pnpm-lock\.yaml$/u,
  /(?:^|\/)go\.sum$/u,
];
// One record of git diff --numstat -z: "added TAB deleted TAB path NUL", or
// for a rename "added TAB deleted TAB NUL old NUL new NUL"; the path caught is
// the new one.
const NUMSTAT_RECORD = /([\d-]+)\t([\d-]+)\t(?:\0[^\0]*\0)?([^\0]*)\0/gu;
// The count numstat gives a binary file.
const BINARY = '-';

// The sum over the numstat records whose file is counted.
export function sumLines(numstat: string): number {
  return Array.from(numstat.matchAll(NUMSTAT_RECORD))
    .filter(([, added, , path = '']) => added !== BINARY && !isLeftOut(path))
    .reduce((sum, [, added, deleted]) => sum + Number(added) + Number(deleted), 0);
}

function isLeftOut(path: string): boolean {
  return LEFT_OUT.some((pattern) => pattern.test(path));
}
