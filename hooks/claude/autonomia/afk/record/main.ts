import { writeSync } from 'node:fs';
import { formatMessage } from '../../../../shared/format-message.ts';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { getTarget } from '../../../../shared/settings/get-target.ts';
import { readRunState } from '../../../shared/afk/state/read-run-state.ts';
import { applyRecord, type Recorded } from './apply-record.ts';
import { parseRecordArgs } from './parse-record-args.ts';

const PROGRAM = 'autonomia afk record';
const USAGE = 'usage: autonomia afk record <dataDir> <sessionId> followed by one of: '
  + 'decide --subject <text> --choice <text> --reason <text> --way-back <text> '
  + '[--source recommendation|agreement|plan|project | --source precedent --precedents <id>,<id>] '
  + '[--question <row>] [--public-interface]; '
  + 'hold F<n> <row>; revise --reason <text>; judge F<n>|R<n>; '
  + 'ask F<n> [F<n> ...] --question <text> --reason <text> [--source agreement|plan]; '
  + 'search <group> [<group> ...]; limit; '
  + 'direction --stand <text> --spent <text> --drift <text> --next <text> [--previous <text>]';

function main(): void {
  try {
    stop(getOutcome(process.argv.slice(2)));
  } catch (error) {
    stop({ kind: 'failure', detail: `crashed: ${ getFirstLine(error) }; tell the person` });
  }
}

// The data dir and the session id come from the two arguments, never from the
// environment, so the row goes to the run the session's state names; the data
// dir is the state directory the printed command carries, taken as given.
function getOutcome(args: readonly string[]): Recorded {
  const [dataDir, sessionId, ...rest] = args;
  const target = getTarget(dataDir, sessionId);
  const request = parseRecordArgs(rest);

  if (target === undefined || request === undefined) {
    return { kind: 'failure', detail: USAGE };
  }

  const read = readRunState(target.dataDir, target.sessionId);

  switch (read.kind) {
    case 'absent':
      return { kind: 'failure', detail: 'this session has no afk run' };
    case 'invalid':
      return { kind: 'failure', detail: `${ read.path } is not an afk run state` };
    case 'run':
      return read.state.endedAt === undefined
        ? applyRecord(read.state, request, new Date().toISOString())
        : { kind: 'failure', detail: 'the afk run of this session has ended' };
  }
}

function stop(outcome: Recorded): never {
  process.exit(write(outcome));
}

// writeSync, because process.exit can drop a pending write to a pipe.
function write(outcome: Recorded): 0 | 2 {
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
