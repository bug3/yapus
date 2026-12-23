import assert from 'node:assert/strict';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { spawnWithInput } from '../../../../../../hooks/shared/spawn/spawn-with-input.ts';
import { startRun } from '../../../../../../hooks/claude/autonomia/afk/command/start-run.ts';
import {
  writePromptFile,
} from '../../../../../../hooks/claude/autonomia/afk/prompt/write-prompt-file.ts';
import {
  getActiveMarkerPath,
} from '../../../../../../hooks/claude/shared/afk/state/get-run-state-path.ts';
import {
  readRunState,
  type RunState,
} from '../../../../../../hooks/claude/shared/afk/state/read-run-state.ts';
import {
  writeRunState,
} from '../../../../../../hooks/claude/autonomia/afk/state/write-run-state.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { makeStateDirs } from '../../../../../helpers/state/make-state-dirs.ts';
import { makeTempFiles } from '../../../../../helpers/make-temp-repo.ts';
import { runGit } from '../../../../../helpers/run-git.ts';
import { getRunState } from '../../../shared/afk/helpers/make-afk-run.ts';
import { getRunName } from '../../../../../../hooks/shared/afk/get-run-directory.ts';

const HOOKS = join(import.meta.dirname, '..', '..', '..', '..', '..', '..', 'hooks');
const RUN_SH = join(HOOKS, 'run.sh');
const SUBPROCESS_TIMEOUT_MS = 30000;
const SESSION_ID = 's1';
const EXECUTABLE = 0o755;
const HOUR_MS = 60 * 60 * 1000;
const AUTH_STATUS = JSON.stringify({
  authMethod: 'claude.ai',
  apiProvider: 'firstParty',
  email: 'x@example.invalid',
});
const SUBSCRIPTION = { authMethod: 'claude.ai', apiProvider: 'firstParty' };
const STARTED_AT = '2026-11-30T11:23:04.539Z';
const MINUTE_MS = 60 * 1000;
const PLUGIN = { plugin: 'autonomia', origin: 'inline' } as const;

// The plugin data directory the skill passes, which holds the marker, and
// the state directory taken from it.
interface Start {
  readonly pluginDataDir: string;
  readonly dataDir: string;
  readonly projectRoot: string;
  readonly recordDirectory: string;
  readonly env: NodeJS.ProcessEnv;
}

test('starts a run and prints the run text with the run\'s facts', (t) => {
  const start = makeStart(t);
  const commandRun = runCommand(start, '/afk finish the parser');
  const state = readState(start);

  assert.deepEqual([commandRun.status, commandRun.stderr], [0, '']);
  assert.match(commandRun.stdout, /^# \/afk run\n/u);
  assert.ok(commandRun.stdout.includes(`\n- Run directory: \`${ state.runDirectory }\`\n`));
  assert.match(commandRun.stdout, /\n```\nfinish the parser\n```\n$/u);
  assert.deepEqual(
    [state.text, state.planSource, state.billing, state.nestedSessions],
    ['finish the parser', 'none', SUBSCRIPTION, true],
  );
});

test('adds the hands brief once at the end of the long step in hybrid mode', (t) => {
  const start = makeStart(t);
  const dir = join(start.dataDir, 'sessions', SESSION_ID, 'orchestra');
  const hands = readFileSync(join(HOOKS, 'claude/shared/hybrid/places/run.md'), 'utf8');

  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'hybrid'), 'on\n');

  const { stdout } = runCommand(start, '/afk');

  assert.equal(stdout.split(hands.trimEnd()).length, 2);
  assert.ok(stdout.includes(`instead of waiting in a foreground script. ${ hands }`));
});

test('keeps the record directory of the prompt file in the run state', (t) => {
  const start = makeStart(t);

  runCommand(start, '/afk');

  assert.equal(readState(start).recordDirectory, start.recordDirectory);
});

