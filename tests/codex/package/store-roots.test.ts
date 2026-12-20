import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { test } from 'node:test';
import {
  BEGIN, describeRoots, END, FLAG, grantRoots, storeRoots,
} from '../../../hooks/codex/package/store-roots.ts';
import {
  codexKeys, codexStateRoot, machineStore, marketDirectory, ordoDirectory, personRulesDirectory,
  runtimeRoot, userData,
} from '../../../hooks/shared/store/layout/machine-store.ts';
import { type Lab, makeLab } from '../fixtures/make-lab.ts';

const MAIN = join(import.meta.dirname, '../../../hooks/codex/package/main.ts');
const ORIGINAL = 'model = "isolated"\n\n[analytics]\nenabled = false\n';
const TIME = new Date('2026-12-20T08:15:02.123Z');

function config(lab: Lab): string {
  return join(lab.codex, 'config.toml');
}

function backups(lab: Lab): string[] {
  return readdirSync(lab.codex).filter((name) => /^config_.*\.toml$/.test(name));
}

function isWithin(parent: string, path: string): boolean {
  const inside = relative(parent, path);

  return inside === '' || (!inside.startsWith('..') && !isAbsolute(inside));
}

test('grants the decision record once', (t) => {
  const lab = makeLab(t);
  const home = lab.env.HOME ?? '';

  writeFileSync(config(lab), ORIGINAL);
  const first = grantRoots(lab.env, TIME);
  const granted = readFileSync(config(lab), 'utf8');
  const roots = storeRoots(lab.env);

  assert.deepEqual(roots, [join(userData(home), 'decisions')]);
  assert.ok(roots.every((path) => existsSync(path)));
  assert.equal(granted, `${ ORIGINAL }${ BEGIN }\n[sandbox_workspace_write]\n`
    + `writable_roots = [${ roots.map((path) => JSON.stringify(path)).join(', ') }]\n${ END }\n`);
  assert.deepEqual(backups(lab), ['config_2026-12-20T08-15-02Z.toml']);
  assert.equal(readFileSync(join(lab.codex, 'config_2026-12-20T08-15-02Z.toml'), 'utf8'),
    ORIGINAL);
  assert.match(first,
    /^Decision record granted to the sandbox in \S+config\.toml: .* Previous config kept at /);

  assert.equal(grantRoots(lab.env, new Date('2026-12-20T09:00:00Z')),
    `Decision record already granted to the sandbox in ${ config(lab) }.`);
  assert.equal(readFileSync(config(lab), 'utf8'), granted);
  assert.equal(backups(lab).length, 1);
  assert.equal(describeRoots(lab.env),
    `Decision record granted to the sandbox in ${ config(lab) }.`);
});

test('grants no folder of runtime, projects, settings or rules and no parent of one', (t) => {
  const lab = makeLab(t);
  const home = lab.env.HOME ?? '';
  const kept = [dirname(runtimeRoot(home, codexKeys(lab.env))), join(userData(home), 'projects'),
    codexStateRoot(lab.env), personRulesDirectory(home), marketDirectory(home),
    ordoDirectory(home)];

  for (const root of storeRoots(lab.env)) {
    assert.ok(isWithin(machineStore(home), root), root);
    assert.ok(kept.every((path) => !isWithin(root, path) && !isWithin(path, root)), root);
  }
});

test('without the flag doctor names the roots and the flag and writes nothing', (t) => {
  const lab = makeLab(t);

  writeFileSync(config(lab), ORIGINAL);
  const line = describeRoots(lab.env);

  assert.equal(line, `Decision record not granted to the sandbox in ${ config(lab) }: `
    + `${ storeRoots(lab.env).join(', ') }. Run install or doctor with ${ FLAG } to grant it.`);
  assert.equal(readFileSync(config(lab), 'utf8'), ORIGINAL);
  assert.equal(existsSync(machineStore(lab.env.HOME ?? '')), false);
  assert.deepEqual(backups(lab), []);
});

