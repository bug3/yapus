import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  appendFileSync, cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test, type TestContext } from 'node:test';
import { spawnWithInput } from '../../../hooks/shared/spawn/spawn-with-input.ts';
import { afkPlaces } from '../../../hooks/codex/autonomia/afk/afk-places.ts';
import { answerHook } from '../../../hooks/codex/autonomia/afk/answer-hook.ts';
import { answerPrompt } from '../../../hooks/codex/autonomia/afk/prompt/answer-prompt.ts';
import { toCodexWords } from '../../../hooks/codex/autonomia/afk/to-codex-words.ts';
import { buildMarket } from '../../../hooks/codex/package/build-market.ts';
import { SOURCE } from '../../../hooks/codex/package/resolve-plugins.ts';
import { type Hook, readHook } from '../../../hooks/codex/session/read-hook.ts';
import type { Fields } from '../../../hooks/shared/files/read-record.ts';
import { writeRecord } from '../../../hooks/shared/files/write-record.ts';
import { codexRuntime } from '../../../hooks/shared/store/layout/machine-store.ts';
import { writeRunState } from '../../../hooks/claude/autonomia/afk/state/write-run-state.ts';
import { getRunState } from '../../hooks/claude/shared/afk/helpers/make-afk-run.ts';
import { makeTempDir } from '../../helpers/make-temp-dir.ts';
import { makeTempFiles } from '../../helpers/make-temp-repo.ts';
import { runGit } from '../../helpers/run-git.ts';
import { installYapus } from '../fixtures/install-yapus.ts';
import { type Lab, live, makeLab } from '../fixtures/make-lab.ts';
import { runScenario } from '../fixtures/run-scenario.ts';

const SESSION = 'codex-session';
const HOOK = 'hooks/codex/autonomia/main.ts';
const FALLBACK = 'the afk stop hook could not run';

// One build of the packages, which the tests only read.
const TEMP = mkdtempSync(join(tmpdir(), 'afk-cli-'));
const PACKAGE = join(TEMP, 'market/plugins/autonomia');

after(() => {
  rmSync(TEMP, { recursive: true, force: true });
});
buildMarket(join(TEMP, 'market'));

interface Place {
  readonly env: NodeJS.ProcessEnv;
  readonly projectRoot: string;
}

// A Codex home and a repository with a tracked file; with pluginRoot, the
// environment names it as the hook's plugin root.
function makePlace(t: TestContext, pluginRoot?: string): Place {
  const home = makeTempDir(t);
  const projectRoot = makeTempFiles(t, [{ path: 'tracked.txt', text: 'start\n' }]);
  const env = {
    HOME: home, PATH: process.env.PATH,
    ...pluginRoot === undefined ? {} : { PLUGIN_ROOT: pluginRoot },
  };

  return { env, projectRoot };
}

// A plugin root holding the manifest of autonomia with no dependency, for the
// hook run from the repository.
function makePluginRoot(t: TestContext): string {
  const root = makeTempDir(t);

  writeFileSync(join(root, 'yapus.json'), JSON.stringify({
    name: 'autonomia', version: '2.1.0', dependencies: [], format: 1,
  }));

  return root;
}

// Runs the autonomia hook at the path with the stdin, as Codex runs it.
function runHook(path: string, place: Place, stdin: string) {
  return spawnWithInput(process.execPath, [path], {
    cwd: place.projectRoot, env: place.env, input: stdin, encoding: 'utf8', timeout: 60000,
  });
}

// The input of a Codex hook of SESSION for the event, with the fields given.
function fieldsOf(place: Place, event: string, fields: Fields = {}): Fields {
  return {
    session_id: SESSION, turn_id: 'turn-1', hook_event_name: event, cwd: place.projectRoot,
    ...fields,
  };
}

function inputOf(place: Place, event: string, fields: Fields = {}): string {
  return JSON.stringify(fieldsOf(place, event, fields));
}

// The hook of SESSION's event at the place, as readHook gives it.
function hookOf(place: Place, event: string, fields: Fields = {}): Hook {
  return {
    env: place.env, input: fieldsOf(place, event, fields), plugin: 'autonomia', version: '2.1.0',
    dependencies: [], root: place.projectRoot, home: String(place.env.HOME), session: SESSION,
    event, initial: place.projectRoot, runtime: codexRuntime(place.env, SESSION),
  };
}

// An active run of SESSION whose afk-active marker names no directory the
// programs can use.
function breakMarker(place: Place): void {
  const { stateDir, marker } = afkPlaces(place.env);

  writeRunState(stateDir, SESSION, {
    ...getRunState(place.projectRoot, SESSION, new Date().toISOString()), pluginDataDir: stateDir,
  });
  writeFileSync(marker, 'relative\n');
}

