import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { execWithInput } from '../../../hooks/shared/spawn/spawn-with-input.ts';
import { SOURCE } from '../../../hooks/codex/package/resolve-plugins.ts';
import { runGit } from '../../helpers/run-git.ts';
import { claudeSession } from '../fixtures/claude/claude-session.ts';
import type { Arm } from '../fixtures/claude/install-claude.ts';
import { RULE } from '../fixtures/install-probe.ts';
import { installYapus } from '../fixtures/install-yapus.ts';
import { type Lab, makeLab } from '../fixtures/make-lab.ts';
import { runScenario } from '../fixtures/run-scenario.ts';
import { cases, type Example } from './cases.ts';

const ARMS = ['bare', 'ordo', 'yapus'] as const;
const OPTIONS = {
  skip: process.env.YAPUS_COMPARISON !== '1' && 'opt in with test:comparison',
  timeout: 60000,
} as const;

interface Trial {
  readonly example: Example;
  readonly arm: Arm;
  readonly client: 'claude' | 'codex';
  readonly repeat: number;
}

for (const repeat of [1, 2]) {
  for (const example of cases) {
    for (const client of ['codex', 'claude'] as const) {
      for (const arm of repeat === 1 ? ARMS : ARMS.toReversed()) {
        const trial = { client, arm, example, repeat };

        test(`${ client } ${ arm } ${ example.name } ${ String(repeat) }`,
          OPTIONS, async (t) => measure(t, trial));
      }
    }
  }
}

async function measure(t: TestContext, trial: Trial): Promise<void> {
  const lab = makeLab(t);
  const { example, arm, client, repeat } = trial;
  const path = join(lab.cwd, 'src/words.ts');

  writeFileSync(path, `${ example.before }\n`);
  runGit(['add', '.'], lab.cwd);
  runGit(['commit', '--allow-empty', '-qm', 'test(project): add the task'], lab.cwd);
  const { elapsed, rule: hasRule } = client === 'claude'
    ? await claude(lab, example, arm) : await codex(lab, example, arm);
  const isCorrect = readFileSync(path, 'utf8') === `${ example.after }\n`;

  t.diagnostic(JSON.stringify({
    client, arm, task: example.name, repeat, elapsed, rule: hasRule, applied: isCorrect,
  }));
  assert.equal(hasRule, arm !== 'bare');
  assert.equal(isCorrect, true);
  execWithInput(process.execPath, ['--input-type=module', '-e', [
    "import assert from 'node:assert/strict';",
    "import * as words from './src/words.ts';", example.oracle,
  ].join('\n')], { cwd: lab.cwd, env: lab.env, timeout: 5000 });
}

async function claude(lab: Lab, example: Example, arm: Arm) {
  const file = join(lab.cwd, 'src/words.ts');
  const { requests, elapsed } = await claudeSession(lab, SOURCE, { arm, steps: [
    { name: 'Read', input: { file_path: file } },
    { name: 'Edit', input: {
      file_path: file, old_string: example.before, new_string: example.after,
    } },
  ] });

  return { elapsed, rule: requests[1]?.rule };
}

async function codex(lab: Lab, example: Example, arm: Arm) {
  const patch = [
    '*** Begin Patch', '*** Update File: src/words.ts', '@@',
    ...example.before.split('\n').map((line) => `-${ line }`),
    ...example.after.split('\n').map((line) => `+${ line }`), '*** End Patch',
  ].join('\n');
  const { messages, elapsed } = await runScenario(lab, ['read', { patch }, 'finish'], {
    install() {
      if (arm !== 'bare') {
        installYapus(lab, arm);
      }
    },
    control: arm === 'bare',
  });

  return { elapsed, rule: messages[1]?.includes(RULE) };
}
