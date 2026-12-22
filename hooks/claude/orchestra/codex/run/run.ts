import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { withLock } from '../../../../shared/files/with-lock.ts';
import { writeRecord } from '../../../../shared/files/write-record.ts';
import { isHybridOn } from '../../../../shared/settings/hybrid/is-hybrid-on.ts';
import { HYBRID_OFF } from '../../gates/launch/get-refusal.ts';
import { readCodex } from '../account/read-codex.ts';
import { type Brief, parseBrief } from '../brief/parse-brief.ts';
import { hasFollowUp, readBrief } from '../brief/read-brief.ts';
import { blocked, finishJob, loadJob } from '../record/finish-job.ts';
import { prepareDirectory, readJob } from '../record/read-job.ts';
import type { Call } from './parse-call.ts';

const WAIT_MS = 165000;
const CHECK_MS = 250;
const JOB = join(import.meta.dirname, '..', 'job', 'main.ts');
const FRAME = join(import.meta.dirname, '..', 'job', 'frame.md');

// A second call joins the job, even when the mode has since been switched off.
export async function run(call: Call, env: NodeJS.ProcessEnv, waitMs = WAIT_MS): Promise<string> {
  const { projectRoot, sessionId, agentId, dataDir } = call;
  const state = readJob(projectRoot, sessionId, agentId);

  if (state.kind === 'ended') {
    if (!hasFollowUp(call.transcript, agentId, state.result.endedAt)) {
      return state.result.text;
    }

    const directory = prepareDirectory(projectRoot, sessionId, agentId);
    const path = join(directory, 'answer.md');

    return refuse(directory, `This agent carried one brief; its answer stands in ${ path }. `
      + 'Launch a new orchestra:codex for the next question and name that file in it.');
  }

  const directory = prepareDirectory(projectRoot, sessionId, agentId);
  const pending = state.kind === 'none' ? await check(call, env) : undefined;

  writeFileSync(join(directory, 'poll'), '');

  // Another caller may have started or refused the job during the account check.
  if (pending !== undefined) {
    withLock(directory, () => {
      if (readJob(projectRoot, sessionId, agentId).kind !== 'none') {
        return;
      }

      if ('refusal' in pending) {
        refuse(directory, pending.refusal);
      } else {
        start(directory, dataDir, { brief: pending.brief, env });
      }
    });
  }

  return wait(call, directory, waitMs);
}

function refuse(directory: string, reason: string): string {
  const refusal = blocked(directory, 'refused', reason);

  writeRecord(join(directory, 'result.json'), refusal);

  return refusal.text;
}

async function wait(call: Call, directory: string, waitMs: number): Promise<string> {
  const until = performance.now() + waitMs;

  for (;;) {
    const current = readJob(call.projectRoot, call.sessionId, call.agentId);

    if (current.kind === 'ended') {
      return current.result.text;
    }

    if (!isRunning(directory)) {
      const text = withLock(directory, () => recover(call, directory));

      if (text !== undefined) {
        return text;
      }
    }

    const remaining = until - performance.now();

    if (remaining <= 0) {
      return 'RUNNING: run the same command again';
    }

    await setTimeout(Math.min(remaining, CHECK_MS));
  }
}

// A concurrent start writes job.json before pid. Check again under the
// start lock, which also keeps two pollers from recording the same death.
function recover(call: Call, directory: string): string | undefined {
  if (isRunning(directory)) {
    return undefined;
  }

  const last = readJob(call.projectRoot, call.sessionId, call.agentId);

  if (last.kind === 'ended') {
    return last.result.text;
  }

  const failure = blocked(directory, 'failed', 'The Codex job ended without a result');

  finishJob(loadJob(directory, call.dataDir), failure, 0);

  return failure.text;
}

async function check(call: Call, env: NodeJS.ProcessEnv): Promise<ReturnType<typeof parseBrief>> {
  if (!isHybridOn(call.dataDir, call.sessionId)) {
    return { refusal: HYBRID_OFF };
  }

  const parsed = parseBrief(readBrief(call.transcript, call.agentId), call, env);

  if ('refusal' in parsed) {
    return parsed;
  }

  const state = await readCodex(env);

  return state.kind === 'ready' ? parsed : { refusal: state.line };
}

function start(
  directory: string,
  dataDir: string,
  { brief, env }: { readonly brief: Brief; readonly env: NodeJS.ProcessEnv },
): void {
  const job = { ...brief, startedAt: new Date().toISOString() };
  const frame = readFileSync(FRAME, 'utf8');

  writeFileSync(join(directory, 'job.json'), JSON.stringify(job), { flag: 'wx' });
  writeFileSync(join(directory, 'brief.md'), `${ frame }\n${ brief.question }`);

  const child = spawn(process.execPath, [JOB, directory, dataDir], {
    detached: true,
    stdio: 'ignore',
    env,
  });

  child.on('error', () => {
    // A failed spawn has no pid and follows the dead job path.
  });
  child.unref();
  writeFileSync(join(directory, 'pid'), String(child.pid));
}

function isRunning(directory: string): boolean {
  const path = join(directory, 'pid');

  if (!existsSync(path)) {
    return false;
  }

  const pid = Number(readFileSync(path, 'utf8'));

  try {
    return pid > 0 && process.kill(pid, 0);
  } catch {
    return false;
  }
}
