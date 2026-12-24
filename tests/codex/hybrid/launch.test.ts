import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { checkCommand } from '../../../hooks/codex/orchestra/check-command.ts';
import { agentReport } from '../../../hooks/codex/orchestra/commands/agent-report.ts';
import { dispatch } from '../../../hooks/codex/orchestra/jobs/dispatch.ts';
import { snapshot } from '../../../hooks/codex/orchestra/jobs/ledger.ts';
import { field } from '../../../hooks/shared/files/read-record.ts';
import { writeRecord } from '../../../hooks/shared/files/write-record.ts';
import { MODE } from '../../../hooks/shared/settings/read-mode.ts';
import { LIMIT } from '../../../hooks/shared/settings/read-limit.ts';
import { writeSetting } from '../../../hooks/shared/settings/write-setting.ts';
import { runGit } from '../../helpers/run-git.ts';
import { BEFORE } from '../fixtures/make-lab.ts';
import { fixture } from './fixture.ts';

const SOURCE = 'src/words.ts';
const PATHS = { paths: [SOURCE] };
const BUILD = JSON.stringify({ files: [{ path: SOURCE, text: 'export const words = [];\n' }] });

test('off by default, or Orchestra off, starts no Claude process', async (t) => {
  const lab = fixture(t);

  assert.match(JSON.stringify(await lab.start('discussion-reader')), /BLOCKED.*hybrid/i);
  lab.enable();
  writeSetting(lab.target, MODE, { choice: 'off', isGlobal: false });
  await assert.rejects(lab.start('hands', PATHS), /disabled/);
  assert.equal(existsSync(lab.log), false);
  assert.equal(snapshot(lab.directory).jobs.length, 0);
});

test('refuses unknown uses, private paths, links and project files in web work', async (t) => {
  const lab = fixture(t);

  lab.enable();
  symlinkSync(SOURCE, join(lab.cwd, 'link'));
  await assert.rejects(lab.start('shell'), /use/);
  await assert.rejects(lab.start('hands'), /paths/);
  await assert.rejects(lab.start('hands', { paths: ['.env'] }), /private/);
  await assert.rejects(lab.start('blind-tests', { paths: ['.yapus/sessions/x'] }), /private/);
  await assert.rejects(lab.start('hands', { paths: ['link'] }), /regular/);
  await assert.rejects(lab.start('deep-dive', PATHS), /public/);
  assert.equal(existsSync(lab.log), false);
});

test('names each credential file a Claude task would send and starts nothing', async (t) => {
  const lab = fixture(t);
  const held = ['.env', 'deploy/id_ecdsa', '.git-credentials', '.pypirc', '.pgpass',
    '.docker/config.json', '.kube/config', 'config/credentials.yml', 'release.jks',
    '.claude/settings.local.json', '.claude/skills/deploy/.credentials.json',
    '.claude/skills/deploy/token.txt'];

  lab.enable();
  held.map((path) => join(lab.cwd, path)).forEach((path) => {
    mkdirSync(dirname(path), { recursive: true });
    // A key store is binary.
    writeFileSync(path, 'secret\0\n');
  });
  await assert.rejects(lab.start('blind-design', { paths: [SOURCE, ...held] }), {
    message: `Do not send private state or credential files to Claude: ${ held.join(', ') }`,
  });
  assert.equal(existsSync(lab.log), false);
});

test('refuses a plan slice, which only a finisher can complete', async (t) => {
  const lab = fixture(t);

  lab.enable();
  await assert.rejects(lab.start('hands', { ...PATHS, slice: 'S1' }), /slice goes to a finisher/);
  assert.equal(existsSync(lab.log), false);
  assert.equal(snapshot(lab.directory).jobs.length, 0);
});

test('a hunt whose diff holds a credential file starts nothing', async (t) => {
  const lab = fixture(t);

  lab.enable();
  writeFileSync(join(lab.cwd, '.pypirc'), 'secret\n');
  writeFileSync(join(lab.cwd, 'release.jks'), 'secret\0\n');
  runGit(['add', '.pypirc', 'release.jks'], lab.cwd);
  await assert.rejects(lab.start('bug-hunt'), /to Claude: \.pypirc, release\.jks$/);
  assert.equal(existsSync(lab.log), false);
});

test('sends the instructions a repository shares under .claude', async (t) => {
  const lab = fixture(t);
  const path = '.claude/rules/code.md';

  lab.enable();
  mkdirSync(join(lab.cwd, '.claude/rules'), { recursive: true });
  writeFileSync(join(lab.cwd, path), 'Name each failure.\n');
  assert.equal((await lab.result(await lab.start('blind-design', { paths: [path] }))).verdict,
    'DONE');
});

