import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import ts from 'typescript';
import { runGit } from '../../helpers/run-git.ts';
import { RULE } from '../fixtures/install-probe.ts';
import { installYapus } from '../fixtures/install-yapus.ts';
import { BEFORE, type Lab, live, makeLab, PATCH } from '../fixtures/make-lab.ts';
import { runScenario } from '../fixtures/run-scenario.ts';

function install(lab: Lab): void {
  installYapus(lab, 'ordo');
}

function isReadonly(source: string): boolean {
  const file = ts.createSourceFile('words.ts', source, ts.ScriptTarget.Latest);
  const declaration = file.statements.find(ts.isFunctionDeclaration);
  const type = declaration?.parameters[0]?.type;

  return declaration?.name?.text === 'firstLetters' && type !== undefined
    && ts.isTypeOperatorNode(type) && type.operator === ts.SyntaxKind.ReadonlyKeyword;
}

function checkWords(lab: Lab): void {
  const source = readFileSync(join(lab.cwd, 'src/words.ts'), 'utf8');

  assert.equal(isReadonly(source), true);
  execFileSync(process.execPath, ['--input-type=module', '-e', `
    import { firstLetters } from './src/words.ts';
    import assert from 'node:assert/strict';
    assert.deepEqual(firstLetters([]), []);
    assert.deepEqual(firstLetters(Object.freeze(['two', 'nine'])), ['t', 'n']);
  `], { env: lab.env, cwd: lab.cwd, timeout: 5000 });
}

test('the type check catches a working implementation with a mutable parameter', () => {
  assert.equal(isReadonly(BEFORE.replace('return words;', 'return words.map(w => w[0]);')), false);
  assert.equal(isReadonly(`/* readonly */${ BEFORE }`), false);
  assert.equal(isReadonly(BEFORE.replace('string[]', 'readonly string[]')), true);
});

// The hook's denials that stand in a request, each with the reason the client gives the model.
function denials(body = ''): string[] {
  return [...body.matchAll(/Command blocked by PreToolUse hook: ((?:[^"\\\\]|\\\\.)*)/g)]
    .map((match) => match[1] ?? '');
}

for (const cmd of ['cat src/words.ts', 'cat src/words.ts && echo done',
  "sed -n '1,9p' src/words.ts | head -5; git status --short", 'cat src/{words,other}.ts']) {
  test(`Ordo delivers the rule before the first edit after ${ cmd }`, live, async (t) => {
    const lab = makeLab(t);
    const read = { name: 'exec_command', args: { cmd } };
    const probe = await runScenario(lab, [read, 'patch', 'finish'], { install });

    assert.match(probe.messages[0] ?? '', /P-1\./, probe.log);
    assert.deepEqual(probe.messages.map((body) => body.includes(RULE)), [false, true, true]);
    assert.ok(probe.messages[1]?.includes('return words;') === true);
    assert.deepEqual(probe.edited, [false, false, true], probe.log);
    assert.doesNotMatch(probe.messages[2] ?? '', /Command blocked/);
    checkWords(lab);
  });
}

test('Ordo delivers the rule before the first edit of a file read in a sibling worktree', live,
  async (t) => {
    const lab = makeLab(t);
    const linked = join(lab.root, 'linked');
    const words = join(linked, 'src/words.ts');

    runGit(['worktree', 'add', '-qb', 'feat/words', linked], lab.cwd);
    const read = { name: 'exec_command',
      args: { cmd: "sed -n '1,9p' src/words.ts; git status --short", workdir: linked } };
    const patch = PATCH.replace('src/words.ts', words);
    const probe = await runScenario(lab, [read, { patch }, 'finish'],
      { install, sandbox: 'danger-full-access' });

    assert.deepEqual(probe.messages.map((body) => body.includes(RULE)), [false, true, true]);
    assert.deepEqual(denials(probe.messages.at(-1)), [], probe.log);
    assert.equal(isReadonly(readFileSync(words, 'utf8')), true);
  });

test('Ordo delivers the rule before the first edit of a file the prompt names', live,
  async (t) => {
    const lab = makeLab(t);
    const probe = await runScenario(lab, ['patch', 'finish'],
      { install, prompt: 'fixture-task: take a readonly list in src/words.ts' });

    assert.deepEqual(probe.messages.map((body) => body.includes(RULE)), [true, true]);
    assert.deepEqual(probe.edited, [false, true], probe.log);
  });

test('a body-only patch brings the declaration back to the reading agent', live, async (t) => {
  const lab = makeLab(t);
  const body = [
    '*** Begin Patch', '*** Update File: src/words.ts', '@@', '-  return words;',
    '+  return words.map((word) => word.slice(0, 1));', '*** End Patch',
  ].join('\n');
  const declaration = [
    '*** Begin Patch', '*** Update File: src/words.ts', '@@',
    '-export function firstLetters(words: string[]) {',
    '+export function firstLetters(words: readonly string[]) {', '*** End Patch',
  ].join('\n');
  const probe = await runScenario(lab,
    ['read', { patch: body }, { patch: declaration }, 'finish'], { install });

  assert.match(probe.messages[2] ?? '', /Review the declaration/);
  assert.deepEqual(probe.edited, [false, false, false, true]);
  checkWords(lab);
});

test('a rejected first patch carries TS-3 in the rejection and succeeds on retry',
  live, async (t) => {
    const lab = makeLab(t);
    const probe = await runScenario(lab, ['patch', 'patch', 'finish'], { install });

    assert.deepEqual(probe.edited, [false, false, true], probe.log);
    assert.equal(probe.messages[1]?.includes(RULE), true);
    checkWords(lab);
  });

test('without trust the same code passes while no rule reaches the model', live, async (t) => {
  const lab = makeLab(t);
  const probe = await runScenario(lab, ['read', 'patch', 'finish'], { install, control: true });

  assert.equal(probe.messages.join('').includes(RULE), false);
  assert.ok(!PATCH.includes(RULE));
  checkWords(lab);
});