test('saves the printed run text in the run directory', (t) => {
  const start = makeStart(t);
  const commandRun = runCommand(start, '/afk finish the parser');

  const saved = readFileSync(join(readState(start).runDirectory, 'run.md'), 'utf8');

  assert.equal(saved, commandRun.stdout);
  assert.match(commandRun.stdout, /^# \/afk run\n/u);
});

test('writes the run directory, its ignore file, refs.json, the limit and the marker', (t) => {
  const start = makeStart(t);

  runCommand(start, '/afk');

  const { runDirectory } = readState(start);

  assert.deepEqual(
    [
      existsSync(runDirectory),
      readFileSync(join(start.projectRoot, '.yapus', 'afk', '.gitignore'), 'utf8'),
      existsSync(join(runDirectory, 'refs.json')),
      readFileSync(
        join(start.dataDir, 'sessions', SESSION_ID, 'orchestra', 'launch-limit'),
        'utf8',
      ),
      existsSync(getActiveMarkerPath(start.pluginDataDir)),
    ],
    [true, '*\n', true, '200\n', true],
  );
});

test('sets the deadline 12 hours after the start with no --hours', (t) => {
  const start = makeStart(t);

  runCommand(start, '/afk');

  assert.equal(getRunHours(readState(start)), 12);
});

test('sets the deadline 3 hours after the start with --hours 3', (t) => {
  const start = makeStart(t);

  runCommand(start, '/afk --hours 3 finish');

  assert.equal(getRunHours(readState(start)), 3);
});

test('sets the deadline 15 minutes after the start with --hours 0.25', (t) => {
  const start = makeStart(t);

  runCommand(start, '/afk --hours 0.25');

  assert.equal(getRunHours(readState(start)), 0.25);
});

test('refuses --hours 0 and --hours 73 and starts nothing', (t) => {
  const zero = makeStart(t);
  const over = makeStart(t);
  const runs = [runCommand(zero, '/afk --hours 0 x'), runCommand(over, '/afk --hours 73 x')];
  const refusal = 'yapus autonomia afk command: --hours takes hours above 0 and at most 72, '
    + 'with at most two decimals, such as --hours 3 or --hours 0.25; got ';

  assert.deepEqual(
    runs.map((commandRun) => [commandRun.status, commandRun.stdout, commandRun.stderr]),
    [[2, '', `${ refusal }0\n`], [2, '', `${ refusal }73\n`]],
  );
  assert.deepEqual(
    [readRunState(zero.dataDir, SESSION_ID), readRunState(over.dataDir, SESSION_ID)],
    [{ kind: 'absent' }, { kind: 'absent' }],
  );
});

test('turns nested sessions off with --no-nested alone and before --hours', (t) => {
  const alone = makeStart(t);
  const beforeHours = makeStart(t);

  runCommand(alone, '/afk --no-nested x');
  runCommand(beforeHours, '/afk --no-nested --hours 2 x');

  assert.deepEqual(
    [readState(alone).nestedSessions, readState(beforeHours).nestedSessions],
    [false, false],
  );
  assert.equal(getRunHours(readState(beforeHours)), 2);
});

test('keeps the API steps of --api-steps in the run state, 0 without it', (t) => {
  const given = makeStart(t);
  const absent = makeStart(t);

  runCommand(given, '/afk --api-steps 2 x');
  runCommand(absent, '/afk x');

  assert.deepEqual([readState(given).apiSteps, readState(absent).apiSteps], [2, 0]);
});

test('prints the API steps of --api-steps as let through in the run text', (t) => {
  const start = makeStart(t);
  const { stdout } = runCommand(start, '/afk --api-steps 2 x');

  assert.match(stdout, /\n- API steps: 2: commands whose line names an API key are let through,/u);
});

test('records the plan the prompt log names', (t) => {
  const start = makeStart(t);

  writePlanLine(start);
  runCommand(start, '/afk');

  assert.deepEqual(
    [readState(start).plan, readState(start).planSource],
    ['2026-11/the-plan', 'prompt-log'],
  );
});

test('names the agreement beside the plan the prompt log names', (t) => {
  const start = makeStart(t);
  const planDirectory = join(start.projectRoot, '.yapus', 'plans', '2026-11', 'the-plan');

  writePlanLine(start);
  mkdirSync(planDirectory, { recursive: true });
  writeFileSync(join(planDirectory, 'agreement.md'), '## Work\n');

  const commandRun = runCommand(start, '/afk');

  assert.equal(commandRun.status, 0);
  assert.ok(commandRun.stdout.includes(`\n- Agreement: \`${
    join(planDirectory, 'agreement.md') }\`, the agreement written with the person before the `
    + 'plan.\n'));
});

test('names a logged topic with only its agreement as a plan not written yet', (t) => {
  const start = makeStart(t);
  const planDirectory = join(start.projectRoot, '.yapus', 'plans', '2026-11', 'the-plan');

  writePlanLine(start);
  mkdirSync(planDirectory, { recursive: true });
  writeFileSync(join(planDirectory, 'agreement.md'), '## Work\n');

  const { stdout } = runCommand(start, '/afk');

  assert.ok(stdout.includes(`\n- Plan: \`${ planDirectory }\`, the topic this session wrote `
    + 'last; its plan.md is not written yet, so the finish list comes from the agreement, the '
    + 'conversation and the handover text.\n'));
  assert.ok(stdout.includes(`\n- Agreement: \`${
    join(planDirectory, 'agreement.md') }\`, the agreement written with the person before the `
    + 'plan.\n'));
});

test('names no agreement in the plan line of a logged topic with neither file', (t) => {
  const start = makeStart(t);
  const planDirectory = join(start.projectRoot, '.yapus', 'plans', '2026-11', 'the-plan');

  writePlanLine(start);
  mkdirSync(planDirectory, { recursive: true });
  writeFileSync(join(planDirectory, 'research.md'), '# research\n');

  const { stdout } = runCommand(start, '/afk');

  assert.ok(stdout.includes(`\n- Plan: \`${ planDirectory }\`, the topic this session wrote `
    + 'last; its plan.md is not written yet, so the finish list comes from the conversation and '
    + 'the handover text.\n'));
  assert.match(stdout, /^- Agreement: none\.$/mu);
});

test('names the logged plan and its agreement when its plan.md is written', (t) => {
  const start = makeStart(t);
  const planDirectory = join(start.projectRoot, '.yapus', 'plans', '2026-11', 'the-plan');

  writePlanLine(start);
  mkdirSync(planDirectory, { recursive: true });
  writeFileSync(join(planDirectory, 'plan.md'), '# plan\n');
  writeFileSync(join(planDirectory, 'agreement.md'), '## Work\n');

  const { stdout } = runCommand(start, '/afk');

  assert.ok(stdout.includes(`\n- Plan: \`${
    join(planDirectory, 'plan.md') }\`, the plan this session wrote last.\n`));
  assert.ok(stdout.includes(`\n- Agreement: \`${
    join(planDirectory, 'agreement.md') }\`, the agreement written with the person before the `
    + 'plan.\n'));
});

test('names no agreement when the plan\'s directory holds none', (t) => {
  const start = makeStart(t);

  writePlanLine(start);

  assert.match(runCommand(start, '/afk').stdout, /^- Agreement: none\.$/mu);
});

test('names no agreement when the run has no plan', (t) => {
  assert.match(runCommand(makeStart(t), '/afk').stdout, /^- Agreement: none\.$/mu);
});

test('names the agreement beside a candidate plan for the main agent to take with it', (t) => {
  const start = makeStart(t);
  const planDirectory = join(start.projectRoot, '.yapus', 'plans', '2026-11', 'the-plan');

  mkdirSync(planDirectory, { recursive: true });
  writeFileSync(join(planDirectory, 'plan.md'), '# plan\n');
  writeFileSync(join(planDirectory, 'agreement.md'), '## Work\n');
  mkdirSync(join(start.dataDir, 'sessions', SESSION_ID, 'orchestra'), { recursive: true });
  writeFileSync(join(start.dataDir, 'sessions', SESSION_ID, 'orchestra', 'mode'), 'off\n');

  const commandRun = runCommand(start, '/afk');

  assert.equal(readState(start).planSource, 'candidate');
  assert.ok(commandRun.stdout.includes(`\n- Agreement: \`${
    join(planDirectory, 'agreement.md') }\`, the agreement written with the person before the `
    + 'newest plan, beside it. Read it only when you take that plan as the run\'s plan; '
    + 'otherwise the run has no agreement.\n'));
});

test('records the newest plan as a candidate in a session orchestra is off in', (t) => {
  const start = makeStart(t);
  const planDirectory = join(start.projectRoot, '.yapus', 'plans', '2026-11', 'the-plan');

  mkdirSync(planDirectory, { recursive: true });
  writeFileSync(join(planDirectory, 'plan.md'), '# plan\n');
  mkdirSync(join(start.dataDir, 'sessions', SESSION_ID, 'orchestra'), { recursive: true });
  writeFileSync(join(start.dataDir, 'sessions', SESSION_ID, 'orchestra', 'mode'), 'off\n');

  const commandRun = runCommand(start, '/afk');

  assert.deepEqual(
    [readState(start).plan, readState(start).planSource],
    ['2026-11/the-plan', 'candidate'],
  );
  assert.match(commandRun.stdout, /^- Plan: none in the prompt log, since orchestra is off/mu);
});

test('names the bug hunt off by default and on as the session file says', (t) => {
  const byDefault = makeStart(t);
  const onInSession = makeStart(t);

  mkdirSync(join(onInSession.dataDir, 'sessions', SESSION_ID, 'orchestra'), { recursive: true });
  writeFileSync(
    join(onInSession.dataDir, 'sessions', SESSION_ID, 'orchestra', 'bug-hunt'),
    'on\n',
  );

  const defaultRun = runCommand(byDefault, '/afk');
  const sessionRun = runCommand(onInSession, '/afk');

  assert.match(defaultRun.stdout, /^- Bug hunt: off \(default\)$/mu);
  assert.match(sessionRun.stdout, /^- Bug hunt: on \(session\)$/mu);
});

test('starts no run and names the bug hunt switch file that cannot be read', (t) => {
  const start = makeStart(t);

  // A directory at the file's path exists but cannot be read as a file.
  const path = join(start.dataDir, 'sessions', SESSION_ID, 'orchestra', 'bug-hunt');

  mkdirSync(path, { recursive: true });

  const commandRun = runCommand(start, '/afk');

  assert.deepEqual([commandRun.status, commandRun.stdout], [2, '']);
  assert.ok(
    commandRun.stderr.startsWith(`yapus autonomia afk command: cannot read ${ path }: EISDIR`),
    commandRun.stderr,
  );
  assert.equal(commandRun.stderr.includes('crashed'), false);
  assert.deepEqual(
    [
      readRunState(start.dataDir, SESSION_ID),
      existsSync(getActiveMarkerPath(start.pluginDataDir)),
    ],
    [{ kind: 'absent' }, false],
  );
});

test('asks for a branch of its own on the default branch and not on another', (t) => {
  const onDefault = makeStart(t);
  const onFeature = makeStart(t);

  runGit(['switch', '--quiet', '--create', 'feat/parser'], onFeature.projectRoot);

  const defaultRun = runCommand(onDefault, '/afk');
  const featureRun = runCommand(onFeature, '/afk');

  assert.match(defaultRun.stdout, /^- Branch: `(main|master)`, the default branch\. Before your/mu);
  assert.match(featureRun.stdout, /^- Branch: `feat\/parser`; commit on it\. With a master plan, instead keep the checkout on `feat\/parser`, commit nothing on it and build each sub-plan in a worktree on the branch its Sub-plans row names\.$/mu);
});

test('refuses a start in a session whose run is active', (t) => {
  const start = makeStart(t);

  writeRunState(start.dataDir, SESSION_ID, getRunState(start.projectRoot, SESSION_ID, STARTED_AT));

  const commandRun = runCommand(start, '/afk');

  assert.deepEqual([commandRun.status, commandRun.stdout, commandRun.stderr], [
    2,
    '',
    'yapus autonomia afk command: this session has an active /afk run; type /afk off to end it '
      + 'before a new one\n',
  ]);
});

test('refuses a start in a project another session\'s active run names', (t) => {
  const start = makeStart(t);

  writeRunState(
    start.dataDir,
    's2',
    getRunState(start.projectRoot, 's2', new Date().toISOString()),
  );

  const commandRun = runCommand(start, '/afk');

  assert.equal(commandRun.status, 2);
  assert.match(commandRun.stderr, /: the \/afk run of session s2 is active in this repository; /u);
  assert.equal(existsSync(join(start.projectRoot, '.yapus', 'afk')), false);
});

test('fails naming the prompt file when the prompt hook wrote none', (t) => {
  const start = makeStart(t);
  const commandRun = runCommandOnly(start);

  assert.equal(commandRun.status, 2);
  assert.match(
    commandRun.stderr,
    /^yapus autonomia afk command: the prompt hook wrote no .+ within 2 seconds; check that /u,
  );
});

test('removes and never undoes on a prompt file over a minute old', (t) => {
  const start = makeStart(t);

  runCommand(start, '/afk');
  workAsTheRun(start);
  runCommand(start, '/afk off');

  const head = readHead(start);
  const path = writePromptFile(start.pluginDataDir, SESSION_ID, {
    time: new Date(Date.now() - 2 * MINUTE_MS).toISOString(),
    prompt: '/afk undo',
    projectRoot: start.projectRoot,
    recordDirectory: start.recordDirectory,
  });
  const commandRun = runCommandOnly(start);

  assert.equal(commandRun.status, 2);
  assert.match(
    commandRun.stderr,
    /^yapus autonomia afk command: the prompt hook wrote no .+ within 2 seconds; check that /u,
  );
  assert.deepEqual([readHead(start), existsSync(path)], [head, false]);
  assert.equal(existsSync(join(readState(start).runDirectory, 'refs_end.json')), false);
});

test('ends the run as off on /afk off, writes the report and prints its head', (t) => {
  const start = makeStart(t);

  runCommand(start, '/afk finish the parser');

  const commandRun = runCommand(start, '/afk off');
  const state = readState(start);
  const report = readFileSync(join(state.runDirectory, 'return.md'), 'utf8');

  assert.deepEqual(
    [commandRun.status, commandRun.stderr, state.endReason, typeof state.endedAt],
    [0, '', 'off', 'string'],
  );
  assert.match(
    commandRun.stdout,
    new RegExp(`^afk run ${ state.runId }: off, no finish check has run; you ended the run with `
      + '/afk off or /afk undo, and a goal of the handover is not verified\\.\\n', 'u'),
  );
  assert.ok(report.startsWith(`# ${ commandRun.stdout.split('\n')[0] ?? '' }\n`));
  assert.equal(existsSync(getActiveMarkerPath(start.pluginDataDir)), false);
});

test('puts back on /afk off the launch limit of 150 the session had before the run', (t) => {
  const start = makeStart(t);
  const limit = join(start.dataDir, 'sessions', SESSION_ID, 'orchestra', 'launch-limit');

  mkdirSync(dirname(limit), { recursive: true });
  writeFileSync(limit, '150\n');
  runCommand(start, '/afk');

  const during = readFileSync(limit, 'utf8');

  runCommand(start, '/afk off');

  assert.deepEqual([during, readFileSync(limit, 'utf8')], ['200\n', '150\n']);
});

test('removes on /afk off the launch limit a session had no file for before the run', (t) => {
  const start = makeStart(t);
  const limit = join(start.dataDir, 'sessions', SESSION_ID, 'orchestra', 'launch-limit');

  runCommand(start, '/afk');

  const during = readFileSync(limit, 'utf8');

  runCommand(start, '/afk off');

  assert.deepEqual([during, existsSync(limit)], ['200\n', false]);
});

test('keeps the marker on /afk off while another session\'s run is active', (t) => {
  const start = makeStart(t);
  const other = makeStart(t);

  runCommand(start, '/afk');
  writeRunState(
    start.dataDir,
    's2',
    getRunState(other.projectRoot, 's2', new Date().toISOString()),
  );
  runCommand(start, '/afk off');

  assert.equal(existsSync(getActiveMarkerPath(start.pluginDataDir)), true);
});

test('refuses /afk off with no active run and /afk off with text', (t) => {
  const start = makeStart(t);
  const runs = [runCommand(start, '/afk off'), runCommand(start, '/afk off now')];

  assert.deepEqual(
    runs.map((commandRun) => [commandRun.status, commandRun.stdout, commandRun.stderr]),
    [
      [2, '', 'yapus autonomia afk command: this session has no active /afk run to end\n'],
      [2, '', 'yapus autonomia afk command: /afk off takes no text; type /afk off alone\n'],
    ],
  );
});

test('undoes the newest run on a bare /afk undo', (t) => {
  const start = makeStart(t);
  const handover = readHead(start);

  runCommand(start, '/afk');

  const { runDirectory } = readState(start);

  workAsTheRun(start);
  runCommand(start, '/afk off');

  const commandRun = runCommand(start, '/afk undo');
  const name = getRunName(runDirectory);

  assert.deepEqual([commandRun.status, commandRun.stderr], [0, '']);
  assert.ok(commandRun.stdout.startsWith(`afk undo of \`${ name }\`: back at the handover.\n`));
  assert.deepEqual(
    [readHead(start), readFileSync(join(start.projectRoot, 'tracked.txt'), 'utf8')],
    [handover, 'start\n'],
  );
  assert.equal(existsSync(join(runDirectory, 'refs_end.json')), true);
});

test('ends this session\'s active run as off before /afk undo undoes it', (t) => {
  const start = makeStart(t);
  const handover = readHead(start);

  runCommand(start, '/afk');
  workAsTheRun(start);

  const commandRun = runCommand(start, '/afk undo');
  const state = readState(start);

  assert.deepEqual([commandRun.status, commandRun.stderr, state.endReason], [0, '', 'off']);
  assert.match(commandRun.stdout, new RegExp(`^afk run ${ state.runId }: off, `, 'u'));
  assert.match(commandRun.stdout, /\nafk undo of `[^`]+`: back at the handover\.\n/u);
  assert.equal(readHead(start), handover);
});

test('undoes an older run of the session /afk undo names and not the newest', (t) => {
  const start = makeStart(t);

  runCommand(start, '/afk');

  const older = readState(start).runDirectory;

  runCommand(start, '/afk off');

  const newer = startLaterRun(start);
  const commandRun = runCommand(start, `/afk undo ${ getRunName(older) }`);

  assert.deepEqual([commandRun.status, commandRun.stderr], [0, '']);
  assert.deepEqual(
    [existsSync(join(older, 'refs_end.json')), existsSync(join(newer, 'refs_end.json'))],
    [true, false],
  );
});

test('refuses /afk undo of a name no run directory has, naming those that exist', (t) => {
  const start = makeStart(t);

  runCommand(start, '/afk');
  runCommand(start, '/afk off');

  const name = getRunName(readState(start).runDirectory);
  const commandRun = runCommand(start, '/afk undo nope/01T00-00-00Z');

  assert.deepEqual([commandRun.status, commandRun.stdout, commandRun.stderr], [
    2,
    '',
    'yapus autonomia afk command: no run directory is named nope/01T00-00-00Z; the runs of this '
      + `project, newest first: ${ name }\n`,
  ]);
});

test('refuses /afk undo in a project with no run', (t) => {
  const start = makeStart(t);
  const commandRun = runCommand(start, '/afk undo');

  assert.equal(commandRun.status, 2);
  assert.match(
    commandRun.stderr,
    /^yapus autonomia afk command: no run directory under .+; this project has no \/afk run to undo\n$/u,
  );
});

test('starts a run in the linked worktree of its cwd, its plan in the main checkout', (t) => {
  const start = makeStart(t);
  const worktree = join(makeTempDir(t), 'worktree');
  const afkDirectory = join(start.projectRoot, '.yapus', 'afk');
  const planDirectory = join(start.projectRoot, '.yapus', 'plans', '2026-11', 'the-plan');

  runGit(['worktree', 'add', '--quiet', '-b', 'side', worktree], start.projectRoot);
  writePlanLine(start);
  mkdirSync(planDirectory, { recursive: true });
  writeFileSync(join(planDirectory, 'plan.md'), '# plan\n');
  writeFileSync(join(planDirectory, 'agreement.md'), '## Work\n');

  const hookRun = runPromptHook(start, '/afk', { projectRoot: start.projectRoot, cwd: worktree });
  const { status, stdout, stderr } = runCommandOnly(start);
  const state = readState(start);

  assert.deepEqual([hookRun.status, hookRun.stdout, status, stderr], [0, '', 0, '']);
  assert.deepEqual(
    [state.projectRoot, state.workRoot, state.runDirectory.startsWith(`${ afkDirectory }/`)],
    [start.projectRoot, worktree, true],
  );
  assert.ok(stdout.includes(`\n- Run directory: \`${ state.runDirectory }\`\n`));
  assert.ok(stdout.includes(`\n- Plan: \`${
    join(planDirectory, 'plan.md') }\`, the plan this session wrote last.\n`));
  assert.ok(stdout.includes(`\n- Agreement: \`${
    join(planDirectory, 'agreement.md') }\`, the agreement written with the person before the `
    + 'plan.\n'));
  assert.match(stdout, /^- Branch: `side`; commit on it\./mu);
});

