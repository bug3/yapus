import { writeSync } from 'node:fs';
import { text } from 'node:stream/consumers';
import { formatMessage } from '../../../../shared/format-message.ts';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { getWithinLimit } from '../../../../shared/get-within-limit.ts';
import { getConfigDirectory } from '../../memory/auto/get-config-directory.ts';
import { isSessionOff } from '../../policy/is-session-off.ts';
import { parseStart } from '../../recall/parse-start.ts';
import { getRecordDirectory } from '../store/get-record-directory.ts';
import { getSessionRecordPath } from '../store/get-session-record-path.ts';
import { writeSessionRecord } from '../store/write-session-record.ts';
import { type Context, getContext, type Input, NOT_GIVEN } from './get-context.ts';

const PROGRAM = 'delegator decisions start';
const LIMIT_SECONDS = 5;

async function main(): Promise<void> {
  try {
    const input = await getWithinLimit(readInput(), LIMIT_SECONDS);
    const late = `no input within ${ String(LIMIT_SECONDS) } seconds; ${ NOT_GIVEN }`;

    stop(input === undefined
      ? { kind: 'failure', detail: late }
      : joinWriteFailure(getContext(input), writeRecordFile(input)));
  } catch (error) {
    stop({ kind: 'failure', detail: `crashed: ${ getFirstLine(error) }; fix the hook` });
  }
}

async function readInput(): Promise<Input> {
  const stdinText = await text(process.stdin);
  const dataDir = process.env.CLAUDE_PLUGIN_DATA;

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
// no directory or no session id it writes nothing. Returns why the write
// failed, or undefined.
function writeRecordFile(input: Input): string | undefined {
  const { stdinText, dataDir, recordDirectory } = input;
  const parsed = parseStart(stdinText);

  if (dataDir === undefined || dataDir === '' || recordDirectory === undefined
    || parsed.kind === 'failure') {
    return undefined;
  }

  try {
    writeSessionRecord(dataDir, parsed.start.sessionId, recordDirectory);

    return undefined;
  } catch (error) {
    const path = getSessionRecordPath(dataDir, parsed.start.sessionId);

    return `cannot write ${ path }: ${ getFirstLine(error) }`;
  }
}

// The context, or with a failed write one failure line that names the write
// first. Exit 2 at SessionStart shows the person stderr alone, so a start
// text is then not given.
function joinWriteFailure(context: Context, writeFailure: string | undefined): Context {
  if (writeFailure === undefined) {
    return context;
  }

  switch (context.kind) {
    case 'silence':
      return { kind: 'failure', detail: writeFailure };
    case 'output':
      return { kind: 'failure', detail: `${ writeFailure }; ${ NOT_GIVEN }` };
    case 'failure':
      return { kind: 'failure', detail: `${ writeFailure }; ${ context.detail }` };
  }
}

function stop(context: Context): never {
  process.exit(write(context));
}

// writeSync, because process.exit can drop a pending write to a pipe. Exit
// 2 at SessionStart cannot stop the session; it shows the person the error.
function write(context: Context): 0 | 2 {
  switch (context.kind) {
    case 'silence':
      return 0;
    case 'output':
      writeSync(process.stdout.fd, `${ context.json }\n`);

      return 0;
    case 'failure':
      writeSync(process.stderr.fd, `${ formatMessage(PROGRAM, context.detail) }\n`);

      return 2;
  }
}

await main();
