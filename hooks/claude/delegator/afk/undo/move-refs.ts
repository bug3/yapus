import type { Git } from './get-git.ts';

// One command of an update-ref transaction: create a ref with a value, set
// it to a value whatever it holds, or delete it while it holds the value.
export interface RefCommand {
  readonly verb: 'create' | 'update' | 'delete';
  readonly name: string;
  readonly value: string;
}

const NUL = '\0';

// Where moveRefs moves refs: from from/ to to/, keeping what to/ held under
// aside/ until the move is done.
export interface RefMove {
  readonly from: string;
  readonly to: string;
  readonly aside: string;
}

// Moves every ref under from/ to the same name under to/, replacing the refs
// under to/, in two update-ref transactions, since git refuses one that
// deletes a ref and creates one whose name holds the deleted name as a
// directory, or the reverse (feat/login and feat/login/v2). The first moves
// the refs under to/ to aside/; the second moves those under from/ to to/ and
// deletes those under aside/. After both, to/ holds exactly what from/ held,
// and from/ and aside/ nothing. When the second fails, aside/ holds what to/
// held and to/ nothing, and a retry, finding to/ empty, leaves aside/ to the
// second transaction.
export function moveRefs(git: Git, move: RefMove): void {
  const { from, to, aside } = move;
  const moving = readRefsUnder(git, from);
  const replaced = readRefsUnder(git, to);

  if (replaced.size > 0) {
    runRefTransaction(git, [...replaced].flatMap((ref) => getMoveCommands(ref, to, aside)));
  }

  runRefTransaction(git, [
    ...[...moving].flatMap((ref) => getMoveCommands(ref, from, to)),
    ...[...readRefsUnder(git, aside)]
      .map(([name, value]): RefCommand => ({ verb: 'delete', name, value })),
  ]);
}

// The commands that move a ref, its name under from/ and its value, to the
// same name under to/.
function getMoveCommands(
  [name, value]: readonly [string, string],
  from: string,
  to: string,
): readonly RefCommand[] {
  return [
    { verb: 'create', name: `${ to }/${ name.slice(from.length + 1) }`, value },
    { verb: 'delete', name, value },
  ];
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
