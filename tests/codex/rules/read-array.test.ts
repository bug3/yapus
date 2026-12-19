import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { applyRules } from '../../../hooks/codex/ordo/apply-rules.ts';
import { SOURCE } from '../../../hooks/codex/package/resolve-plugins.ts';
import type { Hook } from '../../../hooks/codex/session/read-hook.ts';
import { runtimePath } from '../../../hooks/shared/store/layout/machine-store.ts';
import { RULE } from '../fixtures/install-probe.ts';
import { type Lab, makeLab } from '../fixtures/make-lab.ts';
import { runGit } from '../../helpers/run-git.ts';

const RETURN = '  return items.map((item) => item.length);';
const FUNCTION = `export function lengths(items: string[]) {\n${ RETURN }\n}\n`;

// The lab with a git on PATH that kills itself when the shell pattern match
// fits; a kill by signal throws in the runner as a timeout does.
function killingGit(lab: Lab, match: string): Lab {
  const bin = join(lab.root, 'bin');

  mkdirSync(bin);
  writeFileSync(join(bin, 'git'), [
    '#!/bin/sh', `case ${ match }) kill -9 $$;; esac`, 'PATH="${PATH#*:}" exec git "$@"', '',
  ].join('\n'), { mode: 0o755 });

  return { ...lab, env: { ...lab.env, PATH: `${ bin }:${ lab.env.PATH ?? '' }` } };
}

// move gives the directory the patch runs in, the lab's project by default.
function change(lab: Lab, added = RETURN, move = ({ cwd }: Lab) => cwd) {
  const { env, root } = lab;
  const initial = lab.cwd;
  const cwd = move(lab);
  const home = join(root, 'home');
  const file = 'src/words.ts';
  const command = [
    '*** Begin Patch', `*** Update File: ${ file }`, '@@', '-  return [];',
    `+${ added }`, '*** End Patch',
  ].join('\n');
  const hook: Hook = {
    home, env, initial, runtime: runtimePath(home, 'test'), root: SOURCE, session: 'test',
    event: 'PostToolUse', version: '1', dependencies: [], plugin: 'ordo', input: {},
  };

  return (source: string, exit = 0, reported = file) => {
    writeFileSync(join(cwd, file), source);
    const input = {
      tool_name: 'apply_patch', tool_input: { command }, cwd, turn_id: 'current',
      tool_response: `Exit code: ${ String(exit) }\nOutput:\nM ${ reported }\n`,
    };

    return JSON.stringify(applyRules({ ...hook, input }) ?? {});
  };
}

test('checks a read-only array declaration outside the edited hunk once', (t) => {
  const write = change(makeLab(t));
  const result = write(FUNCTION);

  assert.ok(result.includes(RULE));
  assert.match(result, /items/);
  assert.doesNotMatch(result, /permissionDecision/);
  assert.equal(write(FUNCTION), '{}');
  assert.equal(write(`// shifted\n${ FUNCTION }`), '{}');
});

test('checks a declaration written in a sibling worktree', (t) => {
  const write = change(makeLab(t), RETURN, (lab) => {
    const path = join(lab.root, 'worktree');

    runGit(['worktree', 'add', '--quiet', '-b', 'side', path], lab.cwd);

    return path;
  });

  assert.ok(write(FUNCTION).includes(RULE));
});

test('checks a declaration written under a symlinked working directory', (t) => {
  const write = change(makeLab(t), RETURN, (lab) => {
    const link = join(lab.root, 'link');

    symlinkSync(lab.cwd, link);

    return link;
  });

  assert.ok(write(FUNCTION).includes(RULE));
});

test('leaves out a declaration written in an excluded repository', (t) => {
  const write = change(makeLab(t), RETURN, (lab) => {
    const other = join(lab.root, 'other');
    const list = join(lab.root, 'home/.claude/yapus/ordo/excluded.json');

    mkdirSync(join(other, 'src'), { recursive: true });
    runGit(['init', '--quiet'], other);
    mkdirSync(dirname(list), { recursive: true });
    writeFileSync(list, JSON.stringify([other]));

    return other;
  });

  assert.equal(write(FUNCTION), '{}');
});

test('checks a declaration by its file name when Git does not finish in its directory', (t) => {
  const write = change(killingGit(makeLab(t), '"$PWD" in */other/src'), RETURN, (lab) => {
    const other = join(lab.root, 'other');

    mkdirSync(join(other, 'src'), { recursive: true });

    return other;
  });
  const result = write(FUNCTION);

  assert.ok(result.includes(RULE));
  assert.match(result, /no answer from Git in [^ ]+other\/src: git rev-parse [^:]+: killed by SIGKILL/);
});

test('checks a declaration by its file name when Git fails for the exclusion list', (t) => {
  const write = change(killingGit(makeLab(t), '"$PWD" in */other/src'), RETURN, (lab) => {
    const other = join(lab.root, 'other');
    const list = join(lab.root, 'home/.claude/yapus/ordo/excluded.json');

    mkdirSync(join(other, 'src'), { recursive: true });
    mkdirSync(dirname(list), { recursive: true });
    writeFileSync(list, JSON.stringify([join(lab.root, 'elsewhere')]));

    return other;
  });
  const result = write(FUNCTION);

  assert.ok(result.includes(RULE));
  assert.match(result, /no answer from Git in [^ ]+other\/src: git rev-parse [^:]+--git-common-dir: killed/);
});

test('leaves mutable uses and already readonly parameters alone', (t) => {
  const write = change(makeLab(t));

  assert.equal(write(FUNCTION.replace('string[]', 'readonly string[]')), '{}');
  assert.equal(write(FUNCTION.replace('string[]', 'ReadonlyArray<string>')), '{}');
  assert.equal(write(FUNCTION.replace(RETURN, `  items.reverse();\n${ RETURN }`)), '{}');
  const mutation = '  return items.pop();';

  assert.equal(change(makeLab(t), mutation)(FUNCTION.replace(RETURN, mutation)), '{}');
});

test('reminds once for each edited function in the same file and turn', (t) => {
  const write = change(makeLab(t));
  const first = `namespace A {\n${ FUNCTION.replace(RETURN, '  return items.slice();') }}\n`;
  const second = `namespace B {\n${ FUNCTION }}\n`;

  assert.ok(write(FUNCTION).includes(RULE));
  assert.ok(write(first + second).includes(RULE));
  assert.equal(write(first + second), '{}');
});

test('applies the display limit after excluding previous reminders', (t) => {
  const lines = Array.from('012345678', (i) =>
    `function read${ i }(items: string[]) { return items.slice(); }`);
  const write = change(makeLab(t), lines.join('\n+'));
  const text = lines.join('\n');

  assert.doesNotMatch(write(text), /read8/);
  assert.match(write(text), /read8/);
  assert.equal(write(text), '{}');
});

test('a failed patch or a different on-disk change cannot trigger a reminder', (t) => {
  const write = change(makeLab(t));

  assert.equal(write(FUNCTION, 1), '{}');
  assert.equal(write(FUNCTION, 0, 'other.ts'), '{}');
  assert.equal(write(FUNCTION.replace(RETURN, '  return items.slice();')), '{}');
});

test('does not flag a second declaration when the new line also occurs there', (t) => {
  const write = change(makeLab(t));
  const changed = FUNCTION.replace('lengths(', 'copy(').replace('string[]', 'readonly string[]');

  assert.equal(write(changed + FUNCTION), '{}');
});
