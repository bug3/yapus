import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { admitLaunch } from '../../../hooks/claude/shared/gates/launch/admit-launch.ts';
import { SOURCE } from '../../../hooks/codex/package/resolve-plugins.ts';
import { continueWork } from '../../../hooks/shared/handoff/continue-work.ts';
import { projectIdentity } from '../../../hooks/shared/history/project-identity.ts';
import { listWork } from '../../../hooks/shared/history/work-record.ts';
import {
  getHarnessDirectory,
  getSessionPath,
} from '../../../hooks/shared/sessions/get-session-path.ts';
import { makeLab } from '../fixtures/make-lab.ts';
import { machinePaths } from '../../helpers/store/machine-paths.ts';

test('the first Claude launch spends the last transferred right before another can start', (t) => {
  const lab = makeLab(t);
  const { cwd } = lab;
  const config = join(lab.root, 'claude');
  const env = {
    ...lab.env, CLAUDE_PLUGIN_DATA: join(config, 'plugins/data/memento-inline'),
    CLAUDE_PROJECT_DIR: cwd,
  };
  const store = {
    base: join(lab.root, 'home/.yapus'), project: projectIdentity(cwd, env).id,
  };
  const current = { client: 'codex', session: 'first', cwd, env, remaining: 1 } as const;
  const time = new Date().toISOString();
  const path = getSessionPath(getHarnessDirectory(cwd, 'codex'), 'first', time);

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify({ ...current, env: undefined, time, prompt: 'cache' }));
  continueWork(current, ['checkpoint', 'ttl', '1', 'changed', 'test']);
  const [work] = listWork(store);

  assert.ok(work !== undefined);
  continueWork(current, ['release', work.id, '1']);
  const command = join(SOURCE, 'hooks/claude/memento/handoff/main.ts');

  execFileSync(process.execPath, [command, 'second', 'claim', 'codex', 'first', 'ttl'],
    { env, cwd, timeout: 5000 });
  const launch = {
    sessionId: 'second', caller: undefined, subagentType: 'orchestra:reader',
    description: '[standard] inspect', toolUseId: 'call', promptId: 'prompt',
    model: undefined, effort: undefined,
  };
  const directory = machinePaths({
    home: String(lab.env.HOME),
    configDirectory: config,
    origin: 'inline',
  }).claudeState;

  assert.equal(admitLaunch(directory, launch), undefined);
  assert.equal(listWork(store)[0]?.remaining, 0);
  assert.match(admitLaunch(directory, { ...launch, toolUseId: 'two' }) ?? '', /inherited/);
});
