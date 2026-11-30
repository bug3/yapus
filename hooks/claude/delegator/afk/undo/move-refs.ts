import type { Git } from './get-git.ts';

// Moves every ref under from/ to the same name under to/, replacing the refs
// under to/, in one update-ref transaction: after it, to/ holds exactly what
// from/ held and from/ holds nothing, or, when it fails, both are as before.
export function moveRefs(git: Git, from: string, to: string): void {
  const moving = readRefsUnder(git, from);
  const replaced = readRefsUnder(git, to);

  runTransaction(git, [
    ...[...moving].flatMap(([name, value]) => {
      const target = `${ to }/${ name.slice(from.length + 1) }`;
      const verb = replaced.has(target) ? 'update' : 'create';

      return [`${ verb } ${ target } ${ value }`, `delete ${ name } ${ value }`];
    }),
    ...[...replaced]
      .filter(([name]) => !moving.has(`${ from }/${ name.slice(to.length + 1) }`))
      .map(([name, value]) => `delete ${ name } ${ value }`),
  ]);
}

// Deletes every ref under prefix/ in one update-ref transaction.
export function deleteRefs(git: Git, prefix: string): void {
  runTransaction(git, [...readRefsUnder(git, prefix)]
    .map(([name, value]) => `delete ${ name } ${ value }`));
}

// Each ref under prefix/ with the object it names.
export function readRefsUnder(git: Git, prefix: string): ReadonlyMap<string, string> {
  const lines = git.run(['for-each-ref', '--format=%(refname) %(objectname)', `${ prefix }/`]);

  return new Map(lines.split('\n')
    .filter((line) => line !== '')
    .map((line): [string, string] => {
      const space = line.indexOf(' ');

      return [line.slice(0, space), line.slice(space + 1)];
    }));
}

// Runs the update-ref --stdin lines as one transaction, when there are any.
function runTransaction(git: Git, lines: readonly string[]): void {
  if (lines.length > 0) {
    git.run(['update-ref', '--stdin'], { input: lines.map((line) => `${ line }\n`).join('') });
  }
}
