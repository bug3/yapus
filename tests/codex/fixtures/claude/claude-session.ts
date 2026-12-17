import { execFile } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { promisify } from 'node:util';
import { isRecord } from '../../../../hooks/shared/is-record.ts';
import type { Lab } from '../make-lab.ts';
import { type Selection, installClaude } from './install-claude.ts';
import { messages, type Request, type Tool } from './messages.ts';

const OBSERVER_TIMEOUT_MS = 3000;
const POLL_MS = 20;

export interface Observation {
  readonly requests: readonly Request[];
  readonly loaded: readonly string[];
  readonly skills: readonly string[];
  readonly elapsed: number;
  readonly agentRoles: readonly string[];
}

interface Options {
  readonly arm: Selection;
  readonly steps: readonly Tool[];
  readonly custom?: boolean;
  readonly prompt?: string;
  readonly installed?: boolean;
  readonly markers?: readonly string[];
  readonly observe?: readonly string[];
}

function loadedRules(path: string): string[] {
  return existsSync(path) ? readFileSync(path, 'utf8').trim().split('\n').sort() : [];
}

// A fast final answer can end Claude before the InstructionsLoaded commands exit.
// On timeout the test still gets the actual, incomplete list for its assertion.
async function waitForRules(path: string, expected: readonly string[]): Promise<void> {
  const deadline = performance.now() + OBSERVER_TIMEOUT_MS;

  while (performance.now() < deadline) {
    const loaded = loadedRules(path);

    if (expected.every((name) => loaded.includes(name))) {
      return;
    }

    await wait(POLL_MS);
  }
}

export async function claudeSession(
  lab: Lab,
  source: string,
  options: Options,
): Promise<Observation> {
  const home = join(lab.root, 'home');
  const path = join(home, 'loaded');
  const expected = options.observe ?? [];
  const beforeFinish = expected.length === 0 ? undefined : () => waitForRules(path, expected);
  const provider = await messages(options.steps, options.markers, beforeFinish);

  try {
    const env = {
      ...lab.env,
      CLAUDE_CONFIG_DIR: options.custom === true ? join(lab.root, 'claude')
        : join(home, '.claude'),
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
      CLAUDE_CODE_DISABLE_OFFICIAL_MARKETPLACE_AUTOINSTALL: '1',
      DISABLE_AUTOUPDATER: '1',
      ANTHROPIC_BASE_URL: provider.address,
      ANTHROPIC_AUTH_TOKEN: 'local-fixture-only',
      ANTHROPIC_MODEL: 'claude-fixture',
    };
    const settings = join(lab.root, 'settings.json');
    const observer = join(import.meta.dirname, 'observe/main.ts');

    if (options.installed !== true) {
      installClaude({ ...lab, env }, source, options.arm);
    }

    writeFileSync(settings, JSON.stringify({
      hooks: { InstructionsLoaded: [{ hooks: [{
        type: 'command', command: `node "${ observer }"`,
      }] }] },
    }));

    const start = performance.now();
    const execution = promisify(execFile)('claude', [
      '-p', '--settings', settings, '--strict-mcp-config', '--output-format', 'stream-json',
      '--verbose', '--tools', 'Read,Bash,Edit', '--allowedTools', 'Read,Bash(cat:*),Edit',
      '--max-turns', '8', '--', options.prompt ?? 'fixture-task',
    ], { cwd: lab.cwd, env, timeout: 45000, killSignal: 'SIGKILL', maxBuffer: 4 * 1024 * 1024 });

    execution.child.stdin?.end();

    const { stdout } = await execution;
    const elapsed = Math.round(performance.now() - start);
    const rows: unknown[] = stdout.trim().split('\n').map((line): unknown => JSON.parse(line));
    const init = rows.filter(isRecord).find((packet) => packet.subtype === 'init');
    const loaded = loadedRules(path);
    const names = (list: unknown) => Array.isArray(list) ? list.map(String).filter((name) =>
      /^(?:ordo|orchestra|contextus|memento|autonomia):/.test(name)).sort() : [];

    if (!stdout.includes('fixture-done')) {
      throw new Error('The local Claude fixture did not finish');
    }

    return {
      requests: provider.requests, elapsed, loaded, skills: names(init?.slash_commands),
      agentRoles: names(init?.agents),
    };
  } finally {
    provider.close();
  }
}
