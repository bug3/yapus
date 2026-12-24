import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import { dirname, join } from 'node:path';
import { buildMarket } from '../../../hooks/codex/package/build-market.ts';
import { applyRules } from '../../../hooks/codex/ordo/apply-rules.ts';
import { readHook } from '../../../hooks/codex/session/read-hook.ts';
import { handleEvent } from '../../../hooks/codex/session/run-hook.ts';
import type { Fields } from '../../../hooks/shared/files/read-record.ts';
import { RULE } from '../fixtures/install-probe.ts';
import { type Lab, makeLab, PATCH } from '../fixtures/make-lab.ts';
import { runGit } from '../../helpers/run-git.ts';

// Root enters a directory whatever its mode.
const isRoot = process.getuid?.() === 0;

// extra holds the input fields a test changes, such as cwd or turn_id.
function session(t: TestContext, lab: Lab = makeLab(t), extra: Fields = {}) {
  const market = join(mkdtempSync(join(lab.root, 'market_')), 'market');

  buildMarket(market);

  const env = { ...lab.env, PLUGIN_ROOT: join(market, 'plugins/ordo') };

  return (event: string, tool = '', command = '') => {
    const hook = readHook({
      hook_event_name: event, session_id: 'test', turn_id: 'turn', tool_name: tool,
      tool_input: { command }, prompt: command, cwd: lab.cwd, ...extra,
    }, env);

    return JSON.stringify(handleEvent(hook, applyRules) ?? {});
  };
}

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

function worktree(lab: Lab): string {
  const path = join(lab.root, 'worktree');

  runGit(['worktree', 'add', '--quiet', '-b', 'side', path], lab.cwd);

  return path;
}

test('adds only general rules on startup and selects by prompt path or language', (t) => {
  const emit = session(t);
  const start = emit('SessionStart');

  assert.match(start, /P-1\./);
  assert.match(start, /NAME-1\./);
  assert.doesNotMatch(start, /TS-3\./);
  assert.ok(emit('UserPromptSubmit', '', 'Check src/words.ts').includes(RULE));
  emit('SessionStart');
  assert.ok(emit('UserPromptSubmit', '', 'Check TypeScript code').includes(RULE));
});

test('selects rules for a read in a sibling worktree', (t) => {
  const lab = makeLab(t);
  const emit = session(t, lab);
  const path = worktree(lab);

  emit('SessionStart');
  assert.ok(emit('PreToolUse', 'Bash', `cat ${ path }/src/words.ts`).includes(RULE));
});

test('gives one line as the reason of a rule denial and the rules as context', (t) => {
  const emit = session(t);

  emit('SessionStart');
  const answer = emit('PreToolUse', 'apply_patch', PATCH);

  assert.match(answer, new RegExp('"permissionDecision":"deny","permissionDecisionReason":'
    + '"No rule is broken\\. Ordo added the rules for these files to the context: '
    + 'check the patch against them, then send it again\\.","additionalContext":"# '));
  assert.ok(answer.includes(RULE));
});

test('a shell command that names no file brings no rules', (t) => {
  const emit = session(t);

  emit('SessionStart');
  assert.doesNotMatch(emit('PreToolUse', 'Bash', 'git status --short; npm test | tail -3'),
    /TS-3\./);
  assert.doesNotMatch(emit('PreToolUse', 'Bash', 'cat src/absent.ts; ls src'), /TS-3\./);
});

test('selects rules for a file that a compound command names in a sibling worktree', (t) => {
  const lab = makeLab(t);
  const emit = session(t, lab);
  const path = worktree(lab);

  emit('SessionStart');
  assert.ok(emit('PreToolUse', 'Bash', `cd ${ path } && git status; head src/words.ts | cat`)
    .includes(RULE));
});

test('selects rules for a read under a symlinked working directory', (t) => {
  const lab = makeLab(t);
  const link = join(lab.root, 'link');

  symlinkSync(lab.cwd, link);
  const emit = session(t, lab, { cwd: link });

  emit('SessionStart');
  assert.ok(emit('PreToolUse', 'Bash', 'cat src/words.ts').includes(RULE));
});

