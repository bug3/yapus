import { writeSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { formatMessage } from '../../../../shared/format-message.ts';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { resolveStateDirectory } from '../../../../shared/state/resolve-state-directory.ts';
import { getTarget } from '../../../../shared/settings/get-target.ts';
import { getStartText, type StartText } from './get-start-text.ts';

const PROGRAM = 'contextus discussion start';
const USAGE = 'usage: contextus discussion start <dataDir> <sessionId> <projectRoot>; give a data '
  + 'dir, an id of letters, digits and hyphens and an absolute project path, and nothing else';
const NOT_GIVEN = 'the procedure of discussing a work is not given; fix that and run '
  + '/contextus:discussion again';

function main(): void {
  try {
    stop(getOutcome(process.argv.slice(2)));
  } catch (error) {
    stop({ kind: 'failure', detail: `crashed: ${ getFirstLine(error) }; tell the person` });
  }
}

// The data dir and the session id come from the arguments, never from the
// environment, so the session's files are read where its hooks wrote them.
function getOutcome(args: readonly string[]): StartText {
  const [pluginDataDir, sessionId, projectRoot = '', ...extra] = args;
  const state = resolveStateDirectory(pluginDataDir, process.env);

  if (state.kind === 'invalid') {
    return { kind: 'failure', detail: state.detail };
  }

  const target = getTarget(state.kind === 'resolved' ? state.path : undefined, sessionId);

  if (target === undefined || !isAbsolute(projectRoot) || extra.length > 0) {
    return { kind: 'failure', detail: USAGE };
  }

  const start = getStartText({ ...target, projectRoot });

  return start.kind === 'failure'
    ? { kind: 'failure', detail: `${ start.detail }; ${ NOT_GIVEN }` }
    : start;
}

function stop(outcome: StartText): never {
  process.exit(write(outcome));
}

// writeSync, because process.exit can drop a pending write to a pipe.
function write(outcome: StartText): 0 | 2 {
  switch (outcome.kind) {
    case 'text':
      writeSync(process.stdout.fd, `${ outcome.text }\n`);

      return 0;
    case 'failure':
      writeSync(process.stderr.fd, `${ formatMessage(PROGRAM, outcome.detail) }\n`);

      return 2;
  }
}

main();
