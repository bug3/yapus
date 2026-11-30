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
  writeAt(join(project.dataDir, 'sessions', `${ SESSION_ID }.mode`), 'off\n');
}

function writePlan(project: Project, plan: string, modifiedSeconds: number): void {
  const path = join(project.projectRoot, '.yapus', 'plans', plan, 'plan.md');

  writeAt(path, '# plan\n');
  utimesSync(path, modifiedSeconds, modifiedSeconds);
}

function writeAt(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}
