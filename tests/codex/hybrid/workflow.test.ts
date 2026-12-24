import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { answerDoor } from '../../../hooks/codex/autonomia/afk/door/answer-door.ts';
import { agentReport } from '../../../hooks/codex/orchestra/commands/agent-report.ts';
import { uses } from '../../../hooks/codex/orchestra/hybrid/uses.ts';
import { reserve } from '../../../hooks/codex/orchestra/jobs/ledger.ts';
import { writeRunState } from '../../../hooks/claude/autonomia/afk/state/write-run-state.ts';
import { field } from '../../../hooks/shared/files/read-record.ts';
import { writeRecord } from '../../../hooks/shared/files/write-record.ts';
import { hashText } from '../../../hooks/shared/files/hash-text.ts';
import { HYBRID } from '../../../hooks/shared/settings/hybrid/read-hybrid.ts';
import { writeSetting } from '../../../hooks/shared/settings/write-setting.ts';
import { runGit } from '../../helpers/run-git.ts';
import { getRunState } from '../../hooks/claude/shared/afk/helpers/make-afk-run.ts';
import {
  makeHook, makePlace, readRun, SESSION, stateDir, type, type Place,
} from '../autonomia/hooks/helpers/make-place.ts';
import { fixture } from './fixture.ts';

const QUESTIONS = [
  ['discussion-reader', /ambiguities/], ['blind-design', /independent design/],
  ['wrong-solution', /passes the plan/], ['blind-tests', /requirements and interface/],
  ['second-diagnosis', /repeated failure/], ['companion', /progress with the goals/],
  ['look-back', /avoidable cost/],
] as const;

test('each of the ten uses has one request, and each text task gives Claude its own brief',
  async (t) => {
    const lab = fixture(t);

    lab.enable();
    assert.deepEqual(Object.keys(uses).sort(),
      [...QUESTIONS.map(([use]) => use), 'hands', 'bug-hunt', 'deep-dive'].sort());
    await Promise.all(QUESTIONS.map(async ([use, expected]) => {
      await t.test(use, async () => {
        const answer = await lab.result(await lab.start(use, {}, use));

        assert.equal(answer.verdict, 'DONE');
        const brief: unknown = JSON.parse(field(lab.recorded(), 'stdin'));

        assert.partialDeepStrictEqual(brief, { use, criteria: 'Find the defect' });
        assert.ok(typeof brief === 'object' && brief !== null && 'task' in brief);
        assert.match(String(brief.task), expected);
        assert.equal(answer.use, use);
      });
    }));
    const report = agentReport(lab.directory);

    assert.equal(report.starts, QUESTIONS.length);
    assert.equal(new Set(Object.values(uses)).size, 10);
    assert.equal(report.completed, QUESTIONS.length);
    assert.partialDeepStrictEqual(report.hybridUses, { companion: { calls: 1, answered: 1 } });
  });

test('the web task gets search and the public question alone', async (t) => {
  const lab = fixture(t);
  const criteria = 'Which Node versions include the test runner?';
  const id = `dive-${ 'a'.repeat(64) }`;

  lab.enable();
  await assert.rejects(lab.start('deep-dive', { criteria }), /web question/);
  writeRecord(join(lab.root, 'contextus', id, 'state.json'), {
    id, state: 'running', publicQuestions: [hashText(JSON.stringify([lab.cwd, criteria]))],
  });
  await assert.rejects(lab.start('deep-dive', {
    criteria: `${ criteria }\nPrivate project note`,
  }), /web question/);
  assert.equal(existsSync(lab.log), false);
  const answer = await lab.result(await lab.start('deep-dive', { criteria }));
  const input = lab.recorded();

  assert.equal(answer.verdict, 'DONE');
  assert.match(JSON.stringify(input.args), /WebSearch/);
  assert.partialDeepStrictEqual(JSON.parse(field(input, 'stdin')), { criteria });
  assert.doesNotMatch(field(input, 'stdin'), /"sources":|firstLetters/);
});

test('a hunt gets the actual diff and cannot issue a Codex approval', async (t) => {
  const lab = fixture(t);

  lab.enable();
  writeFileSync(join(lab.cwd, 'src/words.ts'), 'export const changed = true;\n');
  lab.answer('APPROVE');
  const job = await lab.start('bug-hunt');
  const answer = await lab.result(job);

  assert.match(field(lab.recorded(), 'stdin'), /\+export const changed/);
  assert.equal(answer.verdict, 'DONE');
  assert.equal(answer.role, 'claude');
  runGit(['add', 'src/words.ts'], lab.cwd);
  assert.equal((await lab.result(job)).state, 'completed');
  writeFileSync(join(lab.cwd, 'src/words.ts'), 'another change');
  assert.partialDeepStrictEqual(await lab.result(job), { state: 'stale', text: 'APPROVE' });
  // Git can read no diff here any more.
  rmSync(join(lab.cwd, '.git/HEAD'));
  assert.partialDeepStrictEqual(await lab.result(job), { state: 'stale', text: 'APPROVE' });
});

