import assert from 'node:assert/strict';
import { mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { type TestContext, test } from 'node:test';
import {
  readPlanSource,
} from '../../../../../../hooks/claude/delegator/afk/command/read-plan-source.ts';
import { makeTempDir } from '../../../../../helpers/make-temp-dir.ts';

const SESSION_ID = 's1';
const LOG = `.yapus/sessions/2026-11/30T11-23-04Z_${ SESSION_ID }.jsonl`;
const PROMPT_LINE = '{"time":"2026-11-30T11:23:04.539Z","prompt":"plan it"}';
const OLD_SECONDS = 1000;
const NEW_SECONDS = 2000;
const MASTER = '2026-11/big-work';
const SUB_PLAN = '2026-11/big-work_afk';
const SUB_PLAN_LINE = `{"time":"2026-11-30T11:30:00.000Z","plan":"${ SUB_PLAN }",`
  + '"file":"plan.md"}';

interface Project {
  readonly projectRoot: string;
  readonly dataDir: string;
}

test('takes the plan of the last plan line in the session\'s prompt log', (t) => {
  const project = makeProject(t);

  writeLog(project, [
    PROMPT_LINE,
    '{"time":"2026-11-30T11:30:00.000Z","plan":"2026-11/first-plan","file":"plan.md"}',
    '{"time":"2026-11-30T11:40:00.000Z","plan":"2026-11/second-plan","file":"s1.md"}',
    PROMPT_LINE,
  ]);

  assert.deepEqual(readSource(project), {
    kind: 'plan',
    choice: { plan: '2026-11/second-plan', planSource: 'prompt-log' },
  });
});

test('skips a plan line whose plan is no month and topic', (t) => {
  const project = makeProject(t);

  writeLog(project, [
    '{"time":"2026-11-30T11:30:00.000Z","plan":"2026-11/good-plan","file":"plan.md"}',
    '{"time":"2026-11-30T11:40:00.000Z","plan":"../../etc","file":"plan.md"}',
  ]);

  assert.deepEqual(readSource(project), {
    kind: 'plan',
    choice: { plan: '2026-11/good-plan', planSource: 'prompt-log' },
  });
});

test('names the newest plan as a candidate in a session delegator is off in', (t) => {
  const project = makeProject(t);

  writeOff(project);
  writePlan(project, '2026-11/new-plan', NEW_SECONDS);
  writePlan(project, '2026-10/old-plan', OLD_SECONDS);

  assert.deepEqual(readSource(project), {
    kind: 'plan',
    choice: { plan: '2026-11/new-plan', planSource: 'candidate' },
  });
});

test('takes the prompt log\'s plan before a candidate in a session switched off later', (t) => {
  const project = makeProject(t);

  writeOff(project);
  writePlan(project, '2026-11/new-plan', NEW_SECONDS);
  writeLog(project, [
    '{"time":"2026-11-30T11:30:00.000Z","plan":"2026-10/logged","file":"plan.md"}',
  ]);

  assert.deepEqual(readSource(project), {
    kind: 'plan',
    choice: { plan: '2026-10/logged', planSource: 'prompt-log' },
  });
});

test('reads no plan with delegator on and no plan line', (t) => {
  const project = makeProject(t);

  writeLog(project, [PROMPT_LINE]);
  writePlan(project, '2026-11/new-plan', NEW_SECONDS);

  assert.deepEqual(readSource(project), {
    kind: 'plan',
    choice: { plan: undefined, planSource: 'none' },
  });
});

test('reads no plan with delegator off and no plan file', (t) => {
  const project = makeProject(t);

  writeOff(project);

  assert.deepEqual(readSource(project), {
    kind: 'plan',
    choice: { plan: undefined, planSource: 'none' },
  });
});

test('binds a sub-plan to its master plan', (t) => {
  const project = makeProject(t);

  writeLog(project, [SUB_PLAN_LINE]);
  writePlanText(project, MASTER, masterPlanText('`.yapus/plans/2026-11/big-work_afk/`'));

  assert.deepEqual(readSource(project), {
    kind: 'plan',
    choice: { plan: MASTER, planSource: 'master' },
  });
});

test('keeps a topic its master plan does not name', (t) => {
  const project = makeProject(t);

  writeLog(project, [SUB_PLAN_LINE]);
  writePlanText(project, MASTER, masterPlanText('`.yapus/plans/2026-11/big-work_afk-two/`'));

  assert.deepEqual(readSource(project), {
    kind: 'plan',
    choice: { plan: SUB_PLAN, planSource: 'prompt-log' },
  });
});

test('keeps a topic whose shorter topic holds no master plan', (t) => {
  const project = makeProject(t);

  writeLog(project, [SUB_PLAN_LINE]);
  const missing = readSource(project);

  writePlanText(project, MASTER, '## Goal\n\nbig-work_afk\n\n## Slices\n\n| big-work_afk |\n');
  const sliced = readSource(project);

  writeLog(project, ['{"time":"2026-11-30T11:30:00.000Z","plan":"2026-11/big","file":"plan.md"}']);
  writePlanText(project, '2026-11/big', masterPlanText('big'));

  assert.deepEqual([missing, sliced, readSource(project)], [
    { kind: 'plan', choice: { plan: SUB_PLAN, planSource: 'prompt-log' } },
    { kind: 'plan', choice: { plan: SUB_PLAN, planSource: 'prompt-log' } },
    { kind: 'plan', choice: { plan: '2026-11/big', planSource: 'prompt-log' } },
  ]);
});

test('fails on a master plan it cannot read', (t) => {
  const project = makeProject(t);
  const path = join(project.projectRoot, '.yapus', 'plans', MASTER, 'plan.md');

  writeLog(project, [SUB_PLAN_LINE]);
  mkdirSync(path, { recursive: true });

  assert.deepEqual(readSource(project), {
    kind: 'failure',
    detail: `cannot read ${ path }: EISDIR: illegal operation on a directory, read`,
  });
});

function makeProject(t: TestContext): Project {
  return { projectRoot: makeTempDir(t), dataDir: makeTempDir(t) };
}

function readSource(project: Project): ReturnType<typeof readPlanSource> {
  return readPlanSource(project.projectRoot, project.dataDir, SESSION_ID);
}

function writeLog(project: Project, lines: readonly string[]): void {
  writeAt(join(project.projectRoot, LOG), `${ lines.join('\n') }\n`);
}

function writeOff(project: Project): void {
  writeAt(join(project.dataDir, 'sessions', `${ SESSION_ID }_mode`), 'off\n');
}

function writePlan(project: Project, plan: string, modifiedSeconds: number): void {
  const path = join(project.projectRoot, '.yapus', 'plans', plan, 'plan.md');

  writeAt(path, '# plan\n');
  utimesSync(path, modifiedSeconds, modifiedSeconds);
}

function writePlanText(project: Project, plan: string, text: string): void {
  writeAt(join(project.projectRoot, '.yapus', 'plans', plan, 'plan.md'), text);
}

function masterPlanText(directory: string): string {
  return '## Goal\n\nAll.\n\n## Sub-plans\n\n| Id | Directory |\n|---|---|\n'
    + `| SP1 | ${ directory } |\n\n## Risks\n\nbig-work_afk\n`;
}

function writeAt(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}
