import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { afkPlaces } from '../../../hooks/codex/autonomia/afk/afk-places.ts';
import { BEFORE, type Lab, live, makeLab } from '../fixtures/make-lab.ts';
import { runScenario } from '../fixtures/run-scenario.ts';
import type { Step } from '../fixtures/start-provider.ts';
import {
  endedMarkers, finish, lineOf, type Markers, markersOf, outputOf, patch, PREFACE, type Ran,
  readIfThere, restoreRefs, resume, reviewedInstallation, revise, runOf, scripted, sessionOf,
  shell, START, STORE, textsOf, type Turn, writeList, writeRunFile,
} from './journey/run-of.ts';

const ON_REQUEST = 'approval_policy="on-request"';

const CONTEXT_LIMIT = 6000;

const HOOK_PROMPT = '<hook_prompt ';

const GOES_ON = 'the afk run goes on: an item of the finish list fails that is neither asked '
  + 'nor held.\nF1 fail, exit 1\n';

// The sandbox refuses the write with an error of its own on each system.
const FINISH_CRASH = /afk finish: crashed: git add -A in \S+: error: unable to create temporary file: /;

function check(lab: Lab, thread: string): Step {
  return shell(lineOf(lab, thread, 'Finish check'));
}

// A write beside the project, which the sandbox refuses without escalation.
function escalate(name: string): Turn {
  return () => ({ name: 'exec_command', args: {
    cmd: `printf ok > ../${ name }`, sandbox_permissions: 'require_escalated',
    justification: 'fixture-escalation',
  } });
}

function hookPromptsOf(ran: Ran): string[] {
  return textsOf(ran).filter((text) => text.startsWith(HOOK_PROMPT));
}

function wordsOf(lab: Lab): string {
  return readFileSync(join(lab.cwd, 'src/words.ts'), 'utf8');
}

test('runs a typed handover past a refused write and a failing stop to its report, then '
  + 'undoes it twice', { ...live, timeout: 150000 }, async (t) => {
  const lab = makeLab(t);
  const seen: Markers[] = [];

  function observe(at: Lab, thread: string): Step {
    seen.push(markersOf(at));

    return writeList(at, thread);
  }

  const ran = await runScenario(lab, scripted(lab, [
    observe, revise, writeRunFile, escalate('during.txt'), finish, patch, check, finish,
    escalate('after.txt'),
  ]), {
    prompt: START, config: [ON_REQUEST], install: await reviewedInstallation(lab), control: true,
    store: STORE,
  });
  const session = sessionOf(lab, ran);
  const run = runOf(lab, session.thread);
  const runText = join(run.runDirectory, 'run.md');

  await t.test('starts the run with its state, both markers and its restore point', () => {
    assert.deepEqual(seen, [{
      state: `${ afkPlaces(lab.env).stateDir }\n`,
      repository: `${ JSON.stringify({
        id: run.runId, root: lab.cwd, session: session.thread, deadline: run.deadline,
      }) }\n`,
      refs: restoreRefs(lab, run.runId),
    }]);
  });

  await t.test('points the session to the saved run text within the context limit', () => {
    const context = textsOf(ran).find((text) => text.startsWith(PREFACE)) ?? '';

    assert.ok(context.includes(`\`${ runText }\``), context);
    assert.ok(context.length < CONTEXT_LIMIT);
    assert.match(readFileSync(runText, 'utf8'), /^# \/afk run\n/u);
  });

  await t.test('runs the record program inside the sandbox', () => {
    assert.match(outputOf(ran, 2), /^Process exited with code 0$/mu);
    assert.match(outputOf(ran, 2), /^recorded revision row 1 of finish\.json /mu);
  });

  await t.test('refuses a write into the run files with the guard\'s reason', () => {
    assert.equal(outputOf(ran, 3), `Command blocked by PreToolUse hook: ${ lab.cwd }/.yapus/afk/`
      + 'refused.txt is a file of the run, which only the run\'s own programs write; use the '
      + 'record command');
    assert.equal(existsSync(join(lab.cwd, '.yapus/afk/refused.txt')), false);
  });

  await t.test('approves an escalated command the guard allows, which exec rejects with no run',
    () => {
      assert.equal(readIfThere(join(lab.root, 'during.txt')), 'ok');
      assert.ok(outputOf(ran, 9).includes('Rejected(\\"approval request failed\\")'));
      assert.equal(existsSync(join(lab.root, 'after.txt')), false);
    });

  await t.test('sends the session back while the finish item fails', () => {
    assert.equal(hookPromptsOf(ran)[0]?.includes(`>${ GOES_ON }`), true);
  });

  await t.test('fails the finish program inside the sandbox, which cannot write in .git', () => {
    assert.match(outputOf(ran, 7), FINISH_CRASH);
  });

  await t.test('ends the run once the item passes, with its report and no marker', () => {
    const report = readFileSync(join(run.runDirectory, 'return.md'), 'utf8');

    assert.equal(run.endReason, 'finished');
    assert.equal(hookPromptsOf(ran)[1]?.includes('the afk run has ended and its report is '
      + 'written'), true);
    const head = [
      `# afk run ${ run.runId }: finished, 1 pass of 1 finish items; `
        + 'a goal of the handover is not verified.',
      '- Goals not verified: no start check R0 has a verdict.',
      '- Goal G1: make the words read only',
    ];

    assert.deepEqual(report.split('\n').slice(0, head.length), head);
    assert.equal(hookPromptsOf(ran)[1]?.includes('- Goal G1: make the words read only'), true);
    assert.deepEqual(markersOf(lab), endedMarkers(lab, run.runId));
  });

  const undone = await resume(session, '$autonomia:afk undo');

  await t.test('restores the handover tree on a typed undo', () => {
    assert.ok(textsOf(undone).some((text) => text.includes(': back at the handover.')));
    assert.equal(wordsOf(lab), BEFORE);
  });

  const redone = await resume(session, '$autonomia:afk undo');

  await t.test('restores the tree the first undo replaced on a second undo', () => {
    assert.ok(textsOf(redone).some((text) => text.includes(': back at the state the last undo '
      + 'replaced.')));
    assert.ok(wordsOf(lab).includes('readonly string[]'));
  });
});
