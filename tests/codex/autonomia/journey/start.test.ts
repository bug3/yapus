import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { afkPlaces } from '../../../../hooks/codex/autonomia/afk/afk-places.ts';
import { writeRunState } from '../../../../hooks/claude/autonomia/afk/state/write-run-state.ts';
import { getRunState } from '../../../hooks/claude/shared/afk/helpers/make-afk-run.ts';
import { installYapus } from '../../fixtures/install-yapus.ts';
import { live, makeLab } from '../../fixtures/make-lab.ts';
import { runScenario } from '../../fixtures/run-scenario.ts';
import {
  CLAUDE_SESSION, CLAUDE_STATE, finish, markersOf, outputOf, patch, PREFACE, reviewedInstallation,
  revise, runOf, scripted, START, textsOf, threadOf, writeList, writeRunFile,
} from './run-of.ts';

test('warns at a full access start and guards the run files until the run finishes', live,
  async (t) => {
    const lab = makeLab(t);
    const ran = await runScenario(lab, scripted(lab, [writeList, revise, writeRunFile, patch]), {
      prompt: START, sandbox: 'danger-full-access', install: await reviewedInstallation(lab),
      control: true,
    });

    assert.match(textsOf(ran).find((text) => text.startsWith(PREFACE)) ?? '',
      /danger-full-access disables the Codex sandbox/u);
    assert.match(outputOf(ran, 3), /^Command blocked by PreToolUse hook: .*refused\.txt/u);
    assert.equal(existsSync(join(lab.cwd, '.yapus/afk/refused.txt')), false);
    assert.equal(runOf(lab, threadOf(ran)).endReason, 'finished');
  });

test('refuses a Codex start while a Claude Code run is active in the repository', live,
  async (t) => {
    const lab = makeLab(t);

    writeRunState(join(String(lab.env.HOME), CLAUDE_STATE), CLAUDE_SESSION,
      getRunState(lab.cwd, CLAUDE_SESSION, new Date().toISOString()));

    const ran = await runScenario(lab, [finish()], {
      prompt: START, install: () => installYapus(lab, 'autonomia'),
    });

    assert.equal(ran.messages[0]?.includes('$autonomia:afk does not start: the Claude Code /afk '
      + `run of session ${ CLAUDE_SESSION } is active`), true, ran.messages[0]);
    assert.equal(existsSync(join(afkPlaces(lab.env).stateDir, 'sessions')), false);
    assert.deepEqual(markersOf(lab), { state: undefined, repository: undefined, refs: '' });
  });