test('starts a run whose work root is the subdirectory the session was opened in', (t) => {
  const start = makeStart(t);
  const app = join(start.projectRoot, 'app');

  mkdirSync(app);
  runPromptHook(start, '/afk', { projectRoot: app, cwd: app });
  runCommandOnly(start);

  assert.deepEqual([readState(start).projectRoot, readState(start).workRoot], [app, app]);
});

test('reads the prompt the hook wrote under another configuration directory', (t) => {
  const start = makeStart(t);
  const hookConfig = join(makeTempDir(t), '.claude');

  runPromptHook(
    { ...start, env: { ...start.env, CLAUDE_CONFIG_DIR: hookConfig } },
    '/afk finish the parser',
    { projectRoot: start.projectRoot, cwd: start.projectRoot },
  );

  const commandRun = runCommandOnly(start);

  assert.deepEqual([commandRun.status, commandRun.stderr], [0, '']);
  assert.equal(readState(start).text, 'finish the parser');
});

test('fails with the usage for an unsafe session id', (t) => {
  const start = makeStart(t);
  const commandRun = runCommandArgs(start, [start.pluginDataDir, '../x']);

  assert.deepEqual([commandRun.status, commandRun.stdout], [2, '']);
  assert.match(commandRun.stderr, /^yapus autonomia afk command: usage: /u);
});

