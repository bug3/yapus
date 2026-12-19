import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { recall } from '../../../hooks/codex/memento/recall.ts';
import { parseDecisionArgs } from '../../../hooks/shared/decisions/parse-decision-args.ts';
import { getPlanFile } from '../../../hooks/shared/plan-link/get-plan-file.ts';
import { BUDGET_CHARACTERS, CUT_CHARACTERS } from '../../../hooks/shared/recall/format-recall.ts';
import { MAX_PLANS } from '../../../hooks/shared/sessions/read-plans.ts';
import { makeLab } from '../fixtures/make-lab.ts';

test('keeps the Claude recall limits and typed decision form for both clients', () => {
  assert.deepEqual([BUDGET_CHARACTERS, CUT_CHARACTERS, MAX_PLANS], [5400, 2000, 5]);
  assert.equal(parseDecisionArgs(['agree', '--choice', 'text']).kind, 'no-quote');
  assert.equal(parseDecisionArgs(['correct', '--choice', 'a', '--quote', 'a']).kind, 'request');
  assert.equal(getPlanFile('/a', '/b/.yapus/plans/2026-12/topic/plan.md'), undefined);
  assert.equal(getPlanFile('/a', '/a/.yapus/plans/2026-12/topic/plan.md')?.plan, '2026-12/topic');
});

function writeRule(rules: string): void {
  mkdirSync(rules, { recursive: true });
  writeFileSync(join(rules, 'keep.md'), '---\ndescription: "Keep it"\n---\n');
}

test('recall lists a machine rule and a project rule of one name each under its root', (t) => {
  const { root, cwd, env } = makeLab(t);
  const home = join(root, 'home');

  writeRule(join(cwd, '.yapus/memory/rules'));
  writeRule(join(home, '.yapus/user-data/rules'));
  const text = recall({
    runtime: join(home, 'runtime'), home, env, root, version: '1', session: 'session',
    plugin: 'memento', dependencies: [], initial: cwd, event: 'SessionStart', input: {},
  }, { id: 'project', directory: cwd, primary: cwd, common: join(cwd, '.git'), git: true });

  assert.ok(text.includes(JSON.stringify([
    { file: join(cwd, '.yapus/memory/rules/keep.md'), description: 'Keep it' },
    { file: join(home, '.yapus/user-data/rules/keep.md'), description: 'Keep it' },
  ])), text);
});
