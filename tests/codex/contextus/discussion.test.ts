import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { discussion } from '../../../hooks/codex/contextus/discussion.ts';
import { agreementKey } from '../../../hooks/codex/contextus/agreement-key.ts';
import { recordChoice } from '../../../hooks/codex/memento/record-choice.ts';
import { remember } from '../../../hooks/codex/memento/remember.ts';
import type { Hook } from '../../../hooks/codex/session/read-hook.ts';
import { handleEvent } from '../../../hooks/codex/session/run-hook.ts';
import { appendDecisionRow } from '../../../hooks/shared/decisions/append-decision-row.ts';
import { readDecisionRows } from '../../../hooks/shared/decisions/read-decision-rows.ts';
import { readPointKinds } from '../../../hooks/shared/discussion/read-point-kinds.ts';
import { codexRuntime } from '../../../hooks/shared/store/layout/machine-store.ts';
import { makeLab } from '../fixtures/make-lab.ts';

const PLAN = '2026-12/demo';
const TORN = '{"id":"2026-12:9","n":9,"ti';
const FUTURE = '{"id":"2026-12:9","n":9,"kind":"future"}\n';

// The month file of the decision record that holds the row of the id.
function monthFile(home: string, id: string): string {
  return join(home, '.yapus/user-data/decisions', `${ id.slice(0, 'YYYY-MM'.length) }.jsonl`);
}

// A shown agreement of every point kind, with steps for the person's typed
// answer and for the Ok line that cites a row.
function fixture(t: TestContext) {
  const lab = makeLab(t);
  const home = join(lab.root, 'home');
  const session = 'demo';
  const who = { home, env: lab.env, session, project: lab.cwd };
  const source: Hook = {
    home, session, runtime: codexRuntime(lab.env, session), initial: lab.cwd, plugin: 'memento',
    root: lab.root, env: lab.env, version: '1', input: {}, dependencies: [], event: 'SessionStart',
  };
  const catalog = readPointKinds();

  assert.ok(catalog.kind === 'kinds');
  const lines = catalog.kinds.map(({ id }, number) =>
    `- P${ String(number + 1) }. ${ id }, not arising: no such step`);
  const text = ['## Work', 'Demo', '## Points', ...lines, '## Ok'].join('\n');
  const path = join(lab.cwd, '.yapus/plans', PLAN, 'agreement.md');

  handleEvent(source, remember);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  const shown = discussion(who, PLAN, false);
  const expected = String(shown.expected);
  const answer = () => {
    const input = { prompt: expected, turn_id: 'turn', cwd: lab.cwd };

    handleEvent({ ...source, input, event: 'UserPromptSubmit' },
      (hook) => remember(hook, new Date(Date.now() + 1000).toISOString()));

    return recordChoice(source, lab.cwd, ['agree', '--choice', String(shown.choice), '--quote',
      expected]);
  };
  const cite = (id: string) => {
    writeFileSync(path, `${ text }\n- Row ${ id }\n`);
  };

  return { who, home, choice: String(shown.choice), answer, cite };
}

test('accepts only the displayed text and a later witnessed chat answer in the same project',
  (t) => {
    const lab = makeLab(t);
    const home = join(lab.root, 'home');
    const session = 'demo';
    const runtime = codexRuntime(lab.env, session);
    const who = { home, env: lab.env, session, project: lab.cwd };
    const source: Hook = {
      home, session, runtime, initial: lab.cwd, plugin: 'memento', root: lab.root, env: lab.env,
      version: '1', input: {}, dependencies: [], event: 'SessionStart',
    };

    handleEvent(source, remember);
    assert.throws(() => discussion(who, PLAN, true), /an afk run is active in this repository or/);
    assert.throws(() => discussion(who, 'demo', false), /^Error: "demo" is not a plan of the form/);
    assert.throws(() => agreementKey(who, 'demo'), /^Error: "demo" is not a plan of the form/);
    const open = discussion(who, PLAN, false);

    assert.ok(Array.isArray(open.questions) && open.questions.length === 5);
    const catalog = readPointKinds();

    assert.ok(catalog.kind === 'kinds');
    const lines = catalog.kinds.map(({ id }, number) =>
      `- P${ String(number + 1) }. ${ id }, not arising: no such step`);
    const text = ['## Work', 'Demo', '## Points', ...lines, '## Ok'].join('\n');
    const path = join(lab.cwd, '.yapus/plans', PLAN, 'agreement.md');

    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
    assert.throws(() => agreementKey(who, PLAN), /verified agreement: it is awaiting-person/);
    const preview = discussion(who, PLAN, false);
    const expected = String(preview.expected);
    const args = ['agree', '--choice', String(preview.choice), '--quote', expected];

    assert.equal(preview.status, 'awaiting-person');
    assert.throws(() => recordChoice(source, lab.cwd, args), /No typed/);
    const input = { prompt: expected, turn_id: 'turn', cwd: lab.cwd };
    const prompt = { ...source, input, event: 'UserPromptSubmit' };

    handleEvent(prompt, (hook) => remember(hook, new Date(Date.now() + 1000).toISOString()));
    const id = recordChoice(source, lab.cwd, args);

    writeFileSync(path, `${ text }\n- Row ${ id }\n`);
    assert.equal(discussion(who, PLAN, false).status, 'agreed');
    const key = agreementKey(who, PLAN);
    const separate = '2026-12/other';
    const other = join(lab.cwd, '.yapus/plans', separate, 'agreement.md');

    mkdirSync(dirname(other), { recursive: true });
    assert.equal(agreementKey(who, separate), 'none');
    writeFileSync(other, text.replace('Demo', 'Other'));
    assert.equal(discussion(who, separate, false).status, 'awaiting-person');
    assert.equal(agreementKey(who, PLAN), key);
    writeFileSync(path, `${ text.replace('Demo', 'Different') }\n- Row ${ id }\n`);
    assert.equal(discussion(who, PLAN, false).status, 'incomplete');
    writeFileSync(path, `${ text }\n- Row ${ id }\n`);
    handleEvent({ ...prompt, input: { ...input, prompt: 'cancel', turn_id: 'later' } },
      (hook) => remember(hook, new Date(Date.now() + 2000).toISOString()));
    recordChoice(source, lab.cwd, ['correct', '--quote', 'cancel', '--choice', 'cancel',
      '--corrects', id]);
    assert.equal(discussion(who, PLAN, false).status, 'incomplete');
    assert.throws(() => agreementKey(who, PLAN), /agreement/);
  });

