import { spawn } from 'node:child_process';
import { closeSync, openSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { getPrintableText } from '../../../../shared/format-message.ts';
import { isRecord } from '../../../../shared/is-record.ts';
import {
  type TranscriptLine,
  readTranscriptLines,
} from '../../../shared/transcript/read-transcript-lines.ts';
import { blocked, finishJob, type Job } from '../record/finish-job.ts';
import { getAnswer } from './get-answer.ts';

const MINUTE_MS = 60000;
const LIMIT_MINUTES = { web: 10, read: 30, write: 60 } as const;
const POLL_LIMIT_MS = 5 * MINUTE_MS;
const CHECK_MS = 1000;
const ERROR_LIMIT = 300;
const SCHEMA = join(import.meta.dirname, 'answer-schema.json');

export async function runJob(
  job: Job,
  env: NodeJS.ProcessEnv,
  pollLimitMs = POLL_LIMIT_MS,
): Promise<void> {
  const status = await execute(job, env, pollLimitMs);
  const events = readTranscriptLines(readFileSync(join(job.directory, 'events.jsonl'), 'utf8'));
  const usage = events.findLast((event) => event.type === 'turn.completed')?.usage;
  const tokens = isRecord(usage) && typeof usage.input_tokens === 'number'
    && typeof usage.output_tokens === 'number' ? usage.input_tokens + usage.output_tokens : 0;

  const edits = job.access === 'write' ? `; its edits so far are in ${ job.folder }` : '';

  if (status === 'completed') {
    const answer = getAnswer(job, tokens)
      ?? blocked(job.directory, 'failed', `Codex gave no answer in the required form${ edits }`);

    finishJob(job, answer, tokens);
  } else if (status === 'failed') {
    const detail = job.access === 'web' ? '' : lastError(events);
    const line = detail === '' ? 'Codex did not finish the call'
      : `Codex did not finish the call: ${ detail }`;

    finishJob(job, blocked(job.directory, 'failed', `${ line }${ edits }`), tokens);
  } else {
    const cause = status === 'deadline'
      ? `stopped after ${ String(LIMIT_MINUTES[job.access]) } minutes`
      : 'stopped, no call asked for it in 5 minutes';

    finishJob(job, blocked(job.directory, 'stopped', `${ cause }${ edits }`), tokens);
  }
}

function lastError(events: readonly TranscriptLine[]): string {
  for (const event of events.toReversed()) {
    if (event.type !== 'error' && event.type !== 'turn.failed') {
      continue;
    }

    const error = event.type === 'error' ? event : event.error;

    if (isRecord(error) && typeof error.message === 'string') {
      const [line = ''] = error.message.split(/[\r\n\u2028\u2029]/u, 1);

      return getPrintableText(line.slice(0, ERROR_LIMIT)).slice(0, ERROR_LIMIT).toWellFormed();
    }
  }

  return '';
}

function getArgs(job: Job): string[] {
  const { directory, access, model, effort, folder } = job;
  const search = access === 'web'
    ? ['--disable', 'shell_tool', '-c', 'web_search="live"']
    : ['-c', 'web_search="disabled"', '-C', folder];

  return [
    'exec', '--ignore-user-config', '--no-subagents', '--skip-git-repo-check', '--ephemeral',
    '--disable', 'plugins', '--disable', 'hooks', '--disable', 'apps',
    '--disable', 'multi_agent', '--disable', 'multi_agent_v2', '--disable', 'memories',
    '--output-schema', SCHEMA, '--json', '-o', join(directory, 'raw.json'),
    '-m', model, '-c', `model_reasoning_effort="${ effort }"`, '-c', 'approval_policy="never"',
    // A config layer other than the person's, such as the repository's, may
    // widen the sandbox too.
    '-c', 'sandbox_workspace_write.writable_roots=[]',
    '-c', 'sandbox_workspace_write.network_access=false',
    '-s', access === 'write' ? 'workspace-write' : 'read-only', ...search, '-',
  ];
}

function execute(
  job: Job,
  env: NodeJS.ProcessEnv,
  pollLimitMs: number,
): Promise<'completed' | 'failed' | 'deadline' | 'idle'> {
  const { directory, access, startedAt } = job;
  const deadline = startedAt + LIMIT_MINUTES[access] * MINUTE_MS;
  const poll = join(directory, 'poll');
  const input = openSync(join(directory, 'brief.md'), 'r');
  const events = openSync(join(directory, 'events.jsonl'), 'w');
  const child = spawn('codex', getArgs(job), {
    cwd: directory,
    env: { ...env, OPENAI_API_KEY: undefined, CODEX_API_KEY: undefined },
    detached: true,
    stdio: [input, events, 'ignore'],
  });

  closeSync(input);
  closeSync(events);

  return new Promise((resolve) => {
    const interval = Math.min(CHECK_MS, pollLimitMs);
    let last = statSync(poll, { throwIfNoEntry: false })?.mtimeMs;
    let watched = 0;
    let stop: 'deadline' | 'idle' | undefined;

    const timer = setInterval(() => {
      const current = statSync(poll, { throwIfNoEntry: false })?.mtimeMs;

      // Count only ticks the job witnessed. Sleep advances the clock without polling.
      watched = current === last ? watched + interval : 0;
      last = current;

      if (Date.now() >= deadline) {
        stop = 'deadline';
      } else if (watched >= pollLimitMs) {
        stop = 'idle';
      } else {
        return;
      }

      clearInterval(timer);
      killGroup(child.pid);
    }, interval);

    child.on('error', () => {
      clearInterval(timer);
      resolve('failed');
    });
    child.on('exit', (code) => {
      clearInterval(timer);
      killGroup(child.pid);

      resolve(stop ?? (code === 0 ? 'completed' : 'failed'));
    });
  });
}

function killGroup(pid: number | undefined): void {
  if (pid === undefined) {
    return;
  }

  try {
    process.kill(-pid, 'SIGKILL');
  } catch (error) {
    // A group already gone, or on macOS awaiting reaping.
    if (!(error instanceof Error && 'code' in error
      && (error.code === 'ESRCH' || error.code === 'EPERM'))) {
      throw error;
    }
  }
}