test('fails naming a data dir that names no plugin and starts nothing', (t) => {
  const start = makeStart(t);
  const dataDir = makeTempDir(t);

  runPromptHook(start, '/afk', { projectRoot: start.projectRoot, cwd: start.projectRoot });

  const commandRun = runCommandArgs(start, [dataDir, SESSION_ID]);

  assert.deepEqual([commandRun.status, commandRun.stdout], [2, '']);
  assert.match(
    commandRun.stderr,
    /^yapus autonomia afk command: the plugin data directory [^\n]* is not named /u,
  );
  assert.deepEqual(
    [readRunState(start.dataDir, SESSION_ID).kind, existsSync(getActiveMarkerPath(dataDir))],
    ['absent', false],
  );
});

// A committed repository with an untracked file, an empty data dir, and a
// PATH whose claude prints a subscription's auth status, so the machine's
// own claude is never asked.
function makeStart(t: TestContext): Start {
  const projectRoot = makeTempFiles(t, [{ path: 'tracked.txt', text: 'start\n' }]);
  const bin = makeTempDir(t);
  const claude = join(bin, 'claude');

  runGit(['add', '--all'], projectRoot);
  runGit(['commit', '--quiet', '--message', 'start'], projectRoot);
  writeFileSync(join(projectRoot, 'untracked.txt'), 'new\n');
  writeFileSync(claude, `#!/bin/sh\nprintf '%s\\n' '${ AUTH_STATUS }'\n`);
  chmodSync(claude, EXECUTABLE);

  const { configDirectory, pluginDataDir, stateDirectory, env } = makeStateDirs(t, PLUGIN);

  return {
    pluginDataDir,
    dataDir: stateDirectory,
    projectRoot,
    recordDirectory: join(configDirectory, '.yapus', 'decisions'),
    env: { ...env, PATH: `${ bin }:${ process.env.PATH ?? '' }` },
  };
}

