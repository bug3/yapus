import { writeSync } from 'node:fs';
import { text } from 'node:stream/consumers';
import { formatMessage } from '../../../../shared/format-message.ts';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { getWithinLimit } from '../../../../shared/get-within-limit.ts';
import { isRecord } from '../../../../shared/is-record.ts';
import { isSessionOff } from '../../../shared/policy/is-session-off.ts';
import { giveUp, isGivenUp, type Place } from '../read-baseline.ts';
import { readPlace } from '../read-place.ts';
import { getRequest, type Turn } from './get-request.ts';

const PROGRAM = 'orchestra reread stop';
const LIMIT_SECONDS = 5;
const RUNNING = 'running';
// The background tasks that end, and whose end starts another turn. Any other,
// such as a server or a monitor, may run as long as the session.
const AGENTS: readonly unknown[] = ['subagent', 'workflow'];
const PLAN_MODE = 'plan';
const GIVEN_UP = 'this session is asked for no hunt, so have a large change of it reviewed';

async function main(): Promise<void> {
  try {
    const stdinText = await getWithinLimit(text(process.stdin), LIMIT_SECONDS);

    if (stdinText === undefined) {
      stop(`no input within ${ String(LIMIT_SECONDS) } seconds`);
    }

    const payload: unknown = JSON.parse(stdinText);
    const place = readPlace(payload, process.env);

    const turn = readTurn(payload);

    if (place === undefined || turn === undefined
      || isSessionOff(stdinText, place.dataDirectory)) {
      return;
    }

    const reason = getRequestOrGiveUp(place, turn);

    if (reason !== undefined) {
      writeSync(process.stdout.fd, `${ JSON.stringify({ decision: 'block', reason }) }\n`);
    }
  } catch (error) {
    stop(getFirstLine(error));
  }
}

// A tree git cannot count in time is left alone for the rest of the session,
// and the person is told so once.
function getRequestOrGiveUp(place: Place, turn: Turn): string | undefined {
  try {
    return isGivenUp(place) ? undefined : getRequest(place, turn);
  } catch (error) {
    giveUp(place);
    writeSync(process.stdout.fd, `${ JSON.stringify({
      systemMessage: formatMessage(PROGRAM, `${ getFirstLine(error) }; ${ GIVEN_UP }`),
    }) }\n`);

    throw error;
  }
}

// The hook's command turns this exit into 0: the session ends as it would
// without the hook, which asks for one more look and guards nothing.
function stop(detail: string): never {
  const next = 'the session ends with no hunt';

  writeSync(process.stderr.fd, `${ formatMessage(PROGRAM, `${ detail }; ${ next }`) }\n`);
  process.exit(2);
}

// What the stop says of the turn, or undefined when its work is not over: an
// agent runs, or the session may not change files, as in plan mode.
function readTurn(payload: unknown): Turn | undefined {
  if (!isRecord(payload) || payload.permission_mode === PLAN_MODE) {
    return undefined;
  }

  const tasks = Array.isArray(payload.background_tasks) ? payload.background_tasks : [];
  const running = tasks.filter(isRecord).filter(({ status }) => status === RUNNING);

  return running.some(({ type }) => AGENTS.includes(type))
    ? undefined
    : {
      others: running.map(({ id }) => typeof id === 'string' ? id : ''),
      isSentBack: payload.stop_hook_active === true,
    };
}

await main();
