import {
  closeSync, existsSync, fstatSync, mkdirSync, openSync, readSync, writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { isRecord } from '../../../../shared/is-record.ts';
import { isSafeId } from '../../../../shared/is-safe-id.ts';
import {
  getSessionsDirectory,
  listSessionRecords,
} from '../../../../shared/settings/list-session-records.ts';
import { LIMIT, readLimit } from '../../../../shared/settings/read-limit.ts';
import { getSettingPath } from '../../../../shared/settings/resolve-setting.ts';
import { STATE } from '../../../shared/afk/state/get-run-state-path.ts';
import {
  readRunLink, RUN_SESSION, type RunLink,
} from '../../../shared/afk/state/read-run-link.ts';
import { readRunState, type RunState } from '../../../shared/afk/state/read-run-state.ts';
import { countLaunches } from '../../../shared/gates/launch/admit-launch.ts';
import { recordLaunchLimit } from '../command/words/record-launch-limit.ts';

// A session as its start reports it.
export interface Started {
  readonly sessionId: string;
  readonly transcriptPath: string;
}

interface ActiveRun {
  readonly id: string;
  readonly state: RunState;
}

// Claude Code writes the row that names the next session around the moment
// that session starts, so the row can be some milliseconds late.
const WAIT_MS = 2000;
const POLL_MS = 100;
// The row stands within the last few of the transcript, which can hold many
// megabytes.
const TAIL_BYTES = 262144;
const CONTINUED = 'continued-in';

// Links the session to the active run of the session it goes on from, when
// that session's own transcript names it as its continuation since the run
// began, and says whether it did. A session opened beside a running one, which
// no transcript names so, is never linked, and one that is linked already
// stays as it is. The launch limit of the run is set for the session too; the
// end of the run takes it back from each of its sessions.
export async function followRun(dataDir: string, started: Started): Promise<boolean> {
  const { sessionId, transcriptPath } = started;

  if (readRunState(dataDir, sessionId).kind !== 'absent') {
    return false;
  }

  const candidates = listRuns(dataDir)
    .map((run) => ({ ...run, transcript: join(dirname(transcriptPath), `${ run.id }.jsonl`) }))
    .filter(({ transcript }) => existsSync(transcript));

  if (candidates.length === 0) {
    return false;
  }

  const deadline = performance.now() + WAIT_MS;

  for (;;) {
    const earlier = candidates.find(({ transcript, state }) =>
      isContinuedIn(transcript, sessionId, state.startedAt));

    if (earlier !== undefined) {
      link(dataDir, sessionId, earlier);

      return true;
    }

    if (performance.now() >= deadline) {
      return false;
    }

    await wait(POLL_MS);
  }
}

// The sessions with a run that has not ended, those that started one and
// those linked to one: past its deadline a run is active still, until a stop
// ends it. A state that cannot be read counts as none.
function listRuns(dataDir: string): ActiveRun[] {
  if (!existsSync(getSessionsDirectory(dataDir))) {
    return [];
  }

  const ids = listSessionRecords(dataDir)
    .filter(({ id, plugin, name }) => isSafeId(id) && plugin === STATE.plugin
      && (name === STATE.name || name === RUN_SESSION.name))
    .map(({ id }) => id);

  return [...new Set(ids)].flatMap((id) => {
    try {
      const read = readRunState(dataDir, id);

      return read.kind === 'run' && read.state.endedAt === undefined
        ? [{ id, state: read.state }] : [];
    } catch {
      return [];
    }
  });
}

function isContinuedIn(transcript: string, sessionId: string, since: string): boolean {
  return readTail(transcript).split('\n')
    .filter((line) => line.includes(CONTINUED) && line.includes(sessionId))
    .some((line) => {
      try {
        const row: unknown = JSON.parse(line);

        return isRecord(row) && row.type === CONTINUED && row.continuedInSessionId === sessionId
          && typeof row.timestamp === 'string' && Date.parse(row.timestamp) >= Date.parse(since);
      } catch {
        return false;
      }
    });
}

function readTail(path: string): string {
  const file = openSync(path, 'r');

  try {
    const { size } = fstatSync(file);
    const length = Math.min(size, TAIL_BYTES);
    const tail = Buffer.alloc(length);
    const read = readSync(file, tail, 0, length, size - length);

    return tail.toString('utf8', 0, read);
  } finally {
    closeSync(file);
  }
}

function link(dataDir: string, sessionId: string, { id, state }: ActiveRun): void {
  const path = getSettingPath(dataDir, RUN_SESSION, sessionId);
  const session = readRunLink(dataDir, id)?.session ?? id;
  const runLink: RunLink = { session, runId: state.runId };

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${ JSON.stringify(runLink) }\n`);
  carryLaunchLimit(dataDir, sessionId, id);
}

// What the run may still launch in the session it goes on from, set as the
// limit of the new session and recorded as a start records it, so a new id
// gives the run no launch more.
function carryLaunchLimit(dataDir: string, sessionId: string, earlier: string): void {
  const limit = readLimit(dataDir, earlier);

  if (limit.kind !== 'value') {
    return;
  }

  const left = Math.max(0, limit.value - countLaunches(dataDir, earlier));
  const text = `${ String(left + countLaunches(dataDir, sessionId)) }\n`;
  const path = getSettingPath(dataDir, LIMIT, sessionId);

  recordLaunchLimit(dataDir, sessionId, text);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}
