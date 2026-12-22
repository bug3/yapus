import { writeSync } from 'node:fs';
import { formatMessage } from '../../../../shared/format-message.ts';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { getTarget } from '../../../../shared/settings/get-target.ts';
import { readRunState } from '../../../shared/afk/state/read-run-state.ts';
import { checkFinish } from './check-finish.ts';
import { formatFinishCheck } from './format-finish-check.ts';
import { killRunningCommands } from './run-finish-command.ts';

const PROGRAM = 'autonomia afk finish';
const USAGE = 'usage: autonomia afk finish <dataDir> <sessionId>';
const BUSY = 'another finish check of this run is still running; run this one again once it '
  + 'has ended';
// The signals that end the program before its commands: a Bash call cut at
// its timeout, an interrupt, a closed terminal.
const ENDING_SIGNALS = ['SIGTERM', 'SIGINT', 'SIGHUP'] as const;

type Outcome =
  | { readonly kind: 'checked'; readonly text: string; readonly isDone: boolean }
  | { readonly kind: 'failure'; readonly detail: string };

// Exit 0 only when every item passes or is held; a failing item, a refused
// finish.json and a crash exit 2, which run.sh passes on as it is.
async function main(): Promise<void> {
  for (const signal of ENDING_SIGNALS) {
    process.once(signal, () => {
      endBySignal(signal);
    });
  }

  try {
    stop(await getOutcome(process.argv.slice(2)));
  } catch (error) {
    stop({ kind: 'failure', detail: `crashed: ${ getFirstLine(error) }; tell the person` });
  }
}

// The data dir and the session id come from the two arguments, never from the
// environment; the data dir is the state directory the printed command
// carries, taken as given. An ended run is checked too, so its finish list can be
// checked again after the run.
async function getOutcome(args: readonly string[]): Promise<Outcome> {
  const [dataDir, sessionId, ...rest] = args;
  const target = getTarget(dataDir, sessionId);

  if (target === undefined || rest.length > 0) {
    return { kind: 'failure', detail: USAGE };
  }

  const read = readRunState(target.dataDir, target.sessionId);

  switch (read.kind) {
    case 'absent':
      return { kind: 'failure', detail: 'this session has no afk run' };
    case 'invalid':
      return { kind: 'failure', detail: `${ read.path } is not an afk run state` };
    case 'run':
      break;
  }

  const check = await checkFinish(read.state, {
    dataDir: target.dataDir,
    time: new Date().toISOString(),
  });

  switch (check.kind) {
    // Not met: with no waitUntil, the check waits until it runs.
    case 'busy':
      return { kind: 'failure', detail: BUSY };
    case 'refused':
      return { kind: 'failure', detail: check.cause };
    case 'checked':
      return { kind: 'checked', text: formatFinishCheck(check), isDone: check.isDone };
  }
}

// Kills the commands still running, each in a group of its own that the
// signal does not reach, then ends the program by the same signal, its
// handler gone.
function endBySignal(signal: NodeJS.Signals): void {
  killRunningCommands();
  process.kill(process.pid, signal);
}

function stop(outcome: Outcome): never {
  process.exit(write(outcome));
}

// writeSync, because process.exit can drop a pending write to a pipe.
function write(outcome: Outcome): 0 | 2 {
  switch (outcome.kind) {
    case 'checked':
      writeSync(process.stdout.fd, outcome.text);

      return outcome.isDone ? 0 : 2;
    case 'failure':
      writeSync(process.stderr.fd, `${ formatMessage(PROGRAM, outcome.detail) }\n`);

      return 2;
  }
}

await main();
