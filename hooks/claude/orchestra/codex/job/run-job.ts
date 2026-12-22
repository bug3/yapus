import { spawn } from 'node:child_process';
import { closeSync, openSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { blocked, finishJob, type Job } from '../record/finish-job.ts';
import { getAnswer, readTokens } from './get-answer.ts';

const MINUTE_MS = 60000;
const LIMIT_MINUTES = { web: 10, read: 30, write: 60 } as const;
const POLL_LIMIT_MS = 5 * MINUTE_MS;
const CHECK_MS = 1000;
const SCHEMA = join(import.meta.dirname, 'answer-schema.json');

export async function runJob(
  job: Job,
  env: NodeJS.ProcessEnv,
  pollLimitMs = POLL_LIMIT_MS,
): Promise<void> {
  const status = await execute(job, env, pollLimitMs);
  const tokens = readTokens(job.directory);

  switch (status) {
    case 'completed':
      finishJob(job, getAnswer(job, tokens), tokens);
      break;
    case 'failed':
      finishJob(job, blocked(job.directory, status, 'Codex did not finish the call'), tokens);
      break;
    case 'stopped':
      finishJob(job, blocked(job.directory, status, 'Codex passed the job or poll limit'), tokens);
      break;
  }
}

function getArgs(job: Job): string[] {
  const { directory, access, model, effort, folder } = job;
  const search = access === 'web'
    ? ['--disable', 'shell_tool', '-c', 'web_search="live"']
    : ['-c', 'web_search="disabled"', '-C', folder];

  return [
    'exec', '--skip-git-repo-check', '--ephemeral',
    '--disable', 'plugins', '--disable', 'hooks', '--disable', 'apps',
    '--disable', 'multi_agent', '--disable', 'multi_agent_v2', '--disable', 'memories',
    '--output-schema', SCHEMA, '--json', '-o', join(directory, 'raw.json'),
    '-m', model, '-c', `model_reasoning_effort="${ effort }"`, '-c', 'approval_policy="never"',
    '-s', access === 'write' ? 'workspace-write' : 'read-only', ...search, '-',
  ];
}

function execute(
  job: Job,
  env: NodeJS.ProcessEnv,
  pollLimitMs: number,
): Promise<'completed' | 'failed' | 'stopped'> {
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
    let isStopped = false;

    const timer = setInterval(() => {
      const last = statSync(poll, { throwIfNoEntry: false })?.mtimeMs ?? 0;

      if (Date.now() >= deadline || Date.now() - last >= pollLimitMs) {
        isStopped = true;
        clearInterval(timer);
        killGroup(child.pid);
      }
    }, Math.min(CHECK_MS, pollLimitMs));

    child.on('error', () => {
      clearInterval(timer);
      resolve('failed');
    });
    child.on('exit', (code) => {
      clearInterval(timer);
      killGroup(child.pid);

      if (isStopped) {
        resolve('stopped');
      } else {
        resolve(code === 0 ? 'completed' : 'failed');
      }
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