test('a web answer survives the end of the dive that admitted its question', async (t) => {
  const lab = fixture(t);
  const criteria = 'What is Node?';
  const id = `dive-${ 'c'.repeat(64) }`;
  const file = join(lab.root, 'contextus', id, 'state.json');
  const dive = { id, publicQuestions: [hashText(JSON.stringify([lab.cwd, criteria]))] };

  lab.enable();
  writeRecord(file, { ...dive, state: 'running' });
  lab.editMeanwhile(file, JSON.stringify({ ...dive, state: 'failed' }));
  assert.equal((await lab.result(await lab.start('deep-dive', { criteria }))).verdict, 'DONE');
  assert.equal((await lab.result(await lab.start('deep-dive', { criteria }, 'again'))).verdict,
    'DONE');
});

test('an active AFK opt-out prevents even the account probe', async (t) => {
  const lab = fixture(t);
  const { dataDir, sessionId } = lab.target;

  lab.enable();
  writeRunState(dataDir, sessionId, {
    ...getRunState(lab.cwd, sessionId, new Date().toISOString()), nestedSessions: false,
  });
  assert.match(JSON.stringify(await lab.start('companion')), /BLOCKED.*no-nested/);
  assert.equal(existsSync(lab.log), false);
});

test('ending AFK while Claude authenticates stops transmission', async (t) => {
  const lab = fixture(t);
  const { dataDir, sessionId } = lab.target;
  const state = getRunState(lab.cwd, sessionId, new Date().toISOString());

  lab.enable();
  writeRunState(dataDir, sessionId, state);
  const job = await lab.start('companion');

  writeRunState(dataDir, sessionId, {
    ...state, endedAt: new Date().toISOString(), endReason: 'off',
  });
  assert.equal((await lab.result(job)).verdict, 'BLOCKED');
  assert.equal(existsSync(lab.input), false);
});

test('the AFK deadline stops a Claude answer already in progress', async (t) => {
  const lab = fixture(t);
  const { dataDir, sessionId } = lab.target;
  const state = getRunState(lab.cwd, sessionId, new Date().toISOString());

  lab.enable();
  writeFileSync(join(lab.root, 'slow'), '');
  writeRunState(dataDir, sessionId, {
    ...state, deadline: new Date(Date.now() + 1200).toISOString(),
  });
  const answer = await lab.result(await lab.start('companion'));

  assert.equal(existsSync(lab.input), true);
  assert.equal(answer.verdict, 'BLOCKED');
  assert.match(String(answer.text), /AFK/);
  const { pid } = lab.recorded();

  assert.ok(typeof pid === 'number');
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  assert.equal(existsSync(join(lab.root, 'finished')), false);
});

function turnOn(place: Place) {
  writeSetting({ dataDir: stateDir(place), sessionId: SESSION }, HYBRID,
    { choice: 'on', isGlobal: false });
}

function door(place: Place, tool: string, args: Readonly<Record<string, unknown>>) {
  const hook = makeHook(place, '', {
    hook_event_name: 'PreToolUse', tool_name: `mcp__yapus_orchestra__${ tool }`,
    tool_input: args,
  });

  return answerDoor({ ...hook, event: 'PreToolUse' });
}

test('packaged AFK gives the Claude task to the subscription guard and keeps other MCP checks',
  async (t) => {
    const place = makePlace(t);

    turnOn(place);
    await type(place, '$autonomia:afk work');
    const note = readFileSync(join(readRun(place).runDirectory, 'run.md'), 'utf8');

    assert.match(note, /no plan slice names.*role claude.*hands/);
    assert.doesNotMatch(note, /orchestra:codex/);
    assert.equal(door(place, 'start', { role: 'claude', use: 'companion' }), undefined);
    assert.match(JSON.stringify(door(place, 'start', { role: 'builder' })), /deny/);
    assert.match(JSON.stringify(door(place, 'result', { id: 'not-a-job' })), /deny/);
    const { id } = reserve(join(place.home, 'runtime/orchestra'), {
      role: 'claude', call: 'a', use: 'companion', capacity: 4, limit: 5,
      generation: 1, tree: '',
    });

    assert.equal(door(place, 'result', { id }), undefined);
    const hook = makeHook(place, '', {
      tool_name: 'mcp__yapus_orchestra__cancel', tool_input: { id },
    });

    assert.match(JSON.stringify(answerDoor({ ...hook, event: 'PermissionRequest' })),
      /"behavior":"allow"/);
  });

test('an explicit opt-out keeps the AFK run free of hybrid directions', async (t) => {
  const place = makePlace(t);

  turnOn(place);
  await type(place, '$autonomia:afk --no-nested work');
  const note = readFileSync(join(readRun(place).runDirectory, 'run.md'), 'utf8');

  assert.doesNotMatch(note, /role claude.*hands/);
  assert.match(JSON.stringify(door(place, 'start', { role: 'claude', use: 'companion' })),
    /--no-nested/);
});