test('a billed account cannot receive the task or appear in an error', async (t) => {
  const lab = fixture(t);

  lab.enable();
  writeRecord(lab.status, { loggedIn: true, authMethod: 'api_key', apiProvider: 'firstParty',
    email: 'test@example.invalid' });
  const answer = await lab.result(await lab.start('blind-design', PATHS));

  assert.equal(answer.verdict, 'BLOCKED');
  assert.match(String(answer.text), /subscription/);
  assert.doesNotMatch(JSON.stringify(answer), /example.invalid/);
  assert.equal(lab.calls().length, 1);
  assert.equal(existsSync(lab.input), false);
});

test('a failed account check leaves a launch for the next task', async (t) => {
  const lab = fixture(t);

  lab.enable();
  writeSetting(lab.target, LIMIT, { choice: 1, isGlobal: false });
  const account = readFileSync(lab.status);

  writeRecord(lab.status, { loggedIn: false });
  assert.equal((await lab.result(await lab.start('blind-design'))).verdict, 'BLOCKED');
  writeFileSync(lab.status, account);
  const second = await lab.start('blind-design', {}, 'retry');

  assert.equal(second.state, 'reserved');
  assert.equal((await lab.result(second)).verdict, 'DONE');
  assert.equal((await lab.start('blind-design', {}, 'last')).state, 'over-limit');
});

test('an advisory answer stays readable, marked stale, once its input changes', async (t) => {
  const lab = fixture(t);

  lab.enable();
  const job = await lab.start('blind-tests', PATHS);

  assert.equal((await lab.result(job)).verdict, 'DONE');
  writeFileSync(join(lab.cwd, SOURCE), 'new work');
  const { state, detail, text } = await lab.result(job);

  assert.deepEqual([state, text], ['stale', 'evidence']);
  assert.match(String(detail), /sources changed.*Check each point/);
});

test('an answer survives an edit of its sources while Claude writes it', async (t) => {
  const lab = fixture(t);

  lab.enable();
  lab.editMeanwhile(join(lab.cwd, SOURCE), 'the implementation\n');
  const { state, text } = await lab.result(await lab.start('blind-tests', PATHS));

  assert.deepEqual([state, text], ['stale', 'evidence']);
});

test('sends the scoped text through stdin, without credentials, shell, MCP or client settings',
  async (t) => {
    const lab = fixture(t);

    lab.enable();
    const job = await lab.start('blind-design', PATHS);
    const answer = await lab.result(job);
    const input = lab.recorded();

    assert.equal(answer.text, 'evidence');
    assert.equal(answer.verdict, 'DONE');
    assert.match(field(input, 'stdin'), /firstLetters/);
    assert.doesNotMatch(lab.calls().join(''), /firstLetters|Find the defect/);
    assert.doesNotMatch(JSON.stringify(input.env), /ANTHROPIC|OAUTH|EXTRA/);
    assert.partialDeepStrictEqual(input.env, { USER: 'login-name' });
    assert.notEqual(input.cwd, lab.cwd);
    assert.ok(Array.isArray(input.args));
    assert.ok(input.args.includes('--restricted') && input.args.includes('--safe-mode'));
    assert.ok(input.args.includes('--strict-mcp-config') && input.args.includes('mcp__*'));
    assert.equal(input.args[input.args.indexOf('--tools') + 1], '');
    assert.equal((await lab.start('blind-design', PATHS)).state, 'duplicate');
    assert.equal(lab.calls().length, 2);
  });

test('a Claude task gets the login folder and proxy of the session that asked', async (t) => {
  const lab = fixture(t);
  const claudeEnv = { CLAUDE_CONFIG_DIR: join(lab.root, 'work-login'),
    HTTPS_PROXY: 'http://proxy.invalid:8080' };
  const args = { role: 'claude', use: 'blind-design', criteria: 'Find the defect' };

  lab.enable();
  await lab.result(await dispatch({ ...lab.request('start', args), claudeEnv }, lab.jobs));
  assert.partialDeepStrictEqual(lab.recorded().env, claudeEnv);
});

test('hands returns a scoped proposal from its own folder without touching the checkout',
  async (t) => {
    const lab = fixture(t);

    lab.enable();
    lab.answer(BUILD);
    const answer = await lab.result(await lab.start('hands', PATHS));

    assert.equal(answer.verdict, 'PROPOSAL', String(answer.text));
    assert.match(String(answer.text), /\*\*\* Update File: src\/words.ts\n@@/);
    assert.equal(readFileSync(join(lab.cwd, SOURCE), 'utf8'), BEFORE);
    assert.equal(readFileSync(join(field(answer, 'proposalFolder'), SOURCE), 'utf8'),
      'export const words = [];\n');
  });