test('reads the command word /afk as $autonomia:afk and leaves a path as it is', () => {
  assert.equal(
    toCodexWords('type /afk off; an /afk run (`/afk undo`). /afk'),
    'type $autonomia:afk off; an $autonomia:afk run (`$autonomia:afk undo`). $autonomia:afk',
  );
  assert.equal(
    toCodexWords('.yapus/afk/claude refs/yapus/afk/run ~/afk /afk/run /afk-active /afks'),
    '.yapus/afk/claude refs/yapus/afk/run ~/afk /afk/run /afk-active /afks',
  );
});

test('fails on a stdin that is not JSON, so the guard blocks a call it cannot read', (t) => {
  const run = runHook(join(SOURCE, HOOK), makePlace(t, makePluginRoot(t)), 'not json');

  assert.deepEqual([run.status, run.stdout], [2, '']);
  assert.match(run.stderr, /^Yapus hook failed\. Check the installation\./u);
});

test('ends a Stop whose hook cannot be read in exit 0, where a tool call fails', (t) => {
  const place = makePlace(t);
  const stop = runHook(join(SOURCE, HOOK), place, inputOf(place, 'Stop'));
  const call = runHook(join(SOURCE, HOOK), place, inputOf(place, 'PreToolUse', {
    tool_name: 'Bash', tool_input: { command: 'true' },
  }));

  assert.deepEqual([stop.status, stop.stdout, stop.stderr], [0, '', '']);
  assert.equal(call.status, 2);
  assert.match(call.stderr, /^Yapus hook failed\. Check the installation\. Missing plugin root/u);
});

test('blocks three Stops in a row when run.sh is missing, then passes the fourth', (t) => {
  const pluginRoot = join(makeTempDir(t), 'autonomia');
  const place = makePlace(t, pluginRoot);
  const { stateDir } = afkPlaces(place.env);

  cpSync(PACKAGE, pluginRoot, { recursive: true });
  rmSync(join(pluginRoot, 'hooks/run.sh'));
  writeRunState(stateDir, SESSION, {
    ...getRunState(place.projectRoot, SESSION, new Date().toISOString()), pluginDataDir: stateDir,
  });

  const runs = [1, 2, 3, 4].map(() => runHook(join(pluginRoot, HOOK), place,
    inputOf(place, 'Stop', { stop_hook_active: false })));

  assert.deepEqual(runs.map((run) => run.status), [0, 0, 0, 0]);
  assert.deepEqual(runs.slice(0, 3).map((run) => {
    const answer: unknown = JSON.parse(run.stdout);

    return typeof answer === 'object' && answer !== null && 'reason' in answer
      && String(answer.reason).startsWith(FALLBACK);
  }), [true, true, true]);
  assert.equal(runs[3]?.stdout, '');
});

test('answers a typed off with no run in Claude Code\'s words for $autonomia:afk', (t) => {
  const place = makePlace(t, makePluginRoot(t));
  const run = runHook(join(SOURCE, HOOK), place, inputOf(place, 'UserPromptSubmit', {
    prompt: '$autonomia:afk off', permission_mode: 'default',
  }));
  const answer: unknown = JSON.parse(run.stdout);

  assert.equal(run.status, 0, run.stderr);
  assert.ok(typeof answer === 'object' && answer !== null && 'systemMessage' in answer);
  assert.equal(answer.systemMessage,
    'yapus autonomia afk command: this session has no active $autonomia:afk run to end');
});

test('reads /afk as $autonomia:afk in the recall a compaction gives back, not in its paths',
  async (t) => {
    const place = makePlace(t);
    const { stateDir } = afkPlaces(place.env);
    const startedAt = new Date().toISOString();

    writeRunState(stateDir, SESSION, {
      ...getRunState(place.projectRoot, SESSION, startedAt), pluginDataDir: stateDir,
    });

    const answer = await answerHook(hookOf(place, 'SessionStart', { source: 'compact' }));
    const output = answer?.hookSpecificOutput;
    const context = typeof output === 'object' && output !== null && 'additionalContext' in output
      ? String(output.additionalContext) : '';

    assert.match(context, /^An \$autonomia:afk run is active in this session\. /u);
    assert.ok(context.includes('.yapus/afk/claude/'), context);
  });

test('reads /afk as $autonomia:afk in an option the handover cannot take', async (t) => {
  const answer = await answerHook(hookOf(makePlace(t), 'UserPromptSubmit', {
    prompt: '$autonomia:afk --x do it',
  }));

  assert.match(String(answer?.systemMessage),
    /^\$autonomia:afk does not start: --x is not an option of \$autonomia:afk; /u);
});

