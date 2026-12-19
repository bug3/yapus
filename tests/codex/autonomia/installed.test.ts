import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { beginRun } from '../../../hooks/codex/autonomia/run/begin-run.ts';
import { loadState } from '../../../hooks/codex/autonomia/run/load-state.ts';
import { location } from '../../../hooks/codex/autonomia/undo/location.ts';
import { buildCurrent } from '../../../hooks/codex/package/build-market.ts';
import { managePlugins } from '../../../hooks/codex/package/manage-plugins.ts';
import { plugin, resolvePlugins } from '../../../hooks/codex/package/resolve-plugins.ts';
import { BEFORE, type Lab, live, makeLab } from '../fixtures/make-lab.ts';
import { runScenario } from '../fixtures/run-scenario.ts';

async function issue(lab: Lab, prompt: string, index: number): Promise<string> {
  const codex = join(lab.root, `profile-${ String(index) }`);
  const client = { ...lab, codex, env: { ...lab.env, CODEX_HOME: codex } };
  const directory = join(lab.root, 'market');
  const command = join(codex, 'plugins/cache/yapus/autonomia', plugin('autonomia').version,
    'hooks/codex/autonomia/commands/main.ts');
  const request = prompt === '/afk off' ? 'off' : 'undo selected';
  const action = { name: 'exec_command', args: { cmd: `node "${ command }" afk ${ request }` } };

  mkdirSync(codex);
  const probe = await runScenario(client, [action, action, 'finish'], {
    prompt,
    store: 'writable',
    install() {
      managePlugins(client, { name: 'autonomia', action: 'install', directory });
    },
  });

  return probe.log;
}

function seed(t: TestContext) {
  const lab = makeLab(t);
  const target = { cwd: lab.cwd, env: lab.env, id: 'selected' };
  const where = location(target);
  const file = join(lab.cwd, 'src/words.ts');

  buildCurrent(join(lab.root, 'market'));
  // Seed a restore point under a disposable test controller. The client
  // receives no writer permission and no way to start such a controller.
  beginRun(target, {
    root: lab.cwd, planMode: false, writes: 'bounded', billing: 'included',
    children: 'supervised', network: 'blocked', paths: ['src/words.ts'],
  }, {
    hours: 1, goal: 'Inspect restore', apiSteps: 0, checks: [{ id: 'F1',
      command: [process.execPath, '--version'] }], review: false, fences: [], backups: [],
  });

  return { lab, where, file };
}

test('workspace protections never look like a successful off or undo', live, async (t) => {
  const { lab, where, file } = seed(t);
  const stopped = await issue(lab, '/afk off', 1);
  const marker = join(where.common, 'yapus-codex-afk');

  assert.equal(loadState(where).phase, 'cancelled', stopped.slice(-1000));
  // The client may protect Git metadata; off says the marker remains exactly when it does.
  assert.equal(stopped.includes('AFK stopped but its Git marker remains'), existsSync(marker),
    stopped.slice(-1000));

  writeFileSync(file, 'later edit\n');
  const rejected = await issue(lab, 'describe recovery', 2);

  assert.match(rejected, /fresh, explicit/);
  assert.equal(readFileSync(file, 'utf8'), 'later edit\n');
  const first = await issue(lab, '$autonomia:afk undo selected', 3);

  if (first.includes('Restored ')) {
    assert.equal(readFileSync(file, 'utf8'), BEFORE);
    assert.equal(first.match(/Restored [a-f0-9-]+/g)?.length, 1);
    const second = await issue(lab, '/afk undo selected', 4);

    assert.equal(readFileSync(file, 'utf8'), 'later edit\n', second.slice(-1500));
    assert.equal(second.match(/Restored [a-f0-9-]+/g)?.length, 1);
    t.diagnostic('CLI restored both snapshots');
  } else {
    assert.match(first, /Git metadata permissions|Active AFK run/);
    assert.equal(readFileSync(file, 'utf8'), 'later edit\n');
    t.diagnostic('CLI refused Git metadata access and preserved the later edit');
  }
});

function seededCommand(lab: Lab, prompt: string, args: readonly string[]) {
  const { cwd } = lab;
  const turn = randomUUID();
  const env = { ...lab.env, CODEX_THREAD_ID: turn };
  const market = join(lab.root, 'market/current/plugins');

  for (const pluginName of resolvePlugins('autonomia')) {
    const root = join(market, pluginName);
    const path = join(root, 'hooks/codex', pluginName, 'main.ts');

    for (const event of ['SessionStart', 'UserPromptSubmit']) {
      const input = JSON.stringify({
        cwd, hook_event_name: event, session_id: turn, turn_id: turn, prompt,
      });

      execFileSync(process.execPath, [path], {
        env: { ...env, PLUGIN_ROOT: root }, cwd, input, timeout: 5000,
      });
    }
  }

  const path = join(market, 'autonomia/hooks/codex/autonomia/commands/main.ts');

  return () => spawnSync(process.execPath, [path, 'afk', ...args], {
    cwd, env, encoding: 'utf8', timeout: 10000,
  });
}

test('packaged off and double undo consume fresh prompts on a disposable local host', (t) => {
  const { lab, file, where } = seed(t);
  const stop = seededCommand(lab, '/afk off', ['off']);
  const stopped = stop();

  assert.equal(stopped.status, 0, stopped.stderr);
  assert.equal(loadState(where).phase, 'cancelled');
  assert.equal(stop().status, 2);
  const marker = join(where.common, 'yapus-codex-afk');

  // Reproduce the gap after persisting the stop but before unlinking the marker.
  writeFileSync(marker, JSON.stringify({ id: 'selected', root: where.root }), { flag: 'wx' });
  assert.equal(seededCommand(lab, '/afk off', ['off'])().status, 0);
  assert.equal(existsSync(marker), false);
  writeFileSync(file, 'later edit\n');
  const args = ['undo', 'selected'];
  const prompt = '/afk undo selected';
  const wrong = seededCommand(lab, '/afk undo other', args);

  assert.equal(wrong().status, 2);
  assert.equal(readFileSync(file, 'utf8'), 'later edit\n');
  const undo = seededCommand(lab, prompt, args);
  const first = undo();

  assert.equal(first.status, 0, first.stderr);
  assert.equal(undo().status, 2);
  assert.equal(readFileSync(file, 'utf8'), BEFORE);
  const second = seededCommand(lab, prompt, args)();

  assert.equal(second.status, 0, second.stderr);
  assert.equal(readFileSync(file, 'utf8'), 'later edit\n');
});
