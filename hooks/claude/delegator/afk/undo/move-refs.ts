import type { Git } from './get-git.ts';

// One command of an update-ref transaction: create a ref with a value, set
// it to a value whatever it holds, or delete it while it holds the value.
export interface RefCommand {
  readonly verb: 'create' | 'update' | 'delete';
  readonly name: string;
  readonly value: string;
}

const NUL = '\0';

// Moves every ref under from/ to the same name under to/, replacing the refs
// under to/, in one update-ref transaction: after it, to/ holds exactly what
// from/ held and from/ holds nothing, or, when it fails, both are as before.
export function moveRefs(git: Git, from: string, to: string): void {
  const moving = readRefsUnder(git, from);
  const replaced = readRefsUnder(git, to);

  runRefTransaction(git, [
    ...[...moving].flatMap(([name, value]): RefCommand[] => {
      const target = `${ to }/${ name.slice(from.length + 1) }`;

      return [
        { verb: replaced.has(target) ? 'update' : 'create', name: target, value },
        { verb: 'delete', name, value },
      ];
    }),
    ...[...replaced]
      .filter(([name]) => !moving.has(`${ from }/${ name.slice(to.length + 1) }`))
      .map(([name, value]): RefCommand => ({ verb: 'delete', name, value })),
  ]);
}

// Deletes every ref under prefix/ in one update-ref transaction.
export function deleteRefs(git: Git, prefix: string): void {
  runRefTransaction(git, [...readRefsUnder(git, prefix)]
    .map(([name, value]): RefCommand => ({ verb: 'delete', name, value })));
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

// Runs the commands, when there are any, as one transaction of update-ref
// --stdin -z, whose fields end in NUL, so no name or value can start a
// command of its own. An update gives no old value; a delete gives it.
export function runRefTransaction(git: Git, commands: readonly RefCommand[]): void {
  if (commands.length === 0) {
    return;
  }

  const input = commands.map(({ verb, name, value }) => {
    const fields = verb === 'update' ? [name, value, ''] : [name, value];

    return `${ verb } ${ fields.join(NUL) }${ NUL }`;
  }).join('');

  git.run(['update-ref', '--stdin', '-z'], { input });
}