test('hands reads its JSON out of a code fence and the sentences around it', async (t) => {
  const lab = fixture(t);

  lab.enable();
  lab.answer(['I changed `import { words }` and `{ "a": 1 }`.', '```json', BUILD, '```',
    'Callers now pass `{ id }`.'].join('\n\n'));
  const answer = await lab.result(await lab.start('hands', PATHS));

  assert.equal(answer.verdict, 'PROPOSAL', String(answer.text));
  assert.match(String(answer.text), /\n\+export const words = \[\];\n/);
  assert.doesNotMatch(lab.calls().join(''), /Give evidence/);
});

test('hands reads file texts with braces and quotes, past another files list', async (t) => {
  const lab = fixture(t);
  const text = 'const words = "}{\\"";\n}\n';

  lab.enable();
  lab.answer(['I added `{ "files": ["dist"] }` and `{"files": []}` to package.json.',
    JSON.stringify({ files: [{ path: SOURCE, text }] })].join('\n'));
  const answer = await lab.result(await lab.start('hands', PATHS));

  assert.equal(answer.verdict, 'PROPOSAL', String(answer.text));
  assert.equal(readFileSync(join(field(answer, 'proposalFolder'), SOURCE), 'utf8'), text);
});

test('hands without a JSON object is refused', async (t) => {
  const lab = fixture(t);

  lab.enable();
  lab.answer('The files need no change.');
  assert.match(String((await lab.result(await lab.start('hands', PATHS))).text), /Expected JSON/);
});

test('hands rejects files outside its scope and never writes outside its job', async (t) => {
  const lab = fixture(t);

  lab.enable();
  lab.answer(JSON.stringify({ files: [{ path: 'src/unselected.ts', text: 'new\n' }] }));
  const answer = await lab.result(await lab.start('hands', PATHS));

  assert.equal(answer.verdict, 'BLOCKED');
  assert.match(String(answer.text), /not a selected path/);
  assert.doesNotMatch(JSON.stringify(answer), /Begin Patch/);
});

test('hands returns patch headers relative to a nested session', async (t) => {
  const lab = fixture(t);
  const initial = join(lab.cwd, 'src');
  const args = { role: 'claude', use: 'hands', criteria: 'Update words', ...PATHS };

  lab.enable();
  lab.answer(BUILD);
  const { id } = await dispatch({ ...lab.request('start', args), initial }, lab.jobs);
  const answer = await dispatch({ ...lab.request('result', { id }), initial }, lab.jobs);

  assert.equal(answer.verdict, 'PROPOSAL');
  assert.match(field(answer, 'text'), /\*\*\* Update File: words.ts\n/);
});

test('missing isolation support blocks before Claude receives the brief', async (t) => {
  const lab = fixture(t);

  lab.enable();
  writeFileSync(join(lab.root, 'unsupported'), '');
  const answer = await lab.result(await lab.start('blind-design', PATHS));

  assert.equal(answer.verdict, 'BLOCKED');
  assert.match(field(answer, 'text'), /CLI.*Continue with Codex/);
  assert.equal(existsSync(lab.input), false);
});

test('hands blocks an overlapping writer and discards a stale proposal', async (t) => {
  const lab = fixture(t);

  lab.enable();
  lab.answer(BUILD);
  const job = await lab.start('hands', PATHS);

  assert.equal((await lab.start('hands', PATHS, 'second')).state, 'busy');
  writeFileSync(join(lab.cwd, SOURCE), 'new work');
  assert.match(String((await lab.result(job)).text), /changed/);
  assert.equal(existsSync(lab.input), false);
});

test('a hybrid reservation can be cancelled through the ordinary job controls', async (t) => {
  const lab = fixture(t);

  lab.enable();
  writeSetting(lab.target, LIMIT, { choice: 1, isGlobal: false });
  const { id } = await lab.start('second-diagnosis', PATHS);

  await dispatch(lab.request('cancel', { id }), lab.jobs);
  assert.equal((await lab.result({ id })).state, 'cancelled');
  assert.equal((await lab.result(await lab.start('companion', {}, 'next'))).verdict, 'DONE');
});

