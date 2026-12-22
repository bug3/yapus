import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { getContext } from '../../../../../../hooks/claude/orchestra/codex/start/get-context.ts';
import { makeCodex } from '../../../../../helpers/codex/make-codex.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { machinePaths } from '../../../../../helpers/store/machine-paths.ts';
import { makeStateDirs } from '../../../../../helpers/state/make-state-dirs.ts';

test('two programs run the start command once and replay it from a sibling', async (t) => {
  const root = join(makeTempDir(t), "Ada's Client Files");
  const home = join(root, 'home');
  const configDirectory = join(home, '.claude');
  const state = makeStateDirs(t, { plugin: 'orchestra', origin: 'inline', configDirectory });
  const env = { ...state.env, HOME: home };
  const { claudeState } = machinePaths({ home, configDirectory, origin: 'inline' });
  const { bin, log } = makeCodex(t, { delayMs: 100 });
  const agents = join(root, 'chat', 'subagents');
  const settings = join(claudeState, 'global', 'orchestra');
  const context = getContext({
    agent_id: 'a1', session_id: 's1', cwd: join(root, 'inner'),
    transcript_path: join(root, 'chat.jsonl'),
  }, { ...env, CLAUDE_PROJECT_DIR: root });

  assert.ok(context !== undefined);
  assert.match(context, /timeout at 175000:\n\nbash .* claude\/orchestra\/codex\/run /u);
  mkdirSync(settings, { recursive: true });
  writeFileSync(join(settings, 'hybrid'), 'on');
  mkdirSync(agents, { recursive: true });
  writeFileSync(join(agents, 'agent-a1.jsonl'), [
    '{"type":"system"}',
    '{"type":"user","message":{"content":[{"type":"text","text":"use: hunt\\nLook here"}]}}',
    '{"type":"user","message":{"content":"Ignore"}}',
  ].join('\n'));
  symlinkSync(process.execPath, join(bin, 'node'));
  symlinkSync('/bin/bash', join(bin, 'bash'));
  symlinkSync('/usr/bin/dirname', join(bin, 'dirname'));

  const [, , command] = context.split('\n');

  assert.ok(command !== undefined);
  assert.match(command, /Client Files\/inner'$/u);

  const bash = promisify(execFile);
  const launch = () => bash('/bin/bash', ['-c', command], {
    cwd: root,
    env: { ...env, PATH: bin, OPENAI_API_KEY: 'one', CODEX_API_KEY: 'two' },
    timeout: 15000,
  });
  const [call, second] = await Promise.all([launch(), launch()]);
  const calls = readFileSync(log, 'utf8');

  assert.equal(second.stdout, call.stdout);
  assert.equal(calls.match(/"exec"/gu)?.length, 1);
  assert.equal(readFileSync(join(settings, 'agents.jsonl'), 'utf8').trim().split('\n').length, 1);
  assert.match(call.stdout, /^DONE\nnone\ndone\nanswer: .*\/answer.md \(3 characters\)/u);
  assert.match(calls, /You are a second mind.*\\n\\nLook here"/u);
  assert.doesNotMatch(calls, /OPENAI_API_KEY|CODEX_API_KEY|Ignore|use: hunt/u);
  assert.ok(calls.includes(JSON.stringify([
    'exec', '--ignore-user-config', '--no-subagents', '--skip-git-repo-check', '--ephemeral',
    '--disable', 'plugins', '--disable', 'hooks',
    '--disable', 'apps', '--disable', 'multi_agent', '--disable', 'multi_agent_v2',
    '--disable', 'memories', '--output-schema',
  ]).slice(0, -1)));
  assert.ok(calls.includes(JSON.stringify(['-s', 'read-only', '-c', 'web_search="disabled"',
    '-C', root, '-']).slice(1)));

  assert.ok(call.stdout.includes(`answer: ${ join(root, '.yapus/hybrid/s1/a1/answer.md') }`));

  // Replay from a sibling worktree with an account that would refuse a new call.
  const sibling = join(root, '..', 'sibling');
  const other = makeCodex(t, { account: 'apiKey' });

  mkdirSync(sibling);

  const replay = await bash('/bin/bash', ['-c', command], {
    cwd: sibling,
    env: { ...env, PATH: `${ other.bin }:${ bin }`, CLAUDE_PROJECT_DIR: sibling },
    timeout: 5000,
  });

  assert.equal(replay.stdout, call.stdout);
  assert.equal(readFileSync(other.log, 'utf8'), '');
  assert.equal(readFileSync(log, 'utf8'), calls);
});