test('leaves out a read in an excluded repository', (t) => {
  const lab = makeLab(t);
  const emit = session(t, lab);
  const other = join(lab.root, 'other');
  const list = join(lab.root, 'home/.yapus/ordo/excluded.json');

  mkdirSync(join(other, 'src'), { recursive: true });
  runGit(['init', '--quiet'], other);
  mkdirSync(dirname(list), { recursive: true });
  writeFileSync(list, JSON.stringify([other]));
  emit('SessionStart');
  assert.equal(emit('PreToolUse', 'Bash', `cat ${ other }/src/words.ts`), '{}');
});

test('checks the changes of the worktree an opaque shell command ran in', (t) => {
  const lab = makeLab(t);
  const path = worktree(lab);
  const emit = session(t, lab);
  const inside = session(t, lab, { cwd: path });

  emit('SessionStart');
  writeFileSync(join(path, 'src/words.ts'), '// updated');
  assert.ok(inside('PostToolUse', 'Bash', 'node edit.js').includes(RULE));
});

test('gives the rule of the commit subject at a start in a project with scopes', (t) => {
  const lab = makeLab(t);
  const emit = session(t, lab);
  const catalog = join(lab.cwd, '.claude/yapus/ordo/scopes.json');

  assert.doesNotMatch(emit('SessionStart'), /Commit subject:/);
  mkdirSync(dirname(catalog), { recursive: true });
  writeFileSync(catalog, '["words"]');
  assert.match(emit('SessionStart'), /Commit subject: .* Verbs: accept, .* Scopes: words; a new /);
});

test('names a scope catalog out of order at a start, which stops every commit', (t) => {
  const lab = makeLab(t);
  const emit = session(t, lab);
  const catalog = join(lab.cwd, '.claude/yapus/ordo/scopes.json');

  mkdirSync(dirname(catalog), { recursive: true });
  writeFileSync(catalog, '["docs", "3d"]');
  assert.ok(emit('SessionStart').includes(`${ catalog } is not a sorted array`));
  writeFileSync(catalog, '["3d", "docs"]');
  assert.match(emit('SessionStart'), /Commit subject: .* Scopes: 3d, docs; a new /);
});

test('keeps the start rules when the commit scope catalog is not JSON', (t) => {
  const lab = makeLab(t);
  const emit = session(t, lab);
  const catalog = join(lab.cwd, '.claude/yapus/ordo/scopes.json');

  mkdirSync(dirname(catalog), { recursive: true });
  writeFileSync(catalog, '{');
  const start = emit('SessionStart');

  assert.match(start, /P-1\./);
  assert.ok(start.includes(`${ catalog } is not JSON; blocked until the catalog is fixed`));
});

test('keeps the start rules when the machine stamp cannot be read', (t) => {
  const lab = makeLab(t);
  const emit = session(t, lab);

  mkdirSync(join(lab.root, 'home/.yapus/ordo/version'), { recursive: true });
  const start = emit('SessionStart');

  assert.match(start, /P-1\./);
  assert.match(start, /Git hooks unverified/);
  assert.match(start, /could not read [^ ]+version: EISDIR/);
});

test('answers a read in a directory Git cannot enter', { skip: isRoot }, (t) => {
  const lab = makeLab(t);
  const emit = session(t, lab);
  const locked = join(lab.root, 'locked');

  // Readable for the lab's removal, not searchable for Git's start.
  mkdirSync(locked, { mode: 0o600 });
  emit('SessionStart');
  assert.equal(emit('PreToolUse', 'Bash', `cat ${ locked }/words.ts`), '{}');
});

test('selects rules by file name when Git does not finish in the directory of a target', (t) => {
  const lab = killingGit(makeLab(t), '"$PWD" in */other');
  const emit = session(t, lab);
  const other = join(lab.root, 'other');

  mkdirSync(other);
  emit('SessionStart');
  const reply = emit('PreToolUse', 'Bash', `cat ${ other }/words.ts`);

  assert.ok(reply.includes(RULE));
  assert.match(reply, /no answer from Git in [^ ]+other: git rev-parse [^:]+: killed by SIGKILL/);
});