function runCommand(start: Start, prompt: string): SpawnSyncReturns<string> {
  writePromptFile(start.pluginDataDir, SESSION_ID, {
    time: new Date().toISOString(),
    prompt,
    projectRoot: start.projectRoot,
    recordDirectory: start.recordDirectory,
  });

  return runCommandOnly(start);
}

// The prompt hook run on a typed prompt whose payload names cwd, in a session
// opened in projectRoot.
function runPromptHook(
  start: Start,
  prompt: string,
  roots: { readonly projectRoot: string; readonly cwd: string },
): SpawnSyncReturns<string> {
  return spawnWithInput('bash', [RUN_SH, 'claude/autonomia/afk/prompt'], {
    encoding: 'utf8',
    input: JSON.stringify({ session_id: SESSION_ID, prompt, cwd: roots.cwd }),
    env: { ...start.env, CLAUDE_PROJECT_DIR: roots.projectRoot },
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
}

function runCommandOnly(start: Start): SpawnSyncReturns<string> {
  return runCommandArgs(start, [start.pluginDataDir, SESSION_ID]);
}

function runCommandArgs(start: Start, args: readonly string[]): SpawnSyncReturns<string> {
  return spawnSync('bash', [RUN_SH, 'claude/autonomia/afk/command', ...args], {
    encoding: 'utf8',
    env: start.env,
    timeout: SUBPROCESS_TIMEOUT_MS,
  });
}

// A prompt log line of this session naming `2026-11/the-plan` as its plan.
function writePlanLine(start: Start): void {
  const log = join(start.projectRoot, '.yapus', 'sessions', 'claude', '2026-11');

  mkdirSync(log, { recursive: true });
  writeFileSync(
    join(log, `30T11-23-04Z_${ SESSION_ID }.jsonl`),
    '{"time":"2026-11-30T11:30:00.000Z","plan":"2026-11/the-plan","file":"plan.md"}\n',
  );
}

function readState(start: Start): RunState {
  const read = readRunState(start.dataDir, SESSION_ID);

  assert.ok(read.kind === 'run');

  return read.state;
}

function getRunHours(state: RunState): number {
  return (Date.parse(state.deadline) - Date.parse(state.startedAt)) / HOUR_MS;
}

function readHead(start: Start): string {
  return runGit(['rev-parse', 'HEAD'], start.projectRoot).trim();
}

// A commit that changes the tracked file, as a run's work would.
function workAsTheRun(start: Start): void {
  writeFileSync(join(start.projectRoot, 'tracked.txt'), 'run\n');
  runGit(['commit', '--quiet', '--all', '--message', 'run'], start.projectRoot);
}

// A second run of the session started a minute from now and ended, whose run
// directory is the project's newest and whose state replaces the session's
// first; returns that directory.
function startLaterRun(start: Start): string {
  const started = startRun({
    pluginDataDir: start.pluginDataDir,
    dataDir: start.dataDir,
    sessionId: SESSION_ID,
    projectRoot: start.projectRoot,
    workRoot: start.projectRoot,
    recordDirectory: start.recordDirectory,
    startedAt: new Date(Date.now() + MINUTE_MS).toISOString(),
    hours: 1,
    nestedSessions: true,
    apiSteps: 0,
    text: undefined,
    billing: SUBSCRIPTION,
    plan: { plan: undefined, planSource: 'none' },
  });

  assert.ok(started.kind === 'started');
  writeRunState(start.dataDir, SESSION_ID, {
    ...started.state,
    endedAt: new Date().toISOString(),
    endReason: 'off',
  });

  return started.state.runDirectory;
}
