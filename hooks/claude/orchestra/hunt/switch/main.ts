import { writeSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { formatMessage } from '../../../../shared/format-message.ts';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { resolveStateDirectory } from '../../../../shared/state/resolve-state-directory.ts';
import { getTarget } from '../../../../shared/settings/get-target.ts';
import { parseChange } from '../../../../shared/settings/parse-change.ts';
import { BUG_HUNT } from '../../../../shared/settings/read-bug-hunt.ts';
import { type Applied, applyBugHunt } from './apply-bug-hunt.ts';

const PROGRAM = 'orchestra hunt switch';
const USAGE = 'usage: orchestra hunt switch <dataDir> <sessionId> <projectRoot> on|off '
  + '[--global]; give a data dir, an id of letters, digits and hyphens, a project path, '
  + 'absolute for on, one of on or off, and --global at most once';

function main(): void {
  try {
    stop(getOutcome(process.argv.slice(2)));
  } catch (error) {
    stop({ kind: 'failure', detail: `crashed: ${ getFirstLine(error) }; fix the program` });
  }
}

// The data dir and the session id come from the arguments, never from the
// environment, so the switch is written where the count reads it. Off takes
// any project path, since it needs one only after off --global under a
// session file that reads on.
function getOutcome(args: readonly string[]): Applied {
  const [pluginDataDir, sessionId, projectRoot = '', ...rest] = args;
  const change = parseChange(rest, BUG_HUNT.parse);
  const state = resolveStateDirectory(pluginDataDir, process.env);

  if (state.kind === 'invalid') {
    return { kind: 'failure', detail: state.detail };
  }

  const target = getTarget(state.kind === 'resolved' ? state.path : undefined, sessionId);

  if (target === undefined || change === undefined
    || (change.choice === 'on' && !isAbsolute(projectRoot))) {
    return { kind: 'failure', detail: USAGE };
  }

  return applyBugHunt({ ...target, projectRoot }, change);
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
