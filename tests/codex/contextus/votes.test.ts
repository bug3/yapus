import assert from 'node:assert/strict';
import { test } from 'node:test';
import { judge, vote } from '../../../hooks/codex/contextus/research/judge.ts';
import {
  FIXED_ARGS, getFixedAnswer, SCRIPT_PATH,
} from '../../plugins/contextus/workflows/get-fixed-answer.ts';
import { runWorkflow } from '../../plugins/contextus/workflows/run-workflow.ts';

function answer(label: string): unknown {
  return getFixedAnswer({ prompt: '', options: { label } });
}

test('the original Claude workflow and Codex agree on the fixed vote vectors', async () => {
  const claude = await runWorkflow(SCRIPT_PATH, FIXED_ARGS, getFixedAnswer);
  const a = answer('verify-web:Q4.C2.v1');
  const b = answer('verify-web:Q4.C2.v2');
  const c = answer('verify-web-third:Q4.C2.v3');

  assert.ok(claude.calls.some((call) => call.options.label === 'verify-web-third:Q4.C2.v3'));
  assert.equal(judge('repository', [answer('verify-repo:Q1.C1')]), 'verified');
  assert.equal(judge('repository', [answer('verify-repo:Q1.C2')]), 'not supported');
  assert.equal(judge('repository', [answer('verify-repo:Q2.C1')]), 'undecided');
  assert.equal(judge('web', [answer('verify-web:Q4.C1.v1')]), 'verified');
  assert.equal(judge('web', [a, b]), 'undecided');
  assert.equal(judge('web', [a, b, c]), 'verified');
  assert.equal(judge('web', [a, a, b]), 'not supported');
  assert.equal(judge('web', [a, undefined]), 'undecided');
});

test('never counts missing evidence, variant labels or an unreachable source as support', () => {
  assert.equal(vote({ evidence: 'Verdict: supported' }), 'unopened');
  assert.equal(vote({ evidence: 'Not shown: contradiction\nVerdict: supported' }), 'unopened');
  assert.equal(vote({ evidence: 'Shown: a\n**Not shown**: b\nVerdict: supported' }), 'unopened');
  assert.equal(vote({ evidence: 'Not shown: no file\nVerdict: unopened' }), 'unopened');
});