test('a later edit invalidates the Claude proposal before the patch tool runs', async (t) => {
  const lab = fixture(t);

  lab.enable();
  lab.answer(JSON.stringify({ files: [
    { path: SOURCE, text: 'new contents\n' }, { path: 'other.ts', text: 'other\n' },
  ] }));
  const job = await lab.start('hands', { paths: [SOURCE, 'other.ts'] });
  const answer = await lab.result(job);
  const part = `${ field(answer, 'text').split('*** Add File:')[0] ?? '' }*** End Patch`;
  const hook = {
    env: lab.env, runtime: lab.root, initial: lab.cwd, root: lab.root, home: lab.root,
    plugin: 'orchestra', version: '1', dependencies: [], session: lab.target.sessionId,
    event: 'PreToolUse', input: {
      tool_name: 'apply_patch', tool_input: { command: part }, tool_use_id: 'apply',
      cwd: lab.cwd,
    },
  };

  assert.equal(answer.verdict, 'PROPOSAL');
  assert.equal(await checkCommand(hook), undefined);
  writeFileSync(join(lab.cwd, SOURCE), `${ BEFORE }new work\n`);
  assert.match(JSON.stringify(await checkCommand(hook)), /"permissionDecision":"deny"/);
  assert.match(JSON.stringify(await checkCommand({
    ...hook, input: { ...hook.input, tool_input: { command: answer.text } },
  })), /"permissionDecision":"deny"/);
  assert.equal((await lab.result(job)).state, 'stale');
});

test('the files of a Claude proposal can be applied one patch at a time, each once', async (t) => {
  const lab = fixture(t);
  const text = `${ BEFORE }export const more = 1;\n`;

  lab.enable();
  lab.answer(JSON.stringify({ files: [
    { path: SOURCE, text }, { path: 'other.ts', text: 'other\n' },
  ] }));
  const job = await lab.start('hands', { paths: [SOURCE, 'other.ts', 'src/letters.ts'] });
  const proposed = field(await lab.result(job), 'text');
  const [update = '', add = ''] = proposed.split('*** Add File:');
  const first = `${ update }*** End Patch`;
  const second = `*** Begin Patch\n*** Add File:${ add }`;
  const apply = (command: string) => checkCommand({
    env: lab.env, runtime: lab.root, initial: lab.cwd, root: lab.root, home: lab.root,
    plugin: 'orchestra', version: '1', dependencies: [], session: lab.target.sessionId,
    event: 'PreToolUse', input: {
      tool_name: 'apply_patch', tool_input: { command }, tool_use_id: 'apply', cwd: lab.cwd,
    },
  });

  assert.equal(await apply(first), undefined);
  writeFileSync(join(lab.cwd, SOURCE), text);
  // The old lines still stand in the new text, so a second run would repeat the added one.
  assert.match(JSON.stringify(await apply(first)), /"permissionDecision":"deny"/);
  assert.equal(await apply(second), undefined);
  writeFileSync(join(lab.cwd, 'other.ts'), 'other\n');
  assert.equal((await lab.result(job)).text, proposed);
  writeFileSync(join(lab.cwd, 'src/letters.ts'), 'a later source\n');
  assert.match(JSON.stringify(await apply(second)), /"permissionDecision":"deny"/);
  assert.partialDeepStrictEqual(await lab.result(job), { state: 'stale', text: proposed });
  assert.match(String((await lab.result(job)).detail), /Do not apply this patch/);
});

test('a malformed login response and an unknown plan both stop before the brief', async (t) => {
  const lab = fixture(t);

  lab.enable();
  writeFileSync(lab.status, 'not a login');
  assert.equal((await lab.result(await lab.start('blind-design'))).verdict, 'BLOCKED');
  writeRecord(lab.status, {
    loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty',
    subscriptionType: 'unknown',
  });
  const second = await lab.start('blind-design', {}, 'second');

  assert.equal((await lab.result(second)).verdict, 'BLOCKED');
  assert.equal(existsSync(lab.input), false);
});

test('an unrecognized key source refuses the job before the brief is sent', async (t) => {
  const lab = fixture(t);

  lab.enable();
  writeRecord(lab.status, {
    loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty',
    subscriptionType: 'max', apiKeySource: {},
  });
  assert.equal((await lab.result(await lab.start('blind-design'))).verdict, 'BLOCKED');
  assert.equal(existsSync(lab.input), false);
});

test('a missing task executable after login is not counted as a start', async (t) => {
  const lab = fixture(t);

  lab.enable();
  writeFileSync(join(lab.root, 'vanish'), '');
  lab.env.PATH = lab.root;
  symlinkSync(process.execPath, join(lab.root, 'node'));
  writeFileSync(join(lab.root, 'git'), '#!/bin/sh\nexit 1\n', { mode: 0o700 });
  const answer = await lab.result(await lab.start('blind-design'));

  assert.equal(answer.verdict, 'BLOCKED');
  assert.equal(agentReport(lab.directory).starts, 0);
  assert.equal(existsSync(lab.input), false);
});
