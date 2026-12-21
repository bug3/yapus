import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { isRecord } from '../../../hooks/shared/is-record.ts';
import { installProbe } from './install-probe.ts';
import type { Lab } from './make-lab.ts';
import {
  type Effort, type Probe, type ProviderOptions, type Script, startProvider,
} from './start-provider.ts';

interface Options extends ProviderOptions {
  readonly install?: (lab: Lab) => void;
  readonly control?: boolean;
  readonly readOnly?: boolean;
  // The sandbox mode, which wins over readOnly.
  readonly sandbox?: 'read-only' | 'workspace-write' | 'danger-full-access';
  // Configuration keys set for this run, each key=value as `codex exec -c` takes it.
  readonly config?: readonly string[];
  // The thread id this run resumes with its prompt.
  readonly resume?: string;
  readonly prompt?: string;
  readonly effort?: Effort;
}

export async function runScenario(
  lab: Lab,
  script: Script,
  options: Options = {},
): Promise<Probe & { events: string[]; log: string; elapsed: number }> {
  const provider = await startProvider(lab, script, options);

  try {
    (options.install ?? installProbe)(lab);

    // Only our synthetic, freshly built hooks in a disposable home, for one invocation.
    const sandbox = options.sandbox
      ?? (options.readOnly === true ? 'read-only' : 'workspace-write');
    const args = [
      'exec', '--json', '--sandbox', sandbox,
      ...options.effort === undefined ? []
        : ['-c', `model_reasoning_effort="${ options.effort }"`],
      ...options.control === true ? [] : ['--dangerously-bypass-hook-trust'],
      ...(options.config ?? []).flatMap((setting) => ['-c', setting]),
      ...options.resume === undefined ? [] : ['resume', options.resume],
      options.prompt ?? 'fixture-task',
    ];
    const start = performance.now();
    const execution = promisify(execFile)(lab.cli, args, {
      cwd: lab.cwd, env: lab.env, timeout: 40000, killSignal: 'SIGKILL',
    });

    execution.child.stdin?.end();

    // A stalled provider ends the run early, so its line names the cause before the exit.
    const { stdout, stderr } = await execution.finally(() => {
      const stall = provider.stalled();

      if (stall !== undefined) {
        throw new Error(stall);
      }
    });
    const elapsed = Math.round(performance.now() - start);
    const path = join(lab.root, 'home/events');
    const events = existsSync(path) ? readFileSync(path, 'utf8').trim().split('\n').map((line) => {
      const entry: unknown = JSON.parse(line);

      return isRecord(entry) ? String(entry.hook_event_name) : '';
    }) : [];

    return { ...provider, events, elapsed, log: stdout + stderr };
  } finally {
    provider.close();
  }
}
