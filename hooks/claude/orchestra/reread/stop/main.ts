import { writeSync } from 'node:fs';
import { text } from 'node:stream/consumers';
import { formatMessage } from '../../../../shared/format-message.ts';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { getWithinLimit } from '../../../../shared/get-within-limit.ts';
import { isRecord } from '../../../../shared/is-record.ts';
import { isSessionOff } from '../../../shared/policy/is-session-off.ts';
import { giveUp, isGivenUp, type Place } from '../read-baseline.ts';
import { readPlace } from '../read-place.ts';
import { getRequest } from './get-request.ts';

const PROGRAM = 'orchestra reread stop';
const LIMIT_SECONDS = 5;
const RUNNING = 'running';
const PLAN_MODE = 'plan';

async function main(): Promise<void> {
  try {
    const stdinText = await getWithinLimit(text(process.stdin), LIMIT_SECONDS);

    if (stdinText === undefined) {
      stop(`no input within ${ String(LIMIT_SECONDS) } seconds`);
    }

    const payload: unknown = JSON.parse(stdinText);
    const place = readPlace(payload, process.env);

    if (place === undefined || !isTurnOver(payload)
      || isSessionOff(stdinText, place.dataDirectory)) {
      return;
    }

    const reason = getRequestOrGiveUp(place);

    if (reason !== undefined) {
      writeSync(process.stdout.fd, `${ JSON.stringify({ decision: 'block', reason }) }\n`);
    }
  } catch (error) {
    stop(getFirstLine(error));
  }
}

// A tree git cannot count in time is left alone for the rest of the session.
function getRequestOrGiveUp(place: Place): string | undefined {
  try {
    return isGivenUp(place) ? undefined : getRequest(place);
  } catch (error) {
    giveUp(place);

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

// Whether the work of the turn is over: no background task runs whose end
// starts another turn, and the session may change files, as plan mode may not.
function isTurnOver(payload: unknown): boolean {
  return isRecord(payload) && payload.permission_mode !== PLAN_MODE
    && !(Array.isArray(payload.background_tasks)
      && payload.background_tasks.some((task) => isRecord(task) && task.status === RUNNING));
}

await main();
