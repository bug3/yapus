import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { getContext } from '../../../../../../hooks/claude/orchestra/codex/start/get-context.ts';
import { makeCodex } from '../../../../../helpers/codex/make-codex.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';
import { makeStateDirs } from '../../../../../helpers/state/make-state-dirs.ts';

test('runs the start command on the first user message in the session agent file', (t) => {
  const { env, stateDirectory } = makeStateDirs(t, { plugin: 'orchestra', origin: 'inline' });
  const { bin, log } = makeCodex(t);
  const root = join(makeTempDir(t), "a person's folder");
  const agents = join(root, 'chat', 'subagents');
  const settings = join(stateDirectory, 'global', 'orchestra');
  const context = getContext({
    agent_id: 'a1', session_id: 's1', cwd: root, transcript_path: join(root, 'chat.jsonl'),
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

  const call = spawnSync('/bin/bash', ['-c', command], {
    env: { ...env, PATH: bin, OPENAI_API_KEY: 'one', CODEX_API_KEY: 'two' },
    encoding: 'utf8',
    timeout: 15000,
  });
  const calls = readFileSync(log, 'utf8');

  assert.equal(call.status, 0, call.stderr);
  assert.match(call.stdout, /^DONE\nnone\ndone\nanswer: .*\/answer.md \(3 characters\)/u);
  assert.match(calls, /You are a second mind.*\\n\\nLook here"/u);
  assert.doesNotMatch(calls, /OPENAI_API_KEY|CODEX_API_KEY|Ignore|use: hunt/u);
  assert.ok(calls.includes(JSON.stringify([
    'exec', '--skip-git-repo-check', '--ephemeral', '--disable', 'plugins', '--disable', 'hooks',
    '--disable', 'apps', '--disable', 'multi_agent', '--disable', 'multi_agent_v2',
    '--disable', 'memories', '--output-schema',
  ]).slice(0, -1)));
  assert.ok(calls.includes(JSON.stringify(['-s', 'read-only', '-c', 'web_search="disabled"',
    '-C', root, '-']).slice(1)));
});
