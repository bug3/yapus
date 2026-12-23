import assert from 'node:assert/strict';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { spawnWithInput } from '../../../../../../hooks/shared/spawn/spawn-with-input.ts';
import {
  readDecisionRows,
} from '../../../../../../hooks/shared/decisions/read-decision-rows.ts';
import {
  getHarnessDirectory,
  getSessionPath,
} from '../../../../../../hooks/shared/sessions/get-session-path.ts';
import { isRecord } from '../../../../../../hooks/shared/is-record.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { makeStateDirs } from '../../../../../helpers/state/make-state-dirs.ts';
import { machinePaths } from '../../../../../helpers/store/machine-paths.ts';

const HOOKS = join(import.meta.dirname, '..', '..', '..', '..', '..', '..', 'hooks');
const RUN_SH = join(HOOKS, 'run.sh');
const SUBPROCESS_TIMEOUT_MS = 10000;
const SESSION_ID = 's1';
const STARTUP = JSON.stringify({ session_id: SESSION_ID, source: 'startup' });
const PROMPT = { time: '2026-12-01T09:00:00.000Z', prompt: 'Keep the config in JSON.' };
// The first code span of the start text that starts the person's command.
const COMMAND_SPAN = /`(bash [^`]+)`/u;

interface Session {
  readonly env: NodeJS.ProcessEnv;
  readonly recordDirectory: string;
  // The state directory the session's plugin data directory resolves to.
  readonly dataDir: string;
  readonly projectRoot: string;
}

test('prints a command line the shell splits into the record program and its directories', (t) => {
  const session = makeSession(t);
  const wordsRun = spawnSync('bash', ['-c', `printf '%s\\n' ${ readCommand(session) }`], {
    encoding: 'utf8',
    timeout: SUBPROCESS_TIMEOUT_MS,
  });

  assert.deepEqual(wordsRun.stdout.split('\n'), [
    'bash',
    RUN_SH,
    'claude/memento/decisions/record',
    session.recordDirectory,
    session.dataDir,
    SESSION_ID,
    session.projectRoot,
    '',
  ]);
});

// The command runs later, in a shell whose environment names no plugin data
// directory and another configuration directory, and from another directory.
test('writes a decision through the printed command line in the session\'s project', (t) => {
  const session = makeSession(t);
  const command = `${ readCommand(session) } decide --question 'Which format?' --choice JSON `
    + '--quote \'the config in JSON\'';
  const other = makeTempDir(t);
  const recordRun = spawnSync('bash', ['-c', command], {
    cwd: other,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: other, CLAUDE_CONFIG_DIR: other },
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
  const [row] = readDecisionRows(session.recordDirectory).rows;

  assert.deepEqual([recordRun.status, recordRun.stderr], [0, '']);
  assert.deepEqual(
    [row?.kind, row?.project, row?.session],
    ['typed', session.projectRoot, SESSION_ID],
  );
});

// The person's command as the decisions start hook prints it for the session.
function readCommand(session: Session): string {
  const hookRun = runStart(session);
  const output: unknown = JSON.parse(hookRun.stdout);

  assert.ok(isRecord(output) && isRecord(output.hookSpecificOutput));

  const command = COMMAND_SPAN.exec(String(output.hookSpecificOutput.additionalContext))?.[1];

  assert.ok(command !== undefined);

  return command;
}

function runStart(session: Session): SpawnSyncReturns<string> {
  return spawnWithInput('bash', [RUN_SH, 'claude/memento/decisions/start'], {
    encoding: 'utf8',
    env: session.env,
    input: STARTUP,
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
}

// A hook environment whose configuration directory, with the state
// directory in it, and project each hold a space and a quote, so the command
// line works only when the start text quotes each for the shell, with the
// project's prompt log holding one line of the session.
function makeSession(t: TestContext): Session {
  const root = makeTempDir(t);
  const configDirectory = join(root, 'the person\'s config');
  const { env } = makeStateDirs(t, { plugin: 'memento', origin: 'inline', configDirectory });
  const projectRoot = join(root, 'the person\'s project');
  const path = getSessionPath(getHarnessDirectory(projectRoot, 'claude'), SESSION_ID, PROMPT.time);

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${ JSON.stringify(PROMPT) }\n`);

  return {
    env: { ...env, HOME: root, CLAUDE_PROJECT_DIR: projectRoot },
    recordDirectory: join(root, '.yapus', 'user-data', 'decisions'),
    dataDir: machinePaths({ home: root, configDirectory, origin: 'inline' }).claudeState,
    projectRoot,
  };
}