test('reads /afk as $autonomia:afk in the door\'s refusal', async (t) => {
  const place = makePlace(t);

  breakMarker(place);

  const answer = await answerHook(hookOf(place, 'PreToolUse', {
    tool_name: 'Bash', tool_input: { command: 'true' }, tool_use_id: 'call-1',
  }));

  const output = answer?.hookSpecificOutput;
  const reason = typeof output === 'object' && output !== null
    && 'permissionDecisionReason' in output ? String(output.permissionDecisionReason) : '';

  assert.match(reason, /^an \$autonomia:afk run is active on this machine \(/u);
  assert.match(reason, /\/yapus\/afk-active\), and the afk door cannot find /u);
});

test('reads /afk as $autonomia:afk in the line of a program that fails', (t) => {
  const place = makePlace(t, makePluginRoot(t));

  breakMarker(place);

  const run = runHook(join(SOURCE, HOOK), place, inputOf(place, 'SessionStart', {
    source: 'compact',
  }));

  assert.equal(run.status, 2);
  assert.match(run.stderr, /\/yapus\/afk-active names no absolute state directory; /u);
  assert.match(run.stderr, /when no \$autonomia:afk run is active on this machine\n$/u);
});

test('shows the session\'s run for status and refuses every other afk word', (t) => {
  const place = makePlace(t);
  const env = { ...place.env, CODEX_THREAD_ID: SESSION };
  const run = (...words: readonly string[]) => spawnSync(process.execPath,
    [join(SOURCE, 'hooks/codex/autonomia/commands/main.ts'), ...words],
    { cwd: place.projectRoot, env, encoding: 'utf8', timeout: 10000 });

  writeRecord(join(codexRuntime(env, SESSION), 'autonomia/active.json'), {
    format: 1, initial: realpathSync(place.projectRoot), epoch: 'epoch', turn: 'turn-1',
  });

  const status = run('afk', 'status');
  const off = run('afk', 'off');

  assert.deepEqual([status.status, status.stdout], [0, '{"phase":"none"}\n'], status.stderr);
  assert.equal(off.status, 2);
  assert.equal(off.stderr, 'Yapus AFK. Append status; the autonomia hook acts on a typed '
    + '$autonomia:afk, $autonomia:afk off and $autonomia:afk undo\n');
});

// No run state, no afk-active, no restore point, no repository marker and
// no change in the lab's repository.
function assertNothingStarted(lab: Lab): void {
  const { stateDir, marker } = afkPlaces(lab.env);
  const sessions = join(stateDir, 'sessions');
  const states = existsSync(sessions) ? readdirSync(sessions, { recursive: true })
    .map(String).filter((path) => path.endsWith('afk.json')) : [];

  assert.deepEqual(states, []);
  assert.equal(existsSync(marker), false);
  assert.equal(runGit(['for-each-ref', 'refs/yapus'], lab.cwd), '');
  assert.equal(existsSync(join(lab.cwd, '.git/yapus-codex-afk')), false);
  assert.equal(runGit(['status', '--porcelain'], lab.cwd), '');
}

test('answers a typed command through codex exec and starts nothing', live, async (t) => {
  const lab = makeLab(t);
  const config = join(lab.codex, 'config.toml');

  installYapus(lab, 'autonomia');

  // Each run of the fixture writes the configuration anew.
  const plugins = readFileSync(config, 'utf8');
  const install = () => {
    appendFileSync(config, `\n${ plugins }`);
  };

  await t.test('refuses a start on an account that is no ChatGPT sign-in', async () => {
    const probe = await runScenario(lab, ['finish'], {
      prompt: '$autonomia:afk --hours 1 do the work', install,
    });

    assert.match(probe.messages[0] ?? '', /\$autonomia:afk does not start: the account is custom-provider, not a ChatGPT sign-in/u,
      probe.log.slice(-750));
    assertNothingStarted(lab);
  });

  await t.test('refuses a start under the sandbox danger-full-access', async () => {
    const probe = await runScenario(lab, ['finish'], {
      prompt: '$autonomia:afk --hours 1 --api-steps 1 do the work',
      sandbox: 'danger-full-access', install,
    });

    assert.match(probe.messages[0] ?? '', /\$autonomia:afk does not start: the sandbox is danger-full-access, so nothing bounds the run's writes/u,
      probe.log.slice(-750));
    assertNothingStarted(lab);
  });

  await t.test('answers an off with no run in the words of Codex', async () => {
    const probe = await runScenario(lab, ['finish'], { prompt: '$autonomia:afk off', install });

    assert.match(probe.messages[0] ?? '', /this session has no active \$autonomia:afk run to end/u,
      probe.log.slice(-750));
    assertNothingStarted(lab);
  });
});

test('blocks status when Contextus has not started', (t) => {
  const place = makePlace(t, PACKAGE);

  const answer = runHook(join(PACKAGE, HOOK), place, inputOf(place, 'UserPromptSubmit', {
    prompt: '$autonomia:afk status',
  }));

  assert.match(answer.stdout, /needs contextus\. Install/u);
});

