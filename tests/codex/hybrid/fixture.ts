import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { dispatch, type Jobs } from '../../../hooks/codex/orchestra/jobs/dispatch.ts';
import type { Invocation } from '../../../hooks/codex/orchestra/register.ts';
import { field, type Fields, readRecord } from '../../../hooks/shared/files/read-record.ts';
import { writeRecord } from '../../../hooks/shared/files/write-record.ts';
import { HYBRID } from '../../../hooks/shared/settings/hybrid/read-hybrid.ts';
import { writeSetting } from '../../../hooks/shared/settings/write-setting.ts';
import { codexStateRoot } from '../../../hooks/shared/store/layout/machine-store.ts';
import { makeLab } from '../fixtures/make-lab.ts';

const ACCOUNT = {
  loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', subscriptionType: 'max',
};
const ANSWER = { type: 'result', subtype: 'success', is_error: false, result: 'evidence' };

export function fixture(t: TestContext): ReturnType<typeof makeFixture> {
  return makeFixture(t);
}

function makeFixture(t: TestContext) {
  const lab = makeLab(t);
  const { root, cwd, codex } = lab;
  const env: NodeJS.ProcessEnv = { ...lab.env, PATH: `${ root }:${ lab.env.PATH ?? '' }`,
    USER: 'login-name',
    ANTHROPIC_API_KEY: 'test', ANTHROPIC_AUTH_TOKEN: 'test', CLAUDE_CODE_OAUTH_TOKEN: 'test',
    ANTHROPIC_BASE_URL: 'https://example.invalid', EXTRA: 'private' };
  const session = 'hybrid-session';
  const target = { dataDir: codexStateRoot(env), sessionId: session };
  const log = join(root, 'calls');
  const input = join(root, 'input.json');
  const status = join(root, 'account.json');
  const reply = join(root, 'reply.json');
  const directory = join(root, 'orchestra');
  const jobs: Jobs = new Map();

  writeRecord(status, ACCOUNT);
  writeRecord(reply, ANSWER);
  writeFileSync(join(root, 'claude'), `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(__dirname + '/calls', JSON.stringify(args) + '\\n');
if (args.includes('--restricted') && fs.existsSync(__dirname + '/unsupported')) process.exit(2);
if (args.includes('auth')) {
  process.stdout.write(fs.readFileSync(__dirname + '/account.json'));
  if (fs.existsSync(__dirname + '/vanish')) fs.unlinkSync(__filename);
} else {
  const stdin = fs.readFileSync(0, 'utf8');
  fs.writeFileSync(__dirname + '/input.json', JSON.stringify({
    stdin, args, env: process.env, cwd: process.cwd(), pid: process.pid
  }));
  if (fs.existsSync(__dirname + '/edit.json')) {
    const { path, text } = JSON.parse(fs.readFileSync(__dirname + '/edit.json', 'utf8'));
    fs.writeFileSync(path, text);
  }
  if (fs.existsSync(__dirname + '/slow')) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10000);
    fs.writeFileSync(__dirname + '/finished', 'returned');
  }
  process.stdout.write(fs.readFileSync(__dirname + '/reply.json'));
}
`, { mode: 0o700 });

  function request(name: string, args: Fields, call = 'launch'): Invocation {
    return { args, name, session, initial: cwd, runtime: root, profile: codex, plugin: root,
      model: 'gpt-6', effort: 'high', mode: 'workspace-write', env, call };
  }

  function start(use: string, args: Fields = {}, call?: string) {
    return dispatch(request('start', { role: 'claude', use, criteria: 'Find the defect', ...args },
      call), jobs);
  }

  function result(job: Fields) {
    return dispatch(request('result', { id: field(job, 'id') }), jobs);
  }

  return {
    ...lab, env, target, directory, input, log, status, jobs, start, result, request,
    calls: () => readFileSync(log, 'utf8').trim().split('\n'),
    recorded: () => readRecord(input),
    answer: (text: string) => {
      writeRecord(reply, { ...ANSWER, result: text });
    },
    // Writes the file while Claude answers.
    editMeanwhile: (path: string, text: string) => {
      writeRecord(join(root, 'edit.json'), { path, text });
    },
    enable: () => writeSetting(target, HYBRID, { choice: 'on', isGlobal: false }),
  };
}
