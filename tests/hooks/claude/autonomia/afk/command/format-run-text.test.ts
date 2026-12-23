import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  formatRunText,
  type RunFacts,
  RUN_TEXT_TEMPLATE_PATH,
} from '../../../../../../hooks/claude/autonomia/afk/command/format-run-text.ts';
import type {
  PlanSource,
  RunState,
} from '../../../../../../hooks/claude/shared/afk/state/read-run-state.ts';
import { getRunState } from '../../../shared/afk/helpers/make-afk-run.ts';

const HOOKS = join(import.meta.dirname, '..', '..', '..', '..', '..', '..', 'hooks');
const RUN_SH = join(HOOKS, 'run.sh');
const STATE = getRunState('/work/app', 's1', '2026-11-30T11:23:04.539Z');
const FACTS: RunFacts = {
  state: STATE,
  dataDir: '/data',
  sessionId: 's1',
  branch: { kind: 'other', name: 'feat/x' },
  bugHunt: { kind: 'value', value: 'off', source: 'default', path: '/data/bug-hunt' },
  hybrid: '',
  hasPlanFile: false,
  agreement: undefined,
};

test('fills every placeholder of the run text', () => {
  const text = formatRunText(readFileSync(RUN_TEXT_TEMPLATE_PATH, 'utf8'), FACTS);

  assert.doesNotMatch(text, /\{[a-z-]+\}/u);
  assert.match(text, /^- Deadline: 2026-11-30T23:23:04\.539Z, 12 hours after the handover\.$/mu);
});

test('leaves the long step unchanged with hybrid mode off', () => {
  const template = readFileSync(RUN_TEXT_TEMPLATE_PATH, 'utf8');
  const step = template.split('\n').find((line) => line.includes('{hybrid}'));

  assert.ok(step !== undefined);
  assert.equal(formatRunText(step, FACTS), step.replace('{hybrid}', ''));
});

test('fills the limits the run is held to', () => {
  const text = formatRunText(readFileSync(RUN_TEXT_TEMPLATE_PATH, 'utf8'), FACTS);

  assert.ok(text.includes('`limitSeconds` runs from 1 to 1800, is 600 when left out, and adds up '
    + 'to at most 1800 over all items:'));
  assert.ok(text.includes('- The run may launch 200 subagents,'));
  assert.ok(text.includes('a judge launch still passes three times past the limit for each review '
    + 'item, and for each review of the list or the direction, `R<n>` or `D<n>`, while that '
    + 'review waits for its verdict, 10 of these in all.'));
  assert.ok(text.includes('Give its Bash call a timeout of 600000 ms, or run it in the background '
    + 'when the `limitSeconds` of the command items add up to more than 600.'));
  assert.ok(text.includes('after three stops with no change, take another approach'));
});