test('selects rules by file name when Git does not finish for the exclusion list', (t) => {
  const lab = killingGit(makeLab(t), '"$PWD" in */other');
  const emit = session(t, lab);
  const other = join(lab.root, 'other');
  const list = join(lab.root, 'home/.yapus/ordo/excluded.json');

  mkdirSync(other);
  mkdirSync(dirname(list), { recursive: true });
  writeFileSync(list, JSON.stringify([join(lab.root, 'elsewhere')]));
  emit('SessionStart');
  const reply = emit('PreToolUse', 'Bash', `cat ${ other }/words.ts`);

  assert.ok(reply.includes(RULE));
  assert.match(reply, /no answer from Git in [^ ]+other: git rev-parse [^:]+--git-common-dir: killed/);
});

test('writes the notice of an unanswered Git once a turn', (t) => {
  const lab = killingGit(makeLab(t), '"$PWD" in */other');
  const emit = session(t, lab);
  const next = session(t, lab, { turn_id: 'next' });
  const other = join(lab.root, 'other');

  mkdirSync(other);
  emit('SessionStart');
  assert.match(emit('PreToolUse', 'Bash', `cat ${ other }/words.ts`), /no answer from Git/);
  assert.doesNotMatch(emit('PreToolUse', 'Bash', `cat ${ other }/notes.md`), /no answer from Git/);
  assert.match(next('PreToolUse', 'Bash', `cat ${ other }/notes.md`), /no answer from Git/);
});

test('checks the session repository after a shell command outside every repository', (t) => {
  const lab = makeLab(t);
  const emit = session(t, lab);
  const outside = session(t, lab, { cwd: join(lab.root, 'home') });

  emit('SessionStart');
  writeFileSync(join(lab.cwd, 'src/words.ts'), '// updated');
  assert.ok(outside('PostToolUse', 'Bash', 'node edit.js').includes(RULE));
});

test('the Yapus source checkout uses built-in checks without asking for adopter setup', (t) => {
  const lab = makeLab(t);
  const market = join(lab.root, 'market');

  buildMarket(market);
  const env = { ...lab.env, PLUGIN_ROOT: join(market, 'plugins/ordo') };
  const start = () => {
    const hook = readHook({
      hook_event_name: 'SessionStart', session_id: 'source', cwd: lab.cwd,
    }, env);

    return JSON.stringify(handleEvent(hook, applyRules));
  };
  const add = (file: string) => {
    mkdirSync(dirname(join(lab.cwd, file)), { recursive: true });
    writeFileSync(join(lab.cwd, file), '');
  };

  assert.match(start(), /Repository setup missing/);
  add('plugins/ordo/paths.json');
  add('standards/PRINCIPLES.md');
  add('hooks/ordo/machine/main.ts');
  assert.match(start(), /Repository setup built-in/);
});

test('waits for a following request before crediting a read', (t) => {
  const emit = session(t);

  emit('SessionStart');
  assert.ok(emit('PreToolUse', 'Bash', 'cat src/words.ts').includes(RULE));
  assert.match(emit('PreToolUse', 'apply_patch', PATCH), /"deny"/);
  emit('PreModelRequest');
  assert.equal(emit('PreToolUse', 'apply_patch', PATCH), '{}');
});

test('asks for a credited read again after a compaction', (t) => {
  const emit = session(t);

  emit('SessionStart');
  emit('PreToolUse', 'Bash', 'cat src/words.ts');
  emit('PreModelRequest');
  assert.equal(emit('PreToolUse', 'apply_patch', PATCH), '{}');
  emit('PostCompact');
  assert.match(emit('PreToolUse', 'apply_patch', PATCH), /"deny"/);
});

test('never blocks the same unknown rule twice in one context', (t) => {
  const emit = session(t);

  emit('SessionStart');
  assert.ok(emit('PreToolUse', 'apply_patch', PATCH).includes(RULE));
  assert.doesNotMatch(emit('PreToolUse', 'apply_patch', PATCH), /"deny"/);
});

