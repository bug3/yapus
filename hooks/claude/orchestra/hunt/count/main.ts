import { writeSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { formatMessage } from '../../../../shared/format-message.ts';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { getTarget } from '../../../../shared/settings/get-target.ts';
import { type BugHuntLine, getHuntInstructions } from './get-bug-hunt-line.ts';

const PROGRAM = 'orchestra hunt count';
const USAGE = 'usage: orchestra hunt count <dataDir> <sessionId> <projectRoot> <tip> [<base>]; '
  + 'give a data dir, an id of letters, digits and hyphens, an absolute project path, the tip '
  + 'of the change and, when one is needed, the branch it was built on, and nothing else';

async function main(): Promise<void> {
  try {
    stop(await getOutcome(process.argv.slice(2), process.env));
  } catch (error) {
    stop({ kind: 'failure', detail: `crashed: ${ getFirstLine(error) }; tell the person` });
  }
}

// The data dir and the session id come from the arguments, never from the
// environment, so the switch is read where the status reads it; the data dir
// is the state directory the printed command carries, taken as given. git
// runs with the environment.
async function getOutcome(
  args: readonly string[],
  env: NodeJS.ProcessEnv,
): Promise<BugHuntLine> {
  const [dataDir, sessionId, projectRoot = '', tip = '', base, ...extra] = args;
  const target = getTarget(dataDir, sessionId);

  if (
    target === undefined
    || !isAbsolute(projectRoot)
    || tip === ''
    || base === ''
    || extra.length > 0
  ) {
    return { kind: 'failure', detail: USAGE };
  }

  return getHuntInstructions({ ...target, projectRoot, tip, base, env });
}

function stop(outcome: BugHuntLine): never {
  process.exit(write(outcome));
}

// writeSync, because process.exit can drop a pending write to a pipe.
function write(outcome: BugHuntLine): 0 | 2 {
  switch (outcome.kind) {
    case 'line':
      writeSync(process.stdout.fd, `${ outcome.text }\n`);

      return 0;
    case 'failure':
      writeSync(process.stderr.fd, `${ formatMessage(PROGRAM, outcome.detail) }\n`);

      return 2;
  }
}

await main();
