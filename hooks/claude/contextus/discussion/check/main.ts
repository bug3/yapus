import { writeSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { formatMessage } from '../../../../shared/format-message.ts';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { isTopicName } from '../../../../shared/sessions/is-topic-name.ts';
import { type CheckOutcome, getCheckOutcome } from './get-check-outcome.ts';

const PROGRAM = 'contextus discussion check';
const USAGE = 'usage: contextus discussion check <projectRoot> <recordDirectory> <topic>; give an '
  + 'absolute project path, an absolute record directory or an empty word when the session has '
  + 'none, and a topic of lowercase words, a hyphen between the words of a field and an '
  + 'underscore between fields, and nothing else';

function main(): void {
  try {
    stop(getOutcome(process.argv.slice(2)));
  } catch (error) {
    stop({ kind: 'failure', detail: `crashed: ${ getFirstLine(error) }; fix the program` });
  }
}

// Every path comes from the arguments the start program filled in, never
// from the environment; an empty record directory is a session without one.
function getOutcome(args: readonly string[]): CheckOutcome {
  const [projectRoot = '', recordDirectory = '', topic = '', ...extra] = args;

  if (
    extra.length > 0 || !isAbsolute(projectRoot)
    || (recordDirectory !== '' && !isAbsolute(recordDirectory)) || !isTopicName(topic)
  ) {
    return { kind: 'failure', detail: USAGE };
  }

  return getCheckOutcome({
    projectRoot,
    recordDirectory: recordDirectory === '' ? undefined : recordDirectory,
    topic,
    time: new Date().toISOString(),
  });
}

function stop(outcome: CheckOutcome): never {
  process.exit(write(outcome));
}

// writeSync, because process.exit can drop a pending write to a pipe.
function write(outcome: CheckOutcome): 0 | 2 {
  switch (outcome.kind) {
    case 'agreed':
      writeSync(process.stdout.fd, `${ outcome.line }\n`);

      return 0;
    case 'problems':
      writeSync(process.stderr.fd, outcome.lines.map((line) => `${ line }\n`).join(''));

      return 2;
    case 'failure':
      writeSync(process.stderr.fd, `${ formatMessage(PROGRAM, outcome.detail) }\n`);

      return 2;
  }
}

main();
