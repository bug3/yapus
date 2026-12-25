import { writeSync } from 'node:fs';
import { text } from 'node:stream/consumers';
import { formatMessage } from '../../../../shared/format-message.ts';
import { getFirstLine } from '../../../../shared/get-first-line.ts';
import { getWithinLimit } from '../../../../shared/get-within-limit.ts';
import { isRecord } from '../../../../shared/is-record.ts';
import { hasBaseline, setBaseline } from '../read-baseline.ts';
import { readPlace } from '../read-place.ts';

const PROGRAM = 'orchestra reread start';
const LIMIT_SECONDS = 5;
const RESUME = 'resume';

// Sets what the session's change is counted from. A compaction keeps the first
// one; a resume sets it anew, since others may have worked in the checkout
// while the session was closed.
async function main(): Promise<void> {
  try {
    const stdinText = await getWithinLimit(text(process.stdin), LIMIT_SECONDS);

    if (stdinText === undefined) {
      stop(`no input within ${ String(LIMIT_SECONDS) } seconds`);
    }

    const payload: unknown = JSON.parse(stdinText);
    const place = readPlace(payload, process.env);
    const isResumed = isRecord(payload) && payload.source === RESUME;

    if (place !== undefined && (isResumed || !hasBaseline(place))) {
      setBaseline(place);
    }
  } catch (error) {
    stop(getFirstLine(error));
  }
}

// The first stop sets the baseline that is missing, so the session loses
// nothing but the count of what it changes before that.
function stop(detail: string): never {
  const next = 'the count of changed lines starts at the first stop';

  writeSync(process.stderr.fd, `${ formatMessage(PROGRAM, `${ detail }; ${ next }`) }\n`);
  process.exit(2);
}

await main();