test('refuses a start when only Contextus has started among the dependencies', async (t) => {
  const { place, input } = placeUnderReview(t, { active: ['contextus'] });

  assert.match(await answerStart(place, input), /needs orchestra, memento.*review the hooks/u);
});

test('refuses a start when the hook list omits an active transitive dependency', async (t) => {
  const { place, input } = placeUnderReview(t, {
    listed: ['memento', 'contextus', 'autonomia'],
  });

  assert.match(await answerStart(place, input), /review.*orchestra.*sessionStart/u);
});

const OWNERS = ['orchestra', 'memento', 'contextus', 'autonomia'] as const;

interface Review {
  readonly active?: readonly string[];
  readonly listed?: readonly string[];
  readonly ordo?: string;
  readonly permission?: string;
}

// A place whose codex lists the hooks as the review says, and the input of a
// start typed in it.
function placeUnderReview(t: TestContext, review: Review = {}): {
  readonly place: Place;
  readonly input: Fields;
} {
  const { active = OWNERS, listed = OWNERS, ordo = 'trusted', permission = 'trusted' } = review;
  const place = makePlace(t, PACKAGE);
  const bin = makeTempDir(t);
  const transcript = join(bin, 'rollout.jsonl');

  active.forEach((name) => {
    writeRecord(join(codexRuntime(place.env, SESSION), name, 'active.json'), {
      format: 1, initial: realpathSync(place.projectRoot), epoch: 'epoch',
    });
  });
  writeRecord(transcript, {
    type: 'turn_context', payload: {
      sandbox_policy: { type: 'workspace-write' }, approval_policy: 'on-request',
    },
  });
  const hooks = listed.map((name) => ({
    pluginId: `${ name }@yapus`, enabled: true, trustStatus: 'trusted', eventName: 'sessionStart',
  }));
  const guard = { pluginId: 'autonomia@yapus', enabled: true, trustStatus: 'trusted' };
  const reply = { data: [{ hooks: [...hooks,
    { ...guard, pluginId: 'ordo@yapus', eventName: 'preToolUse', trustStatus: ordo },
    { ...guard, eventName: 'preToolUse' },
    { ...guard, eventName: 'userPromptSubmit' }, { ...guard, eventName: 'stop' },
    { ...guard, eventName: 'permissionRequest', trustStatus: permission }] }] };

  writeFileSync(join(bin, 'claude'), '#!/usr/bin/env node\nprocess.exit(2);\n', { mode: 0o700 });
  writeFileSync(join(bin, 'codex'), [
    '#!/usr/bin/env node',
    'const lines = process.getBuiltinModule("readline").createInterface({ input: process.stdin });',
    'lines.on("line", line => {',
    '  const { id, method } = JSON.parse(line);',
    `  const reply = method === "hooks/list" ? ${ JSON.stringify(reply) } : {};`,
    '  if (id) console.log(JSON.stringify({ id, result: reply }));',
    '});',
  ].join('\n'), { mode: 0o700 });
  const env = { ...place.env, PATH: `${ bin }:${ String(place.env.PATH) }` };
  const input = fieldsOf(place, 'UserPromptSubmit', {
    prompt: '$autonomia:afk --api-steps 1 work', transcript_path: transcript,
  });

  return { place: { ...place, env }, input };
}

// The message a start gets in this process, on a ChatGPT sign-in, with the
// dependencies the package at the place's plugin root names.
async function answerStart(place: Place, input: Fields): Promise<string> {
  const answer = await answerPrompt(readHook(input, place.env), () => Promise.resolve('chatgpt'));

  return String(answer?.systemMessage);
}

test('refuses a start when an installed Ordo hook awaits review', async (t) => {
  const { place, input } = placeUnderReview(t, { ordo: 'modified' });

  assert.match(await answerStart(place, input), /review.*ordo.*preToolUse/u);
  assert.equal(existsSync(afkPlaces(place.env).marker), false);
});

test('starts with reviewed dependencies and guards', (t) => {
  const { place, input } = placeUnderReview(t);

  runGit(['add', '--all'], place.projectRoot);
  runGit(['commit', '--quiet', '--message', 'start'], place.projectRoot);

  const answer = runHook(join(PACKAGE, HOOK), place, JSON.stringify(input));

  assert.match(answer.stdout, /started the run/u, answer.stderr);
});

test('refuses a start with active dependencies and a guard awaiting review', async (t) => {
  const { place, input } = placeUnderReview(t, { permission: 'modified' });

  assert.match(await answerStart(place, input), /review.*permissionRequest/u);
  assert.equal(existsSync(afkPlaces(place.env).marker), false);
});
