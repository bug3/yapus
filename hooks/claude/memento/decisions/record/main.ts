import { writeSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { formatMessage } from '../../../../shared/format-message.ts';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { getTarget } from '../../../../shared/settings/get-target.ts';
import { type Applied, applyDecisionRequest } from './apply-decision-request.ts';
import { parseDecisionArgs } from '../../../../shared/decisions/parse-decision-args.ts';

const PROGRAM = 'memento decisions record';
const USAGE = 'usage: memento decisions record <recordDirectory> <dataDir> <sessionId> '
  + '<projectRoot> followed by one of: decide --question <text> --choice <text> --quote <text>; '
  + 'agree --choice <text> --quote <text>; agree --choice <text> --answer <label>; '
  + 'correct --choice <text> --quote <text> [--question <text>] [--corrects <id>]; '
  + 'correct <n> --choice <text> --quote <text> [--run <run directory name>]; '
  + 'confirm <n> --quote <text> [--run <run directory name>]; '
  + 'lesson <id> --home nothing|check|repository|work|project|person --reason <text> '
  + '[--path <path>]; sorting';
const NO_QUOTE = 'no --quote; quote the words of the person\'s line this row records, as typed';

function main(): void {
  try {
    stop(getOutcome(process.argv.slice(2)));
  } catch (error) {
    stop({ kind: 'failure', detail: `crashed: ${ getFirstLine(error) }; tell the person` });
  }
}

// Every path comes from the arguments the hook filled in, never from the
// environment, so the row goes to the record the hooks resolved; the data dir
// is the state directory they resolved, taken as given.
function getOutcome(args: readonly string[]): Applied {
  const [recordDirectory, dataDir, sessionId, projectRoot, ...rest] = args;
  const target = getTarget(dataDir, sessionId);
  const parsed = parseDecisionArgs(rest);

  if (
    target === undefined || !isAbsolutePath(recordDirectory) || !isAbsolutePath(projectRoot)
    || parsed.kind === 'usage'
  ) {
    return { kind: 'failure', detail: USAGE };
  }

  return parsed.kind === 'no-quote'
    ? { kind: 'failure', detail: NO_QUOTE }
    : applyDecisionRequest(
      { recordDirectory, dataDir: target.dataDir, sessionId: target.sessionId, projectRoot },
      parsed.request,
      new Date().toISOString(),
    );
}

function isAbsolutePath(path: string | undefined): path is string {
  return path !== undefined && isAbsolute(path);
}

function stop(outcome: Applied): never {
  process.exit(write(outcome));
}

// writeSync, because process.exit can drop a pending write to a pipe.
function write(outcome: Applied): 0 | 2 {
  switch (outcome.kind) {
    case 'text':
      writeSync(process.stdout.fd, outcome.text);

      return 0;
    case 'failure':
      writeSync(process.stderr.fd, `${ formatMessage(PROGRAM, outcome.detail) }\n`);

      return 2;
  }
}

main();