test('gives the decision order as five steps with the record lines they write', () => {
  const text = formatRunText(readFileSync(RUN_TEXT_TEMPLATE_PATH, 'utf8'), FACTS);
  const record = `bash ${ RUN_SH } claude/autonomia/afk/record /data s1`;

  assert.match(text, /^## Decisions\n\n.+\n\n1\. A step the guard skips or refuses, as below: .+\n2\. A step only the person can take: .+\n3\. The agreement, the plan or the project: .+\n4\. A precedent: .+\n5\. Your own recommendation: .+\n\n/mu);
  assert.ok(text.includes(`run \`${ record } search "<words>" "<words>"\`, one quoted group of `
    + 'the question\'s key words in English and, when the person writes another language, one '
    + 'in that language;'));
  assert.ok(text.includes('take its answer, with `--source precedent --precedents <id>,<id>`, '
    + 'the ids as the search printed them.'));
  assert.ok(text.includes('or the search finds no row or fails, take your recommendation, with '
    + 'no `--source`; the report marks it as without precedent. Go on with the work.'));
  assert.ok(text.includes(`Record the decision with \`${ record } decide --subject <text> `
    + '--choice <text> --reason <text> --way-back <text>` and its step\'s `--source`;'));
  assert.doesNotMatch(text, /propose/iu);
  assert.doesNotMatch(text, /take your own recommendation/iu);
});

test('gives the decision order\'s step 2 to a step only the person can take', () => {
  const text = formatRunText(readFileSync(RUN_TEXT_TEMPLATE_PATH, 'utf8'), FACTS);
  const record = `bash ${ RUN_SH } claude/autonomia/afk/record /data s1`;

  assert.ok(text.includes('\n2. A step only the person can take: a step the agreement or the '
    + 'plan leaves to the person, an item that cannot pass without the person\'s own act, such '
    + 'as their ok, or a finish line still out of reach after you repaired what you could. Do '
    + 'not take it and do not decide it: ask on the finish items that wait for it, as under '
    + '"While the run lasts", and go on with the work that does not need it. When no item waits '
    + `for it, record it for the report with \`${ record } decide\` and the choice "left to the `
    + 'person".\n'));
});

test('leaves to the person only the questions asked on finish items', () => {
  const text = formatRunText(readFileSync(RUN_TEXT_TEMPLATE_PATH, 'utf8'), FACTS);

  assert.deepEqual(
    [
      text.includes('Work on your own until every item of the finish list passes; nobody will '
        + 'answer a question or a permission prompt, but for the questions you ask on finish '
        + 'items, which wait for the person\'s next line.\n'),
      text.includes('\nThe question box is refused, and nobody answers a question you would put '
        + 'to the person now. Take the first step of this decision order that answers it:\n'),
      text.includes('Decide by the decision order above, record it and go on; ask the person '
        + 'only on finish items, in the three cases of its step 2.\n'),
    ],
    [true, true, true],
  );
});

test('tells the run to ask with record ask and that the run waits while it is asked', () => {
  const text = formatRunText(readFileSync(RUN_TEXT_TEMPLATE_PATH, 'utf8'), FACTS);
  const record = `bash ${ RUN_SH } claude/autonomia/afk/record /data s1`;

  assert.deepEqual(
    [
      text.includes('\n- A failed check is work to repair, or in the three cases of the '
        + 'decision order\'s step 2 a question to ask. Hold an item only when the guard skips its '
        + 'own check,'),
      text.includes(`then hold it.\n- Ask with \`${ record } ask F<n> [F<n> ...] --question `
        + '<text> --reason <text>`, one ask for every item the same question holds, with '
        + '`--source agreement` or `--source plan` and the point\'s id or the plan\'s line in '
        + '`--reason` when one of them leaves the step to the person, and with no `--source` for '
        + 'your own finding, which the report marks as such. A revision of `finish.json` ends '
        + 'every ask made before it: ask again on each item that still waits. Never revise an '
        + 'item so that it passes without the person. While every item that does not pass is '
        + 'asked or held, the Stop hook lets your stop pass and the run waits, open until its '
        + 'deadline: end your turn with a message that names each question. A line the person '
        + 'types ends the wait; answer it, run the finish check and go on.\n'),
    ],
    [true, true],
  );
});

test('says a stop sends back only an item neither asked nor held and an asked run waits', () => {
  const text = formatRunText(readFileSync(RUN_TEXT_TEMPLATE_PATH, 'utf8'), FACTS);

  assert.deepEqual(
    [
      text.includes('When you stop, the Stop hook runs the same check and sends you back while '
        + 'an item fails that is neither asked nor held; after three stops with no change,'),
      text.includes('or when the person types `/afk off`. While every item that does not pass '
        + 'is asked or held and one is asked, the run does not end: it waits for the person\'s '
        + 'line until its deadline. Past the deadline every tool call'),
    ],
    [true, true],
  );
});

test('decides from the agreement with its source and the point\'s id', () => {
  const text = formatRunText(readFileSync(RUN_TEXT_TEMPLATE_PATH, 'utf8'), FACTS);

  assert.ok(text.includes('when a point of the agreement decides it, or defers it to a rule that '
    + 'now decides it, take that, with `--source agreement` and the point\'s id in `--reason`;'));
});

test('asks for a finish item for each finish point no criterion covers', () => {
  const text = formatRunText(readFileSync(RUN_TEXT_TEMPLATE_PATH, 'utf8'), FACTS);

  assert.match(text, /^ {3}- with an agreement beside the plan, one item for each finish point it decides that no acceptance criterion covers, its id, such as `P1`, in `criterion` and its evidence as the check;$/mu);
});

test('asks for fences from the agreement\'s agreed out points', () => {
  const text = formatRunText(readFileSync(RUN_TEXT_TEMPLATE_PATH, 'utf8'), FACTS);

  assert.match(text, /^4\. Write into `fences` what the agreement's agreed `out` points, the handover text and the conversation said to leave alone,/mu);
});

test('reads the weekly limit with record limit as the first step', () => {
  const text = formatRunText(readFileSync(RUN_TEXT_TEMPLATE_PATH, 'utf8'), FACTS);
  const record = `bash ${ RUN_SH } claude/autonomia/afk/record /data s1`;

  assert.ok(text.includes(`\n1. Read the account's weekly limit with \`${ record } limit\`, which `
    + 'runs `claude -p /usage --no-session-persistence` and records its lines that open with '
    + '`Current week (` as the reading at the start. Plan the run by the reading; when it prints '
    + 'that the limit is not read, say so in place of a guess.\n'));
});

test('asks finish.json for the goals of the handover in the person\'s own words', () => {
  const text = formatRunText(readFileSync(RUN_TEXT_TEMPLATE_PATH, 'utf8'), FACTS);

  assert.ok(text.includes('in the form below:\n   - in `goals`, each goal of the handover in the '
    + 'person\'s own words, from the handover text, the agreement or the conversation, its id '
    + '`G1` to `Gn`; the goals stay as revision 0 has them;\n   - with a plan,'));
  assert.ok(text.includes('  "branch": "feat/help-option",\n  "goals": [\n    { "id": "G1", '
    + '"text": "the help names the new option" },\n    { "id": "G2", "text": "use the time left '
    + 'to repair defects" }\n  ],\n  "items": [\n'));
});

test('gives a goal that asks for the run\'s time an item no other check stands in for', () => {
  const text = formatRunText(readFileSync(RUN_TEXT_TEMPLATE_PATH, 'utf8'), FACTS);

  assert.ok(text.includes('\n   - for a goal that asks for the run\'s time, such as to go on with '
    + 'optimizations and defects in the time left, an item whose check is '
    + '`{ "kind": "time-used" }` beside the items that check what the work brings. '));
  assert.ok(text.includes('\n- Once only a `time-used` item is left, its goal is the run\'s main '
    + 'work, not what is left over. '));
});

test('has the start check R0 judged before the list is recorded as revision 0', () => {
  const text = formatRunText(readFileSync(RUN_TEXT_TEMPLATE_PATH, 'utf8'), FACTS);
  const record = `bash ${ RUN_SH } claude/autonomia/afk/record /data s1`;

  assert.ok(text.includes(`\n5. Run \`${ record } judge R0\` and launch `
    + '`orchestra:diff-reviewer` in the background as the line it prints says, with the '
    + 'description `[standard] judge R0`, and give it the handover text below verbatim when the '
    + 'run has one. When the handover text is missing or names no goal, also give the reviewer, '
    + 'verbatim, the agreement\'s finish points or, with no agreement, the person\'s lines in the '
    + 'conversation that set the scope. The reviewer answers whether a goal the person asked for '
    + 'is missing from the goals or '
    + 'a goal can stay unreached when every item passes, and names the counter example.\n'
    + '6. Open your next message with the '
    + 'goals, the finish list, the fences, the branch and the weekly limit\'s reading with its '
    + 'time, then start the work that does not need the list without waiting for an answer.\n'
    + '7. When the start check returns, restore omitted handover goals and repair the items for '
    + 'each counter example its REWORK names. When that changed the list, have it checked a '
    + 'second time the same way before you record it, since the goals stay as revision 0 has '
    + 'them, and repair what this check names too. Then record the list as revision 0: '
    + `\`${ record } revise --reason "the finish list at the handover"\`; when the second repair `
    + `changed it, run \`${ record } judge R0\` once more and launch its review.\n\n`));
});

test('keeps the goals in a revision and launches the review a revision prints', () => {
  const text = formatRunText(readFileSync(RUN_TEXT_TEMPLATE_PATH, 'utf8'), FACTS);
  const record = `bash ${ RUN_SH } claude/autonomia/afk/record /data s1`;

  assert.ok(text.includes(`\n- Change \`finish.json\` only together with \`${ record } revise `
    + '--reason <text>`; the report shows every revision first. Keep `goals` as revision 0 has '
    + 'them: `revise` refuses a list that changes them. When a revision removes or changes an '
    + 'item or a fence, changes the branch or the order of the command items, or follows a '
    + 'REWORK, `revise` prints the launch of its review, '
    + '`[standard] judge R<n>`: launch it at once, in the background.\n'));
});

test('asks finish.json to name the branch the run\'s commits land on', () => {
  const text = formatRunText(readFileSync(RUN_TEXT_TEMPLATE_PATH, 'utf8'), FACTS);

  assert.ok(text.includes('{\n  "branch": "feat/help-option",\n  "goals": ['));
  assert.match(text, /^Name in `branch` the branch your commits land on, by its short name, once you know it, wherever it is checked out; leave `branch` out with a master plan\. The review diffs and the report read that branch in the worktree that has it checked out\.$/mu);
});

test('gives the record and finish command lines with absolute paths', () => {
  assert.equal(
    formatRunText('{record}\n{finish}', FACTS),
    `bash ${ RUN_SH } claude/autonomia/afk/record /data s1\n`
      + `bash ${ RUN_SH } claude/autonomia/afk/finish /data s1`,
  );
});

test('quotes a data dir the shell would split or expand', () => {
  assert.equal(
    formatRunText('{record}', { ...FACTS, dataDir: '/my data/it\'s $HOME' }),
    `bash ${ RUN_SH } claude/autonomia/afk/record '/my data/it'\\''s $HOME' s1`,
  );
});

test('gives the hours of a quarter-hour run', () => {
  const state = { ...STATE, deadline: '2026-11-30T11:38:04.539Z' };

  assert.equal(formatRunText('{hours}', { ...FACTS, state }), '0.25');
});

test('names the plan the prompt log gives', () => {
  const state: RunState = { ...STATE, plan: '2026-11/the-plan', planSource: 'prompt-log' };

  assert.equal(
    formatRunText('{plan}', { ...FACTS, state, hasPlanFile: true }),
    '`/work/app/.yapus/plans/2026-11/the-plan/plan.md`, the plan this session wrote last.',
  );
});

test('names the topic the prompt log gives as a plan not written yet, with its agreement', () => {
  const agreement = '/work/app/.yapus/plans/2026-11/the-plan/agreement.md';
  const state: RunState = { ...STATE, plan: '2026-11/the-plan', planSource: 'prompt-log' };

  assert.equal(
    formatRunText('{plan}', { ...FACTS, state, agreement }),
    '`/work/app/.yapus/plans/2026-11/the-plan`, the topic this session wrote last; its plan.md '
      + 'is not written yet, so the finish list comes from the agreement, the conversation and '
      + 'the handover text.',
  );
});

test('names no agreement in the plan line of a topic that holds none', () => {
  const state: RunState = { ...STATE, plan: '2026-11/the-plan', planSource: 'prompt-log' };

  assert.equal(
    formatRunText('{plan}', { ...FACTS, state }),
    '`/work/app/.yapus/plans/2026-11/the-plan`, the topic this session wrote last; its plan.md '
      + 'is not written yet, so the finish list comes from the conversation and the handover '
      + 'text.',
  );
});

test('names the candidate plan for the main agent to confirm', () => {
  const state: RunState = { ...STATE, plan: '2026-11/the-plan', planSource: 'candidate' };

  assert.equal(
    formatRunText('{plan}', { ...FACTS, state, hasPlanFile: true }),
    'none in the prompt log, since orchestra is off in this session; the newest plan is '
      + '`/work/app/.yapus/plans/2026-11/the-plan/plan.md`. Take it as the run\'s plan when the '
      + 'conversation is about it; otherwise record with `decide` that the run has no plan.',
  );
});

test('names the master plan of the sub-plan this session wrote last', () => {
  const agreement = '/work/app/.yapus/plans/2026-11/the-work/agreement.md';
  const state: RunState = { ...STATE, plan: '2026-11/the-work', planSource: 'master' };

  assert.equal(
    formatRunText('{plan}\n{agreement}', { ...FACTS, state, hasPlanFile: true, agreement }),
    '`/work/app/.yapus/plans/2026-11/the-work/plan.md`, the master plan of the sub-plan this '
      + 'session wrote last.\n'
      + '`/work/app/.yapus/plans/2026-11/the-work/agreement.md`, the agreement written with the '
      + 'person before the plan.',
  );
});

test('tells a run with a master plan to build each sub-plan in a worktree', () => {
  const text = formatRunText(readFileSync(RUN_TEXT_TEMPLATE_PATH, 'utf8'), FACTS);

  assert.match(text, /^ {3}- with a master plan, which holds `## Sub-plans` in place of slices, read each sub-plan where this text reads a slice: one item for each Sub-plans row, its check command run in that sub-plan's worktree, and one item that every sub-plan reads done in the master plan's Status in place of the slices' item;$/mu);
  assert.ok(text.includes('- Branch: `feat/x`; commit on it. With a master plan, instead keep '
    + 'the checkout on `feat/x`, commit nothing on it and build each sub-plan in a worktree on '
    + 'the branch its Sub-plans row names.\n'));
});

test('says the run has no plan', () => {
  assert.equal(
    formatRunText('{plan}', FACTS),
    'none; the finish list comes from the conversation and the handover text.',
  );
});

test('names the agreement beside the plan', () => {
  const agreement = '/work/app/.yapus/plans/2026-11/the-plan/agreement.md';
  const state: RunState = { ...STATE, plan: '2026-11/the-plan', planSource: 'prompt-log' };

  assert.equal(
    formatRunText('{agreement}', { ...FACTS, state, agreement }),
    '`/work/app/.yapus/plans/2026-11/the-plan/agreement.md`, the agreement written with the '
      + 'person before the plan.',
  );
});

test('names the agreement beside a candidate plan for the main agent to take with it', () => {
  const agreement = '/work/app/.yapus/plans/2026-11/the-plan/agreement.md';
  const state: RunState = { ...STATE, plan: '2026-11/the-plan', planSource: 'candidate' };

  assert.equal(
    formatRunText('{agreement}', { ...FACTS, state, agreement }),
    '`/work/app/.yapus/plans/2026-11/the-plan/agreement.md`, the agreement written with the '
      + 'person before the newest plan, beside it. Read it only when you take that plan as the '
      + 'run\'s plan; otherwise the run has no agreement.',
  );
});

test('says the run has no agreement', () => {
  assert.equal(formatRunText('{agreement}', FACTS), 'none.');
});

test('claims in no case of the run text that the person agreed', () => {
  const template = readFileSync(RUN_TEXT_TEMPLATE_PATH, 'utf8');
  const agreement = '/work/app/.yapus/plans/2026-11/the-plan/agreement.md';
  const formatWithAgreement = (planSource: PlanSource): string => formatRunText(template, {
    ...FACTS,
    state: { ...STATE, plan: '2026-11/the-plan', planSource },
    hasPlanFile: true,
    agreement,
  });
  const text = [
    formatWithAgreement('prompt-log'),
    formatWithAgreement('master'),
    formatWithAgreement('candidate'),
    formatWithAgreement('none'),
    formatRunText(template, FACTS),
  ].join('\n');

  assert.doesNotMatch(text, /agreed with the person/u);
});

test('asks for a branch of the project\'s convention on the default branch', () => {
  assert.equal(
    formatRunText('{branch}', { ...FACTS, branch: { kind: 'default', name: 'main' } }),
    '`main`, the default branch. Before your first commit, open a branch named by the '
      + 'project\'s convention and name it in your next message; no commit of this run lands '
      + 'on `main`. With a master plan, instead keep the checkout on `main`, commit nothing on '
      + 'it and build each sub-plan in a worktree on the branch its Sub-plans row names.',
  );
});

test('names another branch', () => {
  assert.equal(
    formatRunText('{branch}', FACTS),
    '`feat/x`; commit on it. With a master plan, instead keep the checkout on `feat/x`, commit '
      + 'nothing on it and build each sub-plan in a worktree on the branch its Sub-plans row '
      + 'names.',
  );
});

test('has a run on a detached HEAD open a branch, or keep it with a master plan', () => {
  assert.equal(
    formatRunText('{branch}', { ...FACTS, branch: { kind: 'detached' } }),
    'none, HEAD is detached. Before your first commit, open a branch named by the project\'s '
      + 'convention and name it in your next message. With a master plan, instead keep the '
      + 'checkout on the detached HEAD, commit nothing on it and build each sub-plan in a '
      + 'worktree on the branch its Sub-plans row names.',
  );
});

test('allows nested sessions on a claude.ai subscription', () => {
  assert.equal(
    formatRunText('{nested}', FACTS),
    'allowed: this session runs on a claude.ai subscription, whose limits are not money.',
  );
});

test('skips nested sessions the person turned off', () => {
  const state = { ...STATE, nestedSessions: false };

  assert.equal(
    formatRunText('{nested}', { ...FACTS, state }),
    'skipped: the person turned them off for this run with `--no-nested`.',
  );
});

test('skips nested sessions as money on a login billed otherwise', () => {
  const state = { ...STATE, billing: { authMethod: 'apiKey', apiProvider: 'firstParty' } };

  assert.equal(
    formatRunText('{nested}', { ...FACTS, state }),
    'skipped as money: this session\'s login reads `apiKey` with `firstParty`, which is '
      + 'billed otherwise than a claude.ai subscription.',
  );
});

test('skips nested sessions as money when the login could not be read', () => {
  const state = { ...STATE, billing: { authMethod: 'unknown', apiProvider: 'unknown' } };

  assert.equal(
    formatRunText('{nested}', { ...FACTS, state }),
    'skipped as money: `claude auth status` could not tell this session\'s login, so it counts '
      + 'as billed.',
  );
});

test('says after the nested line that a run of 0 API steps skips a key\'s command', () => {
  const text = formatRunText(readFileSync(RUN_TEXT_TEMPLATE_PATH, 'utf8'), FACTS);

  assert.ok(text.includes('whose limits are not money.\n- API steps: 0: a command whose line '
    + 'names an API key is skipped as money.\n'));
});

test('says the first 2 API steps are let through and a nested session with a key skipped', () => {
  const state = { ...STATE, apiSteps: 2 };

  assert.equal(
    formatRunText('{api-steps}', { ...FACTS, state }),
    '2: commands whose line names an API key are let through, each recorded for the report, '
      + 'until that many have been let through; later ones are skipped as money. A nested '
      + '`claude` session that carries a key is always skipped as money, and so is the check of '
      + 'a finish item that names a key: such an item can only be held.',
  );
});

test('names the bug hunt switch and its source', () => {
  const bugHunt = {
    kind: 'value',
    value: 'on',
    source: 'global',
    path: '/data/bug-hunt',
  } as const;

  assert.deepEqual(
    [formatRunText('{bug-hunt}', { ...FACTS, bugHunt }), formatRunText('{bug-hunt}', FACTS)],
    ['on (global)', 'off (default)'],
  );
});

test('names the bug hunt file that holds no state', () => {
  const bugHunt = { kind: 'invalid', path: '/data/sessions/s1/orchestra/bug-hunt' } as const;

  assert.equal(
    formatRunText('{bug-hunt}', { ...FACTS, bugHunt }),
    '`/data/sessions/s1/orchestra/bug-hunt` holds no bug hunt state',
  );
});

test('gives the handover text as a code block whose fence outlasts its backticks', () => {
  const state = { ...STATE, text: 'run ```x``` and {plan}' };

  assert.deepEqual(
    [formatRunText('{text}', { ...FACTS, state }), formatRunText('{text}', FACTS)],
    ['````\nrun ```x``` and {plan}\n````', 'None.'],
  );
});