test('keeps the first display time when the discussion is checked again after the answer',
  (t) => {
    const { who, answer, cite } = fixture(t);
    const id = answer();

    t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 5000 });
    assert.equal(discussion(who, PLAN, false).status, 'awaiting-person');
    t.mock.timers.reset();
    cite(id);
    assert.equal(discussion(who, PLAN, false).status, 'agreed');
  });

test('reads a torn last line of the decision record as its writer does', (t) => {
  const { who, home, answer, cite } = fixture(t);
  const id = answer();

  cite(id);
  appendFileSync(monthFile(home, id), TORN);
  assert.equal(discussion(who, PLAN, false).status, 'agreed');
});

test('names the file and line of a decision row it cannot read', (t) => {
  const { who, home, answer, cite } = fixture(t);
  const id = answer();

  cite(id);
  appendFileSync(monthFile(home, id), FUTURE);
  const checked = discussion(who, PLAN, false);

  assert.equal(checked.status, 'incomplete');
  assert.deepEqual(checked.problems,
    [`Check the unreadable decision row at ${ monthFile(home, id) }:2`]);
});

test('stops waiting for the answer while a decision row cannot be read', (t) => {
  const { who, home } = fixture(t);
  const file = monthFile(home, new Date().toISOString());

  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, FUTURE);
  const checked = discussion(who, PLAN, false);

  assert.equal(checked.status, 'incomplete');
  assert.ok(JSON.stringify(checked.problems).includes(`${ file }:1`));
});

test('ignores an agreement row of another project', (t) => {
  const { who, home, answer, cite } = fixture(t);
  const directory = join(home, '.yapus/user-data/decisions');
  const id = answer();
  const row = readDecisionRows(directory).rows.find((entry) => entry.id === id);

  assert.ok(row?.kind === 'agreement');
  const { session, quote, quoteTime, choice } = row;
  const elsewhere = appendDecisionRow(directory, {
    kind: 'agreement', project: join(who.project, 'other'), session, quote, quoteTime, choice,
    origin: 'codex',
  }, row.time);

  cite(elsewhere);
  assert.equal(discussion(who, PLAN, false).status, 'incomplete');
});

test('says how to get an ok it can verify when the session of a Codex ok left no record', (t) => {
  const { who, home, choice, cite } = fixture(t);
  const expected = `approve ${ choice }`;
  const time = new Date().toISOString();
  const id = appendDecisionRow(join(home, '.yapus/user-data/decisions'), {
    kind: 'agreement', project: who.project, session: 'gone', quote: expected, quoteTime: time,
    choice, origin: 'codex',
  }, time);

  cite(id);
  const checked = discussion(who, PLAN, false);

  assert.equal(checked.status, 'incomplete');
  assert.deepEqual(checked.problems, [`The ok row ${ id } is not verified: the check finds no `
    + 'answer of the person behind it in the records it can read or, for a Codex session, not the '
    + `whole line "${ expected }" typed there after this check had shown the text in that `
    + 'session, or the row quotes only a part of it. Take the row out from under ## Ok, run this '
    + 'check again, show the text and have the person type that line in this session, then record '
    + 'it with the whole line as --quote']);
});

// The rows Claude Code writes for an ok picked in a question box: the box row
// and the agreement row that quotes its answer and keeps its time.
function pickOk({ who, home, choice }: ReturnType<typeof fixture>, answer: string): string {
  const directory = join(home, '.yapus/user-data/decisions');
  const time = new Date().toISOString();
  const label = 'Approve (Recommended)';
  const base = { project: who.project, session: 'claude-session' };

  appendDecisionRow(directory, {
    ...base, kind: 'box', question: 'Is the work agreed?', header: 'Ok',
    options: [{ label, description: 'the build starts' }], multiSelect: false,
    recommended: [label], answer, form: 'took-recommended',
  }, time);

  return appendDecisionRow(directory, {
    ...base, kind: 'agreement', choice, quote: label, quoteTime: time,
  }, time);
}

test('accepts an ok the person picked in a question box of Claude Code', (t) => {
  const project = fixture(t);

  project.cite(pickOk(project, 'Approve (Recommended)'));
  assert.equal(discussion(project.who, PLAN, false).status, 'agreed');
});

test('refuses a Claude Code ok whose box was answered with something else', (t) => {
  const project = fixture(t);

  project.cite(pickOk(project, 'Change something'));
  const checked = discussion(project.who, PLAN, false);

  assert.equal(checked.status, 'incomplete');
  assert.match(String(checked.problems), /^The ok row \S+ is not verified: /);
});