test('requires review for an opaque script and keeps Markdown free of TS rules', (t) => {
  const emit = session(t);

  emit('SessionStart');
  assert.match(emit('PreToolUse', 'Bash', 'bash mystery.sh'), /explicit paths/);
  assert.doesNotMatch(emit('PreToolUse', 'Bash', 'head README.md'), /TS-3\./);
});

test('writes the unknown path note once a turn', (t) => {
  const lab = makeLab(t);
  const emit = session(t, lab);
  const next = session(t, lab, { turn_id: 'next' });

  emit('SessionStart');
  assert.match(emit('PreToolUse', 'Bash', 'bash mystery.sh'), /explicit paths/);
  assert.equal(emit('PreToolUse', 'Bash', 'node mystery.js'), '{}');
  assert.match(next('PreToolUse', 'Bash', 'bash mystery.sh'), /explicit paths/);
});

test('writes a notice and keeps delivering rules when Git status fails', (t) => {
  const emit = session(t, killingGit(makeLab(t), '" $* " in *" status "*'));

  emit('SessionStart');
  assert.match(emit('PostToolUse', 'Bash', 'node edit.js'), /could not list the changed files/);
  assert.ok(emit('PreToolUse', 'Bash', 'cat src/words.ts').includes(RULE));
});

// 101 names, one past the cap, with the TypeScript file last.
const NAMES = [...[...Array(100).keys()].map((index) => `notes/n${ String(index) }.md`),
  'src/later.ts'];

test('writes a notice when a prompt names more paths than the cap', (t) => {
  const emit = session(t);

  emit('SessionStart');
  const reply = emit('UserPromptSubmit', '', NAMES.join(' '));

  assert.match(reply, /first 100 of 101 paths/);
  assert.ok(!reply.includes(RULE));
});

test('writes a notice when a shell command changes more paths than the cap', (t) => {
  const lab = makeLab(t);
  const emit = session(t, lab);

  mkdirSync(join(lab.cwd, 'notes'));
  NAMES.forEach((name) => {
    writeFileSync(join(lab.cwd, name), '');
  });
  emit('SessionStart');
  const reply = emit('PostToolUse', 'Bash', 'node edit.js');

  assert.match(reply, /first 100 of 101 paths/);
  assert.ok(!reply.includes(RULE));
});

test('checks only additions including a move and later files with a digest exception', (t) => {
  const emit = session(t);
  const check = (path: string) => emit('PreToolUse', 'apply_patch', `*** Begin Patch
*** Update File: a.md
@@
-old\u2014
 context\u2014
+new-
*** Update File: a.txt
*** Move to: ${ path }
@@
+new\u2014
*** End Patch`);

  emit('SessionStart');
  assert.match(check('new.md'), /U\+2014/);
  assert.doesNotMatch(check('.yapus/plans/2026-12/t/research/0123abcd.md'), /U\+2014/);
  assert.match(check('.yapus/plans/2026-12/t/research/0123ABCD.md'), /U\+2014/);
  assert.match(check('docs/.yapus/plans/2026-12/t/research/0123abcd.md'), /U\+2014/);
});

test('exempts a main checkout\'s research file from a linked worktree and a subfolder', (t) => {
  const file = '.yapus/plans/2026-12/t/research/0123abcd.md';
  const add = (path: string) =>
    `*** Begin Patch\n*** Add File: ${ path }\n+new\u2014\n*** End Patch`;
  const lab = makeLab(t);
  const fromWorktree = session(t, lab, { cwd: worktree(lab) });
  const other = makeLab(t);

  mkdirSync(join(other.cwd, 'notes'));

  const fromSubfolder = session(t, other, { cwd: join(other.cwd, 'notes') });

  fromWorktree('SessionStart');
  fromSubfolder('SessionStart');
  assert.doesNotMatch(fromWorktree('PreToolUse', 'apply_patch', add(join(lab.cwd, file))),
    /U\+2014/);
  assert.doesNotMatch(fromSubfolder('PreToolUse', 'apply_patch', add(`../${ file }`)), /U\+2014/);
});