test('refuses a writable roots table outside its lines and prints the roots', (t) => {
  const lab = makeLab(t);
  const own = `${ ORIGINAL }[sandbox_workspace_write]\nexclude_slash_tmp = true\n`;

  for (const text of [own, `sandbox_workspace_write.network_access = false\n${ ORIGINAL }`]) {
    writeFileSync(config(lab), text);
    assert.throws(() => grantRoots(lab.env, TIME), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /holds \[sandbox_workspace_write\] outside the yapus store roots lines, so nothing was written\. Add this to its writable_roots by hand: /);

      for (const root of storeRoots(lab.env)) {
        assert.ok(error.message.includes(JSON.stringify(root)), error.message);
      }

      return true;
    });
    assert.equal(readFileSync(config(lab), 'utf8'), text);
    assert.deepEqual(backups(lab), []);
    assert.match(describeRoots(lab.env), /Its own \[sandbox_workspace_write\] stays yours/);
  }
});

test('deleting the marked lines restores the config', (t) => {
  const lab = makeLab(t);

  writeFileSync(config(lab), ORIGINAL);
  grantRoots(lab.env, TIME);
  const lines = readFileSync(config(lab), 'utf8').split('\n');
  const removed = [...lines.slice(0, lines.indexOf(BEGIN)),
    ...lines.slice(lines.indexOf(END) + 1)];

  assert.equal(removed.join('\n'), ORIGINAL);
});

test('rewrites its own lines in place and keeps what follows them', (t) => {
  const lab = makeLab(t);
  const after = '[features]\nremote_plugin = false\n';

  writeFileSync(config(lab), `${ ORIGINAL }${ BEGIN }\n[sandbox_workspace_write]\n`
    + `writable_roots = ["/old"]\n${ END }\n${ after }`);
  grantRoots(lab.env, TIME);
  const text = readFileSync(config(lab), 'utf8');

  assert.ok(text.startsWith(`${ ORIGINAL }${ BEGIN }\n`), text);
  assert.ok(text.endsWith(`${ END }\n${ after }`), text);
  assert.doesNotMatch(text, /"\/old"/);
});

test('rewrites an earlier grant of more folders to the decision record and says so', (t) => {
  const lab = makeLab(t);
  const home = lab.env.HOME ?? '';
  const runtime = JSON.stringify(dirname(runtimeRoot(home, codexKeys(lab.env))));
  const projects = JSON.stringify(join(userData(home), 'projects'));
  const earlier = [runtime, JSON.stringify(join(userData(home), 'decisions')), projects];

  writeFileSync(config(lab), `${ ORIGINAL }${ BEGIN }\n[sandbox_workspace_write]\n`
    + `writable_roots = [${ earlier.join(', ') }]\n${ END }\n`);
  assert.equal(describeRoots(lab.env), `The yapus lines in ${ config(lab) } differ from `
    + `the decision record ${ storeRoots(lab.env).join(', ') }. `
    + `Run install or doctor with ${ FLAG } to rewrite them.`);

  const line = grantRoots(lab.env, TIME);
  const text = readFileSync(config(lab), 'utf8');

  assert.match(line, /^Decision record granted to the sandbox in \S+, replacing the earlier yapus lines: /);
  assert.ok(!text.includes(runtime) && !text.includes(projects), text);
  assert.equal(describeRoots(lab.env),
    `Decision record granted to the sandbox in ${ config(lab) }.`);
});

test('writes a new config without a copy when none exists', (t) => {
  const lab = makeLab(t);

  assert.match(grantRoots(lab.env, TIME), /New Codex sessions may write it from the sandbox\.$/);
  assert.ok(readFileSync(config(lab), 'utf8').startsWith(`${ BEGIN }\n`));
  assert.deepEqual(backups(lab), []);
});

test('refuses markers out of order and changes nothing', (t) => {
  const lab = makeLab(t);
  const text = `${ END }\n${ ORIGINAL }${ BEGIN }\n`;

  writeFileSync(config(lab), text);
  assert.throws(() => grantRoots(lab.env, TIME), /markers out of order/);
  assert.match(describeRoots(lab.env), /markers out of order/);
  assert.equal(readFileSync(config(lab), 'utf8'), text);
});

test('takes the flag with install or doctor only', (t) => {
  const lab = makeLab(t);

  for (const action of ['build', 'upgrade', 'remove']) {
    const run = spawnSync(process.execPath, [MAIN, action, join(lab.root, 'market'), FLAG], {
      env: lab.env, encoding: 'utf8', timeout: 30000,
    });

    assert.equal(run.status, 2);
    assert.equal(run.stderr, `Yapus packages. Use ${ FLAG } with install or doctor\n`);
  }

  assert.equal(existsSync(config(lab)), false);
});
