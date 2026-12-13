import { writeSync } from 'node:fs';
import { text } from 'node:stream/consumers';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { getWithinLimit } from '../../../../shared/get-within-limit.ts';
import { getConfigDirectory } from '../../../../shared/state/get-config-directory.ts';
import {
  type InvalidState,
  resolveStateDirectory,
} from '../../../../shared/state/resolve-state-directory.ts';
import { isSessionOff } from '../../../shared/policy/is-session-off.ts';
import { parseStart } from '../../../shared/recall/parse-start.ts';
import { getRecordDirectory } from '../../../shared/decisions/store/get-record-directory.ts';
import { getSessionRecordPath } from '../../../shared/decisions/store/get-session-record-path.ts';
import { removeSessionRecord } from '../store/remove-session-record.ts';
import { writeSessionRecord } from '../store/write-session-record.ts';
import { getContext, type Input, NOT_GIVEN } from './get-context.ts';
import { getReply, type Reply } from './get-reply.ts';

const LIMIT_SECONDS = 5;
const NOT_WRITTEN = 'clear what blocks that path or make its directory writable, then resume '
  + 'the session';

// The session's file is written before the context is built, so a context
// that crashes leaves no file an earlier start wrote, and the crash line
// carries the failed write.
async function main(): Promise<void> {
  let writeFailure: string | undefined;

  try {
    const input = await getWithinLimit(readInput(), LIMIT_SECONDS);

    if (input === undefined) {
      const late = `no input within ${ String(LIMIT_SECONDS) } seconds; ${ NOT_GIVEN }`;

      stop(getReply({ kind: 'failure', detail: late }, undefined));
    }

    if ('kind' in input) {
      stop(getReply({ kind: 'failure', detail: input.detail }, undefined));
    }

    writeFailure = updateRecordFile(input);
    stop(getReply(getContext(input), writeFailure));
  } catch (error) {
    stop(getReply(
      { kind: 'failure', detail: `crashed: ${ getFirstLine(error) }; fix the hook` },
      writeFailure,
    ));
  }
}

async function readInput(): Promise<Input | InvalidState> {
  const stdinText = await text(process.stdin);
  const state = resolveStateDirectory(process.env.CLAUDE_PLUGIN_DATA, process.env);

  if (state.kind === 'invalid') {
    return state;
  }

  const dataDir = state.kind === 'resolved' ? state.path : undefined;

  return {
    stdinText,
    isOff: isSessionOff(stdinText, dataDir),
    dataDir,
    projectRoot: process.env.CLAUDE_PROJECT_DIR,
    configDirectory: getConfigDirectory(process.env),
    recordDirectory: getRecordDirectory(process.env),
  };
}

// Names the record directory for the session in its file, in a session
// switched on or off, so a program the main agent runs reads it there; with
// no record directory it removes the file, since one an earlier start of the
// session wrote would name a directory this start does not have. With no
// data directory or a stdin it cannot read it touches nothing. Returns why
// the write or the removal failed, or undefined.
function updateRecordFile(input: Input): string | undefined {
  const { stdinText, dataDir, recordDirectory } = input;
  const parsed = parseStart(stdinText);

  if (dataDir === undefined || dataDir === '' || parsed.kind === 'failure') {
    return undefined;
  }

  const { sessionId } = parsed.start;
  const action = recordDirectory === undefined ? 'remove' : 'write';

  try {
    if (recordDirectory === undefined) {
      removeSessionRecord(dataDir, sessionId);
    } else {
      writeSessionRecord(dataDir, sessionId, recordDirectory);
    }

    return undefined;
  } catch (error) {
    const path = getSessionRecordPath(dataDir, sessionId);

    return `cannot ${ action } ${ path }: ${ getFirstLine(error) }; ${ NOT_WRITTEN }`;
  }
}

function stop(reply: Reply): never {
  process.exit(write(reply));
}

// writeSync, because process.exit can drop a pending write to a pipe. Exit
// 2 at SessionStart cannot stop the session; it shows the person the error.
function write(reply: Reply): 0 | 2 {
  switch (reply.kind) {
    case 'silence':
      return 0;
    case 'stdout':
      writeSync(process.stdout.fd, `${ reply.line }\n`);

      return 0;
    case 'stderr':
      writeSync(process.stderr.fd, `${ reply.line }\n`);

      return 2;
  }
}

await main();
